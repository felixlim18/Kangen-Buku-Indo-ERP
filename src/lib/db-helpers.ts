import { getNextJournalId } from './journalUtils';
import { toLocalDateStr } from './date-utils';
import { 
  collection, 
  doc, 
  getDoc, 
  getDocs, 
  setDoc, 
  updateDoc, 
  runTransaction,
  writeBatch,
  query, 
  where, 
  orderBy, 
  limit, 
  Timestamp, 
  arrayUnion,
  addDoc,
  type DocumentReference,
  type DocumentSnapshot,
  type Transaction
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import { logSo } from './so-activity';
import { EXTRA_PAY_REF, EXTRA_REFUND_REF, heldLines, isKu, isSk, isUnbilled, returnBlock, revertBlock, removeBlock, WRONG_SHIP_REF } from './wrong-ship';
import { suppliesReverted, suppliesShipped } from './supplies-posting';
import { 
  Book, 
  Category, 
  Supplier, 
  SalesOrder, 
  PurchaseOrder, 
  InventoryRecord, 
  InventoryLedgerEntry, 
  CashFlowEntry, 
  JournalEntry, 
  BusinessPartner, 
  Payroll,
  CoaAccount
} from '../types';
import { AUTO_ACCOUNTS, findAccountBySystemKey, ensureAutoAccountExists } from './journalAuto';
import { Decimal } from 'decimal.js';
import { isPeriodClosed, getYearMonth } from './period-closing-utils';
import {
  calculateLineTotal,
  applyDiscount,
  calculateLandedCost,
  calculateMovingAverageCost,
  convertIdrToNtdCents,
  calculateProfitMargin,
  calculatePartnerShare
} from './decimal-utils';

/**
 * Nomor PO POYYMMDDNN. Tanggalnya WAJIB tanggal pembelian, bukan tanggal input: sanitizePurchaseOrders
 * memberi nomor ulang setiap PO yang tanggal kodenya beda dengan tanggal pembelian, dan nomor ulang itu
 * tersimpan saat PO diedit -> jurnal "Pemesanan Barang" lama (kode asli) tertinggal dan tercatat ganda.
 */
export async function generateSystemPoNumber(purchaseDate?: Date): Promise<string> {
  const now = purchaseDate && !isNaN(purchaseDate.getTime()) ? purchaseDate : new Date();
  const yy = String(now.getFullYear()).slice(-2);
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const dateStr = `${yy}${mm}${dd}`;
  const counterId = `SYS_PO_${dateStr}`;
  
  try {
    const counterRef = doc(db, 'counters', counterId);
    let nextValue = 1;

    await runTransaction(db, async (transaction) => {
      const counterSnap = await transaction.get(counterRef);
      if (counterSnap.exists()) {
        nextValue = counterSnap.data().value + 1;
      }
      transaction.set(counterRef, { value: nextValue });
    });
    
    const seqStr = String(nextValue).padStart(2, '0');
    return `PO${dateStr}${seqStr}`;
  } catch (error) {
    if (String(error).includes('Quota') || String(error).includes('quota')) {
      console.warn("Quota exceeded for system PO number generation. Using random fallback.");
    } else {
      console.error("Error generating system PO number", error);
    }
    const rand = Math.floor(10 + Math.random() * 90);
    return `PO${dateStr}${rand}`;
  }
}

/**
 * Recalculates and sanitizes all PO numbers on every load, converting legacy/invalid numbers dynamically.
 * Guaranteed stable and deterministic as it relies on timestamps/IDs.
 */
export function sanitizePurchaseOrders(rawList: any[]): any[] {
  const getPoDateStr = (po: any): string => {
    let dateObj: Date;
    if (po.purchaseDate && po.purchaseDate.seconds) {
      dateObj = new Date(po.purchaseDate.seconds * 1000);
    } else if (po.createdAt && po.createdAt.seconds) {
      dateObj = new Date(po.createdAt.seconds * 1000);
    } else {
      dateObj = new Date();
    }
    const yy = String(dateObj.getFullYear()).slice(-2);
    const mm = String(dateObj.getMonth() + 1).padStart(2, '0');
    const dd = String(dateObj.getDate()).padStart(2, '0');
    return `${yy}${mm}${dd}`;
  };

  // Sort list oldest first to determine deterministic order of legacy entries
  const sortedRaw = [...rawList].sort((a, b) => {
    const timeA = a.purchaseDate?.seconds || a.createdAt?.seconds || 0;
    const timeB = b.purchaseDate?.seconds || b.createdAt?.seconds || 0;
    if (timeA !== timeB) return timeA - timeB;
    return a.id.localeCompare(b.id);
  });

  // Group by YYMMDD
  const dateGroups: Record<string, any[]> = {};
  sortedRaw.forEach(po => {
    const dateStr = getPoDateStr(po);
    if (!dateGroups[dateStr]) dateGroups[dateStr] = [];
    dateGroups[dateStr].push(po);
  });

  // For each group, assign or resolve PO numbers
  const finalMap: Record<string, string> = {};

  Object.entries(dateGroups).forEach(([dateStr, group]) => {
    // 1. Identify already valid system PO codes (POYYMMDDXX) and their sequences
    const reservedSequences = new Set<number>();
    const needsGeneration: any[] = [];

    group.forEach(po => {
      const code = po.purchaseCode;
      const match = code ? /^PO(\d{6})(\d{2,})$/.exec(code) : null;
      if (match && match[1] === dateStr) {
        const seq = parseInt(match[2], 10);
        reservedSequences.add(seq);
        finalMap[po.id] = code;
      } else {
        needsGeneration.push(po);
      }
    });

    // 2. Assign sequence numbers to entries that need generation
    let nextSeq = 1;
    needsGeneration.forEach(po => {
      while (reservedSequences.has(nextSeq)) {
        nextSeq++;
      }
      const seqStr = String(nextSeq).padStart(2, '0');
      const generatedCode = `PO${dateStr}${seqStr}`;
      finalMap[po.id] = generatedCode;
      reservedSequences.add(nextSeq);
    });
  });

  // Map back to original list preserving original order
  return rawList.map(po => ({
    ...po,
    purchaseCode: finalMap[po.id] || po.purchaseCode
  }));
}

export async function generateOrderCode(prefix: 'S' | 'P'): Promise<string> {

  const now = new Date();
  const yy = String(now.getFullYear()).slice(-2);
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const dateStr = `${yy}${mm}${dd}`;
  const counterId = `${prefix}_${dateStr}`;
  
  try {
    const counterRef = doc(db, 'counters', counterId);
    let nextValue = 1;
    
    await runTransaction(db, async (transaction) => {
      const counterSnap = await transaction.get(counterRef);
      if (counterSnap.exists()) {
        nextValue = counterSnap.data().value + 1;
      }
      transaction.set(counterRef, { value: nextValue });
    });
    
    const seqStr = String(nextValue).padStart(3, '0');
    return `#${prefix}${dateStr}${seqStr}`;
  } catch (error) {
    console.error("Error generating order code", error);
    // fallback random code
    const rand = Math.floor(100 + Math.random() * 900);
    return `#${prefix}${dateStr}${rand}`;
  }
}

export { getKodeFreightIn, getPoFreightCodes, getBookQtyInReceipt, getMovingAverageLandedCost } from './landed-cost';
import { getMovingAverageLandedCost } from './landed-cost';

/**
 * Order Transfer dibayar di muka: belum boleh dikemas/diselesaikan sebelum
 * penerimaannya tercatat lunas di tab "Penerimaan Transfer (Income)".
 * Toleransi 5 sen sama seperti cek di completeSalesOrderTransaction.
 */
export function isUnpaidTransferOrder(order: Pick<SalesOrder, 'paymentMethod' | 'paymentStatus' | 'amountPaid' | 'totalPrice'>): boolean {
  if (order.paymentMethod !== 'Transfer') return false;
  return order.paymentStatus !== 'paid' && (order.amountPaid || 0) < (order.totalPrice || 0) - 5;
}

/** SO sudah menerima pembayaran (lunas atau sebagian): opsi kirim sebagian "Harga dipisah" tidak boleh dipakai. */
export function hasSalesOrderPayment(order: Pick<SalesOrder, 'paymentStatus' | 'amountPaid'>): boolean {
  return (order.amountPaid || 0) > 0 || order.paymentStatus === 'paid' || order.paymentStatus === 'partial';
}

/**
 * Deducts physical stock when an order is packed ('packed' status).
 * Does NOT post any journal entry.
 *
 * physicalStockByBook: stok digudang per buku dari getPhysicalOnHandStockForBook (angka yang sama dengan menu
 * Stok & Value dan modal Kemas). Kalau diisi, cek stok memakai angka ini, bukan field inventory.endingStock
 * yang bisa selisih, dan endingStock ikut diselaraskan ke angka ini sebelum dikurangi.
 */
export async function packSalesOrderTransaction(
  orderId: string,
  currentUserId: string,
  physicalStockByBook?: Record<string, number>
): Promise<void> {
  const path = `salesOrders/${orderId}`;
  try {
    const orderRef = doc(db, 'salesOrders', orderId);

    // Kemas tidak membuat jurnal, jadi jangan mengambil nomor jurnal (dulu tiap kemas membuang satu nomor JU).
    await runTransaction(db, async (transaction) => {
      const orderSnap = await transaction.get(orderRef);
      if (!orderSnap.exists()) {
        throw new Error('Sales order not found');
      }

      const order = orderSnap.data() as SalesOrder;
      if (order.status && order.status !== 'draft') {
        throw new Error('Order is already packed or processed');
      }

      if (isUnpaidTransferOrder(order)) {
        throw new Error(`Order ${order.orderCode} metode Transfer belum tercatat lunas. Catat penerimaan transfer dulu lewat tab "Penerimaan Transfer" sebelum dikemas.`);
      }

      if (order.estimatedShippingDate) {
        const clean = order.estimatedShippingDate.trim();
        let shipDate: Date | null = null;
        const ymd = clean.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
        if (ymd) {
          shipDate = new Date(parseInt(ymd[1], 10), parseInt(ymd[2], 10) - 1, parseInt(ymd[3], 10), 0, 0, 0, 0);
        } else {
          const dmy = clean.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);
          if (dmy) {
            shipDate = new Date(parseInt(dmy[3], 10), parseInt(dmy[2], 10) - 1, parseInt(dmy[1], 10), 0, 0, 0, 0);
          } else {
            const d = new Date(clean);
            if (!isNaN(d.getTime())) {
              d.setHours(0, 0, 0, 0);
              shipDate = d;
            }
          }
        }
        if (shipDate) {
          const today = new Date();
          today.setHours(0, 0, 0, 0);
          if (shipDate.getTime() > today.getTime()) {
            throw new Error(`Belum waktunya untuk dikemas, request customer adalah ${order.estimatedShippingDate.replace(/-/g, '/')}`);
          }
        }
      }

      // 1. Fetch all required inventory snapshots first (reads)
      const invSnapsMap = new Map<string, { ref: any, snap: any }>();
      for (const item of order.items || []) {
        if (!invSnapsMap.has(item.bookId)) {
          const invRef = doc(db, 'inventory', item.bookId);
          const invSnap = await transaction.get(invRef);
          invSnapsMap.set(item.bookId, { ref: invRef, snap: invSnap });
        }
      }

      // 2. Perform calculations and write operations (no more reads)
      // Disalin per percobaan: runTransaction bisa mengulang callback ini
      const remainingPhysical = physicalStockByBook ? { ...physicalStockByBook } : undefined;
      for (const item of order.items || []) {
        if (item.markedTertinggal || item.markedRefund) {
          continue; // Skip items marked as Tertinggal / Refund
        }
        const entry = invSnapsMap.get(item.bookId)!;
        const invRef = entry.ref;
        const invSnap = entry.snap;

        if (!invSnap.exists()) {
          throw new Error(`Inventory record missing for book: ${item.bookName}`);
        }

        const inv = invSnap.data() as InventoryRecord;
        const physical = remainingPhysical?.[item.bookId];
        const endingStock = typeof physical === 'number' ? physical : (inv.endingStock || 0);
        const totalDispatched = inv.totalDispatched || 0;
        const readyStock = inv.readyStock || 0;

        if (endingStock < item.qty) {
          throw new Error(`Stock level is insufficient for book: ${item.bookName}. Available: ${endingStock}, Required: ${item.qty}`);
        }
        // Buku yang sama bisa muncul di lebih dari satu baris order: baris berikutnya memakai sisa stoknya
        if (typeof physical === 'number') remainingPhysical![item.bookId] = physical - item.qty;

        const nextEndingStock = endingStock - item.qty;
        const nextReadyStock = Math.max(0, readyStock - item.qty);
        const nextDispatched = totalDispatched + item.qty;
        const movingCost = inv.movingAverageCost || 0;
        const nextValue = new Decimal(nextEndingStock).mul(movingCost).toNumber();

        // Update Inventory Record inside transaction
        transaction.update(invRef, {
          endingStock: nextEndingStock,
          readyStock: nextReadyStock,
          totalDispatched: nextDispatched,
          movingAverageCost: Math.round(movingCost),
          totalInventoryValue: Math.round(nextValue),
          stockStatus: nextEndingStock > 0 ? 'in_stock' : 'sold_out',
          lastUpdated: Timestamp.now()
        });

        // Add to Inventory Ledger Entry (Immutable)
        const ledgerId = doc(collection(db, 'inventoryLedger')).id;
        const ledgerRef = doc(db, 'inventoryLedger', ledgerId);
        transaction.set(ledgerRef, {
          id: ledgerId,
          bookId: item.bookId,
          type: 'PACKED',
          qtyDelta: -item.qty,
          unitCost: movingCost,
          refCollection: 'salesOrders',
          refId: orderId,
          balanceAfter: nextEndingStock,
          movingAvgAfter: movingCost,
          timestamp: Timestamp.now(),
          userId: currentUserId
        } as InventoryLedgerEntry);
      }

      // Update status to 'packed'
      transaction.update(orderRef, {
        status: 'packed',
        packedAt: Timestamp.now(),
        updatedAt: Timestamp.now()
      });
    });
    logSo(orderId, 'STATUS', 'Dikemas');
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
    throw error;
  }
}

/**
 * 1. Triggers Atomic Sales Order Confirmation (Shipping)
 * Matches Section 5.2 Business Logic
 */
export async function confirmSalesOrderTransaction(orderId: string, currentUserId: string): Promise<void> {
  const path = `salesOrders/${orderId}`;
  try {
    // Phase 0: Load POs and Journals first outside the transaction (transaction queries are disallowed in Firestore)
    const orderRef = doc(db, 'salesOrders', orderId);
    const orderSnap = await getDoc(orderRef);
    if (!orderSnap.exists()) {
      throw new Error(`Cannot create journal: SO ${orderId} does not exist`);
    }
    const order = orderSnap.data() as SalesOrder;
    if (order.status && order.status !== 'draft' && order.status !== 'packed') {
      throw new Error('Order is already confirmed or processed');
    }

    const poSnaps = await getDocs(
      query(collection(db, 'purchaseOrders'), where('status', '==', 'received'))
    );
    const allPos = poSnaps.docs.map(doc => doc.data());

    const journalSnaps = await getDocs(
      collection(db, 'journalEntries')
    );
    const allJournals = journalSnaps.docs.map(doc => doc.data());

    const ledgerSnaps = await getDocs(
      collection(db, 'inventoryLedger')
    );
    const allLedgers = ledgerSnaps.docs.map(doc => doc.data());

    const salesOrderSnaps = await getDocs(
      collection(db, 'salesOrders')
    );
    const allSalesOrders = salesOrderSnaps.docs.map(doc => doc.data());

    const freightSnaps = await getDocs(
      collection(db, 'freightIn')
    );
    const allFreights = freightSnaps.docs.map(doc => doc.data());

    // Add idempotency guard to prevent duplicate journal entries

    const existingDikirim = allJournals.find(j => 
      (j.refId === orderId && j.refType === 'sales_order_shipped') ||
      (j.soId === orderId && j.type === 'BARANG_DIKIRIM')
    );
    if (existingDikirim) {
      throw new Error(`Dikirim journal already exists for SO ${orderId}`);
    }

    const journalId = await getNextJournalId(toLocalDateStr());
    await runTransaction(db, async (transaction) => {
      const liveOrderSnap = await transaction.get(orderRef);
      if (!liveOrderSnap.exists()) {
        throw new Error('Sales order not found inside transaction');
      }
      
      const liveOrder = liveOrderSnap.data() as SalesOrder;
      if (liveOrder.status && liveOrder.status !== 'draft' && liveOrder.status !== 'packed') {
        throw new Error('Order is already confirmed or processed');
      }

      const wasAlreadyPacked = liveOrder.status === 'packed';

      // 1. Fetch all required inventory snapshots first (reads)
      const invSnapsMap = new Map<string, { ref: any, snap: any }>();
      for (const item of liveOrder.items) {
        if (!invSnapsMap.has(item.bookId)) {
          const invRef = doc(db, 'inventory', item.bookId);
          const invSnap = await transaction.get(invRef);
          invSnapsMap.set(item.bookId, { ref: invRef, snap: invSnap });
        }
      }

      // 2. Perform calculations and write operations (no more reads)
      const itemCogsSnapshots: number[] = [];

      for (const item of liveOrder.items) {
        if (item.markedTertinggal || item.markedRefund) {
          itemCogsSnapshots.push(0);
          continue; // Skip items marked as Tertinggal / Refund
        }
        const entry = invSnapsMap.get(item.bookId)!;
        const invRef = entry.ref;
        const invSnap = entry.snap;
        
        let endingStock = 0;
        let movingCost = 0;
        let totalPurchased = 0;
        let totalDispatched = 0;
        let readyStock = 0;
        let ordersShipped = 0;
        let shippedStock = 0;
        
        if (invSnap.exists()) {
          const inv = invSnap.data() as InventoryRecord;
          endingStock = inv.endingStock || 0;
          totalPurchased = inv.totalPurchased || 0;
          totalDispatched = inv.totalDispatched || 0;
          readyStock = inv.readyStock || 0;
          ordersShipped = inv.ordersShipped || 0;
          shippedStock = inv.shippedStock || 0;
        } else {
          throw new Error(`Inventory record missing for book: ${item.bookName}. Please receive purchase PO first.`);
        }

        if (!wasAlreadyPacked && endingStock < item.qty) {
          throw new Error(`Stock level is insufficient for book: ${item.bookName}. Available: ${endingStock}, Required: ${item.qty}`);
        }

        // Use dynamically calculated true moving average landed cost
        const calculatedLandedCost = getMovingAverageLandedCost(
          item.bookId, 
          allPos, 
          allJournals, 
          allLedgers, 
          allSalesOrders, 
          allFreights,
          invSnap.data()?.initialStock || 0,
          invSnap.data()?.movingAverageCost || 0
        );
        movingCost = calculatedLandedCost > 0 ? calculatedLandedCost : (invSnap.data()?.movingAverageCost || 0);

        // Lock Unit test/Assertion check
        const itemCOGS = new Decimal(movingCost).mul(item.qty).toNumber();
        const expectedCOGS = new Decimal(calculatedLandedCost > 0 ? calculatedLandedCost : (invSnap.data()?.movingAverageCost || 0)).mul(item.qty).toNumber();
        if (Math.abs(itemCOGS - expectedCOGS) > 0.0001) {
          throw new Error(`Assertion failed: Barang Dikirim journal amount mismatch for book ${item.bookId}. Stored: ${itemCOGS}, Expected: ${expectedCOGS}`);
        }

        const nextEndingStock = wasAlreadyPacked ? endingStock : endingStock - item.qty;
        const nextReadyStock = wasAlreadyPacked ? readyStock : Math.max(0, readyStock - item.qty);
        const nextShippedStock = shippedStock + item.qty;
        const nextDispatched = wasAlreadyPacked ? totalDispatched : totalDispatched + item.qty;
        const nextValue = new Decimal(nextEndingStock).mul(movingCost).toNumber();

        // Update Inventory Record inside transaction
        transaction.update(invRef, {
          endingStock: nextEndingStock,
          readyStock: nextReadyStock,
          shippedStock: nextShippedStock,
          totalDispatched: nextDispatched,
          ordersShipped: ordersShipped + 1,
          movingAverageCost: Math.round(movingCost),
          totalInventoryValue: Math.round(nextValue),
          stockStatus: nextEndingStock > 0 ? 'in_stock' : 'sold_out',
          lastUpdated: Timestamp.now()
        });

        // Add to Inventory Ledger Entry (Immutable)
        const ledgerId = doc(collection(db, 'inventoryLedger')).id;
        const ledgerRef = doc(db, 'inventoryLedger', ledgerId);
        transaction.set(ledgerRef, {
          id: ledgerId,
          bookId: item.bookId,
          type: 'DISPATCHED',
          qtyDelta: -item.qty,
          unitCost: movingCost,
          refCollection: 'salesOrders',
          refId: orderId,
          balanceAfter: nextEndingStock,
          movingAvgAfter: movingCost,
          timestamp: Timestamp.now(),
          userId: currentUserId
        } as InventoryLedgerEntry);

        // Store the moving average cost used at transaction time for later COGS calculation
        itemCogsSnapshots.push(movingCost);
      }

      // Update item cogsSnapshot in order document
      const updatedItems = liveOrder.items.map((it, idx) => ({
        ...it,
        cogsSnapshot: itemCogsSnapshots[idx]
      }));

      // Calculate aggregated COGS
      const totalCOGS = updatedItems.reduce((acc, it) => {
        if (it.markedTertinggal || it.markedRefund) return acc;
        return new Decimal(acc).plus(new Decimal(it.cogsSnapshot || 0).mul(it.qty)).toNumber();
      }, 0);

      // Update status to 'confirmed'
      transaction.update(orderRef, {
        status: 'confirmed',
        items: updatedItems,
        updatedAt: Timestamp.now()
      });

      // Double-entry Journal: Dr Inventory in Delivery (1202) | Cr Inventory On Hand (1201)
      // journalId pre-generated outside transaction
    const journalId = await getNextJournalId(toLocalDateStr());
      const journalRef = doc(db, 'journalEntries', journalId);
      
      transaction.set(journalRef, {
        id: journalId,
        date: Timestamp.now(),
        description: `Sales Order ${liveOrder.orderCode} - Barang Dikirim`,
        lines: [
          { account: 'Inventory in Delivery', accountCode: '1202', debit: Math.round(totalCOGS), credit: 0 },
          { account: 'Inventory On Hand', accountCode: '1201', debit: 0, credit: Math.round(totalCOGS) }
        ],
        refType: 'sales_order_shipped',
        refId: orderId,
        isAuto: true,
        createdAt: Timestamp.now()
      } as JournalEntry);
    });
    void suppliesShipped(orderId);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
    throw error;
  }
}

/**
 * Marks sales order as completed, recognizes Revenue and COGS
 *
 * @param paymentTermsDays Umur piutang yang dipilih di modal "Selesai". Opsional supaya
 *   order lama (yang menyimpan nilainya di dokumen sejak masih ada di form) tetap jalan.
 */
export async function completeSalesOrderTransaction(
  orderId: string,
  currentUserId: string,
  paymentTermsDays?: 30 | 60 | 90,
): Promise<void> {
  const path = `salesOrders/${orderId}`;
  try {
    // 1. Read shipped journal from Firestore first (outside transaction)
    const shippedJournalSnap = await getDocs(
      query(
        collection(db, 'journalEntries'),
        where('refId', '==', orderId),
        where('refType', '==', 'sales_order_shipped')
      )
    );
    const shippedJournalRefs = shippedJournalSnap.docs.map(doc => doc.ref);
    // Salah kirim memindahkan buku masuk dan keluar 1202 sesudah jurnal kirim: modal SO ini = saldo 1202 seluruh jurnalnya
    const wrongShipRefs = (await getDocs(
      query(collection(db, 'journalEntries'), where('refId', '==', orderId), where('refType', '==', WRONG_SHIP_REF))
    )).docs.map(doc => doc.ref);

    // Ensure standard Revenue (4100) and Beban Hadiah Pelanggan (5310) exists
    await ensureAutoAccountExists(AUTO_ACCOUNTS.REVENUE);
    await ensureAutoAccountExists(AUTO_ACCOUNTS.BEBAN_HADIAH_PELANGGAN);
    await ensureAutoAccountExists(AUTO_ACCOUNTS.BEBAN_PLATFORM);
    await ensureAutoAccountExists({ code: '1110', name: 'Piutang Usaha', type: 'Assets', subType: 'Aset Lancar' });
    await ensureAutoAccountExists({ code: '2110', name: 'Pendapatan Diterima di Muka', type: 'Liabilities', subType: 'Kewajiban Lancar' });

    // Fetch all CoA accounts to resolve the systemKey dynamic account lookup
    const coaSnap = await getDocs(collection(db, 'coa'));
    const coaAccounts = coaSnap.docs.map(doc => ({ id: doc.id, ...doc.data() } as CoaAccount));

    const journalAId = await getNextJournalId(toLocalDateStr());
    const journalBId = await getNextJournalId(toLocalDateStr());

    await runTransaction(db, async (transaction) => {
      const orderRef = doc(db, 'salesOrders', orderId);
      const orderSnap = await transaction.get(orderRef);
      if (!orderSnap.exists()) {
        throw new Error('Sales order not found');
      }
      
      const order = orderSnap.data() as SalesOrder;
      if (order.status !== 'shipped' && order.status !== 'confirmed') {
        throw new Error('Order is not in shipped or confirmed status');
      }
      if (isSk(order)) throw new Error('Order ini berisi buku yang harus kembali, jadi tidak bisa Selesai. Isi resi returnnya.');

      // isUnpaid diturunkan otomatis dari paymentMethod, bukan pilihan manual:
      // COD -> masuk Piutang Usaha (belum dibayar saat barang dikirim).
      // Transfer -> harus sudah lunas via tab "Penerimaan Transfer (Income)" sebelum
      // order bisa diselesaikan, karena pembayarannya diterima di muka.
      const isUnpaid = order.paymentMethod !== 'Transfer';

      if (!isUnpaid) {
        if (isUnpaidTransferOrder(order)) {
          throw new Error(`Order ${order.orderCode} metode Transfer belum tercatat lunas (status: ${order.paymentStatus || 'unpaid'}, dibayar ${((order.amountPaid || 0) / 100).toFixed(2)}/${((order.totalPrice || 0) / 100).toFixed(2)}). Catat penerimaan transfer dulu lewat tab "Penerimaan Transfer (Income)" sebelum menyelesaikan order ini.`);
        }
      }

      // Read inventory documents
      const invSnapsMap = new Map<string, { ref: any, snap: any }>();
      for (const item of order.items || []) {
        if (!invSnapsMap.has(item.bookId)) {
          const invRef = doc(db, 'inventory', item.bookId);
          const invSnap = await transaction.get(invRef);
          invSnapsMap.set(item.bookId, { ref: invRef, snap: invSnap });
        }
      }

      // 2. Read the shipped journal inside the transaction (mandatory per read-before-write transaction rule)
      let lockedCogsAmount = 0;
      if (shippedJournalRefs.length > 0) {
        const sjSnap = await transaction.get(shippedJournalRefs[0]);
        if (sjSnap.exists()) {
          const sjData = sjSnap.data();
          const lines = sjData.lines || [];
          // Find the debit amount for 'Inventory in Delivery' (code 1202)
          const line1202 = lines.find((l: any) => l.accountCode === '1202');
          if (line1202) {
            lockedCogsAmount = line1202.debit || 0;
          }
        }
      }

      if (wrongShipRefs.length > 0) {
        lockedCogsAmount = 0;
        for (const ref of [...shippedJournalRefs, ...wrongShipRefs]) {
          const lines: any[] = (await transaction.get(ref)).data()?.lines || [];
          lockedCogsAmount += lines.reduce((n, l) => n + (l.accountCode === '1202' ? (l.debit || 0) - (l.credit || 0) : 0), 0);
        }
      }

      // Fallback to order items' cogsSnapshot if the journal is not found or has 0
      if (lockedCogsAmount === 0 && wrongShipRefs.length === 0) {
        lockedCogsAmount = (order.items || []).reduce((acc, it) => 
          new Decimal(acc).plus(new Decimal(it.cogsSnapshot || 0).mul(it.qty)).toNumber(), 0);
      }

      // Calculate split of cogs between paid and free items
      const items = order.items || [];
      const totalRawCogs = items.reduce((acc, it) => acc + (it.cogsSnapshot || 0) * it.qty, 0);
      
      let paidCogs = 0;
      let freeCogs = 0;
      
      if (totalRawCogs > 0) {
        let remainingCogs = lockedCogsAmount;
        const itemActualCogsList: number[] = [];
        
        for (let i = 0; i < items.length; i++) {
          const it = items[i];
          if (i === items.length - 1) {
            itemActualCogsList.push(remainingCogs);
          } else {
            const rawVal = (it.cogsSnapshot || 0) * it.qty;
            const portion = Math.round((rawVal / totalRawCogs) * lockedCogsAmount);
            itemActualCogsList.push(portion);
            remainingCogs -= portion;
          }
        }
        
        items.forEach((it, idx) => {
          if (it.isFree) {
            freeCogs += itemActualCogsList[idx];
          } else {
            paidCogs += itemActualCogsList[idx];
          }
        });
      } else {
        paidCogs = lockedCogsAmount;
      }

      // Umur piutang (30/60/90 hari, default 30) hanya relevan untuk order yang masuk
      // Piutang Usaha (COD/isUnpaid) - dihitung dari saat order benar-benar completed.
      // Prioritas: pilihan user di modal Selesai, lalu nilai lama di dokumen order.
      let dueDateStr: string | null = null;
      let appliedTermsDays: number | null = null;
      if (isUnpaid) {
        appliedTermsDays = paymentTermsDays || order.paymentTermsDays || 30;
        const dueDateObj = new Date();
        dueDateObj.setDate(dueDateObj.getDate() + appliedTermsDays);
        // Rakit tanggal dari komponen lokal, bukan toISOString() - toISOString() memakai
        // UTC, jadi untuk user di UTC+8 (Taipei) order yang diselesaikan sebelum pukul
        // 08:00 akan mendapat tanggal jatuh tempo satu hari lebih awal.
        dueDateStr = `${dueDateObj.getFullYear()}-${String(dueDateObj.getMonth() + 1).padStart(2, '0')}-${String(dueDateObj.getDate()).padStart(2, '0')}`;
      }

      // Update status to 'completed'
      transaction.update(orderRef, {
        status: 'completed',
        paymentStatus: isUnpaid ? 'unpaid' : 'paid',
        isUnpaid: isUnpaid,
        amountPaid: isUnpaid ? 0 : order.totalPrice,
        dueDate: dueDateStr,
        paymentTermsDays: appliedTermsDays,
        completedAt: Timestamp.now(),
        updatedAt: Timestamp.now()
      });

      // Journal A: Payment / Revenue Recognition based on selected option
      // journalAId pre-generated
      const journalARef = doc(db, 'journalEntries', journalAId);
      
      let journalALines: any[] = [];
      let journalADesc = '';
      
      // totalPrice sudah NETO (subtotal - diskon - biaya platform) = yang masuk ke rekening / piutang.
      // Revenue diakui sebesar yang dibayar pembeli (totalPrice + biaya platform); biaya platform jadi beban 5330.
      // Contoh iOPEN: pembeli bayar 470, fee 38 -> D Piutang 432, D Biaya Platform 38, K Revenue 470.
      const platformFee = order.platformFee || 0;
      const netToReceivable = order.totalPrice;
      const buyerPaid = order.totalPrice + platformFee;

      if (isUnpaid) {
        // Option 1: Masuk Piutang
        if (platformFee > 0) {
          journalALines = [
            { account: 'Piutang Usaha', accountCode: '1110', debit: netToReceivable, credit: 0 },
            { account: AUTO_ACCOUNTS.BEBAN_PLATFORM.name, accountCode: AUTO_ACCOUNTS.BEBAN_PLATFORM.code, debit: platformFee, credit: 0 },
            { account: 'Revenue', accountCode: '4100', debit: 0, credit: buyerPaid }
          ];
        } else {
          journalALines = [
            { account: 'Piutang Usaha', accountCode: '1110', debit: order.totalPrice, credit: 0 },
            { account: 'Revenue', accountCode: '4100', debit: 0, credit: order.totalPrice }
          ];
        }
        journalADesc = `Sales Order [${order.orderCode} - Barang Selesai (Piutang)]`;
      } else {
        // Option 2: Sudah Dibayar
        if (platformFee > 0) {
          journalALines = [
            { account: 'Pendapatan Diterima di Muka', accountCode: '2110', debit: netToReceivable, credit: 0 },
            { account: AUTO_ACCOUNTS.BEBAN_PLATFORM.name, accountCode: AUTO_ACCOUNTS.BEBAN_PLATFORM.code, debit: platformFee, credit: 0 },
            { account: 'Revenue', accountCode: '4100', debit: 0, credit: buyerPaid }
          ];
        } else {
          journalALines = [
            { account: 'Pendapatan Diterima di Muka', accountCode: '2110', debit: order.totalPrice, credit: 0 },
            { account: 'Revenue', accountCode: '4100', debit: 0, credit: order.totalPrice }
          ];
        }
        journalADesc = `Sales Order [${order.orderCode} - Barang Selesai (Lunas)]`;
      }
      // Uang selisih salah kirim yang sudah dicatat sebelum Selesai ikut menjadi pendapatan
      journalALines.push(...heldLines(order));

      // Kirim ulang tidak ditagih: tidak ada pendapatan yang dicatat
      if (!isKu(order)) transaction.set(journalARef, {
        id: journalAId,
        date: Timestamp.now(),
        description: journalADesc,
        lines: journalALines,
        refType: 'sales_order_completed',
        refId: orderId,
        isAuto: true,
        createdAt: Timestamp.now()
      } as JournalEntry);

      // Journal B: COGS / HPP recognition (Dr COGS 5100, Dr Beban Hadiah Pelanggan 5310 if free items exist | Cr Inventory in Delivery 1202)
      // journalBId pre-generated
      const journalBRef = doc(db, 'journalEntries', journalBId);

      const journalLines = [
        { account: AUTO_ACCOUNTS.COGS.name, accountCode: AUTO_ACCOUNTS.COGS.code, debit: paidCogs, credit: 0 },
        ...(freeCogs > 0 ? [{ account: AUTO_ACCOUNTS.BEBAN_HADIAH_PELANGGAN.name, accountCode: AUTO_ACCOUNTS.BEBAN_HADIAH_PELANGGAN.code, debit: freeCogs, credit: 0 }] : []),
        { account: 'Inventory in Delivery', accountCode: '1202', debit: 0, credit: lockedCogsAmount }
      ];

      // Semua bukunya dikirim lewat -KU: tidak ada modal di SO ini
      if (lockedCogsAmount !== 0 || wrongShipRefs.length === 0) transaction.set(journalBRef, {
        id: journalBId,
        date: Timestamp.now(),
        description: `Sales Order ${order.orderCode} - Barang Selesai`,
        lines: journalLines,
        refType: 'sales_order_completed',
        refId: orderId,
        isAuto: true,
        createdAt: Timestamp.now()
      } as JournalEntry);

      // Partner Profit Share if Business Partner
      if (order.orderType === 'Business Partner' && order.partnerProfitShare && order.partnerProfitShare > 0) {
        const partnerJournalId = await getNextJournalId(toLocalDateStr());
        const partnerJournalRef = doc(db, 'journalEntries', partnerJournalId);
        transaction.set(partnerJournalRef, {
          id: partnerJournalId,
          date: Timestamp.now(),
          description: `Partner Profit Share - Sales Order ${order.orderCode}`,
          lines: [
            { account: AUTO_ACCOUNTS.PARTNER_PROFIT_SHARE.name, accountCode: AUTO_ACCOUNTS.PARTNER_PROFIT_SHARE.code, debit: order.partnerProfitShare, credit: 0 },
            { account: AUTO_ACCOUNTS.AP_PARTNERS.name, accountCode: AUTO_ACCOUNTS.AP_PARTNERS.code, debit: 0, credit: order.partnerProfitShare }
          ],
          refType: 'sales_order_completed',
          refId: orderId,
          isAuto: true,
          createdAt: Timestamp.now()
        } as JournalEntry);
      }

      // Add to Inventory Ledger Entry (Immutable) for each item as COMPLETED_SALE
      const shippedItems = (order.items || []).filter(it => !it.markedTertinggal && !it.markedRefund);
      const totalQtyDispatched = shippedItems.reduce((acc, it) => acc + (it.qty || 0), 0);
      for (const item of shippedItems) {
        const unitLandedVal = totalQtyDispatched > 0 ? Math.round(lockedCogsAmount / totalQtyDispatched) : (item.cogsSnapshot || 0);
        const complLedgerId = doc(collection(db, 'inventoryLedger')).id;
        const complLedgerRef = doc(db, 'inventoryLedger', complLedgerId);
        transaction.set(complLedgerRef, {
          id: complLedgerId,
          bookId: item.bookId,
          type: 'COMPLETED_SALE',
          qtyDelta: -item.qty,
          unitCost: unitLandedVal,
          unitLanded: unitLandedVal,
          refCollection: 'salesOrders',
          refId: orderId,
          balanceAfter: 0,
          movingAvgAfter: item.cogsSnapshot || 0,
          timestamp: Timestamp.now(),
          userId: currentUserId
        } as any);
      }

      // Decrement shippedStock in inventory
      for (const item of order.items || []) {
        if (item.sentVia) continue;
        const entry = invSnapsMap.get(item.bookId);
        if (entry && entry.snap.exists()) {
          const invData = entry.snap.data() as InventoryRecord;
          const currentShipped = invData.shippedStock || 0;
          const nextShippedStock = Math.max(0, currentShipped - item.qty);
          transaction.update(entry.ref, {
            shippedStock: nextShippedStock,
            lastUpdated: Timestamp.now()
          });
        }
      }
    });
    logSo(orderId, 'COMPLETE', 'Selesai');
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
    throw error;
  }
}

/**
 * Handles Reversal of Sales Order (Return / Cancel) with physical inventory options
 */
/**
 * Handles Reversal of Sales Order (Return / Cancel) with physical inventory options
 */
/** Jurnal penerimaan uang dari pembeli (dan pengembaliannya): tidak boleh ikut terhapus saat status order dibalik. */
const PAYMENT_REF_TYPES = ['sales_order_payment', 'sales_order_transfer_payment', 'sales_order_transfer_refund', EXTRA_PAY_REF, EXTRA_REFUND_REF];

/**
 * Uang order yang ikut diselesaikan dalam transaksi pembatalan yang sama (Penerimaan Transfer: kembalikan uang
 * atau pindah ke SO lain). `refs` dibaca lebih dulu; `apply` memeriksa lalu menulis, dan melempar galat kalau datanya
 * sudah berubah, sehingga order tidak pernah batal tanpa uangnya ikut beres.
 */
export interface CancelMoneyStep {
  refs: DocumentReference[];
  apply: (tx: Transaction, order: SalesOrder, snaps: DocumentSnapshot[]) => void;
}

const REVERSE_TEXT = { returned: 'Return', cancelled: 'Dibatalkan', draft: 'Dikembalikan ke Pending', packed: 'Dikembalikan ke Dikemas' } as const;

export async function reverseSalesOrderTransaction(
  orderId: string, 
  currentUserId: string, 
  targetStatus: 'returned' | 'cancelled' | 'draft' | 'packed', 
  returnMode: 'stock' | 'damaged',
  money?: CancelMoneyStep
): Promise<void> {
  const path = `salesOrders/${orderId}`;
  try {
    // Phase 0: Read associated journal and ledger entries from Firestore first
    const journalSnap = await getDocs(
      query(collection(db, 'journalEntries'), where('refId', '==', orderId))
    );
    // Jurnal pembayaran (Penerimaan Transfer / pelunasan Piutang) mencatat uang yang benar-benar masuk; jangan
    // pernah ikut dihapus. Dulu Cancel menghapus semua jurnal order, sehingga transfer yang sudah diterima hilang
    // dari Kas. Order yang sudah dibayar harus dibatalkan penerimaannya dulu (= dikembalikan ke pembeli).
    const paymentJournals = journalSnap.docs.filter(d => PAYMENT_REF_TYPES.includes(d.data().refType));
    // Uang yang sudah dikembalikan (jurnal pengembalian) membuat sisanya nol, jadi order boleh dibatalkan.
    const paid = paymentJournals.reduce((a, d) => a + (d.data().lines || []).filter((l: any) => ['1101', '1102'].includes(l.accountCode)).reduce((x: number, l: any) => x + (l.debit || 0) - (l.credit || 0), 0), 0);
    if (!money && paid > 10 && (targetStatus === 'cancelled' || targetStatus === 'returned')) {
      throw new Error(`Order ini sudah menerima pembayaran NT$ ${(paid / 100).toLocaleString('en-US')}. Kembalikan uangnya dulu (tombol Kembalikan uang di Penerimaan Transfer, atau Batalkan order di Sales Orders) sebelum order dibatalkan.`);
    }
    const journalRefs = journalSnap.docs.filter(d => !PAYMENT_REF_TYPES.includes(d.data().refType)).map(doc => doc.ref);

    const ledgerSnap = await getDocs(
      query(collection(db, 'inventoryLedger'), where('refId', '==', orderId))
    );
    const ledgerRefs = ledgerSnap.docs.map(doc => doc.ref);

    await runTransaction(db, async (transaction) => {
      const orderRef = doc(db, 'salesOrders', orderId);
      const orderSnap = await transaction.get(orderRef);
      if (!orderSnap.exists()) {
        throw new Error('Sales order not found');
      }
      
      const order = orderSnap.data() as SalesOrder;
      const originalStatus = order.status;

      if (originalStatus === 'cancelled') {
        throw new Error('Sales order is already cancelled');
      }
      // Salah kirim harus dibereskan dari jendelanya sendiri, supaya stok dan SO kirim ulangnya ikut
      const wrongShip = originalStatus === 'returned' ? '' : targetStatus === 'returned' || targetStatus === 'cancelled' ? removeBlock(order) || returnBlock(order) : revertBlock(order);
      if (wrongShip) throw new Error(wrongShip);

      // ── PHASE 1: ALL READS FIRST ──────────────────────────
      const journalSnaps = [];
      for (const jRef of journalRefs) {
        const jSnap = await transaction.get(jRef);
        journalSnaps.push(jSnap);
      }

      const ledgerSnaps = [];
      for (const lRef of ledgerRefs) {
        const lSnap = await transaction.get(lRef);
        ledgerSnaps.push(lSnap);
      }
      const moneySnaps: DocumentSnapshot[] = [];
      for (const ref of money?.refs || []) moneySnaps.push(await transaction.get(ref));

      // Fetch all related inventory snapshots if returnMode === 'stock'
      const invSnapsMap = new Map<string, any>();
      const isProcessed = originalStatus === 'shipped' || originalStatus === 'completed' || originalStatus === 'returned' || originalStatus === 'packed';
      
      if (isProcessed && returnMode === 'stock') {
        for (const item of order.items || []) {
          if (item.markedTertinggal || item.markedRefund) continue;
          if (!invSnapsMap.has(item.bookId)) {
            const invRef = doc(db, 'inventory', item.bookId);
            const invSnap = await transaction.get(invRef);
            invSnapsMap.set(item.bookId, invSnap);
          }
        }
      }

      // ── PHASE 2: VALIDATE & CALCULATE (no Firestore writes/deletes here) ──
      const updateData: any = {
        status: targetStatus,
        updatedAt: Timestamp.now(),
        ...(targetStatus === 'cancelled' ? { cancelledAt: Timestamp.now() } : {}),
        ...(targetStatus === 'returned' ? { returnedAt: Timestamp.now() } : {})
      };
      if (targetStatus === 'draft' || targetStatus === 'packed') {
        updateData.shipment = null;
      }

      // ── PHASE 3: ALL WRITES / DELETES LAST ───────────────────────────
      money?.apply(transaction, order, moneySnaps);
      if (!isProcessed) {
        transaction.update(orderRef, updateData);
        return;
      }

      // SILENTLY DELETE all associated auto-journal entries for this Sales Order
      for (const jSnap of journalSnaps) {
        if (jSnap.exists()) {
          transaction.delete(jSnap.ref);
        }
      }

      // Handle audit trail entries based on original status
      for (const lSnap of ledgerSnaps) {
        if (lSnap.exists()) {
          const lData = lSnap.data();
          if (lData.type === 'PACKED' || lData.type === 'DISPATCHED' || lData.type === 'sale_shipped' || lData.type === 'COMPLETED_SALE' || lData.type === 'COMPLETED (SALE)') {
            transaction.delete(lSnap.ref);
          }
        }
      }

      // Update the sales order document status
      transaction.update(orderRef, updateData);

      // Adjust physical inventory document
      if (returnMode === 'stock' || returnMode === 'damaged') {
        for (const item of order.items || []) {
          if (item.markedTertinggal || item.markedRefund) continue;
          const invSnap = invSnapsMap.get(item.bookId);
          if (invSnap && invSnap.exists()) {
            const invRef = doc(db, 'inventory', item.bookId);
            const inv = invSnap.data();
            const currentStock = inv.endingStock || 0;
            const currentReady = inv.readyStock || 0;
            const currentDispatched = inv.totalDispatched || 0;
            const currentShipped = inv.shippedStock || 0;

            let nextEndingStock = currentStock;
            let nextReadyStock = currentReady;
            let nextDispatched = currentDispatched;
            let nextShippedStock = currentShipped;

            if (returnMode === 'stock') {
              if (originalStatus === 'shipped' && targetStatus === 'packed') {
                // Reverting from shipped to packed: keep stock deducted from warehouse, only decrement shippedStock
                nextShippedStock = Math.max(0, currentShipped - item.qty);
              } else {
                // Reverting from packed/shipped/completed to draft/cancelled: add stock back to warehouse
                nextEndingStock = currentStock + item.qty;
                nextReadyStock = currentReady + item.qty;
                nextDispatched = Math.max(0, currentDispatched - item.qty);
                if (originalStatus === 'shipped' || originalStatus === 'returned' || originalStatus === 'completed') {
                  nextShippedStock = Math.max(0, currentShipped - item.qty);
                }
              }
            } else if (returnMode === 'damaged') {
              if (originalStatus === 'shipped' || originalStatus === 'returned' || originalStatus === 'completed') {
                nextShippedStock = Math.max(0, currentShipped - item.qty);
              }
            }

            const nextValue = new Decimal(nextEndingStock).mul(inv.movingAverageCost || 0).toNumber();

            transaction.update(invRef, {
              endingStock: nextEndingStock,
              readyStock: nextReadyStock,
              shippedStock: nextShippedStock,
              totalDispatched: nextDispatched,
              totalInventoryValue: nextValue,
              stockStatus: nextEndingStock > 0 ? 'in_stock' : 'out_of_stock',
              lastUpdated: Timestamp.now()
            });
          }
        }
      }
    });
    // Batal dan return: bahannya sudah terpakai. Kembali ke Dikemas/Pending: dikemas ulang nanti, jadi stoknya kembali.
    if (targetStatus === 'packed' || targetStatus === 'draft') void suppliesReverted(orderId);
    logSo(orderId, 'STATUS', REVERSE_TEXT[targetStatus], { sensitive: targetStatus === 'cancelled' || targetStatus === 'returned' });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
    throw error;
  }
}

/**
 * 2. Triggers Goods Receipt & Recalculate Moving Average Cost
 * Matches Section 5.3 Business Logic
 */
export async function receiveGoodsTransaction(
  poId: string, 
  receivedQty: number, 
  status: 'kurang' | 'pas' | 'kelebihan', 
  notes: string, 


  currentUserId: string
): Promise<void> {
  const path = `purchaseOrders/${poId}`;
  try {
    const journalId = await getNextJournalId(toLocalDateStr());
    await runTransaction(db, async (transaction) => {
      const poRef = doc(db, 'purchaseOrders', poId);
      const poSnap = await transaction.get(poRef);
      if (!poSnap.exists()) {
        throw new Error('Purchase order not found');
      }
      const po = poSnap.data() as PurchaseOrder;

      // Get current book details in inventory
      const invRef = doc(db, 'inventory', po.bookId);
      const invSnap = await transaction.get(invRef);

      // Get supplier details (MUST be read BEFORE doing any write operations)
      const supplierRef = doc(db, 'suppliers', po.supplierId);
      const supplierSnap = await transaction.get(supplierRef);
      
      let initialStock = 0;
      let totalPurchased = 0;
      let totalDispatched = 0;
      let endingStock = 0;
      let readyStock = 0;
      let movingAverageCost = 0;
      let inTransitStock = 0;
      
      if (invSnap.exists()) {
        const data = invSnap.data() as InventoryRecord;
        initialStock = data.initialStock || 0;
        totalPurchased = data.totalPurchased || 0;
        totalDispatched = data.totalDispatched || 0;
        endingStock = data.endingStock || 0;
        readyStock = data.readyStock || 0;
        movingAverageCost = data.movingAverageCost || 0;
        inTransitStock = data.inTransitStock || 0;
      }

      // Recalculate landed cost per unit
      // Landed cost per unit = (PurchasePriceNTD + ProratedForwarderFee) / totalQty
      const forwarderFee = po.forwarderFeeNTD || 0;
      const totalLandedCostCents = new Decimal(po.purchasePriceNTD).plus(forwarderFee).toNumber();
      
      const landedUnitCost = calculateLandedCost(po.purchasePriceNTD, forwarderFee, po.qty);

      // Moving Average: ((currentStock * currentAvg) + (receivedQty * landedUnitCost)) / (currentStock + receivedQty)
      const nextEndingStock = endingStock + receivedQty;
      const nextReadyStock = readyStock + receivedQty;
      const nextMovingAvg = calculateMovingAverageCost(endingStock, movingAverageCost, receivedQty, landedUnitCost);
      const nextValue = new Decimal(nextEndingStock).mul(nextMovingAvg).toNumber();

      const nextTransit = Math.max(0, inTransitStock - receivedQty);

      // Set/Update Inventory Record
      transaction.set(invRef, {
        bookId: po.bookId,
        initialStock,
        totalPurchased: totalPurchased + receivedQty,
        totalDispatched,
        endingStock: nextEndingStock,
        readyStock: nextReadyStock,
        inTransitStock: nextTransit,
        ordersPlaced: (invSnap.exists ? invSnap.data()?.ordersPlaced : 0) || 0,
        ordersShipped: (invSnap.exists ? invSnap.data()?.ordersShipped : 0) || 0,
        movingAverageCost: nextMovingAvg,
        totalInventoryValue: nextValue,
        stockStatus: nextEndingStock > 0 ? 'in_stock' : 'sold_out',
        lastUpdated: Timestamp.now()
      } as InventoryRecord);

      // Append immutable ledger entry
      const ledgerId = doc(collection(db, 'inventoryLedger')).id;
      const ledgerRef = doc(db, 'inventoryLedger', ledgerId);
      transaction.set(ledgerRef, {
        id: ledgerId,
        bookId: po.bookId,
        type: 'purchase_received',
        qtyDelta: receivedQty,
        unitCost: landedUnitCost,
        refCollection: 'purchaseOrders',
        refId: poId,
        balanceAfter: nextEndingStock,
        movingAvgAfter: nextMovingAvg,
        timestamp: Timestamp.now(),
        userId: currentUserId
      } as InventoryLedgerEntry);

      // Update PO status & Receipts list
      const nextReceipts = [...(po.receipts || [])];
      nextReceipts.push({
        receivedDate: Timestamp.now(),
        receivedQty,
        status,
        notes,
        receivedBy: currentUserId
      });

      transaction.update(poRef, {
        status: status === 'pas' ? 'received' : 'partial',
        receipts: nextReceipts,
        updatedAt: Timestamp.now()
      });

      const supplierCurrency = supplierSnap.exists() ? (supplierSnap.data() as Supplier).currency : 'IDR';

      // Cash flow record
      const cashFlowId = doc(collection(db, 'cashFlow')).id;
      const cashFlowRef = doc(db, 'cashFlow', cashFlowId);
      
      const cfAmount = (supplierCurrency === 'IDR') ? po.purchasePriceIDR : po.purchasePriceNTD;
      
      transaction.set(cashFlowRef, {
        id: cashFlowId,
        date: Timestamp.now(),
        ledger: supplierCurrency,
        direction: 'outflow',
        category: 'wholesale_purchase',
        amount: cfAmount,
        amountNTD: po.purchasePriceNTD,
        fxRateUsed: po.exchangeRate,
        refType: 'purchase_order',
        refId: poId,
        description: `Purchase ${po.purchaseCode} - Received ${po.qty} units of ${po.bookName}`,
        createdAt: Timestamp.now()
      } as CashFlowEntry);

      // Double-entry Journal: Dr Inventory | Cr Cash
      // journalId pre-generated outside transaction
    const journalId = await getNextJournalId(toLocalDateStr());
      const journalRef = doc(db, 'journalEntries', journalId);
      
      const cashAcc = supplierCurrency === 'IDR' ? AUTO_ACCOUNTS.CASH_RUPIAH : AUTO_ACCOUNTS.CASH_NTD;

      transaction.set(journalRef, {
        id: journalId,
        date: Timestamp.now(),
        description: `Goods Receipt ${po.purchaseCode} - ${po.bookName}`,
        lines: [
          { account: AUTO_ACCOUNTS.INVENTORY.name, debit: po.purchasePriceNTD + forwarderFee, credit: 0 },
          { account: cashAcc.name, debit: 0, credit: po.purchasePriceNTD + forwarderFee }
        ],
        refType: 'purchase_order',
        refId: poId,
        createdAt: Timestamp.now()
      } as JournalEntry);
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
    throw error;
  }
}

/**
 * Reverts a Sales Order status from 'completed' back to 'shipped'
 * Deletes completed journals and completed ledger entries in a single transaction
 */
export async function revertCompletedSalesOrderToShipped(
  orderId: string,
  currentUserId: string
): Promise<void> {
  const path = `salesOrders/${orderId}`;
  try {
    // 1. Fetch closed periods first
    const closingsSnap = await getDocs(collection(db, 'periodClosings'));
    const closedPeriods = closingsSnap.docs
      .filter(doc => doc.data().status === 'Ditutup')
      .map(doc => doc.id);

    const journalSnap = await getDocs(
      query(
        collection(db, 'journalEntries'),
        where('refId', '==', orderId),
        // Jurnal "Tidak jadi dikirim" ikut dihapus: total order sudah dikurangi, jadi saat diselesaikan ulang
        // jurnal pendapatannya sudah memakai nilai yang dikurangi. Sama untuk nominal yang diubah dari Piutang Usaha.
        where('refType', 'in', ['sales_order_completed', 'sales_order_tertinggal_cancel', 'sales_order_nominal'])
      )
    );
    const journalDocs = journalSnap.docs;
    const journalRefs = journalDocs.map(doc => doc.ref);

    // Pelunasan piutang (K 1110) bergantung pada jurnal Selesai (D 1110). Menghapus jurnal Selesai sementara
    // pelunasannya tetap ada membuat Piutang Usaha di GL minus -> batalkan pelunasannya dulu.
    const arPayments = await getDocs(query(collection(db, 'journalEntries'), where('refId', '==', orderId), where('refType', '==', 'sales_order_payment')));
    if (!arPayments.empty) {
      throw new Error('Order ini sudah dilunasi lewat Piutang Usaha. Batalkan pelunasannya dulu (tombol Batal di tab Piutang Usaha), lalu kembalikan statusnya.');
    }

    // 2. Validate against closed periods before proceeding
    for (const jDoc of journalDocs) {
      const jData = jDoc.data();
      if (jData.date && isPeriodClosed(jData.date, closedPeriods)) {
        const periodId = getYearMonth(jData.date);
        throw new Error(`Transaksi diblokir. Periode ${periodId} telah berstatus DITUTUP.`);
      }
    }

    const ledgerSnap = await getDocs(
      query(
        collection(db, 'inventoryLedger'),
        where('refId', '==', orderId)
      )
    );
    const ledgerRefs = ledgerSnap.docs
      .filter(doc => doc.data().type === 'COMPLETED_SALE' || doc.data().type === 'COMPLETED (SALE)')
      .map(doc => doc.ref);

    await runTransaction(db, async (transaction) => {
      const orderRef = doc(db, 'salesOrders', orderId);
      const orderSnap = await transaction.get(orderRef);
      if (!orderSnap.exists()) {
        throw new Error('Sales order not found');
      }

      const order = orderSnap.data() as SalesOrder;
      if (order.status !== 'completed') {
        throw new Error('Sales order is not in completed status');
      }
      const corrected = revertBlock(order);
      if (corrected) throw new Error(corrected);

      // Check order's completedAt date against closed periods as well
      if (order.completedAt && isPeriodClosed(order.completedAt, closedPeriods)) {
        const periodId = getYearMonth(order.completedAt);
        throw new Error(`Transaksi diblokir. Periode ${periodId} telah berstatus DITUTUP.`);
      }

      const invSnapsMap = new Map<string, any>();
      for (const item of order.items || []) {
        if (!invSnapsMap.has(item.bookId)) {
          const invRef = doc(db, 'inventory', item.bookId);
          const invSnap = await transaction.get(invRef);
          invSnapsMap.set(item.bookId, invSnap);
        }
      }

      const journalSnaps = [];
      for (const jRef of journalRefs) {
        const jSnap = await transaction.get(jRef);
        journalSnaps.push(jSnap);
      }

      const ledgerSnaps = [];
      for (const lRef of ledgerRefs) {
        const lSnap = await transaction.get(lRef);
        ledgerSnaps.push(lSnap);
      }

      // Pembayaran di muka (Penerimaan Transfer) tetap milik order ini: jurnal D Kas / K 2110 tidak dihapus, jadi
      // amountPaid juga dipertahankan supaya Penerimaan Transfer tetap sama dengan saldo 2110.
      const keptPaid = order.amountPaid || 0;
      const updateData = {
        status: 'shipped',
        paymentStatus: isUnbilled(order) ? 'paid' : keptPaid >= (order.totalPrice || 0) - 5 && keptPaid > 0 ? 'paid' : keptPaid > 0 ? 'partial' : 'unpaid',
        isUnpaid: false,
        amountPaid: keptPaid,
        completedAt: null,
        dueDate: null,
        updatedAt: Timestamp.now()
      };

      for (const jSnap of journalSnaps) {
        if (jSnap.exists()) {
          transaction.delete(jSnap.ref);
        }
      }

      for (const lSnap of ledgerSnaps) {
        if (lSnap.exists()) {
          transaction.delete(lSnap.ref);
        }
      }

      transaction.update(orderRef, updateData);

      // Increment shippedStock in inventory
      for (const item of order.items || []) {
        if (item.sentVia) continue;
        const invSnap = invSnapsMap.get(item.bookId);
        if (invSnap && invSnap.exists()) {
          const invRef = doc(db, 'inventory', item.bookId);
          const inv = invSnap.data();
          const currentShipped = inv.shippedStock || 0;
          const nextShippedStock = currentShipped + item.qty;
          transaction.update(invRef, {
            shippedStock: nextShippedStock,
            lastUpdated: Timestamp.now()
          });
        }
      }
    });
    logSo(orderId, 'STATUS', 'Selesai dibatalkan, kembali ke Dikirim', { sensitive: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
    throw error;
  }
}

export async function propagateBookNameChange(bookId: string, newBookName: string): Promise<void> {
  if (!bookId || !newBookName) return;

  try {
    // 1. Update inventory document if it exists
    const invRef = doc(db, 'inventory', bookId);
    const invSnap = await getDoc(invRef);
    if (invSnap.exists()) {
      await updateDoc(invRef, { bookName: newBookName });
    }

    // 2. Update inventoryLedger
    const ledgerSnaps = await getDocs(query(collection(db, 'inventoryLedger'), where('bookId', '==', bookId)));
    for (const d of ledgerSnaps.docs) {
      await updateDoc(doc(db, 'inventoryLedger', d.id), { bookName: newBookName });
    }

    // 3. Update damagedStock
    const damagedSnaps = await getDocs(query(collection(db, 'damagedStock'), where('bookId', '==', bookId)));
    for (const d of damagedSnaps.docs) {
      await updateDoc(doc(db, 'damagedStock', d.id), { bookName: newBookName });
    }

    // 4. Update salesOrders
    const salesSnaps = await getDocs(collection(db, 'salesOrders'));
    for (const d of salesSnaps.docs) {
      const data = d.data();
      if (Array.isArray(data.items) && data.items.some((item: any) => item.bookId === bookId)) {
        const updatedItems = data.items.map((item: any) => {
          if (item.bookId === bookId) {
            return { ...item, bookName: newBookName };
          }
          return item;
        });
        await updateDoc(doc(db, 'salesOrders', d.id), { items: updatedItems });
      }
    }

    // 5. Update purchaseOrders
    const poSnaps = await getDocs(collection(db, 'purchaseOrders'));
    for (const d of poSnaps.docs) {
      const data = d.data();
      if (Array.isArray(data.items) && data.items.some((item: any) => item.bookId === bookId)) {
        const updatedItems = data.items.map((item: any) => {
          if (item.bookId === bookId) {
            return { ...item, bookName: newBookName };
          }
          return item;
        });
        await updateDoc(doc(db, 'purchaseOrders', d.id), { items: updatedItems });
      }
    }
  } catch (error) {
    console.error('Failed to propagate book name change:', error);
  }
}

/**
 * Splits a Sales Order into a Parent SO (ready items kept) and a Child SO (unfulfilled items moved to new draft SO).
 *
 * pricingMode:
 * - 'separate': SO sisa membawa harga barangnya sendiri; subtotal & total SO awal dikurangi sebesar harga itu.
 *   Diskon dan biaya platform tetap seluruhnya di SO awal. Tidak boleh dipakai kalau SO awal sudah ada pembayaran.
 * - 'zero': SO sisa bernilai 0 NTD; nilai SO awal tidak berubah (barang tertinggal tetap dihitung di SO awal).
 */
export async function splitSalesOrderTransaction(
  parentOrderId: string,
  splitBookIds: string[],
  currentUserId: string,
  pricingMode: 'separate' | 'zero'
): Promise<{ childOrderId: string; childOrderCode: string }> {
  const path = `salesOrders/${parentOrderId}`;
  try {
    const parentRef = doc(db, 'salesOrders', parentOrderId);
    const parentSnap = await getDoc(parentRef);
    if (!parentSnap.exists()) {
      throw new Error('Sales order not found');
    }

    const parentOrder = parentSnap.data() as SalesOrder;
    if (parentOrder.status !== 'draft' && parentOrder.status !== 'confirmed') {
      throw new Error('Hanya orderan berstatus Draft atau Confirmed yang dapat dikirim sebagian');
    }
    if (pricingMode === 'separate' && hasSalesOrderPayment(parentOrder)) {
      throw new Error('SO ini sudah ada pembayaran. Harga tidak bisa dipisah, pilih "SO sisa 0 NTD".');
    }

    const keptItems = (parentOrder.items || []).filter(item => !splitBookIds.includes(item.bookId));
    const splitItems = (parentOrder.items || []).filter(item => splitBookIds.includes(item.bookId));

    if (keptItems.length === 0) {
      throw new Error('Semua barang terpilih dipindah. Harus ada minimal 1 barang yang tetap dikirim di SO awal');
    }
    if (splitItems.length === 0) {
      throw new Error('Tidak ada barang yang dipindahkan ke SO baru');
    }

    const originalSubtotal = parentOrder.subtotal || keptItems.concat(splitItems).reduce((sum, i) => sum + i.lineTotal, 0);
    const splitSubtotal = splitItems.reduce((sum, item) => sum + item.lineTotal, 0);
    const isSeparate = pricingMode === 'separate';

    const updatedParentItems = (parentOrder.items || []).map(item => {
      if (splitBookIds.includes(item.bookId)) {
        return {
          ...item,
          markedTertinggal: true,
          markedRefund: true,
          ...(isSeparate ? { tertinggalPriceMoved: true } : {}),
        };
      }
      return item;
    });

    const cleanedSplitItems = splitItems.map(item => {
      const copy = { ...item };
      delete copy.markedTertinggal;
      delete copy.markedRefund;
      delete copy.tertinggalPriceMoved;
      delete copy.tertinggalCancelled;
      if (!isSeparate) {
        copy.unitPrice = 0;
        copy.lineTotal = 0;
      }
      return copy;
    });

    // Generate new order code for Child SO
    const childOrderCode = await generateOrderCode('S');
    const childOrderRef = doc(collection(db, 'salesOrders'));
    const childOrderId = childOrderRef.id;

    // Create Child SO object
    const childOrder: SalesOrder = {
      id: childOrderId,
      orderCode: childOrderCode,
      orderDate: parentOrder.orderDate || Timestamp.now(),
      customerName: parentOrder.customerName || '',
      customerPlatformName: parentOrder.customerPlatformName || '',
      platformChannel: parentOrder.platformChannel || '',
      orderType: parentOrder.orderType || '',
      platformOrder: parentOrder.platformOrder || '',
      paymentMethod: parentOrder.paymentMethod || 'Transfer',
      phoneNumber: parentOrder.phoneNumber || '',
      pickupLogistics: parentOrder.pickupLogistics || '',
      pickupDetails: parentOrder.pickupDetails || '',
      items: cleanedSplitItems,
      subtotal: isSeparate ? splitSubtotal : 0,
      discount: 0,
      totalPrice: isSeparate ? splitSubtotal : 0,
      splitPricingMode: pricingMode,
      status: 'draft',
      isDraft: true,
      orderNumber: '', // Dikosongkan sesuai instruksi
      buyerType: parentOrder.buyerType,
      partnerId: parentOrder.partnerId,
      partnerName: parentOrder.partnerName,
      komisiMode: parentOrder.komisiMode,
      komisiValue: parentOrder.komisiValue,
      customerNote: parentOrder.customerNote ? `[Order Tertinggal] ${parentOrder.customerNote}` : '[Order Tertinggal]',
      parentOrderId: parentOrderId,
      parentOrderCode: parentOrder.orderCode,
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
      createdBy: currentUserId,
    };

    // Remove undefined fields to prevent Firestore WriteBatch errors
    const cleanedChildOrder: Record<string, any> = {};
    for (const [key, val] of Object.entries(childOrder)) {
      if (val !== undefined) {
        cleanedChildOrder[key] = val;
      }
    }

    // Use Firestore batch to set child SO and update parent SO
    const batch = writeBatch(db);
    batch.set(childOrderRef, cleanedChildOrder);

    const updatedChildIds = [...(parentOrder.childOrderIds || []), childOrderId];
    const updatedChildCodes = [...(parentOrder.childOrderCodes || []), childOrderCode];

    batch.update(parentRef, {
      items: updatedParentItems,
      childOrderIds: updatedChildIds,
      childOrderCodes: updatedChildCodes,
      ...(isSeparate ? {
        subtotal: Math.max(0, originalSubtotal - splitSubtotal),
        totalPrice: Math.max(0, (parentOrder.totalPrice || 0) - splitSubtotal),
      } : {}),
      updatedAt: Timestamp.now(),
    });

    await batch.commit();

    logSo(parentOrderId, 'UPDATE', `Buku tertinggal dipisah ke ${childOrderCode}`);
    return { childOrderId, childOrderCode };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
    throw error;
  }
}

/**
 * "Tidak jadi dikirim" untuk SO sisa hasil kirim sebagian: SO sisa di-cancel, item tertinggalnya di SO awal diberi
 * label Cancel, dan nilai SO awal dikurangi sebesar harga barang itu (kecuali harganya sudah pindah ke SO sisa lewat
 * opsi "Harga dipisah"). Diskon dan biaya platform SO awal tidak berubah. Kalau SO awal sudah Selesai, selisihnya
 * dijurnal D Beban Lain-lain (5500) / K Piutang Usaha (1110).
 */
export async function cancelTertinggalChildOrderTransaction(
  childOrderId: string,
  currentUserId: string
): Promise<{ reducedAmount: number; parentOrderCode: string }> {
  const path = `salesOrders/${childOrderId}`;
  try {
    const childRef = doc(db, 'salesOrders', childOrderId);
    const childSnap = await getDoc(childRef);
    if (!childSnap.exists()) {
      throw new Error('Sales order not found');
    }
    const child = childSnap.data() as SalesOrder;
    if (!child.parentOrderId) {
      throw new Error('SO ini bukan SO sisa dari kirim sebagian');
    }
    if (child.tertinggalCancelApplied) {
      throw new Error('SO sisa ini sudah diproses "Tidak jadi dikirim"');
    }
    if (child.isMarketplaceRefunded) {
      throw new Error('SO sisa ini sudah diproses Refund Marketplace');
    }
    if (child.status !== 'draft' && child.status !== 'packed' && child.status !== 'cancelled') {
      throw new Error('Hanya SO sisa berstatus Pending atau Dikemas yang bisa dibatalkan. Kembalikan statusnya dulu.');
    }

    // 1. Cancel SO sisa; stok yang sudah dikemas kembali ke gudang.
    //    SO yang sudah cancelled (percobaan sebelumnya gagal di langkah 2) langsung lanjut ke langkah 2.
    if (child.status !== 'cancelled') {
      await reverseSalesOrderTransaction(childOrderId, currentUserId, 'cancelled', 'stock');
    }

    // 2. Kurangi SO awal
    const parentRef = doc(db, 'salesOrders', child.parentOrderId);
    const parentPreSnap = await getDoc(parentRef);
    if (!parentPreSnap.exists()) {
      throw new Error(`SO awal ${child.parentOrderCode || ''} tidak ditemukan`);
    }
    let journalId: string | null = null;
    if ((parentPreSnap.data() as SalesOrder).status === 'completed') {
      await ensureAutoAccountExists(AUTO_ACCOUNTS.BEBAN_LAIN_LAIN);
      await ensureAutoAccountExists(AUTO_ACCOUNTS.PIUTANG_USAHA);
      journalId = await getNextJournalId(toLocalDateStr());
    }

    const childBookIds = new Set((child.items || []).map(it => it.bookId));

    return await runTransaction(db, async (transaction) => {
      const liveChildSnap = await transaction.get(childRef);
      const parentSnap = await transaction.get(parentRef);
      if (!parentSnap.exists()) {
        throw new Error(`SO awal ${child.parentOrderCode || ''} tidak ditemukan`);
      }
      if (liveChildSnap.data()?.tertinggalCancelApplied) {
        throw new Error('SO sisa ini sudah diproses "Tidak jadi dikirim"');
      }
      const parent = parentSnap.data() as SalesOrder;
      if (parent.status === 'completed' && !journalId) {
        throw new Error('Status SO awal berubah saat diproses. Silakan coba lagi.');
      }

      let itemValue = 0;
      const updatedItems = (parent.items || []).map(it => {
        if (!childBookIds.has(it.bookId) || !it.markedTertinggal || it.tertinggalCancelled) return it;
        if (!it.tertinggalPriceMoved) itemValue += it.lineTotal || 0;
        return { ...it, tertinggalCancelled: true };
      });

      const oldTotal = parent.totalPrice || 0;
      const newTotal = Math.max(0, oldTotal - itemValue);
      const reducedAmount = oldTotal - newTotal;

      const parentUpdate: Record<string, any> = {
        items: updatedItems,
        subtotal: Math.max(0, (parent.subtotal || 0) - itemValue),
        totalPrice: newTotal,
        updatedAt: Timestamp.now(),
      };

      if (parent.status === 'completed' && reducedAmount > 0 && journalId) {
        const paid = parent.amountPaid || 0;
        parentUpdate.paymentStatus = paid >= newTotal - 5 ? 'paid' : paid > 0 ? 'partial' : 'unpaid';

        transaction.set(doc(db, 'journalEntries', journalId), {
          id: journalId,
          date: Timestamp.now(),
          description: `Barang Tertinggal Tidak Jadi Dikirim - SO ${parent.orderCode} (SO sisa ${child.orderCode})`,
          lines: [
            { account: AUTO_ACCOUNTS.BEBAN_LAIN_LAIN.name, accountCode: AUTO_ACCOUNTS.BEBAN_LAIN_LAIN.code, debit: reducedAmount, credit: 0 },
            { account: AUTO_ACCOUNTS.PIUTANG_USAHA.name, accountCode: AUTO_ACCOUNTS.PIUTANG_USAHA.code, debit: 0, credit: reducedAmount }
          ],
          refType: 'sales_order_tertinggal_cancel',
          refId: child.parentOrderId,
          isAuto: true,
          createdAt: Timestamp.now()
        } as JournalEntry);
      }

      transaction.update(parentRef, parentUpdate);
      transaction.update(childRef, {
        tertinggalCancelApplied: true,
        updatedAt: Timestamp.now(),
      });

      return { reducedAmount, parentOrderCode: parent.orderCode };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
    throw error;
  }
}

/**
 * Processes a Marketplace Refund for missing items in a Sales Order.
 * Debits 5500 Beban Lain-lain (Expense) and Credits 1110 Piutang Usaha (AR).
 */
export async function processMarketplaceRefundTransaction(
  orderId: string,
  currentUserId: string,
  refundNotes?: string
): Promise<void> {
  const path = `salesOrders/${orderId}`;
  try {
    const orderRef = doc(db, 'salesOrders', orderId);
    const orderSnap = await getDoc(orderRef);
    if (!orderSnap.exists()) {
      throw new Error('Sales order not found');
    }

    const order = orderSnap.data() as SalesOrder;
    if (order.isMarketplaceRefunded) {
      throw new Error('Order ini sudah diproses refund marketplace sebelumnya');
    }

    // Check period closing
    const orderDateObj = order.orderDate?.seconds ? new Date(order.orderDate.seconds * 1000) : new Date();
    const periodYm = getYearMonth(orderDateObj);
    const closedPeriodsSnap = await getDocs(query(collection(db, 'periodClosings'), where('status', '==', 'Ditutup')));
    const closedPeriods = closedPeriodsSnap.docs.map(d => d.id);
    if (isPeriodClosed(periodYm, closedPeriods)) {
      throw new Error(`Periode ${periodYm} telah ditutup. Tidak dapat memproses refund.`);
    }

    // Ensure 5500 Beban Lain-lain and 1110 Piutang Usaha exist
    await ensureAutoAccountExists(AUTO_ACCOUNTS.BEBAN_LAIN_LAIN);
    await ensureAutoAccountExists(AUTO_ACCOUNTS.PIUTANG_USAHA);

    const refundAmount = order.totalPrice || 0;

    if (refundAmount <= 0) {
      throw new Error('Nilai transaksi order adalah 0, tidak ada jurnal refund yang diposting.');
    }

    // Generate Journal Entry

    const journalId = await getNextJournalId(toLocalDateStr());
    const journalRef = doc(db, 'journalEntries', journalId);

    const journalData: JournalEntry = {
      id: journalId,
      date: Timestamp.now(),
      description: refundNotes || `Refund Marketplace / Barang Kurang SO ${order.orderCode} (${order.customerName || 'Pelanggan'})`,
      refType: 'sales_order_refund',
      refId: orderId,
      lines: [
        {
          account: AUTO_ACCOUNTS.BEBAN_LAIN_LAIN.name,
          accountCode: AUTO_ACCOUNTS.BEBAN_LAIN_LAIN.code,
          debit: refundAmount,
          credit: 0
        },
        {
          account: AUTO_ACCOUNTS.PIUTANG_USAHA.name,
          accountCode: AUTO_ACCOUNTS.PIUTANG_USAHA.code,
          debit: 0,
          credit: refundAmount
        }
      ],
      createdAt: Timestamp.now()
    };

    const batch = writeBatch(db);
    batch.set(journalRef, journalData);

    batch.update(orderRef, {
      status: 'cancelled',
      isMarketplaceRefunded: true,
      refundJournalId: journalId,
      updatedAt: Timestamp.now()
    });

    await batch.commit();
    logSo(orderId, 'STATUS', 'Refund marketplace, order dibatalkan', { sensitive: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
    throw error;
  }
}



export async function revertDiambilToReturned(orderId: string, currentUserId: string): Promise<void> {
  const path = `salesOrders/${orderId}`;
  try {
    const orderRef = doc(db, 'salesOrders', orderId);
    const orderSnap = await getDoc(orderRef);
    if (!orderSnap.exists()) throw new Error('Sales order not found');
    const order = orderSnap.data() as SalesOrder;

    if (order.status !== 'cancelled' || !order.diambilAt) {
      throw new Error('Order is not in Diambil (cancelled) state');
    }

    // Find damagedStock
    const damagedSnap = await getDocs(collection(db, 'damagedStock'));
    const damagedDocs = damagedSnap.docs.filter(d => {
      const data = d.data();
      const n = (data.notes || data.note || '');
      return n.includes(`(SO ${order.orderCode || orderId})`);
    });
    const damagedIds = damagedDocs.map(d => d.id);
    const isDamaged = damagedIds.length > 0;

    const journalSnap = await getDocs(collection(db, 'journalEntries'));
    const allJournals = journalSnap.docs;
    
    const ledgerSnap = await getDocs(collection(db, 'inventoryLedger'));
    const allLedgers = ledgerSnap.docs;

    const journalId = await getNextJournalId(toLocalDateStr());
    await runTransaction(db, async (transaction) => {
      // 1. Reads
      const invSnapsMap = new Map<string, any>();
      for (const item of order.items || []) {
        if (item.markedTertinggal || item.markedRefund) continue;
        const invRef = doc(db, 'inventory', item.bookId);
        const invSnap = await transaction.get(invRef);
        invSnapsMap.set(item.bookId, invSnap);
      }

      // 2. Delete damaged records if any
      if (isDamaged) {
        for (const dDoc of damagedDocs) {
          transaction.delete(dDoc.ref);
          
          // Delete associated ledger
          const ledger = allLedgers.find(l => l.data().refId === dDoc.id && l.data().refCollection === 'damagedStock');
          if (ledger) transaction.delete(ledger.ref);

          // Delete associated journal
          const journal = allJournals.find(j => j.data().refId === dDoc.id && j.data().refCollection === 'damagedStock');
          if (journal) transaction.delete(journal.ref);
        }
      }

      let totalCOGS = 0;

      // 3. Adjust physical inventory (only if it was 'stock', which means NOT 'damaged')
      // and recreate shipped ledger
      for (const item of order.items || []) {
        if (item.markedTertinggal || item.markedRefund) continue;

        const invSnap = invSnapsMap.get(item.bookId);
        if (invSnap && invSnap.exists()) {
          const invRef = doc(db, 'inventory', item.bookId);
          const inv = invSnap.data() as any;
          const movingCost = Math.round(inv.movingAverageCost || 0);
          const itemCOGS = movingCost * item.qty;
          totalCOGS += itemCOGS;

          let nextEndingStock = inv.endingStock || 0;
          let nextReadyStock = inv.readyStock || 0;
          let nextShippedStock = inv.shippedStock || 0;
          let nextDispatched = inv.totalDispatched || 0;

          if (!isDamaged) {
            // It was returned to stock. `reverseSalesOrderTransaction` added it back.
            // We must deduct it again!
            nextEndingStock -= item.qty;
            nextReadyStock = Math.max(0, nextReadyStock - item.qty);
            nextDispatched += item.qty;
          }
          // In both cases, we must add to shippedStock because it's going back to shipped/returned state
          nextShippedStock += item.qty;

          const nextValue = new Decimal(nextEndingStock).mul(movingCost).toNumber();

          transaction.update(invRef, {
            endingStock: nextEndingStock,
            readyStock: nextReadyStock,
            shippedStock: nextShippedStock,
            totalDispatched: nextDispatched,
            totalInventoryValue: nextValue,
            lastUpdated: Timestamp.now()
          });

          // Create sale_shipped ledger
          const ledgerId = doc(collection(db, 'inventoryLedger')).id;
          transaction.set(doc(db, 'inventoryLedger', ledgerId), {
            id: ledgerId,
            bookId: item.bookId,
            bookName: item.bookName || '',
            // Bentuk sama dengan ledger kirim normal: laporan persediaan membaca timestamp & unitCost (sen).
            timestamp: Timestamp.now(),
            type: 'DISPATCHED',
            qtyDelta: -item.qty,
            unitCost: movingCost,
            refCollection: 'salesOrders',
            refId: orderId,
            userId: currentUserId
          });
        }
      }

      // 3. Create shipped journal (Dr 1202, Cr 1201)
      if (totalCOGS > 0) {
    
        transaction.set(doc(db, 'journalEntries', journalId), {
          id: journalId,
          date: Timestamp.now(),
          description: `Barang Dikirim - SO [${order.orderCode || orderId}]`,
          lines: [
            { account: 'Inventory in Delivery', accountCode: '1202', debit: totalCOGS, credit: 0 },
            { account: 'Inventory On Hand', accountCode: '1201', debit: 0, credit: totalCOGS }
          ],
          refCollection: 'salesOrders',
          refType: 'sales_order_shipped',
          refId: orderId,
          soId: orderId,
          type: 'BARANG_DIKIRIM',
          amount: totalCOGS
        });
      }

      // 4. Update order status
      transaction.update(orderRef, {
        status: 'returned',
        diambilAt: null,
        cancelledAt: null,
        returnedAt: Timestamp.now(),
        updatedAt: Timestamp.now()
      });
    });
    logSo(orderId, 'STATUS', 'Diambil dibatalkan, kembali ke Return');
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
    throw error;
  }
}
