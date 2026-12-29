// Mesin perhitungan persediaan perpetual, diekstrak dari InventoryTab.tsx.
//
// Modul ini SENGAJA nol import dari 'firebase/firestore' supaya bisa di-require
// dari skrip Node (firebase-admin) di scripts/verify-perpetual-parity.cjs. Itulah
// yang memungkinkan gate parity membandingkan kode LAMA vs kode BARU secara
// langsung, bukan membandingkan angka baru dengan angka lama yang diingat-ingat.
//
// Fungsi berawalan `legacy` adalah salinan apa adanya dari implementasi yang
// sudah berjalan di produksi. JANGAN "dirapikan" - satu-satunya gunanya adalah
// jadi acuan kebenaran. Termasuk perilaku yang secara teknis keliru: mis. ledger
// bertipe 'stock_surplus' (ditulis oleh penyesuaian "Barang Lebih") tidak
// diperlakukan sebagai inflow di sini, sehingga penyesuaian surplus menggerakkan
// Kontrol Stok tapi tidak Laporan Bulanan. Itu bug nyata, tapi memperbaikinya
// adalah perubahan terpisah yang butuh verifikasi sendiri - parity berarti
// "identik dengan hari ini", bukan "benar".

import { FALLBACK_NTD_PER_IDR } from './exchangeRateConstants';
import { getTimestampMs } from './order-dates';
import { soldItems, WRONG_SHIP_REF } from './wrong-ship';

/** Semua koleksi yang dibutuhkan mesin ini, dalam bentuk polos (tanpa tipe SDK). */
export interface PerpetualData {
  inventoryList: any[];
  ledgerEntries: any[];
  purchaseOrders: any[];
  salesOrders: any[];
  journals: any[];
  freightIn: any[];
  damagedRecords: any[];
  books?: any[];
}

export interface PerpetualState {
  runningStock: number;
  runningValueCents: number;
  currentAverageCost: number;
}

export interface ReportRow {
  book: any;
  hargaRataRata: number;
  stokAwal: number;
  stokMasuk: number;
  stokKeluar: number;
  rusak: number;
  stokAkhir: number;
  totalNilaiStok: number;
  minStock: number;
}

// ---------------------------------------------------------------------------
// Helper tanggal - menangani Timestamp Firestore, {seconds}, dan nilai mentah.
// Penanganan defensif ini ada karena field tanggal di koleksi-koleksi ini
// tipenya memang campur (lihat catatan di src/lib/query-bounds.ts).
// ---------------------------------------------------------------------------

export const parseEventDate = (timestamp: any): Date => {
  if (!timestamp) return new Date(0);
  if (typeof timestamp.toDate === 'function') return timestamp.toDate();
  if (typeof timestamp.seconds === 'number') return new Date(timestamp.seconds * 1000);
  return new Date(timestamp);
};

export const isTimestampInMonth = (timestamp: any, monthStr: string): boolean => {
  if (!timestamp) return false;
  let date: Date;
  if (timestamp && typeof timestamp.toDate === 'function') {
    date = timestamp.toDate();
  } else if (timestamp && typeof timestamp.seconds === 'number') {
    date = new Date(timestamp.seconds * 1000);
  } else {
    date = new Date(timestamp);
  }

  if (isNaN(date.getTime())) return false;

  const [year, month] = monthStr.split('-').map(Number);
  return date.getFullYear() === year && (date.getMonth() + 1) === month;
};

/**
 * Qty buku ini dalam satu penerimaan PO - aturan yang sama dengan getBookQtyInReceipt di db-helpers
 * (dipakai HPP saat SO dikirim), supaya freight per buku di laporan sama dengan yang masuk HPP.
 * Penerimaan PO multi-judul menyimpan rinciannya di `r.items` (qtyReceived); dulu hanya
 * `receivedQtyDetails` yang dibaca, sehingga seluruh freight jatuh ke po.bookId (judul pertama).
 */
export const getBookQtyInReceipt = (po: any, r: any, bookId: string): number => {
  if (!r) return 0;
  if (Array.isArray(r.items)) {
    const it = r.items.find((x: any) => x.bookId === bookId);
    return it ? it.qtyReceived || 0 : 0;
  }
  if (Array.isArray(r.receivedQtyDetails)) {
    const d = r.receivedQtyDetails.find((x: any) => x.bookId === bookId);
    return d ? d.qty || 0 : 0;
  }
  const poItems = po.items || [];
  if (poItems.length === 0) return po.bookId === bookId ? r.receivedQty || 0 : 0;
  const item = poItems.find((x: any) => x.bookId === bookId);
  if (!item) return 0;
  if (poItems.length === 1) return r.receivedQty || 0;
  const totalPoQty = poItems.reduce((a: number, x: any) => a + (x.qty || 0), 0) || 1;
  return Math.round(((item.qty || 0) / totalPoQty) * (r.receivedQty || 0));
};

/**
 * `nowMs` disuntikkan (bukan Timestamp.now()) supaya modul ini bebas dari SDK
 * Firestore dan supaya skrip parity bisa menyamakan "sekarang" di kedua sisi.
 */
export const getCapitalizationTimestamp = (fRec: any, journalsList: any[], nowMs: number) => {
  if (fRec.capitalizationJournalId) {
    const j = journalsList.find((x) => x.id === fRec.capitalizationJournalId);
    if (j && j.date) return j.date;
  }
  return fRec.createdAt || { seconds: Math.floor(nowMs / 1000) };
};

// ---------------------------------------------------------------------------
// Implementasi LAMA - acuan kebenaran untuk gate parity. Jangan diubah.
// ---------------------------------------------------------------------------

export function legacyCalculatePerpetualInventoryState(
  bookId: string,
  data: PerpetualData,
  upToMonthStr?: string,
  nowMs: number = Date.now(),
): PerpetualState {
  const { inventoryList, ledgerEntries, purchaseOrders, salesOrders, journals, freightIn } = data;

  const bookInventory = inventoryList.find((i) => i.bookId === bookId);
  const initialStock = bookInventory ? (bookInventory.initialStock || 0) : 0;
  const initialCost = 0; // MUST be calculated from actual journals, not cache

  let runningStock = initialStock;
  let runningValueCents = initialStock * initialCost;
  let currentAverageCost = initialCost;

  let endOfMonth: Date | null = null;
  if (upToMonthStr) {
    const [year, month] = upToMonthStr.split('-').map(Number);
    endOfMonth = new Date(year, month, 1); // Next month start, exclusive
  }

  // 1. PO Receipts (Barang Masuk) - from actual inventory ledger, not cached PO receipts
  const poReceiptEvents = ledgerEntries
    .filter((e) => e.bookId === bookId && e.type === 'purchase_received' && e.reversed !== true)
    .map((entry) => {
      let cost = 0;
      if (entry.unitCost !== undefined && entry.unitCost !== null && entry.unitCost > 0) {
        cost = (entry.qtyDelta || 0) * entry.unitCost;
      } else {
        const po = purchaseOrders.find((p) => p.id === entry.refId);
        if (po) {
          if (po.items && po.items.length > 0) {
            const poItem = po.items.find((it: any) => it.bookId === bookId);
            if (poItem) {
              const discount = po.discount || 0;
              const totalQtyOrdered = po.items.reduce((acc: number, it: any) => acc + (it.qty || 0), 0) || 1;
              const diskon_per_buku = discount * ((poItem.qty || 0) / totalQtyOrdered);
              const netItemPriceNTDTotal = (poItem.priceNTDTotal || 0) - diskon_per_buku;
              const netUnitCost = poItem.qty > 0 ? (netItemPriceNTDTotal / poItem.qty) : (poItem.pricePerItem || 0);
              cost = (entry.qtyDelta || 0) * netUnitCost;
            } else {
              cost = (entry.qtyDelta || 0) * (entry.unitCost || 0);
            }
          } else {
            // Legacy PO: po.purchasePriceNTD is already net!
            const netUnitCost = po.qty > 0 ? (po.purchasePriceNTD / po.qty) : (po.pricePerUnitNTD || 0);
            cost = (entry.qtyDelta || 0) * netUnitCost;
          }
        } else {
          cost = (entry.qtyDelta || 0) * (entry.unitCost || 0);
        }
      }
      return {
        type: 'purchase_received',
        timestamp: entry.timestamp,
        qtyDelta: entry.qtyDelta || 0,
        cost: cost,
        refId: entry.refId,
        id: entry.id,
      };
    });

  // 2. Freight Capitalization (Freight Dikapitalisasi)
  const bookPos = purchaseOrders.filter((p) =>
    p.status !== 'cancelled' &&
    p.receipts && p.receipts.length > 0 &&
    (p.bookId === bookId || (p.items && p.items.some((it: any) => it.bookId === bookId)))
  );

  const isFreightCodeCapitalized = (fCode: string): boolean => {
    const cleanFCode = fCode.toUpperCase().trim();
    const fRecord = freightIn.find((f) => f.freightCode?.toUpperCase().trim() === cleanFCode);
    if (fRecord && fRecord.isCapitalized) return true;
    return journals.some((j) =>
      (j.freightCode?.toUpperCase() === cleanFCode || j.refId?.toUpperCase() === cleanFCode) &&
      (j.description || '').toUpperCase().includes('KAPITALISASI')
    );
  };

  const freightCapitalizationEvents: any[] = [];
  freightIn.forEach((fRec) => {
    if (!fRec.freightCode) return;
    if (!isFreightCodeCapitalized(fRec.freightCode)) return;

    const fCode = fRec.freightCode.toUpperCase().trim();

    // Total received qty for all books under this freight code
    let totalQtyReceivedInFreight = 0;
    purchaseOrders.forEach((p) => {
      if (p.receipts && p.receipts.length > 0) {
        p.receipts.forEach((rx: any) => {
          if (rx.kodeEkspedisi && rx.kodeEkspedisi.toUpperCase().trim() === fCode) {
            totalQtyReceivedInFreight += rx.receivedQty || 0;
          }
        });
      } else if (p.kodeEkspedisi && p.kodeEkspedisi.toUpperCase().trim() === fCode) {
        totalQtyReceivedInFreight += p.qtyReceived || p.qty || 0;
      }
    });

    if (totalQtyReceivedInFreight <= 0) return;

    const totalFreightNTDCents = fRec.totalHargaPengirimanNTD
      ? Math.round(fRec.totalHargaPengirimanNTD * 100)
      : Math.round((fRec.totalKg || 0) * (fRec.ratePerKg || 0) * (fRec.exchangeRate || FALLBACK_NTD_PER_IDR) * 100);

    // Now find each receipt batch of our book under this freight
    bookPos.forEach((po) => {
      po.receipts.forEach((r: any) => {
        if (r.kodeEkspedisi && r.kodeEkspedisi.toUpperCase().trim() === fCode) {
          const qtyReceived = getBookQtyInReceipt(po, r, bookId);
          if (qtyReceived > 0) {
            const freightAllocatedCents = Math.round((qtyReceived / totalQtyReceivedInFreight) * totalFreightNTDCents);
            const timestamp = getCapitalizationTimestamp(fRec, journals, nowMs);

            freightCapitalizationEvents.push({
              type: 'freight_capitalized',
              timestamp: timestamp,
              freightCode: fRec.freightCode,
              freightAllocatedCents: freightAllocatedCents,
            });
          }
        }
      });
    });
  });

  // 3. Outflows (Sales and Damaged Stock)
  const activeSalesOrders = salesOrders.filter((so) => {
    if (so.status !== 'completed') return false;
    return so.items && so.items.some((it: any) => it.bookId === bookId);
  });

  // Value only actually leaves the 1201+1202 pool when the sale is confirmed 'completed' (Dr HPP
  // / Cr 1202) - dispatch (Dr 1202 / Cr 1201) is just an internal transfer that keeps the combined
  // balance unchanged. Use that completed-journal date as the outflow timestamp so the value
  // reduction lands in the same month the journal actually posted it. Falls back to the dispatch
  // ledger timestamp, then orderDate/createdAt, if no completed COGS journal exists yet (legacy data).
  const dispatchedLedgerEntries = ledgerEntries.filter((e) => e.bookId === bookId && e.type === 'DISPATCHED' && e.reversed !== true);
  const completedCogsJournals = journals.filter((j) => j.refType === 'sales_order_completed' && (j.lines || []).some((l: any) => (l.accountCode || '').trim() === '1202'));

  const salesOutflows = activeSalesOrders.map((so) => {
    const item = so.items.find((it: any) => it.bookId === bookId);
    const qty = item?.qty || 0;
    const completedJournal = completedCogsJournals.find((j) => j.refId === so.id);
    const dispatchEntry = dispatchedLedgerEntries.find((e) => e.refId === so.id);
    return {
      type: 'outflow',
      timestamp: completedJournal ? completedJournal.date : (dispatchEntry ? dispatchEntry.timestamp : (so.orderDate || so.createdAt)),
      qtyDelta: qty,
      refId: so.id,
      id: so.id,
    };
  });

  const damagedOutflows = ledgerEntries
    .filter((e) => e.bookId === bookId && e.reversed !== true && e.type === 'damaged_stock')
    .map((entry) => ({
      type: 'outflow',
      timestamp: entry.timestamp,
      qtyDelta: Math.abs(entry.qtyDelta || 0),
      refId: entry.refId,
      id: entry.id,
    }));

  const outflowEvents = [...salesOutflows, ...damagedOutflows];

  // Combine and sort chronologically
  const allEvents = [...poReceiptEvents, ...freightCapitalizationEvents, ...outflowEvents];

  allEvents.sort((a, b) => {
    const dateA = parseEventDate(a.timestamp).getTime();
    const dateB = parseEventDate(b.timestamp).getTime();
    if (dateA !== dateB) return dateA - dateB;

    const getOrder = (type: string) => {
      if (type === 'purchase_received') return 1;
      if (type === 'freight_capitalized') return 2;
      return 3; // outflow
    };
    return getOrder(a.type) - getOrder(b.type);
  });

  // Process one by one
  for (const event of allEvents) {
    if (endOfMonth && parseEventDate(event.timestamp) >= endOfMonth) {
      break;
    }

    if (event.type === 'purchase_received') {
      runningStock += (event as any).qtyDelta;
      runningValueCents += (event as any).cost;
      if (runningStock > 0) {
        currentAverageCost = runningValueCents / runningStock;
      } else {
        currentAverageCost = 0;
      }
    } else if (event.type === 'freight_capitalized') {
      runningValueCents += (event as any).freightAllocatedCents;
      if (runningStock > 0) {
        currentAverageCost = runningValueCents / runningStock;
      } else {
        currentAverageCost = 0;
      }
    } else if (event.type === 'outflow') {
      const hppCents = (event as any).qtyDelta * currentAverageCost;
      runningStock = Math.max(0, runningStock - (event as any).qtyDelta);
      runningValueCents = Math.max(0, runningValueCents - hppCents);
    }
  }

  return {
    runningStock,
    runningValueCents,
    currentAverageCost,
  };
}

// ---------------------------------------------------------------------------
// Implementasi CEPAT - hasilnya wajib identik dengan yang legacy di atas.
// Dijaga oleh scripts/verify-perpetual-parity.cjs (semua buku x semua bulan).
//
// Idenya: versi legacy memindai ulang seluruh koleksi untuk SETIAP buku. Di sini
// semua pemindaian itu dilakukan SEKALI di buildPerpetualIndex, hasilnya disimpan
// di Map, lalu tiap buku cuma melakukan fold atas event miliknya sendiri.
// ---------------------------------------------------------------------------

type PEvent =
  | { type: 'purchase_received'; timeMs: number; qtyDelta: number; cost: number }
  | { type: 'freight_capitalized'; timeMs: number; freightAllocatedCents: number }
  // costCents = HPP yang benar-benar diposting ke jurnal. null berarti tidak ada
  // jurnal yang mengunci nilainya (data legacy) - fold jatuh ke rata-rata berjalan.
  | { type: 'outflow'; timeMs: number; qtyDelta: number; costCents: number | null }
  // Koreksi nilai tanpa qty (jurnal inventory_value_adjustment), mis. sisa freight buku yang sudah habis -> HPP.
  | { type: 'value_adjustment'; timeMs: number; valueCents: number };

const ORDER: Record<PEvent['type'], number> = {
  purchase_received: 1,
  freight_capitalized: 2,
  outflow: 3,
  value_adjustment: 4,
};

export interface PerpetualIndex {
  initialStockByBook: Map<string, number>;
  /** Sudah terurut (waktu asc, lalu tipe) - fold tinggal jalan. */
  eventsByBook: Map<string, PEvent[]>;
  /** Agregat bulanan untuk buildReportRows, kunci `bookId|YYYY-MM`. */
  stokMasukByBookMonth: Map<string, number>;
  stokKeluarByBookMonth: Map<string, number>;
  rusakByBookMonth: Map<string, number>;
}

const push = <T>(m: Map<string, T[]>, k: string, v: T) => {
  const a = m.get(k);
  if (a) a.push(v); else m.set(k, [v]);
};
const bump = (m: Map<string, number>, k: string, v: number) => m.set(k, (m.get(k) || 0) + v);

/** `YYYY-MM` dari nilai tanggal apa pun, atau null kalau tidak bisa diparse. */
function monthKeyOf(ts: any): string | null {
  if (!ts) return null;
  const d = parseEventDate(ts);
  const t = d.getTime();
  if (isNaN(t)) return null;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function buildPerpetualIndex(data: PerpetualData, nowMs: number = Date.now()): PerpetualIndex {
  const { inventoryList, ledgerEntries, purchaseOrders, salesOrders, journals, freightIn, damagedRecords } = data;

  // -- saldo awal ---------------------------------------------------------
  // legacy memakai .find (kecocokan PERTAMA), jadi jangan menimpa kalau sudah ada.
  const initialStockByBook = new Map<string, number>();
  for (const inv of inventoryList) {
    if (inv.bookId !== undefined && !initialStockByBook.has(inv.bookId)) {
      initialStockByBook.set(inv.bookId, inv.initialStock || 0);
    }
  }

  // -- indeks PO ----------------------------------------------------------
  const poById = new Map<string, any>();
  for (const p of purchaseOrders) if (!poById.has(p.id)) poById.set(p.id, p);
  const validPoIds = new Set(purchaseOrders.map((p) => p.id));

  // Biaya per unit hasil alokasi diskon, dihitung sekali per (po, buku).
  const netUnitCostCache = new Map<string, number | null>();
  function netUnitCostFor(po: any, bookId: string): number | null {
    const k = `${po.id}|${bookId}`;
    const hit = netUnitCostCache.get(k);
    if (hit !== undefined) return hit;
    let val: number | null;
    if (po.items && po.items.length > 0) {
      const poItem = po.items.find((it: any) => it.bookId === bookId);
      if (poItem) {
        const discount = po.discount || 0;
        const totalQtyOrdered = po.items.reduce((acc: number, it: any) => acc + (it.qty || 0), 0) || 1;
        const diskon_per_buku = discount * ((poItem.qty || 0) / totalQtyOrdered);
        const netItemPriceNTDTotal = (poItem.priceNTDTotal || 0) - diskon_per_buku;
        val = poItem.qty > 0 ? (netItemPriceNTDTotal / poItem.qty) : (poItem.pricePerItem || 0);
      } else {
        val = null; // legacy jatuh ke entry.unitCost
      }
    } else {
      val = po.qty > 0 ? (po.purchasePriceNTD / po.qty) : (po.pricePerUnitNTD || 0);
    }
    netUnitCostCache.set(k, val);
    return val;
  }

  // -- freight: kode mana yang sudah dikapitalisasi -----------------------
  // legacy memanggil journals.some() per (buku x freight); di sini satu lintasan.
  const capitalizedCodes = new Set<string>();
  for (const f of freightIn) {
    const c = f.freightCode?.toUpperCase().trim();
    if (c && f.isCapitalized) capitalizedCodes.add(c);
  }
  for (const j of journals) {
    if (!(j.description || '').toUpperCase().includes('KAPITALISASI')) continue;
    const a = j.freightCode?.toUpperCase();
    const b = j.refId?.toUpperCase();
    if (a) capitalizedCodes.add(a.trim());
    if (b) capitalizedCodes.add(b.trim());
  }
  // legacy membandingkan j.freightCode?.toUpperCase() === cleanFCode TANPA trim di
  // sisi jurnal, jadi simpan juga varian tanpa-trim supaya cocok persis.
  for (const j of journals) {
    if (!(j.description || '').toUpperCase().includes('KAPITALISASI')) continue;
    if (j.freightCode?.toUpperCase()) capitalizedCodes.add(j.freightCode.toUpperCase());
    if (j.refId?.toUpperCase()) capitalizedCodes.add(j.refId.toUpperCase());
  }

  const journalById = new Map<string, any>();
  for (const j of journals) if (!journalById.has(j.id)) journalById.set(j.id, j);

  // total qty seluruh buku per kode freight - legacy menghitung ulang ini di dalam
  // loop per-buku, padahal nilainya global.
  const freightTotalQtyByCode = new Map<string, number>();
  for (const p of purchaseOrders) {
    if (p.receipts && p.receipts.length > 0) {
      for (const rx of p.receipts) {
        const c = rx.kodeEkspedisi?.toUpperCase().trim();
        if (c) bump(freightTotalQtyByCode, c, rx.receivedQty || 0);
      }
    } else if (p.kodeEkspedisi) {
      const c = p.kodeEkspedisi.toUpperCase().trim();
      bump(freightTotalQtyByCode, c, p.qtyReceived || p.qty || 0);
    }
  }

  const eventsByBook = new Map<string, PEvent[]>();

  // -- 1. penerimaan PO dari ledger ---------------------------------------
  for (const e of ledgerEntries) {
    if (e.type !== 'purchase_received' || e.reversed === true || !e.bookId) continue;
    let cost = 0;
    if (e.unitCost !== undefined && e.unitCost !== null && e.unitCost > 0) {
      cost = (e.qtyDelta || 0) * e.unitCost;
    } else {
      const po = poById.get(e.refId);
      if (po) {
        const nuc = netUnitCostFor(po, e.bookId);
        cost = (e.qtyDelta || 0) * (nuc === null ? (e.unitCost || 0) : nuc);
      } else {
        cost = (e.qtyDelta || 0) * (e.unitCost || 0);
      }
    }
    push(eventsByBook, e.bookId, {
      type: 'purchase_received', timeMs: parseEventDate(e.timestamp).getTime(),
      qtyDelta: e.qtyDelta || 0, cost,
    });
  }

  // -- 2. kapitalisasi freight --------------------------------------------
  // legacy: freightIn -> (bookPos milik buku) -> receipts. Dibalik jadi satu
  // lintasan PO -> receipts -> receivedQtyDetails yang memancarkan (buku, kode, qty).
  for (const fRec of freightIn) {
    if (!fRec.freightCode) continue;
    const fCode = fRec.freightCode.toUpperCase().trim();
    if (!capitalizedCodes.has(fCode)) continue;

    const totalQty = freightTotalQtyByCode.get(fCode) || 0;
    if (totalQty <= 0) continue;

    const totalFreightNTDCents = fRec.totalHargaPengirimanNTD
      ? Math.round(fRec.totalHargaPengirimanNTD * 100)
      : Math.round((fRec.totalKg || 0) * (fRec.ratePerKg || 0) * (fRec.exchangeRate || FALLBACK_NTD_PER_IDR) * 100);

    const timeMs = parseEventDate(getCapitalizationTimestamp(fRec, journals, nowMs)).getTime();

    // Jurnal kapitalisasi baru menyimpan pembagian per buku: hanya bagian buku yang masih di gudang yang masuk
    // persediaan (inventoryCents); bagian buku yang sudah dikirim langsung jadi HPP. Laporan memakai angka itu
    // persis supaya tetap sama dengan GL 1201.
    const capJournal = fRec.capitalizationJournalId ? journalById.get(fRec.capitalizationJournalId) : null;
    if (capJournal && Array.isArray(capJournal.freightAllocations)) {
      for (const a of capJournal.freightAllocations) {
        if (a.bookId && a.inventoryCents) push(eventsByBook, a.bookId, { type: 'freight_capitalized', timeMs, freightAllocatedCents: a.inventoryCents });
      }
      continue;
    }

    const emit = (bookId: string, qty: number) => {
      if (!bookId || qty <= 0) return;
      push(eventsByBook, bookId, {
        type: 'freight_capitalized', timeMs,
        freightAllocatedCents: Math.round((qty / totalQty) * totalFreightNTDCents),
      });
    };

    for (const po of purchaseOrders) {
      if (po.status === 'cancelled') continue;

      if (po.receipts && po.receipts.length > 0) {
        for (const r of po.receipts) {
          if (!r.kodeEkspedisi || r.kodeEkspedisi.toUpperCase().trim() !== fCode) continue;
          // Setiap judul di PO mendapat bagian sesuai qty-nya di penerimaan ini
          const bookIds = new Set<string>(po.items && po.items.length > 0 ? po.items.map((it: any) => it.bookId) : [po.bookId]);
          for (const bid of bookIds) if (bid) emit(bid, getBookQtyInReceipt(po, r, bid));
        }
        continue;
      }

      // Bentuk legacy: kode ekspedisi ada di LEVEL PO dan PO-nya tidak punya
      // array `receipts` sama sekali. Penyebut (freightTotalQtyByCode) sudah
      // menghitung bentuk ini sejak dulu, tapi pembilangnya tidak - sehingga
      // freight-nya masuk GL lewat jurnal kapitalisasi tapi tidak pernah
      // dialokasikan ke buku mana pun. Itulah selisih NT$761,18 pada AX2607S29TG.
      if (po.kodeEkspedisi && po.kodeEkspedisi.toUpperCase().trim() === fCode) {
        const poQty = po.qtyReceived || po.qty || 0;
        if (poQty <= 0) continue;
        if (po.items && po.items.length > 0) {
          // Pecah menurut qty tiap item supaya total alokasinya tetap = poQty.
          for (const it of po.items) emit(it.bookId, it.qtyReceived || it.qty || 0);
        } else {
          emit(po.bookId, poQty);
        }
      }
    }
  }

  // -- 3. keluar: penjualan completed + barang rusak ----------------------
  // legacy: journals.filter(...) per buku, lalu .find per SO. Di sini satu Map.
  const completedCogsJournalBySo = new Map<string, any>();
  for (const j of journals) {
    if (j.refType !== 'sales_order_completed') continue;
    if (!(j.lines || []).some((l: any) => (l.accountCode || '').trim() === '1202')) continue;
    if (!completedCogsJournalBySo.has(j.refId)) completedCogsJournalBySo.set(j.refId, j);
  }
  // dispatch per (buku, SO) - legacy mem-filter ledger per buku lalu .find per SO
  const dispatchByBookSo = new Map<string, any>();
  const dispatchMonthByBookSo = new Map<string, string | null>();
  for (const e of ledgerEntries) {
    if (e.type !== 'DISPATCHED' || e.reversed === true || !e.bookId) continue;
    const k = `${e.bookId}|${e.refId}`;
    if (!dispatchByBookSo.has(k)) {
      dispatchByBookSo.set(k, e);
      dispatchMonthByBookSo.set(k, monthKeyOf(e.timestamp));
    }
  }

  const stokKeluarByBookMonth = new Map<string, number>();
  // Salah kirim yang dikoreksi sesudah Selesai: buku keluar-masuk 1201 menurut jurnal koreksinya
  const movesBySo = new Map<string, any[]>();
  for (const j of journals) if (j.refType === WRONG_SHIP_REF && Array.isArray(j.stockMoves)) push(movesBySo, j.refId, j);

  for (const raw of salesOrders) {
    if (raw.status !== 'completed' || !Array.isArray(raw.items)) continue;
    const so = { ...raw, items: soldItems(raw) };
    for (const j of movesBySo.get(so.id) || []) for (const m of j.stockMoves) {
      const month = monthKeyOf(j.date);
      if (month) bump(stokKeluarByBookMonth, `${m.bookId}|${month}`, -m.qty);
      push(eventsByBook, m.bookId, { type: 'outflow', timeMs: parseEventDate(j.date).getTime(), qtyDelta: -m.qty, costCents: -m.cents });
    }
    const completedJournal = completedCogsJournalBySo.get(so.id);

    // HPP yang benar-benar dikreditkan ke 1202 oleh jurnal order ini. Laporan
    // WAJIB mengurangi persis sebesar ini, bukan menghitung ulang rata-rata
    // bergerak sendiri - kalau tidak, nilai persediaan laporan tidak akan pernah
    // cocok dengan buku besar (jurnal mengunci HPP saat barang DIKIRIM, sedangkan
    // rata-rata bergerak bisa berubah sebelum order DISELESAIKAN).
    const journalCogsCents = completedJournal
      ? (completedJournal.lines || []).reduce(
          (a: number, l: any) => a + ((l.accountCode || '').trim() === '1202' ? (l.credit || 0) : 0), 0)
      : null;

    // legacy memakai items.find(...) - buku yang sama muncul dua kali di satu SO
    // hanya dihitung sekali, jadi de-duplikasi di sini juga.
    const seen = new Set<string>();
    const perBook: Array<{ bookId: string; qty: number; ts: any; month: string | null; raw: number }> = [];

    for (const it of so.items) {
      if (!it.bookId || seen.has(it.bookId)) continue;
      seen.add(it.bookId);
      const first = so.items.find((x: any) => x.bookId === it.bookId);
      const qty = first?.qty || 0;

      const k = `${it.bookId}|${so.id}`;
      const dispatchEntry = dispatchByBookSo.get(k);
      const ts = completedJournal ? completedJournal.date
        : (dispatchEntry ? dispatchEntry.timestamp : (so.orderDate || so.createdAt));

      // agregat bulanan stokKeluar - urutan resolusinya harus sama persis dengan legacy
      let month: string | null;
      if (completedJournal) {
        month = monthKeyOf(completedJournal.date);
      } else if (dispatchEntry) {
        month = dispatchMonthByBookSo.get(k) ?? null;
      } else {
        month = monthKeyOf(so.orderDate || so.createdAt);
      }
      if (month) bump(stokKeluarByBookMonth, `${it.bookId}|${month}`, qty);

      perBook.push({ bookId: it.bookId, qty, ts, month, raw: (first?.cogsSnapshot || 0) * qty });
    }

    // Bagi HPP jurnal ke tiap buku menurut cogsSnapshot-nya, dengan bagian
    // terakhir menyerap sisa pembulatan - pola yang sama dipakai
    // completeSalesOrderTransaction saat memecah paidCogs/freeCogs. Dengan begitu
    // jumlah alokasi per buku SELALU sama persis dengan angka di jurnal.
    const totalRaw = perBook.reduce((a, p) => a + p.raw, 0);
    let remaining = journalCogsCents;

    perBook.forEach((p, i) => {
      let costCents: number | null = null;
      if (remaining !== null) {
        if (i === perBook.length - 1) {
          costCents = remaining;
        } else {
          const portion = totalRaw > 0 ? Math.round((p.raw / totalRaw) * journalCogsCents!) : 0;
          costCents = portion;
          remaining -= portion;
        }
      }
      push(eventsByBook, p.bookId, {
        type: 'outflow',
        timeMs: parseEventDate(p.ts).getTime(),
        qtyDelta: p.qty,
        // null = tidak ada jurnal completed (data legacy) -> fold pakai rata-rata berjalan
        costCents,
      });
    });
  }

  for (const e of ledgerEntries) {
    if (e.type !== 'damaged_stock' || e.reversed === true || !e.bookId) continue;
    const qty = Math.abs(e.qtyDelta || 0);
    // Jurnal barang rusak mengkredit 1201 sebesar qty x unitCost yang tersimpan di
    // baris ledger ini. Pakai angka yang sama supaya laporan dan GL bergerak sama.
    const unit = e.unitCost;
    push(eventsByBook, e.bookId, {
      type: 'outflow', timeMs: parseEventDate(e.timestamp).getTime(),
      qtyDelta: qty,
      costCents: (unit !== undefined && unit !== null) ? qty * unit : null,
    });
  }

  // Barang lebih (stock opname): jurnalnya mendebit 1201 sebesar qty x unitCost di baris ledger ini.
  // Dulu diabaikan, sehingga laporan lebih kecil dari GL (selisih NT$5.290,53 opname 28/09/2026).
  for (const e of ledgerEntries) {
    if (e.type !== 'stock_surplus' || e.reversed === true || !e.bookId) continue;
    const qty = Math.abs(e.qtyDelta || 0);
    push(eventsByBook, e.bookId, {
      type: 'purchase_received', timeMs: parseEventDate(e.timestamp).getTime(),
      qtyDelta: qty, cost: qty * (e.unitCost || 0),
    });
  }

  // Koreksi nilai persediaan per buku (tanpa qty). Jurnalnya D/K 1201 sebesar jumlah bookValueAdjustments.
  for (const j of journals) {
    if (j.refType !== 'inventory_value_adjustment' || !Array.isArray(j.bookValueAdjustments)) continue;
    const timeMs = parseEventDate(j.date).getTime();
    for (const a of j.bookValueAdjustments) {
      if (a.bookId && a.valueCents) push(eventsByBook, a.bookId, { type: 'value_adjustment', timeMs, valueCents: a.valueCents });
    }
  }

  // -- urutkan sekali per buku --------------------------------------------
  for (const evs of eventsByBook.values()) {
    evs.sort((a, b) => (a.timeMs !== b.timeMs ? a.timeMs - b.timeMs : ORDER[a.type] - ORDER[b.type]));
  }

  // -- agregat bulanan sisanya --------------------------------------------
  const stokMasukByBookMonth = new Map<string, number>();
  for (const e of ledgerEntries) {
    if (e.type !== 'purchase_received' || !e.bookId || !validPoIds.has(e.refId)) continue;
    const m = monthKeyOf(e.timestamp);
    if (m) bump(stokMasukByBookMonth, `${e.bookId}|${m}`, e.qtyDelta || 0);
  }

  // damagedStock berisi barang rusak/kurang DAN barang lebih: barang lebih masuk kolom Stok Masuk,
  // bukan Rusak, supaya stok awal + masuk - keluar - rusak = stok akhir.
  const rusakByBookMonth = new Map<string, number>();
  for (const rec of damagedRecords) {
    if (!rec.bookId || !rec.date) continue;
    const k = `${rec.bookId}|${String(rec.date).slice(0, 7)}`;
    const isSurplus = rec.adjustmentType === 'Barang Lebih' || rec.type === 'surplus';
    bump(isSurplus ? stokMasukByBookMonth : rusakByBookMonth, k, Math.abs(rec.qty || 0));
  }

  return { initialStockByBook, eventsByBook, stokMasukByBookMonth, stokKeluarByBookMonth, rusakByBookMonth };
}

/** Fold sekali jalan, mengambil snapshot di dua cutoff sekaligus. */
export function computePerpetualStates(
  index: PerpetualIndex,
  bookId: string,
  prevMonthStr: string,
  currMonthStr: string,
): { prev: PerpetualState; curr: PerpetualState } {
  const cut = (mStr: string) => {
    const [y, m] = mStr.split('-').map(Number);
    return new Date(y, m, 1).getTime(); // awal bulan berikutnya, eksklusif
  };
  const prevCut = cut(prevMonthStr);
  const currCut = cut(currMonthStr);

  const initialStock = index.initialStockByBook.get(bookId) || 0;
  let runningStock = initialStock;
  let runningValueCents = 0; // legacy: initialCost selalu 0
  let currentAverageCost = 0;

  let prev: PerpetualState | null = null;
  const events = index.eventsByBook.get(bookId);

  if (events) {
    for (const ev of events) {
      // legacy melakukan replay terpisah per cutoff dan BREAK di event pertama yang
      // >= cutoff. Karena event sudah urut, ambil snapshot saat melewati batas.
      if (prev === null && ev.timeMs >= prevCut) {
        prev = { runningStock, runningValueCents, currentAverageCost };
      }
      if (ev.timeMs >= currCut) break;

      if (ev.type === 'purchase_received') {
        runningStock += ev.qtyDelta;
        runningValueCents += ev.cost;
        currentAverageCost = runningStock > 0 ? runningValueCents / runningStock : 0;
      } else if (ev.type === 'freight_capitalized') {
        runningValueCents += ev.freightAllocatedCents;
        currentAverageCost = runningStock > 0 ? runningValueCents / runningStock : 0;
      } else if (ev.type === 'value_adjustment') {
        runningValueCents += ev.valueCents;
        currentAverageCost = runningStock > 0 ? runningValueCents / runningStock : 0;
      } else {
        // Jurnal yang menang: kalau HPP-nya sudah dikunci di jurnal, kurangi persis
        // sebesar itu. Hanya data legacy tanpa jurnal yang jatuh ke rata-rata berjalan.
        const authoritative = ev.costCents !== null;
        const hppCents = authoritative ? ev.costCents! : ev.qtyDelta * currentAverageCost;
        runningStock = Math.max(0, runningStock - ev.qtyDelta);
        // Nilai TIDAK diklem ke 0 saat angkanya berasal dari jurnal. Klem itu dulu
        // menahan nilai yang sudah dikreditkan buku besar, sehingga total laporan
        // tidak akan pernah bisa sama dengan GL. Kalau sebuah buku jadi negatif,
        // artinya GL membebankan HPP lebih besar dari nilai masuk yang tercatat untuk
        // buku itu - itu inkonsistensi data nyata yang memang harus terlihat, bukan
        // disembunyikan. scripts/verify-inventory-reconciliation.ts menandainya.
        runningValueCents = authoritative
          ? runningValueCents - hppCents
          : Math.max(0, runningValueCents - hppCents);
      }
    }
  }

  if (prev === null) prev = { runningStock, runningValueCents, currentAverageCost };
  return { prev, curr: { runningStock, runningValueCents, currentAverageCost } };
}

export function buildReportRows(
  index: PerpetualIndex,
  books: any[],
  selectedMonth: string,
): ReportRow[] {
  const [y, m] = selectedMonth.split('-').map(Number);
  const prevMonthStr = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;

  return books.map((book) => {
    const { prev, curr } = computePerpetualStates(index, book.id, prevMonthStr, selectedMonth);
    const k = `${book.id}|${selectedMonth}`;
    return {
      book,
      hargaRataRata: curr.currentAverageCost,
      stokAwal: prev.runningStock,
      stokMasuk: index.stokMasukByBookMonth.get(k) || 0,
      stokKeluar: index.stokKeluarByBookMonth.get(k) || 0,
      rusak: index.rusakByBookMonth.get(k) || 0,
      stokAkhir: curr.runningStock,
      totalNilaiStok: curr.runningValueCents,
      minStock: book.minOrder || 0,
    };
  });
}

export function legacyBuildReportRows(
  data: PerpetualData,
  selectedMonth: string,
  nowMs: number = Date.now(),
): ReportRow[] {
  const { books = [], ledgerEntries, purchaseOrders, salesOrders, journals, damagedRecords } = data;

  return books.map((book) => {
    // Get previous month string
    const [y, m] = selectedMonth.split('-').map(Number);
    let prevMonthStr = '';
    if (m === 1) {
      prevMonthStr = `${y - 1}-12`;
    } else {
      prevMonthStr = `${y}-${String(m - 1).padStart(2, '0')}`;
    }

    const stateAtPrevMonth = legacyCalculatePerpetualInventoryState(book.id, data, prevMonthStr, nowMs);
    const stateAtSelectedMonth = legacyCalculatePerpetualInventoryState(book.id, data, selectedMonth, nowMs);

    const stokAwal = stateAtPrevMonth.runningStock;
    const stokAkhir = stateAtSelectedMonth.runningStock;
    const totalNilaiStok = stateAtSelectedMonth.runningValueCents;
    const hargaRataRata = stateAtSelectedMonth.currentAverageCost;

    // Monthly activities
    const currentMonthEntries = ledgerEntries.filter((e) => e.bookId === book.id && isTimestampInMonth(e.timestamp, selectedMonth));
    const stokMasuk = currentMonthEntries
      .filter((e) => e.type === 'purchase_received' && purchaseOrders.some((p) => p.id === e.refId))
      .reduce((acc, cur) => acc + (cur.qtyDelta || 0), 0);

    const dispatchedThisMonth = currentMonthEntries.filter((e) => e.type === 'DISPATCHED');
    const stokKeluar = salesOrders
      .filter((so) => {
        if (so.status !== 'completed') return false;
        const completedJournal = journals.find((j) => j.refType === 'sales_order_completed' && j.refId === so.id && (j.lines || []).some((l: any) => (l.accountCode || '').trim() === '1202'));
        if (completedJournal) return isTimestampInMonth(completedJournal.date, selectedMonth);
        const dispatchEntry = dispatchedThisMonth.find((e) => e.refId === so.id);
        if (dispatchEntry) return true;
        const hasAnyDispatchEntry = ledgerEntries.some((e) => e.bookId === book.id && e.type === 'DISPATCHED' && e.refId === so.id);
        if (hasAnyDispatchEntry) return false; // dispatched, but in a different month
        const ts = so.orderDate || so.createdAt; // legacy fallback: no dispatch ledger entry at all
        return ts && isTimestampInMonth(ts, selectedMonth);
      })
      .reduce((acc, so) => {
        const item = so.items?.find((i: any) => i.bookId === book.id);
        return acc + (item?.qty || 0);
      }, 0);

    const rusak = damagedRecords
      .filter((rec) => rec.bookId === book.id && rec.date && rec.date.startsWith(selectedMonth))
      .reduce((acc, cur) => acc + (cur.qty || 0), 0);

    return {
      book,
      hargaRataRata,
      stokAwal,
      stokMasuk,
      stokKeluar,
      rusak,
      stokAkhir,
      totalNilaiStok,
      minStock: book.minOrder || 0,
    };
  });
}

/**
 * Pembagian biaya satu Freight-In ke tiap buku menurut qty yang diterima dengan kode freight itu. Aturannya sama
 * dengan alokasi di buildPerpetualIndex (per penerimaan, dibulatkan per penerimaan), dijumlah per buku. Dipakai saat
 * menjurnal kapitalisasi untuk memisahkan bagian buku yang masih di gudang (1201) dan yang sudah dikirim (HPP).
 */
export function freightBookAllocations(fRec: any, purchaseOrders: any[], totalCents: number): { bookId: string; qty: number; cents: number }[] {
  const fCode = String(fRec.freightCode || '').toUpperCase().trim();
  if (!fCode) return [];
  let totalQty = 0;
  for (const p of purchaseOrders) {
    if (p.receipts && p.receipts.length > 0) {
      for (const rx of p.receipts) if (rx.kodeEkspedisi?.toUpperCase().trim() === fCode) totalQty += rx.receivedQty || 0;
    } else if (p.kodeEkspedisi?.toUpperCase().trim() === fCode) {
      totalQty += p.qtyReceived || p.qty || 0;
    }
  }
  if (totalQty <= 0) return [];
  const byBook = new Map<string, { bookId: string; qty: number; cents: number }>();
  const add = (bookId: string, qty: number) => {
    if (!bookId || qty <= 0) return;
    const cur = byBook.get(bookId) || { bookId, qty: 0, cents: 0 };
    cur.qty += qty;
    cur.cents += Math.round((qty / totalQty) * totalCents);
    byBook.set(bookId, cur);
  };
  for (const po of purchaseOrders) {
    if (po.status === 'cancelled') continue;
    if (po.receipts && po.receipts.length > 0) {
      for (const r of po.receipts) {
        if (!r.kodeEkspedisi || r.kodeEkspedisi.toUpperCase().trim() !== fCode) continue;
        const bookIds = new Set<string>(po.items && po.items.length > 0 ? po.items.map((it: any) => it.bookId) : [po.bookId]);
        for (const bid of bookIds) if (bid) add(bid, getBookQtyInReceipt(po, r, bid));
      }
      continue;
    }
    if (po.kodeEkspedisi && po.kodeEkspedisi.toUpperCase().trim() === fCode) {
      if (po.items && po.items.length > 0) for (const it of po.items) add(it.bookId, it.qtyReceived || it.qty || 0);
      else add(po.bookId, po.qtyReceived || po.qty || 0);
    }
  }
  const list = [...byBook.values()];
  // Sisa pembulatan ke buku dengan qty terbesar supaya jumlahnya persis totalCents.
  const diff = totalCents - list.reduce((a, x) => a + x.cents, 0);
  if (diff && list.length) list.sort((a, b) => b.qty - a.qty)[0].cents += diff;
  return list;
}

/**
 * Dari `stock` buku di gudang, berapa yang datang lewat kiriman ini. Buku yang datang lebih dulu dianggap keluar lebih
 * dulu, jadi stok yang tersisa milik penerimaan terbaru. Tanpa ini, satu buku sisa diaku oleh setiap kiriman yang
 * dijurnal bersamaan dan menanggung ongkir buku yang sudah terjual (#S261111005: HPP 429,98, seharusnya 285,21).
 */
export function stockOfFreight(freightCode: string, bookId: string, stock: number, purchaseOrders: any[]): number {
  const norm = (c: any) => String(c || '').toUpperCase().trim(), code = norm(freightCode);
  const lots: { ms: number; key: string; code: string; qty: number }[] = [];
  for (const po of purchaseOrders) {
    if (po.status === 'cancelled') continue;
    if (po.receipts && po.receipts.length > 0) {
      po.receipts.forEach((r: any, i: number) => {
        const qty = getBookQtyInReceipt(po, r, bookId);
        if (qty > 0) lots.push({ ms: getTimestampMs(r.receivedDate) || 0, key: `${po.id}#${i}`, code: norm(r.kodeEkspedisi), qty });
      });
      continue;
    }
    // PO lama tanpa `receipts`: hanya yang sudah diterima
    const items = po.items && po.items.length > 0 ? po.items : [po];
    for (const it of items) {
      const qty = it.bookId === bookId ? it.qtyReceived || (po.status === 'received' ? it.qty || 0 : 0) : 0;
      if (qty > 0) lots.push({ ms: getTimestampMs(po.lastUpdated) || getTimestampMs(po.purchaseDate) || 0, key: po.id, code: norm(po.kodeEkspedisi), qty });
    }
  }
  lots.sort((a, b) => b.ms - a.ms || String(b.key).localeCompare(String(a.key)));
  let left = Math.max(0, stock), mine = 0;
  for (const lot of lots) {
    const take = Math.min(lot.qty, left);
    left -= take;
    if (lot.code === code) mine += take;
  }
  return mine;
}

/**
 * Pisahkan alokasi freight per buku menjadi bagian persediaan dan HPP menurut stok yang masih di gudang
 * dan datang lewat kiriman ini (`stockOfFreight`). Buku yang sudah habis/terkirim tidak boleh menahan biaya freight di 1201.
 */
export function splitFreightAllocations(
  allocs: { bookId: string; qty: number; cents: number }[],
  onHandByBook: Map<string, number>,
) {
  return allocs.map((a) => {
    const onHandQty = Math.max(0, onHandByBook.get(a.bookId) || 0);
    const inventoryCents = Math.round(a.cents * Math.min(1, a.qty > 0 ? onHandQty / a.qty : 0));
    return { ...a, onHandQty, inventoryCents, cogsCents: a.cents - inventoryCents };
  });
}
