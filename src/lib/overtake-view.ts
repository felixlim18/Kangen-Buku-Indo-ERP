// Isi peringatan "ada order lebih awal yang belum dikirim" sebelum sebuah order dikemas (desktop dan HP).
// Modul ini murni (tanpa Firebase dan React): scripts/test-overtake-view.ts.
import type { SalesOrder } from '../types';
import { isIncomplete } from './order-data';
import { ageDays, getOrderDateMs, shortDate } from './order-dates';
import { openPurchase } from './order-detail';
import { getKemasItems, hasUnmatchedBook, type Overtaken } from './sales-queue';
import { displayCode, displayName } from './sales-row-view';
import { listText } from './split-order';
import { isKu } from './wrong-ship';

export interface OvertakeBook {
  bookId: string;
  title: string;
  /** Judul dengan jumlahnya kalau lebih dari satu */
  name: string;
  /** Keadaan stoknya: "Ada 1", "Belum ada stok", "Memakai stok terakhir" */
  state: string;
  tone: 'green' | 'amber';
  /** Kapan dipesan ke supplier, untuk buku yang belum ada */
  note: string;
  /** Buku yang diperebutkan kedua order */
  hit: boolean;
}

export interface OvertakeSide {
  order: SalesOrder;
  name: string;
  date: string;
  age: string;
  /** "Shopee #S261212004" */
  code: string;
  books: OvertakeBook[];
}

export interface OvertakeView {
  title: string;
  /** Judul buku yang diperebutkan, ditebalkan di depan `text` */
  lead: string;
  text: string;
  older: OvertakeSide[];
  mine: OvertakeSide;
  confirm: string;
  /** Order terlama bisa dikirim sebagian dulu: bukunya ada, tinggal menunggu buku lain */
  split: { order: SalesOrder; label: string } | null;
}

export interface OvertakeDeps {
  stockOf: (bookId: string) => number;
  purchaseOrders: any[];
  isUnpaidTransfer: (order: SalesOrder) => boolean;
  now?: number;
}

const booksOf = (o: SalesOrder) => {
  const books = new Map<string, { bookId: string; name: string; qty: number }>();
  for (const it of getKemasItems(o)) {
    // Buku yang belum cocok semuanya ber-id 'unknown', jadi dibedakan dari judulnya
    const key = it.bookId === 'unknown' ? `unknown:${it.bookName}` : it.bookId;
    const prev = books.get(key);
    books.set(key, { bookId: it.bookId, name: it.bookName || 'Tanpa judul', qty: (prev?.qty || 0) + (it.qty || 1) });
  }
  return [...books.values()];
};

const ageOf = (o: SalesOrder, now?: number): string => {
  const days = ageDays(getOrderDateMs(o), now);
  return days > 0 ? `${days} hari lalu` : 'hari ini';
};

const titleOf = (name: string, qty: number) => (qty > 1 ? `${name} ×${qty}` : name);

/** Nama depan untuk tombol; kosong kalau terlalu panjang (nama akun) */
const shortName = (o: SalesOrder): string => {
  const first = displayName(o).split(/\s+/)[0];
  return first.length <= 12 ? first : '';
};

const sameBuyer = (a: SalesOrder, b: SalesOrder): boolean => {
  const key = (o: SalesOrder) => [displayName(o), (o.customerPlatformName || '').trim()].join('|').toLowerCase();
  return !!(a.customerName || a.customerPlatformName) && key(a) === key(b);
};

const canSplitFirst = (o: SalesOrder, { stockOf, isUnpaidTransfer }: OvertakeDeps): boolean => {
  if (isIncomplete(o) || isKu(o) || hasUnmatchedBook(o) || isUnpaidTransfer(o)) return false;
  const have = booksOf(o).map((b) => stockOf(b.bookId) >= b.qty);
  return have.includes(true) && have.includes(false);
};

export const overtakeView = (order: SalesOrder, ahead: Overtaken[], deps: OvertakeDeps): OvertakeView => {
  const { stockOf, purchaseOrders, now } = deps;
  const lost = new Set(ahead.flatMap((a) => a.bookIds));
  const side = (o: SalesOrder, books: OvertakeBook[]): OvertakeSide => ({
    order: o, name: displayName(o), date: shortDate(getOrderDateMs(o), now), age: ageOf(o, now),
    code: [o.platformChannel || o.platformOrder, displayCode(o)].filter(Boolean).join(' '), books,
  });

  const older = ahead.map(({ order: o, bookIds }) => side(o, booksOf(o).map(({ bookId, name, qty }): OvertakeBook => {
    const base = { bookId, title: name, name: titleOf(name, qty), hit: bookIds.includes(bookId) };
    if (bookId === 'unknown') return { ...base, state: 'Belum cocok dengan katalog', tone: 'amber', note: '' };
    const stock = stockOf(bookId);
    if (stock >= qty) return { ...base, state: `Ada ${stock}`, tone: 'green', note: '' };
    const po = openPurchase(bookId, purchaseOrders);
    return {
      ...base, state: stock > 0 ? `Perlu ${qty}, baru ada ${stock}` : 'Belum ada stok', tone: 'amber',
      note: po ? `Sudah dipesan ke supplier ${shortDate(po.ms, now)}`.trim() : 'Belum dipesan ke supplier',
    };
  })));

  const mine = side(order, booksOf(order).map(({ bookId, name, qty }): OvertakeBook => {
    const stock = stockOf(bookId), hit = lost.has(bookId);
    const state = stock < qty ? `Perlu ${qty}, ada ${stock}` : !hit ? `Ada ${stock} di gudang` : stock === qty ? 'Memakai stok terakhir' : `Tersisa ${stock - qty} setelah dikemas`;
    return { bookId, title: name, name: titleOf(name, qty), state, tone: hit || stock < qty ? 'amber' : 'green', note: '', hit };
  }));

  const names = booksOf(order).filter((b) => lost.has(b.bookId));
  const one = ahead.length === 1 ? older[0] : null;
  const same = !!one && sameBuyer(order, one.order);
  const waiting = !one ? `${ahead.length} order lebih awal` : same ? `order ${one.date} dari pembeli yang sama` : `order ${one.name} dari ${one.date}`;
  const me = shortName(order), first = shortName(ahead[0].order);
  // "Ibu Rina" dan "Ibu Siti": nama depannya sama, jadi tidak dipakai di tombol
  const clear = !!me && !!first && me.toLowerCase() !== first.toLowerCase();
  return {
    title: ahead.length > 1 ? `Ada ${ahead.length} order lebih awal yang belum dikirim` : 'Ada order lebih awal yang belum dikirim',
    lead: listText(names.map((b) => b.name)),
    text: `${names.length === 1 ? `tinggal ${stockOf(names[0].bookId)} di gudang` : 'tidak cukup untuk semuanya'}. `
      + `Kalau dipakai untuk ${same ? 'order ini' : mine.name}, ${waiting} harus menunggu stok lagi.`,
    older, mine,
    confirm: clear ? `Tetap kemas untuk ${me}` : 'Tetap kemas order ini',
    split: canSplitFirst(ahead[0].order, deps)
      ? { order: ahead[0].order, label: clear ? `Kirim sebagian ke ${first} dulu` : `Kirim sebagian order ${older[0].date} dulu` } : null,
  };
};
