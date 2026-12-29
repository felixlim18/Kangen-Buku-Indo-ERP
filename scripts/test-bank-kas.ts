// Uji aturan Bank & Kas (src/lib/bank-kas.ts).
// Jalankan: npx tsx scripts/test-bank-kas.ts
import assert from 'node:assert/strict';
import {
  balanceAt, calcInput, calendarCells, cashCheck, cashLines, checkRows, daysOf, formatCalc, idrOfLine, kasOfLine, kindOf, lastBankValues, monthKas, revalCalc, revalMonths, shortText, tinyText, toCsv,
} from '../src/lib/bank-kas';

let failed = 0;
const test = (name: string, fn: () => void) => {
  try { fn(); console.log(`✓ ${name}`); } catch (e: any) { failed++; console.log(`✗ ${name}\n  ${e.message}`); }
};
const sec = (d: string) => ({ seconds: new Date(`${d}T12:00:00`).getTime() / 1000 });
const j = (id: string, date: string, lines: any[], x: any = {}) => ({ id, date: sec(date), description: id, lines, ...x });
const ntd = (code: string, debit: number, credit = 0) => ({ accountCode: code, account: code, debit, credit });
const idr = (debit: number, credit: number, rd: number, rc: number) => ({ accountCode: '1102', account: 'Cash: Rupiah', debit, credit, originalCurrency: 'IDR', originalDebitIDR: rd, originalCreditIDR: rc });

const journals = [
  j('J1', '2026-11-03', [ntd('1101', 100000), ntd('3100', 0, 100000)], { refType: 'setoran_modal' }),
  j('J2', '2026-11-10', [idr(20000, 0, 1040000, 0), ntd('1101', 0, 20000)], { refType: 'Transfer Valas' }),
  j('J3', '2026-11-20', [ntd('1203', 10000), idr(0, 10000, 0, 520000)], { refType: 'purchase_order_payment' }),
  // Revaluasi November dan pembaliknya: tidak memindahkan Rupiah
  j('J4', '2026-11-30', [ntd('1102', 0, 300), ntd('4210', 300)], { refType: 'Revaluasi Kurs', refId: '2026-11' }),
  j('J5', '2026-12-01', [ntd('1102', 300), ntd('4210', 0, 300)], { refType: 'Auto-Reversal Kurs', refId: '2026-11' }),
  // Pembalik September tanpa penyesuaian
  j('J6', '2026-10-01', [ntd('1102', 376), ntd('4210', 0, 376)], { refType: 'Auto-Reversal Kurs', refId: '2026-09' }),
  // Jurnal lama tanpa kode akun dan tanpa angka Rupiah
  j('J7', '2026-12-05', [{ account: 'Cash: Rupiah', debit: 5000, credit: 0 }, ntd('4100', 0, 5000)], { refType: 'sales_order_payment', fxRateUsed: 520 }),
  j('J8', '2026-12-30', [ntd('1101', 999), ntd('4100', 0, 999)], { refType: 'sales_order_payment' }),
];
const lines = cashLines(journals, 500);

test('kas dibaca dari kode akun, nama hanya untuk jurnal tanpa kode', () => {
  assert.equal(kasOfLine({ accountCode: '1101', account: 'Cash: Rupiah' }), 'ntd');
  assert.equal(kasOfLine({ accountCode: '1110', account: 'Kas piutang' }), null);
  assert.equal(kasOfLine({ account: 'Cash: Rupiah' }), 'idr');
  assert.equal(kasOfLine({ account: '1101 Cash NTD' }), 'ntd');
  assert.equal(kasOfLine({ account: 'Beban Iklan' }), null);
});

test('Rupiah: angka asli dipakai, nol tetap nol, revaluasi tidak memindahkan Rupiah', () => {
  assert.equal(idrOfLine(idr(0, 100, 0, 52000), {}, 500), -52000);
  assert.equal(idrOfLine({ ...idr(100, 0, 0, 0) }, {}, 500), 0);
  assert.equal(idrOfLine(ntd('1102', 300), { refType: 'Revaluasi Kurs' }, 500), 0);
  assert.equal(idrOfLine(ntd('1102', 300), { refType: 'Auto-Reversal Kurs' }, 500), 0);
  assert.equal(idrOfLine(ntd('1102', 300), { isFxRevaluation: true }, 500), 0);
  // Jurnal lama: dihitung dari kurs jurnalnya, kalau tidak ada dari kurs cadangan
  assert.equal(idrOfLine({ account: 'Cash: Rupiah', debit: 5000, credit: 0 }, { fxRateUsed: 520 }, 500), 26000);
  assert.equal(idrOfLine({ account: 'Cash: Rupiah', debit: 5000, credit: 0 }, {}, 500), 25000);
});

test('jenis transaksi dari refType dan akun lawan', () => {
  assert.equal(kindOf(journals[0]), 'modal');
  assert.equal(kindOf(journals[1]), 'transfer');
  assert.equal(kindOf(journals[2]), 'beli');
  assert.equal(kindOf(journals[3]), 'kurs');
  assert.equal(kindOf(journals[6]), 'jual');
  assert.equal(kindOf(j('x', '2026-12-01', [ntd('1101', 0, 100), ntd('5300', 100)])), 'beban');
});

test('saldo per tanggal: jurnal sesudah tanggal itu tidak ikut', () => {
  assert.deepEqual(balanceAt(lines, 'ntd', '2026-12-21'), { own: 80000, ntdBook: 80000 });
  assert.deepEqual(balanceAt(lines, 'ntd', '2026-12-31'), { own: 80999, ntdBook: 80999 });
  // Rupiah: 1.040.000 - 520.000 + 26.000; nilai NT$: 20000 - 10000 + 376 - 300 + 300 + 5000
  assert.deepEqual(balanceAt(lines, 'idr', '2026-12-21'), { own: 546000, ntdBook: 15376 });
  assert.deepEqual(balanceAt(lines, 'idr', '2026-11-30'), { own: 520000, ntdBook: 10076 });
});

test('ringkasan bulan: revaluasi bukan uang masuk/keluar', () => {
  const d = monthKas(lines, 'idr', '2026-12', '2026-12-21');
  assert.deepEqual({ open: d.open, in: d.in, out: d.out, end: d.end, count: d.count }, { open: 520000, in: 26000, out: 0, end: 546000, count: 1 });
  const n = monthKas(lines, 'ntd', '2026-11', '2026-11-30');
  assert.deepEqual({ in: n.in, out: n.out, end: n.end }, { in: 100000, out: 20000, end: 80000 });
});

test('angka per hari dan kotak kalender mulai Senin', () => {
  const d = daysOf(lines, '2026-11');
  assert.deepEqual(d[10], { n: 2, ntd: -20000, idr: 1040000, idrNtd: 20000 });
  assert.equal(d[30], undefined);
  const cells = calendarCells('2026-12');
  assert.equal(cells.indexOf(1), 1); // 1 Des 2026 hari Selasa
  assert.equal(cells.length % 7, 0);
  assert.equal(cells.filter(Boolean).length, 31);
});

test('status revaluasi per bulan', () => {
  const m = revalMonths(journals, lines, '2026-12-21');
  const by = Object.fromEntries(m.map((x) => [x.ym, x.state]));
  assert.equal(by['2026-08'], undefined); // sebelum ada transaksi Rupiah
  assert.equal(by['2026-09'], 'half'); // pembalik tanpa penyesuaian
  assert.equal(by['2026-10'], 'none');
  assert.equal(by['2026-11'], 'done');
  assert.equal(by['2026-12'], 'wait');
  assert.equal(revalMonths(journals, lines, '2026-12-31').at(-1)!.state, 'todo');
  const sep = m.find((x) => x.ym === '2026-09')!;
  assert.equal(sep.reverse.id, 'J6');
  assert.equal(sep.amount, -376);
});

test('bulan yang belum direvaluasi tapi bulan sesudahnya sudah: tidak perlu lagi', () => {
  const more = [j('J0', '2026-06-02', [idr(100, 0, 52000, 0), ntd('3101', 0, 100)]), ...journals];
  const by = Object.fromEntries(revalMonths(more, cashLines(more, 500), '2026-12-21').map((x) => [x.ym, x.state]));
  assert.equal(by['2026-06'], 'skip');
  assert.equal(by['2026-10'], 'skip');
  assert.equal(by['2026-11'], 'done');
});

test('hitungan revaluasi', () => {
  // 520.000 / 52 = NT$ 10.000 = 1.000.000 sen; buku 10.076 sen
  assert.deepEqual(revalCalc(lines, '2026-11', 52), { idr: 520000, book: 10076, target: 1000000, diff: 989924 });
  const c = revalCalc(lines, '2026-11', 520000 / 100.76);
  assert.equal(c.diff, 0);
});

test('riwayat cocokkan: NT$ tersimpan dalam dolar, dibaca sen; data lama satu rekening', () => {
  const rows = checkRows([
    { id: 'rec-1', reconciliationDate: '2026-10-25', currency: 'NTD', accountCode: '1101', bankName: 'Line Bank', bankAccountId: 'b1', bankStatementBalance: 1234.5, bookBalance: 1200 },
    { id: 'rec-2', reconciliationDate: '2026-11-25', currency: 'IDR', accountCode: '1102', banks: [{ id: 'b2', name: 'BCA', value: 500000 }, { id: 'b3', name: 'Jago', value: 20000 }], bookBalance: 530000, status: 'Discrepancy' },
  ]);
  assert.equal(rows[0].id, 'rec-2');
  assert.deepEqual([rows[0].total, rows[0].diff, rows[0].kas], [520000, -10000, 'idr']);
  assert.deepEqual([rows[1].total, rows[1].book, rows[1].diff, rows[1].kas], [123450, 120000, 3450, 'ntd']);
  const last = lastBankValues(rows, [{ id: 'b1', currency: 'NTD' }, { id: 'b2', currency: 'IDR' }, { id: 'b4', currency: 'NTD', splitBalance: 50, lastSplitUpdate: '2026-09-01' }, { id: 'b5' }]);
  assert.deepEqual(last.b1, { value: 123450, date: '2026-10-25' });
  assert.deepEqual(last.b2, { value: 500000, date: '2026-11-25' });
  assert.deepEqual(last.b4, { value: 5000, date: '2026-09-01' });
  assert.equal(last.b5, undefined);
});

// Kasus 29-30 Des 2026: rekening NTD disimpan satu per satu, lalu Kas Rupiah disamakan dengan jurnal sehari sesudah dicocokkan
const caseBanks = [{ id: 'cash', bankName: 'CASH', currency: 'NTD' }, { id: 'first', bankName: 'First', currency: 'NTD' }, { id: 'post', bankName: 'Post', currency: 'NTD' }, { id: 'jago', bankName: 'Jago', currency: 'IDR' }, { id: 'old', bankName: 'Lama', currency: 'NTD', isActive: false }];
const one = (id: string, bank: string, value: number, currency = 'NTD', date = '2026-12-29') => ({ id, reconciliationDate: date, currency, banks: [{ id: bank, name: bank, value }], bookBalance: 0 });
const caseLines = cashLines([
  j('A', '2026-12-29', [ntd('1101', 10174200), ntd('3100', 0, 10174200)]),
  j('B', '2026-12-29', [idr(2500000, 0, 13587868, 0), ntd('3100', 0, 2500000)]),
  j('C', '2026-12-30', [idr(4966700, 0, 27813193, 0), ntd('1101', 0, 4966700)], { refType: 'Transfer Valas' }),
  j('D', '2026-12-30', [ntd('1130', 90200), ntd('1101', 0, 90200)]),
], 560);
const caseRows = checkRows([one('rec-1', 'jago', 41401061, 'IDR'), one('rec-2', 'first', 21979), one('rec-3', 'cash', 5808), one('rec-4', 'post', 0)]);

test('Selisih kartu: semua rekening dijumlah walau disimpan terpisah, dibanding buku yang tampil', () => {
  const c = cashCheck(caseLines, caseRows, caseBanks, 'ntd', '2026-12-30');
  assert.deepEqual([c.total, c.diff, c.bad, c.since, c.date], [2778700, 2778700 - 5117300, true, 2, '2026-12-29']);
  assert.deepEqual(c.banks.map((b) => b.value), [580800, 2197900, 0]);
});
test('Selisih kartu: jurnal sesudah tanggal cocokkan ikut dihitung', () => {
  const c = cashCheck(caseLines, caseRows, caseBanks, 'idr', '2026-12-30');
  assert.deepEqual([c.diff, c.bad, c.since], [0, false, 1]);
});
test('Selisih kartu: cocok waktu dicek lalu ada transaksi baru = bukan masalah', () => {
  const rows = checkRows([{ id: 'r', reconciliationDate: '2026-12-29', currency: 'NTD', banks: [{ id: 'cash', value: 101742 }, { id: 'first', value: 0 }, { id: 'post', value: 0 }] }]);
  const c = cashCheck(caseLines, rows, caseBanks, 'ntd', '2026-12-30');
  assert.deepEqual([c.diff, c.matched, c.bad, c.since], [5056900, true, false, 2]);
});
test('Selisih kartu: rekening yang belum pernah diisi = belum lengkap, tidak ada selisih', () => {
  const c = cashCheck(caseLines, caseRows.filter((r) => r.id !== 'rec-3'), caseBanks, 'ntd', '2026-12-30');
  assert.deepEqual([c.missing, c.diff, c.bad], [['CASH'], undefined, false]);
  const none = cashCheck(caseLines, [], caseBanks, 'ntd', '2026-12-30');
  assert.deepEqual([none.date, none.diff, none.missing.length], ['', undefined, 3]);
});
test('Selisih kartu: melihat bulan lama tidak memakai saldo rekening sesudahnya; tanggal berbeda dihitung dari yang terlama', () => {
  assert.equal(cashCheck(caseLines, caseRows, caseBanks, 'ntd', '2026-11-30').date, '');
  const rows = [...caseRows.filter((r) => r.id !== 'rec-3'), ...checkRows([one('rec-0', 'cash', 5808, 'NTD', '2026-12-28')])];
  const c = cashCheck(caseLines, rows, caseBanks, 'ntd', '2026-12-30');
  assert.deepEqual([c.date, c.since, c.banks[0].date], ['2026-12-29', 3, '2026-12-28']);
});

test('CSV: BOM, tanda kutip, angka tanpa pemisah ribuan', () => {
  const csv = toCsv(cashLines([j('A', '2026-12-02', [idr(0, 2500, 0, 1300000), ntd('5300', 2500)], { description: 'Iklan "Meta", Desember' })], 500));
  assert.ok(csv.startsWith('\uFEFF'));
  const row = csv.split('\r\n')[1];
  assert.equal(row, '2026-12-02,Kas Rupiah,Iklan & beban,"Iklan ""Meta"", Desember",,A,,25.00,,1300000');
});

test('angka singkat kalender', () => {
  assert.equal(shortText('ntd', 165500), '+NT$ 1,655');
  assert.equal(shortText('idr', -1180000), '-Rp 1,18 jt');
  assert.equal(shortText('idr', 52000), '+Rp 52 rb');
  assert.equal(shortText('ntd', 0), '');
  assert.equal(shortText('ntd', -3800000, true), '-38,000');
  assert.equal(tinyText('ntd', 392100), '+4rb');
  assert.equal(tinyText('ntd', -3833200), '-38rb');
  assert.equal(tinyText('ntd', 36600), '+366');
  assert.equal(tinyText('ntd', 300000), '+3rb');
  assert.equal(tinyText('idr', -1180000), '-1,2jt');
});

test('isian saldo boleh berupa hitungan', () => {
  const ok: [string, number][] = [['7,278', 7278], ['5,000+2,278', 7278], ['100-250', -150], ['2+3*4', 14], ['10-4/2-1', 7], ['-5*2+1', -9], ['5*-3', -15], ['5--3', 8], ['1.5*2', 3], ['.5+1', 1.5], ['0', 0], ['５０００＋２２７８', 7278], ['3×4÷2', 6], [' 5000 + 2278 ', 7278]];
  for (const [s, n] of ok) assert.equal(calcInput(s), n, s);
  for (const s of ['', '-', '5+', '*5', '5/0', '5+*3', '1.2.3', 'abc']) assert.equal(calcInput(s), null, s);
  assert.equal(formatCalc('5000+2278'), '5,000+2,278');
  assert.equal(formatCalc('-1234567'), '-1,234,567');
  assert.equal(formatCalc('5000+'), '5,000+');
});

console.log(failed ? `\n${failed} gagal` : '\nSemua lulus');
process.exit(failed ? 1 : 0);
