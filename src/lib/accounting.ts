// Accounting Suite: Laba Rugi, Neraca, Arus Kas, dan modal per bulan, dihitung dari jurnal.
// Tidak menyentuh Firestore; layarnya di components/accounting. Semua uang dalam sen NT$.
import type { CoaAccount } from '../types';
import { dateOf, isRevaluation, kindOf } from './bank-kas';
import { findAccountByRole } from './decimal-utils';
import { dayText, monthName, shiftMonth } from './report';

export type AccountingTab = 'laporan' | 'modal' | 'utang' | 'gaji';
/** Pemilik usaha: pinjaman atas nama ini dihitung sebagai pinjaman pemilik */
export const PEMILIK = 'Felix';
export const isPemilik = (name: string): boolean => name.trim().toLowerCase().split(/\s+/)[0] === PEMILIK.toLowerCase();

// ===================================================================== Jurnal
export interface Line { code: string; /** debit dikurangi kredit */ net: number; idr: number }
export interface Entry { id: string; day: string; refType: string; refId: string; title: string; /** Kode order kalau ada */ so: string; lines: Line[]; journal: any }
export interface Books { entries: Entry[]; accounts: Map<string, CoaAccount>; prive: string; setoran: string }

export const books = (journals: any[], coa: CoaAccount[]): Books => {
  const accounts = new Map(coa.map((a) => [String(a.code).trim(), a])), byName = new Map(coa.map((a) => [a.name?.trim().toLowerCase(), String(a.code).trim()]));
  const entries = journals.filter((j) => Array.isArray(j?.lines)).map((j): Entry => {
    const title = String(j.description || 'Jurnal').trim();
    return {
      id: String(j.id || ''), day: dateOf(j.date), refType: String(j.refType || ''), refId: String(j.refId || ''), title, so: title.match(/\bS\d{9}\b/)?.[0] || '', journal: j,
      lines: j.lines.map((l: any) => ({
        code: String(l.accountCode || '').trim() || byName.get(String(l.account || '').trim().toLowerCase()) || String(l.account || '?'),
        net: (Number(l.debit) || 0) - (Number(l.credit) || 0), idr: (Number(l.originalDebitIDR) || 0) - (Number(l.originalCreditIDR) || 0),
      })),
    };
  }).filter((e) => e.day).sort((a, b) => b.day.localeCompare(a.day) || b.id.localeCompare(a.id));
  return { entries, accounts, prive: String(findAccountByRole(coa, 'prive')?.code || '3102'), setoran: String(findAccountByRole(coa, 'setoran_modal')?.code || '3101') };
};

export type Side = 'Assets' | 'Liabilities' | 'Equity' | 'Revenue' | 'Expenses';
export const sideOf = (b: Books, code: string): Side => {
  if (code.startsWith('4')) return 'Revenue';
  if (code.startsWith('5')) return 'Expenses';
  return (b.accounts.get(code)?.type as Side) || (({ 1: 'Assets', 2: 'Liabilities', 3: 'Equity', 6: 'Expenses' } as Record<string, Side>)[code[0]] ?? 'Assets');
};
const sub = (b: Books, code: string) => (b.accounts.get(code)?.subType || '').toLowerCase();
const isOther = (b: Books, code: string) => sideOf(b, code) === 'Revenue' && (code === '4104' || code.startsWith('42') || sub(b, code) === 'pendapatan lain-lain');
const isHpp = (b: Books, code: string) => code === '5100' || (sideOf(b, code) === 'Expenses' && sub(b, code).includes('pokok penjualan'));
export const isCash = (b: Books, code: string): boolean => {
  const a = b.accounts.get(code);
  return code === '1101' || code === '1102' || (sideOf(b, code) === 'Assets' && (!!a?.systemKey?.startsWith('cash') || !!a?.name?.toLowerCase().includes('cash')));
};
const isPL = (b: Books, code: string) => { const s = sideOf(b, code); return s === 'Revenue' || s === 'Expenses'; };

const sums = (b: Books, from: string, to: string): Map<string, number> => {
  const out = new Map<string, number>();
  for (const e of b.entries) if (e.day >= from && e.day <= to) for (const l of e.lines) out.set(l.code, (out.get(l.code) || 0) + l.net);
  return out;
};
const total = (m: Map<string, number>, pick: (code: string) => boolean): number => { let n = 0; m.forEach((v, code) => { if (pick(code)) n += v; }); return n; };
export const cashAt = (b: Books, to: string): number => total(sums(b, '', to), (c) => isCash(b, c));

// ===================================================================== Periode
export interface Span { ym: string; from: string; to: string; name: string; /** Bulan berjalan */ running: boolean }
const lastDay = (ym: string) => { const [y, m] = ym.split('-').map(Number); return `${ym}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`; };
export const monthEnd = lastDay;
export const span = (ym: string, today: string): Span => {
  const end = lastDay(ym), running = ym === today.slice(0, 7);
  return { ym, from: `${ym}-01`, to: running && today < end ? today : end, name: monthName(ym).split(' ')[0], running };
};
export const firstMonth = (b: Books, today: string): string => b.entries.length ? b.entries[b.entries.length - 1].day.slice(0, 7) : today.slice(0, 7);

// ===================================================================== Susunan laporan
export interface Item { t: string; s: string; cents: number }
export interface Go { tab: string; label: string }
export interface Row {
  id: string; t: string; a: number; b: number;
  /** Beban rutin yang bulan ini / bulan pembandingnya belum dicatat */
  missA?: boolean; missB?: boolean;
  line?: string; go?: Go;
  /** Judul dan isi daftar di kartu rincian */
  lt?: string; items?: () => Item[];
}
export interface Sum { t: string; a: number; b: number; sub?: string }
export interface Section { id: string; title: string; rows: Row[]; sums: Sum[] }
export interface Report { sections: Section[]; note: string; go?: Go; total: { a: number; b: number } }
export interface Statements {
  cur: Span; prev: Span; lr: Report; nr: Report; ks: Report;
  /** Nomor jurnal yang debit dan kreditnya tidak sama */
  broken: string[];
}
/** Pemilik sebuah pinjaman menurut id dokumennya; undefined = bukan pinjaman yang dikenal */
export type LoanWho = (loanId: string) => string | undefined;

const LABEL: Record<string, string> = {
  1101: 'Kas NT$', 1102: 'Kas Rupiah', 1103: 'Kas COD', 1110: 'Piutang usaha', 1120: 'Ongkos angkut belum dialokasikan', 1125: 'Piutang platform', 1130: 'Perlengkapan', 1200: 'Persediaan buku', 1201: 'Persediaan di rak', 1202: 'Persediaan dikirim ke pelanggan', 1203: 'Persediaan dalam perjalanan', 1301: 'Peralatan', 1311: 'Akumulasi penyusutan', 1400: 'Biaya dibayar di muka',
  2100: 'Utang usaha', 3100: 'Modal awal', 3101: 'Setoran modal', 3102: 'Prive', 2101: 'Utang komisi partner', 2102: 'Utang gaji', 2103: 'Utang kartu kredit', 2110: 'Pendapatan diterima di muka', 4100: 'Pendapatan penjualan', 4104: 'Pendapatan lain-lain', 4210: 'Laba (rugi) selisih kurs', 4220: 'Laba (rugi) pelepasan aset tetap', 5100: 'Harga pokok penjualan (HPP)',
  5120: 'Beban gaji', 5201: 'Beban penyusutan', 5220: 'Beban perlengkapan', 5230: 'Beban ongkos kirim', 5240: 'Beban amortisasi', 5130: 'Beban komisi partner', 5140: 'Beban barang rusak', 5300: 'Beban iklan', 5310: 'Beban hadiah pelanggan', 5320: 'Beban komisi penjualan', 5330: 'Beban biaya platform', 5500: 'Beban lain-lain', 5510: 'Beban piutang tak tertagih',
};
/** Nama akun di layar: nama yang diganti di Bagan Akun, lalu istilah baku, lalu nama di COA */
export const accountName = (b: Books, code: string): string => { const a = b.accounts.get(code); return a?.label || LABEL[code] || a?.name || (/^\d/.test(code) ? `Akun ${code}` : code); };
const LINE: Record<string, string> = {
  1101: 'Saldo menurut pembukuan', 1102: 'Nilai Rupiah yang dicatat dalam NT$', 1110: 'Order yang uangnya belum diterima', 1120: 'Biaya kirim Indonesia ke Taiwan (freight-in) yang belum dibagi ke harga pokok buku', 1130: 'Kardus, plastik, dan lainnya',
  1301: 'Harga beli barang yang dipakai bertahun-tahun', 1311: 'Bagian harga beli yang sudah menjadi beban', 1400: 'Langganan dan sewa yang sudah dibayar, bebannya dicatat tiap bulan', 2103: 'Belanja dengan kartu kredit yang tagihannya belum dibayar', 2110: 'Pelanggan sudah membayar, ordernya belum selesai', 4210: 'Selisih nilai Rupiah dan NT$ saat transaksi', 4220: 'Selisih harga jual dan nilai barang waktu dilepas', 5100: 'Modal buku yang sudah terjual, termasuk ongkos angkutnya', 5120: 'Gaji karyawan', 5201: 'Harga barang dibagi ke bulan-bulan pemakaiannya',
  5230: 'Ongkir ke pelanggan yang ditanggung usaha', 5240: 'Langganan dan sewa dibagi ke bulan-bulan pemakaiannya', 5300: 'Dicatat di Expenses, bagian Iklan', 5310: 'Buku yang diberikan sebagai hadiah', 5330: 'Potongan iOPEN dan Shopee', 5500: 'Beban kecil di luar kelompok lain',
};
const GO_ASET: Go = { tab: 'fixed-assets', label: 'Buka Aset & Amortisasi' };
const GO: Record<string, Go> = {
  1101: { tab: 'bank-kas', label: 'Buka Bank & Kas' }, 1102: { tab: 'bank-kas', label: 'Buka Bank & Kas' }, 1110: { tab: 'piutang', label: 'Buka Piutang Usaha' }, 1120: { tab: 'freight-in', label: 'Buka Freight In' }, 1130: { tab: 'perlengkapan', label: 'Buka Perlengkapan' },
  1301: GO_ASET, 1311: GO_ASET, 1400: GO_ASET, 2101: { tab: 'partners', label: 'Buka Partner' }, 2103: { tab: 'utang', label: 'Buka Utang' }, 2110: { tab: 'sales', label: 'Buka Sales Orders' }, 4100: { tab: 'sales', label: 'Buka Sales Orders' }, 5120: { tab: 'gaji', label: 'Buka Gaji' },
  5220: { tab: 'perlengkapan', label: 'Buka Perlengkapan' }, 5230: { tab: 'ongkir', label: 'Buka Ongkir Transfer' }, 4220: GO_ASET, 5201: GO_ASET, 5240: GO_ASET, 5300: { tab: 'iklan', label: 'Buka Iklan' }, 5500: { tab: 'beban-lainnya', label: 'Buka Beban Lainnya' },
};
const UTANG = '2100', MIN = '−';
export const nt0 = (cents: number): string => { const v = Math.round(Math.abs(cents) / 100); return `${cents < 0 && v ? MIN : ''}NT$ ${v.toLocaleString('en-US')}`; };
const has = (r: Row) => r.a !== 0 || r.b !== 0 || !!r.missA || !!r.missB;
const add = (rows: Row[]): [number, number] => [rows.reduce((n, r) => n + r.a, 0), rows.reduce((n, r) => n + r.b, 0)];

/** Transaksi yang membentuk satu angka, terbaru di atas. `amount` = bagian jurnal itu dalam angkanya. */
const items = (b: Books, s: Span, amount: (e: Entry) => number): Item[] => {
  const out: Item[] = [];
  for (const e of b.entries) {
    if (e.day < s.from || e.day > s.to) continue;
    const cents = amount(e);
    if (cents) out.push({ t: e.so ? `Order ${e.so}` : e.title, s: `${dayText(e.day, false)}${e.so ? '' : e.id ? `, ${e.id}` : ''}`, cents });
  }
  return out;
};
const netOf = (e: Entry, pick: (code: string) => boolean): number => e.lines.reduce((n, l) => n + (pick(l.code) ? l.net : 0), 0);

// Arus kas: satu jurnal masuk satu kelompok
type Flow = 'jual' | 'beli' | 'angkut' | 'gaji' | 'beban' | 'kartu' | 'lain' | 'aset' | 'jualAset' | 'pinjamIn' | 'pinjamOut' | 'setoran' | 'prive' | 'kurs';
const FLOW: [Flow, string, 'ks1' | 'ks2' | 'ks3' | 'ks4', string, Go?][] = [
  ['jual', 'Penerimaan kas dari pelanggan', 'ks1', 'Uang penjualan yang masuk ke kas', { tab: 'income', label: 'Buka Penerimaan Transfer' }],
  ['beli', 'Pembayaran kas kepada pemasok', 'ks1', 'Pembelian buku ke penjual lewat Purchase Orders', { tab: 'purchases', label: 'Buka Purchase Orders' }],
  ['angkut', 'Pembayaran ongkos angkut', 'ks1', 'Biaya kirim buku dari Indonesia ke Taiwan (freight-in)', { tab: 'freight-in', label: 'Buka Freight In' }],
  ['gaji', 'Pembayaran gaji', 'ks1', 'Gaji karyawan', { tab: 'gaji', label: 'Buka Gaji' }],
  ['beban', 'Pembayaran beban operasional', 'ks1', 'Iklan, ongkir, perlengkapan, dan beban lainnya'],
  ['kartu', 'Pembayaran tagihan kartu kredit', 'ks1', 'Pembelian buku dan biaya usaha yang dibayar dengan kartu kredit', { tab: 'utang', label: 'Buka Utang' }],
  ['lain', 'Penerimaan (pembayaran) lain', 'ks1', 'Transaksi kas di luar kelompok lain', { tab: 'bank-kas', label: 'Buka Bank & Kas' }],
  ['jualAset', 'Penerimaan dari penjualan aset tetap', 'ks2', 'Uang dari barang usaha yang dijual', GO_ASET],
  ['aset', 'Perolehan aset tetap', 'ks2', 'Pembelian barang yang dipakai bertahun-tahun', GO_ASET],
  ['pinjamIn', 'Penerimaan pinjaman', 'ks3', 'Uang yang dipinjamkan ke usaha', { tab: 'utang', label: 'Buka Utang' }],
  ['pinjamOut', 'Pembayaran pinjaman', 'ks3', 'Pengembalian uang yang dipinjam usaha', { tab: 'utang', label: 'Buka Utang' }],
  ['setoran', 'Setoran modal', 'ks3', 'Uang pemilik yang tidak dikembalikan', { tab: 'modal', label: 'Buka Modal' }],
  ['prive', 'Prive', 'ks3', 'Pengambilan oleh pemilik', { tab: 'modal', label: 'Buka Modal' }],
  ['kurs', 'Pengaruh kurs pada kas', 'ks4', 'Nilai Kas Rupiah berubah karena kurs, uangnya tidak berpindah'],
];
const flowOf = (b: Books, e: Entry, cash: number): Flow => {
  const other = e.lines.map((l) => l.code).filter((c) => !isCash(b, c)), any = (f: (c: string) => boolean) => other.some(f), t = e.refType.toLowerCase();
  if (isRevaluation(e.journal) || !other.length || t.includes('transfer valas')) return 'kurs';
  if (any((c) => c === b.prive)) return 'prive';
  if (any((c) => c === b.setoran || sideOf(b, c) === 'Equity')) return 'setoran';
  if (any((c) => c.startsWith('13'))) return cash > 0 ? 'jualAset' : 'aset';
  // Langganan dan sewa: pembayaran, dan uang yang kembali kalau berhenti lebih awal
  if (t.startsWith('amortization')) return 'beban';
  const kind = kindOf(e.journal);
  if (kind === 'pinjam') return cash > 0 ? 'pinjamIn' : 'pinjamOut';
  if (kind === 'kartu') return 'kartu';
  if (kind === 'jual') return 'jual';
  if (t.includes('payroll') || any((c) => c === '5120' || c === '2102')) return 'gaji';
  if (any((c) => c === '1120') || t.includes('freight')) return 'angkut';
  if (kind === 'beli') return 'beli';
  if (kind === 'beban' || kind === 'ongkir' || any((c) => sideOf(b, c) === 'Expenses' || c === '1130' || c === '1400' || c === '2101')) return 'beban';
  return kind === 'transfer' || kind === 'kurs' ? 'kurs' : 'lain';
};

export interface StatementInput { b: Books; ym: string; today: string; loanWho: LoanWho; /** Bulan yang memang tidak beriklan */ noAds?: string[] }
export const statements = ({ b, ym, today, loanWho, noAds = [] }: StatementInput): Statements => {
  const cur = span(ym, today), prev = span(shiftMonth(ym, -1), today), before = shiftMonth(ym, -2);
  const A = sums(b, cur.from, cur.to), B = sums(b, prev.from, prev.to), atA = sums(b, '', cur.to), atB = sums(b, '', prev.to), atC = sums(b, '', lastDay(before));
  const name = (code: string) => accountName(b, code);
  const codes = (pick: (c: string) => boolean, ...maps: Map<string, number>[]) => [...new Set(maps.flatMap((m) => [...m.keys()]))].filter(pick).sort();
  const when = (n: number) => `${n} transaksi ${cur.running ? 'bulan ini' : `di ${cur.name}`}`;

  // ---------- Laba Rugi
  const plRow = (code: string): Row => {
    const list = () => items(b, cur, (e) => -netOf(e, (c) => c === code)), n = b.entries.reduce((x, e) => x + (e.day >= cur.from && e.day <= cur.to && netOf(e, (c) => c === code) ? 1 : 0), 0);
    return { id: `pl-${code}`, t: name(code), a: -(A.get(code) || 0), b: -(B.get(code) || 0), line: [LINE[code], n ? when(n) : ''].filter(Boolean).join('. '), go: GO[code], lt: 'Transaksi', items: list };
  };
  /** Beban rutin: pernah tercatat dalam 12 bulan sebelumnya, tapi bulan ini kosong */
  const routine = (code: string, s: Span): boolean => !(s === cur ? A : B).get(code) && !(code === '5300' && noAds.includes(s.ym))
    && b.entries.some((e) => e.day < s.from && e.day >= `${shiftMonth(s.ym, -12)}-01` && e.lines.some((l) => l.code === code));
  const lr1 = [...codes((c) => sideOf(b, c) === 'Revenue' && !isOther(b, c), A, B), ...codes((c) => isHpp(b, c), A, B)].map(plRow).filter(has);
  const lr2 = codes((c) => sideOf(b, c) === 'Expenses' && !isHpp(b, c), A, B, new Map([['5120', 0], ['5300', 0]])).map(plRow)
    .map((r) => { const code = r.id.slice(3); return code === '5120' || code === '5300' ? { ...r, missA: routine(code, cur), missB: routine(code, prev) } : r; }).filter(has)
    .sort((x, y) => Number(!!y.missA) - Number(!!x.missA) || x.id.localeCompare(y.id));
  const lr3 = codes((c) => isOther(b, c), A, B).map(plRow).filter(has);
  const [ga, gb] = add(lr1), [oa, ob] = add(lr2), [xa, xb] = add(lr3), rev = (m: Map<string, number>) => -total(m, (c) => sideOf(b, c) === 'Revenue' && !isOther(b, c));
  const margin = (g: number, r: number) => (r > 0 ? `${((g / r) * 100).toFixed(1)}%` : '–'), ra = rev(A), rb = rev(B);
  const net = { a: ga + oa + xa, b: gb + ob + xb };
  const lr: Section[] = [
    { id: 'lr1', title: 'Pendapatan', rows: lr1, sums: [{ t: 'Laba kotor', a: ga, b: gb, sub: ra > 0 ? `Margin ${margin(ga, ra)}, ${prev.name} ${margin(gb, rb)}` : '' }] },
    { id: 'lr2', title: 'Beban operasional', rows: lr2, sums: [{ t: 'Total beban operasional', a: oa, b: ob }, { t: 'Laba usaha', a: ga + oa, b: gb + ob }] },
    { id: 'lr3', title: 'Pendapatan dan beban lain-lain', rows: lr3, sums: [{ t: 'Laba bersih', ...net }] },
  ];
  const miss = lr2.filter((r) => r.missA);
  const lrNote = miss.length ? `Laba bersih ${cur.name} belum lengkap. ${miss.map((r, i) => (i ? r.t.toLowerCase() : r.t)).join(' dan ')} belum dicatat, jadi labanya terlalu besar.` : '';

  // ---------- Neraca
  const assetRow = (code: string): Row => ({ id: `nr-${code}`, t: name(code), a: atA.get(code) || 0, b: atB.get(code) || 0, line: LINE[code], go: GO[code], lt: `Perubahan ${cur.running ? 'bulan ini' : `di ${cur.name}`}`, items: () => items(b, cur, (e) => netOf(e, (c) => c === code)) });
  const isStock = (c: string) => c.startsWith('120'), isFixed = (c: string) => sideOf(b, c) === 'Assets' && (c.startsWith('13') || sub(b, c).includes('tetap'));
  const STOCK: Record<string, string> = { 1201: 'Di rak', 1202: 'Sedang dikirim ke pelanggan', 1203: 'Dalam perjalanan ke rak' };
  const stockCodes = codes(isStock, atA, atB);
  const stock: Row = {
    id: 'nr-stok', t: 'Persediaan buku', a: total(atA, isStock), b: total(atB, isStock), line: 'Dinilai sebesar harga perolehannya', go: { tab: 'inventory', label: 'Buka Stok & Value' }, lt: 'Posisi persediaan',
    items: () => stockCodes.filter((c) => atA.get(c) || atB.get(c)).map((c) => ({ t: STOCK[c] || name(c), s: `${prev.name} ${nt0(atB.get(c) || 0)}`, cents: atA.get(c) || 0 })),
  };
  const current = codes((c) => sideOf(b, c) === 'Assets' && !isStock(c) && !isFixed(c), atA, atB).map(assetRow), at = current.findIndex((r) => r.id > 'nr-1120');
  current.splice(at < 0 ? current.length : at, 0, stock);
  const nr1 = current.filter(has), nrF = codes(isFixed, atA, atB).map(assetRow).filter(has);
  const [ca, cb] = add(nr1), [fa, fb] = add(nrF), assets = { a: ca + fa, b: cb + fb };

  // Akun 2100 dipecah menurut jurnalnya, jadi jumlahnya selalu sama dengan buku besar
  type Debt = 'uf' | 'uo' | 'up' | 'uk';
  const debtOf = (e: Entry): Debt => { if (isRevaluation(e.journal)) return 'uk'; const who = e.refType.startsWith('loan') ? loanWho(e.refId) : undefined; return who === undefined ? 'up' : isPemilik(who) ? 'uf' : 'uo'; };
  const debt = (to: string) => { const out: Record<Debt, number> = { uf: 0, uo: 0, up: 0, uk: 0 }, per = new Map<string, number>(); for (const e of b.entries) if (e.day <= to) { const v = -netOf(e, (c) => c === UTANG); if (!v) continue; const k = debtOf(e); out[k] += v; if (k === 'uf' || k === 'uo') per.set(`${k}|${e.refId}`, (per.get(`${k}|${e.refId}`) || 0) + v); } return { ...out, per }; };
  const da = debt(cur.to), dB = debt(prev.to), openGo = { tab: 'utang', label: 'Buka Utang' };
  const loanItems = (k: 'uf' | 'uo') => () => [...da.per].filter(([key, v]) => key.startsWith(k) && v).map(([key, cents]) => {
    const id = key.slice(3), born = b.entries.filter((e) => e.refId === id && e.refType === 'loan_disbursement').pop();
    return { t: `Pinjaman ${born ? dayText(born.day, born.day.slice(0, 4) !== today.slice(0, 4)) : ''}`.trim(), s: k === 'uo' ? loanWho(id) || '' : '', cents, day: born?.day || '' };
  }).sort((x, y) => x.day.localeCompare(y.day));
  const nr2: Row[] = [
    { id: 'nr-uf', t: 'Pinjaman dari pemilik', a: da.uf, b: dB.uf, line: `Uang ${PEMILIK} yang dipinjamkan ke usaha`, go: openGo, lt: 'Sisa tiap pinjaman, dicatat dalam NT$', items: loanItems('uf') },
    { id: 'nr-uo', t: 'Pinjaman dari orang lain', a: da.uo, b: dB.uo, line: 'Uang orang lain yang dipinjamkan ke usaha', go: openGo, lt: 'Sisa tiap pinjaman, dicatat dalam NT$', items: loanItems('uo') },
    { id: 'nr-up', t: 'Utang usaha', a: da.up, b: dB.up, line: 'Pembelian yang belum dibayar', go: openGo, lt: 'Perubahan', items: () => items(b, cur, (e) => (debtOf(e) === 'up' ? -netOf(e, (c) => c === UTANG) : 0)) },
    { id: 'nr-uk', t: 'Penyesuaian kurs utang Rupiah', a: da.uk, b: dB.uk, line: 'Nilai utang Rupiah disesuaikan ke kurs tutup buku', go: { tab: 'closing', label: 'Buka Tutup Periode' }, lt: 'Perubahan', items: () => items(b, cur, (e) => (debtOf(e) === 'uk' ? -netOf(e, (c) => c === UTANG) : 0)) },
    ...codes((c) => sideOf(b, c) === 'Liabilities' && c !== UTANG, atA, atB).map((code): Row => ({ ...assetRow(code), a: -(atA.get(code) || 0), b: -(atB.get(code) || 0), items: () => items(b, cur, (e) => -netOf(e, (c) => c === code)) })),
  ].filter(has);
  const [la, lb] = add(nr2);

  const eq = (m: Map<string, number>) => -total(m, (c) => sideOf(b, c) === 'Equity' || isPL(b, c)), eqA = eq(atA), eqB = eq(atB), eqC = eq(atC), modalGo = { tab: 'modal', label: 'Buka Modal' };
  const own = (code: string): [number, number] => [-(A.get(code) || 0), -(B.get(code) || 0)], [pa, pb] = own(b.prive), [sa, sb] = own(b.setoran);
  const eqItems = (code: string) => () => items(b, cur, (e) => -netOf(e, (c) => c === code));
  const rest = (c: string) => sideOf(b, c) === 'Equity' && c !== b.prive && c !== b.setoran;
  const nr3 = ([
    { id: 'nr-ma', t: 'Modal awal bulan', a: eqB, b: eqC, line: 'Ekuitas akhir bulan sebelumnya', go: modalGo },
    { id: 'nr-lb', t: cur.running ? 'Laba bersih bulan berjalan' : 'Laba bersih bulan ini', a: net.a, b: net.b, line: 'Sama dengan laba bersih di Laba Rugi', go: modalGo },
    { id: 'nr-st', t: 'Setoran modal', a: sa, b: sb, line: 'Uang pemilik yang tidak dikembalikan', go: modalGo, lt: 'Transaksi', items: eqItems(b.setoran) },
    { id: 'nr-pv', t: 'Prive', a: pa, b: pb, line: 'Pengambilan oleh pemilik', go: modalGo, lt: 'Transaksi', items: eqItems(b.prive) },
    { id: 'nr-le', t: 'Perubahan modal lain', a: -total(A, rest), b: -total(B, rest), line: 'Jurnal langsung ke akun modal', go: { tab: 'journal', label: 'Buka Jurnal' }, lt: 'Transaksi', items: () => items(b, cur, (e) => -netOf(e, rest)) },
  ] as Row[]).filter((r) => has(r) || r.id === 'nr-ma');
  const nr: Section[] = [
    { id: 'nr1', title: 'Aset lancar', rows: nr1, sums: nrF.length ? [{ t: 'Total aset lancar', a: ca, b: cb }] : [{ t: 'Total aset', ...assets, sub: 'Tidak ada aset tetap' }] },
    ...(nrF.length ? [{ id: 'nrf', title: 'Aset tetap', rows: nrF, sums: [{ t: 'Total aset', ...assets }] }] : []),
    { id: 'nr2', title: 'Liabilitas', rows: nr2, sums: [{ t: 'Total liabilitas', a: la, b: lb }] },
    { id: 'nr3', title: 'Ekuitas', rows: nr3, sums: [{ t: 'Total ekuitas', a: eqA, b: eqB }, { t: 'Total liabilitas dan ekuitas', a: la + eqA, b: lb + eqB, sub: 'Harus sama dengan total aset' }] },
  ];
  const drop = eqB - eqA, why = -pa > net.a && pa < 0;
  const nrNote = drop >= 100 && why ? `Ekuitas turun ${nt0(drop)} sejak akhir ${prev.name}, karena prive ${nt0(-pa)} lebih besar dari ${net.a < 0 ? `hasil usaha yang rugi ${nt0(-net.a)}` : `laba bersih ${nt0(net.a)}`}.` : '';

  // ---------- Arus Kas
  const cash = (e: Entry) => netOf(e, (c) => isCash(b, c)), tag = new Map<string, { flow: Flow; cents: number }>(), fa2: Partial<Record<Flow, number>> = {}, fb2: Partial<Record<Flow, number>> = {}, count: Partial<Record<Flow, number>> = {};
  for (const e of b.entries) {
    if (e.day < prev.from || e.day > cur.to) continue;
    const cents = cash(e);
    if (!cents) continue;
    const flow = flowOf(b, e, cents), into = e.day >= cur.from ? fa2 : fb2;
    into[flow] = (into[flow] || 0) + cents;
    if (into === fa2) { count[flow] = (count[flow] || 0) + 1; tag.set(e.id, { flow, cents }); }
  }
  const flowRows = (sec: string) => FLOW.filter((f) => f[2] === sec).map(([id, t, , line, go]): Row => ({
    id: `ks-${id}`, t, a: fa2[id] || 0, b: fb2[id] || 0, line: `${line}. ${count[id] ? when(count[id]!) : `Belum ada ${cur.running ? 'bulan ini' : `di ${cur.name}`}`}`, go, lt: 'Transaksi',
    items: () => items(b, cur, (e) => { const x = tag.get(e.id); return x && x.flow === id ? x.cents : 0; }),
  }));
  const ks1 = flowRows('ks1').filter(has), ks2 = flowRows('ks2').filter((r) => has(r) || r.id !== 'ks-jualAset'), ks3 = flowRows('ks3').filter((r) => has(r) || r.id !== 'ks-setoran'), kurs = flowRows('ks4').filter(has);
  const s1 = add(ks1), s2 = add(ks2), s3 = add(ks3), sk = add(kurs), isC = (c: string) => isCash(b, c), startA = total(atB, isC), startB = total(atC, isC), move: [number, number] = [s1[0] + s2[0] + s3[0], s1[1] + s2[1] + s3[1]];
  const cashEnd = { a: total(atA, isC), b: total(atB, isC) };
  const ks: Section[] = [
    { id: 'ks1', title: 'Aktivitas operasi', rows: ks1, sums: [{ t: 'Kas bersih dari aktivitas operasi', a: s1[0], b: s1[1] }] },
    { id: 'ks2', title: 'Aktivitas investasi', rows: ks2, sums: [{ t: 'Kas bersih dari aktivitas investasi', a: s2[0], b: s2[1] }] },
    { id: 'ks3', title: 'Aktivitas pendanaan', rows: ks3, sums: [{ t: 'Kas bersih dari aktivitas pendanaan', a: s3[0], b: s3[1] }] },
    {
      id: 'ks4', title: 'Kas', sums: [{ t: 'Saldo kas akhir bulan', ...cashEnd }], rows: [
        { id: 'ks-naik', t: 'Kenaikan (penurunan) kas bersih', a: move[0], b: move[1], line: 'Jumlah ketiga aktivitas', lt: 'Asalnya', items: () => [['Aktivitas operasi', s1[0]], ['Aktivitas investasi', s2[0]], ['Aktivitas pendanaan', s3[0]]].map(([t, cents]) => ({ t: String(t), s: '', cents: Number(cents) })) },
        ...kurs,
        { id: 'ks-awal', t: 'Saldo kas awal bulan', a: startA, b: startB, line: 'Kas NT$ dan Kas Rupiah', go: GO[1101] },
      ],
    },
  ];
  const loan = fa2.pinjamIn || 0, up = move[0], less = up - loan, word = (n: number) => `${n < 0 ? 'turun' : 'naik'} ${nt0(Math.abs(n))}`;
  const ksNote = loan > 0 ? `Kas ${word(up)}, termasuk pinjaman yang masuk ${nt0(loan)}. Tanpa pinjaman itu, kas ${word(less)}.` : '';

  return {
    cur, prev, broken: b.entries.filter((e) => e.day <= cur.to && Math.round(e.lines.reduce((n, l) => n + l.net, 0)) !== 0).map((e) => e.id),
    lr: { sections: lr.filter((s) => s.rows.length || s.id !== 'lr2'), note: lrNote, go: miss[0]?.go, total: net }, nr: { sections: nr, note: nrNote, total: { a: eqA, b: eqB } }, ks: { sections: ks, note: ksNote, total: cashEnd },
  };
};

// ===================================================================== Modal per bulan
export interface EquityItem { kind: 'prive' | 'setoran' | 'lain'; day: string; cents: number; kas: 'idr' | 'ntd'; idr: number; rate: number; note: string; journalId: string; /** Dokumen asalnya; kosong kalau dari jurnal manual */ doc?: any }
export interface EquityMonth { ym: string; name: string; start: number; laba: number; setoran: number; prive: number; lain: number; end: number; items: EquityItem[] }
/** Bulan terbaru di atas. prive positif = diambil. */
export const equityMonths = (b: Books, today: string, prives: any[], setorans: any[]): EquityMonth[] => {
  const docs = new Map<string, any>();
  for (const d of [...prives, ...setorans]) { docs.set(`doc:${d.id}`, d); if (d.journalId) docs.set(`ju:${d.journalId}`, d); }
  const per = new Map<string, EquityMonth>(), now = today.slice(0, 7);
  for (let ym = firstMonth(b, today); ym <= now; ym = shiftMonth(ym, 1)) per.set(ym, { ym, name: monthName(ym), start: 0, laba: 0, setoran: 0, prive: 0, lain: 0, end: 0, items: [] });
  for (const e of b.entries) {
    const m = per.get(e.day.slice(0, 7));
    if (!m || e.day > today) continue;
    for (const l of e.lines) {
      const side = sideOf(b, l.code);
      if (side === 'Revenue' || side === 'Expenses') { m.laba -= l.net; continue; }
      if (side !== 'Equity' || !l.net) continue;
      const kind = l.code === b.prive ? 'prive' : l.code === b.setoran ? 'setoran' : 'lain', doc = docs.get(`doc:${e.refId}`) || docs.get(`ju:${e.id}`), cents = kind === 'prive' ? l.net : -l.net;
      m[kind] += cents;
      const idr = doc?.currency === 'IDR', raw = Number(doc?.fxRateUsed) || 0;
      m.items.push({ kind, day: e.day, cents, kas: idr ? 'idr' : 'ntd', idr: idr ? Number(doc.amount) || 0 : 0, rate: idr && raw ? (raw < 1 ? 1 / raw : raw) : 0, note: doc ? String(doc.description || '') : e.title, journalId: e.id, doc });
    }
  }
  let run = 0;
  const list = [...per.values()];
  for (const m of list) { m.start = run; run += m.laba + m.setoran + m.lain - m.prive; m.end = run; }
  return list.reverse();
};
/** Peringatan kalau dua bulan terakhir yang diambil lebih besar dari labanya */
export const overdrawn = (months: EquityMonth[]): { names: string; prive: number; laba: number } | null => {
  const two = months.slice(0, 2), prive = two.reduce((n, m) => n + m.prive, 0), laba = two.reduce((n, m) => n + m.laba, 0);
  return prive > 0 && prive > laba ? { names: two.map((m) => m.name.split(' ')[0]).reverse().join(' dan '), prive, laba } : null;
};
