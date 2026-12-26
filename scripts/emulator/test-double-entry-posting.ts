// Uji simpan Double Entry sampai ke Firestore: akun, jurnal manual, dan tutup periode.
//   firebase emulators:exec --only firestore --project demo-kbi-test --config <config dengan port 8188> \
//     "FIRESTORE_TEST_PORT=8188 npx tsx --import ./scripts/emulator/stub/register.mjs scripts/emulator/test-double-entry-posting.ts"
import assert from 'node:assert/strict';
import { collection, doc, getDoc, getDocs, setDoc, updateDoc } from 'firebase/firestore';
import { accountName, books, statements } from '../../src/lib/accounting';
import { chartOf, draftFrom, isBalanced, type AccountDraft, type Draft } from '../../src/lib/double-entry';
import { addAccount, addJournal, closePeriod, closingRate, deleteAccount, deleteJournal, editAccount, editJournal, reopenPeriod } from '../../src/lib/double-entry-posting';
import { at } from '../../src/lib/expense-posting';
import { db } from '../../src/lib/firebase';

if (!(db as any)._settings?.host?.startsWith('127.0.0.1:') || (db as any)._settings.host.endsWith(':8080')) throw new Error('Bukan emulator uji');
let failed = 0;
const test = async (name: string, fn: () => Promise<void>) => { try { await fn(); console.log(`✓ ${name}`); } catch (e: any) { failed++; console.log(`✗ ${name}\n  ${e.stack || e.message}`); } };
const all = async (name: string): Promise<any[]> => (await getDocs(collection(db, name))).docs.map((d) => ({ ...d.data(), id: d.id }));
const one = async (name: string, id: string) => (await getDoc(doc(db, name, id))).data() as any;
const T = '2026-12-23', who = { email: 'uji@kbi.test', name: 'Uji' };
const bk = async () => books(await all('journalEntries'), await all('coa')), ent = async (id: string) => (await bk()).entries.find((e) => e.id === id)!;
const chart = async () => chartOf(await bk(), '2026-12', T), acc = async (code: string) => (await chart()).byCode.get(code)!;
const names = (b: Awaited<ReturnType<typeof bk>>) => (code: string) => accountName(b, code);
const sound = async () => { const b = await bk(); assert.ok(b.entries.every(isBalanced), 'semua jurnal seimbang'); const s = statements({ b, ym: '2026-12', today: T, loanWho: () => undefined }), sum = (t: string) => s.nr.sections.flatMap((x) => x.sums).find((x) => x.t === t)?.a; assert.equal(sum('Total aset'), sum('Total liabilitas dan ekuitas')); };

for (const [code, name, type, subType, x] of [['1101', 'Cash: NTD', 'Assets', 'Aset Lancar', { systemKey: 'cash_ntd' }], ['1102', 'Cash: Rupiah', 'Assets', 'Aset Lancar', { systemKey: 'cash_rupiah' }], ['1201', 'Persediaan Buku', 'Assets', 'Aset Lancar'], ['2100', 'Utang Usaha', 'Liabilities', 'Kewajiban Lancar'], ['3101', 'Setoran Modal Tambahan', 'Equity', 'Ekuitas Pemilik', { accountRole: 'setoran_modal' }], ['4100', 'Penjualan Buku', 'Revenue', 'Pendapatan Usaha'], ['5500', 'Beban Lain-lain', 'Expenses', 'Biaya Umum dan Administrasi'], ['5340', 'Beban Kantor', 'Expenses', 'Biaya Umum dan Administrasi'], ['5341', 'Beban Listrik', 'Expenses', 'Biaya Umum dan Administrasi', { parentAccount: 'Beban Kantor' }]] as any[]) await setDoc(doc(db, 'coa', `c${code}`), { id: `c${code}`, code, name, type, subType, isActive: true, ...x });
for (const [m, r] of [['10', 560], ['11', 550], ['12', 540]] as const) await setDoc(doc(db, 'fxRates', `2026-${m}`), { rateIdrPerNtd: r });
const ju = (id: string, day: string, refType: string, lines: any[], x = {}) => setDoc(doc(db, 'journalEntries', id), { id, date: at(day), description: id, refType, refId: '', lines, createdAt: at(day), ...x });
const L = (accountCode: string, v: number, idr = 0) => ({ accountCode, account: accountCode, debit: Math.max(0, v), credit: Math.max(0, -v), ...(idr ? { originalCurrency: 'IDR', originalDebitIDR: v > 0 ? idr : 0, originalCreditIDR: v < 0 ? idr : 0 } : {}) });
await ju('A1', '2026-10-02', 'setoran_modal', [L('1102', 10000000, 56000000), L('3101', -10000000, 56000000)]);
await ju('A2', '2026-10-05', 'loan_disbursement', [L('1102', 1000000, 5600000), L('2100', -1000000, 5600000)]);
await ju('A3', '2026-11-05', 'purchase_order', [L('1201', 500000), L('1102', -500000, 2750000)]);
await ju('A4', '2026-12-05', 'sales_order_completed', [L('1101', 90000), L('4100', -90000)], { refId: 'S261205001' });

const ad = (p: Partial<AccountDraft> = {}): AccountDraft => ({ name: 'Beban sewa gudang', side: 'Expenses', code: '5350', kind: 'Beban Operasional', parent: '', ...p });
await test('akun: tambah, kode dobel ditolak, dua klik bersamaan hanya satu', async () => {
  const r = await Promise.allSettled([addAccount(ad()), addAccount(ad())]); assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1);
  await assert.rejects(addAccount(ad({ code: '5341', name: 'Lain' })), /baru saja dipakai/); await assert.rejects(addAccount(ad({ code: '1350', name: 'Lain' })), /belum benar/);
  const a = await acc('5350'); assert.deepEqual([a.name, a.kind, a.auto, a.uses], ['Beban sewa gudang', 'Beban Operasional', false, 0]);
});
await test('akun: ganti nama akun otomatis disimpan di label, nama aslinya tetap', async () => {
  const c = await chart(); await editAccount(c.byCode.get('4100')!, { name: 'Omzet', side: 'Revenue', code: '4100', kind: 'Pendapatan Usaha', parent: '' }, c.list, false);
  const d = (await all('coa')).find((x) => x.code === '4100'); assert.deepEqual([d.name, d.label, d.subType], ['Penjualan Buku', 'Omzet', 'Pendapatan Usaha']); assert.equal((await acc('4100')).name, 'Omzet');
  await assert.rejects(editAccount((await chart()).byCode.get('4100')!, { name: 'Omzet', side: 'Revenue', code: '4111', kind: 'Pendapatan Usaha', parent: '' }, c.list, false), /dikunci/);
});
await test('akun: induk ganti nama dan kode, akun bagiannya tidak putus dan jenis lamanya tidak berubah', async () => {
  const c = await chart(); assert.equal(c.byCode.get('5341')!.parent, '5340');
  await editAccount(c.byCode.get('5340')!, ad({ name: 'Beban Gudang', code: '5360' }), c.list, false);
  const n = await chart(), d = (await all('coa')).find((x) => x.code === '5360'); assert.deepEqual([d.name, d.subType, n.byCode.get('5341')!.parent, n.byCode.has('5340')], ['Beban Gudang', 'Biaya Umum dan Administrasi', '5360', false]);
});
await test('akun: hanya yang belum dipakai yang bisa dihapus', async () => {
  await assert.rejects(deleteAccount(await acc('1101')), /tidak bisa dihapus/); await assert.rejects(deleteAccount(await acc('5360')), /tidak bisa dihapus/);
  await deleteAccount(await acc('5341')); await deleteAccount(await acc('5360')); assert.equal((await chart()).byCode.has('5360'), false);
});

const jd = (p: Partial<Draft> = {}): Draft => ({ title: 'Biaya admin bank', day: '2026-12-15', cur: 'ntd', rate: 0, lines: [{ code: '5500', debit: 1234.56, credit: 0 }, { code: '1101', debit: 0, credit: 1234.56 }], ...p });
let M = '';
await test('jurnal: tambah dengan sen, ubah, dan catatan perubahannya', async () => {
  const b = await bk(); M = await addJournal(jd(), T, names(b), who);
  let d = await one('journalEntries', M); assert.deepEqual([d.refType, d.createdByName, d.lines.map((l: any) => l.debit - l.credit)], ['Manual', 'Uji', [123456, -123456]]);
  const e = await ent(M), was = draftFrom(e); await editJournal(e, { ...was, title: 'Admin', day: '2026-12-16' }, was, T, names(b), who);
  d = await one('journalEntries', M); assert.deepEqual([d.description, d.refType, d.createdByName, d.lines[0].debit], ['Admin', 'Manual', 'Uji', 123456]); assert.equal((await ent(M)).day, '2026-12-16');
  assert.deepEqual((await all('auditLog')).map((x) => [x.action, x.journalId, x.before.description]), [['EDIT', M, 'Biaya admin bank']]); await sound();
});
await test('jurnal: yang sudah diubah orang lain tidak ditimpa', async () => {
  const b = await bk(), e = await ent(M), was = draftFrom(e); await updateDoc(doc(db, 'journalEntries', M), { description: 'Diganti orang lain' });
  await assert.rejects(editJournal(e, { ...was, title: 'Punyaku' }, was, T, names(b), who), /diubah orang lain/); await assert.rejects(deleteJournal(e, who), /diubah orang lain/); assert.equal((await one('journalEntries', M)).description, 'Diganti orang lain');
});
await test('jurnal: jurnal otomatis tidak bisa diubah atau dihapus', async () => {
  const b = await bk(), e = await ent('A4'), was = draftFrom(e); await assert.rejects(editJournal(e, { ...was, title: 'x' }, was, T, names(b), who), /otomatis/); await assert.rejects(deleteJournal(e, who), /otomatis/); assert.equal((await one('journalEntries', 'A4')).refId, 'S261205001');
});
let R = '';
await test('jurnal Rupiah: kurs lama tidak bergeser waktu keterangannya diubah', async () => {
  const b = await bk(); R = await addJournal(jd({ title: 'Listrik', cur: 'idr', rate: 547.3, lines: [{ code: '5500', debit: 333333, credit: 0 }, { code: '5500', debit: 7, credit: 0 }, { code: '1102', debit: 0, credit: 333340 }] }), T, names(b), who);
  const before = (await one('journalEntries', R)).lines, e = await ent(R), was = draftFrom(e); assert.deepEqual([was.cur, was.rate], ['idr', 547.3]);
  await editJournal(e, { ...was, title: 'Listrik gudang' }, was, T, names(b), who); assert.deepEqual((await one('journalEntries', R)).lines, before); await sound();
});

await test('tutup: tidak bisa loncat, bulan berjalan ditolak, jurnal tidak seimbang ditolak', async () => {
  await assert.rejects(closePeriod('2026-11', 540, T, who), /Tutup Oktober 2026 dulu/); await assert.rejects(closePeriod('2026-12', 540, T, who), /masih berjalan/); await assert.rejects(closePeriod('2026-10', 0, T, who), /kurs/);
  await ju('BAD', '2026-10-09', 'Manual', [L('5500', 500), L('1101', -400)]); await assert.rejects(closePeriod('2026-10', 550, T, who), /BAD tidak seimbang/); await deleteJournal(await ent('BAD'), who);
});
await test('tutup: kurs bulan berikutnya, jurnal kurs, dan dua klik bersamaan', async () => {
  assert.deepEqual(await closingRate('2026-10', T), { rate: 550, from: '2026-11' });
  const r = await Promise.allSettled([closePeriod('2026-10', 550, T, who), closePeriod('2026-10', 550, T, who)]); assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1);
  const c = await one('periodClosings', '2026-10'), fx = await one('journalEntries', c.fxJournalId), id = 61600000, kas = Math.round(id / 5.5) - 11000000, utang = -(Math.round(5600000 / 5.5) - 1000000);
  assert.deepEqual([c.status, c.totalEntries, c.rateIdrPerNtd, c.closedBy], ['Ditutup', 3, 550, who.email]); assert.deepEqual(fx.lines.map((l: any) => [l.accountCode, l.debit - l.credit]), [['1102', kas], ['2100', utang], ['4210', -(kas + utang)]]);
  assert.equal((await all('journalEntries')).filter((j) => j.isFxRevaluation).length, 1); assert.equal((await ent(c.fxJournalId)).day, '2026-10-31'); await sound();
});
await test('bulan tertutup: jurnal baru, ubah, dan pindah ke sana ditolak', async () => {
  const b = await bk(); await assert.rejects(addJournal(jd({ day: '2026-10-20' }), T, names(b), who), /sudah ditutup/);
  const e = await ent(R), was = draftFrom(e); await assert.rejects(editJournal(e, { ...was, day: '2026-10-20' }, was, T, names(b), who), /sudah ditutup/);
});
await test('tutup November: penyesuaian Oktober tidak dihitung dua kali; tanpa selisih tidak ada jurnal kurs', async () => {
  await closePeriod('2026-11', 550, T, who); const c = await one('periodClosings', '2026-11'); assert.equal(c.status, 'Ditutup'); assert.equal('fxJournalId' in c, !!c.fxJournalId);
  if (c.fxJournalId) assert.ok(Math.abs((await one('journalEntries', c.fxJournalId)).lines[0].debit) <= 1); await sound();
});
await test('buka kembali: hanya bulan tertutup terakhir, jurnal kursnya ikut hilang', async () => {
  await assert.rejects(reopenPeriod('2026-10'), /Buka November 2026 dulu/); await reopenPeriod('2026-11'); await reopenPeriod('2026-10');
  assert.equal((await all('journalEntries')).filter((j) => j.isFxRevaluation).length, 0); assert.equal((await all('periodClosings')).length, 0); await assert.rejects(reopenPeriod('2026-10'), /tidak sedang ditutup/);
  await closePeriod('2026-10', 545, T, who); assert.equal((await all('journalEntries')).filter((j) => j.isFxRevaluation).length, 1); await sound();
});
await test('jurnal: hapus tercatat', async () => { await deleteJournal(await ent(M), who); assert.equal(await one('journalEntries', M), undefined); assert.ok((await all('auditLog')).some((x) => x.action === 'DELETE' && x.journalId === M && x.after === null)); });
console.log(failed ? `\n${failed} gagal` : '\nSemua lulus'); process.exit(failed ? 1 : 0);
