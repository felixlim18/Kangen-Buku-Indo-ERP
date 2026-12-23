// Uji hitungan Accounting Suite (murni, tanpa Firestore).
// Jalankan: npx tsx scripts/test-accounting.ts
import assert from 'node:assert/strict';
import { books, equityMonths, overdrawn, statements, type Statements } from '../src/lib/accounting';
import { allocate, debtList, isUnpaidPo, loanDebt, needed, unlisted } from '../src/lib/debts';
import { bookDay, dueMonths, records, staffList, yearMonths } from '../src/lib/payroll';

let failed = 0;
const test = (name: string, fn: () => void) => { try { fn(); console.log(`✓ ${name}`); } catch (e: any) { failed++; console.log(`✗ ${name}\n  ${e.message}`); } };
const at = (d: string) => ({ seconds: new Date(`${d}T12:00:00`).getTime() / 1000 });
const today = '2026-12-24';
const acc = (code: string, name: string, type: string, subType = '', x: any = {}): any => ({ id: code, code, name, type, subType, ...x });
const coa = [
  acc('1101', 'Cash NTD', 'Assets', 'Aset Lancar', { systemKey: 'cash_ntd' }), acc('1102', 'Cash Rupiah', 'Assets', 'Aset Lancar', { systemKey: 'cash_rupiah' }), acc('1110', 'Piutang Usaha', 'Assets'), acc('1120', 'Freight In', 'Assets'),
  acc('1201', 'Persediaan', 'Assets'), acc('1202', 'Persediaan dikirim', 'Assets'), acc('2100', 'Utang Usaha', 'Liabilities'), acc('2110', 'Pendapatan Diterima di Muka', 'Liabilities'),
  acc('3100', 'Modal Awal', 'Equity', '', { accountRole: 'modal_awal' }), acc('3101', 'Setoran Modal', 'Equity', '', { accountRole: 'setoran_modal' }), acc('3102', 'Prive', 'Equity', '', { accountRole: 'prive' }),
  acc('4100', 'Penjualan', 'Revenue', 'Pendapatan Usaha'), acc('4104', 'Lain-lain', 'Revenue', 'Pendapatan Lain-lain'), acc('4210', 'Selisih Kurs', 'Revenue'), acc('5100', 'HPP', 'Expenses', 'Harga Pokok Penjualan'), acc('5120', 'Beban Gaji', 'Expenses'), acc('5300', 'Beban Iklan', 'Expenses'), acc('5330', 'Biaya Platform', 'Expenses'),
];
let n = 0;
/** ['1101', 500] debit NT$ 500; ['1102', -100, 56000] kredit NT$ 100 = Rp 56.000 */
const ju = (day: string, refType: string, lines: [string, number, number?][], x: any = {}): any => ({
  id: `JU${++n}`, date: at(day), refType, refId: `ref${n}`, description: refType, ...x,
  lines: lines.map(([accountCode, v, idr]) => ({ accountCode, account: accountCode, debit: v > 0 ? v * 100 : 0, credit: v < 0 ? -v * 100 : 0, ...(idr ? { originalCurrency: 'IDR', originalDebitIDR: v > 0 ? idr : 0, originalCreditIDR: v < 0 ? idr : 0 } : {}) })),
});
const journals = [
  ju('2026-10-10', 'setoran_modal', [['1101', 5000], ['3101', -5000]], { refId: 'st1' }),
  ju('2026-10-12', 'payroll', [['5120', 200], ['1102', -200, 112000]]),
  ju('2026-10-12', 'Expenses', [['5300', 100], ['1101', -100]]),
  ju('2026-11-03', 'loan_disbursement', [['1102', 10000, 5600000], ['2100', -10000, 5600000]], { refId: 'L1' }),
  ju('2026-11-05', 'purchase_order', [['1201', 4000], ['1102', -4000, 2240000]]),
  ju('2026-11-20', 'sales_order_completed', [['1101', 3000], ['4100', -3000]]), ju('2026-11-20', 'sales_order_completed', [['5100', 1200], ['1201', -1200]]),
  ju('2026-12-02', 'loan_disbursement', [['1101', 2000], ['2100', -2000]], { refId: 'L2' }),
  ju('2026-12-03', 'loan_disbursement', [['1101', 700], ['2100', -700]], { refId: 'L3' }),
  ju('2026-12-04', 'purchase_order', [['1201', 500], ['2100', -500]], { refId: 'PO1' }),
  ju('2026-12-05', 'loan_payment', [['2100', 1000, 560000], ['4210', -20], ['1101', -980]], { refId: 'L1' }),
  ju('2026-12-10', 'sales_order_completed', [['1101', 2000], ['4100', -2000]], { description: 'Order S261210001 selesai' }), ju('2026-12-10', 'sales_order_completed', [['5100', 800], ['1201', -800]]),
  ju('2026-12-11', 'prive', [['3102', 3000], ['1101', -3000]], { refId: 'pv1' }),
  ju('2026-12-12', 'Revaluasi Kurs', [['1102', 50], ['4210', -50]]),
  ju('2026-12-13', 'freight', [['1120', 60], ['1101', -60]]),
];
const who = (id: string) => ({ L1: 'Felix', L2: 'Felix Salim', L3: 'Budi' } as Record<string, string>)[id];
const b = books(journals, coa), st = statements({ b, ym: '2026-12', today, loanWho: who });
const row = (s: Statements, k: 'lr' | 'nr' | 'ks', id: string) => s[k].sections.flatMap((x) => x.rows).find((r) => r.id === id);
const sum = (s: Statements, k: 'lr' | 'nr' | 'ks', t: string) => s[k].sections.flatMap((x) => x.sums).find((r) => r.t === t);

test('laba rugi: susunan, pembanding, dan beban yang belum dicatat', () => {
  assert.deepEqual([st.lr.total.a, st.lr.total.b], [127000, 180000]);
  assert.deepEqual([sum(st, 'lr', 'Laba kotor')!.a, sum(st, 'lr', 'Laba usaha')!.a], [120000, 120000]);
  assert.equal(row(st, 'lr', 'pl-4210')!.a, 7000);
  assert.deepEqual([row(st, 'lr', 'pl-5120')!.missA, row(st, 'lr', 'pl-5300')!.missA, row(st, 'lr', 'pl-5120')!.missB], [true, true, true]);
  assert.match(st.lr.note, /Beban gaji dan beban iklan belum dicatat/);
  const no = statements({ b, ym: '2026-12', today, loanWho: who, noAds: ['2026-12'] });
  assert.equal(!!row(no, 'lr', 'pl-5300')!.missA, false);
});
test('neraca: aset sama dengan liabilitas ditambah ekuitas, utang dipecah menurut pemiliknya', () => {
  for (const ym of ['2026-10', '2026-11', '2026-12']) {
    const s = statements({ b, ym, today, loanWho: who }), a = sum(s, 'nr', 'Total aset')!, l = sum(s, 'nr', 'Total liabilitas dan ekuitas')!;
    assert.deepEqual([a.a, a.b], [l.a, l.b], ym);
  }
  assert.deepEqual(['nr-uf', 'nr-uo', 'nr-up'].map((i) => row(st, 'nr', i)!.a), [1100000, 70000, 50000]);
  assert.equal(row(st, 'nr', 'nr-uf')!.items!().reduce((t, i) => t + i.cents, 0), 1100000);
  assert.equal(row(st, 'nr', 'nr-pv')!.a, -300000);
  assert.match(st.nr.note, /prive NT\$ 3,000 lebih besar/);
});
test('ekuitas: baris-barisnya berjumlah sama dengan totalnya', () => {
  const s3 = st.nr.sections.find((s) => s.id === 'nr3')!;
  assert.equal(s3.rows.reduce((t, r) => t + r.a, 0), sum(st, 'nr', 'Total ekuitas')!.a);
  assert.equal(s3.rows.reduce((t, r) => t + r.b, 0), sum(st, 'nr', 'Total ekuitas')!.b);
});
test('arus kas: pinjaman bukan penerimaan pelanggan, saldo akhir cocok', () => {
  assert.deepEqual(['jual', 'pinjamIn', 'pinjamOut', 'prive', 'angkut', 'kurs'].map((i) => row(st, 'ks', `ks-${i}`)!.a), [200000, 270000, -98000, -300000, -6000, 5000]);
  assert.equal(row(st, 'ks', 'ks-beli')!.b, -400000);
  const ks4 = st.ks.sections.find((s) => s.id === 'ks4')!;
  assert.deepEqual([ks4.rows.reduce((t, r) => t + r.a, 0), ks4.rows.reduce((t, r) => t + r.b, 0)], [st.ks.total.a, st.ks.total.b]);
  assert.equal(row(st, 'ks', 'ks-jual')!.items!()[0].t, 'Order S261210001');
});
test('jurnal yang tidak seimbang disebut nomornya', () => {
  assert.deepEqual(st.broken, []);
  const bad = ju('2026-12-20', 'Manual', [['1101', 10], ['4100', -9]]);
  assert.deepEqual(statements({ b: books([...journals, bad], coa), ym: '2026-12', today, loanWho: who }).broken, [bad.id]);
});
test('modal per bulan', () => {
  const m = equityMonths(b, today, [{ id: 'pv1', currency: 'NTD', amount: 3000, description: 'Belanja' }], [{ id: 'st1', currency: 'IDR', amount: 2800000, fxRateUsed: 1 / 560 }]);
  assert.deepEqual(m.map((x) => x.ym), ['2026-12', '2026-11', '2026-10']);
  assert.deepEqual([m[0].start, m[0].laba, m[0].prive, m[0].end], [650000, 127000, 300000, 477000]);
  assert.equal(m[0].end, sum(st, 'nr', 'Total ekuitas')!.a);
  assert.deepEqual([m[0].items[0].note, m[2].items[0].kas, m[2].items[0].idr, Math.round(m[2].items[0].rate)], ['Belanja', 'idr', 2800000, 560]);
  assert.equal(overdrawn(m), null);
  assert.equal(overdrawn(m.slice(0, 1))!.prive, 300000);
});

const L1 = { id: 'L1', loanCode: 'PY1', creditorName: 'Felix', amountNTD: 1000000, amountIDR: 5600000, amountPaid: 100000, paymentStatus: 'partial', loanDate: at('2026-11-03') };
const L2 = { id: 'L2', loanCode: 'PY2', creditorName: 'Felix', amountNTD: 200000, amountIDR: 0, amountPaid: 0, paymentStatus: 'unpaid', loanDate: at('2026-12-02') };
test('utang: Rupiah yang tersisa, pembayaran dari jurnal, dan PO yang memang belum dibayar', () => {
  const list = debtList([L2, L1], [{ id: 'PO1', purchasePriceNTD: 50000, status: 'ordered', purchaseDate: at('2026-12-04') }, { id: 'PO2', purchasePriceNTD: 50000, paymentStatus: 'paid' }], b);
  assert.deepEqual(list.map((d) => [d.id, d.cur, d.left, d.leftIdr]), [['L1', 'idr', 900000, 5040000], ['L2', 'ntd', 200000, 0], ['PO1', 'ntd', 50000, 0]]);
  assert.deepEqual([list[0].pays.length, list[0].pays[0].kas, list[0].pays[0].cash, list[0].pays[0].idr, unlisted(list[0])], [1, 'ntd', 98000, 560000, 0]);
  assert.equal(isUnpaidPo({ purchasePriceNTD: 100, status: 'cancelled' }), false);
  assert.equal(loanDebt({ ...L1, amountPaidIDR: 560050 }).leftIdr, 5039950, 'Rupiah yang tersimpan dipakai');
  assert.equal(loanDebt({ ...L1, amountPaidIDR: 100 }).leftIdr, 5040000, 'yang jauh meleset diabaikan');
});
const d1 = loanDebt(L1), d2 = loanDebt(L2), d3 = loanDebt({ ...L1, id: 'L4', amountNTD: 100000, amountIDR: 550000, amountPaid: 0 });
test('bayar Rupiah dari Kas Rupiah: selisih kurs dari kurs hari ini', () => {
  const p = allocate([d1], { kas: 'idr', amount: 5040000, rate: 600 });
  assert.deepEqual([p.parts[0].done, p.cut, p.cashCents, p.fx, p.over], [true, 900000, 840000, 60000, 0]);
  const half = allocate([d1], { kas: 'idr', amount: 2520000, rate: 560 });
  assert.deepEqual([half.parts[0].done, half.parts[0].cutIdr, half.cut, half.fx], [false, 2520000, 450000, 0]);
});
test('bayar Rupiah dari Kas NT$, dan sebaliknya', () => {
  const p = allocate([d1], { kas: 'ntd', amount: 4500, rate: 560 });
  assert.deepEqual([p.parts[0].cutIdr, p.cut, p.fx], [2520000, 450000, 0]);
  const q = allocate([d2], { kas: 'idr', amount: 1120000, rate: 560 });
  assert.deepEqual([q.parts[0].done, q.cut, q.fx], [true, 200000, 0]);
  const near = allocate([d1], { kas: 'ntd', amount: 8999.5, rate: 560 });
  assert.deepEqual([near.parts[0].done, near.cut, near.fx, near.over], [true, 900000, 50, 0]);
});
test('beberapa pinjaman, terlama dulu; kelebihan disebut', () => {
  const p = allocate([d1, d3], { kas: 'idr', amount: 5140000, rate: 560 });
  assert.deepEqual(p.parts.map((x) => [x.debt.id, x.done, x.cash]), [['L1', true, 5040000], ['L4', false, 100000]]);
  assert.equal(allocate([d2], { kas: 'ntd', amount: 2500, rate: 0 }).over, 50000);
  assert.equal(allocate([d1], { kas: 'ntd', amount: 100, rate: 0 }).parts.length, 0, 'tanpa kurs tidak dibagi');
  assert.deepEqual([needed([d1, d3], 'idr', 560), needed([d1], 'ntd', 560), needed([d2], 'idr', 560)], [5590000, 9000, 1120000]);
  assert.deepEqual(allocate([d1, d3], { kas: 'ntd', amount: 9000.57, rate: 571 }).parts.reduce((n, p) => n + p.cutIdr, 0), Math.round(9000.57 * 571), 'pembulatan tidak menyisakan Rp 1');
  const all = allocate([d1, d3], { kas: 'ntd', amount: needed([d1, d3], 'ntd', 571), rate: 571 });
  assert.ok(all.parts.every((x) => x.done) && all.over === 0, 'jumlah yang disarankan melunasi semuanya');
});

const pay = (period: string, amount: number, x: any = {}) => ({ id: `p${period}`, payee: 'Karyawan', period, currency: 'IDR', amount, amountNTD: 184000, paidAt: at(`${period}-28`), ...x });
test('gaji: karyawan dari catatan lama, bulan yang belum dibayar', () => {
  const docs = [pay('2026-07', 1038333), pay('2026-08', 1038333), pay('2026-09', 1038336)], s = staffList(docs), r = records(docs);
  assert.deepEqual(s, [{ name: 'Karyawan', cur: 'idr', amount: 1038333, from: '2026-07', until: '' }]);
  assert.deepEqual(yearMonths(s[0], r, 2026, today).map((m) => m.state), [...Array(6).fill('off'), 'paid', 'paid', 'paid', 'due', 'due', 'now']);
  assert.deepEqual(dueMonths(s, r, today).map((d) => d.ym), ['2026-10', '2026-11']);
  assert.deepEqual(dueMonths([{ ...s[0], until: '2026-10' }], r, today).map((d) => d.ym), ['2026-10']);
  assert.deepEqual([bookDay('2026-11', today), bookDay('2026-12', today)], ['2026-11-30', today]);
  assert.equal(records([{ id: 'config_karyawan', karyawan: [] }]).length, 0);
  assert.deepEqual(staffList([{ id: 'config_karyawan', karyawan: [] }, ...docs]), []);
});
if (failed) { console.log(`\n${failed} gagal`); process.exit(1); }
console.log('\nSemua lolos');
