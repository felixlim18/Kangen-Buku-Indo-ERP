// Double Entry: saldo tiap akun, isi buku besar, daftar jurnal, jurnal manual, dan tutup periode, dihitung dari jurnal.
// Tidak menyentuh Firestore; layarnya di components/double-entry, simpannya di double-entry-posting.ts. Semua uang dalam sen NT$.
import type { CoaAccount } from '../types';
import { accountName, isCash, monthEnd, sideOf, span, statements, type Books, type Entry, type Go, type Side } from './accounting';
import { isRevaluation, kindOf } from './bank-kas';
import { ntExact, rpText } from './expense-list';
import { calculateFxRevaluations } from './fx-revaluation';
import { dayText, monthName, shiftMonth } from './report';

export type DoubleEntryTab = 'coa' | 'journal' | 'closing';
export const DOUBLE_ENTRY_TABS: DoubleEntryTab[] = ['coa', 'journal', 'closing'];

// ===================================================================== Kelompok dan jenis
export const SIDES: Side[] = ['Assets', 'Liabilities', 'Equity', 'Revenue', 'Expenses'];
export const SIDE_NAME: Record<Side, string> = { Assets: 'Aset', Liabilities: 'Liabilitas', Equity: 'Ekuitas', Revenue: 'Pendapatan', Expenses: 'Beban' };
/** Jenis akun: nilai yang disimpan di COA dan namanya di layar */
export const KINDS: Record<Side, [string, string][]> = {
  Assets: [['Aset Lancar', 'Aset lancar'], ['Aset Persediaan', 'Persediaan'], ['Aset Tidak Lancar', 'Aset tidak lancar']],
  Liabilities: [['Kewajiban Lancar', 'Liabilitas jangka pendek'], ['Kewajiban Jangka Panjang', 'Liabilitas jangka panjang']],
  Equity: [['Ekuitas Pemilik', 'Ekuitas pemilik']],
  Revenue: [['Pendapatan Usaha', 'Pendapatan usaha'], ['Pendapatan Lain-lain', 'Pendapatan lain-lain']],
  Expenses: [['Harga Pokok Penjualan', 'Harga pokok penjualan'], ['Beban Operasional', 'Beban operasional']],
};
/** Angka pertama kode menentukan kelompoknya, sama dengan yang dibaca laporan */
export const DIGITS: Record<Side, string> = { Assets: '1', Liabilities: '2', Equity: '3', Revenue: '4', Expenses: '56' };
/** Jenis baku untuk jenis apa pun yang tersimpan di COA lama */
export const kindFor = (side: Side, subType: string, code = ''): string => {
  const s = subType.toLowerCase();
  if (side === 'Assets') return s.includes('persediaan') || code.startsWith('120') ? 'Aset Persediaan' : s.includes('tidak lancar') || s.includes('tetap') || code.startsWith('13') ? 'Aset Tidak Lancar' : 'Aset Lancar';
  if (side === 'Liabilities') return s.includes('panjang') ? 'Kewajiban Jangka Panjang' : 'Kewajiban Lancar';
  if (side === 'Equity') return 'Ekuitas Pemilik';
  if (side === 'Revenue') return s.includes('lain') || code === '4104' || code.startsWith('42') ? 'Pendapatan Lain-lain' : 'Pendapatan Usaha';
  return s.includes('pokok penjualan') || code === '5100' ? 'Harga Pokok Penjualan' : 'Beban Operasional';
};
const kindName = (side: Side, value: string) => KINDS[side].find(([v]) => v === value)?.[1] || value;
/** Saldonya bertambah di sisi debit */
export const debitSide = (side: Side): boolean => side === 'Assets' || side === 'Expenses';

/** Akun yang diisi sendiri oleh aplikasi, dan dari menu mana. Kode dan kelompoknya tidak boleh diganti. */
export const FILLED_BY: Record<string, string> = {
  1101: 'Sales Orders, Bank & Kas, dan Expenses', 1102: 'Purchase Orders dan Bank & Kas', 1103: 'Sales Orders', 1110: 'Sales Orders dan Piutang Usaha', 1120: 'Freight In', 1125: 'Sales Orders', 1130: 'Perlengkapan',
  1200: 'Purchase Orders dan Stok & Value', 1201: 'Purchase Orders dan Stok & Value', 1202: 'Sales Orders', 1203: 'Purchase Orders', 1301: 'Aset & Amortisasi', 1311: 'Aset & Amortisasi', 1400: 'Aset & Amortisasi',
  2100: 'Purchase Orders dan Accounting Suite, bagian Utang', 2101: 'Partner', 2102: 'Accounting Suite, bagian Gaji', 2110: 'Sales Orders', 3100: 'Accounting Suite, bagian Modal', 3101: 'Accounting Suite, bagian Modal', 3102: 'Accounting Suite, bagian Modal',
  4100: 'Sales Orders', 4104: 'Bank & Kas dan Stok & Value', 4210: 'Bank & Kas dan Tutup Periode', 4220: 'Aset & Amortisasi', 5100: 'Sales Orders', 5120: 'Accounting Suite, bagian Gaji', 5130: 'Partner', 5140: 'Stok & Value', 5201: 'Aset & Amortisasi',
  5220: 'Perlengkapan', 5230: 'Expenses, bagian Ongkir Transfer', 5240: 'Aset & Amortisasi', 5300: 'Expenses, bagian Iklan', 5310: 'Sales Orders', 5320: 'Partner', 5330: 'Sales Orders', 5500: 'Expenses, bagian Beban Lainnya', 5510: 'Piutang Usaha',
};

// ===================================================================== Bagan akun
export interface Account {
  code: string; name: string; side: Side; kind: string; kindText: string;
  /** Saldo di sisi normalnya: positif = wajar */
  end: number; prev: number;
  /** Debit dikurangi kredit di akhir bulan */
  net: number;
  /** Jumlah jurnal yang memakai akun ini, sepanjang pembukuan */
  uses: number;
  /** Diisi aplikasi sendiri */
  auto: boolean; parent: string; children: string[];
  /** Saldonya di sisi yang tidak mungkin */
  odd: boolean;
  /** Dokumen COA; kosong kalau kodenya hanya ada di jurnal */
  doc?: CoaAccount;
}
export interface Chart { list: Account[]; byCode: Map<string, Account>; to: string; prevTo: string; debit: number; credit: number; first: string }

/** Akun yang wajar bersaldo di sisi lawannya: prive, akumulasi penyusutan, dan selisih yang bisa laba atau rugi */
const twoSided = (b: Books, code: string, name: string): boolean => code === b.prive || code.startsWith('131') || code.startsWith('42') || /akumulasi/i.test(name);
const parentCode = (b: Books, a?: CoaAccount): string => {
  const p = String(a?.parentAccount || '').trim().toLowerCase();
  if (!p) return '';
  for (const [code, x] of b.accounts) if (code !== a!.code && [code, x.id, x.name, `${code} - ${x.name}`].some((k) => String(k || '').trim().toLowerCase() === p)) return code;
  return '';
};
/** Semua akun dengan saldonya di akhir bulan `ym` (bulan berjalan: sampai hari ini), dihitung sejak pembukuan dimulai */
export const chartOf = (b: Books, ym: string, today: string): Chart => {
  const to = span(ym, today).to, prevTo = monthEnd(shiftMonth(ym, -1)), end = new Map<string, number>(), prev = new Map<string, number>(), uses = new Map<string, number>();
  for (const e of b.entries) {
    for (const code of new Set(e.lines.map((l) => l.code))) uses.set(code, (uses.get(code) || 0) + 1);
    if (e.day > to) continue;
    for (const l of e.lines) { end.set(l.code, (end.get(l.code) || 0) + l.net); if (e.day <= prevTo) prev.set(l.code, (prev.get(l.code) || 0) + l.net); }
  }
  const codes = [...new Set([...b.accounts.keys(), ...uses.keys()])].filter(Boolean).sort();
  const list = codes.map((code): Account => {
    const doc = b.accounts.get(code), side = sideOf(b, code), sign = debitSide(side) ? 1 : -1, name = accountName(b, code), net = Math.round(end.get(code) || 0), kind = kindFor(side, doc?.subType || '', code);
    return {
      code, name, side, kind, kindText: kindName(side, kind), net, end: net * sign || 0, prev: Math.round(prev.get(code) || 0) * sign || 0, uses: uses.get(code) || 0,
      auto: !!FILLED_BY[code] || !!doc?.systemKey || !!doc?.accountRole, parent: parentCode(b, doc), children: [], odd: net * sign < 0 && !twoSided(b, code, name), doc,
    };
  });
  const byCode = new Map(list.map((a) => [a.code, a]));
  for (const a of list) if (a.parent) byCode.get(a.parent)?.children.push(a.code);
  return { list, byCode, to, prevTo, debit: list.reduce((n, a) => n + Math.max(0, a.net), 0), credit: list.reduce((n, a) => n + Math.max(0, -a.net), 0), first: b.entries.length ? b.entries[b.entries.length - 1].day : today };
};
export const sumOf = (list: Account[]): number => list.reduce((n, a) => n + a.end, 0);
/** Peringatan paling penting: kas dan aset lain yang minus */
export const oddAssets = (b: Books, c: Chart): { a: Account; cash: boolean }[] =>
  c.list.filter((a) => a.odd && a.side === 'Assets' && a.end <= -100).map((a) => ({ a, cash: isCash(b, a.code) })).sort((x, y) => Number(y.cash) - Number(x.cash) || x.a.end - y.a.end);

export const canDelete = (a: Account): boolean => !a.auto && !a.uses && !a.children.length && !!a.doc;
export interface AccountDraft { name: string; side: Side; code: string; kind: string; parent: string }
/** Kode berikutnya yang masih kosong */
export const nextCode = (c: Chart, side: Side, kind: string): string => {
  const [from, step] = ({ 'Aset Persediaan': [1204, 1], 'Aset Tidak Lancar': [1302, 1], 'Aset Lancar': [1140, 10], 'Kewajiban Lancar': [2120, 10], 'Kewajiban Jangka Panjang': [2200, 10], 'Ekuitas Pemilik': [3103, 1], 'Pendapatan Lain-lain': [4105, 1], 'Pendapatan Usaha': [4110, 10], 'Harga Pokok Penjualan': [5101, 1] } as Record<string, [number, number]>)[kind] || [5350, 10];
  for (let n = from; n < 10000 && DIGITS[side].includes(String(n)[0]); n += step) if (!c.byCode.has(String(n))) return String(n);
  return '';
};
/** Alasan akun belum bisa disimpan; kosong = siap. `old` = akun yang diubah. */
export const accountProblem = (c: Chart, d: AccountDraft, old?: Account): string => {
  const name = d.name.trim(), low = name.toLowerCase(), used = c.byCode.get(d.code), same = c.list.find((a) => a.code !== old?.code && (a.name.toLowerCase() === low || a.doc?.name?.trim().toLowerCase() === low));
  if (!name) return 'Isi nama akunnya dulu.';
  if (!/^\d{4}$/.test(d.code) && d.code !== old?.code) return 'Kode akun harus 4 angka.';
  if (d.code !== old?.code && used) return `Kode ${d.code} sudah dipakai ${used.name}.`;
  if (d.code !== old?.code && !DIGITS[d.side].includes(d.code[0])) return `Kode ${SIDE_NAME[d.side].toLowerCase()} diawali angka ${DIGITS[d.side].split('').join(' atau ')}.`;
  if (same) return `Nama ini sudah dipakai akun ${same.code}.`;
  if (d.parent && (d.parent === d.code || c.byCode.get(d.parent)?.parent)) return 'Pilih akun induk yang lain.';
  return '';
};
export const isLocked = (a: Account): boolean => a.auto || a.uses > 0;

// ===================================================================== Asal jurnal
export type Cat = 'jual' | 'beli' | 'kas' | 'manual';
export const CATS: ['' | Cat, string][] = [['', 'Semua'], ['jual', 'Penjualan'], ['beli', 'Pembelian'], ['kas', 'Kas dan modal'], ['manual', 'Manual']];
export interface Source { cat: Cat; /** Menu yang membuatnya; kosong = tidak diketahui */ from: string; go?: Go & { /** Isian yang dititipkan ke tab tujuan */ hint?: [string, string] } }

/** Jurnal yang ditulis orang, bukan aplikasi. Jurnal otomatis yang dulu pernah diubah di layar lama masih membawa isAuto. */
export const isManual = (e: Pick<Entry, 'refType' | 'journal'>): boolean => ['', 'manual'].includes(e.refType.trim().toLowerCase()) && !e.journal?.isAuto && !e.journal?.isFxRevaluation && !e.journal?.freightCode && !e.journal?.sourceId;
const SALES = 'search_sales_order_filter', PO = 'search_po_filter', FREIGHT = 'search_freight_filter';
export const sourceOf = (e: Entry): Source => {
  if (isManual(e)) return { cat: 'manual', from: '' };
  const t = e.refType.toLowerCase(), j = e.journal || {}, text = `${e.refId} ${e.title}`, has = (code: string) => e.lines.some((l) => l.code === code), go = (cat: Cat, from: string, tab: string, label = `Buka ${from}`, hint?: [string, string]): Source => ({ cat, from, go: { tab, label, ...(hint?.[1] ? { hint } : {}) } });
  if (j.isFxRevaluation === true) return go('kas', 'Tutup Periode', 'closing');
  if (isRevaluation(j) || t.includes('transfer valas') || t.includes('cocokkan')) return go('kas', 'Bank & Kas', 'bank-kas');
  const order = e.so || String(j.orderCode || '').replace(/^#+/, ''), po = text.match(/\bPO\d{6,}\b/)?.[0] || '', freight = String(j.freightCode || '') || text.match(/\bFI\d{6,}\b/)?.[0] || '';
  if (t.startsWith('supplies') || (t === 'expenses' && has('1130'))) return go('kas', 'Perlengkapan', 'perlengkapan');
  if (t.includes('receivable') || t.includes('piutang')) return go('jual', 'Piutang Usaha', 'piutang');
  if (t.startsWith('sales_order')) return go('jual', 'Sales Orders', 'sales', 'Buka order', [SALES, order]);
  if (t.includes('loan') || t.startsWith('card_')) return go('kas', 'Accounting Suite, bagian Utang', 'utang', 'Buka Utang');
  if (freight || t.includes('freight')) return go('beli', 'Freight In', 'freight-in', undefined, [FREIGHT, freight]);
  if (t.startsWith('purchase_order') || po) return go('beli', 'Purchase Orders', 'purchases', 'Buka PO', [PO, po]);
  if (t.includes('prive') || t.includes('modal')) return go('kas', 'Accounting Suite, bagian Modal', 'modal', 'Buka Modal');
  if (t.includes('payroll')) return go('kas', 'Accounting Suite, bagian Gaji', 'gaji', 'Buka Gaji');
  if (/^(asset|amorti|depreci|penyusutan)/.test(t)) return go('kas', 'Aset & Amortisasi', 'fixed-assets');
  if (t.includes('partner')) return go('kas', 'Partner', 'partners');
  if (has('5300')) return go('kas', 'Expenses, bagian Iklan', 'iklan', 'Buka Iklan');
  if (has('5230')) return go('kas', 'Expenses, bagian Ongkir Transfer', 'ongkir', 'Buka Ongkir Transfer');
  if (t === 'beban_lainnya' || t === 'expenses') return go('kas', 'Expenses, bagian Beban Lainnya', 'beban-lainnya', 'Buka Beban Lainnya');
  if (order) return go('jual', 'Sales Orders', 'sales', 'Buka order', [SALES, order]);
  if (t === 'inventory_adjustment' || e.lines.some((l) => l.code.startsWith('120'))) return go('beli', 'Stok & Value', 'inventory');
  const kind = kindOf(j);
  return { cat: kind === 'jual' ? 'jual' : kind === 'beli' || kind === 'ongkir' ? 'beli' : 'kas', from: '' };
};

// ===================================================================== Isi jurnal
export const debitOf = (e: Entry): number => e.lines.reduce((n, l) => n + Math.max(0, l.net), 0);
export const isBalanced = (e: Entry): boolean => Math.round(e.lines.reduce((n, l) => n + l.net, 0)) === 0;
/** Rupiah di balik jurnal ini dan kursnya; null kalau tidak ada Rupiahnya */
export const rupiahOf = (e: Entry): { idr: number; rate: number } | null => {
  const pick = (sign: 1 | -1) => e.lines.reduce((s, l) => (l.idr * sign > 0 ? { idr: s.idr + Math.abs(l.idr), cents: s.cents + Math.abs(l.net) } : s), { idr: 0, cents: 0 });
  const d = pick(1), k = pick(-1), x = d.idr >= k.idr ? d : k;
  return x.idr && x.cents ? { idr: x.idr, rate: (x.idr * 100) / x.cents } : null;
};
/** Rp 646,300 dengan kurs Rp 562 */
export const rupiahText = (e: Entry): string => { const r = rupiahOf(e); return r ? `${rpText(r.idr)}, kurs Rp ${r.rate.toLocaleString('en-US', { maximumFractionDigits: 1 })}` : ''; };
const clean = (s: string) => s.toLowerCase().replace(/[#,]/g, '').trim();
/** Mencocokkan keterangan, nomor jurnal, akun, dan jumlah (dengan atau tanpa koma) */
export const finder = (b: Books, text: string): ((e: Entry) => boolean) => {
  const q = clean(text), amount = /^\d+(\.\d+)?$/.test(q) ? q : '';
  if (!q) return () => true;
  return (e) => clean(`${e.title} ${e.id} ${e.refId}`).includes(q)
    || e.lines.some((l) => l.code === q || clean(accountName(b, l.code)).includes(q))
    || (!!amount && [debitOf(e), ...e.lines.map((l) => Math.abs(l.net))].some((v) => { const s = (v / 100).toFixed(2); return s === amount || s.startsWith(`${amount}.`) || s === `${amount}0`; }));
};
export const inMonth = (b: Books, ym: string): Entry[] => b.entries.filter((e) => e.day.startsWith(ym));
/** Bulan yang bisa dipilih, terbaru dulu. `later` = ikutkan bulan depan kalau sudah ada jurnalnya (pembalik kurs). */
export const monthsOf = (b: Books, today: string, later = false): [string, string][] => {
  const now = today.slice(0, 7), first = b.entries.length ? b.entries[b.entries.length - 1].day.slice(0, 7) : now, last = later && b.entries.length && b.entries[0].day.slice(0, 7) > now ? b.entries[0].day.slice(0, 7) : now, out: [string, string][] = [];
  for (let m = last; m >= first || m === now; m = shiftMonth(m, -1)) out.push([m, monthName(m)]);
  return out;
};

// ===================================================================== Isi buku besar satu akun
export interface LedgerRow { e: Entry; debit: number; credit: number; /** Perubahan di sisi normal akunnya */ move: number; balance: number }
export interface LedgerView { open: number; debit: number; credit: number; end: number; from: string; to: string; rows: LedgerRow[] }
/** Transaksi satu akun dalam satu bulan, terbaru di atas, dengan saldo berjalan */
export const ledgerOf = (b: Books, code: string, ym: string, today: string): LedgerView => {
  const s = span(ym, today), sign = debitSide(sideOf(b, code)) ? 1 : -1, rows: LedgerRow[] = [];
  let open = 0, debit = 0, credit = 0;
  for (const e of b.entries) {
    if (e.day > s.to) continue;
    const lines = e.lines.filter((l) => l.code === code);
    if (!lines.length) continue;
    const net = lines.reduce((n, l) => n + l.net, 0);
    if (e.day < s.from) { open += net * sign; continue; }
    const d = lines.reduce((n, l) => n + Math.max(0, l.net), 0), k = lines.reduce((n, l) => n + Math.max(0, -l.net), 0);
    debit += d; credit += k; rows.push({ e, debit: d, credit: k, move: net * sign, balance: 0 });
  }
  let run = Math.round(open);
  for (let i = rows.length - 1; i >= 0; i--) { run += rows[i].move; rows[i].balance = Math.round(run); }
  return { open: Math.round(open) || 0, debit: Math.round(debit), credit: Math.round(credit), end: Math.round(run) || 0, from: s.from, to: s.to, rows };
};

// ===================================================================== Jurnal manual
export type Cur = 'ntd' | 'idr';
export interface DraftLine { code: string; debit: number; credit: number; /** Baris aslinya di Firestore, waktu mengubah jurnal lama */ keep?: any }
export interface Draft { title: string; day: string; cur: Cur; /** Rp per NT$ 1 */ rate: number; lines: DraftLine[] }
const cents = (n: number) => Math.round(n * 100);
const unit = (cur: Cur, n: number) => (cur === 'idr' ? Math.round(n) : cents(n));
/** Debit dikurangi kredit, dalam sen NT$ atau Rupiah utuh */
export const gapOf = (d: Pick<Draft, 'cur' | 'lines'>): number => d.lines.reduce((n, l) => n + unit(d.cur, l.debit) - unit(d.cur, l.credit), 0);
const amountText = (cur: Cur, n: number) => (cur === 'idr' ? rpText(n) : ntExact(n));

/** Baris jurnal lama ke isian. Jurnal yang semua barisnya Rupiah dibuka dalam Rupiah dengan kursnya sendiri. */
export const draftFrom = (e: Entry): Draft => {
  const raw: any[] = e.journal.lines, idr = raw.length > 0 && raw.every((l) => l.originalCurrency === 'IDR' && (Number(l.originalDebitIDR) || Number(l.originalCreditIDR)));
  const stored = Number(e.journal.fxRateUsed || e.journal.exchangeRate) || 0, own = rupiahOf(e)?.rate || 0;
  return {
    title: e.title, day: e.day, cur: idr ? 'idr' : 'ntd', rate: idr ? (stored ? (stored < 1 ? 1 / stored : stored) : Math.round(own * 100) / 100) : 0,
    lines: raw.map((l, i) => ({ code: e.lines[i].code, debit: idr ? Number(l.originalDebitIDR) || 0 : (Number(l.debit) || 0) / 100, credit: idr ? Number(l.originalCreditIDR) || 0 : (Number(l.credit) || 0) / 100, keep: l })),
  };
};
/** `total` dibagi menurut `parts` tanpa sisa pembulatan */
const split = (parts: number[], total: number): number[] => {
  const all = parts.reduce((n, p) => n + p, 0), out = parts.map((p) => (all ? Math.floor((p / all) * total) : 0));
  let rest = total - out.reduce((n, v) => n + v, 0);
  parts.map((p, i) => [(p / all) * total - out[i], i]).sort((x, y) => y[0] - x[0]).forEach(([, i]) => { if (rest > 0 && parts[i]) { out[i]++; rest--; } });
  return out;
};
/** Isian yang jumlah dan kursnya masih sama dengan jurnal lamanya: nilai NT$-nya dipakai lagi persis */
const untouched = (d: Draft, was?: Draft): boolean => !!was && d.cur === was.cur && d.rate === was.rate && d.lines.length === was.lines.length && d.lines.every((l, i) => l.keep === was.lines[i].keep && l.debit === was.lines[i].debit && l.credit === was.lines[i].credit);
/** Isian ke baris Firestore. Debit dan kredit dijamin sama sampai ke sen. */
export const linesFrom = (d: Draft, name: (code: string) => string, was?: Draft): any[] => {
  const base = (l: DraftLine, debit: number, credit: number) => ({ account: name(l.code), accountCode: l.code, debit, credit });
  if (d.cur === 'idr') {
    const same = untouched(d, was), total = Math.round((d.lines.reduce((n, l) => n + Math.round(l.debit), 0) / d.rate) * 100), D = split(d.lines.map((l) => Math.round(l.debit)), total), K = split(d.lines.map((l) => Math.round(l.credit)), total);
    return d.lines.map((l, i) => ({ ...base(l, same ? Number(l.keep.debit) || 0 : D[i], same ? Number(l.keep.credit) || 0 : K[i]), originalCurrency: 'IDR', originalDebitIDR: Math.round(l.debit), originalCreditIDR: Math.round(l.credit) }));
  }
  return d.lines.map((l) => {
    const debit = cents(l.debit), credit = cents(l.credit), k = l.keep, was0 = k ? (Number(k.debit) || 0) - (Number(k.credit) || 0) : 0, idr = k ? (Number(k.originalDebitIDR) || 0) - (Number(k.originalCreditIDR) || 0) : 0;
    // Baris Rupiah di jurnal campuran tetap membawa Rupiahnya; kalau jumlahnya diganti, kursnya yang dipertahankan
    const now = idr && was0 && String(k.accountCode || l.code) === l.code ? (debit - credit === was0 ? idr : Math.round(((debit - credit) / was0) * idr)) : 0;
    return { ...base(l, debit, credit), ...(now ? { originalCurrency: 'IDR', originalDebitIDR: Math.max(0, now), originalCreditIDR: Math.max(0, -now) } : {}) };
  });
};
/** Alasan jurnal belum bisa disimpan; kosong = siap. */
export const draftProblem = (d: Draft, x: { today: string; closed: string[]; was?: Draft }): { text: string; red: boolean } | null => {
  const soft = (text: string) => ({ text, red: false }), red = (text: string) => ({ text, red: true }), ym = d.day.slice(0, 7), shut = [ym, x.was?.day.slice(0, 7) || ''].find((m) => x.closed.includes(m));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.day)) return soft('Isi tanggalnya dulu.');
  if (shut) return red(`Buku ${monthName(shut)} sudah ditutup. Pilih tanggal di bulan yang belum ditutup.`);
  if (d.day > x.today && d.day !== x.was?.day) return red('Tanggalnya belum lewat. Pilih hari ini atau sebelumnya.');
  if (!d.lines.some((l) => l.debit || l.credit)) return soft('Isi akun dan jumlahnya dulu.');
  if (d.cur === 'idr' && !(d.rate > 0)) return soft('Isi kursnya dulu.');
  if (d.cur === 'idr' && d.lines.some((l) => l.code === '1101' || l.code === '1103')) return red('Kas NT$ tidak bisa dicatat dalam Rupiah. Untuk menukar uang, pakai Bank & Kas.');
  if (d.cur === 'ntd' && d.lines.some((l) => l.code === '1102' && !(l.keep && String(l.keep.accountCode || '1102') === '1102'))) return red('Kas Rupiah dicatat dalam Rupiah. Ganti mata uangnya ke Rupiah.');
  const gap = gapOf(d);
  if (gap) return red(`${gap > 0 ? 'Kredit' : 'Debit'} masih kurang ${amountText(d.cur, Math.abs(gap))}.`);
  if (d.lines.length < 2 || d.lines.some((l) => !l.code || (!l.debit && !l.credit))) return soft('Lengkapi akun dan jumlah di setiap baris.');
  if (!d.title.trim()) return soft('Isi keterangannya dulu.');
  if (d.cur === 'idr' && !(Math.round((d.lines.reduce((n, l) => n + l.debit, 0) / d.rate) * 100) > 0)) return red('Jumlahnya terlalu kecil.');
  return null;
};
export const draftReadyText = (d: Draft): string => {
  const sum = d.lines.reduce((n, l) => n + unit(d.cur, l.debit), 0);
  return `Seimbang, debit dan kredit ${amountText(d.cur, sum)}${d.cur === 'idr' ? `, dicatat ${ntExact(Math.round((sum / d.rate) * 100))}` : ''}.`;
};

// ===================================================================== Tutup periode
export type MonthState = 'tutup' | 'buka' | 'jalan';
export const STATE_TEXT: Record<MonthState, string> = { tutup: 'Ditutup', buka: 'Belum ditutup', jalan: 'Bulan berjalan' };
export interface CloseMonth {
  ym: string; state: MonthState; count: number;
  /** Laba (rugi) dari jurnal penyesuaian kurs penutupan; null = tidak ada jurnalnya */
  fx: number | null; closing?: any;
}
const KURS = '4210';
/** Semua bulan sejak jurnal pertama sampai bulan berjalan, terbaru dulu */
export const closeMonths = (b: Books, closings: any[], today: string): CloseMonth[] => {
  const docs = new Map(closings.map((c) => [String(c.docId || c.id), c])), count = new Map<string, number>(), fx = new Map<string, number>(), now = today.slice(0, 7);
  for (const e of b.entries) {
    const ym = e.day.slice(0, 7);
    count.set(ym, (count.get(ym) || 0) + 1);
    if (e.journal.isFxRevaluation === true) fx.set(ym, (fx.get(ym) || 0) - e.lines.reduce((n, l) => n + (l.code === KURS ? l.net : 0), 0));
  }
  return monthsOf(b, today).map(([ym]) => { const c = docs.get(ym); return { ym, state: c?.status === 'Ditutup' ? 'tutup' : ym === now ? 'jalan' : 'buka', count: count.get(ym) || 0, fx: fx.has(ym) ? Math.round(fx.get(ym)!) : null, closing: c }; });
};
/** Bulan berikutnya yang harus ditutup: yang paling lama dan belum ditutup. Kosong = semuanya sudah. */
export const nextToClose = (list: CloseMonth[]): string => [...list].reverse().find((m) => m.state === 'buka')?.ym || '';
/** Hanya bulan tertutup yang paling baru yang bisa dibuka lagi */
export const lastClosed = (list: CloseMonth[]): string => list.find((m) => m.state === 'tutup')?.ym || '';

export interface Check { ok: boolean; title: string; sub?: string; go?: { label: string; tab: string; code?: string; q?: string } }
export const checksOf = (b: Books, ym: string, today: string, noAds: string[] = []): { list: Check[]; broken: string[]; warn: string } => {
  const month = inMonth(b, ym), bad = month.filter((e) => !isBalanced(e)), chart = chartOf(b, ym, today), minus = oddAssets(b, chart).filter((x) => x.cash), missing = statements({ b, ym, today, loanWho: () => undefined, noAds }).lr.sections.flatMap((s) => s.rows).filter((r) => r.missA);
  const list: Check[] = [
    { ok: !bad.length, title: bad.length ? `${bad.length} jurnal tidak seimbang` : 'Semua jurnal seimbang', sub: bad.length ? bad.slice(0, 3).map((e) => e.id).join(', ') : `${month.length} jurnal diperiksa`, ...(bad.length ? { go: { label: 'Lihat', tab: 'journal', q: bad[0].id } } : {}) },
    ...(minus.length ? minus.map(({ a }): Check => ({ ok: false, title: `${a.name} minus`, sub: `${ntExact(-a.end)} di akhir bulan`, go: { label: 'Lihat', tab: 'coa', code: a.code } })) : [{ ok: true, title: 'Saldo kas tidak minus' }]),
    ...(missing.length ? missing.map((r): Check => ({ ok: false, title: `${r.t} belum dicatat`, ...(r.go ? { go: { label: 'Catat', tab: r.go.tab } } : {}) })) : [{ ok: true, title: 'Beban rutin sudah dicatat' }]),
  ];
  const parts = [minus.length ? `${minus.map((x) => x.a.name).join(' dan ')} masih minus` : '', missing.length ? `${missing.map((r, i) => (i ? r.t.toLowerCase() : r.t)).join(' dan ')} belum dicatat` : ''].filter(Boolean).map((t, i) => (i ? t[0].toLowerCase() + t.slice(1) : t));
  return { list, broken: bad.map((e) => e.id), warn: parts.length ? `${parts.join(', dan ')}. Bulan ini tetap bisa ditutup${missing.length ? ', tapi labanya terlalu besar' : ''}.` : '' };
};

export interface FxLine { code: string; name: string; debit: number; credit: number }
/** Jurnal penyesuaian kurs di akhir bulan `ym`: nilai NT$ kas dan utang Rupiah disamakan dengan kurs `rate` */
export const fxLines = (journals: any[], ym: string, rate: number, name: (code: string) => string): { lines: FxLine[]; gain: number } => {
  if (!(rate > 0)) return { lines: [], gain: 0 };
  const side = (code: string, v: number): FxLine => ({ code, name: name(code), debit: Math.max(0, v), credit: Math.max(0, -v) });
  const lines = calculateFxRevaluations(journals, rate, ym).map((a) => side(String(a.accountCode), Math.round(a.adjustmentCents))).filter((l) => l.debit || l.credit).sort((x, y) => x.code.localeCompare(y.code)), gain = lines.reduce((n, l) => n + l.debit - l.credit, 0);
  return { lines: gain ? [...lines, side(KURS, -gain)] : lines, gain };
};

/** Akhir November atau 23 Des, untuk keterangan saldo */
export const asOf = (day: string): string => `${Number(day.slice(8))} ${monthName(day.slice(0, 7))}`;
export const shortDay = (day: string): string => dayText(day, false);
