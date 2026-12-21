import { collection, doc, Timestamp, writeBatch } from 'firebase/firestore';
import { db } from './firebase';
import { logActivity } from './activity-logger';
import { getNextJournalId } from './journalUtils';
import { ensureAutoAccountExists } from './journalAuto';
import { DamagedStock, InventoryLedgerEntry, JournalEntry } from '../types';

export type AdjustmentType = NonNullable<DamagedStock['adjustmentType']>;

/** Semua jenis selain 'Barang Lebih' mengurangi stok (Barang Rusak, Barang Kurang). */
export const isStockReduction = (type?: string) => type !== 'Barang Lebih';

export const buildAdjustmentJournalDescription = (
  type: AdjustmentType,
  bookName: string,
  qty: number,
  notes?: string
): string => {
  const baseDesc = isStockReduction(type)
    ? `${type} - ${bookName} ${qty} pcs`
    : `Pendapatan Lain-lain - ${type} - ${bookName} ${qty} pcs`;
  return `${baseDesc}${notes ? ' - ' + notes : ''}`;
};

export const buildAdjustmentJournalLines = (type: AdjustmentType, totalAmount: number) =>
  isStockReduction(type)
    ? [
        { account: 'Beban Lain-lain', accountCode: '5500', debit: totalAmount, credit: 0 },
        { account: 'Inventory On Hand', accountCode: '1201', debit: 0, credit: totalAmount }
      ]
    : [
        // Barang lebih = pendapatan lain-lain (4104). Dulu dikredit ke 5500 Beban Lain-lain sehingga beban
        // bersaldo negatif, padahal deskripsi jurnal & UI menyebut "Pendapatan Lain-lain".
        { account: 'Inventory On Hand', accountCode: '1201', debit: totalAmount, credit: 0 },
        { account: 'Pendapatan Lain-lain', accountCode: '4104', debit: 0, credit: totalAmount }
      ];

export interface PostStockAdjustmentParams {
  bookId: string;
  bookName: string;
  bookInventory: any | null;
  movingAverageCost: number;  // NTD cents
  currentReady: number;       // Kontrol Stok saat ini
  adjustmentType: AdjustmentType;
  qty: number;                // selalu positif; arah ditentukan adjustmentType
  date: string;               // YYYY-MM-DD
  notes: string;
  userEmail: string;
  source?: 'opname';
}

/**
 * Posting satu penyesuaian stok dalam satu batch: inventory, inventoryLedger,
 * damagedStock (muncul di sub-tab Penyesuaian) dan jurnal 1201 <-> 5500 (kurang/rusak) / 4104 (lebih).
 */
export async function postStockAdjustment(p: PostStockAdjustmentParams): Promise<{ id: string; journalId: string }> {
  await ensureAutoAccountExists({
    code: '5500',
    name: 'Beban Lain-lain',
    type: 'Expenses',
    subType: 'Biaya Umum dan Administrasi'
  });
  await ensureAutoAccountExists({
    code: '4104',
    name: 'Pendapatan Lain-lain',
    type: 'Revenue',
    subType: 'Pendapatan Non-Operasional'
  });
  await ensureAutoAccountExists({
    code: '1201',
    name: 'Inventory On Hand',
    type: 'Assets',
    subType: 'Aset Persediaan'
  });

  const batch = writeBatch(db);
  const isReduction = isStockReduction(p.adjustmentType);
  const inv = p.bookInventory;

  const damagedId = doc(collection(db, 'damagedStock')).id;
  const journalId = await getNextJournalId(p.date);
  const ledgerId = `LEDGER-${damagedId}`;

  const dateClean = p.date.replace(/-/g, '').slice(2);
  const randomSuffix = Math.floor(100 + Math.random() * 900);
  const docNo = `PS${dateClean}${randomSuffix}`;

  const currentEnding = inv ? inv.endingStock : 0;
  const qtyChange = isReduction ? -p.qty : p.qty;
  const nextEndingStock = currentEnding + qtyChange;
  const nextKontrolStok = p.currentReady + qtyChange;
  const nextValue = Math.max(0, nextEndingStock * p.movingAverageCost);

  batch.set(doc(db, 'inventory', p.bookId), {
    bookId: p.bookId,
    initialStock: inv ? inv.initialStock : 0,
    totalPurchased: inv ? inv.totalPurchased : 0,
    totalDispatched: inv ? inv.totalDispatched : 0,
    endingStock: nextEndingStock,
    readyStock: nextKontrolStok,
    inTransitStock: inv ? inv.inTransitStock : 0,
    ordersPlaced: inv ? inv.ordersPlaced : 0,
    ordersShipped: inv ? inv.ordersShipped : 0,
    movingAverageCost: p.movingAverageCost,
    totalInventoryValue: nextValue,
    stockStatus: nextEndingStock > 0 ? 'in_stock' : 'sold_out',
    lastUpdated: Timestamp.now()
  }, { merge: true });

  batch.set(doc(db, 'inventoryLedger', ledgerId), {
    id: ledgerId,
    bookId: p.bookId,
    type: isReduction ? 'damaged_stock' : 'stock_surplus',
    qtyDelta: qtyChange,
    unitCost: p.movingAverageCost,
    refCollection: 'damagedStock',
    refId: damagedId,
    balanceAfter: nextEndingStock,
    movingAvgAfter: p.movingAverageCost,
    timestamp: Timestamp.fromDate(new Date(p.date)),
    userId: p.userEmail || 'system'
  } as InventoryLedgerEntry);

  const totalAmount = p.qty * p.movingAverageCost;
  batch.set(doc(db, 'damagedStock', damagedId), {
    id: damagedId,
    docNo,
    adjustmentType: p.adjustmentType,
    bookId: p.bookId,
    bookName: p.bookName,
    qty: p.qty,
    date: p.date,
    notes: p.notes,
    unitCost: p.movingAverageCost,
    totalCost: totalAmount,
    journalId,
    ...(p.source ? { source: p.source } : {}),
    createdAt: Timestamp.now(),
    updatedAt: Timestamp.now()
  });

  batch.set(doc(db, 'journalEntries', journalId), {
    id: journalId,
    date: Timestamp.fromDate(new Date(p.date)),
    description: buildAdjustmentJournalDescription(p.adjustmentType, p.bookName, p.qty, p.notes),
    lines: buildAdjustmentJournalLines(p.adjustmentType, totalAmount),
    refType: 'System',
    refId: damagedId,
    createdAt: Timestamp.now()
  } as JournalEntry);

  await batch.commit();
  logActivity({ action: 'CREATE', entityType: 'STOK', entityId: damagedId, details: `${p.source === 'opname' ? 'Stock opname' : 'Penyesuaian stok'}: ${p.adjustmentType} ${p.qty} · ${p.bookName}${p.notes ? ` (${p.notes})` : ''}` });
  return { id: damagedId, journalId };
}

export interface AdjustmentValues {
  type: AdjustmentType;
  book: { id: string; bookName: string };
  qty: number;
  date: string;   // YYYY-MM-DD
  notes: string;
}

/** Stok dari data yang sedang tampil; `readyOf` = Kontrol Stok sekarang */
export interface AdjustmentStock {
  inventoryList: any[];
  readyOf: (bookId: string) => number;
  /** Modal per buku, sen NTD */
  costOf: (bookId: string) => number;
}

const isSurplusRecord = (r: any) => r.adjustmentType === 'Barang Lebih' || r.type === 'surplus';

/** Yang berubah hanya catatannya: stok dan nomor jurnal tetap. */
export async function updateAdjustmentNotes(record: DamagedStock, notes: string): Promise<void> {
  const batch = writeBatch(db);
  batch.update(doc(db, 'damagedStock', record.id), { notes, updatedAt: Timestamp.now() });
  if (record.journalId) {
    batch.update(doc(db, 'journalEntries', record.journalId), {
      description: buildAdjustmentJournalDescription(record.adjustmentType || 'Barang Rusak', record.bookName, record.qty, notes)
    });
  }
  await batch.commit();
}

/** Batalkan pengaruh catatan lama, lalu terapkan yang baru dengan jurnal baru, dalam satu batch. */
export async function updateStockAdjustment(record: DamagedStock, next: AdjustmentValues, stock: AdjustmentStock, userEmail: string): Promise<void> {
  await ensureAutoAccountExists({ code: '5500', name: 'Beban Lain-lain', type: 'Expenses', subType: 'Biaya Umum dan Administrasi' });
  await ensureAutoAccountExists({ code: '4104', name: 'Pendapatan Lain-lain', type: 'Revenue', subType: 'Pendapatan Non-Operasional' });
  await ensureAutoAccountExists({ code: '1201', name: 'Inventory On Hand', type: 'Assets', subType: 'Aset Persediaan' });

  const invOf = (bookId: string) => stock.inventoryList.find((i) => i.bookId === bookId);
  const cost = stock.costOf(next.book.id);
  const batch = writeBatch(db);

  // 1. Stok buku lama kembali seperti sebelum penyesuaian
  const oldInv = invOf(record.bookId);
  const back = isSurplusRecord(record) ? -record.qty : record.qty;
  const revertedEnding = (oldInv ? oldInv.endingStock : 0) + back;
  const revertedReady = stock.readyOf(record.bookId) + back;
  batch.set(doc(db, 'inventory', record.bookId), {
    endingStock: revertedEnding,
    readyStock: revertedReady,
    totalInventoryValue: Math.max(0, revertedEnding * (oldInv?.movingAverageCost || 0)),
    stockStatus: revertedEnding > 0 ? 'in_stock' : 'sold_out',
    lastUpdated: Timestamp.now()
  }, { merge: true });
  batch.delete(doc(db, 'inventoryLedger', `LEDGER-${record.id}`));
  if (record.journalId) batch.delete(doc(db, 'journalEntries', record.journalId));

  // 2. Penyesuaian baru
  const reduces = isStockReduction(next.type);
  const change = reduces ? -next.qty : next.qty;
  const same = record.bookId === next.book.id;
  const nextEnding = (same ? revertedEnding : invOf(next.book.id)?.endingStock || 0) + change;
  const nextReady = (same ? revertedReady : stock.readyOf(next.book.id)) + change;
  batch.set(doc(db, 'inventory', next.book.id), {
    endingStock: nextEnding,
    readyStock: nextReady,
    totalInventoryValue: Math.max(0, nextEnding * cost),
    stockStatus: nextEnding > 0 ? 'in_stock' : 'sold_out',
    lastUpdated: Timestamp.now()
  }, { merge: true });

  const total = next.qty * cost;
  const journalId = await getNextJournalId(next.date);
  batch.set(doc(db, 'damagedStock', record.id), {
    id: record.id,
    docNo: record.docNo || `PS${next.date.replace(/-/g, '').slice(2)}${Math.floor(100 + Math.random() * 900)}`,
    adjustmentType: next.type,
    bookId: next.book.id,
    bookName: next.book.bookName,
    qty: next.qty,
    date: next.date,
    notes: next.notes,
    unitCost: cost,
    totalCost: total,
    journalId,
    updatedAt: Timestamp.now()
  }, { merge: true });
  batch.set(doc(db, 'inventoryLedger', `LEDGER-${record.id}`), {
    id: `LEDGER-${record.id}`,
    bookId: next.book.id,
    type: reduces ? 'damaged_stock' : 'stock_surplus',
    qtyDelta: change,
    unitCost: cost,
    refCollection: 'damagedStock',
    refId: record.id,
    balanceAfter: nextEnding,
    movingAvgAfter: cost,
    timestamp: Timestamp.fromDate(new Date(next.date)),
    userId: userEmail || 'system'
  } as InventoryLedgerEntry);
  batch.set(doc(db, 'journalEntries', journalId), {
    id: journalId,
    date: Timestamp.fromDate(new Date(next.date)),
    description: buildAdjustmentJournalDescription(next.type, next.book.bookName, next.qty, next.notes),
    lines: buildAdjustmentJournalLines(next.type, total),
    refType: 'System',
    refId: record.id,
    createdAt: Timestamp.now()
  } as JournalEntry);
  await batch.commit();
  logActivity({ action: 'UPDATE', entityType: 'STOK', entityId: record.id, details: `Penyesuaian stok diubah · ${next.book.bookName}`,
    before: `${record.adjustmentType || 'Barang Rusak'} ${record.qty} · ${record.bookName}`, after: `${next.type} ${next.qty} · ${next.book.bookName}`, sensitive: true });
}

/** Batalkan penyesuaian: stok kembali, catatan, ledger, dan jurnalnya dihapus. */
export async function deleteStockAdjustment(record: DamagedStock, stock: Pick<AdjustmentStock, 'inventoryList' | 'readyOf'>): Promise<void> {
  const inv = stock.inventoryList.find((i) => i.bookId === record.bookId);
  const back = isSurplusRecord(record) ? -record.qty : record.qty;
  const ending = (inv ? inv.endingStock : 0) + back;
  const batch = writeBatch(db);
  batch.set(doc(db, 'inventory', record.bookId), {
    endingStock: ending,
    readyStock: stock.readyOf(record.bookId) + back,
    totalInventoryValue: Math.max(0, ending * (inv?.movingAverageCost || 0)),
    stockStatus: ending > 0 ? 'in_stock' : 'sold_out',
    lastUpdated: Timestamp.now()
  }, { merge: true });
  batch.delete(doc(db, 'damagedStock', record.id));
  batch.delete(doc(db, 'inventoryLedger', `LEDGER-${record.id}`));
  if (record.journalId) batch.delete(doc(db, 'journalEntries', record.journalId));
  await batch.commit();
  logActivity({ action: 'DELETE', entityType: 'STOK', entityId: record.id, details: `Penyesuaian stok dihapus · ${record.bookName}`, before: `${record.adjustmentType || 'Barang Rusak'} ${record.qty}`, sensitive: true });
}
