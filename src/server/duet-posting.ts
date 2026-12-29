// Claude Duet, bagian mencatat: Beban Lainnya, iklan, gaji, dan ongkir. Prive dan setoran modal ada di duet-modal.ts,
// utang di duet-utang.ts, transfer pembeli di duet-terima.ts, pindah kas dan cocokkan saldo di duet-kas.ts, mengubah dan membatalkan di duet-change.ts.
//
// Selalu dua langkah. siapkan_* hanya membuat draft (duetDrafts/{id}, tidak masuk pembukuan); simpan_draft (duet-save.ts) menulis
// catatannya beserta jurnal dalam satu transaksi. Bentuk dokumennya sama dengan saveBeban, saveAd, payOngkir (src/lib/expense-posting.ts) dan
// paySalary (src/lib/accounting-posting.ts). Modul itu memakai SDK klien, jadi tidak bisa dipakai di sini; kesamaannya dijaga
// oleh scripts/emulator/test-duet.ts.
import crypto from 'node:crypto';
import type { Transaction } from 'firebase-admin/firestore';
import { getNextJournalId, Timestamp } from './firestore-admin';
import { adSources, openOngkir } from './duet-check';
import { all, db } from './duet-data';
import type { Kas } from '../lib/bank-kas';
import { toLocalDateStr } from '../lib/date-utils';
import { findAccountByRole } from '../lib/decimal-utils';
import { adBuy, BEBAN_KIND, beban, isDay, ntExact, rpText, type Monthly } from '../lib/expense-list';
import { bookDay, records, sameName, staffList, yearMonths, type Staff } from '../lib/payroll';
import { monthName } from '../lib/report';

type Acc = { code: string; name: string };
// Sama dengan AUTO_ACCOUNTS di src/lib/journalAuto.ts
export const ACC = { beban: { code: '5500', name: 'Beban Lain-lain' }, iklan: { code: '5300', name: 'Beban Iklan' }, ongkir: { code: '5230', name: 'Beban Ongkos Kirim' }, gaji: { code: '5120', name: 'Beban Gaji' } };
export const ACC_KAS: Record<Kas, Acc> = { ntd: { code: '1101', name: 'Cash: NTD' }, idr: { code: '1102', name: 'Cash: Rupiah' } };
// Piutang tak tertagih dicatat dari Piutang Usaha, bukan dari sini
export const KINDS = Object.keys(BEBAN_KIND).filter((k) => k !== 'piutang');
const MAX_ORDERS = 100;

// ===================================================================== Uang, tanggal, kurs
/** Jumlah yang keluar: dolar NT$ atau Rupiah utuh. kurs = Rp per NT$ 1, 0 kalau tidak dipakai. */
export interface Paid { kas: Kas; jumlah: number; kurs: number; cents: number }
export const money = (kas: Kas, n: number) => (kas === 'idr' ? rpText(n) : ntExact(Math.round(n * 100)));
export const paidLine = (p: Paid) => `Jumlah: ${money(p.kas, p.jumlah)}${p.kas === 'idr' ? `, dicatat ${ntExact(p.cents)} (kurs Rp ${p.kurs.toLocaleString('en-US', { maximumFractionDigits: 2 })})` : ''}`;
export const at = (day: string) => Timestamp.fromDate(new Date(`${day}T12:00:00`));
/** Satu baris jurnal; idr diisi hanya kalau nilainya memang Rupiah. Sama dengan `line` di accounting-posting.ts. */
export const line = (acc: Acc, side: 'debit' | 'credit', cents: number, idr = 0) => ({
  account: acc.name, accountCode: acc.code, debit: side === 'debit' ? cents : 0, credit: side === 'credit' ? cents : 0,
  ...(idr ? { originalCurrency: 'IDR', originalDebitIDR: side === 'debit' ? idr : 0, originalCreditIDR: side === 'credit' ? idr : 0 } : {}),
});
export const payLines = (acc: Acc, p: Paid) => {
  const cash = ACC_KAS[p.kas];
  return [
    { account: acc.name, accountCode: acc.code, debit: p.cents, credit: 0 },
    { account: cash.name, accountCode: cash.code, debit: 0, credit: p.cents, ...(p.kas === 'idr' ? { originalCurrency: 'IDR', originalDebitIDR: 0, originalCreditIDR: Math.round(p.jumlah) } : {}) },
  ];
};

/** Rp per NT$ 1: kurs bulan transaksinya, lalu kurs bulan ini, lalu kurs hari ini. Tidak pernah menebak. */
export async function rateFor(day: string, today: string): Promise<number> {
  for (const ym of new Set([day.slice(0, 7), today.slice(0, 7)])) {
    const rate = Number((await db().doc(`fxRates/${ym}`).get()).data()?.rateIdrPerNtd);
    if (rate > 0) return rate;
  }
  try {
    const rate = Number((await (await fetch('https://api.exchangerate-api.com/v4/latest/TWD', { signal: AbortSignal.timeout(5000) })).json())?.rates?.IDR);
    if (rate > 0) return rate;
  } catch (e) { console.warn('Kurs tidak terbaca:', e); }
  throw new Error('Kurs belum terbaca. Coba lagi sebentar, atau catat di ERP.');
}
export const closedText = (day: string) => `Buku ${monthName(day.slice(0, 7))} sudah ditutup, jadi tidak bisa dicatat di bulan itu.`;
export const isClosed = (data: any) => data?.status === 'Ditutup';
export const assertOpen = async (day: string) => { if (isClosed((await db().doc(`periodClosings/${day.slice(0, 7)}`).get()).data())) throw new Error(closedText(day)); };

export function parseDay(v: any, today: string): string {
  const day = String(v || today);
  if (!isDay(day) || toLocalDateStr(new Date(`${day}T12:00:00`)) !== day) throw new Error('Tanggal tidak benar. Tulis YYYY-MM-DD.');
  if (day > today) throw new Error(`Tanggal ${day} belum lewat. Hari ini ${today}.`);
  return day;
}
export async function readDay(v: any, today: string): Promise<string> {
  const day = parseDay(v, today);
  await assertOpen(day);
  return day;
}
export const readKas = (v: any): Kas => {
  if (v !== 'NTD' && v !== 'IDR') throw new Error('Mata uang harus NTD atau IDR. Tanyakan kalau tidak disebut.');
  return v === 'IDR' ? 'idr' : 'ntd';
};
export const tooFine = (n: number, unit: number) => Math.abs(n * unit - Math.round(n * unit)) > 1e-6;
export async function readPaid(a: any, day: string, today: string): Promise<Paid> {
  const kas = readKas(a.mata_uang), jumlah = Number(a.jumlah);
  if (!Number.isFinite(jumlah) || jumlah <= 0) throw new Error('Jumlah harus angka lebih dari 0.');
  if (tooFine(jumlah, kas === 'idr' ? 1 : 100)) throw new Error(kas === 'idr' ? 'Rupiah harus angka bulat.' : 'NT$ paling banyak dua angka di belakang koma.');
  const kurs = kas === 'idr' ? (a.kurs === undefined ? await rateFor(day, today) : Number(a.kurs)) : 0;
  if (kas === 'idr' && !(kurs >= 100 && kurs <= 2000)) throw new Error('Kurs tidak wajar. Isi Rp per NT$ 1, misalnya 520.');
  const cents = Math.round((kas === 'idr' ? jumlah / kurs : jumlah) * 100);
  if (!(cents > 0)) throw new Error('Jumlahnya terlalu kecil.');
  return { kas, jumlah, kurs, cents };
}

// ===================================================================== Draft
export interface BebanDraft extends Paid { jenis: 'beban'; tanggal: string; keterangan: string; kategori: string; monthlyId: string }
export interface AdDraft extends Paid { jenis: 'iklan'; tanggal: string; sumber: string; catatan: string }
interface SalaryRow { staff: Staff; tanggal: string; paid: Paid }
export interface SalaryDraft { jenis: 'gaji'; ym: string; kas: Kas; rows: SalaryRow[] }
export interface OngkirDraft extends Paid { jenis: 'ongkir'; tanggal: string; rows: { id: string; docNo: string; soId: string; code: string; kurir: string; cents: number }[] }

const same = (x: string, y: string) => x.trim().toLowerCase() === y.trim().toLowerCase();
export const twinText = (list: string[]) => (list.length ? [`PERINGATAN, mungkin sudah pernah dicatat: ${list.slice(0, 3).join('; ')}. Tanyakan dulu.`] : []);
export async function keepDraft<T extends { jenis: string }>(draft: T, lines: string[], head = 'DRAFT, belum masuk pembukuan.'): Promise<string> {
  const id = crypto.randomUUID();
  await db().doc(`duetDrafts/${id}`).set({ status: 'pending', draft, createdAt: Timestamp.now() });
  return [`${head} Tunjukkan ke pengguna dan tunggu persetujuannya sebelum memanggil simpan_draft.`, `draft_id: ${id}`, ...lines].join('\n');
}
const monthOf = (col: string, field: string, day: string) => db().collection(col).where(field, '>=', `${day.slice(0, 7)}-01`).where(field, '<=', `${day.slice(0, 7)}-31`).get();

/** Pengeluaran yang punya tempatnya sendiri. Kalau masuk Beban Lainnya, laporannya salah kelompok. */
const ELSEWHERE: [RegExp, string][] = [
  [/\b(iklan|ads?|adsense|boost)\b/i, 'Pakai siapkan_iklan.'], [/\b(gaji|payroll|salary)\b/i, 'Pakai siapkan_gaji.'], [/\b(ongkir|ongkos kirim)\b/i, 'Pakai daftar_ongkir lalu siapkan_ongkir.'], [/\b(prive|setoran modal)\b/i, 'Pakai siapkan_modal.'], [/\b(cicilan|pinjaman|utang|hutang)\b/i, 'Pakai siapkan_utang.'],
  ...([[/\b(freight|forwarder|kargo|cargo)\b/i, 'Freight In'], [/\bkomisi\b/i, 'Partner']] as [RegExp, string][])
    .map(([re, menu]): [RegExp, string] => [re, `Tempatnya di menu ${menu}, dan sambungan ini belum bisa mencatat ke sana. Minta pengguna mengisinya di ERP.`]),
];
export const checkBeban = (keterangan: string, kategori: string): void => {
  if (!keterangan) throw new Error('Tulis untuk apa pengeluarannya.');
  if (!KINDS.includes(kategori)) throw new Error(`Kategori harus salah satu dari: ${KINDS.join(', ')}.`);
  const other = ELSEWHERE.find(([re]) => re.test(keterangan));
  if (other) throw new Error(`"${keterangan}" bukan Beban Lainnya. ${other[1]}`);
};
export async function prepareBeban(a: any): Promise<string> {
  const today = toLocalDateStr(), keterangan = String(a.keterangan || '').trim().slice(0, 200), kategori = String(a.kategori || '');
  checkBeban(keterangan, kategori);
  const tanggal = await readDay(a.tanggal, today), paid = await readPaid(a, tanggal, today);
  const [settings, month] = await Promise.all([db().doc('settings/expenses').get(), monthOf('bebanLainnya', 'tanggal', tanggal)]);
  const reminder = ((settings.data()?.monthly || []) as Monthly[]).find((m) => same(m.what, keterangan));
  const twins = month.docs.map((d) => beban({ ...d.data(), id: d.id })).filter((b) => same(b.what, keterangan) || (b.date === tanggal && b.kas === paid.kas && b.amount === paid.jumlah));
  return keepDraft<BebanDraft>({ jenis: 'beban', tanggal, keterangan, kategori, monthlyId: reminder?.id || '', ...paid }, [
    'Masuk ke: Beban Lainnya', `Tanggal: ${tanggal}`, `Untuk: ${keterangan}`, `Kategori: ${BEBAN_KIND[kategori]}`, paidLine(paid), `Dibayar dari: ${ACC_KAS[paid.kas].name}`,
    ...twinText(twins.map((b) => `${b.date} ${b.what} ${money(b.kas === 'idr' ? 'idr' : 'ntd', b.amount)}`)),
  ]);
}

export async function readSource(v: any): Promise<string> {
  const sources = adSources(await all('categories')), hit = sources.find((s) => same(s, String(v || '')));
  if (!hit) throw new Error(`Sumber iklan harus salah satu dari: ${sources.join(', ') || '(belum ada di Pengaturan)'}. Tanyakan kalau tidak jelas.`);
  return hit;
}
export async function prepareAd(a: any): Promise<string> {
  const today = toLocalDateStr(), sumber = await readSource(a.sumber);
  const tanggal = await readDay(a.tanggal, today), paid = await readPaid(a, tanggal, today), catatan = String(a.catatan || '').trim().slice(0, 200);
  const twins = (await monthOf('adsPurchases', 'date', tanggal)).docs.map((d) => adBuy({ ...d.data(), id: d.id })).filter((b) => same(b.platform, sumber) && b.kas === paid.kas && b.amount === paid.jumlah);
  return keepDraft<AdDraft>({ jenis: 'iklan', tanggal, sumber, catatan, ...paid }, [
    'Masuk ke: Iklan', `Tanggal: ${tanggal}`, `Sumber: ${sumber}`, paidLine(paid), `Dibayar dari: ${ACC_KAS[paid.kas].name}`, ...(catatan ? [`Catatan: ${catatan}`] : []),
    ...twinText(twins.map((b) => `${b.date} ${b.platform} ${money(b.kas === 'idr' ? 'idr' : 'ntd', b.amount)}`)),
  ]);
}

/** Sama dengan salaryPaid di accounting-posting.ts: gaji dalam mata uang karyawan, dibayar dari kas yang dipilih */
const salaryPaid = (s: Staff, kas: Kas, rate: number): Paid => {
  const jumlah = s.cur === kas ? s.amount : kas === 'ntd' ? Math.round((s.amount / rate) * 100) / 100 : Math.round(s.amount * rate);
  return { kas, jumlah, kurs: s.cur === 'idr' || kas === 'idr' ? rate : 0, cents: Math.round((kas === 'idr' ? jumlah / rate : jumlah) * 100) };
};
export async function prepareSalary(a: any): Promise<string> {
  const today = toLocalDateStr(), now = today.slice(0, 7), ym = String(a.bulan || '');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(ym)) throw new Error('Isi bulan gajinya, YYYY-MM. Tanyakan kalau tidak disebut.');
  if (ym > now) throw new Error(`Gaji ${monthName(ym)} belum bisa dicatat.`);
  const kas = readKas(a.dibayar_dari), docs = await all('payroll'), staff = staffList(docs), recs = records(docs), names: string[] = (Array.isArray(a.karyawan) ? a.karyawan : []).map((n: any) => String(n).trim()).filter(Boolean);
  const lost = names.find((n) => !staff.some((s) => sameName(s.name, n)));
  if (lost) throw new Error(`"${lost}" tidak ada di daftar karyawan. Minta pengguna mengecek namanya di menu Gaji.`);
  const open = staff.filter((s) => { const { state } = yearMonths(s, recs, Number(ym.slice(0, 4)), today)[Number(ym.slice(5)) - 1]; return (state === 'due' || state === 'now') && (!names.length || names.some((n) => sameName(n, s.name))); });
  if (!open.length) throw new Error(`Tidak ada gaji ${monthName(ym)} yang belum dicatat${names.length ? ' untuk nama itu' : ''}.`);
  const tanggal = bookDay(ym, today);
  await assertOpen(tanggal);
  const rate = kas === 'idr' || open.some((s) => s.cur === 'idr') ? await rateFor(tanggal, today) : 0, rows = open.map((s): SalaryRow => ({ staff: s, tanggal, paid: salaryPaid(s, kas, rate) }));
  if (rows.some((r) => !(r.paid.cents > 0))) throw new Error('Ada karyawan yang nominal gajinya belum diisi di menu Gaji.');
  // Nominal gaji sengaja tidak dikirim keluar; yang dipakai angka di menu Gaji
  return keepDraft<SalaryDraft>({ jenis: 'gaji', ym, kas, rows }, [
    'Masuk ke: Gaji', `Bulan gaji: ${monthName(ym)}`, `Untuk: ${names.length ? open.map((s) => s.name).join(', ') : `semua yang belum dicatat, ${open.length} karyawan`}`, 'Nominal: sesuai daftar di menu Gaji ERP (tidak ditampilkan di sini)',
    `Tanggal pembukuan: ${tanggal}`, `Dibayar dari: ${ACC_KAS[kas].name}`,
  ]);
}

export const plain = (code: string) => code.replace(/^#+/, '').trim().toLowerCase();
export async function prepareOngkir(a: any): Promise<string> {
  const today = toLocalDateStr(), wanted: any[] = Array.isArray(a.order) ? a.order : [], kas = readKas(a.dibayar_dari);
  if (!wanted.length) throw new Error('Sebutkan kode order dan ongkirnya.');
  if (wanted.length > MAX_ORDERS) throw new Error(`Paling banyak ${MAX_ORDERS} order sekali catat.`);
  const tanggal = await readDay(a.tanggal, today), open = await openOngkir(), rows: OngkirDraft['rows'] = [];
  for (const w of wanted) {
    const code = String(w?.kode || ''), n = typeof w?.jumlah_ntd === 'number' ? w.jumlah_ntd : NaN, hit = open.filter((r) => r.soId && plain(r.code) === plain(code));
    if (!hit.length) throw new Error(`Order "${code}" tidak ada di daftar ongkir yang belum dibayar. Mungkin sudah dibayar, belum dikirim, atau COD. Cek dengan daftar_ongkir.`);
    if (hit.length > 1) throw new Error(`Ada ${hit.length} order berkode "${code}". Catat yang ini di ERP.`);
    if (!Number.isFinite(n) || n < 0 || tooFine(n, 100)) throw new Error(`Ongkir "${code}" harus angka NT$, 0 kalau tanpa ongkir.`);
    const [{ id, docNo, soId, code: shown, kurir }] = hit;
    if (rows.some((r) => r.id === id)) throw new Error(`Order "${code}" ditulis dua kali.`);
    rows.push({ id, docNo, soId, code: shown, kurir, cents: Math.round(n * 100) });
  }
  const cents = rows.reduce((n, r) => n + r.cents, 0), kurs = kas === 'idr' ? await rateFor(tanggal, today) : 0, paid: Paid = { kas, kurs, cents, jumlah: kas === 'idr' ? Math.round((cents / 100) * kurs) : cents / 100 };
  return keepDraft<OngkirDraft>({ jenis: 'ongkir', tanggal, rows, ...paid }, [
    'Masuk ke: Ongkir Transfer', `Tanggal: ${tanggal}`, ...rows.map((r) => `${r.code}: ${r.cents ? ntExact(r.cents) : 'tanpa ongkir'}`), `Total ${rows.length} order. ${paidLine(paid)}`, `Dibayar dari: ${ACC_KAS[kas].name}`,
  ]);
}

// ===================================================================== Simpan
const nextCode = async (prefix: string, day: string, width: number): Promise<string> => {
  const ymd = day.slice(2).replace(/-/g, ''), ref = db().doc(`counters/${prefix}_${ymd}`);
  const n = await db().runTransaction(async (tx) => { const next = ((await tx.get(ref)).data()?.value || 0) + 1; tx.set(ref, { value: next }); return next; });
  return `${prefix}${ymd}${String(n).padStart(width, '0')}`;
};
export const journalId = (day: string) => getNextJournalId(`${day}T12:00:00`);
export const VIA = 'claude_duet';
const source = { createdVia: VIA };

interface Log { action?: 'UPDATE' | 'DELETE'; entityType: string; entityId: string; code?: string; details: string; after?: string; sensitive?: true }
export interface Job {
  /** Tanggal yang bukunya harus masih terbuka, nomor jurnal baru, dan akun yang harus ada */
  days: string[]; journals: string[]; accounts: string[];
  head?: string; text: string;
  log: Log | Log[];
  /** Nomor pembayaran ongkir, supaya pembayaran tanpa jurnal tetap dikenali sebagai buatan Duet */
  payId?: string;
  /** Membaca yang perlu dibaca di dalam transaksi, lalu mengembalikan penulisnya */
  run: (tx: Transaction) => Promise<(now: Timestamp) => void>;
}
export const journalRef = (id: string) => db().doc(`journalEntries/${id}`);

export async function bebanJob(d: BebanDraft): Promise<Job> {
  const id = await journalId(d.tanggal), ref = db().collection('bebanLainnya').doc(), cash = ACC_KAS[d.kas];
  return {
    days: [d.tanggal], journals: [id], accounts: [ACC.beban.code, cash.code], text: `${d.keterangan}, ${money(d.kas, d.jumlah)}, ${d.tanggal}. Jurnal ${id}. Kalau salah, hapus di menu Expenses, Beban Lainnya.`,
    log: { entityType: 'BIAYA', entityId: ref.id, details: `${d.keterangan}, ${money(d.kas, d.jumlah)}` },
    run: async (tx) => (now) => {
      tx.set(ref, {
        tanggal: d.tanggal, kategori: d.kategori, keterangan: d.keterangan, dibayarViaCode: cash.code, dibayarViaName: cash.name, currency: d.kas === 'idr' ? 'IDR' : 'NTD',
        amount: d.jumlah, amountNTD: d.cents, exchangeRate: d.kas === 'idr' ? 1 / d.kurs : 1, journalId: id, ...(d.monthlyId ? { monthlyId: d.monthlyId } : {}), createdAt: now, ...source,
      });
      tx.set(journalRef(id), { id, date: at(d.tanggal), description: `Beban Lain-lain (${BEBAN_KIND[d.kategori]}): ${d.keterangan}`, refType: 'beban_lainnya', refId: ref.id, updatedAt: now, createdAt: now, ...source, lines: payLines(ACC.beban, d) });
    },
  };
}
export async function adJob(d: AdDraft, draftId: string): Promise<Job> {
  const id = await journalId(d.tanggal), docNo = await nextCode('AD', d.tanggal, 2), ref = db().doc(`adsPurchases/ad_${draftId}`);
  return {
    days: [d.tanggal], journals: [id], accounts: [ACC.iklan.code, ACC_KAS[d.kas].code], text: `Iklan ${d.sumber}, ${money(d.kas, d.jumlah)}, ${d.tanggal}. Nomor ${docNo}, jurnal ${id}. Kalau salah, ubah atau hapus di menu Expenses, Iklan.`,
    log: { entityType: 'BIAYA', entityId: ref.id, code: docNo, details: `Iklan ${d.sumber} ${money(d.kas, d.jumlah)}` },
    run: async (tx) => (now) => {
      tx.set(ref, { id: ref.id, docNo, date: d.tanggal, platform: d.sumber, currency: d.kas === 'idr' ? 'IDR' : 'NTD', amount: d.jumlah, amountNTD: d.cents, exchangeRate: d.kas === 'idr' ? 1 / d.kurs : 1, paidFrom: d.kas, note: d.catatan, journalId: id, createdAt: now, ...source });
      tx.set(journalRef(id), { id, date: at(d.tanggal), description: `${docNo} - ${d.sumber}`, refType: 'Expenses', refId: ref.id, isAuto: true, createdAt: now, ...source, lines: payLines(ACC.iklan, d) });
    },
  };
}
const slug = (name: string) => name.trim().toLowerCase().replace(/[/\s.]+/g, '-');
export async function salaryJob(d: SalaryDraft): Promise<Job> {
  const [docs, coa] = await Promise.all([all('payroll'), all('coa')]), staff = staffList(docs), had = records(docs), found = findAccountByRole(coa, 'beban_gaji'), acc = found ? { code: found.code, name: found.name } : ACC.gaji;
  const CHANGED = 'Daftar gaji berubah sejak draft dibuat. Panggil siapkan_gaji lagi.';
  for (const r of d.rows) {
    const s = staff.find((x) => sameName(x.name, r.staff.name));
    if (!s || s.amount !== r.staff.amount || s.cur !== r.staff.cur || had.some((h) => h.ym === d.ym && sameName(h.name, s.name))) throw new Error(CHANGED);
  }
  const ids: string[] = [];
  for (const r of d.rows) ids.push(await journalId(r.tanggal));
  const refs = d.rows.map((r) => db().doc(`payroll/gaji_${d.ym}_${slug(r.staff.name)}`)), who = `${d.rows.length} karyawan`;
  return {
    days: d.rows.map((r) => r.tanggal), journals: ids, accounts: [acc.code, ACC_KAS[d.kas].code], text: `Gaji ${monthName(d.ym)} untuk ${who}. Jurnal ${ids.join(', ')}. Kalau salah, batalkan di menu Accounting, Gaji.`,
    log: { entityType: 'GAJI', entityId: refs[0].id, details: `Gaji ${d.rows.map((r) => r.staff.name).join(', ')} dibayar: ${monthName(d.ym)}` },
    run: async (tx) => {
      if ((await tx.getAll(...refs)).some((s) => s.exists)) throw new Error(CHANGED);
      return (now) => d.rows.forEach((r, i) => {
        const { paid } = r;
        tx.set(refs[i], { id: refs[i].id, payee: r.staff.name, period: d.ym, currency: d.kas === 'idr' ? 'IDR' : 'NTD', amount: paid.jumlah, amountNTD: paid.cents, fxRateUsed: d.kas === 'idr' ? 1 / paid.kurs : 1, paidAt: at(r.tanggal), notes: '', journalId: ids[i], createdAt: now, ...source });
        tx.set(journalRef(ids[i]), { id: ids[i], date: at(r.tanggal), description: `Gaji ${r.staff.name} ${monthName(d.ym)}`, refType: 'payroll', refId: refs[i].id, isAuto: true, createdAt: now, ...source, lines: payLines(acc, paid) });
      });
    },
  };
}
export async function ongkirJob(d: OngkirDraft): Promise<Job> {
  const id = d.cents ? await journalId(d.tanggal) : '', payId = await nextCode('OKB', d.tanggal, 2), acc = ACC_KAS[d.kas], ymd = d.tanggal.slice(2).replace(/-/g, ''), refs = d.rows.map((r) => db().doc(`ongkosKirim/${r.id}`));
  return {
    payId, days: [d.tanggal], journals: id ? [id] : [], accounts: id ? [ACC.ongkir.code, acc.code] : [], text: `Ongkir ${d.rows.length} order, ${ntExact(d.cents)}, ${d.tanggal}. Nomor ${payId}${id ? `, jurnal ${id}` : ''}. Kalau salah, batalkan di menu Expenses, Ongkir Transfer.`,
    log: { entityType: 'BIAYA', entityId: payId, code: payId, details: `Ongkir ${d.rows.length} order, ${ntExact(d.cents)}` },
    run: async (tx) => {
      const snaps = await tx.getAll(...refs), paid = snaps.findIndex((s) => s.data()?.status === 'Dibayar');
      if (paid >= 0) throw new Error(`Ongkir ${d.rows[paid].code} sudah dibayar. Buat draft baru tanpa order itu.`);
      return (now) => {
        d.rows.forEach((r, i) => {
          const data = { nominal: r.cents / 100, nominalNTDCents: r.cents, status: 'Dibayar', tanggalBayar: d.tanggal, akun: `${acc.code} - ${acc.name}`, accountCode: acc.code, journalId: id, payId, isUserEdited: true, updatedAt: now };
          if (snaps[i].exists) tx.update(refs[i], data);
          else tx.set(refs[i], { id: r.id, docNo: r.docNo || `OK${ymd}${r.soId.slice(-3).toUpperCase()}`, tanggal: d.tanggal, kurir: r.kurir, ket: `Order ${r.code}`, sourceOrderNo: r.code.replace(/^#/, ''), soId: r.soId, isAuto: true, createdAt: now, ...source, ...data });
        });
        if (id) tx.set(journalRef(id), {
          id, date: at(d.tanggal), refType: 'Expenses', refId: payId, isAuto: true, createdAt: now, ...source, lines: payLines(ACC.ongkir, d),
          description: `${payId} - Ongkos Kirim ${d.rows.length} order: ${d.rows.filter((r) => r.cents).map((r) => r.code).join(', ')}`.slice(0, 900),
        });
      };
    },
  };
}
