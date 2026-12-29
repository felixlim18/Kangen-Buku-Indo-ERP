// Aturan daftar Purchase Orders: tahap, yang perlu dicek, uang, pencarian, dan order pembeli yang menunggu bukunya.
// Modul ini murni (tanpa Firebase dan React): scripts/test-purchase-list.ts.
import type { SalesOrder } from '../types';
import { FALLBACK_NTD_PER_IDR, FALLBACK_NTD_PER_USD } from './exchangeRateConstants';
import { ageDays, getTimestampMs, shortDate } from './order-dates';
import { buildPendingQueue, getKemasItems, type QueueDeps, type QueueEntry } from './sales-queue';

export type PoStage = 'order' | 'jalan' | 'gudang' | 'done' | 'cancel';
export type PoTab = 'jalanan' | PoStage | 'semua';
export const RUNNING: PoStage[] = ['order', 'jalan', 'gudang'];
export const ALL_STAGES: PoStage[] = [...RUNNING, 'done', 'cancel'];
export const STAGE_LABEL: Record<PoStage, string> = {
  order: 'Dipesan', jalan: 'Menuju ekspedisi', gudang: 'Di ekspedisi', done: 'Diterima', cancel: 'Cancel',
};

/** Batas hari sebelum PO masuk "Perlu dicek" */
export const SHIP_ALERT_DAYS = 3;
export const ARRIVE_ALERT_DAYS = 4;
export const STALE_PO_DAYS = 10;

export interface PoItem {
  bookId: string;
  bookName: string;
  qty: number;
  qtyReceived: number;
  isCancelled: boolean;
  cancelledQty: number;
  /** Harga total di mata uang platform, sebelum diskon */
  platTotal: number;
  /** Sen NTD, sebelum diskon */
  ntdTotal: number;
}

/** PO lama menyimpan satu buku langsung di dokumennya, tanpa `items`. */
export const poItems = (po: any): PoItem[] =>
  (Array.isArray(po.items) && po.items.length ? po.items : [{
    bookId: po.bookId, bookName: po.bookName, qty: po.qty, qtyReceived: po.qtyReceived, isCancelled: po.isCancelled,
    pricePlatformTotal: po.purchasePriceIDR || po.purchasePriceUSD || (po.purchasePriceNTD || 0) / 100, priceNTDTotal: po.purchasePriceNTD,
  }]).map((it: any) => ({
    bookId: it.bookId || '', bookName: it.bookName || 'Tanpa judul', qty: it.qty || 0, qtyReceived: it.qtyReceived || 0,
    isCancelled: !!it.isCancelled, cancelledQty: it.cancelledQty || 0, platTotal: it.pricePlatformTotal || 0, ntdTotal: it.priceNTDTotal || 0,
  }));

export const poCode = (po: any): string => String(po.purchaseCode || '').replace(/^#?P(?!O)/, 'PO').replace(/^#/, '') || po.id || '';
export const poResi = (po: any): string => String(po.supplierTrackingNumber || '').trim();
export const isUnpaid = (po: any): boolean => po.paymentStatus === 'unpaid';
/** Dibayar dengan kartu kredit: utangnya ke bank, per tagihan, bukan ke penjual */
export const isCardPo = (po: any): boolean => po.paymentStatus === 'card';
export type PoPay = '' | 'paid' | 'unpaid' | 'card';
export const isOpenPo = (po: any): boolean => po.status === 'pending' || po.status === 'partial';

const live = (po: any) => poItems(po).filter((it) => !it.isCancelled);
export const poPcs = (po: any): number => poItems(po).reduce((n, it) => n + it.qty, 0);
export const poReceived = (po: any): number => poItems(po).reduce((n, it) => n + it.qtyReceived, 0);
/** Buku yang masih ditunggu dari penjual */
export const poLeft = (po: any): number => (isOpenPo(po) ? live(po).reduce((n, it) => n + Math.max(0, it.qty - it.qtyReceived), 0) : 0);
/** Judul yang dihitung di baris: yang batal tidak ikut, kecuali semuanya batal */
export const poTitles = (po: any): PoItem[] => { const on = live(po); return on.length ? on : poItems(po); };
export const poLabel = (po: any): string => {
  const items = poTitles(po);
  return `${items[0].bookName}${items.length > 1 ? ` +${items.length - 1} judul` : ''}`;
};

/** PO yang dibatalkan penjual sebelum ada yang datang disimpan sebagai `received` tanpa isi: di daftar itu Cancel. */
export const stageOf = (po: any): PoStage => {
  if (po.status === 'cancelled') return 'cancel';
  if (po.status === 'received') return po.isClosedPartially && poReceived(po) === 0 ? 'cancel' : 'done';
  return po.isArrivedAtForwarder ? 'gudang' : po.isShipped ? 'jalan' : 'order';
};

// ===== Tanggal =====
export const boughtMs = (po: any): number => getTimestampMs(po.purchaseDate) || getTimestampMs(po.createdAt) || getTimestampMs(po.date) || 0;
export const shippedMs = (po: any): number => (po.isShipped ? getTimestampMs(po.shippedAt) || 0 : 0);
export const arrivedMs = (po: any): number => (po.isArrivedAtForwarder ? getTimestampMs(po.arrivedAtForwarderAt) || 0 : 0);
/** Tanggal terima yang dipilih, kalau dicatat belakangan. `receivedDate` tetap waktu mencatat: dipakai menghitung modal. */
export const receiptMs = (r: any): number => (r.receivedOn ? new Date(`${r.receivedOn}T12:00:00`).getTime() : getTimestampMs(r.receivedDate) || 0);
/** Penerimaan terakhir, atau kapan PO ditutup */
export const doneMs = (po: any): number => {
  const last = Math.max(0, ...(Array.isArray(po.receipts) ? po.receipts : []).map(receiptMs));
  return last || getTimestampMs(po.cancelledAt) || getTimestampMs(po.updatedAt) || boughtMs(po);
};

export interface Late { text: string; level: 'red' | 'amber'; days: number }

/** Terlalu lama di satu tempat, atau null. Hilang sendiri setelah PO bergerak. */
export const lateOf = (po: any, now?: number): Late | null => {
  if (!isOpenPo(po) || !boughtMs(po)) return null;
  const days = ageDays(boughtMs(po), now);
  if (days >= STALE_PO_DAYS) return { text: `${days} hari sejak dibeli`, level: 'red', days };
  const stage = stageOf(po);
  if (stage === 'order') return days >= SHIP_ALERT_DAYS ? { text: `${days} hari belum dikirim`, level: 'amber', days } : null;
  if (stage !== 'jalan' || !shippedMs(po)) return null;
  const road = ageDays(shippedMs(po), now);
  return road >= ARRIVE_ALERT_DAYS ? { text: `${road} hari di jalan`, level: 'amber', days } : null;
};

// ===== Uang =====
export type Currency = 'IDR' | 'USD' | 'NTD';
export const poCurrency = (po: any): Currency => (po.purchasePriceIDR ? 'IDR' : po.purchasePriceUSD ? 'USD' : 'NTD');
/** Yang dibayar ke penjual, sudah dikurangi diskon */
export const poPaid = (po: any): number => po.purchasePriceIDR || po.purchasePriceUSD || (po.purchasePriceNTD || 0) / 100;
export const poRate = (po: any): number => {
  const cur = poCurrency(po);
  return po.exchangeRate || (cur === 'IDR' ? FALLBACK_NTD_PER_IDR : cur === 'USD' ? FALLBACK_NTD_PER_USD : 1);
};
/** Diskon di mata uang platform. Yang tersimpan hanya sen NTD, jadi dihitung dari harga buku supaya tidak meleset beberapa rupiah. */
export const poDiscount = (po: any): number => {
  if (!po.discount) return 0;
  if (!po.isClosedPartially) {
    const gap = poItems(po).reduce((n, it) => n + it.platTotal, 0) - poPaid(po);
    if (gap > 0) return Math.round(gap * 100) / 100;
  }
  const plat = po.discount / 100 / (poCurrency(po) === 'NTD' ? 1 : poRate(po));
  return poCurrency(po) === 'IDR' ? Math.round(plat) : Math.round(plat * 100) / 100;
};
export const money = (value: number, cur: Currency): string =>
  cur === 'IDR' ? `Rp ${Math.round(value).toLocaleString('en-US')}`
    : `${cur === 'USD' ? 'US$' : 'NT$'} ${value.toLocaleString('en-US', { minimumFractionDigits: value % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
export const ntd = (cents: number): string => `NT$ ${Math.round(cents / 100).toLocaleString('en-US')}`;
export const rateText = (rate: number): string => rate.toLocaleString('en-US', { maximumSignificantDigits: 4 });

/** Nilai buku yang belum datang, sen NTD setelah diskon */
export const remainingCents = (po: any): number => {
  const total = po.purchasePriceNTD || 0;
  if (!isOpenPo(po)) return 0;
  if (po.status === 'pending') return total;
  const items = live(po);
  const gross = items.reduce((n, it) => n + it.ntdTotal, 0);
  if (!gross) return total;
  return Math.round(total * items.reduce((n, it) => n + (it.qty ? it.ntdTotal * Math.max(0, it.qty - it.qtyReceived) / it.qty : 0), 0) / gross);
};

/** Sisa yang tidak datang per buku, setelah diskon, sama dengan yang dihitung jurnal refund. */
export const missingValue = (po: any): { lines: { item: PoItem; left: number; plat: number; cents: number }[]; plat: number; cents: number; grossCents: number } => {
  const items = poItems(po);
  const grossNtd = items.reduce((n, it) => n + it.ntdTotal, 0) || 1;
  const grossPlat = items.reduce((n, it) => n + it.platTotal, 0) || 1;
  const cur = poCurrency(po);
  const raw = (po.discount || 0) / 100 / (cur === 'NTD' ? 1 : poRate(po));
  const disc = cur === 'IDR' ? Math.round(raw) : raw;
  const lines = items.filter((it) => it.qty > it.qtyReceived).map((item) => {
    const left = item.qty - item.qtyReceived;
    return {
      item, left,
      plat: (item.platTotal - disc * (item.platTotal / grossPlat)) * left / item.qty,
      cents: (item.ntdTotal - (po.discount || 0) * (item.ntdTotal / grossNtd)) * left / item.qty,
    };
  });
  return {
    lines, plat: lines.reduce((n, l) => n + l.plat, 0), cents: lines.reduce((n, l) => n + l.cents, 0),
    grossCents: lines.reduce((n, l) => n + l.item.ntdTotal * l.left / l.item.qty, 0),
  };
};

// ===== Freight-In =====
export const freightCodes = (po: any): string[] => {
  const codes = new Set<string>();
  const add = (v: any) => { const code = String(v || '').trim().toUpperCase(); if (code) codes.add(code); };
  add(po.kodeEkspedisi);
  for (const r of Array.isArray(po.receipts) ? po.receipts : []) {
    if (r.kodeEkspedisi) add(r.kodeEkspedisi);
    else for (const m of String(r.notes || '').matchAll(/(?:Freight-in|Resi|Kode\s+Ekspedisi):\s*([^\s\]\n]+)/gi)) add(m[1]);
  }
  return [...codes];
};

export interface ReceiptLine { text: string; note: string }
const AUTO_NOTES = ['Received batch partial run', 'Pembatalan sisa barang dikonfirmasi'];
/** Riwayat penerimaan, yang terlama di atas */
export const receiptLines = (po: any, now?: number): ReceiptLine[] =>
  (Array.isArray(po.receipts) ? po.receipts : []).map((r: any) => {
    const date = shortDate(receiptMs(r), now);
    const [code] = freightCodes({ receipts: [r] });
    const note = String(r.notes || '').replace(/^\[[^\]]*\]\s*/, '').trim();
    return {
      text: r.receivedQty ? `${date}, ${r.receivedQty} buku masuk${code ? ` lewat ${code}` : ''}` : `${date}, sisanya dibatalkan`,
      note: AUTO_NOTES.includes(note) ? '' : note,
    };
  });

// ===== Cari dan saring =====
const squash = (v: any) => String(v || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
/** Cocokkan judul buku, nomor PO, nomor order, resi, platform, dan Freight-In. Spasi dan tanda baca diabaikan. */
export const matchesPo = (po: any, text: string, platform: string): boolean => {
  const q = squash(text);
  if (!q) return !text.trim();
  return [poCode(po), po.supplierOrderNumber, poResi(po), platform, ...freightCodes(po), ...poItems(po).map((it) => it.bookName)]
    .some((v) => squash(v).includes(q));
};

export interface PoFilter { platform: string; pay: PoPay; from: string; to: string }
export const NO_FILTER: PoFilter = { platform: '', pay: '', from: '', to: '' };
export const filterCount = (f: PoFilter): number => [f.platform, f.pay, f.from || f.to].filter(Boolean).length;
export const passesFilter = (po: any, f: PoFilter): boolean => {
  if (f.platform && po.supplierId !== f.platform) return false;
  if (f.pay && f.pay !== (isUnpaid(po) ? 'unpaid' : isCardPo(po) ? 'card' : 'paid')) return false;
  if (!f.from && !f.to) return true;
  const ms = boughtMs(po);
  return ms > 0 && (!f.from || ms >= new Date(`${f.from}T00:00:00`).getTime()) && (!f.to || ms <= new Date(`${f.to}T23:59:59.999`).getTime());
};

// ===== Susunan daftar =====
const newestCode = (a: any, b: any) => boughtMs(b) - boughtMs(a) || poCode(b).localeCompare(poCode(a));
const newestDone = (a: any, b: any) => doneMs(b) - doneMs(a) || poCode(b).localeCompare(poCode(a));

export interface PoGroups {
  byStage: Record<PoStage, any[]>;
  /** Berjalan yang terlalu lama di satu tempat, yang paling lama di atas */
  late: any[];
}
export const groupPos = (list: any[], now?: number): PoGroups => {
  const byStage: Record<PoStage, any[]> = { order: [], jalan: [], gudang: [], done: [], cancel: [] };
  list.forEach((po) => byStage[stageOf(po)].push(po));
  RUNNING.forEach((s) => byStage[s].sort(newestCode));
  byStage.done.sort(newestDone);
  byStage.cancel.sort(newestDone);
  return { byStage, late: RUNNING.flatMap((s) => byStage[s]).filter((po) => lateOf(po, now)).sort((a, b) => boughtMs(a) - boughtMs(b)) };
};

// ===== Ditunggu pembeli =====
export interface BuyerNeeds {
  /** Order yang menunggu buku ini, yang paling lama di depan */
  waiting: Map<string, SalesOrder[]>;
  /** Buku yang masih kurang setelah dihitung stok dan PO berjalan */
  toBuy: { bookId: string; bookName: string; qty: number; orders: SalesOrder[] }[];
}
export const NO_NEEDS: BuyerNeeds = { waiting: new Map(), toBuy: [] };

/** Buku yang sedang dipesan di PO berjalan, per PO (yang terbaru di depan). `except` = PO yang sedang diedit. */
export const onOrder = (bookId: string, purchaseOrders: any[], except = ''): { po: any; qty: number }[] =>
  purchaseOrders.filter((po) => isOpenPo(po) && po.id !== except).sort(newestCode).flatMap((po) => {
    const qty = live(po).reduce((n, it) => n + (it.bookId === bookId ? Math.max(0, it.qty - it.qtyReceived) : 0), 0);
    return qty ? [{ po, qty }] : [];
  });

export const buyerNeeds = (queue: QueueEntry[], purchaseOrders: any[]): BuyerNeeds => {
  const waiting = new Map<string, SalesOrder[]>();
  const want = new Map<string, { name: string; qty: number; physical: number }>();
  const given = new Map<string, number>();
  for (const e of queue) {
    if (e.group !== 'wait') {
      getKemasItems(e.order).forEach((it) => given.set(it.bookId, (given.get(it.bookId) || 0) + (it.qty || 1)));
      continue;
    }
    for (const m of e.missing) {
      waiting.set(m.bookId, [...(waiting.get(m.bookId) || []), e.order]);
      want.set(m.bookId, { name: m.bookName, qty: (want.get(m.bookId)?.qty || 0) + m.need, physical: m.physical });
    }
  }
  const toBuy = [...want].flatMap(([bookId, w]) => {
    const stock = Math.max(0, w.physical - (given.get(bookId) || 0));
    const qty = w.qty - stock - onOrder(bookId, purchaseOrders).reduce((n, o) => n + o.qty, 0);
    return qty > 0 ? [{ bookId, bookName: w.name, qty, orders: waiting.get(bookId)! }] : [];
  });
  return { waiting, toBuy };
};

/** Order pembeli yang menunggu buku di PO ini dan bukunya belum datang */
export const waitersOf = (po: any, waiting: Map<string, SalesOrder[]>): SalesOrder[] => {
  if (!isOpenPo(po)) return [];
  const seen = new Map<string, SalesOrder>();
  live(po).filter((it) => it.qty > it.qtyReceived).forEach((it) => waiting.get(it.bookId)?.forEach((o) => seen.set(o.id, o)));
  return [...seen.values()];
};

/** Order yang sekarang menunggu stok dan jadi siap dikemas kalau buku ini (bookId -> jumlah) masuk. */
export const readyAfter = (orders: SalesOrder[], deps: QueueDeps, received: Map<string, number>): SalesOrder[] => {
  const before = new Set(buildPendingQueue(orders, deps).filter((e) => e.group === 'wait').map((e) => e.order.id));
  return buildPendingQueue(orders, { ...deps, stockOf: (id) => deps.stockOf(id) + (received.get(id) || 0) })
    .filter((e) => e.group === 'ready' && before.has(e.order.id)).map((e) => e.order);
};

// ===== Isi baris =====
export interface PoRowText { title: string; more: string; qty: string; part: boolean; info: string; sub: string; tone?: 'red' | 'amber' }
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const poRowText = (po: any, waiting: number, now?: number): PoRowText => {
  const stage = stageOf(po), late = lateOf(po, now), items = poTitles(po), open = isOpenPo(po);
  const day = (ms: number) => (ms ? shortDate(ms, now) : '');
  const got = poReceived(po), part = open && got > 0;
  const since = cap(({
    order: `dibeli ${day(boughtMs(po))}`, jalan: `dikirim ${day(shippedMs(po))}`, gudang: `sampai ekspedisi ${day(arrivedMs(po))}`,
    done: `diterima ${day(doneMs(po))}`, cancel: 'dibatalkan',
  } as Record<PoStage, string>)[stage].trim());
  const sub = stage === 'done' ? freightCodes(po).join(', ') || 'Tanpa Freight-In'
    : stage === 'cancel' ? day(doneMs(po)) : late ? since : poResi(po) || (stage === 'order' ? '' : 'Resi belum diisi');
  return {
    title: items[0].bookName, more: items.length > 1 ? ` +${items.length - 1} judul` : '', part,
    qty: part ? `${got} dari ${poPcs(po)} buku sudah datang`
      : `${stage === 'cancel' ? items.reduce((n, it) => n + (it.qty || it.cancelledQty), 0) : poPcs(po)} buku${waiting ? `, ditunggu ${waiting} order` : ''}`,
    info: late?.text || since, sub, tone: late?.level,
  };
};

export interface PoStep { label: string; date: string; state: 'done' | 'now' | 'next' }
export const poSteps = (po: any, now?: number): PoStep[] => {
  const stage = stageOf(po);
  const day = (ms: number) => (ms ? shortDate(ms, now) : '');
  const steps: [string, number][] = stage === 'cancel' ? [['Dibeli', boughtMs(po)], ['Dibatalkan', doneMs(po)]]
    : [['Dibeli', boughtMs(po)], ['Dikirim', shippedMs(po)], ['Di ekspedisi', arrivedMs(po)], ['Diterima', stage === 'done' ? doneMs(po) : 0]];
  const at = stage === 'cancel' ? 1 : { order: 0, jalan: 1, gudang: 2, done: 3 }[stage];
  return steps.map(([label, ms], i) => ({ label, date: i <= at ? day(ms) : '', state: i < at ? 'done' : i === at ? 'now' : 'next' }));
};

// ===== Tindakan =====
export type PoAction = 'ship' | 'arrive' | 'receive' | 'edit' | 'unship' | 'unarrive' | 'close' | 'revert' | 'remove' | 'resi';
export interface PoCan { edit: boolean; receive: boolean }
export const mainPoAction = (po: any, can: PoCan): { key: PoAction; label: string; long: string; main?: boolean } | null => {
  if (!isOpenPo(po) || !can.edit) return null;
  const stage = stageOf(po);
  if (stage === 'gudang' || po.status === 'partial') return can.receive ? { key: 'receive', label: 'Terima', long: 'Terima barang', main: true } : null;
  return stage === 'order' ? { key: 'ship', label: 'Tandai dikirim', long: 'Tandai dikirim' } : { key: 'arrive', label: 'Sudah sampai', long: 'Sudah sampai di ekspedisi' };
};
export const morePoActions = (po: any, can: PoCan): { key: PoAction; label: string; danger?: boolean }[] => {
  if (!can.edit) return [];
  const stage = stageOf(po), got = poReceived(po) > 0, main = mainPoAction(po, can);
  const remove = { key: 'remove' as const, label: 'Hapus PO', danger: true };
  if (stage === 'done') return [{ key: 'revert', label: 'Kembalikan jadi belum diterima' }, { key: 'edit', label: 'Edit PO' }];
  if (stage === 'cancel') return [{ key: 'revert', label: 'Kembalikan jadi berjalan' }, ...(po.status === 'cancelled' ? [remove] : [])];
  return [
    { key: 'edit', label: 'Edit PO' },
    ...(can.receive && main?.key !== 'receive' ? [{ key: 'receive' as const, label: 'Terima barang' }] : []),
    ...(po.status === 'partial' && stage === 'order' ? [{ key: 'ship' as const, label: 'Tandai dikirim' }] : []),
    ...(po.status === 'partial' && stage === 'jalan' ? [{ key: 'arrive' as const, label: 'Tandai sampai ekspedisi' }] : []),
    ...(stage === 'jalan' ? [{ key: 'unship' as const, label: 'Batal tandai dikirim' }] : []),
    ...(stage === 'gudang' ? [{ key: 'unarrive' as const, label: 'Batal tandai sampai' }] : []),
    { key: 'close', label: got ? 'Sisanya tidak datang' : 'Dibatalkan penjual' },
    ...(got ? [{ key: 'revert' as const, label: 'Kembalikan jadi belum diterima' }] : [remove]),
  ];
};
