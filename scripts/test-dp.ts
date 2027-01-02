// Uji aturan Transfer + COD (src/lib/dp.ts) dan pemakaiannya di penerimaan, antrian, iOPEN, kirim sebagian, dan piutang.
// Jalankan: npx tsx scripts/test-dp.ts
import assert from 'node:assert/strict';
import { codBillOf, dpDigits, dpOf, dpProblem, isUpfrontUnpaid, payMethodText, readDp, splitOnComplete, upfrontLeft, upfrontOf } from '../src/lib/dp';
import { iopenAmount, iopenOrderBlockReason, isIopenOrderCandidate } from '../src/lib/iopen-order';
import { formProblems } from '../src/lib/order-form';
import { applyEntry, compare, fromOrder, leftOf as arLeft } from '../src/lib/receivables';
import { placeAfterPayment } from '../src/lib/sales-queue';
import { mainAction, hasTransferMoney } from '../src/lib/sales-row-view';
import { planSplit } from '../src/lib/split-order';
import { agreedRp, canRefund, fromSalesOrder, isOwing, isPaidOpen, leftOf, planReceive, receiveLines, isBalanced } from '../src/lib/transfer-income';

let failed = 0;
const test = (name: string, fn: () => void) => {
  try { fn(); console.log(`✓ ${name}`); } catch (e: any) { failed++; console.log(`✗ ${name}\n  ${e.message}`); }
};
// Total NT$ 1,000, ditransfer 500, sisanya COD
const so = (x: any = {}): any => ({
  id: 'a', orderCode: '#S270101001', customerName: 'RINA', customerPlatformName: 'rina', phoneNumber: '0912345678', buyerType: 'langsung', paymentMethod: 'COD', dpCents: 50000, status: 'draft',
  subtotal: 100000, totalPrice: 100000, amountPaid: 0, pickupLogistics: '7-Eleven', pickupDetails: '123456', platformOrder: 'Iopen Mall',
  items: [{ bookId: 'b1', bookName: 'Pulang', qty: 1, unitPrice: 60000, lineTotal: 60000 }, { bookId: 'b2', bookName: 'Pergi', qty: 1, unitPrice: 40000, lineTotal: 40000 }], ...x,
});
const paid = { amountPaid: 50000, paymentStatus: 'partial' };

test('bagian transfer dan sisa COD', () => {
  assert.equal(dpOf(so()), 50000);
  assert.equal(codBillOf(so()), 50000);
  assert.equal(codBillOf(so({ totalPrice: 96200, platformFee: 3800 })), 50000, 'biaya platform ditanggung toko');
  assert.equal(dpOf(so({ paymentMethod: 'Transfer' })), 0);
  assert.equal(upfrontOf(so({ paymentMethod: 'Transfer' })), 100000);
  assert.equal(upfrontOf(so({ dpCents: 0 })), 0);
  assert.equal(payMethodText(so()), 'Transfer + COD');
  assert.equal(payMethodText(so({ dpCents: null })), 'COD');
});
test('tertahan sampai DP masuk, bukan sampai lunas', () => {
  assert.equal(isUpfrontUnpaid(so()), true);
  assert.equal(isUpfrontUnpaid(so({ amountPaid: 30000 })), true);
  assert.equal(upfrontLeft(so({ amountPaid: 30000 })), 20000);
  assert.equal(isUpfrontUnpaid(so(paid)), false);
  assert.equal(isUpfrontUnpaid(so({ dpCents: 0 })), false, 'COD biasa');
  assert.equal(isUpfrontUnpaid(so({ paymentMethod: 'Transfer', amountPaid: 50000 })), true);
  assert.equal(placeAfterPayment(so(), [so()], { stockOf: () => 5, isUnpaidTransfer: isUpfrontUnpaid }), 'ready');
  const row = { order: so(), group: 'transfer' } as any;
  assert.equal(mainAction(row, { canEdit: true, canIncome: true })?.label, 'Terima NT$ 500');
  assert.equal(hasTransferMoney(so(paid)), true);
  assert.equal(hasTransferMoney(so({ dpCents: 0, amountPaid: 50000 })), false);
});
test('isian form: rupiah, titik, dan kesepakatan lama', () => {
  assert.equal(dpDigits('250.000'), '250000');
  assert.deepEqual(readDp('500', 'ntd', 500), { cents: 50000, rp: 0 });
  assert.deepEqual(readDp('250000', 'rp', 500), { cents: 50000, rp: 250000 });
  assert.deepEqual(readDp('250000', 'rp', 520), { cents: 48100, rp: 250000 }, 'dibulatkan ke NT$ utuh');
  assert.equal(readDp('250000', 'rp', 520, so({ dpRp: 250000 })).cents, 50000, 'yang sudah disepakati tidak ikut kurs');
  assert.equal(readDp('', 'rp', 0).cents, 0);
});
test('yang tidak boleh disimpan', () => {
  const p = (x: any) => dpProblem({ method: 'COD', on: true, dp: 50000, total: 100000, ...x });
  assert.equal(p({}), '');
  assert.match(p({ dp: 0 }), /Isi jumlah/);
  assert.match(p({ dp: 100000 }), /lebih kecil dari total/);
  assert.match(p({ paid: 60000 }), /Sudah diterima NT\$ 600/);
  assert.equal(p({ dp: 49600, paid: 49643 }), '', 'sen dari rupiah');
  assert.match(p({ on: false, paid: 50000 }), /Sudah menerima transfer/);
  assert.equal(p({ on: false }), '');
  assert.equal(p({ method: 'Transfer', paid: 50000 }), '');
  const f: any = { buyerType: 'langsung', customerName: 'a', customerPlatformName: 'a', phoneNumber: '0912345678', items: [{ bookId: 'b' }], dpIssue: 'x' };
  assert.deepEqual(formProblems(f).map((x) => x.field), ['dp']);
  assert.deepEqual(formProblems({ ...f, buyerType: 'marketplace' }), []);
});
test('Penerimaan Transfer hanya menagih DP', () => {
  const t = fromSalesOrder(so());
  assert.deepEqual([t.billed, t.total, leftOf(t), t.dp, t.cod, isOwing(t)], [true, 50000, 50000, 50000, 50000, true]);
  const done = fromSalesOrder(so({ ...paid, status: 'packed' }));
  assert.deepEqual([isOwing(done), isPaidOpen(done), canRefund(done)], [false, true, true]);
  assert.equal(isOwing(fromSalesOrder(so({ dpCents: 0 }))), false);
  const after = fromSalesOrder(so({ status: 'completed', amountPaid: 100000, dpApplied: 50000, paymentStatus: 'paid' }));
  assert.equal(after.paid, 50000, 'pelunasan COD bukan transfer di muka');
});
test('rupiah yang disepakati dianggap lunas walau kurs berubah', () => {
  const t = fromSalesOrder(so({ dpRp: 250000 }));
  assert.equal(agreedRp(t), 250000);
  assert.equal(agreedRp(fromSalesOrder(so({ dpRp: 250000, amountPaid: 10000 }))), 0);
  const plan = planReceive({ left: leftOf(t), cash: '1102', value: 250000, rate: 520, agreed: agreedRp(t) });
  assert.deepEqual([plan.kind, plan.credited, plan.leftAfter], ['bulat', 50000, 0]);
  assert.equal(isBalanced(receiveLines(plan, '1102')), true);
  assert.equal(planReceive({ left: 50000, cash: '1102', value: 250000, rate: 520 }).kind, 'kurang', 'tanpa kesepakatan tetap dihitung kurang');
});
test('iOPEN menunggu DP dan hanya menagih sisanya', () => {
  const o = so({ subtotal: 100000, discount: 2000, totalPrice: 94200, platformFee: 3800, isDraft: false });
  assert.equal(iopenAmount(o), 480);
  assert.equal(isIopenOrderCandidate({ ...o, platformOrder: 'Iopen Mall' }), false);
  assert.match(iopenOrderBlockReason(o) || '', /belum diterima/);
  assert.equal(iopenOrderBlockReason({ ...o, ...paid }), iopenOrderBlockReason({ ...o, dpCents: 0 }), 'sesudah DP masuk sama dengan COD');
  assert.equal(isIopenOrderCandidate({ ...o, ...paid }), isIopenOrderCandidate({ ...o, dpCents: 0 }));
  assert.equal(iopenAmount({ ...o, dpCents: 0 }), 980);
});
test('kirim sebagian: harga sisa tidak boleh di bawah DP', () => {
  assert.throws(() => planSplit(so(), ['b1'], 'separate' as any, 'c'), /lebih kecil dari transfer/);
  const ok = planSplit(so({ dpCents: 30000 }), ['b2'], 'separate' as any, 'c');
  assert.equal((ok.child as any).dpCents, undefined);
});
test('Selesai: DP dari 2110, sisanya piutang', () => {
  assert.deepEqual(splitOnComplete(so(paid)), { dp: 50000, rest: 50000 });
  assert.deepEqual(splitOnComplete(so({ dpCents: 0 })), { dp: 0, rest: 100000 });
  assert.throws(() => splitOnComplete(so()), /belum lunas/);
  assert.throws(() => splitOnComplete(so({ amountPaid: 120000 })), /lebih besar/);
});
test('piutang hanya sisa COD', () => {
  const r = fromOrder('a', so({ status: 'completed', totalPrice: 96200, platformFee: 3800, amountPaid: 50000, dpApplied: 50000, paymentStatus: 'unpaid', isUnpaid: true }));
  assert.deepEqual([r.total, r.paid, r.dp, arLeft(r)], [46200, 0, 50000, 46200]);
  assert.equal(compare(r, 46200), 'match');
  const next = applyEntry(r, { pay: 46200, expectTotal: 46200 } as any);
  assert.equal(next.paid + r.dp, 96200);
  const plain = fromOrder('a', so({ dpCents: 0, status: 'completed', paymentStatus: 'unpaid', isUnpaid: true }));
  assert.deepEqual([plain.total, plain.paid, plain.dp], [100000, 0, 0]);
});

process.exit(failed ? 1 : 0);
