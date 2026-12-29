// Bank & Kas: membaca baris kas dari jurnal, saldo per tanggal, angka per hari, revaluasi per bulan, dan CSV.
// Tidak menyentuh Firestore; tampilannya di components/bank-kas, pencatatannya di bank-kas-posting.ts.

import { formatInputWithCommas } from './decimal-utils';

export type Kas = 'ntd' | 'idr';
export type Kind = 'jual' | 'beli' | 'ongkir' | 'beban' | 'kartu' | 'pinjam' | 'modal' | 'transfer' | 'kurs' | 'lain';
export interface CashCodes { ntd: string; idr: string }
export const DEFAULT_CODES: CashCodes = { ntd: '1101', idr: '1102' };

export interface CashLine {
  /** journalId + kas: satu jurnal bisa punya baris Kas NTD dan Kas Rupiah */
  id: string;
  journalId: string;
  /** YYYY-MM-DD, tanggal lokal */
  date: string;
  kas: Kas;
  /** Sen NT$, plus = uang masuk. Untuk Kas Rupiah: nilai di buku. */
  ntd: number;
  /** Rupiah utuh, plus = masuk. 0 untuk Kas NTD dan untuk jurnal revaluasi. */
  idr: number;
  kind: Kind;
  title: string;
  ref: string;
  journal: any;
}

const pad = (n: number) => String(n).padStart(2, '0');
export const dateOf = (v: any): string => {
  if (!v) return '';
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const d: Date = v.toDate ? v.toDate() : v.seconds !== undefined ? new Date(v.seconds * 1000) : new Date(v);
  if (isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

export const REVAL_TYPES = ['Revaluasi Kurs', 'Auto-Reversal Kurs'];
/** Jurnal yang hanya mengubah nilai NT$ Kas Rupiah, tidak memindahkan uang Rupiah */
export const isRevaluation = (j: any): boolean => j?.isFxRevaluation === true || REVAL_TYPES.includes(j?.refType);

/** Kas mana yang dipakai baris jurnal ini. Kode akun didahulukan; nama hanya untuk jurnal lama tanpa kode. */
export const kasOfLine = (line: any, codes: CashCodes = DEFAULT_CODES): Kas | null => {
  const code = String(line?.accountCode || '').trim();
  if (code) return code === codes.ntd ? 'ntd' : code === codes.idr ? 'idr' : null;
  const name = String(line?.account || '').toLowerCase();
  if (name.includes(codes.ntd)) return 'ntd';
  if (name.includes(codes.idr)) return 'idr';
  if (!/(cash|kas)/.test(name)) return null;
  if (/(rupiah|idr)/.test(name)) return 'idr';
  if (/(ntd|nt\$|twd)/.test(name)) return 'ntd';
  return null;
};

/** Rupiah yang dipindahkan baris ini. Jurnal lama tanpa angka Rupiah dihitung dari kurs jurnalnya. */
export const idrOfLine = (line: any, j: any, fallbackRate: number): number => {
  const has = line?.originalCurrency === 'IDR' || line?.originalDebitIDR !== undefined || line?.originalCreditIDR !== undefined;
  if (has) return Math.round((Number(line.originalDebitIDR) || 0) - (Number(line.originalCreditIDR) || 0));
  if (isRevaluation(j)) return 0;
  const raw = Number(j?.exchangeRate || j?.fxRateUsed || fallbackRate) || fallbackRate;
  const rate = raw < 1 ? 1 / raw : raw;
  return Math.round((((Number(line?.debit) || 0) - (Number(line?.credit) || 0)) / 100) * rate);
};

const codeOf = (line: any): string => String(line?.accountCode || String(line?.account || '').match(/\b\d{4}\b/)?.[0] || '');

export const kindOf = (j: any, codes: CashCodes = DEFAULT_CODES): Kind => {
  if (isRevaluation(j)) return 'kurs';
  const t = String(j?.refType || '').toLowerCase();
  const others = (j?.lines || []).filter((l: any) => !kasOfLine(l, codes)).map(codeOf);
  const kasCount = new Set((j?.lines || []).map((l: any) => kasOfLine(l, codes)).filter(Boolean)).size;
  if (t.includes('transfer valas') || (kasCount > 1 && others.length === 0)) return 'transfer';
  if (t.startsWith('card_') || others.includes('2103')) return 'kartu';
  if (t.startsWith('sales_order') || t.includes('receivable') || t.includes('piutang')) return 'jual';
  if (t.includes('freight') || t.includes('ongkir')) return 'ongkir';
  if (t.includes('loan')) return 'pinjam';
  if (t.includes('prive') || t.includes('modal')) return 'modal';
  if (t.startsWith('purchase_order')) return 'beli';
  if (t === 'expenses' || t.includes('beban') || t.includes('payroll') || t.includes('iklan')) return 'beban';
  if (others.some((c) => c === '1110' || c === '2110' || c.startsWith('41'))) return 'jual';
  if (others.some((c) => c.startsWith('12') && c !== '1203') || others.includes('1203')) return 'beli';
  if (others.some((c) => c === '1120')) return 'ongkir';
  if (others.some((c) => c === '2100')) return 'pinjam';
  if (others.some((c) => c.startsWith('31'))) return 'modal';
  if (others.some((c) => c.startsWith('5') || c.startsWith('6'))) return 'beban';
  return 'lain';
};

export const KIND_LABEL: Record<Kind, string> = {
  jual: 'Penjualan', beli: 'Pembelian buku', ongkir: 'Freight & ongkir', beban: 'Iklan & beban', kartu: 'Kartu kredit', pinjam: 'Pinjaman',
  modal: 'Modal & prive', transfer: 'Transfer', kurs: 'Kurs', lain: 'Lainnya',
};

/** Semua baris kas, terbaru dulu. Satu baris per jurnal per kas (baris kas yang sama dalam satu jurnal dijumlah). */
export const cashLines = (journals: any[], fallbackRate: number, codes: CashCodes = DEFAULT_CODES): CashLine[] => {
  const out: CashLine[] = [];
  for (const j of journals) {
    if (!Array.isArray(j?.lines)) continue;
    const date = dateOf(j.date);
    if (!date) continue;
    const sums: Partial<Record<Kas, { ntd: number; idr: number }>> = {};
    for (const line of j.lines) {
      const kas = kasOfLine(line, codes);
      if (!kas) continue;
      const s = (sums[kas] ||= { ntd: 0, idr: 0 });
      s.ntd += (Number(line.debit) || 0) - (Number(line.credit) || 0);
      if (kas === 'idr') s.idr += idrOfLine(line, j, fallbackRate);
    }
    const kind = (Object.keys(sums).length ? kindOf(j, codes) : 'lain');
    (Object.keys(sums) as Kas[]).forEach((kas) => {
      const s = sums[kas]!;
      if (!s.ntd && !s.idr) return;
      out.push({ id: `${j.id}-${kas}`, journalId: j.id, date, kas, ntd: Math.round(s.ntd), idr: s.idr, kind, title: String(j.description || 'Transaksi kas'), ref: String(j.refId || ''), journal: j });
    });
  }
  return out.sort((a, b) => (a.date === b.date ? b.journalId.localeCompare(a.journalId) : b.date.localeCompare(a.date)));
};

/** Jumlah dalam mata uang kasnya sendiri: sen NT$ untuk Kas NTD, Rupiah utuh untuk Kas Rupiah */
export const own = (l: CashLine): number => (l.kas === 'idr' ? l.idr : l.ntd);

export interface Balance { own: number; ntdBook: number }
/** Saldo sampai dengan tanggal `upto` (termasuk) */
export const balanceAt = (lines: CashLine[], kas: Kas, upto: string): Balance => {
  let o = 0, n = 0;
  for (const l of lines) if (l.kas === kas && l.date <= upto) { o += own(l); n += l.ntd; }
  return { own: o, ntdBook: n };
};

export const monthEnd = (ym: string): string => {
  const [y, m] = ym.split('-').map(Number);
  return `${ym}-${pad(new Date(y, m, 0).getDate())}`;
};
export const shiftYm = (ym: string, by: number): string => {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + by, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
};
export const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
export const monthName = (ym: string): string => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;

export interface MonthKas { open: number; in: number; out: number; end: number; endNtdBook: number; count: number }
/**
 * Ringkasan satu kas di bulan `ym`, sampai `upto` (hari ini untuk bulan berjalan, akhir bulan untuk bulan lalu).
 * Revaluasi tidak dihitung sebagai uang masuk atau keluar.
 */
export const monthKas = (lines: CashLine[], kas: Kas, ym: string, upto: string): MonthKas => {
  const start = `${ym}-01`;
  const r: MonthKas = { open: 0, in: 0, out: 0, end: 0, endNtdBook: 0, count: 0 };
  for (const l of lines) {
    if (l.kas !== kas || l.date > upto) continue;
    const v = own(l);
    r.endNtdBook += l.ntd;
    if (l.date < start) { r.open += v; continue; }
    if (l.kind === 'kurs' && kas === 'idr') continue;
    r.count++;
    if (v > 0) r.in += v; else r.out -= v;
  }
  r.end = r.open + r.in - r.out;
  return r;
};

export interface Day { n: number; ntd: number; idr: number; idrNtd: number }
/** Uang bersih per tanggal di bulan `ym` (tanpa revaluasi). idrNtd = nilai NT$ di buku untuk baris Rupiah. */
export const daysOf = (lines: CashLine[], ym: string): Record<number, Day> => {
  const out: Record<number, Day> = {};
  for (const l of lines) {
    if (!l.date.startsWith(ym) || l.kind === 'kurs') continue;
    const d = (out[Number(l.date.slice(8, 10))] ||= { n: 0, ntd: 0, idr: 0, idrNtd: 0 });
    d.n++;
    if (l.kas === 'ntd') d.ntd += l.ntd; else { d.idr += l.idr; d.idrNtd += l.ntd; }
  }
  return out;
};

/** Kotak kalender: kosong di depan sampai hari Senin, lalu tanggal 1 sampai akhir bulan, lalu kosong sampai Minggu. */
export const calendarCells = (ym: string): (number | null)[] => {
  const [y, m] = ym.split('-').map(Number);
  const first = (new Date(y, m - 1, 1).getDay() + 6) % 7;
  const days = new Date(y, m, 0).getDate();
  const cells: (number | null)[] = Array(first).fill(null);
  for (let d = 1; d <= days; d++) cells.push(d);
  while (cells.length % 7) cells.push(null);
  return cells;
};

// ===== Revaluasi kurs =====
/** skip = belum, tapi bulan sesudahnya sudah direvaluasi, jadi tidak perlu lagi (revaluasi selalu menyamakan seluruh saldo) */
export type RevalState = 'done' | 'half' | 'todo' | 'skip' | 'wait' | 'none';
export interface RevalMonth {
  ym: string;
  state: RevalState;
  /** Jurnal penyesuaian dan pembaliknya, kalau ada */
  adjust?: any;
  reverse?: any;
  /** Sen NT$ penyesuaian yang sudah diposting */
  amount?: number;
  rate?: number;
}
const sumIdrLine = (j: any, codes: CashCodes) => (j?.lines || []).reduce((s: number, l: any) => s + (kasOfLine(l, codes) === 'idr' ? (Number(l.debit) || 0) - (Number(l.credit) || 0) : 0), 0);

/**
 * Status revaluasi tiap bulan dari bulan pertama yang punya transaksi Rupiah sampai bulan `ym`.
 * Penyesuaian ditandai refType 'Revaluasi Kurs' (refId = YYYY-MM), pembaliknya 'Auto-Reversal Kurs' (refId = bulan yang dibalik).
 * Revaluasi dari Tutup Periode (isFxRevaluation) juga dihitung sudah.
 */
export const revalMonths = (journals: any[], lines: CashLine[], today: string, logs: any[] = [], codes: CashCodes = DEFAULT_CODES): RevalMonth[] => {
  // Mulai dari transaksi Rupiah pertama (bukan revaluasi), atau bulan revaluasi tertua kalau lebih dulu
  const moves = lines.filter((l) => l.kas === 'idr' && l.kind !== 'kurs');
  const revalYms = journals.filter((j) => REVAL_TYPES.includes(j?.refType) && /^\d{4}-\d{2}$/.test(String(j.refId))).map((j) => String(j.refId));
  const first = [...moves.map((l) => l.date.slice(0, 7)), ...revalYms].reduce((m, x) => (x < m ? x : m), today.slice(0, 7));
  const thisYm = today.slice(0, 7);
  const out: RevalMonth[] = [];
  for (let ym = first; ym <= thisYm; ym = shiftYm(ym, 1)) {
    const adjust = journals.find((j) => j.refType === 'Revaluasi Kurs' && String(j.refId) === ym) || journals.find((j) => j.isFxRevaluation === true && dateOf(j.date).startsWith(ym) && sumIdrLine(j, codes) !== 0);
    const reverse = journals.find((j) => j.refType === 'Auto-Reversal Kurs' && String(j.refId) === ym);
    const log = logs.find((x) => x.period === ym);
    let state: RevalState;
    if (adjust) state = 'done';
    else if (reverse) state = 'half';
    else if (ym === thisYm) state = today >= monthEnd(ym) ? 'todo' : 'wait';
    else state = moves.some((l) => l.date <= monthEnd(ym)) ? 'todo' : 'none';
    out.push({ ym, state, adjust, reverse, amount: adjust ? sumIdrLine(adjust, codes) : reverse ? -sumIdrLine(reverse, codes) : undefined, rate: log?.closingRate });
  }
  const lastDone = out.reduce((m, x) => (x.state === 'done' ? x.ym : m), '');
  out.forEach((x) => { if (x.state === 'todo' && x.ym < lastDone) x.state = 'skip'; });
  return out;
};

export interface RevalCalc { idr: number; book: number; target: number; diff: number }
/** Penyesuaian akhir bulan `ym` pada kurs `rate`: nilai NT$ Kas Rupiah dibuat sama dengan Rupiah / kurs */
export const revalCalc = (lines: CashLine[], ym: string, rate: number): RevalCalc => {
  const b = balanceAt(lines, 'idr', monthEnd(ym));
  const target = rate > 0 ? Math.round((b.own / rate) * 100) : b.ntdBook;
  return { idr: b.own, book: b.ntdBook, target, diff: target - b.ntdBook };
};

// ===== Cocokkan saldo =====
export interface CheckRow { id: string; date: string; kas: Kas; banks: { id: string; name: string; value: number }[]; total: number; book: number; diff: number; by?: string; note?: string; adjusted?: boolean; journalId?: string }

/**
 * Riwayat cocokkan saldo, NT$ dalam sen. Di Firestore NT$ disimpan dalam dolar (seperti data lama).
 * Data lama (satu rekening per catatan) dibaca sebagai satu rekening.
 */
export const checkRows = (recs: any[]): CheckRow[] => recs.map((r) => {
  const kas: Kas = r.currency === 'IDR' || r.accountCode === '1102' ? 'idr' : 'ntd';
  const unit = kas === 'ntd' ? 100 : 1, val = (x: any) => Math.round((Number(x) || 0) * unit);
  const raw = Array.isArray(r.banks) ? r.banks : [{ id: r.bankAccountId || '', name: r.bankName || '', value: r.bankStatementBalance }];
  const banks = raw.map((b: any) => ({ id: String(b.id || ''), name: String(b.name || ''), value: val(b.value) }));
  const total = banks.reduce((s: number, b: any) => s + b.value, 0);
  const book = val(r.bookBalance);
  return { id: r.id, date: String(r.reconciliationDate || ''), kas, banks, total, book, diff: total - book, by: r.performedBy, note: r.notes, adjusted: r.status === 'Adjusted', journalId: r.journalId };
}).sort((a, b) => (b.date === a.date ? b.id.localeCompare(a.id) : b.date.localeCompare(a.date)));

/** Isian saldo boleh berupa hitungan: 5,000+2,278. Huruf lebar dari keyboard Mandarin serta × ÷ ikut dibaca. */
const calcChars = (s: string) => s.normalize('NFKC').replace(/[×xX]/g, '*').replace(/÷/g, '/').replace(/[−–—]/g, '-').replace(/[^\d.+\-*/]/g, '');
/** Tampilan selagi mengetik: tiap angka diberi pemisah ribuan, tanda hitung dibiarkan */
export const formatCalc = (s: string): string => calcChars(s).replace(/[\d.]+/g, formatInputWithCommas);
/** Hasil hitungan + - * / (kali dan bagi didahulukan). null = kosong, belum lengkap, atau dibagi nol */
export const calcInput = (s: string): number | null => {
  const t = calcChars(s);
  if (!/^[+-]?(\d+\.?\d*|\.\d+)([+\-*/][+-]?(\d+\.?\d*|\.\d+))*$/.test(t)) return null;
  let sum = 0, term = 0;
  for (const [, op, n] of t.matchAll(/([+\-*/]?)([+-]?(?:\d+\.?\d*|\.\d+))/g)) {
    const v = Number(n);
    if (op === '*') term *= v;
    else if (op === '/') term /= v;
    else { sum += term; term = op === '-' ? -v : v; }
  }
  return Number.isFinite(sum + term) ? sum + term : null;
};

export const bankKas = (b: any): Kas => (b?.currency === 'IDR' || b?.linkedCoaCode === '1102' ? 'idr' : 'ntd');

/** Saldo tiap rekening dari cocokkan terakhir yang menyebut rekening itu, atau dari "Pecah saldo" lama */
export const lastBankValues = (rows: CheckRow[], banks: any[]): Record<string, { value: number; date: string } | undefined> => {
  const out: Record<string, { value: number; date: string } | undefined> = {};
  for (const b of banks) {
    const hit = rows.find((r) => r.banks.some((x) => x.id === b.id));
    if (hit) out[b.id] = { value: hit.banks.find((x) => x.id === b.id)!.value, date: hit.date };
    else if (typeof b.splitBalance === 'number') out[b.id] = { value: Math.round(b.splitBalance * (bankKas(b) === 'ntd' ? 100 : 1)), date: dateOf(b.lastSplitUpdate) || '' };
  }
  return out;
};

/** Selisih rekening dan buku yang dianggap perlu dicari: NT$ 1.000 / Rp 1 juta */
export const BIG_DIFF: Record<Kas, number> = { ntd: 100_000, idr: 1_000_000 };

export interface CashCheck {
  /** Semua rekening aktif kas ini; tanpa `value` = belum pernah diisi */
  banks: { id: string; name: string; value?: number; date?: string }[];
  /** Tanggal cocokkan terbaru; kosong = belum pernah */
  date: string;
  /** Rekening yang belum pernah diisi. Selama ada, jumlahnya belum bisa dibandingkan. */
  missing: string[];
  total: number;
  /** Jumlah saldo terakhir semua rekening dikurangi saldo buku per `upto` */
  diff?: number;
  /** Transaksi sesudah cocokkan: rekening belum dicek lagi sejak itu */
  since: number;
  /** Rekening sama dengan buku pada tanggal cocokkan (buku dihitung ulang sekarang) */
  matched: boolean;
  /** Selisihnya besar, dan bukan hanya karena transaksi sesudah cocokkan */
  bad: boolean;
}

/**
 * Rekening dibanding buku per `upto`, untuk kartu, peringatan, dan Duet.
 * Saldo diambil per rekening, bukan dari satu catatan: catatan lama bisa hanya berisi sebagian rekening.
 */
export const cashCheck = (lines: CashLine[], rows: CheckRow[], banks: any[], kas: Kas, upto: string): CashCheck => {
  const mine = banks.filter((b) => b.isActive !== false && bankKas(b) === kas);
  const last = lastBankValues(rows.filter((r) => r.date <= upto), mine);
  const list = mine.map((b) => {
    const v = last[b.id];
    return { id: String(b.id), name: String(b.bankName || ''), ...(v?.date && v.date <= upto ? v : {}) } as CashCheck['banks'][number];
  });
  const dates = list.flatMap((b) => b.date || []).sort(), date = dates.at(-1) || '';
  const missing = list.filter((b) => b.value === undefined).map((b) => b.name);
  const total = list.reduce((s, b) => s + (b.value || 0), 0);
  const since = date ? lines.filter((l) => l.kas === kas && l.kind !== 'kurs' && l.date > dates[0] && l.date <= upto).length : 0;
  if (!date || missing.length) return { banks: list, date, missing, total, since, matched: false, bad: false };
  const diff = total - balanceAt(lines, kas, upto).own, then = total - balanceAt(lines, kas, date).own;
  return { banks: list, date, missing, total, diff, since, matched: !then, bad: Math.min(Math.abs(diff), Math.abs(then)) >= BIG_DIFF[kas] };
};

// ===== Unduh =====
const cell = (v: string | number): string => {
  const s = String(v);
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
/** CSV yang terbaca benar di Excel: BOM untuk huruf Mandarin, angka tanpa pemisah ribuan */
export const toCsv = (lines: CashLine[]): string => {
  const head = ['Tanggal', 'Kas', 'Jenis', 'Keterangan', 'Referensi', 'Jurnal', 'Masuk NT$', 'Keluar NT$', 'Masuk Rp', 'Keluar Rp'];
  const rows = [...lines].sort((a, b) => a.date.localeCompare(b.date) || a.journalId.localeCompare(b.journalId)).map((l) => [
    l.date, l.kas === 'idr' ? 'Kas Rupiah' : 'Kas NTD', KIND_LABEL[l.kind], l.title, l.ref, l.journalId,
    l.ntd > 0 ? (l.ntd / 100).toFixed(2) : '', l.ntd < 0 ? (-l.ntd / 100).toFixed(2) : '',
    l.kas === 'idr' && l.idr > 0 ? l.idr : '', l.kas === 'idr' && l.idr < 0 ? -l.idr : '',
  ]);
  return '\uFEFF' + [head, ...rows].map((r) => r.map(cell).join(',')).join('\r\n');
};

// ===== Angka =====
export const ntdText = (cents: number, dec = false): string =>
  `${cents < 0 ? '-' : ''}NT$ ${(Math.abs(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: dec ? 2 : 0, maximumFractionDigits: dec ? 2 : 0 })}`;
export const rpText = (v: number): string => `${v < 0 ? '-' : ''}Rp ${Math.abs(Math.round(v)).toLocaleString('en-US')}`;
export const moneyText = (kas: Kas, v: number, dec = false): string => (kas === 'idr' ? rpText(v) : ntdText(v, dec));
/** Singkat untuk kotak kalender: +NT$ 1,655 atau -Rp 1,18 jt. `bare` = tanpa NT$/Rp, mata uangnya sudah tertulis di atas. */
export const shortText = (kas: Kas, v: number, bare = false): string => {
  if (!v) return '';
  const s = v > 0 ? '+' : '-', a = Math.abs(v), u = bare ? '' : kas === 'idr' ? 'Rp ' : 'NT$ ';
  if (kas === 'idr') return a >= 1e6 ? `${s}${u}${(a / 1e6).toFixed(2).replace('.', ',')} jt` : `${s}${u}${Math.round(a / 1000)} rb`;
  return `${s}${u}${Math.round(a / 100).toLocaleString('en-US')}`;
};
/** Lebih singkat lagi untuk kotak kalender di HP: +4rb, -38rb (NT$) atau +1,2jt, -52rb (Rp) */
export const tinyText = (kas: Kas, v: number): string => {
  if (!v) return '';
  const s = v > 0 ? '+' : '-', a = Math.abs(kas === 'idr' ? v : v / 100);
  if (a >= 1e6) return `${s}${(a / 1e6 < 10 ? (a / 1e6).toFixed(1).replace('.', ',').replace(',0', '') : Math.round(a / 1e6))}jt`;
  if (a >= 1000) return `${s}${Math.round(a / 1000)}rb`;
  return `${s}${Math.round(a)}`;
};
