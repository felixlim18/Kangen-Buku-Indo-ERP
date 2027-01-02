// Aturan Piutang Usaha tanpa Firestore dan React: daftar, kelompok, hasil cek platform, dan hitungan pembayaran.
// Yang menulis ke Firestore: receivable-posting.ts.
import type { SalesOrder } from '../types';
import { getAutoShipPlatform, isFamiStoreOrderNo, type PaymentPlatform } from './auto-ship';
import { getTimestampMs, shortDate } from './order-dates';
import { detectLogisticsFromResi, sanitizeResiNumber } from './sales-logistics-utils';
import { displayName } from './sales-row-view';

/** Sisa di bawah ini hanya pembulatan (5 sen) */
export const ROUNDING = 5;
/** refType jurnal ubah nominal. Ikut dihapus saat order dikembalikan ke Dikirim (db-helpers.ts). */
export const NOMINAL_REF = 'sales_order_nominal';

/** Uang yang sudah cair menurut situs platform, disimpan di order supaya selisihnya tidak hilang saat refresh */
export interface PlatformPayment { platform: PaymentPlatform; amount: number; paidDate: string; checkedAt?: any }
export interface NominalChange { id: string; date: string; from: number; to: number; note: string; by: string; at?: any }

export interface Receivable {
  id: string;
  source: 'so' | 'manual';
  code: string;
  orderNo: string;
  /** Resi FamilyMart 11 digit, untuk cek di situsnya */
  fmResi: string;
  name: string;
  channel: string;
  via: string;
  subtotal: number;
  discount: number;
  fee: number;
  total: number;
  paid: number;
  /** Transfer + COD: DP yang sudah dipakai waktu Selesai. Tidak termasuk `total` dan `paid`, karena tidak pernah jadi piutang. */
  dp: number;
  off: number;
  due: string;
  sortMs: number;
  paidMs: number;
  platformPayment?: PlatformPayment;
  changes: NominalChange[];
}

export type Kind = 'beda' | 'sisa' | 'telat' | 'tunggu' | 'lunas';
export const OPEN_KINDS = ['beda', 'sisa', 'telat', 'tunggu'] as const;

/** Piutang di buku besar baru ada setelah order Selesai. Order Dikirim yang sudah dibayar lewat Penerimaan Transfer. */
export const isReceivableOrder = (o: any): boolean => o.status === 'completed' && (
  o.wasPiutang === true || o.paymentStatus === 'unpaid' || o.paymentStatus === 'partial' || o.isUnpaid === true
  || o.paymentMethod === 'Unpaid' || o.paymentMethod === 'Belum Dibayar');

const FM = (resi: string) => (/^\d{11}$/.test(resi) && detectLogisticsFromResi(resi) === 'FamilyMart' ? resi : '');

export const fromOrder = (id: string, o: any): Receivable => ({
  id, source: 'so', code: String(o.orderCode || id).replace(/^#+/, ''), orderNo: String(o.orderNumber || '').trim(), fmResi: FM(sanitizeResiNumber(o.shipment?.shippingNumber)),
  name: displayName(o as SalesOrder), channel: o.platformChannel || o.platformOrder || 'Lainnya', via: o.pickupLogistics || '',
  subtotal: o.subtotal ?? (o.totalPrice || 0) + (o.discount || 0) + (o.platformFee || 0), discount: o.discount || 0, fee: o.platformFee || 0,
  total: (o.totalPrice || 0) - (o.dpApplied || 0), paid: Math.max(0, (o.amountPaid || 0) - (o.dpApplied || 0)), dp: o.dpApplied || 0, off: o.writtenOff || 0, due: o.dueDate || '',
  sortMs: getTimestampMs(o.completedAt) || getTimestampMs(o.createdAt) || 0, paidMs: getTimestampMs(o.receivablePaidAt) || 0,
  platformPayment: o.platformPayment || undefined, changes: o.nominalChanges || [],
});

export const fromManual = (id: string, m: any): Receivable => ({
  id, source: 'manual', code: m.receivableCode || id, orderNo: '', fmResi: '', name: m.debtorName || 'Tanpa nama', channel: 'Manual', via: m.notes || '',
  subtotal: m.amountNTD || 0, discount: 0, fee: 0, total: m.amountNTD || 0, paid: m.amountPaid || 0, dp: 0, off: m.writtenOff || 0, due: m.dueDate || '',
  sortMs: getTimestampMs(m.createdAt) || 0, paidMs: getTimestampMs(m.receivablePaidAt) || 0, changes: [],
});

/** Sama dengan saldo akun 1110 untuk piutang ini */
export const leftOf = (r: Pick<Receivable, 'total' | 'paid' | 'off'>): number => r.total - r.paid - r.off;
export const isOpen = (r: Receivable): boolean => leftOf(r) > ROUNDING;

/** Situs tempat pelunasan order ini bisa dicek. Shopee, iOPEN, dan FamiStore dari nomor order, FamilyMart dari nomor resi. */
export const siteOf = (r: Receivable): PaymentPlatform | null => (r.source === 'so' ? getAutoShipPlatform(r.orderNo) || (isFamiStoreOrderNo(r.orderNo) ? 'famistore' : null) || (r.fmResi ? 'familymart' : null) : null);
export const SITE: Record<PaymentPlatform, string> = { shopee: 'Shopee', iopen: 'iOPEN', familymart: 'FamilyMart', famistore: 'FamiStore' };

/**
 * Uang yang cair di platform dibanding catatan. match = sisanya persis tertutup uang itu; settled = uang itu yang sudah
 * tercatat masuk, jadi sisanya potongan; diff = beda. Order dengan DP cocok kalau platform mencairkan sisanya saja.
 */
export const compare = (r: Receivable, amount: number): 'match' | 'settled' | 'diff' => {
  const same = (n: number) => Math.abs(amount - n) <= ROUNDING;
  if (same(r.total - r.off)) return 'match';
  if (r.paid > 0 && same(r.paid)) return 'settled';
  return same(leftOf(r)) ? 'match' : 'diff';
};
export const checkState = (r: Receivable) => (r.platformPayment?.amount ? compare(r, r.platformPayment.amount) : null);

const DAY = 86_400_000;
const dayMs = (day: string) => new Date(`${day}T12:00:00`).getTime();
export const dayText = (day: string, now?: number): string => (day ? shortDate(dayMs(day), now) : '');
export const lateDays = (r: Receivable, today: string): number => (r.due && r.due < today ? Math.round((dayMs(today) - dayMs(r.due)) / DAY) : 0);

export const kindOf = (r: Receivable, today: string): Kind => {
  if (!isOpen(r)) return 'lunas';
  if (checkState(r) === 'diff') return 'beda';
  if (r.paid > 0) return 'sisa';
  return lateDays(r, today) ? 'telat' : 'tunggu';
};

/** 43200 -> "432"; sen hanya ditulis kalau ada */
export const amt = (cents: number): string => ((cents || 0) / 100).toLocaleString('en-US', { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 }).replace('-', '−');
export const ntd = (cents: number): string => `NT$ ${amt(cents)}`;
export const toCents = (text: string): number => Math.round((parseFloat(text.replace(/,/g, '')) || 0) * 100);

export interface RowText { main: string; sub: string; tone?: 'amber' | 'red' | 'green' }
export const rowText = (r: Receivable, today: string): RowText => {
  const late = lateDays(r, today), due = late ? `Telat ${late} hari` : r.due ? `Jatuh tempo ${dayText(r.due)}` : '';
  const p = r.platformPayment;
  switch (kindOf(r, today)) {
    case 'beda': return { main: `${SITE[p!.platform]} ${amt(p!.amount)}, beda ${p!.amount > r.total - r.off ? '+' : ''}${amt(p!.amount - (r.total - r.off))}`, sub: p!.paidDate ? `Cair ${dayText(p!.paidDate)}` : '', tone: 'amber' };
    case 'sisa': return { main: `Sudah masuk ${amt(r.paid)}`, sub: due };
    case 'telat': return { main: due, sub: `Jatuh tempo ${dayText(r.due)}`, tone: 'red' };
    case 'tunggu': return { main: 'Belum dibayar', sub: due };
    default: return r.off > 0
      ? { main: r.paid > 0 ? `${amt(r.off)} tidak dibayar` : 'Tidak dibayar', sub: r.paidMs ? shortDate(r.paidMs) : '' }
      : { main: 'Lunas', sub: r.paidMs ? shortDate(r.paidMs) : '', tone: 'green' };
  }
};

export const matches = (r: Receivable, query: string): boolean => {
  const q = query.trim().toLowerCase().replace(/^#/, '');
  return !q || [r.name, r.code, r.orderNo, r.fmResi, r.via].some((s) => s.toLowerCase().includes(q));
};

/** Yang paling lama menunggu di atas; yang sudah lunas dari yang terbaru */
export const sortOpen = (a: Receivable, b: Receivable) => (a.due || '9').localeCompare(b.due || '9') || a.sortMs - b.sortMs;
export const sortDone = (a: Receivable, b: Receivable) => (b.paidMs || b.sortMs) - (a.paidMs || a.sortMs);

// ===== Ubah nominal =====

/** Kenapa nominal ini tidak bisa dipakai, atau '' kalau bisa */
export const nominalProblem = (r: Receivable, to: number): string => {
  const least = r.paid + r.off;
  if (!(to > 0)) return 'Isi jumlah yang masuk ke rekening.';
  if (to < least - ROUNDING) return `Sudah tercatat masuk ${ntd(r.paid)}${r.off ? ` dan ${ntd(r.off)} tidak dibayar` : ''}. Nominal tidak bisa lebih kecil. Batalkan dulu pembayarannya kalau salah.`;
  return '';
};

/** Selisih nominal masuk ke Diskon Sales Order. Diskon minus = harga ditambah, sama seperti di form order. */
export const discountAfter = (r: Pick<Receivable, 'discount' | 'total'>, to: number): number => r.discount + r.total - to;

/** Catatan di Sales Order kalau nominalnya pernah diubah dari Piutang Usaha */
export const nominalNote = (o: { nominalChanges?: NominalChange[]; dpApplied?: number | null }): string => {
  // Di Piutang nominalnya tanpa DP, di Sales Order totalnya dengan DP
  const c = o.nominalChanges?.[o.nominalChanges.length - 1], dp = o.dpApplied || 0;
  return c ? `Nominal diubah dari ${amt(c.from + dp)} jadi ${amt(c.to + dp)} di Piutang Usaha, ${dayText(c.date)}${c.by ? ` oleh ${c.by}` : ''}${c.note ? `. ${c.note}` : ''}` : '';
};

// ===== Catat ke dokumen =====

export interface Entry {
  /** Nominal baru (total yang masuk ke rekening) */
  nominal?: number;
  pay?: number;
  off?: number;
  /** Biaya platform yang terbukti dari rincian iOPEN, dicatat ke 5330 */
  fee?: number;
  /** Nominal yang dilihat di layar. Kalau di database sudah lain, tidak dicatat. */
  expectTotal?: number;
}

export const statusOf = (total: number, paid: number, off: number): 'unpaid' | 'partial' | 'paid' | 'written_off' => {
  if (total - paid - off <= ROUNDING) return off > 0 && paid <= 0 ? 'written_off' : 'paid';
  return paid > 0 ? 'partial' : 'unpaid';
};

/** Isian dokumen setelah `e` dicatat. Dipanggil di dalam transaksi dengan data terbaru, jadi klik ganda tertolak di sini. */
export const applyEntry = (r: Receivable, e: Entry) => {
  const pay = e.pay || 0, off = e.off || 0, fee = e.fee || 0;
  if (e.expectTotal !== undefined && e.expectTotal !== r.total) throw new Error(`${r.code} baru saja berubah. Tutup jendela ini lalu coba lagi.`);
  if (r.source === 'manual' && (e.nominal !== undefined || fee)) throw new Error('Nominal piutang manual tidak terhubung ke Sales Order.');
  const total = (e.nominal ?? r.total) - fee;
  if (e.nominal !== undefined) { const bad = nominalProblem(r, e.nominal); if (bad) throw new Error(`${r.code}: ${bad}`); }
  const left = total - r.paid - r.off;
  if (pay < 0 || off < 0 || fee < 0) throw new Error('Jumlah tidak boleh minus.');
  if (pay + off > left + ROUNDING) throw new Error(`${r.code} tinggal ${ntd(Math.max(0, left))}, jadi ${ntd(pay + off)} tidak dicatat.`);
  const next = { total, fee: r.fee + fee, discount: e.nominal === undefined ? r.discount : discountAfter(r, e.nominal), paid: r.paid + pay, off: r.off + off };
  const status = statusOf(next.total, next.paid, next.off);
  return { ...next, status, done: status === 'paid' || status === 'written_off' };
};

// ===== Riwayat =====

export type LogKind = 'pay' | 'nominal' | 'off' | 'start' | 'fee' | 'other';
export interface Log { id: string; kind: LogKind; day: number; text: string; sub: string; amount: number; undo: boolean }

const line1110 = (j: any) => (j.lines || []).filter((l: any) => String(l.accountCode).trim() === '1110');
const sum = (list: any[], side: 'debit' | 'credit') => list.reduce((n, l) => n + (l[side] || 0), 0);
export const credit1110 = (j: any): number => sum(line1110(j), 'credit') - sum(line1110(j), 'debit');

/** Jurnal milik satu piutang, yang terbaru di atas. Jurnal tanpa akun 1110 (stok, HPP) tidak ikut. */
export const historyOf = (journals: any[], r: Receivable): Log[] => {
  const logs = journals.filter((j) => line1110(j).length).map((j): Log & { made: number } => {
    const n = credit1110(j), base = { id: j.id, day: getTimestampMs(j.date) || 0, made: getTimestampMs(j.createdAt) || 0, amount: Math.abs(n), sub: ntd(Math.abs(n)), undo: false };
    switch (j.refType) {
      case 'sales_order_payment': return { ...base, kind: 'pay', undo: true, text: `Uang masuk ke ${(j.lines || []).some((l: any) => l.accountCode === '1102' && l.debit) ? 'Cash Rupiah' : 'Cash NTD'}` };
      case 'receivable_writeoff': return { ...base, kind: 'off', undo: true, text: 'Dicatat tidak akan dibayar' };
      case NOMINAL_REF: return { ...base, kind: 'nominal', undo: true, text: `Nominal diubah dari ${amt(j.nominalFrom || 0)} jadi ${amt(j.nominalTo || 0)}`, sub: j.nominalNote || 'Masuk ke diskon Sales Order' };
      case 'manual_receivable': return { ...base, kind: 'start', text: 'Piutang dicatat' };
      case 'sales_order_completed': return n < 0 ? { ...base, kind: 'start', text: 'Order selesai, jadi piutang' } : { ...base, kind: 'fee', text: 'Biaya platform dipotong' };
      case 'sales_order_tertinggal_cancel': return { ...base, kind: 'other', text: 'Buku tidak jadi dikirim' };
      default: return { ...base, kind: 'other', text: j.description || 'Jurnal lain' };
    }
  });
  // Pelunasan lama yang jurnalnya tidak ada: tetap harus bisa dibatalkan
  // selama piutangnya memang masih ada di buku besar. Yang dibayar di muka (2110) tidak pernah jadi piutang.
  const ghost = r.paid - logs.filter((l) => l.kind === 'pay').reduce((n, l) => n + l.amount, 0);
  const owed = -journals.reduce((n, j) => n + credit1110(j), 0) - leftOf(r) >= ghost - ROUNDING;
  if (ghost > ROUNDING) logs.push({ id: '', kind: 'pay', day: 0, made: 0, text: owed ? 'Pembayaran lama tanpa jurnal' : 'Dibayar di muka', sub: ntd(ghost), amount: ghost, undo: owed });
  return logs.sort((a, b) => b.made - a.made || b.day - a.day);
};


/** Angka setelah satu catatan dibatalkan */
export const afterUndo = (r: Receivable, log: { kind: 'pay' | 'nominal' | 'off'; amount: number; from?: number; to?: number }) => {
  const next = { total: r.total, discount: r.discount, paid: r.paid, off: r.off };
  if (log.kind === 'pay') next.paid = Math.max(0, r.paid - log.amount);
  if (log.kind === 'off') next.off = Math.max(0, r.off - log.amount);
  if (log.kind === 'nominal') {
    const back = (log.from || 0) - (log.to || 0);
    next.total = r.total + back;
    next.discount = r.discount - back;
    if (next.total < r.paid + r.off - ROUNDING) throw new Error('Batalkan dulu pembayaran sesudahnya, karena uang yang masuk lebih besar dari nominal lama.');
  }
  return { ...next, status: statusOf(next.total, next.paid, next.off) };
};

// ===== Terima banyak =====

export interface BulkRow { code: string; amount: string }
export type BulkState = 'ok' | 'less' | 'over' | 'zero' | 'paid' | 'twice' | 'none' | '';
export interface BulkLine { r: Receivable | null; cents: number; state: BulkState }

const key = (s: string) => s.trim().toUpperCase().replace(/^#/, '');
export const findByCode = (list: Receivable[], code: string): Receivable | null => {
  const k = key(code);
  if (!k) return null;
  const hit = list.filter((r) => [r.code, r.orderNo, r.fmResi].some((c) => c && key(c) === k));
  return hit.find(isOpen) || hit[0] || null;
};
export const readBulk = (rows: BulkRow[], list: Receivable[]): BulkLine[] => {
  const seen = new Set<string>();
  return rows.map(({ code, amount }) => {
    if (!code.trim()) return { r: null, cents: 0, state: '' };
    const r = findByCode(list, code), cents = toCents(amount);
    if (!r) return { r, cents, state: 'none' };
    if (seen.has(r.id)) return { r, cents, state: 'twice' };
    seen.add(r.id);
    const left = leftOf(r);
    return { r, cents, state: !isOpen(r) ? 'paid' : cents <= 0 ? 'zero' : cents > left + ROUNDING ? 'over' : cents < left - ROUNDING ? 'less' : 'ok' };
  });
};
/** Tempelan dari Excel: kolom nomor order, lalu uang masuk. Satu kolom saja juga boleh. */
export const pasteRows = (text: string): string[][] => text.replace(/\r/g, '').replace(/\n+$/, '').split('\n').map((l) => l.split('\t').map((c) => c.trim()));
