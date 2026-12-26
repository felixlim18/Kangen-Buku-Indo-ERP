// Uji hitungan Double Entry (murni, tanpa Firestore).
// Jalankan: npx tsx scripts/test-double-entry.ts
import assert from 'node:assert/strict';
import { accountName, books } from '../src/lib/accounting';
import { accountProblem, canDelete, chartOf, checksOf, closeMonths, draftFrom, draftProblem, draftReadyText, finder, fxLines, gapOf, isManual, kindFor, lastClosed, ledgerOf, linesFrom, monthsOf, nextCode, nextToClose, oddAssets, rupiahOf, sourceOf, sumOf, type Draft } from '../src/lib/double-entry';

let failed = 0;
const test = (name: string, fn: () => void) => { try { fn(); console.log(`✓ ${name}`); } catch (e: any) { failed++; console.log(`✗ ${name}\n  ${e.message}`); } };
const COA: any[] = [
  ['1101', 'Cash: NTD', 'Assets', 'Aset Lancar', { systemKey: 'cash_ntd' }], ['1102', 'Cash: Rupiah', 'Assets', 'Aset Lancar', { systemKey: 'cash_idr' }], ['1110', 'Piutang Usaha', 'Assets', 'Aset Lancar'], ['1200', 'Inventory', 'Assets', 'Aset Persediaan'], ['1201', 'Inventory On Hand', 'Assets', 'Aset Persediaan', { parentAccount: '1200 - Inventory' }],
  ['1311', 'Akumulasi Penyusutan - Peralatan', 'Assets', 'Aset Tidak Lancar'], ['2100', 'Utang Usaha', 'Liabilities', 'Kewajiban Lancar'], ['3101', 'Setoran Modal Tambahan', 'Equity', 'Ekuitas Pemilik', { accountRole: 'setoran_modal' }], ['3102', 'Prive', 'Equity', 'Ekuitas Pemilik', { accountRole: 'prive' }],
  ['4100', 'Revenue', 'Revenue', 'Pendapatan Usaha'], ['4210', 'Laba/Rugi Selisih Kurs', 'Revenue', 'Pendapatan Lainnya'], ['5120', 'Beban Gaji', 'Expenses', 'Biaya Penggajian'], ['5300', 'Beban Iklan', 'Expenses', 'Beban Operasional'], ['5500', 'Beban Lain-lain', 'Expenses', 'Biaya Umum dan Administrasi'], ['5350', 'Beban Sewa', 'Expenses', 'Beban Operasional'],
].map(([code, name, type, subType, x]: any) => ({ id: `id${code}`, code, name, type, subType, isActive: true, ...x }));
/** [akun, sen NT$ (minus = kredit), Rupiah] */
const ju = (id: string, date: string, description: string, refType: string, lines: [string, number, number?][], x: any = {}) => ({
  id, date, description, refType, refId: '', ...x, lines: lines.map(([c, v, idr]) => ({ accountCode: c, account: c, debit: Math.max(0, v), credit: Math.max(0, -v), ...(idr ? { originalCurrency: 'IDR', originalDebitIDR: v > 0 ? idr : 0, originalCreditIDR: v < 0 ? idr : 0 } : {}) })),
});
const J = [
  ju('J1', '2026-10-02', 'Setoran Modal Tambahan', 'setoran_modal', [['1101', 10000000], ['3101', -10000000]]),
  ju('J2', '2026-10-05', 'Penyelesaian Pesanan S261005001', 'sales_order_completed', [['1101', 50000], ['4100', -50000]]),
  ju('J3', '2026-10-28', 'Gaji Karyawan', 'payroll', [['5120', 200000], ['1101', -200000]]),
  ju('J4', '2026-11-03', 'Pembelian PO261103001', 'purchase_order', [['1201', 123456], ['1102', -123456, 693823]]),
  ju('J5', '2026-11-03', 'Biaya admin bank', 'Manual', [['5500', 320], ['1101', -320]]),
  ju('J6', '2026-12-10', 'Prive Pemilik', 'prive', [['3102', 4000000], ['1101', -4000000]]),
  ju('J7', '2026-12-31', 'Susulan', 'Manual', [['5500', 100], ['1101', -100]]),
  ju('J8', '2027-01-01', 'Pembalik revaluasi kurs', 'Auto-Reversal Kurs', [['1102', 500], ['4210', -500]]),
];
const T = '2026-12-23', b = books(J, COA);
const entry = (j: any) => books([j], COA).entries[0];

test('saldo per akhir bulan, dihitung sejak pembukuan dimulai', () => {
  const dec = chartOf(b, '2026-12', T), nov = chartOf(b, '2026-11', T), v = (c: typeof dec, code: string) => c.byCode.get(code)!.end;
  assert.equal(dec.to, '2026-12-23'); assert.equal(nov.to, '2026-11-30');
  assert.deepEqual([v(dec, '1101'), v(dec, '3102'), v(dec, '4100'), v(dec, '5500')], [10000000 + 50000 - 200000 - 320 - 4000000, -4000000, 50000, 320]);
  assert.equal(v(nov, '1101'), dec.byCode.get('1101')!.prev);
  assert.equal(dec.debit, dec.credit); assert.equal(nov.debit, nov.credit);
});
test('tahun berikutnya: saldo lama tidak hilang', () => {
  const c = chartOf(b, '2027-02', '2027-02-10');
  assert.equal(c.byCode.get('3101')!.end, 10000000); assert.equal(c.debit, c.credit); assert.equal(c.byCode.get('4100')!.end, 50000);
});
test('kas minus ketahuan, prive dan akumulasi penyusutan tidak', () => {
  const c = chartOf(b, '2026-11', T);
  assert.deepEqual(oddAssets(b, c).map((x) => [x.a.code, x.cash, x.a.end]), [['1102', true, -123456]]);
  assert.equal(chartOf(b, '2026-12', T).byCode.get('3102')!.odd, false);
  const x = books([ju('A', '2026-11-01', 'Penyusutan', 'asset_monthly', [['5500', 100000], ['1311', -100000]])], COA);
  assert.deepEqual(oddAssets(x, chartOf(x, '2026-11', T)), []);
});
test('jumlah kelompok dan persamaan akuntansi', () => {
  const c = chartOf(b, '2026-12', T), s = (side: string) => sumOf(c.list.filter((a) => a.side === side));
  assert.equal(s('Assets'), s('Liabilities') + s('Equity') + s('Revenue') - s('Expenses'));
});
test('akun yang hanya ada di jurnal tetap ikut dihitung', () => {
  const x = books([ju('A', '2026-11-01', 'x', 'System', [['9999', 100], ['1101', -100]])], COA), c = chartOf(x, '2026-11', T);
  assert.equal(c.debit, c.credit); assert.equal(c.byCode.get('9999')!.name, 'Akun 9999'); assert.equal(c.byCode.get('9999')!.doc, undefined);
});
test('nama akun: istilah baku, lalu nama yang diganti', () => {
  assert.equal(accountName(b, '4100'), 'Pendapatan penjualan'); assert.equal(accountName(b, '5350'), 'Beban Sewa');
  assert.equal(accountName(books(J, COA.map((a) => (a.code === '4100' ? { ...a, label: 'Omzet' } : a))), '4100'), 'Omzet');
});
test('akun: induk lama terbaca, kode dan nama diperiksa', () => {
  const c = chartOf(b, '2026-12', T), d = { name: 'Beban kurir', side: 'Expenses' as const, code: '5360', kind: 'Beban Operasional', parent: '' };
  assert.equal(c.byCode.get('1201')!.parent, '1200'); assert.deepEqual(c.byCode.get('1200')!.children, ['1201']);
  assert.equal(nextCode(c, 'Expenses', 'Beban Operasional'), '5360'); assert.equal(nextCode(c, 'Assets', 'Aset Lancar'), '1140');
  assert.equal(accountProblem(c, d), '');
  assert.match(accountProblem(c, { ...d, code: '5350' }), /sudah dipakai/); assert.match(accountProblem(c, { ...d, code: '1140' }), /diawali angka 5 atau 6/);
  assert.match(accountProblem(c, { ...d, code: '53' }), /4 angka/); assert.match(accountProblem(c, { ...d, name: ' beban SEWA ' }), /akun 5350/); assert.match(accountProblem(c, { ...d, name: '' }), /nama/);
  assert.equal(accountProblem(c, { ...d, name: 'Beban Sewa', code: '5350' }, c.byCode.get('5350')), '');
  assert.deepEqual([canDelete(c.byCode.get('5350')!), canDelete(c.byCode.get('1200')!), canDelete(c.byCode.get('5500')!)], [true, false, false]);
  assert.equal(kindFor('Revenue', 'Pendapatan Lainnya'), 'Pendapatan Lain-lain'); assert.equal(kindFor('Expenses', 'Harga Pokok Penjualan (HPP)'), 'Harga Pokok Penjualan');
});
test('buku besar satu akun: saldo berjalan dan jumlahnya', () => {
  const l = ledgerOf(b, '1101', '2026-10', T);
  assert.deepEqual([l.open, l.debit, l.credit, l.end], [0, 10050000, 200000, 9850000]); assert.deepEqual(l.rows.map((r) => [r.e.id, r.balance]), [['J3', 9850000], ['J2', 10050000], ['J1', 10000000]]);
  const p = ledgerOf(b, '3102', '2026-12', T); assert.deepEqual([p.open, p.debit, p.end, p.rows[0].move], [0, 4000000, -4000000, -4000000]);
  assert.equal(ledgerOf(b, '1101', '2026-11', T).open, l.end); assert.equal(ledgerOf(b, '1101', '2026-12', T).end, chartOf(b, '2026-12', T).byCode.get('1101')!.end);
});
test('asal jurnal dan tombolnya', () => {
  const s = (id: string) => sourceOf(b.entries.find((e) => e.id === id)!);
  assert.deepEqual(s('J2'), { cat: 'jual', from: 'Sales Orders', go: { tab: 'sales', label: 'Buka order', hint: ['search_sales_order_filter', 'S261005001'] } });
  assert.deepEqual(s('J4').go, { tab: 'purchases', label: 'Buka PO', hint: ['search_po_filter', 'PO261103001'] });
  assert.equal(s('J5').cat, 'manual'); assert.equal(s('J6').go!.tab, 'modal'); assert.equal(s('J3').go!.tab, 'gaji'); assert.equal(s('J8').go!.tab, 'bank-kas');
  const of = (refType: string, title: string, lines: [string, number][], x = {}) => sourceOf(entry(ju('X', '2026-11-01', title, refType, lines, x)));
  assert.equal(of('System', 'FI26110101 - Pembayaran Freight-in', [['1120', 1], ['1101', -1]], { freightCode: 'FI26110101' }).go!.hint![1], 'FI26110101');
  assert.equal(of('System', 'Barang rusak', [['5500', 1], ['1201', -1]]).go!.tab, 'inventory'); assert.equal(of('Expenses', 'AD26110101 - Meta', [['5300', 1], ['1101', -1]]).go!.tab, 'iklan');
  assert.equal(of('Expenses', 'Pembelian kardus', [['1130', 1], ['1101', -1]]).go!.tab, 'perlengkapan'); assert.equal(of('asset_monthly', 'AT1', [['5201', 1], ['1311', -1]]).go!.tab, 'fixed-assets'); assert.equal(of('loan_payment', 'x', [['2100', 1], ['1101', -1]]).go!.tab, 'utang');
  assert.equal(of('System', 'Revaluasi', [['1102', 1], ['4210', -1]], { isFxRevaluation: true }).go!.tab, 'closing');
});
test('jurnal otomatis yang pernah diubah di layar lama tetap tidak bisa diubah di sini', () => {
  assert.equal(isManual(entry(ju('X', '2026-11-01', 'x', 'Manual', [['5500', 1], ['1101', -1]], { isAuto: true }))), false);
  assert.equal(isManual(entry(ju('X', '2026-11-01', 'x', 'Manual', [['5500', 1], ['1101', -1]]))), true);
});
test('cari: order, nomor, akun, dan jumlah dengan sen', () => {
  const hit = (q: string) => b.entries.filter(finder(b, q)).map((e) => e.id);
  assert.deepEqual(hit('#S261005001'), ['J2']); assert.deepEqual(hit('1,234.56'), ['J4']); assert.deepEqual(hit('1234'), ['J4']); assert.deepEqual(hit('3.2'), ['J5']); assert.deepEqual(hit('beban gaji'), ['J3']); assert.deepEqual(hit('j6'), ['J6']); assert.equal(hit('').length, J.length);
});
test('Rupiah jurnal campuran: hanya baris Rupiahnya yang dihitung', () => {
  const r = rupiahOf(b.entries.find((e) => e.id === 'J4')!)!; assert.equal(r.idr, 693823); assert.equal(Math.round(r.rate), 562);
  assert.equal(rupiahOf(b.entries.find((e) => e.id === 'J2')!), null);
});
test('daftar bulan: bulan depan hanya kalau diminta dan ada jurnalnya', () => {
  assert.deepEqual(monthsOf(b, T).map((m) => m[0]), ['2026-12', '2026-11', '2026-10']); assert.equal(monthsOf(b, T, true)[0][0], '2027-01'); assert.deepEqual(monthsOf(books([], COA), T).map((m) => m[0]), ['2026-12']);
});

const name = (c: string) => accountName(b, c), x = { today: T, closed: ['2026-10'] };
const draft = (p: Partial<Draft> = {}): Draft => ({ title: 'Admin bank', day: '2026-12-20', cur: 'ntd', rate: 0, lines: [{ code: '5500', debit: 1234.56, credit: 0 }, { code: '1101', debit: 0, credit: 1234.56 }], ...p });
const net = (ls: any[]) => ls.reduce((n, l) => n + l.debit - l.credit, 0);
test('jurnal manual: sen tidak hilang', () => {
  assert.equal(draftProblem(draft(), x), null); assert.match(draftReadyText(draft()), /1,234\.56/);
  assert.deepEqual(linesFrom(draft(), name).map((l) => [l.accountCode, l.debit, l.credit]), [['5500', 123456, 0], ['1101', 0, 123456]]);
  assert.equal(gapOf({ cur: 'ntd', lines: [{ code: '1', debit: 0.3, credit: 0 }, { code: '2', debit: 0, credit: 0.1 }, { code: '3', debit: 0, credit: 0.2 }] }), 0);
});
test('jurnal manual: yang ditolak', () => {
  const p = (d: Partial<Draft>, y = {}) => draftProblem(draft(d), { ...x, ...y })?.text || '', L = draft().lines;
  assert.match(p({ day: '2026-10-20' }), /sudah ditutup/); assert.match(p({ day: '2026-12-30' }), /belum lewat/); assert.match(p({ title: ' ' }), /keterangan/);
  assert.match(p({ lines: [L[0], { ...L[1], credit: 1000 }] }), /Kredit masih kurang NT\$ 234\.56/); assert.match(p({ lines: [L[0], { ...L[1], code: '' }] }), /Lengkapi/); assert.match(p({ lines: [] }), /Isi akun/);
  assert.match(p({ cur: 'idr', rate: 560 }), /Kas NT\$ tidak bisa/); assert.match(p({ lines: [L[0], { ...L[1], code: '1102' }] }), /Kas Rupiah dicatat dalam Rupiah/);
  assert.match(p({}, { was: { ...draft(), day: '2026-10-05' } }), /Oktober 2026 sudah ditutup/);
});
test('jurnal Rupiah: tiga baris tetap seimbang sampai ke sen', () => {
  for (const rate of [562, 547.3, 1]) for (const parts of [[100001, 33333, 7], [999, 1, 1], [2500000, 1250000, 333333]]) {
    const d = draft({ cur: 'idr', rate, lines: [...parts.map((v) => ({ code: '5500', debit: v, credit: 0 })), { code: '1102', debit: 0, credit: parts.reduce((n, v) => n + v, 0) }] }), ls = linesFrom(d, name);
    assert.equal(net(ls), 0); assert.equal(ls[3].originalCreditIDR, parts.reduce((n, v) => n + v, 0)); assert.ok(ls.every((l) => Number.isInteger(l.debit) && Number.isInteger(l.credit)));
  }
});
test('jurnal Rupiah lama dibuka dengan kursnya sendiri, dan disimpan tanpa bergeser', () => {
  const old = entry(ju('R', '2026-11-04', 'Gaji lama', 'Manual', [['5120', 185417, 1038333], ['1102', -185417, 1038333]])), was = draftFrom(old);
  assert.equal(was.cur, 'idr'); assert.equal(was.rate, 560);
  const saved = linesFrom({ ...was, title: 'Gaji' }, name, was); assert.deepEqual(saved.map((l) => l.debit - l.credit), [185417, -185417]); assert.equal(saved[1].originalCreditIDR, 1038333);
  assert.equal(draftFrom(entry({ ...old.journal, fxRateUsed: 1 / 550 })).rate.toFixed(4), '550.0000');
});
test('jurnal campuran dibuka dalam NT$ dan Rupiahnya tidak hilang', () => {
  const old = entry(ju('R', '2026-11-04', 'Beli', 'Manual', [['5500', 100000], ['1102', -100000, 560000]])), was = draftFrom(old);
  assert.equal(was.cur, 'ntd'); assert.equal(draftProblem({ ...was, title: 'Lain' }, x), null);
  const same = linesFrom(was, name, was); assert.equal(same[0].originalCurrency, undefined); assert.deepEqual([same[1].credit, same[1].originalCreditIDR], [100000, 560000]);
  const half = linesFrom({ ...was, lines: was.lines.map((l) => ({ ...l, debit: l.debit / 2, credit: l.credit / 2 })) }, name, was); assert.deepEqual([half[1].credit, half[1].originalCreditIDR], [50000, 280000]);
});

test('tutup periode: berurutan, bulan berjalan tidak ikut', () => {
  const m = closeMonths(b, [{ id: '2026-10', status: 'Ditutup' }], T);
  assert.deepEqual(m.map((k) => [k.ym, k.state, k.count]), [['2026-12', 'jalan', 2], ['2026-11', 'buka', 2], ['2026-10', 'tutup', 3]]); assert.equal(nextToClose(m), '2026-11'); assert.equal(lastClosed(m), '2026-10');
  assert.equal(nextToClose(closeMonths(b, [{ id: '2026-10', status: 'Ditutup' }, { id: '2026-11', status: 'Ditutup' }], T)), '');
});
test('pemeriksaan sebelum ditutup', () => {
  const c = checksOf(b, '2026-11', T); assert.deepEqual(c.list.map((k) => [k.ok, k.title]), [[true, 'Semua jurnal seimbang'], [false, 'Kas Rupiah minus'], [false, 'Beban gaji belum dicatat']]);
  assert.match(c.warn, /^Kas Rupiah masih minus, dan beban gaji belum dicatat\./); assert.equal(c.list[1].go!.code, '1102');
  const bad = checksOf(books([...J, ju('B', '2026-11-09', 'x', 'Manual', [['5500', 5], ['1101', -4]])], COA), '2026-11', T); assert.deepEqual(bad.broken, ['B']); assert.equal(bad.list[0].go!.q, 'B');
});
test('penyesuaian kurs: nilai kas dan utang Rupiah disamakan, bulan berikutnya tidak dobel', () => {
  const j = [ju('A', '2026-10-01', 'Pinjam', 'loan_disbursement', [['1102', 1000000, 5000000], ['2100', -1000000, 5000000]]), ju('B', '2026-10-02', 'Beli', 'purchase_order', [['1201', 400000], ['1102', -400000, 2000000]])];
  const r = fxLines(j, '2026-10', 625, name); // kas Rp 3.000.000 = 480.000 sen (buku 600.000), utang Rp 5.000.000 = 800.000 (buku 1.000.000)
  assert.deepEqual(r.lines.map((l) => [l.code, l.debit, l.credit]), [['1102', 0, 120000], ['2100', 200000, 0], ['4210', 0, 80000]]); assert.equal(r.gain, 80000);
  const fx = { ...ju('FX', '2026-10-31', 'fx', 'System', r.lines.map((l) => [l.code, l.debit - l.credit] as [string, number])), isFxRevaluation: true };
  assert.deepEqual(fxLines([...j, fx], '2026-11', 625, name), { lines: [], gain: 0 }); assert.equal(closeMonths(books([...j, fx], COA), [], T).find((m) => m.ym === '2026-10')!.fx, 80000);
  assert.deepEqual(fxLines(j, '2026-10', 0, name), { lines: [], gain: 0 });
});
console.log(failed ? `\n${failed} gagal` : '\nSemua lulus'); process.exit(failed ? 1 : 0);
