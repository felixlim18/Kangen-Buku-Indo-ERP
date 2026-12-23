// Pembeli lama dari order yang sudah ada: untuk mengisi form Orderan Baru dan riwayat pembeli di rincian order.
// Modul ini murni (tanpa Firebase dan React): scripts/test-order-form.ts.
import { isSk, isUnbilled } from './wrong-ship';
import type { SalesOrder } from '../types';
import { getOrderDateMs, shortDate } from './order-dates';
import { isPendingOrder } from './sales-queue';
import { displayCode, displayName } from './sales-row-view';

export interface Buyer {
  key: string;
  name: string;
  account: string;
  phone: string;
  /** Order terakhirnya: sumber data yang diisikan ke form */
  last: SalesOrder;
  /** Order yang jadi (tanpa draft, cancel, dan SO sisa kirim sebagian), terlama dulu */
  orders: SalesOrder[];
  /** Paket yang pernah tidak diambil */
  missed: SalesOrder[];
  /** Masih Pending, terlama dulu */
  pending: SalesOrder[];
}

export const phoneDigits = (raw?: string): string => {
  const d = String(raw || '').replace(/\D/g, '');
  return d.startsWith('886') && d.length >= 11 ? `0${d.slice(3)}` : d;
};

const norm = (v?: string) => String(v || '').trim().toLowerCase().replace(/\s+/g, ' ');

/** Paket kembali: masih Return, atau sudah diambil lagi dari toko (statusnya jadi Cancel). */
export const isMissedParcel = (o: SalesOrder): boolean =>
  !isSk(o) && (o.status === 'returned' || (o.status === 'cancelled' && o.precedingStatus === 'returned'));

const isMarketplace = (o: SalesOrder) => o.buyerType === 'marketplace';

/** Nomor telepon menentukan orangnya; tanpa telepon dipakai akun di kanal yang sama. */
export const buyerKey = (o: SalesOrder): string => {
  if (isMarketplace(o)) return '';
  const phone = phoneDigits(o.phoneNumber);
  if (phone.length >= 8) return phone;
  const account = norm(o.customerPlatformName);
  return account ? `${norm(o.platformChannel)}:${account}` : '';
};

/** Satu entri per pembeli Direct atau Reseller, yang terakhir beli di atas. */
export const pastBuyers = (orders: SalesOrder[]): Buyer[] => {
  const byKey = new Map<string, SalesOrder[]>();
  for (const o of orders) {
    const key = buyerKey(o);
    if (!key) continue;
    const list = byKey.get(key);
    if (list) list.push(o); else byKey.set(key, [o]);
  }
  return [...byKey].map(([key, list]): Buyer => {
    list.sort((a, b) => getOrderDateMs(a) - getOrderDateMs(b) || displayCode(a).localeCompare(displayCode(b)));
    const last = list[list.length - 1];
    const missed = list.filter((o) => isMissedParcel(o) && !o.parentOrderId);
    return {
      key, last, missed,
      name: displayName(last),
      account: (last.customerPlatformName || '').trim(),
      phone: last.phoneNumber || '',
      orders: list.filter((o) => !o.isDraft && !o.parentOrderId && !isUnbilled(o) && (o.status !== 'cancelled' || missed.includes(o))),
      pending: list.filter(isPendingOrder),
    };
  }).sort((a, b) => getOrderDateMs(b.last) - getOrderDateMs(a.last));
};

/** Cari dari nama, akun, atau telepon. Mulai dari 2 huruf. */
export const findBuyers = (buyers: Buyer[], text: string, limit = 5): Buyer[] => {
  const q = norm(text);
  if (q.length < 2) return [];
  const digits = /^[\d\s+-]+$/.test(q) ? phoneDigits(q) : '';
  return buyers
    .filter((b) => norm(b.name).includes(q) || norm(b.account).includes(q) || (digits.length >= 3 && phoneDigits(b.phone).includes(digits)))
    .slice(0, limit);
};

/** "4 order, selalu diambil" */
export const buyerRecord = (b: Buyer): string => {
  if (!b.orders.length) return 'Belum ada order jadi';
  const arrived = b.orders.some((o) => o.status === 'completed');
  return [`${b.orders.length} order`, b.missed.length ? `${b.missed.length} tidak diambil` : arrived ? 'selalu diambil' : ''].filter(Boolean).join(', ');
};

export interface BuyerNote {
  tone: 'warn' | 'ok';
  text: string;
  /** Order yang belum dikirim dan bisa digabung */
  order?: SalesOrder;
}

/** Yang perlu diketahui sebelum menyimpan order baru dari pembeli ini. `editingId` = order yang sedang diedit. */
export const buyerNotes = (b: Buyer, cod: boolean, editingId?: string, now?: number): BuyerNote[] => {
  const notes: BuyerNote[] = [];
  const open = b.pending.filter((o) => o.id !== editingId);
  if (open.length) {
    const o = open[open.length - 1];
    const pcs = (o.items || []).reduce((n, it) => n + (it.qty || 0), 0);
    notes.push({ tone: 'warn', order: o, text: `Order ${displayCode(o)} (${pcs} buku) belum dikirim, bisa digabung.${open.length > 1 ? ` Ada ${open.length - 1} order lain yang juga belum dikirim.` : ''}` });
  }
  const missed = b.missed.filter((o) => o.id !== editingId);
  if (missed.length) {
    const date = shortDate(getOrderDateMs(missed[missed.length - 1]), now);
    notes.push({ tone: 'warn', text: `${b.name} pernah tidak mengambil ${missed.length} paket${date ? `, terakhir order ${date}` : ''}.${cod ? ' Pertimbangkan minta Transfer.' : ''}` });
  }
  return notes;
};

const firstName = (name: string) => name.split(/\s+/)[0] || name;

/** "Order ke-3 dari Nia. 2 order sebelumnya selesai." Kosong kalau pembelinya tidak bisa dikenali. */
export const buyerHistory = (orders: SalesOrder[], o: SalesOrder): string => {
  const key = buyerKey(o);
  if (!key || o.isDraft) return '';
  const buyer = pastBuyers(orders.filter((x) => buyerKey(x) === key))[0];
  const at = buyer ? buyer.orders.findIndex((x) => x.id === o.id) : -1;
  if (at < 0) return '';
  const who = firstName(displayName(o));
  if (at === 0) return buyer.orders.length > 1 ? `Order pertama dari ${who}. Setelah ini ada ${buyer.orders.length - 1} order lagi.` : `Order pertama dari ${who}.`;
  const before = buyer.orders.slice(0, at);
  const missed = before.filter(isMissedParcel).length;
  const done = before.filter((x) => x.status === 'completed').length;
  const rest = before.length - missed - done;
  const parts = [done && `${done} selesai`, missed && `${missed} tidak diambil`, rest && `${rest} masih berjalan`].filter(Boolean);
  return `Order ke-${at + 1} dari ${who}. Sebelumnya: ${parts.join(', ')}.`;
};
