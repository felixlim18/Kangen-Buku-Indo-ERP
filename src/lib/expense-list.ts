// Iklan, Ongkir Transfer, dan Beban Lainnya: hitungan untuk layar. Tidak menyentuh Firestore (pencatatannya di expense-posting.ts).
// Uang dalam sen NT$ kecuali disebut Rupiah.
import type { SalesOrder } from '../types';
import type { FamiPayout } from './auto-ship';
import type { Kas } from './bank-kas';
import { getOrderDateMs, getReturnedDateMs, getShippedDateMs, getTimestampMs } from './order-dates';
import { billedOnParent, isKu, isSk, isUnbilled, isWaitingReturn } from './wrong-ship';
import { dayKey, dayText, hppOf, isBatal, monthName, nominalOf, shiftMonth } from './report';
import { getOrderResi } from './sales-queue';
import { displayCode, displayName } from './sales-row-view';

/** Dari mana uang keluar: salah satu kas, atau kartu kredit (NT$, jadi utang sampai tagihannya dibayar) */
export type PayFrom = Kas | 'card';
export const KAS_TEXT: Record<PayFrom, string> = { ntd: 'Cash NT$', idr: 'Cash Rupiah', card: 'Kartu kredit' };
export const isCard = (d: any): boolean => String(d?.accountCode || d?.dibayarViaCode || '') === '2103' || d?.paidFrom === 'card';
export const MIN = '−';
/** NT$ 1,234 atau −NT$ 1,234 */
export const nt = (cents: number): string => `${Math.round(cents) < 0 && Math.round(cents / 100) !== 0 ? MIN : ''}NT$ ${Math.abs(Math.round(cents / 100)).toLocaleString('en-US')}`;
/** Dengan sen, hanya kalau ada sennya */
export const ntExact = (cents: number): string => {
  const v = Math.round(cents) / 100;
  return `${v < 0 ? MIN : ''}NT$ ${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 })}`;
};
export const rpText = (n: number): string => `Rp ${Math.round(n).toLocaleString('en-US')}`;
export const isDay = (s: any): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
/** "5 Des"; tahunnya ikut kalau bukan tahun ini */
export const shortDay = (day: string, today: string): string => (isDay(day) ? dayText(day, day.slice(0, 4) !== today.slice(0, 4)) : '');
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

// ===================================================================== Iklan
export interface AdBuy {
  id: string; docNo: string; date: string; platform: string; kas: PayFrom;
  /** Dolar NT$ atau Rupiah utuh, sesuai kasnya */
  amount: number;
  cents: number;
  /** Rp per NT$ 1 */
  rate: number;
  note: string;
  journalId: string;
}
export const adBuy = (d: any): AdBuy => ({
  id: d.id, docNo: d.docNo || '', date: String(d.date || '').slice(0, 10), platform: d.platform || '', kas: isCard(d) ? 'card' : d.currency === 'IDR' ? 'idr' : 'ntd',
  amount: Number(d.amount) || 0, cents: Number(d.amountNTD) || 0, rate: d.currency === 'IDR' && d.exchangeRate > 0 ? 1 / d.exchangeRate : 0, note: d.note || '', journalId: d.journalId || '',
});

export interface AdMonth {
  ym: string; title: string;
  spend: number; idr: number; buys: AdBuy[];
  orders: number; omset: number;
  /** Laba kotor order yang sudah dikirim; modal bukunya baru tercatat waktu dikirim */
  laba: number;
  waiting: number;
  sources: { name: string; spend: number; orders: number; omset: number; laba: number }[];
  /** Ada order iklan, belanjanya belum dicatat */
  missing: boolean;
  /** Ditandai memang tidak beriklan bulan ini */
  none: boolean;
}
const SENT = ['confirmed', 'shipped', 'completed'];
/** ROAS: hasil dibagi belanja iklan, "1.65x". Tanpa belanja tidak bisa dihitung. */
export const roasText = (hasil: number, spend: number): string => (spend > 0 ? `${hasil < 0 ? MIN : ''}${Math.abs(hasil / spend).toFixed(2)}x` : '–');

/** Bulan terbaru di atas. Bulan berjalan selalu ada. Peringatan hanya sejak belanja pertama yang pernah dicatat. */
export const adMonths = (ads: any[], orders: SalesOrder[], sources: string[], noAds: string[], today: string): AdMonth[] => {
  const map = new Map<string, AdMonth>();
  const at = (ym: string) => {
    let m = map.get(ym);
    if (!m) map.set(ym, (m = { ym, title: monthName(ym), spend: 0, idr: 0, buys: [], orders: 0, omset: 0, laba: 0, waiting: 0, sources: [], missing: false, none: noAds.includes(ym) }));
    return m;
  };
  at(today.slice(0, 7));
  const buys = ads.map(adBuy).filter((b) => isDay(b.date));
  const names = [...sources];
  for (const b of buys) if (b.platform && !names.some((n) => same(n, b.platform))) names.push(b.platform);
  const nameOf = (raw: string) => names.find((n) => same(n, raw));
  const source = (m: AdMonth, name: string) => {
    let s = m.sources.find((x) => x.name === name);
    if (!s) m.sources.push((s = { name, spend: 0, orders: 0, omset: 0, laba: 0 }));
    return s;
  };
  for (const b of buys) {
    const m = at(b.date.slice(0, 7));
    m.buys.push(b); m.spend += b.cents; if (b.kas === 'idr') m.idr += b.amount;
    source(m, nameOf(b.platform) || 'Tanpa nama').spend += b.cents;
  }
  for (const o of orders) {
    const name = !o.isDraft && !isBatal(o) && o.orderType ? nameOf(o.orderType) : undefined, ms = getOrderDateMs(o);
    if (!name || !ms) continue;
    const m = at(dayKey(ms).slice(0, 7)), s = source(m, name);
    if (isSk(o)) continue;
    if (!isUnbilled(o)) { m.orders++; s.orders++; }
    m.omset += nominalOf(o); s.omset += nominalOf(o);
    if (SENT.includes(o.status)) { const laba = nominalOf(o) - hppOf(o); m.laba += laba; s.laba += laba; } else if (!isUnbilled(o)) m.waiting++;
  }
  const first = buys.reduce((a, b) => (b.date < a ? b.date : a), '9999').slice(0, 7);
  for (const m of map.values()) {
    m.buys.sort((a, b) => b.date.localeCompare(a.date) || b.docNo.localeCompare(a.docNo));
    m.sources.sort((a, b) => b.spend - a.spend || b.orders - a.orders);
    m.missing = !m.spend && m.orders > 0 && m.ym >= first && !m.none;
  }
  return [...map.values()].sort((a, b) => b.ym.localeCompare(a.ym));
};
/** "November dan Desember", "Oktober, November, dan Desember" */
export const joinWords = (list: string[]): string => (list.length < 2 ? list[0] || '' : list.length === 2 ? list.join(' dan ') : `${list.slice(0, -1).join(', ')}, dan ${list[list.length - 1]}`);

// ===================================================================== Ongkir Transfer
export interface OngkirRow {
  /** ID dokumen ongkosKirim yang dipakai saat dibayar */
  id: string;
  /** Dokumennya sudah ada (dicatat manual, atau dibuat sinkron lama) */
  saved: boolean;
  docNo: string;
  soId: string;
  code: string; who: string; kurir: string; resi: string;
  /** Ongkir karena salah kirim atau kirim sebagian */
  tag?: string;
  ms: number;
  /** Nominal yang sudah pernah diisi, sen */
  cents: number;
}
export interface OngkirPayment {
  key: string; date: string; account: string; cents: number;
  entries: any[];
  /** Kode order atau keterangannya */
  names: string[];
}
const clean = (v: any) => String(v || '').replace(/^#+/, '').trim();
const isPaidOngkir = (e: any) => (e.status || (e.journalId ? 'Dibayar' : 'Belum Dibayar')) === 'Dibayar';
const ongkirCents = (e: any) => e.nominalNTDCents || Math.round((e.nominal || 0) * 100);
const DAY = 86_400_000;

/** Ongkir dihitung sejak saklar ongkir pertama kali dinyalakan; tanpa saklar, 30 hari terakhir. */
export const ongkirSince = (config: Record<string, { enabledAt?: string }> | undefined, now: number): number => {
  const all = Object.values(config || {}).map((c) => new Date(c?.enabledAt || '').getTime()).filter((n) => n > 0);
  return all.length ? Math.min(...all) : now - 30 * DAY;
};

/** Ongkir yang ditanggung toko: order Transfer, kirim ulang, sisa kirim sebagian NT$ 0, dan buku salah kirim yang ongkir returnnya dicatat (sesudah resinya diisi) */
const hasOngkir = (o: SalesOrder): boolean => {
  if (isSk(o)) return !!o.returnShipping && !isWaitingReturn(o) && (o.status === 'returned' || (o.status === 'cancelled' && o.precedingStatus === 'returned'));
  return (o.paymentMethod === 'Transfer' || isKu(o) || (billedOnParent(o) && o.needsData !== undefined)) && ['shipped', 'completed', 'returned'].includes(o.status);
};

/** Order Transfer yang sudah dikirim dan ongkirnya belum dibayar, ditambah catatan manual yang belum dibayar. Yang terbaru di atas. */
export const ongkirOpen = (orders: SalesOrder[], entries: any[], since: number): OngkirRow[] => {
  const bySo = new Map<string, any>(), byCode = new Map<string, any>();
  // Catatan yang sudah dibayar menang kalau satu order punya dua catatan
  for (const e of [...entries].sort((a, b) => Number(isPaidOngkir(a)) - Number(isPaidOngkir(b)))) {
    if (e.soId) bySo.set(e.soId, e);
    else if (e.sourceOrderNo) byCode.set(clean(e.sourceOrderNo), e);
  }
  const rows: OngkirRow[] = [], used = new Set<string>();
  for (const o of orders) {
    if (o.isDraft || !hasOngkir(o)) continue;
    const e = bySo.get(o.id) || byCode.get(clean(o.orderCode)), ms = isSk(o) ? getReturnedDateMs(o) : getShippedDateMs(o);
    if (e ? isPaidOngkir(e) : ms < since) continue;
    if (e) used.add(e.id);
    rows.push({
      id: e?.id || `ok_auto_${o.id}`, saved: !!e, docNo: e?.docNo || '', soId: o.id, code: displayCode(o), who: displayName(o),
      kurir: o.pickupLogistics || o.platformOrder || '', resi: getOrderResi(o), ms, cents: e ? ongkirCents(e) : 0,
      ...(isUnbilled(o) ? { tag: isSk(o) ? 'Ongkir return' : 'Kirim ulang' } : billedOnParent(o) ? { tag: 'Sisa kirim' } : {}),
    });
  }
  for (const e of entries) {
    // Catatan otomatis lama untuk order COD atau yang belum dikirim tidak ditampilkan, kecuali nominalnya pernah diisi sendiri
    if (used.has(e.id) || isPaidOngkir(e) || (e.isAuto && !(e.isUserEdited && ongkirCents(e) > 0))) continue;
    rows.push({ id: e.id, saved: true, docNo: e.docNo || '', soId: e.soId || '', code: e.sourceOrderNo ? `#${clean(e.sourceOrderNo)}` : e.ket || e.docNo || 'Catatan manual', who: e.sourceOrderNo ? e.ket || '' : 'Dicatat manual', kurir: e.kurir || '', resi: '', ms: getTimestampMs(isDay(e.tanggal) ? `${e.tanggal}T12:00:00` : e.tanggal) || 0, cents: ongkirCents(e) });
  }
  return rows.sort((a, b) => b.ms - a.ms || b.code.localeCompare(a.code));
};

/** Satu baris per pembayaran. Pembayaran lama (satu jurnal per order) digabung per tanggal dan kas. */
export const ongkirPayments = (entries: any[]): OngkirPayment[] => {
  const map = new Map<string, OngkirPayment>();
  for (const e of entries) {
    if (!isPaidOngkir(e)) continue;
    const date = String(e.tanggalBayar || e.tanggal || '').slice(0, 10), account = isCard(e) ? KAS_TEXT.card : String(e.accountCode || '').startsWith('1102') || /1102|rupiah/i.test(e.akun || '') ? KAS_TEXT.idr : KAS_TEXT.ntd;
    const key = e.payId || `${date}|${account}`;
    let p = map.get(key);
    if (!p) map.set(key, (p = { key, date, account, cents: 0, entries: [], names: [] }));
    p.entries.push(e); p.cents += ongkirCents(e);
    p.names.push(e.sourceOrderNo ? `#${clean(e.sourceOrderNo)}` : e.ket || e.docNo || 'Catatan manual');
  }
  return [...map.values()].sort((a, b) => b.date.localeCompare(a.date) || b.key.localeCompare(a.key));
};

// ===================================================================== Potongan FamiStore (pencatatannya di famistore-payout.ts)
export type OngkirLine = { row: OngkirRow; cents: number };
const cleanResi = (v: any) => String(v || '').replace(/[^0-9A-Za-z]/g, '').toUpperCase();

/** SO dari satu paket FamiStore: resinya sama, atau SO utama dengan nomor order itu */
const orderOf = (p: { orderNo: string; resi: string }, orders: SalesOrder[]): SalesOrder | undefined => {
  const same = orders.filter((o) => !o.isDraft && String(o.orderNumber || '').trim().toUpperCase() === p.orderNo);
  return same.find((o) => p.resi && cleanResi(o.shipment?.shippingNumber) === cleanResi(p.resi)) || same.find((o) => !isUnbilled(o) && !billedOnParent(o)) || same[0];
};

/**
 * Ongkir satu pencairan dibagi ke SO-nya, supaya laba per order ikut benar. Yang SO-nya tidak ketemu jadi satu baris gabungan.
 * SO yang ongkirnya sudah pernah dibayar dilewati (`skipped`), supaya tidak dobel.
 * Biaya platform di SO sudah termasuk potongan ini: mengurangi ongkir SO itu dulu, sisanya mengurangi biaya transfer (`fee`).
 */
export const payoutLines = (p: FamiPayout, orders: SalesOrder[], entries: any[]): { lines: OngkirLine[]; skipped: string[]; fee: number } => {
  const bySo = new Map<string, { o: SalesOrder; cents: number }>();
  let rest = Math.round(p.shipping * 100), spare = 0;
  for (const x of p.orders) {
    const o = orderOf(x, orders), cents = Math.round(x.shipping * 100);
    if (!o || !(cents > 0)) continue;
    bySo.set(o.id, { o, cents: (bySo.get(o.id)?.cents || 0) + cents });
    rest -= cents;
  }
  const lines: OngkirLine[] = [], skipped: string[] = [];
  for (const { o, cents } of bySo.values()) {
    const own = entries.filter((e) => e.soId === o.id || (!e.soId && clean(e.sourceOrderNo) === clean(o.orderCode)));
    const paid = own.some(isPaidOngkir), left = paid ? 0 : Math.max(0, cents - (o.platformFee || 0));
    spare += Math.max(0, (o.platformFee || 0) - (paid ? 0 : cents));
    if (paid) skipped.push(displayCode(o));
    if (!left) continue;
    lines.push({ cents: left, row: { id: own[0]?.id || `ok_auto_${o.id}`, saved: !!own[0], docNo: own[0]?.docNo || '', soId: o.id, code: displayCode(o), who: displayName(o), kurir: 'FamiStore', resi: '', ms: 0, cents: left } });
  }
  if (rest > 0) lines.push({ cents: rest, row: { id: `ok_fs_${p.key}`, saved: false, docNo: '', soId: '', code: 'tanpa SO', who: `Ongkir FamiStore, cair ${dayText(p.date, true)}`, kurir: 'FamiStore', resi: '', ms: 0, cents: rest } });
  return { lines, skipped, fee: Math.max(0, Math.round(p.fee * 100) - spare) };
};
/** "Potongan FamiStore NT$ 45 dicatat: ongkir NT$ 35, biaya transfer NT$ 10" */
export const payoutText = ({ shipping, fee }: { shipping: number; fee: number }): string =>
  shipping + fee ? `Potongan FamiStore ${ntExact(shipping + fee)} dicatat: ${[shipping && `ongkir ${ntExact(shipping)}`, fee && `biaya transfer ${ntExact(fee)}`].filter(Boolean).join(', ')}` : '';

// ===================================================================== Beban Lainnya
/** Kode kategori sama dengan yang ditulis agen LINE (src/server/expenseAgent.ts) */
export const BEBAN_KIND: Record<string, string> = { admin: 'Administrasi', csr: 'Sumbangan dan CSR', piutang: 'Piutang tak tertagih', pajak: 'Pajak', lain: 'Lain-lain' };
export interface Beban {
  id: string; date: string; what: string; kind: string; kas: PayFrom; account: string;
  amount: number; cents: number; rate: number; journalId: string; viaLine: boolean; monthlyId: string;
}
export const beban = (d: any): Beban => {
  const idr = d.currency === 'IDR';
  return {
    id: d.id, date: String(d.tanggal || '').slice(0, 10), what: d.keterangan || '', kind: BEBAN_KIND[d.kategori] ? d.kategori : 'lain', kas: isCard(d) ? 'card' : idr ? 'idr' : 'ntd',
    account: isCard(d) ? KAS_TEXT.card : d.dibayarViaCode === '1101' ? KAS_TEXT.ntd : d.dibayarViaCode === '1102' ? KAS_TEXT.idr : d.dibayarViaName || '', amount: Number(d.amount) || 0, cents: Number(d.amountNTD) || 0,
    rate: idr && d.exchangeRate > 0 ? 1 / d.exchangeRate : 0, journalId: d.journalId || '', viaLine: d.createdVia === 'line_agent', monthlyId: d.monthlyId || '',
  };
};
export interface BebanMonth { ym: string; title: string; closed: boolean; cents: number; rows: Beban[] }
export const bebanMonths = (list: any[], closed: string[], today: string): BebanMonth[] => {
  const map = new Map<string, BebanMonth>();
  const at = (ym: string) => { let m = map.get(ym); if (!m) map.set(ym, (m = { ym, title: monthName(ym), closed: closed.includes(ym), cents: 0, rows: [] })); return m; };
  at(today.slice(0, 7));
  for (const b of list.map(beban)) if (isDay(b.date)) { const m = at(b.date.slice(0, 7)); m.rows.push(b); m.cents += b.cents; }
  for (const m of map.values()) m.rows.sort((a, b) => b.date.localeCompare(a.date) || b.journalId.localeCompare(a.journalId));
  return [...map.values()].sort((a, b) => b.ym.localeCompare(a.ym));
};

/** Beban yang diingatkan tiap bulan, disimpan di settings/expenses.monthly */
export interface Monthly { id: string; what: string; kind: string; kas: PayFrom; amount: number; day: number }
export interface MonthlyRow extends Monthly { done: boolean; late: boolean }
/** Sudah dicatat = ada beban bulan ini dari pengingat itu, atau yang namanya sama. */
export const monthlyRows = (monthly: Monthly[], list: any[], today: string): MonthlyRow[] => {
  const now = list.map(beban).filter((b) => b.date.startsWith(today.slice(0, 7)));
  return [...monthly].sort((a, b) => a.day - b.day).map((m) => {
    const done = now.some((b) => b.monthlyId === m.id || same(b.what, m.what));
    return { ...m, done, late: !done && Number(today.slice(8)) >= m.day };
  });
};
export { shiftMonth };
