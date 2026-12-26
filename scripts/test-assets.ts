// Uji hitungan Aset & Amortisasi (murni, tanpa Firestore).
// Jalankan: npx tsx scripts/test-assets.ts
import assert from 'node:assert/strict';
import { allDue, bookDay, duesOf, idleText, isDone, lastMonth, monthRows, nextShare, planProblem, readItem, readyMonth, release, spanText } from '../src/lib/assets';
import { shiftMonth } from '../src/lib/report';

let failed = 0;
const test = (name: string, fn: () => void) => { try { fn(); console.log(`✓ ${name}`); } catch (e: any) { failed++; console.log(`✗ ${name}\n  ${e.message}`); } };
const aset = (x: any = {}) => readItem('aset', { id: 'a', docCode: 'AT26051201', name: 'Laptop', acquisitionValue: 2880000, salvageValue: 0, acquisitionDate: '2026-05-12', depreciationStartDate: '2026-05-12', usefulLifeMonths: 36, paidViaAccountCode: '1101', postedDepreciations: [], ...x });
const months = (from: string, n: number, cents: number) => Array.from({ length: n }, (_, k) => ({ period: shiftMonth(from, k), amount: cents, amountNTD: cents, journalId: `J${k}` }));
/** Bentuk dokumen langganan Claude yang sekarang ada di produksi */
const claude = (x: any = {}) => readItem('muka', { id: 'c', docCode: 'AM26100001', name: 'Claude', nilaiPerolehanNTD: 699000, currency: 'NTD', usefulLifeMonths: 12, acquisitionDate: '2026-10-18', startDate: '2026-10-18', paidViaAccountCode: '1101', prepaidAccountCode: '1400', expenseAccountCode: '5240', postings: months('2026-10', 2, 58250), ...x });

test('dokumen lama terbaca: Claude di produksi', () => {
  const i = claude();
  assert.deepEqual([i.value, i.posted.length, i.posted[1].day, lastMonth(i), nextShare(i), i.kas], [582500, 2, '2026-11-28', '2027-09', 58250, 'ntd']);
  assert.deepEqual(duesOf(i, '2026-12-27', []), []);
  assert.deepEqual(duesOf(i, '2026-12-28', []), [{ ym: '2026-12', cents: 58250, day: '2026-12-28' }]);
});
test('langganan Rupiah lama: kurs terbalik dibaca Rp per NT$', () => {
  const i = claude({ currency: 'IDR', nilaiPerolehanRaw: 3900000, fxRateUsed: 1 / 560, paidViaAccountCode: '1102', postings: [] });
  assert.deepEqual([i.kas, i.idr, Math.round(i.rate)], ['idr', 3900000, 560]);
});
test('pembulatan jatuh di bulan terakhir dan jumlahnya pas', () => {
  const i = aset({ acquisitionValue: 10000, usefulLifeMonths: 3, acquisitionDate: '2026-09-01', depreciationStartDate: '2026-09-01' });
  assert.deepEqual(duesOf(i, '2026-12-31', []).map((d) => d.cents), [3333, 3334, 3333]);
  for (const [price, salv, life] of [[2880001, 0, 36], [777, 100, 13], [540000, 12345, 7], [1999999, 0, 59]]) {
    const x = aset({ acquisitionValue: price, salvageValue: salv, usefulLifeMonths: life, depreciationStartDate: '2020-01-01' });
    assert.equal(duesOf(x, '2026-12-31', []).reduce((n, d) => n + d.cents, 0), price - salv);
  }
});
test('beberapa bulan tertinggal dicatat sekaligus', () => {
  const list = [aset({ postedDepreciations: months('2026-05', 5, 80000) }), claude()], due = allDue(list, '2026-12-28', []);
  assert.deepEqual([due.count, due.from, due.to, due.cents], [4, '2026-10', '2026-12', 298250]);
  assert.equal(spanText(due.from, due.to), 'Oktober sampai Desember 2026');
  assert.equal(spanText('2026-11', '2027-01'), 'November 2026 sampai Januari 2027');
  assert.deepEqual([spanText('2026-11', '2026-12'), spanText('2026-12', '2027-01')], ['November dan Desember 2026', 'Desember 2026 dan Januari 2027']);
  assert.equal(spanText('2026-12', '2026-12'), 'Desember 2026');
});
test('bulan yang sudah ditutup masuk ke bulan terbuka berikutnya', () => {
  assert.equal(bookDay('2026-10', '2026-12-26', ['2026-10']), '2026-11-28');
  assert.equal(bookDay('2026-10', '2026-12-26', ['2026-10', '2026-11']), '2026-12-26');
  assert.equal(bookDay('2026-10', '2026-12-30', ['2026-10', '2026-11']), '2026-12-28');
  assert.equal(bookDay('2026-10', '2026-12-30', ['2026-10', '2026-11', '2026-12']), '');
  assert.equal(bookDay('2026-12', '2026-12-27', []), '');
});
test('daftar bulan: dicatat, siap, belum', () => {
  const rows = monthRows(claude(), '2026-12-28', []);
  assert.deepEqual([rows.length, rows[1].state, rows[2].state, rows[3].state, rows[11].ym], [12, 'dicatat', 'siap', 'nanti', '2027-09']);
  assert.equal(rows.reduce((n, r) => n + r.cents, 0), 699000);
});
test('lama pakai diubah: sisa nilai dibagi ke sisa bulan', () => {
  const i = aset({ postedDepreciations: months('2026-05', 7, 80000), usefulLifeMonths: 48 });
  assert.deepEqual([i.value, nextShare(i)], [2320000, Math.round(2320000 / 41)]);
  assert.match(planProblem(i.value, 0, 7, 7), /lebih dari 7 bulan/);
  assert.match(planProblem(i.value, 2320000, 48, 7), /lebih kecil/);
  assert.match(planProblem(5, 0, 36, 0), /terlalu kecil/);
  assert.equal(planProblem(i.value, 100000, 48, 7), '');
});
test('dijual: bulan sebelumnya dicatat dulu, bulan jual tidak dibebankan', () => {
  const i = aset({ postedDepreciations: months('2026-05', 5, 80000) }), r = release(i, '2026-12-30', 2000000, []);
  assert.deepEqual([r.before.map((d) => d.ym), r.value, r.diff, r.problem], [['2026-10', '2026-11'], 2320000, -320000, '']);
  assert.deepEqual(release(i, '2026-12-05', 0, ['2026-10', '2026-11']).before.map((d) => d.day), ['2026-12-05', '2026-12-05']);
  assert.match(release(aset({ postedDepreciations: months('2026-05', 7, 80000) }), '2026-10-05', 0, []).problem, /November 2026 sudah dicatat/);
  assert.match(release(i, '2026-05-01', 0, []).problem, /lebih awal/);
  assert.equal(release(aset({ postedDepreciations: months('2026-05', 7, 80000) }), '2026-11-29', 0, []).problem, '');
});
test('selesai: langganan habis, aset habis disusutkan tetap dipakai', () => {
  assert.equal(isDone(claude({ postings: months('2025-10', 12, 58250) })), true);
  const old = aset({ usefulLifeMonths: 3, acquisitionValue: 300, postedDepreciations: months('2026-05', 3, 100) });
  assert.deepEqual([isDone(old), old.value, nextShare(old), duesOf(old, '2026-12-28', []).length], [false, 0, 0, 0]);
  assert.equal(isDone(aset({ ended: { paid: true, day: '2026-11-15', got: 5, kas: 'ntd', value: 5, journalId: 'x' } })), true);
});
test('keterangan waktu tidak ada yang perlu dicatat', () => {
  assert.equal(idleText([claude()], '2026-12-26'), 'Sudah dicatat sampai November 2026. Desember bisa dicatat mulai 28 Des.');
  assert.equal(idleText([claude({ postings: months('2026-10', 3, 58250) })], '2026-12-29'), 'Sudah dicatat sampai Desember 2026. Januari 2027 bisa dicatat mulai 28 Jan 2027.');
  assert.equal(idleText([claude({ postings: months('2025-10', 12, 58250) })], '2026-12-29'), 'Sudah dicatat sampai September 2026.');
  assert.equal(idleText([], '2026-12-29'), '');
});
test('bulan siap catat', () => { assert.deepEqual([readyMonth('2026-12-26'), readyMonth('2026-12-28'), readyMonth('2027-01-05')], ['2026-11', '2026-12', '2026-12']); });
if (failed) { console.log(`${failed} gagal`); process.exit(1); }
