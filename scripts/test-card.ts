// Uji hitungan kartu kredit: npx tsx scripts/test-card.ts
import assert from 'node:assert/strict';
import { books, statements } from '../src/lib/accounting';
import { cashLines, kindOf } from '../src/lib/bank-kas';
import { billDebt, billOfPo, byDay, calcBill, cardBook, type CardBill } from '../src/lib/card';
import { debtList, isUnpaidPo } from '../src/lib/debts';
import { adBuy, beban, ongkirPayments } from '../src/lib/expense-list';
import { draftOf } from '../src/lib/purchase-form';

let failed = 0;
const test = (name: string, fn: () => void) => { try { fn(); console.log(`✓ ${name}`); } catch (e: any) { failed++; console.log(`✗ ${name}\n  ${e.stack}`); } };
const L = (accountCode: string, debit: number, credit: number, idr = 0) => ({ accountCode, account: accountCode, debit, credit, ...(idr ? { originalCurrency: 'IDR', originalDebitIDR: debit ? idr : 0, originalCreditIDR: credit ? idr : 0 } : {}) });
const po = (id: string, day: string, cents: number, idr: number) => ({ id, purchaseCode: id.toUpperCase(), bookName: `Buku ${id}`, purchaseDate: day, paymentStatus: 'card', isUnpaid: false, purchasePriceNTD: cents, purchasePriceIDR: idr, amountPaid: 0 });
const order = (n: string, p: any, x: any = {}) => ({ id: n, date: p.purchaseDate, description: 'Pemesanan Barang', refType: 'System', refId: p.purchaseCode, sourceId: p.id, lines: [L('1203', p.purchasePriceNTD, 0, p.purchasePriceIDR), L('2103', 0, p.purchasePriceNTD)], ...x });
const p1 = po('po1', '2026-12-29', 72400, 398127), p2 = po('po2', '2026-12-29', 57000, 313043), p3 = po('po3', '2027-01-16', 17200, 94849);
const ad = { id: 'J4', date: '2027-01-10', description: 'AD1 - Meta Ads', refType: 'Expenses', refId: 'ad_1', lines: [L('5300', 60000, 0), L('2103', 0, 60000)] };
const js: any[] = [order('J1', p1), order('J2', p2), order('J3', p3), ad], pos = [p1, p2, p3];

test('daftar belanja: dari jurnal, per tanggal, jumlahnya sama dengan saldo akun', () => {
  const c = cardBook(books(js, []), pos, []);
  assert.deepEqual([c.owed, c.openCents, c.open.map((i) => i.journalId)], [206600, 206600, ['J1', 'J2', 'J4', 'J3']]);
  assert.deepEqual(byDay(c.open).map((g) => [g.day, g.items.length, g.cents, g.idr]), [['2026-12-29', 2, 129400, 711170], ['2027-01-10', 1, 60000, 0], ['2027-01-16', 1, 17200, 94849]]);
  assert.deepEqual([c.open[0].title, c.open[0].poId, c.open[2].title, c.open[2].poId], ['Buku po1', 'po1', 'AD1 - Meta Ads', '']);
});
test('mencocokkan: contoh yang disetujui (1,920 = 1,294 + 600 + 20 + 6)', () => {
  const items = cardBook(books(js, []), pos, []).open.slice(0, 3), v = { cut: '2027-01-15', due: '2027-02-01', total: 192000, fee: 2000, own: 0, items }, c = calcBill(v);
  assert.deepEqual([c.est, c.gap, c.debt, c.stop, c.wide], [189400, 600, 192000, '', false]);
  assert.equal(Math.round(c.bookRate), 550); assert.ok(c.bankRate < c.bookRate);
  assert.deepEqual([calcBill({ ...v, own: 50000, total: 242000 }).gap, calcBill({ ...v, own: 50000, total: 242000 }).debt], [600, 192000]);
  assert.equal(calcBill({ ...v, total: 210000 }).wide, true);
  assert.match(calcBill({ ...v, due: '2027-01-01' }).stop, /Jatuh temponya/); assert.match(calcBill({ ...v, total: 0 }).stop, /Isi total/); assert.match(calcBill({ ...v, items: [] }).stop, /Centang/); assert.match(calcBill({ ...v, own: 192000 }).stop, /sama atau lebih besar/);
});
test('sesudah masuk tagihan: tidak muncul lagi; refund jadi baris minus', () => {
  const refund = { id: 'J9', date: '2027-01-20', description: 'PO #PO1 Refund Barang', refType: 'System', refId: 'PO1', lines: [L('2103', 10000, 0), L('1203', 0, 10000, 55000)] };
  const done = [order('J1', p1, { cardBill: '2027-01' }), order('J2', p2), refund, { id: 'J5', date: '2027-01-15', description: 'Tagihan', refType: 'card_bill', refId: '2027-01', lines: [L('5500', 2000, 0), L('2103', 0, 2000)] }];
  const bill = { id: '2027-01', cut: '2027-01-15', due: '2027-02-01', total: 74400, own: 0, fee: 2000, est: 72400, gap: 0, journalId: 'J5', items: [{ journalId: 'J1', poId: 'po1', cents: 72400 }], paid: null } as unknown as CardBill;
  const c = cardBook(books(done, []), pos, [bill]);
  assert.deepEqual([c.open.map((i) => [i.journalId, i.cents, i.idr]), c.due.length], [[['J2', 57000, 313043], ['J9', -10000, -55000]], 1]);
  assert.equal(c.owed, c.openCents + billDebt(bill), 'saldo = belum masuk tagihan + tagihan belum dibayar');
  assert.deepEqual([billOfPo([bill], 'po1')?.id, billOfPo([bill], 'po2')], ['2027-01', undefined]);
});
test('PO kartu bukan utang ke penjual, dan kas tidak bergerak waktu membeli', () => {
  assert.equal(isUnpaidPo(p1), false); assert.equal(debtList([], pos, books(js, [])).length, 0); assert.equal(cashLines(js, 550).length, 0);
});
test('laporan: neraca seimbang, bayar tagihan masuk arus kas operasi', () => {
  const pay = { id: 'J8', date: '2027-01-28', description: 'Bayar tagihan', refType: 'card_payment', refId: '2027-01', lines: [L('2103', 72400, 0), L('1101', 0, 72400)] };
  assert.equal(kindOf(pay), 'kartu');
  const s = statements({ b: books([...js, pay], []), ym: '2027-01', today: '2027-01-31', loanWho: () => undefined }), rows = (r: any) => r.sections.flatMap((x: any) => x.rows);
  assert.equal(rows(s.nr).find((r: any) => r.id === 'nr-2103').a, 134200); assert.equal(rows(s.nr).find((r: any) => r.id === 'nr-2103').t, 'Utang kartu kredit');
  assert.deepEqual(rows(s.ks).filter((r: any) => r.a && !/bersih/.test(r.t)).map((r: any) => [r.t, r.a]), [['Pembayaran tagihan kartu kredit', -72400]]);
  assert.deepEqual(s.broken, []);
});
test('biaya: sumber bayar kartu terbaca', () => {
  assert.equal(adBuy({ id: 'a', currency: 'NTD', paidFrom: 'card' }).kas, 'card'); assert.equal(adBuy({ id: 'a', currency: 'IDR' }).kas, 'idr');
  assert.deepEqual([beban({ id: 'b', dibayarViaCode: '2103' }).kas, beban({ id: 'b', dibayarViaCode: '2103' }).account, beban({ id: 'b', dibayarViaCode: '1101' }).kas], ['card', 'Kartu kredit', 'ntd']);
  assert.equal(ongkirPayments([{ id: 'o', status: 'Dibayar', tanggalBayar: '2027-01-02', accountCode: '2103', nominalNTDCents: 6000 }])[0].account, 'Kartu kredit');
});
test('form PO: cara bayar yang tersimpan', () => {
  const pay = (x: any) => draftOf({ ...p1, qty: 1, ...x }, '2026-12-29', 'IDR').payment;
  assert.deepEqual([pay({}), pay({ paymentStatus: 'unpaid' }), pay({ paymentStatus: 'paid', amountPaid: 72400 }), pay({ paymentStatus: 'paid', wasCredit: true, amountPaid: 72400 }), pay({ paymentStatus: 'paid', wasCredit: true }), pay({ paymentStatus: 'partial', amountPaid: 1 })], ['card', 'unpaid', 'paid', 'settled', 'paid', 'settled']);
});
if (failed) process.exit(1);
