// Uji simpan Aset & Amortisasi sampai ke Firestore, lalu cocokkan dengan laporan.
//   firebase emulators:exec --only firestore --project demo-kbi-test --config <config dengan port 8188> \
//     "FIRESTORE_TEST_PORT=8188 npx tsx --import ./scripts/emulator/stub/register.mjs scripts/emulator/test-asset-posting.ts"
import assert from 'node:assert/strict';
import { collection, deleteDoc, doc, getDoc, getDocs, setDoc, updateDoc } from 'firebase/firestore';
import { db } from '../../src/lib/firebase';
import { books, statements } from '../../src/lib/accounting';
import { addAsset, deleteAsset, editAsset, editPlan, recordDues, releaseAsset, undoMonths, undoRelease, type AssetValues } from '../../src/lib/asset-posting';
import { readItems, type AssetItem } from '../../src/lib/assets';

if (!(db as any)._settings?.host?.startsWith('127.0.0.1:') || (db as any)._settings.host.endsWith(':8080')) throw new Error('Bukan emulator uji');
let failed = 0;
const test = async (name: string, fn: () => Promise<void>) => { try { await fn(); console.log(`✓ ${name}`); } catch (e: any) { failed++; console.log(`✗ ${name}\n  ${e.stack || e.message}`); } };
const all = async (name: string): Promise<any[]> => (await getDocs(collection(db, name))).docs.map((d) => ({ ...d.data(), id: d.id }));
const one = async (name: string, id: string) => (await getDoc(doc(db, name, id))).data() as any;
const list = async (): Promise<AssetItem[]> => readItems(await all('fixedAssets'), await all('amortizations'));
const it = async (id: string) => (await list()).find((x) => x.id === id)!;
const lines = async (id: string) => (await one('journalEntries', id)).lines.map((l: any) => [l.accountCode, l.debit, l.credit, l.originalDebitIDR || l.originalCreditIDR || 0]);
const today = '2026-12-28';
/** Tiap jurnal seimbang, neraca seimbang, dan akun 1301, 1311, 1400 sama dengan nilai di daftar barang */
const sound = async () => {
  const b = books(await all('journalEntries'), await all('coa')), s = statements({ b, ym: '2026-12', today: '2026-12-31', loanWho: () => undefined }), sum = (t: string) => s.nr.sections.flatMap((x) => x.sums).find((x) => x.t === t)?.a;
  assert.deepEqual(s.broken, []); assert.equal(sum('Total aset'), sum('Total liabilitas dan ekuitas'));
  const acc = (c: string) => b.entries.flatMap((e) => e.lines).filter((l) => l.code === c).reduce((n, l) => n + l.net, 0), live = (await list()).filter((i) => !i.ended), value = (k: string) => live.filter((i) => i.kind === k).reduce((n, i) => n + i.value, 0);
  assert.equal(acc('1301') + acc('1311'), value('aset'), 'aset tetap di buku'); assert.equal(acc('1400'), value('muka'), 'biaya dibayar di muka di buku');
  return { s, acc };
};
const v = (x: Partial<AssetValues>): AssetValues => ({ kind: 'aset', name: 'Laptop', note: '', date: '2026-10-20', start: '2026-10-20', life: 36, salv: 0, kas: 'ntd', amount: 32400, rate: 0, ...x });
await setDoc(doc(db, 'periodClosings', '2026-08'), { status: 'Ditutup' });

let A = '', B = '', C = '';
await test('tambah: nomor, jurnal pembelian, Rupiah ikut tercatat', async () => {
  await setDoc(doc(db, 'amortizations', 'lama'), { docCode: 'AM26100001', name: 'Claude', nilaiPerolehanNTD: 699000, currency: 'NTD', usefulLifeMonths: 12, acquisitionDate: '2026-10-18', startDate: '2026-10-18', paidViaAccountCode: '1101', prepaidAccountCode: '1400', expenseAccountCode: '5240', status: 'Berjalan', postings: [] });
  const a = await addAsset(v({})), b = await addAsset(v({ name: 'Rak', kas: 'idr', amount: 5040000, rate: 560, life: 60, salv: 60000 })), c = await addAsset(v({ kind: 'muka', name: 'Sewa gudang', amount: 18000, start: '2026-11-01', life: 6 }));
  [A, B, C] = [a.id, b.id, c.id];
  assert.deepEqual([a.code, b.code, c.code], ['AT26102001', 'AT26102002', 'AM26100002']);
  await deleteDoc(doc(db, 'amortizations', 'lama'));
  const x = await it(B);
  assert.deepEqual([x.price, x.idr, x.rate, x.salv, x.kas], [900000, 5040000, 560, 60000, 'idr']);
  assert.deepEqual(await lines(x.journalId), [['1301', 900000, 0, 0], ['1102', 0, 900000, 5040000]]);
  await assert.rejects(addAsset(v({ date: '2026-08-05' })), /sudah ditutup/); await assert.rejects(addAsset(v({ name: ' ' })), /namanya/);
  await sound();
});
await test('ubah harga dan tanggal sebelum ada bulan yang dicatat', async () => {
  await editAsset(await it(A), v({ amount: 36000, date: '2026-10-05', name: 'Laptop kantor' }));
  const x = await it(A); assert.deepEqual([x.price, x.day, x.start, x.name], [3600000, '2026-10-05', '2026-10', 'Laptop kantor']); assert.equal((await all('journalEntries')).length, 3);
  await sound();
});
let last: any;
await test('catat semua, dua klik bersamaan hanya tercatat sekali', async () => {
  const items = await list(), r = await Promise.allSettled([recordDues(items, today), recordDues(items, today)]);
  assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1);
  last = (r.find((x) => x.status === 'fulfilled') as any).value;
  assert.deepEqual([last.count, last.from, last.to], [8, '2026-10', '2026-12']);
  const x = await it(A), y = await it(C); assert.deepEqual([x.posted.length, x.value, y.posted.length, y.value], [3, 3300000, 2, 1200000]);
  assert.deepEqual(await lines(x.posted[0].journalId), [['5201', 100000, 0, 0], ['1311', 0, 100000, 0]]);
  assert.deepEqual(await lines(y.posted[0].journalId), [['5240', 300000, 0, 0], ['1400', 0, 300000, 0]]);
  await assert.rejects(recordDues(await list(), today), /Tidak ada beban/);
  await assert.rejects(editAsset(await it(A), v({ amount: 1 })), /./);
  await sound();
});
await test('batalkan semua, lalu batalkan satu bulan terakhir', async () => {
  const n = (await all('journalEntries')).length; await undoMonths(last.items); assert.equal((await all('journalEntries')).length, n - 8);
  assert.equal((await it(A)).value, 3600000); await recordDues(await list(), today);
  await assert.rejects(undoMonths([{ item: await it(A), yms: ['2026-10'] }]), /lebih baru/);
  await undoMonths([{ item: await it(A), yms: ['2026-12'] }]); assert.deepEqual([(await it(A)).posted.length, (await all('journalEntries')).length], [2, n - 1]);
  await recordDues(await list(), today); await sound();
});
await test('lama pakai diubah: bulan lama tetap, sisanya dibagi ulang', async () => {
  await editPlan(await it(A), { name: 'Laptop kantor', note: 'Meja depan', life: 36, salv: 300000 });
  const x = await it(A); assert.deepEqual([x.salv, x.note, x.posted.length], [300000, 'Meja depan', 3]);
  await assert.rejects(editPlan(x, { name: 'L', note: '', life: 3, salv: 0 }), /lebih dari 3 bulan/);
});
await test('bulan tertutup: beban masuk bulan terbuka berikutnya, pembatalan dan hapus ditolak', async () => {
  await undoMonths([{ item: await it(C), yms: ['2026-11', '2026-12'] }]);
  await setDoc(doc(db, 'periodClosings', '2026-11'), { status: 'Ditutup' });
  await recordDues([await it(C)], today);
  const x = await it(C); assert.deepEqual(x.posted.map((p) => [p.ym, p.day]), [['2026-11', '2026-12-28'], ['2026-12', '2026-12-28']]);
  await assert.rejects(undoMonths([{ item: await it(A), yms: ['2026-11', '2026-12'] }]), /November 2026 sudah ditutup/); await assert.rejects(deleteAsset(await it(A)), /November 2026 sudah ditutup/);
  await deleteDoc(doc(db, 'periodClosings', '2026-11')); await sound();
});
await test('dijual rugi, batal, lalu dijual untung dalam Rupiah', async () => {
  const p = { paid: true, note: '', rate: 0, kas: 'ntd' as const, date: '2026-12-29' };
  await releaseAsset(await it(A), { ...p, amount: 30000 });
  let x = await it(A), e = x.ended!; assert.deepEqual([e.value, e.got, x.value], [3300000, 3000000, 3300000]);
  assert.deepEqual(await lines(e.journalId), [['1101', 3000000, 0, 0], ['1311', 300000, 0, 0], ['4220', 300000, 0, 0], ['1301', 0, 3600000, 0]]);
  const { s } = await sound(), row = (id: string) => [...s.lr.sections, ...s.ks.sections].flatMap((q) => q.rows).find((r) => r.id === id)?.a;
  assert.deepEqual([row('pl-4220'), row('ks-jualAset')], [-300000, 3000000]);
  await assert.rejects(releaseAsset(x, { ...p, amount: 1 }), /sudah dilepas/); await assert.rejects(undoMonths([{ item: x, yms: ['2026-12'] }]), /sudah dilepas/);
  await undoRelease(x); x = await it(A); assert.deepEqual([x.ended, x.value, await one('journalEntries', e.journalId)], [null, 3300000, undefined]);
  await releaseAsset(x, { ...p, kas: 'idr', amount: 19600000, rate: 560 }); e = (await it(A)).ended!;
  assert.deepEqual([e.got, e.idr, (await lines(e.journalId)).pop()], [3500000, 19600000, ['4220', 0, 200000, 0]]); await sound();
});
await test('dibuang: bulan sebelumnya dicatat dulu, sisanya jadi rugi', async () => {
  await undoMonths([{ item: await it(B), yms: ['2026-11', '2026-12'] }]);
  await releaseAsset(await it(B), { paid: false, amount: 0, rate: 0, kas: 'ntd', date: '2026-12-15', note: 'Patah' });
  const x = await it(B); assert.deepEqual([x.posted.map((q) => q.ym), x.ended!.value, x.note], [['2026-10', '2026-11'], 872000, 'Patah']);
  assert.deepEqual(await lines(x.ended!.journalId), [['1311', 28000, 0, 0], ['4220', 872000, 0, 0], ['1301', 0, 900000, 0]]); await sound();
});
await test('langganan berhenti: sebagian kembali, dan kembali lebih banyak dari sisanya', async () => {
  const p = { paid: true, note: '', rate: 0, kas: 'ntd' as const, date: '2026-12-29' };
  await releaseAsset(await it(C), { ...p, amount: 5000 }); assert.deepEqual(await lines((await it(C)).ended!.journalId), [['1101', 500000, 0, 0], ['5240', 700000, 0, 0], ['1400', 0, 1200000, 0]]);
  const { s } = await sound(); assert.ok(!s.ks.sections.flatMap((q) => q.rows).some((r) => r.id === 'ks-jual' && r.a), 'bukan penerimaan dari pelanggan');
  await undoRelease(await it(C)); await releaseAsset(await it(C), { ...p, amount: 12500 }); assert.deepEqual((await lines((await it(C)).ended!.journalId)).pop(), ['4104', 0, 50000, 0]);
  const again = await sound(); assert.ok(!again.s.ks.sections.flatMap((q) => q.rows).some((r) => r.id === 'ks-jual' && r.a), 'bukan penerimaan dari pelanggan');
});
await test('hapus: semua jurnalnya ikut hilang', async () => {
  for (const id of [A, B, C]) await deleteAsset(await it(id));
  assert.deepEqual([(await list()).length, (await all('journalEntries')).length], [0, 0]);
});
await test('data berubah di layar lain: simpanan lama ditolak', async () => {
  const { id } = await addAsset(v({})), old = await it(id); await updateDoc(doc(db, 'fixedAssets', id), { usefulLifeMonths: 12 });
  await assert.rejects(recordDues([old], today), /baru saja berubah/); assert.equal((await all('journalEntries')).length, 1); await deleteAsset(await it(id));
});
console.log(failed ? `${failed} gagal` : 'Semua lolos'); process.exit(failed ? 1 : 0);
