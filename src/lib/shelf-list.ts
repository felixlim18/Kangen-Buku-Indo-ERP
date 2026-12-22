// Daftar "Ambil & taruh di rak" di Proses Massal. Modul murni (tanpa Firebase): scripts/test-shelf-list.ts.
import type { SalesOrder } from '../types';
import { bookKey } from './packing-progress';
import { isPendingOrder } from './sales-queue';

/** Satu judul yang diambil dari rak untuk order Dikemas */
export interface ShelfPick {
  /** Kunci buku (bookKey), sama dengan kunci centang di packingProgress */
  bookId: string;
  name: string;
  cover?: string;
  /** Yang diambil dari rak: total dikurangi yang datang hari ini */
  qty: number;
  total: number;
  fromToday: number;
  orderCount: number;
  orderIds: string[];
  buyers: string[];
  category: string;
}

/** Satu judul yang datang hari ini dari PO dan harus disimpan di rak */
export interface ShelfPut {
  bookId: string;
  name: string;
  cover?: string;
  /** Yang ditaruh di rak: received dikurangi used */
  qty: number;
  /** Diterima hari ini dari PO */
  received: number;
  /** Dipakai order Dikemas di Proses Massal ini */
  used: number;
  /** Jumlah order Pending yang memuat buku ini */
  pendingOrders: number;
  /** Kode PO (purchaseCode) yang diterima hari ini, tanpa duplikat */
  poCodes: string[];
}

export interface ShelfInput {
  /** Order Dikemas di Proses Massal yang belum sukses diproses */
  packing: { orderId: string; order: SalesOrder }[];
  purchaseOrders: any[];
  books: any[];
  /** Nama kategori per id kategori */
  categoryNames: Record<string, string>;
  /** Semua order, untuk menghitung order Pending */
  salesOrders: SalesOrder[];
  now: Date;
}

export interface ShelfLists {
  fromShelf: ShelfPick[];
  fromToday: ShelfPick[];
  toShelf: ShelfPut[];
}

const toDate = (v: any): Date | null => {
  if (!v) return null;
  if (typeof v.toDate === 'function') return v.toDate();
  if (typeof v.seconds === 'number') return new Date(v.seconds * 1000);
  const d = new Date(v);
  return isNaN(d.getTime()) ? null : d;
};

/** Buku yang ikut dikemas: tanpa barang tertinggal dan yang sudah di-refund. */
const kemasItems = (o: SalesOrder) => (o.items || []).filter((it) => !it.markedTertinggal && !it.markedRefund);
const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'id');

export const buildShelfLists = ({ packing, purchaseOrders, books, categoryNames, salesOrders, now }: ShelfInput): ShelfLists => {
  const todayStart = new Date(now);
  todayStart.setHours(0, 0, 0, 0);
  const tomorrowStart = new Date(todayStart);
  tomorrowStart.setDate(tomorrowStart.getDate() + 1);
  const bookOf = (id?: string) => (id ? (books || []).find((b) => b?.id === id) : undefined);

  // Buku yang diterima hari ini dari PO, per bookId
  const received = new Map<string, { qty: number; name: string; codes: Set<string> }>();
  const addReceived = (bookId: string | undefined, qty: any, name: string, code: string) => {
    const n = Number(qty) || 0;
    if (!bookId || n <= 0) return;
    const r = received.get(bookId) || { qty: 0, name: '', codes: new Set<string>() };
    r.qty += n;
    if (!r.name && name) r.name = name;
    if (code) r.codes.add(code);
    received.set(bookId, r);
  };
  (purchaseOrders || []).forEach((po: any) => {
    if (!po || po.status === 'cancelled') return;
    const code = String(po.purchaseCode || '');
    (po.receipts || []).forEach((r: any) => {
      const d = toDate(r?.receivedDate);
      if (!d || d < todayStart || d >= tomorrowStart) return;
      // PO berisi beberapa buku mencatat rincian per buku di receipts[].items;
      // po.bookId di PO seperti itu hanya buku pertama.
      if (Array.isArray(r.items) && r.items.length > 0) {
        r.items.forEach((it: any) => addReceived(it?.bookId, it?.qtyReceived ?? it?.qty, String(it?.bookName || ''), code));
      } else {
        addReceived(po.bookId, r.receivedQty, String(po.bookName || ''), code);
      }
    });
  });

  // Buku untuk order Dikemas. Kunci buku sama dengan kunci centang di packingProgress (bookKey).
  const needed = new Map<string, { bookId: string; name: string; cover?: string; qty: number; orders: Set<string>; buyers: Set<string>; category: string }>();
  packing.forEach((r) => {
    kemasItems(r.order).forEach((it) => {
      const key = bookKey(it);
      const book = bookOf(it.bookId);
      const categoryId = Array.isArray(book?.category) ? book.category[0] : book?.category;
      const entry = needed.get(key) || {
        bookId: key,
        name: it.bookName || book?.bookName || '-',
        cover: it.bookCover || book?.cover,
        qty: 0,
        orders: new Set<string>(),
        buyers: new Set<string>(),
        category: (categoryId && categoryNames[categoryId]) || 'Lainnya',
      };
      entry.qty += Number(it.qty) || 0;
      entry.orders.add(r.orderId);
      const buyer = (r.order.customerName || r.order.customerPlatformName || '').trim();
      if (buyer) entry.buyers.add(buyer);
      needed.set(key, entry);
    });
  });

  const fromShelf: ShelfPick[] = [];
  const fromToday: ShelfPick[] = [];
  needed.forEach((e) => {
    const today = Math.min(received.get(e.bookId)?.qty || 0, e.qty);
    const orderIds = Array.from(e.orders);
    const item: ShelfPick = { bookId: e.bookId, name: e.name, cover: e.cover, qty: e.qty - today, total: e.qty, fromToday: today, orderCount: orderIds.length, orderIds, buyers: Array.from(e.buyers), category: e.category };
    if (item.qty > 0) fromShelf.push(item);
    if (today > 0) fromToday.push(item);
  });

  // Order Pending yang memuat buku, per kunci buku
  const pending = new Map<string, number>();
  (salesOrders || []).filter(isPendingOrder).forEach((o) => {
    new Set(kemasItems(o).map(bookKey)).forEach((k) => { if (k) pending.set(k, (pending.get(k) || 0) + 1); });
  });

  const toShelf: ShelfPut[] = [];
  received.forEach((r, id) => {
    const used = Math.min(needed.get(id)?.qty || 0, r.qty);
    const qty = r.qty - used;
    if (qty <= 0) return;
    const book = bookOf(id);
    toShelf.push({ bookId: id, name: book?.bookName || r.name || '-', cover: book?.cover, qty, received: r.qty, used, pendingOrders: pending.get(id) || 0, poCodes: Array.from(r.codes) });
  });

  fromShelf.sort(byName);
  fromToday.sort(byName);
  toShelf.sort(byName);
  return { fromShelf, fromToday, toShelf };
};

/** Keterangan baris Taruh di rak, contoh "Datang 3, 1 untuk order Dikemas · untuk 1 order Pending". */
export const putText = (p: ShelfPut): string => [
  p.used > 0 ? `Datang ${p.received}, ${p.used} untuk order Dikemas` : `Datang ${p.received}${p.poCodes.length ? ` dari ${p.poCodes.join(', ')}` : ''}`,
  p.pendingOrders > 0 ? `untuk ${p.pendingOrders} order Pending` : '',
].filter(Boolean).join(' · ');
