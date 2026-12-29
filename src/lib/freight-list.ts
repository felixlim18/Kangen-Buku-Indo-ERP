// Aturan daftar Freight In: tahap, PO dan buku yang ikut, biaya per buku, dan pembagian jurnal modal.
// Modul ini murni (tanpa Firebase dan React): scripts/test-freight-list.ts.
import { FALLBACK_NTD_PER_IDR } from './exchangeRateConstants';
import { getTimestampMs, shortDate } from './order-dates';
import { freightBookAllocations, splitFreightAllocations } from './perpetual-inventory';
import { freightCodes, isOpenPo, poCode, poItems, poLeft, receiptMs } from './purchase-list';

export type FreightStage = 'siap' | 'tunggu' | 'done';
export const FREIGHT_STAGES: FreightStage[] = ['siap', 'tunggu', 'done'];
export const FREIGHT_LABEL: Record<FreightStage, string> = { siap: 'Siap dijurnalkan', tunggu: 'Menunggu barang', done: 'Sudah dijurnal' };

export interface Alloc { bookId: string; qty: number; cents: number }
export interface SplitAlloc extends Alloc { onHandQty: number; inventoryCents: number; cogsCents: number }

export const cleanCode = (v: any): string => String(v || '').trim().toUpperCase();
const plural = (n: number, what: string) => `${n} ${what}`;
const sumOf = <T,>(list: T[], pick: (x: T) => number) => list.reduce((n, x) => n + pick(x), 0);

// ===== Uang =====
export const freightIdr = (rec: any): number => Math.round(rec.totalHargaPengiriman || (rec.totalKg || 0) * (rec.ratePerKg || 0));
/** Sen NTD, dengan kurs yang disimpan saat freight dicatat */
export const freightCents = (rec: any): number =>
  Math.round((rec.totalHargaPengirimanNTD || (rec.totalKg || 0) * (rec.ratePerKg || 0) * (rec.exchangeRate || FALLBACK_NTD_PER_IDR)) * 100);
export const rp = (n: number): string => `Rp ${Math.round(n).toLocaleString('en-US')}`;

/** No. Doc freight lama yang belum menyimpannya: dihitung dari tanggal, urut nomor freight. */
export const withDocNo = <T extends Record<string, any>>(list: T[]): (T & { docNo: string })[] => {
  const byAge = list.filter((r) => !r.docNo).sort((a, b) => (getTimestampMs(a.createdAt) || 0) - (getTimestampMs(b.createdAt) || 0) || String(a.freightCode).localeCompare(String(b.freightCode)));
  const seen: Record<string, number> = {}, made = new Map<T, string>();
  for (const rec of byAge) {
    const day = yymmdd(getTimestampMs(rec.createdAt));
    seen[day] = (seen[day] || 0) + 1;
    made.set(rec, `FI${day}${String(seen[day]).padStart(2, '0')}`);
  }
  return list.map((r) => ({ ...r, docNo: r.docNo || made.get(r)! }));
};
export const yymmdd = (ms: number | null): string => {
  if (!ms) return '000000';
  const d = new Date(ms);
  return [d.getFullYear() % 100, d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('');
};
/** Nomor berikutnya di hari itu. Memakai nomor terbesar juga, supaya tidak kembar sesudah ada yang dihapus. */
export const nextDocNo = (list: any[], dateMs: number): string => {
  const day = yymmdd(dateMs);
  const count = list.filter((f) => yymmdd(getTimestampMs(f.createdAt)) === day).length;
  const top = Math.max(0, ...list.map((f) => String(f.docNo || '')).filter((d) => d.startsWith(`FI${day}`)).map((d) => parseInt(d.slice(8), 10) || 0));
  return `FI${day}${String(Math.max(count, top) + 1).padStart(2, '0')}`;
};

// ===== PO yang memakai kode ini =====
export const linkPos = (purchaseOrders: any[]): Map<string, any[]> => {
  const map = new Map<string, any[]>();
  for (const po of purchaseOrders) for (const code of freightCodes(po)) map.set(code, [...(map.get(code) || []), po]);
  return map;
};
const receiptsOf = (po: any, code: string): any[] => (Array.isArray(po.receipts) ? po.receipts : []).filter((r: any) => freightCodes({ receipts: [r] }).includes(code));
/** Buku PO ini yang datang dengan kode ini */
export const receivedQty = (po: any, code: string): number => {
  const mine = receiptsOf(po, code);
  if (!mine.length) return cleanCode(po.kodeEkspedisi) === code ? sumOf(poItems(po), (it) => it.qtyReceived) : 0;
  return sumOf(mine, (r) => (Array.isArray(r.items) ? sumOf(r.items as any[], (it) => it.qtyReceived || 0) : r.receivedQty || 0));
};

export interface FreightPo { id: string; code: string; qty: number; left: number; open: boolean; arrivedMs: number; late: boolean; text: string }
export interface FreightBook { bookId: string; name: string; qty: number; idr: number }
export interface FreightView {
  code: string;
  rec: any;
  stage: FreightStage;
  /** Ada buku yang datang sesudah jurnal modalnya dibuat */
  redo: boolean;
  /** Belum lengkap, tapi sebagian bukunya sudah bisa dibagi biaya */
  early: boolean;
  idr: number;
  cents: number;
  /** Buku yang kebagian biaya: menurut jurnal kalau sudah dijurnal, selain itu menurut penerimaan sekarang */
  qty: number;
  /** Buku yang sudah datang tapi belum kebagian biaya */
  extra: number;
  books: FreightBook[];
  pos: FreightPo[];
  payId: string;
  payDate: string;
  capId: string;
  capDate: string;
  arrived: string;
  info: string;
  sub: string;
  tone?: 'amber';
  line: string;
  warn: string;
  sortMs: number;
}

/** Bagi `total` menurut jumlah buku. Sisa pembulatan masuk ke buku terbanyak supaya jumlahnya persis. */
export const shareByQty = (allocs: { bookId: string; qty: number }[], total: number): Alloc[] => {
  const all = sumOf(allocs, (a) => a.qty);
  const list = allocs.map((a) => ({ bookId: a.bookId, qty: a.qty, cents: all ? Math.round((a.qty / all) * total) : 0 }));
  const top = [...list].sort((a, b) => b.qty - a.qty)[0];
  if (top) top.cents += total - sumOf(list, (a) => a.cents);
  return list;
};

/** Buku yang jumlahnya bertambah sesudah dijurnal. Jurnal lama tanpa rincian per buku tidak bisa dibandingkan. */
export const lateBooks = (current: Alloc[], old: any): { bookId: string; qty: number }[] => {
  if (!Array.isArray(old) || !old.length) return [];
  const had = new Map<string, number>(old.map((a: any) => [a.bookId, a.qty || 0]));
  return current.map((a) => ({ bookId: a.bookId, qty: a.qty - (had.get(a.bookId) || 0) })).filter((a) => a.qty > 0);
};

export const findJournal = (rec: any, journals: any[], what: 'pembayaran' | 'kapitalisasi'): any => {
  const id = what === 'pembayaran' ? rec.journalId : rec.capitalizationJournalId;
  return (id && journals.find((j) => j.id === id)) || journals.find((j) => (j.freightCode === rec.freightCode || j.refId === rec.freightCode) && String(j.description || '').toLowerCase().includes(what));
};

/** `pos` = PO yang memakai kode ini, `journals` = jurnal milik freight ini */
export const freightView = (rec: any, pos: any[], journals: any[], now?: number): FreightView => {
  const code = cleanCode(rec.freightCode || rec.id), idr = freightIdr(rec), day = (ms: number | null) => shortDate(ms, now);
  const current = freightBookAllocations({ freightCode: code }, pos, idr);
  const pay = findJournal(rec, journals, 'pembayaran'), done = !!rec.isCapitalized;
  const cap = done ? findJournal(rec, journals, 'kapitalisasi') : undefined;
  const old = cap?.freightAllocations, extra = done ? sumOf(lateBooks(current, old), (b) => b.qty) : 0, redo = extra > 0;
  const shared = done && Array.isArray(old) && old.length ? shareByQty(old, idr) : current;
  const qty = sumOf(shared, (a) => a.qty), capMs = getTimestampMs(cap?.createdAt) || getTimestampMs(cap?.date) || 0;

  const names = new Map<string, string>();
  for (const po of pos) for (const it of poItems(po)) if (it.bookId) names.set(it.bookId, it.bookName);
  const books = shared.map((a) => ({ bookId: a.bookId, name: names.get(a.bookId) || 'Judul tidak ditemukan', qty: a.qty, idr: a.cents })).sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name));

  const rows = pos.map((po): FreightPo => {
    const mine = receiptsOf(po, code), got = receivedQty(po, code), left = poLeft(po), open = isOpenPo(po);
    const arrivedMs = Math.max(0, ...mine.map(receiptMs));
    const late = redo && mine.some((r) => (getTimestampMs(r.receivedDate) || 0) > capMs);
    const text = !got ? (open ? 'Belum diterima' : 'Tidak ada buku yang diterima')
      : `${plural(got, 'buku')}, diterima${arrivedMs ? ` ${day(arrivedMs)}` : ''}${late ? ', sesudah dijurnal' : ''}${open && left ? `, ${left} buku lagi belum datang` : ''}`;
    return { id: po.id, code: poCode(po), qty: got, left, open, arrivedMs, late, text };
  }).sort((a, b) => a.code.localeCompare(b.code));

  const waiting = rows.filter((p) => p.open), got = rows.filter((p) => p.qty > 0), n = rows.length;
  const stage: FreightStage = done ? 'done' : qty > 0 && !waiting.length ? 'siap' : 'tunggu';
  const lastArrival = Math.max(0, ...rows.map((p) => p.arrivedMs)), capDate = day(getTimestampMs(cap?.date));
  const lateCodes = rows.filter((p) => p.late).map((p) => p.code), v = { info: '', sub: '', line: '', warn: '' };

  if (redo) {
    v.info = lateCodes.length ? `${lateCodes.length} PO datang sesudah dijurnal` : `${extra} buku bertambah sesudah dijurnal`;
    v.sub = `Dijurnal ${capDate}, ${cap.id}`;
    v.line = `Sudah dijurnal ${capDate}, tapi ada buku yang datang sesudahnya.`;
    v.warn = `${extra} buku${lateCodes.length ? ` dari ${lateCodes.join(', ')}` : ''} belum kebagian biaya freight. Jurnal ulang membagi ${rp(idr)} ke ${sumOf(current, (a) => a.qty)} buku.`;
  } else if (done) {
    v.info = n ? `${n} PO${qty ? `, ${qty} buku` : ''}` : 'PO-nya sudah dilepas';
    v.sub = cap ? `Dijurnal ${capDate}, ${cap.id}` : 'Jurnalnya tidak ditemukan';
    v.line = qty ? `Biayanya sudah masuk modal ${qty} buku.` : 'Biayanya sudah dijurnal.';
  } else if (!n) {
    v.info = 'Belum dipakai PO'; v.sub = 'Pilih kode ini saat terima barang'; v.line = 'Belum ada PO yang memakai kode ini.';
  } else if (stage === 'siap') {
    v.info = `${n} PO, ${qty} buku diterima`; v.sub = 'Semua barang sudah datang'; v.line = 'Barang sudah datang semua. Siap dijurnalkan.';
  } else if (!waiting.length) {
    v.info = `${n} PO, bukunya belum tercatat`; v.sub = 'Penerimaannya tidak memakai kode ini'; v.line = 'Penerimaan PO-nya tidak mencatat kode ini, jadi biayanya belum bisa dibagi.';
  } else if (!got.length) {
    v.info = `${n} PO belum datang`; v.sub = 'Belum ada yang diterima'; v.line = 'Barangnya belum ada yang diterima.';
  } else {
    v.info = `${n - waiting.length} dari ${n} PO sudah lengkap`;
    v.sub = waiting.length === 1 ? `${waiting[0].code} kurang ${waiting[0].left} buku` : `${waiting.length} PO masih kurang ${sumOf(waiting, (p) => p.left)} buku`;
    v.line = `${waiting.length} PO belum lengkap. Tunggu dulu kalau sisanya ikut kiriman ini, supaya bukunya kebagian biaya.`;
  }
  return {
    ...v, code, rec, stage, redo, idr, cents: freightCents(rec), qty, extra, books, pos: rows,
    early: stage === 'tunggu' && sumOf(current, (a) => a.qty) > 0,
    payId: pay?.id || '', payDate: day(getTimestampMs(rec.createdAt)), capId: cap?.id || '', capDate,
    arrived: !got.length ? 'Belum' : waiting.length ? `${n - waiting.length} dari ${n} PO lengkap` : day(lastArrival) || 'Sudah',
    tone: redo || (stage === 'tunggu' && got.length > 0) ? 'amber' : undefined,
    sortMs: getTimestampMs(rec.inputAt) || getTimestampMs(rec.createdAt) || 0,
  };
};

/** Input terbaru di atas; di Sudah dijurnal, yang perlu dijurnal ulang didahulukan. */
export const buildFreightViews = (list: any[], purchaseOrders: any[], journals: any[], now?: number): FreightView[] => {
  const links = linkPos(purchaseOrders), byCode = new Map<string, any[]>();
  for (const j of journals) for (const key of new Set([j.freightCode, j.refId])) if (key) byCode.set(key, [...(byCode.get(key) || []), j]);
  const byId = new Map(journals.map((j) => [j.id, j]));
  return withDocNo(list).map((rec) => {
    const own = [...(byCode.get(rec.freightCode) || []), byId.get(rec.journalId), byId.get(rec.capitalizationJournalId)].filter(Boolean);
    return freightView(rec, links.get(cleanCode(rec.freightCode || rec.id)) || [], own, now);
  }).sort((a, b) => Number(b.redo) - Number(a.redo) || b.sortMs - a.sortMs || b.rec.docNo.localeCompare(a.rec.docNo) || b.code.localeCompare(a.code));
};

const squash = (v: any) => String(v || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
/** Cocokkan nomor Freight-In, No. Doc, nomor PO, nomor jurnal, dan judul buku. */
export const matchesFreight = (v: FreightView, text: string): boolean => {
  const q = squash(text);
  if (!q) return !text.trim();
  return [v.code, v.rec.docNo, v.payId, v.capId, ...v.pos.map((p) => p.code), ...v.books.map((b) => b.name)].some((x) => squash(x).includes(q));
};

// ===== Jurnal modal =====
export interface JournalLine { account: string; accountCode: string; debit: number; credit: number }
export interface CapitalPlan { split: SplitAlloc[]; lines: JournalLine[]; qty: number; onHand: number; sold: number }

const toPlan = (split: SplitAlloc[], cents: number): CapitalPlan => {
  const inv = sumOf(split, (a) => a.inventoryCents), cogs = cents - inv, qty = sumOf(split, (a) => a.qty), onHand = sumOf(split, (a) => Math.min(a.qty, a.onHandQty));
  return {
    split, qty, onHand, sold: qty - onHand,
    lines: [
      ...(inv > 0 ? [{ account: 'Inventory On Hand', accountCode: '1201', debit: inv, credit: 0 }] : []),
      ...(cogs ? [{ account: 'Harga Pokok Penjualan', accountCode: '5100', debit: Math.max(0, cogs), credit: Math.max(0, -cogs) }] : []),
      { account: 'Freight-in Dalam Kapitalisasi', accountCode: '1120', debit: 0, credit: cents },
    ],
  };
};

/** Buku yang masih di gudang masuk persediaan, yang sudah terjual langsung HPP. `onHand` = sisa buku dari kiriman ini saja (stockOfFreight). */
export const capitalPlan = (allocs: Alloc[], onHand: Map<string, number>, cents: number): CapitalPlan => toPlan(splitFreightAllocations(allocs, onHand), cents);

/** Nominal berubah: pakai jumlah buku dan stok gudang yang tercatat saat dijurnal. Buku yang datang belakangan menunggu Jurnal ulang. */
export const rescalePlan = (old: any[], cents: number): CapitalPlan => capitalPlan(shareByQty(old, cents), new Map(old.map((a) => [a.bookId, a.onHandQty || 0])), cents);

/**
 * Jurnal ulang karena ada buku yang datang belakangan. Buku yang terjual SESUDAH jurnal lama sudah membawa biaya freight
 * lama ke HPP lewat jurnal kirimnya, jadi bagian itu tetap sebesar jurnal lama. Kalau dihitung lagi dari stok sekarang,
 * bagiannya masuk HPP dua kali dan persediaannya kurang.
 */
export const redoPlan = (allocs: Alloc[], old: any[], onHand: Map<string, number>, cents: number): CapitalPlan => {
  const had = new Map<string, any>(old.map((a) => [a.bookId, a]));
  return toPlan(allocs.map((a) => {
    const o = had.get(a.bookId), now = Math.max(0, onHand.get(a.bookId) || 0);
    if (!o) return splitFreightAllocations([a], onHand)[0];
    const oldQty = Math.min(o.qty, a.qty), fresh = Math.min(a.qty - oldQty, now), each = a.cents / a.qty;
    // Jurnal sebelum 30 Des 2026 mencatat stok semua kiriman di onHandQty, jadi dibatasi jumlah buku kiriman ini
    const wasOnHand = Math.min(o.qty, o.onHandQty || 0), still = wasOnHand > 0 ? Math.min(1, (now - fresh) / wasOnHand) : 0;
    const wasStocked = Math.min(oldQty, wasOnHand);
    const inventoryCents = Math.round(each * (wasStocked * still + fresh) + (o.inventoryCents || 0) * (1 - still));
    return { ...a, onHandQty: Math.min(a.qty, Math.round(wasStocked * still) + fresh), inventoryCents, cogsCents: a.cents - inventoryCents };
  }), cents);
};
