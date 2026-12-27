// npx tsx scripts/test-split-order.ts
import assert from 'node:assert/strict';
import type { SalesOrder } from '../src/types';
import { isIopenManualCandidate, isIopenOrderCandidate, iopenOrderBlockReason } from '../src/lib/iopen-order';
import { formProblems, orderOutcome } from '../src/lib/order-form';
import { orderReason, detailActions } from '../src/lib/order-detail';
import { autoKemasSkipReason, buildPendingQueue, groupOrders } from '../src/lib/sales-queue';
import { mainAction, menuActions, rowText, type Row } from '../src/lib/sales-row-view';
import { ongkirOpen } from '../src/lib/expense-list';
import { fromSalesOrder, isOwing, isPaidOpen } from '../src/lib/transfer-income';
import { relatedOrders, rootCode, unbilledText, wrongShipTag } from '../src/lib/wrong-ship';
import { missingData } from '../src/lib/order-data';
import { canUndoSplit, planSplit, planUndoSplit, splitCode, splitPair, splitRemoveBlock, undoSplitBlock, undoSplitText } from '../src/lib/split-order';

const book = (id: string, price: number, extra = {}) => ({ bookId: id, bookName: `Buku ${id.toUpperCase()}`, bookCover: '', qty: 1, unitPrice: price, lineTotal: price, cogsSnapshot: 0, ...extra });
const so = (over: Partial<SalesOrder> = {}): SalesOrder => ({
  id: 'p', orderCode: '#S261223001', orderDate: { seconds: 1766000000 }, status: 'draft', isDraft: false, buyerType: 'langsung', customerName: 'ANA', customerPlatformName: 'ana.w', phoneNumber: '0912345678',
  pickupLogistics: '7-11', pickupDetails: '123456', paymentMethod: 'COD', platformChannel: 'LINE', platformOrder: 'iOPEN Mall', orderType: 'Meta Ads', orderNumber: 'X1',
  items: [book('a', 30000), book('b', 20000), book('c', 10000)], subtotal: 60000, discount: 5000, platformFee: 1000, totalPrice: 54000, ...over,
} as SalesOrder);
const split = (o: SalesOrder, ids: string[], pricing: 'separate' | 'zero', id = 'k') => {
  const plan = planSplit(o, ids, pricing, id);
  const child = { ...plan.child, id, orderCode: `#S26122300${id}`, parentOrderId: o.id, parentOrderCode: o.orderCode } as SalesOrder;
  const parent = { ...o, ...plan.parent, childOrderIds: [...(o.childOrderIds || []), id], childOrderCodes: [...(o.childOrderCodes || []), child.orderCode] } as SalesOrder;
  return { parent, child };
};
const same = (back: SalesOrder, o: SalesOrder) => assert.deepEqual({ ...back, childOrderIds: undefined, childOrderCodes: undefined }, { ...o, childOrderIds: undefined, childOrderCodes: undefined });

// Bagi lalu batalkan: SO awal persis seperti semula
for (const pricing of ['separate', 'zero'] as const) {
  const o = so(), { parent, child } = split(o, ['b', 'c'], pricing);
  assert.equal(parent.totalPrice, pricing === 'separate' ? 24000 : 54000);
  assert.equal(child.totalPrice, pricing === 'separate' ? 30000 : 0);
  assert.equal(parent.totalPrice + child.totalPrice, 54000);
  assert.deepEqual([child.status, child.isDraft, child.needsData, child.buyerType, child.orderNumber], ['draft', false, true, 'langsung', '']);
  same({ ...parent, ...planUndoSplit(parent, child).fields }, o);
  assert.deepEqual(planUndoSplit(parent, child).fields.childOrderIds, []);
}
// Diskon lebih besar dari sisa buku: total mentok 0, tapi kembali benar
{
  const o = so({ discount: 45000, platformFee: 0, totalPrice: 15000 }), { parent, child } = split(o, ['b', 'c'], 'separate');
  assert.equal(parent.totalPrice, 0);
  same({ ...parent, ...planUndoSplit(parent, child).fields }, o);
}
// Dibagi dua kali: tiap SO baru mengembalikan bukunya sendiri, dari yang terakhir
{
  const o = so(), one = split(o, ['c'], 'separate', '1'), two = split(one.parent, ['b'], 'zero', '2');
  assert.throws(() => planSplit(two.parent, ['c'], 'zero', '3'), /minimal 1 buku/i); // sudah pindah
  assert.throws(() => planSplit(two.parent, ['a'], 'zero', '3'), /tetap dikirim/);
  assert.equal(splitPair(two.parent, [one.child, two.child]).child?.id, '2');
  const back = { ...two.parent, ...planUndoSplit(two.parent, two.child).fields } as SalesOrder;
  same(back, one.parent);
  assert.equal(splitPair(back, [one.child]).child?.id, '1');
  same({ ...back, ...planUndoSplit(back, one.child).fields } as SalesOrder, o);
}
// Pembagian lama tanpa splitTo: dicocokkan dari bukunya
{
  const o = so(), { parent, child } = split(o, ['b'], 'separate');
  const old = { ...parent, items: parent.items.map(({ splitTo, ...it }) => it) } as SalesOrder;
  assert.equal(undoSplitBlock({ parent: old, child }), '');
  same({ ...old, ...planUndoSplit(old, child).fields } as SalesOrder, o);
}
// Transfer: SO awal lunas dengan harga berkurang, setelah dibatalkan jadi kurang bayar lagi
{
  const { parent, child } = split(so({ paymentMethod: 'Transfer' }), ['b'], 'separate');
  const f = planUndoSplit({ ...parent, amountPaid: 34000, paymentStatus: 'paid' }, child).fields;
  assert.deepEqual([f.totalPrice, f.paymentStatus], [54000, 'partial']);
  assert.throws(() => planSplit(so({ amountPaid: 100 }), ['b'], 'separate', 'k'), /sudah ada pembayaran/);
  assert.equal(planSplit(so({ amountPaid: 100 }), ['b'], 'zero', 'k').child.totalPrice, 0);
}
// Kode SO baru mengikuti SO induk
assert.equal(splitCode('#S1', ['#S1', 'S2-SISA']), '#S1-SISA');
assert.equal(splitCode('S1', ['S1-SISA']), '#S1-SISA2');
assert.equal(splitCode('#S1-SISA', ['#S1', '#S1-SISA', '#S1-SISA2']), '#S1-SISA3'); // sisa dari sisa tetap satu keluarga
assert.equal(splitCode('#S1-BL', ['#S1-SISA']), '#S1-BL-SISA');
assert.equal(rootCode('#S1-SISA-KU'), 'S1-SISA'); // salah kirim di SO sisa: #S1-SISA-KU
// Kaitan terlihat di kedua SO
{
  const o = so(), { parent, child } = split(o, ['b'], 'zero'), all = [parent, child], find = (id: string) => all.find((x) => x.id === id);
  assert.equal(wrongShipTag(o), null);
  assert.equal(wrongShipTag(parent)?.text, 'Dikirim sebagian');
  assert.equal(wrongShipTag(child)?.text, 'Sisa kirim');
  assert.deepEqual([relatedOrders(parent, find).map((x) => x.id), relatedOrders(child, find).map((x) => x.id), relatedOrders(o, find)], [['k'], ['p'], []]);
  assert.equal(wrongShipTag({ ...parent, ...planUndoSplit(parent, child).fields } as SalesOrder), null);
}
// NT$ 0: tidak ada metode bayar dan tagihan, ongkirnya masuk Ongkir Transfer setelah dikirim
{
  const sent = (o: SalesOrder) => ({ ...o, needsData: false, status: 'shipped', shippedAt: { seconds: 1766000000 } }) as SalesOrder;
  const free = split(so(), ['b'], 'zero').child, paid = split(so(), ['b'], 'separate').child, rows = (o: SalesOrder) => ongkirOpen([o], [], 0).map((r) => r.tag);
  assert.deepEqual([free.paymentMethod, paid.paymentMethod], ['Transfer', 'COD']);
  assert.deepEqual([unbilledText(free), unbilledText(paid), unbilledText(so({ totalPrice: 0 }))], ['Ditagih di SO induk', '', '']);
  assert.deepEqual([rows(free), rows(sent(free)), rows(sent(paid))], [[], ['Sisa kirim'], []]);
  assert.deepEqual(rows(sent({ ...free, paymentMethod: 'COD' })), ['Sisa kirim']); // sempat dibuat sebelum aturan ini
  assert.deepEqual(rows({ ...sent({ ...free, paymentMethod: 'COD' }), needsData: undefined }), []); // sisa lama tidak tiba-tiba menagih ongkir
  assert.deepEqual(rows(sent({ ...paid, paymentMethod: 'Transfer' })), [undefined]);
  const t = fromSalesOrder(sent(free));
  assert.deepEqual([t.billed, isOwing(t), isPaidOpen(t)], [false, false, false]);
}
// Jenis pembeli
const shopee = so({ buyerType: 'marketplace', customerName: '', phoneNumber: '', pickupLogistics: '', pickupDetails: '', paymentMethod: '' as any, platformChannel: 'Shopee', platformOrder: '', orderType: '' });
{
  const c = planSplit(shopee, ['b'], 'zero', 'k').child;
  assert.deepEqual([c.buyerType, c.paymentMethod], ['langsung', 'Transfer']);
  assert.equal(planSplit(shopee, ['b'], 'separate', 'k').child.paymentMethod, 'COD');
  assert.deepEqual(missingData(c), ['nama pembeli', 'telepon', 'kurir', 'toko tujuan']);
  const r = planSplit(so({ buyerType: 'reseller', partnerId: 'x', partnerName: 'Toko' }), ['b'], 'zero', 'k').child;
  assert.deepEqual([r.buyerType, r.partnerId], ['reseller', 'x']);
  assert.equal(planSplit(so({ buyerType: undefined, platformOrder: 'Shopee' }), ['b'], 'zero', 'k').child.buyerType, 'langsung');
  assert.deepEqual(missingData({ ...so(), pickupDetails: '', addressPhotoUrl: 'foto' }), []);
}
// Kapan tidak bisa dibatalkan
{
  const { parent, child } = split(so(), ['b'], 'separate');
  const no = (p: Partial<SalesOrder>, c: Partial<SalesOrder>) => undoSplitBlock({ parent: { ...parent, ...p }, child: { ...child, ...c } });
  assert.equal(no({}, {}), '');
  assert.match(no({ status: 'packed' }, {}), /Kembalikan ke Pending/);
  assert.match(no({}, { status: 'packed' }), /Kembalikan ke Pending/);
  assert.match(no({ status: 'shipped' }, {}), /sudah Dikirim.*Tidak jadi dikirim/);
  assert.match(no({}, { status: 'shipped' }), /sudah Dikirim/);
  assert.match(no({}, { orderNumber: '777' }), /777/);
  assert.match(no({}, { amountPaid: 1 }), /pembayaran/);
  assert.match(no({}, { iopenAutoOrder: { state: 'running' } } as any), /iOPEN/);
  assert.match(no({}, { childOrderIds: ['z'] }), /juga sudah dibagi/);
  assert.match(undoSplitBlock({ child }), /sudah tidak ada/);
  assert.match(undoSplitBlock({ parent }), /sudah tidak ada/);
  assert.equal(undoSplitText(parent, child, (c) => `NT$ ${c / 100}`), `Buku B kembali ke #S261223001, totalnya jadi NT$ 540. Order ${child.orderCode} dihapus, termasuk data yang sudah diisi di sana.`);
  assert.deepEqual([canUndoSplit(parent), canUndoSplit(child), canUndoSplit(so()), canUndoSplit({ ...child, status: 'shipped' })], [true, true, false, false]);
  assert.match(splitRemoveBlock(child, [parent, child]), /masih tercatat/);
  assert.match(splitRemoveBlock(parent, [parent, child]), /Batalkan kirim sebagian dulu/);
  assert.equal(splitRemoveBlock(child, [child]), ''); // SO awalnya sudah tidak ada: boleh dihapus
  assert.equal(splitRemoveBlock(parent, [parent]), '');
}
// Antrian, iOPEN, form, tombol
{
  const { child } = split(so({ platformOrder: '' }), ['b'], 'separate'), deps = { stockOf: () => 5, isUnpaidTransfer: () => false };
  const place = (o: SalesOrder) => { const q = buildPendingQueue([o], deps), g = groupOrders([o], q); return { q: q[0], group: (Object.keys(g) as (keyof typeof g)[]).find((k) => g[k].length)! }; };
  const { q, group } = place(child), row: Row = { order: child, group, entry: q };
  assert.deepEqual([q.group, q.hold, group], ['hold', 'data', 'lengkapi']); // stoknya tetap disisihkan
  assert.equal(autoKemasSkipReason(q), 'datanya belum dilengkapi');
  assert.equal(place({ ...child, needsData: false }).group, 'ready');
  assert.deepEqual([isIopenOrderCandidate(child), isIopenManualCandidate(child), isIopenOrderCandidate({ ...child, needsData: false })], [false, false, true]);
  const zero = { ...split(so({ platformOrder: '' }), ['b'], 'zero').child, needsData: false };
  assert.equal(isIopenOrderCandidate(zero), false); assert.match(iopenOrderBlockReason(zero)!, /NT\$ 0/);
  assert.equal(orderOutcome({ ...child, needsData: false }, [child], deps).group, 'ready');
  const values = { buyerType: 'langsung' as const, customerName: 'A', customerPlatformName: 'a', phoneNumber: '0912345678', items: [{ bookId: 'b' }] };
  assert.deepEqual(formProblems({ ...values, needsData: true }).map((p) => p.field), ['courier', 'store']);
  assert.deepEqual(formProblems({ ...values, needsData: true, courier: '7-11', photo: 'x' }), []);
  assert.deepEqual(formProblems(values), []);
  const can = { canEdit: true, canIncome: true };
  assert.deepEqual([mainAction(row, can)?.key, mainAction(row, can)?.label], ['edit', 'Periksa']);
  const bare: Row = { ...row, order: { ...child, phoneNumber: '', pickupLogistics: '' } };
  assert.equal(mainAction(bare, can)?.label, 'Lengkapi');
  const t = rowText(bare, { courier: '', unpaidTransfer: false });
  assert.deepEqual([t.info, t.sub], ['Belum ada telepon dan kurir', 'sisa dari #S261223001']);
  assert.match(orderReason(bare, { purchaseOrders: [], stockReady: true, canShip: true, canViewAmount: true }).text, /Belum ada telepon dan kurir\. Lengkapi, lalu simpan/);
  const keys = menuActions(row, can).map((a) => a.key);
  assert.ok(keys.includes('undoSplit') && !keys.includes('edit'));
  assert.equal(detailActions(row, { ...can, isOwner: true }).more.filter((a) => a.key === 'undoSplit').length, 1);
}
console.log('split-order: semua lulus');
