// Aturan daftar Stok & Value: kelompok buku, saran beli, pembeli yang menunggu, gerak gudang, dan isi stock opname.
// Angka stoknya sendiri tetap dari getAllBooksStockData (inventory-utils.ts).
// Modul ini murni (tanpa Firebase dan React): scripts/test-stock-list.ts.
import { isSk } from './wrong-ship';
import type { SalesOrder } from '../types';
import { getOrderDateMs, getTimestampMs, shortDate } from './order-dates';
import { isOpenPo, poCode } from './purchase-list';
import { displayCode, displayName } from './sales-row-view';

const DAY = 86_400_000;
/** Jendela "laku": 90 hari terakhir */
export const SOLD_DAYS = 90;
/** Laku sebanyak ini dalam 90 hari tanpa stok minimum = diingatkan */
export const SOLD_NEEDS_MIN = 3;

export type StockKind = 'minus' | 'min' | 'laku' | 'aman' | 'habis';

export interface StockRow {
  id: string;
  title: string;
  cover: string;
  gudang: number;
  jalan: number;
  dipesan: number;
  /** Gudang + jalan - dipesan, sama dengan kolom Stok yang lama */
  sisa: number;
  dikirim: number;
  dikemas: number;
  min: number;
  laku: number;
  kind: StockKind;
  /** Ada di gudang tapi tidak terjual 90 hari */
  diam: boolean;
  /** Jumlah yang disarankan dibeli, 0 kalau tidak perlu */
  beli: number;
  /** Modal rata-rata per buku, sen NTD */
  modal: number;
}

const pendingItems = (o: SalesOrder) => (o.status === 'draft' || !o.status) && Array.isArray(o.items) ? o.items.filter((it) => !it.markedTertinggal && !it.markedRefund) : [];

/** Buku terjual per judul dalam 90 hari: dari tanggal order, tanpa yang draft, batal, dan return. */
export const soldCounts = (orders: SalesOrder[], now: number = Date.now()): Map<string, number> => {
  const from = now - SOLD_DAYS * DAY, out = new Map<string, number>();
  for (const o of orders) {
    if (o.isDraft || isSk(o) || o.status === 'cancelled' || o.status === 'returned' || !Array.isArray(o.items)) continue;
    if (getOrderDateMs(o) < from) continue;
    for (const it of o.items) if (it.bookId && !it.markedTertinggal && !it.markedRefund) out.set(it.bookId, (out.get(it.bookId) || 0) + (it.qty || 0));
  }
  return out;
};

/** Perkiraan laku sebulan, dibulatkan ke atas */
export const perMonth = (laku: number): number => Math.ceil(laku / 3);

const kindOf = (sisa: number, min: number, laku: number): StockKind => {
  if (sisa < 0) return 'minus';
  if (min > 0 && sisa <= min) return 'min';
  if (sisa > 0) return 'aman';
  return laku >= SOLD_NEEDS_MIN ? 'laku' : 'habis';
};

/** Cukup sampai stok minimum atau laku sebulan, mana yang lebih besar. Yang kurang atau menyentuh minimum paling sedikit 1. */
export const suggestBuy = (sisa: number, min: number, laku: number): number => {
  const kind = kindOf(sisa, min, laku);
  if (kind === 'aman' || kind === 'habis') return 0;
  return Math.max(1, Math.max(min, perMonth(laku)) - sisa);
};

export const stockRows = (books: any[], inventoryList: any[], sold: Map<string, number>): StockRow[] => {
  const cost = new Map<string, number>(inventoryList.map((i): [string, number] => [i.bookId, i.movingAverageCost > 0 ? i.movingAverageCost : 0]));
  return books.filter((b) => b?.bookName).map((b) => {
    const laku = sold.get(b.id) || 0, min = b.minStok || 0, sisa = b.stok || 0;
    return {
      id: b.id, title: b.bookName, cover: b.cover || '', gudang: b.stokDigudang || 0, jalan: b.stokDalamPerjalanan || 0, dipesan: b.stokDiorder || 0, sisa,
      dikirim: b.stokDikirim || 0, dikemas: b.stokDikemas || 0, min, laku, kind: kindOf(sisa, min, laku), diam: (b.stokDigudang || 0) > 0 && laku === 0,
      beli: suggestBuy(sisa, min, laku), modal: cost.get(b.id) || 0,
    };
  });
};

/** Yang membuat Sisa tidak persis gudang + jalan - dipesan: return yang belum diambil kembali, dan order draft. */
export const gapOf = (r: Pick<StockRow, 'gudang' | 'jalan' | 'dipesan' | 'sisa'>): number => r.sisa - (r.gudang + r.jalan - r.dipesan);

const byTitle = (a: StockRow, b: StockRow) => a.title.localeCompare(b.title);
export const bySold = (a: StockRow, b: StockRow) => b.laku - a.laku || a.sisa - b.sisa || byTitle(a, b);
export const byShort = (a: StockRow, b: StockRow) => a.sisa - b.sisa || bySold(a, b);
export const byValue = (a: StockRow, b: StockRow) => b.modal * b.gudang - a.modal * a.gudang || b.gudang - a.gudang || byTitle(a, b);

/** Semua kata harus ada di judulnya, urutan bebas. */
export const matchesTitle = (title: string, text: string): boolean => {
  const t = title.toLowerCase();
  return text.toLowerCase().split(/\s+/).every((w) => t.includes(w));
};

// ===== Rincian buku =====
export type WaitState = 'gudang' | 'po' | 'belum' | 'draft';
export interface Waiter { order: SalesOrder; qty: number; state: WaitState }
export const WAIT_LABEL: Record<WaitState, string> = { gudang: 'Ada di gudang', po: 'Dapat dari PO', belum: 'Belum kebagian', draft: 'Masih draft' };

/** Order yang memesan buku ini dan belum dikemas, yang paling lama di depan. Stok gudang dibagi dulu, sisanya dari PO berjalan. */
export const waitersOfBook = (row: Pick<StockRow, 'id' | 'gudang' | 'jalan'>, orders: SalesOrder[]): Waiter[] => {
  const list: Waiter[] = orders.flatMap((order) => {
    const qty = pendingItems(order).reduce((n, it) => n + (it.bookId === row.id ? it.qty || 0 : 0), 0);
    return qty ? [{ order, qty, state: order.isDraft ? 'draft' as const : 'belum' as const }] : [];
  }).sort((a, b) => getOrderDateMs(a.order) - getOrderDateMs(b.order) || String(a.order.orderCode).localeCompare(String(b.order.orderCode)));
  let left = Math.max(0, row.gudang);
  for (const w of list) if (w.state === 'belum' && w.qty <= left) { w.state = 'gudang'; left -= w.qty; }
  left += row.jalan;
  for (const w of list) if (w.state === 'belum' && w.qty <= left) { w.state = 'po'; left -= w.qty; }
  return list;
};

export interface Move { id: string; ms: number; date: string; title: string; sub: string; qty: number; left: number }
const SALE_SENT = ['DISPATCHED', 'sale_shipped'], SALE_DONE = ['COMPLETED_SALE', 'COMPLETED (SALE)'];

/** Masuk dan keluar gudang satu buku dari inventoryLedger, yang terbaru di atas, dengan sisa setelah tiap gerak. */
export const movesOf = (bookId: string, d: { ledgerEntries: any[]; inventoryList: any[]; salesOrders: any[]; purchaseOrders: any[]; damagedRecords: any[] }, now?: number): Move[] => {
  const mine = d.ledgerEntries.filter((e) => e.bookId === bookId && e.reversed !== true);
  const find = (list: any[], id: string) => list.find((x) => x.id === id);
  let left = d.inventoryList.find((i) => i.bookId === bookId)?.initialStock || 0;
  return mine.flatMap((e) => {
    const ms = getTimestampMs(e.timestamp) || 0;
    const base = { id: e.id || `${e.type}-${e.refId}`, ms, date: shortDate(ms, now), qty: e.qtyDelta || 0, left: 0 };
    if (e.type === 'purchase_received') {
      const po = find(d.purchaseOrders, e.refId);
      return [{ ...base, title: 'Masuk dari pembelian', sub: po ? poCode(po) : 'PO sudah dihapus' }];
    }
    if (e.type === 'damaged_stock' || e.type === 'stock_surplus') {
      const rec = find(d.damagedRecords, e.refId);
      return [{ ...base, title: rec?.adjustmentType || (e.type === 'stock_surplus' ? 'Barang Lebih' : 'Barang Rusak'), sub: [rec?.docNo, rec?.notes].filter(Boolean).join(', ') }];
    }
    const so = SALE_SENT.includes(e.type) || SALE_DONE.includes(e.type) ? find(d.salesOrders, e.refId) : null;
    if (!so) return [];
    // Order yang sudah selesai punya dua baris (dikirim dan selesai): yang dihitung hanya satu, sesuai statusnya
    if (SALE_SENT.includes(e.type) ? !['shipped', 'dikirim'].includes(so.status) : !['completed', 'Selesai'].includes(so.status)) return [];
    return [{ ...base, title: `${SALE_SENT.includes(e.type) ? 'Dikirim ke' : 'Selesai,'} ${displayName(so)}`, sub: displayCode(so) }];
  }).sort((a, b) => a.ms - b.ms).map((m) => ({ ...m, left: (left += m.qty) })).reverse();
};

export const openPoCount = (purchaseOrders: any[]): number => purchaseOrders.filter(isOpenPo).length;

// ===== Stock opname =====
/** Satu hitungan: jumlah di rak, dan angka sistem waktu dihitung */
export interface Count { n: number; s?: number }
export type CountState = 'belum' | 'sesuai' | 'lebih' | 'kurang' | 'ulang';
export interface CountRow { id: string; title: string; cover: string; system: number; n: number | null; diff: number; modal: number; state: CountState }

/**
 * `ulang` = stok di sistem sudah berubah sejak buku ini dihitung dan angkanya tidak cocok. Selisihnya bisa jadi hanya
 * karena ada order dikemas sesudahnya, jadi tidak boleh langsung dicatat sebagai lebih atau kurang.
 */
export const countRow = (r: StockRow, c?: Count): CountRow => {
  const diff = c ? c.n - r.gudang : 0;
  const state: CountState = !c ? 'belum' : !diff ? 'sesuai' : c.s !== undefined && c.s !== r.gudang ? 'ulang' : diff > 0 ? 'lebih' : 'kurang';
  return { id: r.id, title: r.title, cover: r.cover, system: r.gudang, n: c ? c.n : null, diff, modal: r.modal, state };
};

/** Yang ikut dihitung: yang ada (atau minus) di gudang, dan yang sudah terlanjur dihitung. */
export const countRows = (rows: StockRow[], counts: Record<string, Count>, withEmpty: boolean): CountRow[] =>
  rows.filter((r) => withEmpty || r.gudang !== 0 || counts[r.id]).map((r) => countRow(r, counts[r.id])).sort((a, b) => a.title.localeCompare(b.title));
