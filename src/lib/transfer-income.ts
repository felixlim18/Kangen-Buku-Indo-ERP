// Aturan Penerimaan Transfer tanpa Firestore dan React: daftar order, riwayat uang masuk, hitungan terima transfer
// (pembulatan rupiah, kurang, lebih), dan rencana pengembalian uang. Yang menulis ke Firestore: transfer-posting.ts.
// Semua jumlah NT$ dalam sen. Selisih apa pun (pembulatan rupiah, kurang yang dianggap lunas, lebih) masuk 5500 Beban Lain-lain.
import type { ExtraBill, SalesOrder } from '../types';
import { codBillOf, dpOf, upfrontPaid } from './dp';
import { getOrderDateMs, getTimestampMs } from './order-dates';
import { displayCode, displayName } from './sales-row-view';
import { EXTRA_PAY_REF, EXTRA_REFUND_REF, unbilledText } from './wrong-ship';

/** Sisa di bawah ini hanya pembulatan (5 sen), sama dengan isUnpaidTransferOrder */
export const ROUNDING = 5;
/** Rupiah dibulatkan ke bawah per Rp 5.000 */
export const RP_STEP = 5000;
export const PAY_REF = 'sales_order_transfer_payment';
export const REFUND_REF = 'sales_order_transfer_refund';
export const BEBAN_CODE = '5500';

export type Cash = '1101' | '1102';
export const cashName = (c: Cash) => (c === '1102' ? 'Cash Rupiah' : 'Cash NTD');

// ===== Order =====
export interface TransferOrder {
  id: string;
  code: string;
  name: string;
  channel: string;
  via: string;
  status: string;
  /** Ditagih lewat transfer. False = SO COD yang hanya punya uang selisih salah kirim, atau kirim ulang yang tidak ditagih */
  billed: boolean;
  /** Draft yang belum dikonfirmasi (isDraft) */
  unconfirmed: boolean;
  /** Yang harus ditransfer: seluruh total order, atau DP-nya saja untuk Transfer + COD */
  total: number;
  paid: number;
  /** Transfer + COD: DP yang disepakati, 0 kalau bukan */
  dp: number;
  /** Sisa yang dibayar pembeli waktu mengambil paket, hanya untuk Transfer + COD */
  cod: number;
  /** Lunas menurut order (paymentStatus 'paid' dihormati seperti isUnpaidTransferOrder) */
  settled: boolean;
  orderMs: number;
  books: string[];
  order: SalesOrder;
}

export const fromSalesOrder = (o: SalesOrder): TransferOrder => {
  const dp = unbilledText(o) ? 0 : dpOf(o), paid = dp ? upfrontPaid(o) : o.amountPaid || 0, total = dp || o.totalPrice || 0;
  return {
    id: o.id, code: displayCode(o), name: displayName(o), channel: o.platformChannel || (o as any).platformOrder || 'Lainnya', via: (o as any).pickupLogistics || '',
    billed: (o.paymentMethod === 'Transfer' || dp > 0) && !unbilledText(o), status: o.status || 'draft', unconfirmed: !!(o as any).isDraft, total, paid, dp, cod: dp ? codBillOf(o) : 0,
    settled: (!dp && o.paymentStatus === 'paid') || paid >= total - ROUNDING,
    orderMs: getOrderDateMs(o), books: (o.items || []).map((it) => it.bookName).filter(Boolean), order: o,
  };
};

/** Rupiah yang disepakati untuk DP ini, selama belum ada yang masuk. 0 = tidak ada kesepakatan rupiah. */
export const agreedRp = (t: TransferOrder): number => (t.dp && !t.paid ? t.order.dpRp || 0 : 0);
export const leftOf = (t: Pick<TransferOrder, 'total' | 'paid'>) => Math.max(0, t.total - t.paid);
const OPEN = ['draft', 'confirmed', 'packed', 'shipped', 'returned'];
/** Masih bisa menerima transfer di sini. Order Return tidak ditagih lagi. */
export const isOwing = (t: TransferOrder) => t.billed && OPEN.includes(t.status) && t.status !== 'returned' && !t.settled;
/** Sudah dibayar (atau total NT$ 0) tapi belum Selesai: uangnya masih di 2110 dan bisa dikembalikan */
export const isPaidOpen = (t: TransferOrder) => t.billed && OPEN.includes(t.status) && (t.settled ? t.paid > 0 || t.total <= 0 : false);
/** Bisa dikembalikan uangnya. Order Dikirim harus Return dulu. */
export const canRefund = (t: TransferOrder) => t.paid > 0 && ['draft', 'confirmed', 'packed', 'returned'].includes(t.status);

/** Uang selisih salah kirim: `extra` ditambah pembeli, `refund` dikembalikan ke pembeli. Total SO-nya tidak ikut berubah. */
export interface BillRow { t: TransferOrder; bill: ExtraBill; ms: number }
export const billRows = (orders: TransferOrder[], status: ExtraBill['status']): BillRow[] => orders.flatMap((t) => (t.order.extraBills || [])
  .filter((b) => b.status === status && (t.status === 'shipped' || (t.status === 'completed' && status === 'open')))
  .map((bill) => ({ t, bill, ms: getTimestampMs(bill.at) || t.orderMs }))).sort((a, b) => a.ms - b.ms);

export const statusText = (t: TransferOrder): string => {
  switch (t.status) {
    case 'packed': return 'Dikemas';
    case 'shipped': return 'Dikirim';
    case 'returned': return 'Return';
    case 'completed': return 'Selesai';
    case 'cancelled': return 'Dibatalkan';
    default: return t.unconfirmed ? 'Draft, belum dikonfirmasi' : 'Pending';
  }
};

// ===== Uang masuk dan keluar (dari jurnal) =====
export interface Payment {
  journalId: string;
  orderId: string;
  kind: 'in' | 'out';
  date: string;
  cash: Cash;
  /** Nilai NT$ yang masuk/keluar kas */
  cashCents: number;
  /** Nilai yang dicatat ke 2110 (mengurangi/menambah tagihan) */
  credited: number;
  /** Rupiah yang masuk/keluar, untuk Cash Rupiah */
  rp: number;
  note: string;
  refundedBy: string;
  movedFrom: string;
  createdMs: number;
  /** Uang selisih salah kirim, bukan pembayaran total SO */
  extra?: boolean;
}

const dayOf = (v: any): string => {
  const ms = getTimestampMs(v);
  if (!ms) return '';
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Baca jurnal penerimaan/pengembalian transfer. null kalau bukan jurnal itu. */
export const fromJournal = (id: string, j: any): Payment | null => {
  const extra = j.refType === EXTRA_PAY_REF || j.refType === EXTRA_REFUND_REF;
  if (!extra && j.refType !== PAY_REF && j.refType !== REFUND_REF) return null;
  const lines: any[] = j.lines || [];
  const cashLine = lines.find((l) => l.accountCode === '1101' || l.accountCode === '1102');
  const dp = lines.filter((l) => l.accountCode === '2110' || (extra && l.accountCode === '4100'));
  if (!cashLine) return null;
  const out = j.refType === REFUND_REF || j.refType === EXTRA_REFUND_REF;
  const cashCents = out ? (cashLine.credit || 0) - (cashLine.debit || 0) : (cashLine.debit || 0) - (cashLine.credit || 0);
  const credited = dp.reduce((a, l) => a + (out ? (l.debit || 0) - (l.credit || 0) : (l.credit || 0) - (l.debit || 0)), 0);
  const rp = cashLine.accountCode === '1102' ? (out ? cashLine.originalCreditIDR || 0 : cashLine.originalDebitIDR || 0) : 0;
  return {
    journalId: id, orderId: j.refId || '', kind: out ? 'out' : 'in', date: dayOf(j.date), cash: cashLine.accountCode, cashCents, credited, rp,
    note: j.transferNote || '', refundedBy: j.refundedBy || '', movedFrom: j.movedFrom?.code || '', createdMs: getTimestampMs(j.createdAt) || 0, ...(extra ? { extra } : {}),
  };
};

/** Selisih yang masuk 5500 (positif = beban, negatif = pengurang beban) */
export const gapOf = (p: Pick<Payment, 'credited' | 'cashCents' | 'kind'>) => (p.kind === 'in' ? p.credited - p.cashCents : p.cashCents - p.credited);
/** Nilai bersih kas: masuk positif, keluar negatif */
export const netCash = (p: Payment) => (p.kind === 'in' ? p.cashCents : -p.cashCents);
/** Uang masuk yang belum dikembalikan: dasar pengembalian dan pemindahan */
export const liveIns = (list: Payment[]) => list.filter((p) => p.kind === 'in' && !p.refundedBy && !p.extra);
/** Boleh dihapus sebagai salah catat */
export const canDelete = (p: Payment, t?: TransferOrder) => p.kind === 'in' && !p.extra && !p.refundedBy && !!t && !['completed', 'cancelled'].includes(t.status);

// ===== Terima transfer =====
export type Mode = 'tagih' | 'beban';
export type ReceiveKind = 'empty' | 'pas' | 'bulat' | 'kurang' | 'lebih';
export interface ReceiveInput {
  /** Sisa tagihan (sen) */
  left: number;
  cash: Cash;
  /** Angka yang diketik: NT$ (boleh desimal) atau rupiah */
  value: number;
  /** Rupiah per NT$ */
  rate: number;
  mode?: Mode;
  /** Rupiah yang sudah disepakati untuk sisa ini: kalau persis segitu yang masuk, dianggap lunas walau kurs berubah */
  agreed?: number;
}
export interface ReceivePlan {
  kind: ReceiveKind;
  /** Nilai NT$ uang yang masuk kas (sen) */
  cashCents: number;
  rp: number;
  /** Yang dicatat lunas ke 2110 (sen) */
  credited: number;
  /** Ke 5500: positif = debit beban, negatif = kredit beban */
  gap: number;
  /** Rupiah yang dicatat di 2110 dan 5500 (hanya Cash Rupiah) */
  rpCredited: number;
  rpGap: number;
  /** Sisa tagihan sesudah ini */
  leftAfter: number;
  mode: Mode | null;
  /** Kurang dari tagihan: perlu pilih masih ditagih atau anggap lunas */
  needMode: boolean;
}

export const billRp = (left: number, rate: number) => Math.round((left / 100) * rate);
/** Isian rupiah otomatis: tagihan dibulatkan ke bawah per Rp 5.000 */
export const roundedRp = (left: number, rate: number) => {
  const bill = billRp(left, rate);
  return Math.floor(bill / RP_STEP) * RP_STEP || bill;
};

export const planReceive = ({ left, cash, value, rate, mode, agreed }: ReceiveInput): ReceivePlan => {
  const idr = cash === '1102';
  const rp = idr ? Math.round(value) : 0;
  const cashCents = idr ? (rate > 0 ? Math.round((rp / rate) * 100) : 0) : Math.round(value * 100);
  const empty: ReceivePlan = { kind: 'empty', cashCents: 0, rp: 0, credited: 0, gap: 0, rpCredited: 0, rpGap: 0, leftAfter: left, mode: null, needMode: false };
  if (!(cashCents > 0)) return empty;
  const bill = billRp(left, rate);
  const bulat = idr && !!agreed && rp === agreed || idr && rp >= Math.floor(bill / RP_STEP) * RP_STEP && rp <= Math.ceil(bill / RP_STEP) * RP_STEP;
  let kind: ReceiveKind, credited: number, m: Mode | null = null;
  if (Math.abs(cashCents - left) <= 1) { kind = 'pas'; credited = left; }
  else if (bulat) { kind = 'bulat'; credited = left; }
  else if (cashCents < left) { kind = 'kurang'; m = mode || 'tagih'; credited = m === 'beban' ? left : cashCents; }
  else { kind = 'lebih'; credited = left; }
  const gap = credited - cashCents;
  let rpCredited = idr ? (gap ? billRp(credited, rate) : rp) : 0;
  let rpGap = idr ? rpCredited - rp : 0;
  // Pembulatan sen bisa membuat arah rupiahnya terbalik: biarkan 5500 tanpa rupiah, 2110 sama dengan uang masuk
  if (idr && (Math.sign(rpGap) !== Math.sign(gap))) { rpCredited = rp; rpGap = 0; }
  const leftAfter = Math.max(0, left - credited);
  return { kind, cashCents, rp, credited, gap, rpCredited, rpGap, leftAfter: leftAfter <= ROUNDING ? 0 : leftAfter, mode: m, needMode: kind === 'kurang' };
};

export interface Line { account: string; accountCode: string; debit: number; credit: number; originalCurrency?: 'IDR'; originalDebitIDR?: number; originalCreditIDR?: number }
const ACC: Record<string, string> = { '1101': 'Cash: NTD', '1102': 'Cash: Rupiah', '2110': 'Pendapatan Diterima di Muka', [BEBAN_CODE]: 'Beban Lain-lain' };
const ln = (code: string, debit: number, credit: number, idr?: { d: number; c: number }): Line => ({
  account: ACC[code], accountCode: code, debit, credit, ...(idr ? { originalCurrency: 'IDR' as const, originalDebitIDR: idr.d, originalCreditIDR: idr.c } : {}),
});

/** Baris jurnal terima transfer: D Kas, D/K 5500 selisih, K 2110 */
export const receiveLines = (p: ReceivePlan, cash: Cash): Line[] => {
  const idr = cash === '1102';
  const x = (d: number, c: number) => (idr ? { d, c } : undefined);
  const lines = [ln(cash, p.cashCents, 0, x(p.rp, 0))];
  if (p.gap > 0) lines.push(ln(BEBAN_CODE, p.gap, 0, x(Math.max(0, p.rpGap), 0)));
  lines.push(ln('2110', 0, p.credited, x(0, p.rpCredited)));
  if (p.gap < 0) lines.push(ln(BEBAN_CODE, 0, -p.gap, x(0, Math.max(0, -p.rpGap))));
  return lines;
};

/** Baris jurnal pengembalian: kebalikan persis jurnal-jurnal penerimaannya, digabung per akun */
export const reverseLines = (journals: { lines?: Line[] }[]): Line[] => {
  const by = new Map<string, Line>();
  for (const j of journals) for (const l of j.lines || []) {
    const cur = by.get(l.accountCode) || { ...ln(l.accountCode, 0, 0), account: l.account || ACC[l.accountCode] || l.accountCode };
    cur.debit += l.credit || 0; cur.credit += l.debit || 0;
    if (l.originalCurrency === 'IDR') {
      cur.originalCurrency = 'IDR';
      cur.originalDebitIDR = (cur.originalDebitIDR || 0) + (l.originalCreditIDR || 0);
      cur.originalCreditIDR = (cur.originalCreditIDR || 0) + (l.originalDebitIDR || 0);
    }
    by.set(l.accountCode, cur);
  }
  // Debit dan kredit akun yang sama saling dihapus
  return [...by.values()].map((l) => {
    const n = l.debit - l.credit, r = (l.originalDebitIDR || 0) - (l.originalCreditIDR || 0);
    return { ...l, debit: Math.max(0, n), credit: Math.max(0, -n), ...(l.originalCurrency ? { originalDebitIDR: Math.max(0, r), originalCreditIDR: Math.max(0, -r) } : {}) };
  }).filter((l) => l.debit || l.credit).sort((a, b) => b.debit - a.debit);
};

export const isBalanced = (lines: Line[]) => {
  const d = lines.reduce((a, l) => a + l.debit, 0), c = lines.reduce((a, l) => a + l.credit, 0);
  const idr = lines.some((l) => l.originalCurrency === 'IDR');
  const di = lines.reduce((a, l) => a + (l.originalDebitIDR || 0), 0), ci = lines.reduce((a, l) => a + (l.originalCreditIDR || 0), 0);
  return d > 0 && d === c && (!idr || di === ci);
};

// ===== Tampilan =====
export const ntd = (cents: number) => `NT$ ${((cents || 0) / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
export const num = (cents: number) => ((cents || 0) / 100).toLocaleString('en-US', { maximumFractionDigits: 2 });
export const rupiah = (n: number) => `Rp ${Math.round(n || 0).toLocaleString('en-US')}`;
export const signed = (cents: number) => `${cents < 0 ? '−' : ''}${num(Math.abs(cents))}`;
/** "1,234.5" atau "1.234" dari ketikan; koma dianggap pemisah ribuan */
export const parseAmount = (s: string) => {
  const n = parseFloat(String(s).replace(/,/g, '').replace(/[^\d.]/g, ''));
  return Number.isFinite(n) ? n : 0;
};
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
export const dayText = (iso: string) => (iso ? `${+iso.slice(8, 10)} ${MONTHS[+iso.slice(5, 7) - 1]}` : '');
const DAYS = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
export const dayLong = (iso: string) => `${DAYS[new Date(`${iso}T12:00:00`).getDay()]}, ${dayText(iso)} ${iso.slice(0, 4)}`;
export const daysSince = (ms: number, now = Date.now()) => (ms ? Math.max(0, Math.floor((now - ms) / 864e5)) : 0);
export const daysBetween = (iso: string, today: string) => Math.round((new Date(`${today}T12:00:00`).getTime() - new Date(`${iso}T12:00:00`).getTime()) / 864e5);

/** Kalimat satu baris untuk riwayat uang masuk */
export const paymentLine = (p: Payment): { text: string; sub: string; out: boolean } => {
  const g = gapOf(p), gt = Math.abs(g) >= 1 ? `, ${g > 0 ? 'kurang' : 'lebih'} ${ntd(Math.abs(g))} dicatat ke Beban Lain-lain` : '';
  const money = p.cash === '1102' ? rupiah(p.rp) : ntd(p.cashCents);
  if (p.kind === 'out') return { text: `${money} dikembalikan ke pembeli`, sub: [p.journalId, p.note].filter(Boolean).join(' · '), out: true };
  const head = p.movedFrom ? `${ntd(p.credited)} pindahan dari ${p.movedFrom}` : `${money} masuk ke ${cashName(p.cash)}`;
  const sub = [p.journalId, p.cash === '1102' && !p.movedFrom ? `${ntd(p.cashCents)}${gt}` : gt.replace(/^, /, ''), p.refundedBy ? `dikembalikan (${p.refundedBy})` : '', p.note].filter(Boolean).join(' · ');
  return { text: head, sub, out: false };
};

// ===== Terima banyak =====
export interface PasteHit { id: string; value: string }
/** Baris "S261220003 650" atau "#S261220003<tab>650"; kode dicocokkan tanpa # dan tanpa beda huruf besar */
export const readPaste = (text: string, owing: TransferOrder[]): { hits: PasteHit[]; missing: string[] } => {
  const hits: PasteHit[] = [], missing: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const lineText = raw.trim();
    if (!lineText) continue;
    const [code, value = ''] = lineText.split(/[\t ]+/);
    const key = code.replace(/^#+/, '').toUpperCase();
    const t = owing.find((o) => o.code.replace(/^#+/, '').toUpperCase() === key);
    if (t) hits.push({ id: t.id, value: value.trim() }); else missing.push(code);
  }
  return { hits, missing };
};
