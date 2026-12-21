// Uji aturan Penerimaan Transfer (src/lib/transfer-income.ts).
// Jalankan: npx tsx scripts/test-transfer-income.ts
import assert from 'node:assert/strict';
import {
  canDelete, canRefund, fromJournal, fromSalesOrder, gapOf, isBalanced, isOwing, isPaidOpen, leftOf, paymentLine, planReceive, readPaste,
  receiveLines, reverseLines, roundedRp,
} from '../src/lib/transfer-income';

let failed = 0;
const test = (name: string, fn: () => void) => {
  try { fn(); console.log(`✓ ${name}`); } catch (e: any) { failed++; console.log(`✗ ${name}\n  ${e.message}`); }
};
const so = (x: any = {}) => fromSalesOrder({ id: 'a', orderCode: '#S261220003', customerName: 'RINA KUSUMA', paymentMethod: 'Transfer', status: 'draft', totalPrice: 65000, amountPaid: 0, items: [{ bookName: 'Pulang' }], ...x } as any);

test('order: belum bayar, sebagian, lunas, Return, total 0', () => {
  assert.equal(so().name, 'Rina Kusuma');
  assert.equal(isOwing(so()), true);
  assert.equal(isOwing(so({ amountPaid: 50000, paymentStatus: 'partial' })), true);
  assert.equal(leftOf(so({ amountPaid: 50000 })), 15000);
  assert.equal(isOwing(so({ amountPaid: 65000, paymentStatus: 'paid' })), false);
  assert.equal(isPaidOpen(so({ amountPaid: 65000, paymentStatus: 'paid' })), true);
  assert.equal(isPaidOpen(so({ amountPaid: 65000, paymentStatus: 'paid', status: 'completed' })), false);
  assert.equal(isOwing(so({ status: 'returned' })), false);
  assert.equal(isPaidOpen(so({ totalPrice: 0 })), true);
  assert.equal(isOwing(so({ amountPaid: 1000, paymentStatus: 'paid' })), false, 'paymentStatus paid dihormati');
});
test('boleh dikembalikan: bukan Dikirim', () => {
  assert.equal(canRefund(so({ amountPaid: 65000, status: 'packed' })), true);
  assert.equal(canRefund(so({ amountPaid: 65000, status: 'shipped' })), false);
  assert.equal(canRefund(so({ amountPaid: 65000, status: 'returned' })), true);
  assert.equal(canRefund(so()), false);
});
test('NT$ pas: D Kas / K 2110', () => {
  const p = planReceive({ left: 65000, cash: '1101', value: 650, rate: 505 });
  assert.equal(p.kind, 'pas');
  assert.deepEqual(receiveLines(p, '1101').map((l) => [l.accountCode, l.debit, l.credit]), [['1101', 65000, 0], ['2110', 0, 65000]]);
});
test('NT$ kurang: masih ditagih atau anggap lunas ke 5500', () => {
  const a = planReceive({ left: 65000, cash: '1101', value: 620, rate: 505 });
  assert.deepEqual([a.kind, a.mode, a.credited, a.leftAfter, a.gap], ['kurang', 'tagih', 62000, 3000, 0]);
  const b = planReceive({ left: 65000, cash: '1101', value: 620, rate: 505, mode: 'beban' });
  assert.deepEqual([b.credited, b.leftAfter, b.gap], [65000, 0, 3000]);
  const l = receiveLines(b, '1101');
  assert.deepEqual(l.map((x) => [x.accountCode, x.debit, x.credit]), [['1101', 62000, 0], ['5500', 3000, 0], ['2110', 0, 65000]]);
  assert.ok(isBalanced(l));
});
test('NT$ lebih: lunas, lebihnya kredit 5500', () => {
  const p = planReceive({ left: 65000, cash: '1101', value: 700, rate: 505 });
  assert.deepEqual([p.kind, p.credited, p.gap], ['lebih', 65000, -5000]);
  assert.deepEqual(receiveLines(p, '1101').map((x) => [x.accountCode, x.debit, x.credit]), [['1101', 70000, 0], ['2110', 0, 65000], ['5500', 0, 5000]]);
});
test('Rupiah: dibulatkan ke bawah per Rp 5.000, selisih otomatis ke 5500', () => {
  assert.equal(roundedRp(112000, 505), 565000);
  const p = planReceive({ left: 112000, cash: '1102', value: 565000, rate: 505 });
  assert.equal(p.kind, 'bulat');
  assert.equal(p.cashCents, 111881);
  assert.equal(p.gap, 119);
  const l = receiveLines(p, '1102');
  assert.ok(isBalanced(l));
  assert.deepEqual(l.map((x) => [x.accountCode, x.debit, x.credit, x.originalDebitIDR, x.originalCreditIDR]),
    [['1102', 111881, 0, 565000, 0], ['5500', 119, 0, 600, 0], ['2110', 0, 112000, 0, 565600]]);
  // Dibulatkan ke atas juga dianggap pembulatan
  assert.equal(planReceive({ left: 112000, cash: '1102', value: 570000, rate: 505 }).kind, 'bulat');
  // Jauh kurang: pilih
  assert.equal(planReceive({ left: 112000, cash: '1102', value: 500000, rate: 505 }).kind, 'kurang');
});
test('Rupiah kurang, masih ditagih: rupiah 2110 = uang masuk', () => {
  const p = planReceive({ left: 112000, cash: '1102', value: 300000, rate: 505 });
  const l = receiveLines(p, '1102');
  assert.ok(isBalanced(l));
  assert.equal(l.find((x) => x.accountCode === '2110')!.originalCreditIDR, 300000);
});
test('jurnal dibaca balik, pengembalian = kebalikan persis', () => {
  const p = planReceive({ left: 112000, cash: '1102', value: 565000, rate: 505 });
  const j = { refType: 'sales_order_transfer_payment', refId: 'a', date: { seconds: new Date('2026-12-15T12:00:00').getTime() / 1000 }, lines: receiveLines(p, '1102') };
  const pay = fromJournal('JU1', j)!;
  assert.deepEqual([pay.kind, pay.cash, pay.cashCents, pay.credited, pay.rp, pay.date, gapOf(pay)], ['in', '1102', 111881, 112000, 565000, '2026-12-15', 119]);
  const back = reverseLines([j]);
  assert.ok(isBalanced(back));
  assert.deepEqual(back.map((x) => [x.accountCode, x.debit, x.credit]), [['2110', 112000, 0], ['1102', 0, 111881], ['5500', 0, 119]]);
  const out = fromJournal('JU2', { ...j, refType: 'sales_order_transfer_refund', lines: back })!;
  assert.deepEqual([out.kind, out.cashCents, out.credited, out.rp], ['out', 111881, 112000, 565000]);
  assert.match(paymentLine(pay).text, /Rp 565,000 masuk ke Cash Rupiah/);
  assert.match(paymentLine(out).text, /dikembalikan/);
});
test('dua penerimaan digabung jadi satu pengembalian', () => {
  const a = receiveLines(planReceive({ left: 89000, cash: '1101', value: 500, rate: 505 }), '1101');
  const b = receiveLines(planReceive({ left: 39000, cash: '1101', value: 380, rate: 505, mode: 'beban' }), '1101');
  const back = reverseLines([{ lines: a }, { lines: b }]);
  assert.deepEqual(back.map((x) => [x.accountCode, x.debit, x.credit]), [['2110', 89000, 0], ['1101', 0, 88000], ['5500', 0, 1000]]);
});
test('hapus hanya uang masuk yang belum dikembalikan', () => {
  const pay = fromJournal('JU1', { refType: 'sales_order_transfer_payment', refId: 'a', lines: [{ accountCode: '1101', debit: 100 }, { accountCode: '2110', credit: 100 }] })!;
  assert.equal(canDelete(pay, so()), true);
  assert.equal(canDelete({ ...pay, refundedBy: 'JU9' }, so()), false);
  assert.equal(canDelete(pay, so({ status: 'completed' })), false);
});
test('tempel dari Excel', () => {
  const r = readPaste('S261220003\t650\n#s261219005 1,100\nS000\n', [so(), so({ id: 'b', orderCode: '#S261219005' })]);
  assert.deepEqual(r, { hits: [{ id: 'a', value: '650' }, { id: 'b', value: '1,100' }], missing: ['S000'] });
});

if (failed) { console.log(`\n${failed} gagal`); process.exit(1); }
console.log('\nSemua lulus');
