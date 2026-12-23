// Aturan antrian kerja Sales Orders: order Pending mana yang siap dikemas, tertahan, atau menunggu stok, dan
// order lain masuk kelompok mana. Modul ini murni (tanpa Firebase dan React): scripts/test-sales-queue.ts.
import type { SalesOrder, SalesOrderItem } from '../types';
import { getAutoShipPlatform, type AutoShipPlatform } from './auto-ship';
import {
  ageDays, getCancelledDateMs, getCompletedDateMs, getOrderDateMs, getPackedDateMs, getReturnedDateMs, getShippedDateMs,
  isShippingDateFuture, parseShippingDate,
} from './order-dates';
import { getDefaultPlatformScore, getResolvedPlatform, getShippingPriorityScore } from './shipping-order';
import { isWaitingReturn } from './wrong-ship';

/**
 * Kelompok di daftar kerja. `draft` = draft dari Shopee/AI CS, `resi`/`noresi` = Dikemas sudah/belum ada resi.
 * `transfer` = Transfer belum lunas (dari `QueueEntry.unpaid`), hanya untuk tampilan.
 * `lengkapi` = SO baru dari kirim sebagian yang datanya belum diisi (`needsData`).
 * `retur` = buku salah kirim yang resi returnnya belum diisi (-SK, disimpan sebagai Dikirim).
 */
export type GroupKey = 'draft' | 'ready' | 'lengkapi' | 'transfer' | 'retur' | 'hold' | 'wait' | 'resi' | 'noresi' | 'shipped' | 'done' | 'back' | 'cancel';
export type StageKey = 'pending' | 'dikemas' | 'dikirim' | 'selesai' | 'return' | 'cancel' | 'semua';

/** Urutan kelompok di hasil pencarian dan di tab Semua. */
export const ALL_GROUPS: GroupKey[] = ['draft', 'ready', 'lengkapi', 'transfer', 'retur', 'hold', 'wait', 'resi', 'noresi', 'shipped', 'done', 'back', 'cancel'];

export const STAGE_GROUPS: Record<StageKey, GroupKey[]> = {
  pending: ['draft', 'ready', 'lengkapi', 'transfer', 'retur', 'hold', 'wait'],
  dikemas: ['resi', 'noresi'],
  dikirim: ['shipped'],
  selesai: ['done'],
  return: ['back'],
  cancel: ['cancel'],
  semua: ALL_GROUPS,
};

/** Alasan order ditahan walau stoknya ada (`empty`/`match` = datanya belum lengkap, tidak ikut menjatah stok). */
export type HoldKind = 'empty' | 'match' | 'data' | 'pin' | 'transfer' | 'date' | 'confirm';

export interface MissingBook {
  bookId: string;
  bookName: string;
  need: number;
  /** Stok di gudang sebelum dijatah ke order yang lebih lama */
  physical: number;
  /** Kode order lama yang sedang ditahan dan mendapat jatah buku ini */
  heldFor: string[];
}

export interface QueueEntry {
  order: SalesOrder;
  group: 'ready' | 'hold' | 'wait';
  hold?: HoldKind;
  /** Buku yang stoknya kurang; hanya terisi di kelompok `wait` */
  missing: MissingBook[];
  /** Transfer belum lunas: tampil di grup Menunggu transfer. `group` tetap hasil stoknya (jatah stok tidak berubah). */
  unpaid?: true;
}

export interface QueueDeps {
  /** Stok di gudang per buku (getPhysicalOnHandStockForBook) */
  stockOf: (bookId: string) => number;
  isUnpaidTransfer: (order: SalesOrder) => boolean;
}

const MARKETPLACES = ['Shopee', 'Tokopedia', 'TikTok Shop', 'Lazada'];

/** Order lama tidak punya buyerType, jadi dilihat dari platformnya. */
export const isMarketplaceOrder = (o: SalesOrder): boolean =>
  o.buyerType ? o.buyerType === 'marketplace' : MARKETPLACES.includes(o.platformOrder || '') || o.orderType === 'Marketplace';

export const isResellerOrder = (o: SalesOrder): boolean =>
  o.buyerType ? o.buyerType === 'reseller' : !isMarketplaceOrder(o) && (o.orderType === 'Reseller Order' || !!o.partnerId);

export const isPendingOrder = (o: SalesOrder): boolean => (o.status === 'draft' || !o.status) && !o.isDraft;

/** Buku yang ikut dikemas: tanpa barang tertinggal dan yang sudah di-refund. */
export const getKemasItems = (o: SalesOrder): SalesOrderItem[] =>
  (o.items || []).filter((it) => !it.markedTertinggal && !it.markedRefund);

export const hasUnmatchedBook = (o: SalesOrder): boolean => getKemasItems(o).some((it) => it.bookId === 'unknown');

export const getOrderResi = (o: SalesOrder): string =>
  String(o.shipment?.shippingNumber || (o as any).shippingNumber || '').trim();

/** Situs tempat resi bisa diambil otomatis, atau null kalau harus diisi manual. */
export const getResiSource = (o: SalesOrder): AutoShipPlatform | null => getAutoShipPlatform(o.orderNumber || '');

const byCode = (a: SalesOrder, b: SalesOrder) => (a.orderCode || '').localeCompare(b.orderCode || '');
/** Terlama dulu. Form menyimpan tanggal order jam 12:00, jadi order di hari yang sama diurutkan dari nomornya. */
const byOldest = (a: SalesOrder, b: SalesOrder) => getOrderDateMs(a) - getOrderDateMs(b) || byCode(a, b);

/** Order Dikirim yang belum Selesai atau Return setelah sekian hari perlu dicek ke pembeli atau kurir. */
export const LATE_SHIPPED_DAYS = 30;

/** Umur paket dalam hari kalender sejak dikirim (tanpa tanggal kirim: sejak tanggal order). */
export const shippedAge = (o: SalesOrder, now: number = Date.now()): number => ageDays(getShippedDateMs(o), now);

export const isLateShipped = (o: SalesOrder, now: number = Date.now()): boolean =>
  (o.status === 'shipped' || o.status === 'confirmed') && !isWaitingReturn(o) && shippedAge(o, now) > LATE_SHIPPED_DAYS;

/**
 * Bagi order Pending jadi siap / tertahan / menunggu stok, dari yang paling lama.
 *
 * Penentunya stok: stok 5 dan dua order masing-masing 1 buku berarti dua-duanya siap. Stok dihitung berjalan, jadi
 * order yang siap mengurangi stok untuk order sesudahnya. Order yang tertahan (di-pin, Transfer belum lunas, tanggal
 * kirim nanti, perlu konfirmasi) tetap dijatahi stok supaya pembeli yang pesan duluan tidak kehabisan buku.
 * Order yang stoknya kurang tidak menjatah apa-apa.
 *
 * Selalu panggil dengan SEMUA order, bukan hasil filter: kalau tidak, jatah order lama yang tersembunyi hilang.
 */
export const buildPendingQueue = (orders: SalesOrder[], { stockOf, isUnpaidTransfer }: QueueDeps): QueueEntry[] => {
  const physical = new Map<string, number>();
  const left = new Map<string, number>();
  const heldFor = new Map<string, string[]>();
  const physicalOf = (bookId: string) => {
    if (!physical.has(bookId)) physical.set(bookId, stockOf(bookId));
    return physical.get(bookId)!;
  };
  const leftOf = (bookId: string) => left.get(bookId) ?? physicalOf(bookId);

  return orders.filter(isPendingOrder).sort(byOldest).map((order): QueueEntry => {
    const items = getKemasItems(order);
    if (items.length === 0) return { order, group: 'hold', hold: 'empty', missing: [] };
    if (hasUnmatchedBook(order)) return { order, group: 'hold', hold: 'match', missing: [] };

    const needed = new Map<string, { name: string; qty: number }>();
    for (const it of items) {
      const prev = needed.get(it.bookId);
      needed.set(it.bookId, { name: prev?.name || it.bookName || it.bookId, qty: (prev?.qty || 0) + (it.qty || 1) });
    }
    const missing = [...needed]
      .filter(([bookId, { qty }]) => leftOf(bookId) < qty)
      .map(([bookId, { name, qty }]) => ({
        bookId, bookName: name, need: qty, physical: physicalOf(bookId), heldFor: heldFor.get(bookId) || [],
      }));
    const isUnpaid = isUnpaidTransfer(order);
    const unpaid = isUnpaid ? { unpaid: true as const } : {};
    if (missing.length > 0) return { order, group: 'wait', missing, ...unpaid };

    let hold: HoldKind | undefined;
    if (order.needsData) hold = 'data';
    else if (order.isPinned) hold = 'pin';
    else if (isUnpaid) hold = 'transfer';
    else if (isShippingDateFuture(order.estimatedShippingDate)) hold = 'date';
    else if (order.perluKonfirmasiSebelumKirim) hold = 'confirm';

    needed.forEach(({ qty }, bookId) => {
      left.set(bookId, leftOf(bookId) - qty);
      if (hold) heldFor.set(bookId, [...(heldFor.get(bookId) || []), order.orderCode]);
    });
    return { order, group: hold ? 'hold' : 'ready', hold, missing: [], ...unpaid };
  });
};

export interface ShipBlockers {
  /** Pembeli minta dikirim setelah tanggal kirim yang dipilih */
  early: boolean;
  /** Buku yang stoknya tidak cukup. Order Dikemas sudah mengurangi stok, jadi kurang berarti stok gudangnya minus. */
  short: { name: string; stock: number; needed: number }[];
}

/** Yang menghalangi order dikirim. Order dengan penghalang harus dilihat dulu di jendela Kirim. */
export const getShipBlockers = (o: SalesOrder, stockOf: (bookId: string) => number, shipDate: Date = new Date()): ShipBlockers => {
  const packed = o.status === 'packed';
  const asked = parseShippingDate(o.estimatedShippingDate);
  return {
    early: !!asked && asked.getTime() > new Date(shipDate).setHours(0, 0, 0, 0),
    short: getKemasItems(o)
      .map((it) => ({ name: it.bookName, stock: stockOf(it.bookId) + (packed ? it.qty : 0), needed: it.qty }))
      .filter((it) => it.stock < it.needed),
  };
};

export const canShipNow = (o: SalesOrder, stockOf: (bookId: string) => number): boolean => {
  const { early, short } = getShipBlockers(o, stockOf);
  return !early && short.length === 0;
};

/** Alasan sebuah order dilewati Auto Kemas, untuk jendela Auto Kemas di HP dan tablet. */
export const autoKemasSkipReason = ({ order, group, hold, missing }: QueueEntry): string => {
  if (group === 'wait') {
    if (missing.some((m) => m.physical < m.need)) return 'stok digudang belum ready (bukan highlight hijau)';
    const { bookName, heldFor } = missing[0];
    return heldFor.length
      ? `stok kurang: ${bookName} (sisa dijatahkan untuk ${heldFor.join(', ')} yang lebih lama)`
      : `stok kurang: ${bookName}`;
  }
  switch (hold) {
    case 'empty': return 'tidak ada buku untuk dikemas';
    case 'match': return 'ada buku belum cocok dengan katalog';
    case 'data': return 'datanya belum dilengkapi';
    case 'pin': return 'di-pin';
    case 'transfer': return 'Transfer belum lunas';
    case 'date': return `request kirim ${order.estimatedShippingDate?.replace(/-/g, '/')}`;
    case 'confirm': return 'perlu konfirmasi customer sebelum kirim';
    default: return '';
  }
};

const groupOf = (o: SalesOrder, entry?: QueueEntry): GroupKey => {
  switch (o.status) {
    case 'packed': return getOrderResi(o) ? 'resi' : 'noresi';
    case 'shipped':
    case 'confirmed': return isWaitingReturn(o) ? 'retur' : 'shipped';
    case 'completed': return 'done';
    case 'returned': return 'back';
    case 'cancelled': return 'cancel';
    default: return o.isDraft ? 'draft' : o.needsData ? 'lengkapi' : entry?.unpaid ? 'transfer' : entry?.group || 'wait';
  }
};

type Compare = (a: SalesOrder, b: SalesOrder) => number;
const newest = (ms: (o: SalesOrder) => number): Compare => (a, b) => ms(b) - ms(a) || byCode(b, a);
const score = (of: (o: SalesOrder) => number): Compare => (a, b) =>
  of(a) - of(b) || getPackedDateMs(a) - getPackedDateMs(b) || byCode(a, b);

const GROUP_SORT: Record<GroupKey, Compare> = {
  draft: byOldest,
  ready: byOldest,
  lengkapi: byOldest,
  transfer: byOldest,
  retur: byOldest,
  hold: byOldest,
  wait: (a, b) => Number(!!b.isPinned) - Number(!!a.isPinned) || byOldest(a, b),
  resi: score((o) => getShippingPriorityScore(getOrderResi(o), o)),
  // Yang resinya bisa diambil otomatis dulu, lalu per platform
  noresi: score((o) => (getResiSource(o) ? 0 : 10_000) + getDefaultPlatformScore(getResolvedPlatform(o))),
  // Paling lama di atas: yang paling lama belum diambil yang perlu dicek
  shipped: (a, b) => getShippedDateMs(a) - getShippedDateMs(b) || byCode(a, b),
  done: newest(getCompletedDateMs),
  back: newest(getReturnedDateMs),
  cancel: newest(getCancelledDateMs),
};

export type OrderGroups = Record<GroupKey, SalesOrder[]>;

/** Kelompokkan order yang terlihat. `queue` dihitung dari semua order, `visible` boleh sudah difilter. */
export const groupOrders = (visible: SalesOrder[], queue: QueueEntry[]): OrderGroups => {
  const entries = new Map(queue.map((e) => [e.order.id, e]));
  const groups = Object.fromEntries(ALL_GROUPS.map((k) => [k, [] as SalesOrder[]])) as OrderGroups;
  for (const o of visible) groups[groupOf(o, entries.get(o.id))].push(o);
  for (const k of ALL_GROUPS) groups[k].sort(GROUP_SORT[k]);
  return groups;
};

export const countStage = (groups: OrderGroups, stage: StageKey): number =>
  STAGE_GROUPS[stage].reduce((n, k) => n + groups[k].length, 0);

/** Ke grup mana order Pending ini pindah kalau transfernya lunas sekarang (untuk pesan setelah Terima). */
export const placeAfterPayment = (order: SalesOrder, orders: SalesOrder[], deps: QueueDeps): GroupKey => {
  const paid: SalesOrder = { ...order, paymentStatus: 'paid', amountPaid: order.totalPrice || 0 };
  const queue = buildPendingQueue([...orders.filter((o) => o.id !== order.id), paid], deps);
  const groups = groupOrders([paid], queue);
  return ALL_GROUPS.find((g) => groups[g].length > 0) || 'wait';
};

/** Cocokkan teks pencarian dengan pembeli, nomor order, resi, telepon, alamat, dan judul buku. */
export const matchesSearch = (o: SalesOrder, text: string): boolean => {
  const q = text.trim().toLowerCase();
  if (!q) return true;
  return [
    o.orderCode, o.customerName, o.customerPlatformName, o.phoneNumber, o.orderNumber, getOrderResi(o), o.pickupDetails,
    ...(o.items || []).map((it) => it.bookName),
  ].some((v) => String(v || '').toLowerCase().includes(q));
};
