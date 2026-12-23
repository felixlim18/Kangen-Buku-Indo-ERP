// Aturan hitung menu Laporan (Penjualan, Ringkasan usaha, Kegiatan user). Murni: tanpa React dan Firestore,
// supaya bisa diuji dengan scripts/test-report.ts. Semua uang dalam sen NTD.
import type { SalesOrder } from '../types';
import { getOrderDateMs, getTimestampMs } from './order-dates';
import { displayCode, displayName } from './sales-row-view';
import { isReceivableOrder } from './receivables';
import { extraNet, isSk, isUnbilled } from './wrong-ship';
import { boughtMs, shippedMs, arrivedMs, stageOf, poCode } from './purchase-list';

export const DAY = 86_400_000;

// ===================================================================== Tanggal
const pad = (n: number) => String(n).padStart(2, '0');
/** Tanggal lokal YYYY-MM-DD */
export const dayKey = (ms: number): string => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
export const dayStart = (key: string): number => new Date(`${key}T00:00:00`).getTime();
export const dayEnd = (key: string): number => new Date(`${key}T23:59:59.999`).getTime();
export const addDays = (key: string, n: number): string => { const d = new Date(`${key}T12:00:00`); d.setDate(d.getDate() + n); return dayKey(d.getTime()); };
/** Jumlah hari dari a sampai b, keduanya ikut */
export const daysIn = (a: string, b: string): number => Math.round((dayStart(b) - dayStart(a)) / DAY) + 1;
export const lastDayOf = (month: string): number => { const [y, m] = month.split('-').map(Number); return new Date(y, m, 0).getDate(); };
export const shiftMonth = (month: string, n: number): string => { const [y, m] = month.split('-').map(Number); const d = new Date(y, m - 1 + n, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };

export const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
export const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
export const monthName = (month: string): string => { const [y, m] = month.split('-').map(Number); return `${MONTHS[m - 1]} ${y}`; };
export const monthShort = (month: string): string => { const [y, m] = month.split('-').map(Number); return `${MON[m - 1]} ${y}`; };
/** 3 Des 2026 */
export const dayText = (key: string, withYear = true): string => {
  const [y, m, d] = key.split('-').map(Number);
  return `${d} ${MON[m - 1]}${withYear ? ` ${y}` : ''}`;
};
/** 1–21 Des 2026, 28 Nov – 3 Des 2026, 30 Des 2025 – 2 Jan 2026 */
export const spanText = (s: Span): string => {
  if (s.from === s.to) return dayText(s.from);
  const [y1, m1, d1] = s.from.split('-').map(Number), [y2, m2] = s.to.split('-').map(Number);
  if (y1 !== y2) return `${dayText(s.from)} – ${dayText(s.to)}`;
  if (m1 !== m2) return `${dayText(s.from, false)} – ${dayText(s.to)}`;
  return `${d1}–${dayText(s.to)}`;
};

export interface Span { from: string; to: string }
export type Mode = 'hari' | 'bulan' | 'rentang' | 'tahun';
export interface PeriodPick { mode: Mode; month: string; from: string; to: string; year: number }
export interface Period {
  cur: Span;
  prev: Span;
  /** Rentang grafik; sama dengan cur, kecuali "Hari ini" yang menampilkan 7 hari terakhir */
  chart: Span;
  /** Judul periode, mis. "Desember 2026" */
  title: string;
  /** Mis. "dibanding 1–21 Nov 2026" */
  prevText: string;
  /** Lebih dari 62 hari: grafik dan tabel per bulan */
  byMonth: boolean;
  days: number;
  /** Bulan berjalan yang belum habis (untuk proyeksi) */
  running: boolean;
}

export const inSpan = (ms: number, s: Span): boolean => ms >= dayStart(s.from) && ms <= dayEnd(s.to);

/**
 * Periode dan pembandingnya.
 * Hari ini: dibanding kemarin (sehari penuh). Per bulan: bulan berjalan dibanding tanggal yang sama bulan lalu (1–21 Des vs 1–21 Nov); bulan yang sudah lewat dibanding bulan lalu penuh.
 * Rentang: dibanding jumlah hari yang sama tepat sebelumnya. 12 bulan: dibanding rentang yang sama tahun lalu.
 */
export const periodOf = (p: PeriodPick, today: string): Period => {
  if (p.mode === 'hari') {
    const cur = { from: today, to: today }, y = addDays(today, -1);
    return { cur, prev: { from: y, to: y }, chart: { from: addDays(today, -6), to: today }, title: `Hari ini, ${dayText(today)}`, running: false, byMonth: false, days: 1, prevText: `dibanding kemarin sehari penuh (${dayText(y)})` };
  }
  if (p.mode === 'bulan') {
    const month = p.month, first = `${month}-01`, last = `${month}-${pad(lastDayOf(month))}`;
    const running = today.slice(0, 7) === month;
    const to = running ? today : last;
    const pm = shiftMonth(month, -1), upTo = Number(to.slice(8));
    const prevTo = running ? `${pm}-${pad(Math.min(upTo, lastDayOf(pm)))}` : `${pm}-${pad(lastDayOf(pm))}`;
    const prev = { from: `${pm}-01`, to: prevTo };
    return {
      cur: { from: first, to }, prev, chart: { from: first, to }, title: monthName(month), running, byMonth: false, days: daysIn(first, to),
      prevText: running ? `dibanding ${spanText(prev)}` : `dibanding ${monthName(pm)}`,
    };
  }
  if (p.mode === 'tahun') {
    const from = `${p.year}-01-01`, end = `${p.year}-12-31`, to = today < end ? (today < from ? from : today) : end;
    const prev = { from: `${p.year - 1}-01-01`, to: `${p.year - 1}${to.slice(4)}`.replace(/-02-29$/, '-02-28') };
    return {
      cur: { from, to }, prev, chart: { from, to }, title: to === end ? `Januari – Desember ${p.year}` : `1 Jan – ${dayText(to)}`, running: false, byMonth: true, days: daysIn(from, to),
      prevText: `dibanding ${to === end ? `tahun ${p.year - 1}` : spanText(prev)}`,
    };
  }
  let { from, to } = p;
  if (!from) from = to || today;
  if (!to) to = from;
  if (from > to) [from, to] = [to, from];
  const n = daysIn(from, to), prev = { from: addDays(from, -n), to: addDays(from, -1) };
  return { cur: { from, to }, prev, chart: { from, to }, title: spanText({ from, to }), running: false, byMonth: n > 62, days: n, prevText: `dibanding ${n} hari sebelumnya (${spanText(prev)})` };
};

/** Kotak grafik: per hari, atau per bulan kalau periodenya panjang */
export interface Bucket { key: string; label: string; from: string; to: string }
export const bucketsOf = (s: Span, byMonth: boolean): Bucket[] => {
  const out: Bucket[] = [];
  if (byMonth) {
    for (let m = s.from.slice(0, 7); m <= s.to.slice(0, 7); m = shiftMonth(m, 1)) {
      const from = m === s.from.slice(0, 7) ? s.from : `${m}-01`, last = `${m}-${pad(lastDayOf(m))}`;
      out.push({ key: m, label: MON[Number(m.slice(5)) - 1], from, to: last < s.to ? last : s.to });
    }
    return out;
  }
  for (let d = s.from; d <= s.to; d = addDays(d, 1)) out.push({ key: d, label: String(Number(d.slice(8))), from: d, to: d });
  return out;
};
const bucketKey = (ms: number, byMonth: boolean): string => (byMonth ? dayKey(ms).slice(0, 7) : dayKey(ms));

// ===================================================================== Sales order
export type Basis = 'order' | 'selesai';
/** Yang dihitung dengan dasar tanggal order: hanya yang selesai, atau selesai + masih berjalan */
export type Scope = 'selesai' | 'semua';

export const isBatal = (o: SalesOrder): boolean => o.status === 'cancelled' || o.status === 'returned';
export const isDone = (o: SalesOrder): boolean => o.status === 'completed';
export const isRunning = (o: SalesOrder): boolean => !o.isDraft && !isDone(o) && !isBatal(o);
const doneMs = (o: SalesOrder): number => getTimestampMs(o.completedAt) || 0;
/** Tanggal yang dipakai: tanggal order, atau tanggal selesai (sama dengan pendapatan di Laba Rugi) */
export const soMs = (o: SalesOrder, basis: Basis): number => (basis === 'order' ? getOrderDateMs(o) : isDone(o) ? doneMs(o) || getOrderDateMs(o) : 0);
export const counts = (o: SalesOrder, basis: Basis, scope: Scope): boolean =>
  !o.isDraft && !isSk(o) && (basis === 'selesai' || scope === 'selesai' ? isDone(o) : !isBatal(o));
export const ordersIn = (orders: SalesOrder[], s: Span, basis: Basis, scope: Scope): SalesOrder[] =>
  orders.filter((o) => counts(o, basis, scope) && inSpan(soMs(o, basis), s));

/** Buku yang benar-benar keluar dari order ini (tanpa yang tertinggal dan refund) */
export const sentItems = (o: SalesOrder) => (Array.isArray(o.items) ? o.items : []).filter((it) => !it.markedTertinggal && !it.markedRefund);
/** Total SO, ditambah tambahan bayar yang sudah diterima dan dikurangi kelebihan yang sudah dikembalikan (salah kirim) */
export const nominalOf = (o: SalesOrder): number => (o.totalPrice || 0) + extraNet(o);
/** Kirim ulang dan buku yang harus kembali bukan order baru: modalnya dihitung, jumlah ordernya tidak */
const orderCount = (o: SalesOrder): number => (isUnbilled(o) ? 0 : 1);
export const booksOf = (o: SalesOrder): number => sentItems(o).reduce((n, it) => n + (it.isFree ? 0 : it.qty || 0), 0);
/** Modal buku yang keluar, termasuk hadiah */
export const hppOf = (o: SalesOrder): number => sentItems(o).reduce((n, it) => n + (it.cogsSnapshot || 0) * (it.qty || 0), 0);
/** Komisi partner yang sudah dibayar; order lama tipe Business Partner memakai bagian yang tersimpan di ordernya */
export const komisiOf = (o: SalesOrder): number => o.paidKomisi || (o.orderType === 'Business Partner' ? o.partnerProfitShare || 0 : 0);

export interface Totals { so: number; books: number; nominal: number; hpp: number; laba: number; avg: number; margin: number }
export const totalsOf = (list: SalesOrder[]): Totals => {
  let so = 0, books = 0, nominal = 0, hpp = 0;
  for (const o of list) { so += orderCount(o); books += booksOf(o); nominal += nominalOf(o); hpp += hppOf(o); }
  const laba = nominal - hpp;
  return { so, books, nominal, hpp, laba, avg: so ? Math.round(nominal / so) : 0, margin: nominal ? laba / nominal : 0 };
};

/** Perubahan dibanding sebelumnya: null kalau sebelumnya 0 */
export const change = (now: number, before: number): number | null => (before ? (now - before) / Math.abs(before) : null);

/** Status order yang dipesan di periode ini (menurut tanggal order) */
export interface StatusCount { dipesan: number; selesai: number; berjalan: number; batal: number }
export const statusOf = (orders: SalesOrder[], s: Span): StatusCount => {
  const out = { dipesan: 0, selesai: 0, berjalan: 0, batal: 0 };
  for (const o of orders) {
    if (o.isDraft || isUnbilled(o) || !inSpan(getOrderDateMs(o), s)) continue;
    out.dipesan++;
    if (isDone(o)) out.selesai++; else if (isBatal(o)) out.batal++; else out.berjalan++;
  }
  return out;
};

export interface Point { key: string; label: string; nominal: number; so: number }
export const seriesOf = (list: SalesOrder[], s: Span, byMonth: boolean, basis: Basis): Point[] => {
  const pts = bucketsOf(s, byMonth).map((b) => ({ key: b.key, label: b.label, nominal: 0, so: 0 }));
  const at = new Map(pts.map((p) => [p.key, p]));
  for (const o of list) { const p = at.get(bucketKey(soMs(o, basis), byMonth)); if (p) { p.nominal += nominalOf(o); p.so += orderCount(o); } }
  return pts;
};

// ===================================================================== Channel dan sumber order
export const NO_CHANNEL = 'Tidak diisi';
export const NO_SOURCE = 'Tanpa sumber';
/** Sama dengan Laporan Harian lama: order marketplace tanpa channel dianggap dari platformnya */
export const channelOf = (o: SalesOrder): string =>
  (o.platformChannel || '').trim() || (o.buyerType === 'marketplace' ? (o.platformOrder || '').trim() || 'Shopee' : '') || NO_CHANNEL;
export const sourceOf = (o: SalesOrder): string => (o.orderType || '').trim() || NO_SOURCE;
/** Ejaan nama mengikuti Pengaturan (huruf besar-kecil bisa beda di data lama) */
export const canonical = (names: string[]) => {
  const map = new Map(names.map((n) => [n.trim().toLowerCase(), n.trim()]));
  return (name: string) => map.get(name.trim().toLowerCase()) || name.trim();
};

export interface GroupRow {
  name: string;
  so: number; nominal: number; prevSo: number; prevNominal: number;
  /** Untuk laba per channel */
  gross: number; discount: number; fee: number; hpp: number; komisi: number; ongkir: number; laba: number;
}
const emptyRow = (name: string): GroupRow => ({ name, so: 0, nominal: 0, prevSo: 0, prevNominal: 0, gross: 0, discount: 0, fee: 0, hpp: 0, komisi: 0, ongkir: 0, laba: 0 });

/**
 * Per channel atau sumber. `ongkir` = ongkos kirim yang tercatat untuk SO itu (Ongkos Kirim dengan soId).
 * Laba = nominal - modal buku - komisi partner - ongkir. Nominal sudah dipotong diskon dan biaya admin platform.
 */
export const groupOf = (list: SalesOrder[], prevList: SalesOrder[], keyOf: (o: SalesOrder) => string, known: string[], ongkir: Map<string, number> = new Map()): GroupRow[] => {
  const name = canonical(known), rows = new Map<string, GroupRow>();
  const row = (k: string) => { let r = rows.get(k); if (!r) rows.set(k, (r = emptyRow(k))); return r; };
  for (const k of known) row(name(k));
  for (const o of list) {
    const r = row(name(keyOf(o))), nominal = nominalOf(o), hpp = hppOf(o), kom = komisiOf(o), ship = ongkir.get(o.id) || 0;
    r.so += orderCount(o); r.nominal += nominal; r.discount += o.discount || 0; r.fee += o.platformFee || 0;
    r.gross += nominal + (o.discount || 0) + (o.platformFee || 0); r.hpp += hpp; r.komisi += kom; r.ongkir += ship; r.laba += nominal - hpp - kom - ship;
  }
  for (const o of prevList) { const r = row(name(keyOf(o))); r.prevSo += orderCount(o); r.prevNominal += nominalOf(o); }
  return [...rows.values()].sort((a, b) => b.nominal - a.nominal || b.prevNominal - a.prevNominal || a.name.localeCompare(b.name));
};
/** Baris yang kosong di kedua periode cukup disebut namanya */
export const splitEmpty = (rows: GroupRow[]) => ({ shown: rows.filter((r) => r.so || r.prevSo), empty: rows.filter((r) => !r.so && !r.prevSo).map((r) => r.name) });

/** Ongkos kirim per SO dari koleksi ongkosKirim. Ongkir return salah kirim dihitung di SO induknya. */
export const ongkirBySo = (entries: { soId?: string; nominalNTDCents?: number }[], orders: SalesOrder[] = []): Map<string, number> => {
  const out = new Map<string, number>(), parent = new Map(orders.filter(isSk).map((o) => [o.id, o.wrongShipOf!.id]));
  for (const e of entries) if (e.soId) { const id = parent.get(e.soId) || e.soId; out.set(id, (out.get(id) || 0) + (e.nominalNTDCents || 0)); }
  return out;
};

// ===================================================================== Buku terlaris
export interface BookRow { id: string; title: string; qty: number; nominal: number; laba: number }
export const topBooks = (list: SalesOrder[], limit = 10): BookRow[] => {
  const map = new Map<string, BookRow>();
  for (const o of list) for (const it of o.items || []) {
    // Buku yang dikirim ulang (-KU): harganya di SO induk, jumlah dan modalnya di SO kirim ulang
    const moved = !!it.sentVia;
    if (it.isFree || !it.qty || ((it.markedTertinggal || it.markedRefund) && !moved)) continue;
    const id = it.bookId || it.bookName;
    let r = map.get(id);
    if (!r) map.set(id, (r = { id, title: it.bookName || 'Tanpa judul', qty: 0, nominal: 0, laba: 0 }));
    const value = it.lineTotal ?? (it.unitPrice || 0) * it.qty;
    r.nominal += value; r.laba += value;
    if (!moved) { r.qty += it.qty; r.laba -= (it.cogsSnapshot || 0) * it.qty; }
  }
  return [...map.values()].sort((a, b) => b.qty - a.qty || b.nominal - a.nominal).slice(0, limit);
};

// ===================================================================== Iklan
export interface AdEntry { date: string; platform: string; amountNTD: number }
export interface AdRow { name: string; spend: number; so: number; nominal: number; laba: number; perSo: number | null; roas: number | null; after: number }
/** Biaya iklan per sumber order dibanding SO dari sumber itu. ROAS = penjualan / biaya iklan. */
export const adsOf = (ads: AdEntry[], list: SalesOrder[], s: Span, known: string[]): { rows: AdRow[]; total: AdRow } => {
  const name = canonical(known), rows = new Map<string, AdRow>();
  const row = (k: string) => { let r = rows.get(k); if (!r) rows.set(k, (r = { name: k, spend: 0, so: 0, nominal: 0, laba: 0, perSo: null, roas: null, after: 0 })); return r; };
  for (const a of ads) if (a.date >= s.from && a.date <= s.to && a.platform) row(name(a.platform)).spend += a.amountNTD || 0;
  for (const o of list) { const src = (o.orderType || '').trim(); if (!src) continue; const r = row(name(src)); r.so += orderCount(o); r.nominal += nominalOf(o); r.laba += nominalOf(o) - hppOf(o); }
  const finish = (r: AdRow): AdRow => ({ ...r, perSo: r.spend && r.so ? Math.round(r.spend / r.so) : null, roas: r.spend ? r.nominal / r.spend : null, after: r.laba - r.spend });
  const list2 = [...rows.values()].filter((r) => r.spend > 0).map(finish).sort((a, b) => b.spend - a.spend);
  const total = finish(list2.reduce((t, r) => ({ ...t, spend: t.spend + r.spend, so: t.so + r.so, nominal: t.nominal + r.nominal, laba: t.laba + r.laba }), { name: 'Total', spend: 0, so: 0, nominal: 0, laba: 0, perSo: null, roas: null, after: 0 }));
  return { rows: list2, total };
};
export const adSpendIn = (ads: AdEntry[], s: Span): number => ads.reduce((n, a) => n + (a.date >= s.from && a.date <= s.to ? a.amountNTD || 0 : 0), 0);

// ===================================================================== Per bulan (12 bulan)
export interface MonthRow extends Totals { month: string; ads: number; afterAds: number; vsPrev: number | null }
export const monthsOf = (orders: SalesOrder[], ads: AdEntry[], s: Span, basis: Basis, scope: Scope): MonthRow[] => {
  const out: MonthRow[] = [];
  let before = totalsOf(ordersIn(orders, { from: `${shiftMonth(s.from.slice(0, 7), -1)}-01`, to: addDays(`${s.from.slice(0, 7)}-01`, -1) }, basis, scope)).nominal;
  for (const b of bucketsOf(s, true)) {
    const span = { from: b.from, to: b.to }, t = totalsOf(ordersIn(orders, span, basis, scope)), spend = adSpendIn(ads, span);
    out.push({ ...t, month: b.key, ads: spend, afterAds: t.laba - spend, vsPrev: change(t.nominal, before) });
    before = t.nominal;
  }
  return out;
};

// ===================================================================== Target bulanan
export interface Target { target: number; sofar: number; proj: number; pct: number; projPct: number; perDay: number; daysLeft: number }
/** Proyeksi akhir bulan = rata-rata per hari sejauh ini x jumlah hari sebulan */
export const targetOf = (target: number, sofar: number, month: string, today: string): Target => {
  const total = lastDayOf(month), running = today.slice(0, 7) === month;
  const passed = running ? Number(today.slice(8)) : today > month ? total : 0;
  const proj = passed ? Math.round((sofar / passed) * total) : 0, daysLeft = total - passed;
  return {
    target, sofar, proj, pct: target ? sofar / target : 0, projPct: target ? proj / target : 0, daysLeft,
    perDay: daysLeft > 0 && target > sofar ? Math.ceil((target - sofar) / daysLeft) : 0,
  };
};

// ===================================================================== Batal, retur, diskon
export interface LossRow { name: string; dipesan: number; batal: number; retur: number; nominal: number }
export interface Loss {
  rows: LossRow[]; dipesan: number; batal: number; retur: number; lost: number;
  discount: number; discountSo: number;
  /** Nominal SO yang diturunkan di Piutang (Ubah nominal) */
  cut: number; cutSo: number;
  tertinggal: number; refund: number; refundValue: number;
}
export const lossOf = (orders: SalesOrder[], list: SalesOrder[], s: Span, known: string[]): Loss => {
  const name = canonical(known), rows = new Map<string, LossRow>();
  const out: Loss = { rows: [], dipesan: 0, batal: 0, retur: 0, lost: 0, discount: 0, discountSo: 0, cut: 0, cutSo: 0, tertinggal: 0, refund: 0, refundValue: 0 };
  for (const o of orders) {
    if (o.isDraft || isUnbilled(o)) continue;
    if (inSpan(getOrderDateMs(o), s)) {
      const k = name(channelOf(o));
      let r = rows.get(k);
      if (!r) rows.set(k, (r = { name: k, dipesan: 0, batal: 0, retur: 0, nominal: 0 }));
      r.dipesan++; out.dipesan++;
      if (o.status === 'cancelled') { r.batal++; out.batal++; }
      if (o.status === 'returned') { r.retur++; out.retur++; }
      if (isBatal(o)) { r.nominal += nominalOf(o); out.lost += nominalOf(o); }
      for (const it of o.items || []) {
        if (it.markedTertinggal && !it.tertinggalCancelled && !it.sentVia && !it.chargeOnly) out.tertinggal += it.qty || 0;
        if (it.markedRefund) { out.refund += it.qty || 0; out.refundValue += it.lineTotal ?? (it.unitPrice || 0) * (it.qty || 0); }
      }
    }
    let cut = 0;
    for (const c of (o as any).nominalChanges || []) if (c.date >= s.from && c.date <= s.to && c.from > c.to) cut += c.from - c.to;
    if (cut) { out.cut += cut; out.cutSo++; }
  }
  for (const o of list) if (o.discount) { out.discount += o.discount; out.discountSo++; }
  out.rows = [...rows.values()].filter((r) => r.batal || r.retur).sort((a, b) => b.batal + b.retur - (a.batal + a.retur) || b.dipesan - a.dipesan);
  return out;
};

// ===================================================================== Kecepatan proses
export const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const days = (a: number, b: number) => (a && b && b >= a ? (b - a) / DAY : null);
const shipMs = (o: SalesOrder): number => getTimestampMs(o.shippedAt) || getTimestampMs(o.shipment?.arrangedAt) || 0;

export interface Speed { n: number; toShip: number | null; toDone: number | null; total: number | null }
/** SO yang selesai di periode ini: berapa hari dari dipesan sampai dikirim, dan dari dikirim sampai selesai (median) */
export const soSpeedOf = (orders: SalesOrder[], s: Span): Speed => {
  const a: number[] = [], b: number[] = [], c: number[] = [];
  let n = 0;
  for (const o of orders) {
    if (o.isDraft || isUnbilled(o) || !isDone(o) || !inSpan(doneMs(o), s)) continue;
    n++;
    const order = getOrderDateMs(o), ship = shipMs(o), done = doneMs(o);
    const x = days(order, ship), y = days(ship, done), z = days(order, done);
    if (x !== null) a.push(x); if (y !== null) b.push(y); if (z !== null) c.push(z);
  }
  return { n, toShip: median(a), toDone: median(b), total: median(c) };
};

export type StuckKind = 'belum' | 'kemas' | 'jalan';
export const STUCK: Record<StuckKind, { label: string; days: number }> = {
  belum: { label: 'Belum dikemas', days: 3 },
  kemas: { label: 'Dikemas, belum dikirim', days: 2 },
  jalan: { label: 'Dikirim, belum selesai', days: 10 },
};
export interface Stuck { id: string; code: string; name: string; kind: StuckKind; days: number }
/** SO yang tertahan lebih lama dari biasanya */
export const stuckOf = (orders: SalesOrder[], now: number): Stuck[] => {
  const out: Stuck[] = [];
  for (const o of orders) {
    if (!isRunning(o) || isSk(o)) continue;
    const kind: StuckKind = o.status === 'shipped' ? 'jalan' : o.status === 'packed' ? 'kemas' : 'belum';
    const since = kind === 'jalan' ? shipMs(o) || getOrderDateMs(o) : kind === 'kemas' ? getTimestampMs(o.packedAt) || getOrderDateMs(o) : getOrderDateMs(o);
    const d = Math.floor((now - since) / DAY);
    if (since && d >= STUCK[kind].days) out.push({ id: o.id, code: displayCode(o), name: displayName(o), kind, days: d });
  }
  return out.sort((a, b) => b.days - a.days);
};

export interface PoSpeedRow { name: string; n: number; toShip: number | null; toWarehouse: number | null; toTaiwan: number | null; total: number | null }
const receiptMs = (r: any): number => (r?.receivedOn ? new Date(`${r.receivedOn}T12:00:00`).getTime() : getTimestampMs(r?.receivedDate) || 0);
const firstReceipt = (po: any): number => {
  const xs = (Array.isArray(po.receipts) ? po.receipts : []).map(receiptMs).filter(Boolean);
  return xs.length ? Math.min(...xs) : 0;
};
export const supplierOf = (po: any): string => (po.supplierName || po.supplierId || '').trim() || 'Tanpa penjual';
/**
 * PO yang pertama kali diterima di Taiwan dalam periode ini, per penjual: hari dari dibeli sampai dikirim penjual,
 * dikirim sampai tiba di gudang forwarder, tiba sampai diterima di Taiwan, dan total (median).
 */
export const poSpeedOf = (pos: any[], s: Span): { rows: PoSpeedRow[]; total: PoSpeedRow } => {
  const groups = new Map<string, number[][]>();
  const all: number[][] = [[], [], [], []];
  for (const po of pos) {
    if (stageOf(po) === 'cancel') continue;
    const got = firstReceipt(po);
    if (!got || !inSpan(got, s)) continue;
    const bought = boughtMs(po), ship = shippedMs(po), wh = arrivedMs(po);
    const vals = [days(bought, ship), days(ship, wh), days(wh, got), days(bought, got)];
    const g = groups.get(supplierOf(po)) || [[], [], [], [], []];
    vals.forEach((v, i) => { if (v !== null) { g[i].push(v); all[i].push(v); } });
    g[4].push(1);
    groups.set(supplierOf(po), g);
  }
  const rows = [...groups.entries()].map(([name, g]) => ({ name, n: g[4].length, toShip: median(g[0]), toWarehouse: median(g[1]), toTaiwan: median(g[2]), total: median(g[3]) }))
    .sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
  return { rows, total: { name: 'Semua', n: rows.reduce((n, r) => n + r.n, 0), toShip: median(all[0]), toWarehouse: median(all[1]), toTaiwan: median(all[2]), total: median(all[3]) } };
};
export const poCodeOf = poCode;

// ===================================================================== Uang masuk
export interface Cash { nominal: number; so: number; masuk: number; piutang: number; piutangSo: number; off: number }
/** SO yang selesai di periode ini (saat pendapatannya diakui): berapa yang sudah jadi uang, berapa masih di Piutang */
export const cashOf = (orders: SalesOrder[], s: Span): Cash => {
  const out: Cash = { nominal: 0, so: 0, masuk: 0, piutang: 0, piutangSo: 0, off: 0 };
  for (const o of orders) {
    if (o.isDraft || !isDone(o) || !inSpan(doneMs(o) || getOrderDateMs(o), s)) continue;
    // Tambahan bayar sudah jadi uang, jadi tidak ikut hitungan piutang
    const total = o.totalPrice || 0, extra = extraNet(o);
    out.nominal += total + extra; out.masuk += extra; out.so += orderCount(o);
    if (!isReceivableOrder(o)) { out.masuk += total; continue; }
    const paid = Math.min(total, (o as any).amountPaid || 0), off = (o as any).writtenOff || 0, left = Math.max(0, total - paid - off);
    out.masuk += paid; out.off += off; out.piutang += left;
    if (left > 5) out.piutangSo++;
  }
  return out;
};

// ===================================================================== Buku tidak laku
export interface SlowRow { id: string; title: string; gudang: number; modal: number; value: number; idle: number; never: boolean }
export interface Slow { b60: { n: number; pcs: number; value: number }; b90: { n: number; pcs: number; value: number }; top: SlowRow[] }
/**
 * Buku di gudang yang tidak laku 60 hari atau lebih. Hari diam dihitung dari penjualan terakhir,
 * atau dari buku pertama kali masuk kalau belum pernah laku (buku baru tidak langsung dianggap tidak laku).
 */
export const slowOf = (rows: { id: string; title: string; gudang: number; modal: number }[], orders: SalesOrder[], ledger: { bookId?: string; timestamp?: any; qtyDelta?: number }[], now: number): Slow => {
  const lastSold = new Map<string, number>(), firstIn = new Map<string, number>();
  for (const o of orders) {
    if (o.isDraft || isBatal(o) || isSk(o)) continue;
    const ms = getOrderDateMs(o);
    for (const it of sentItems(o)) if (it.bookId && ms > (lastSold.get(it.bookId) || 0)) lastSold.set(it.bookId, ms);
  }
  for (const e of ledger) {
    const ms = getTimestampMs(e.timestamp) || 0;
    if ((e.qtyDelta || 0) > 0 && e.bookId && ms && (!firstIn.has(e.bookId) || ms < firstIn.get(e.bookId)!)) firstIn.set(e.bookId, ms);
  }
  const out: Slow = { b60: { n: 0, pcs: 0, value: 0 }, b90: { n: 0, pcs: 0, value: 0 }, top: [] };
  const list: SlowRow[] = [];
  for (const r of rows) {
    if (r.gudang <= 0) continue;
    const since = Math.max(lastSold.get(r.id) || 0, firstIn.get(r.id) || 0);
    const idle = since ? Math.floor((now - since) / DAY) : Infinity;
    if (idle < 60) continue;
    const value = r.gudang * (r.modal || 0), b = idle >= 90 ? out.b90 : out.b60;
    b.n++; b.pcs += r.gudang; b.value += value;
    list.push({ id: r.id, title: r.title, gudang: r.gudang, modal: r.modal, value, idle, never: !lastSold.has(r.id) });
  }
  out.top = list.sort((a, b) => b.value - a.value || b.idle - a.idle).slice(0, 8);
  return out;
};

// ===================================================================== Laba rugi dari jurnal
export interface PlPoint { key: string; label: string; pendapatan: number; lain: number; hpp: number; beban: number; laba: number }
export interface CostRow { code: string; name: string; cents: number }
export interface Pl { points: PlPoint[]; total: PlPoint; costs: CostRow[] }
const journalMs = (j: any): number => (j?.date?.seconds ? j.date.seconds * 1000 : j?.date ? new Date(j.date).getTime() || 0 : 0);
const isOther = (code: string) => code === '4104' || code.startsWith('42');
/**
 * Sama dengan Laba Rugi: 4xxx pendapatan (4104 dan 42xx pendapatan lain), 5100 modal buku terjual, 5xxx/6xxx lain beban.
 * Baris jurnal tanpa kode dicocokkan lewat nama akun di Bagan Akun.
 */
export const plOf = (journals: any[], coa: { code: string; name: string }[], s: Span, byMonth: boolean): Pl => {
  const byName = new Map(coa.map((a) => [String(a.name || '').trim().toLowerCase(), String(a.code || '')]));
  const nameOf = new Map(coa.map((a) => [String(a.code || ''), String(a.name || '')]));
  const points = bucketsOf(s, byMonth).map((b) => ({ key: b.key, label: b.label, pendapatan: 0, lain: 0, hpp: 0, beban: 0, laba: 0 }));
  const at = new Map(points.map((p) => [p.key, p]));
  const costs = new Map<string, CostRow>();
  for (const j of journals) {
    const ms = journalMs(j);
    if (!ms || !inSpan(ms, s)) continue;
    const p = at.get(bucketKey(ms, byMonth));
    if (!p) continue;
    for (const l of j.lines || []) {
      const code = String(l.accountCode || byName.get(String(l.account || '').trim().toLowerCase()) || '').trim();
      if (!code) continue;
      const cr = (l.credit || 0) - (l.debit || 0);
      if (code.startsWith('4')) { if (isOther(code)) p.lain += cr; else p.pendapatan += cr; continue; }
      if (!code.startsWith('5') && !code.startsWith('6')) continue;
      if (code === '5100') p.hpp -= cr; else p.beban -= cr;
      const c = costs.get(code) || { code, name: nameOf.get(code) || String(l.account || code), cents: 0 };
      c.cents -= cr;
      costs.set(code, c);
    }
  }
  for (const p of points) p.laba = p.pendapatan + p.lain - p.hpp - p.beban;
  const total = points.reduce((t, p) => ({ ...t, pendapatan: t.pendapatan + p.pendapatan, lain: t.lain + p.lain, hpp: t.hpp + p.hpp, beban: t.beban + p.beban, laba: t.laba + p.laba }),
    { key: 'total', label: 'Total', pendapatan: 0, lain: 0, hpp: 0, beban: 0, laba: 0 });
  return { points, total, costs: [...costs.values()].filter((c) => c.cents).sort((a, b) => b.cents - a.cents) };
};

// ===================================================================== Kegiatan barang
export interface Goods { poMade: number; poValue: number; soDone: number; received: number }
export const goodsOf = (pos: any[], orders: SalesOrder[], s: Span): Goods => {
  const out = { poMade: 0, poValue: 0, soDone: 0, received: 0 };
  for (const po of pos) {
    if (po.status !== 'cancelled' && inSpan(boughtMs(po), s)) { out.poMade++; out.poValue += po.purchasePriceNTD || 0; }
    for (const r of Array.isArray(po.receipts) ? po.receipts : []) if (inSpan(receiptMs(r), s)) out.received += r.receivedQty || 0;
  }
  for (const o of orders) if (!o.isDraft && isDone(o) && inSpan(doneMs(o), s)) out.soDone++;
  return out;
};
