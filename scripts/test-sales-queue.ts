// Uji aturan antrian Sales Orders (src/lib/sales-queue.ts).
// Jalankan: npx tsx scripts/test-sales-queue.ts
import assert from 'node:assert/strict';
import {
  ALL_GROUPS, placeAfterPayment, STAGE_GROUPS, autoKemasSkipReason, buildPendingQueue, canShipNow, countStage, getShipBlockers, groupOrders, isLateShipped, LATE_SHIPPED_DAYS,
  matchesSearch, overtakenBy, shippedAge,
} from '../src/lib/sales-queue';

let failed = 0;
const test = (name: string, fn: () => void) => {
  try {
    fn();
    console.log(`✓ ${name}`);
  } catch (e: any) {
    failed++;
    console.log(`✗ ${name}\n  ${e.message}`);
  }
};

const at = (d: string) => ({ seconds: new Date(`${d}T12:00:00`).getTime() / 1000 });
const so = (code: string, date: string, items: [string, number][], extra: any = {}): any => ({
  id: code, orderCode: code, orderDate: at(date), status: 'draft',
  items: items.map(([bookId, qty]) => ({ bookId, bookName: `Buku ${bookId}`, qty })), ...extra,
});
const sent = (code: string, shipped: string, extra: any = {}) =>
  so(code, '2026-10-01', [['a', 1]], { status: 'shipped', shippedAt: at(shipped), ...extra });
const today = new Date('2026-12-22T09:00:00').getTime();
const queueOf = (orders: any[], stock: Record<string, number>) => buildPendingQueue(orders, {
  stockOf: (id) => stock[id] || 0,
  isUnpaidTransfer: (o) => o.paymentMethod === 'Transfer' && o.paymentStatus !== 'paid',
});
const result = (orders: any[], stock: Record<string, number>) =>
  Object.fromEntries(queueOf(orders, stock).map((e) => [e.order.orderCode, e.hold || e.group]));

test('stok cukup untuk dua order: dua-duanya siap', () => {
  assert.deepEqual(result([so('#2', '2026-12-02', [['a', 1]]), so('#1', '2026-12-01', [['a', 1]])], { a: 5 }), { '#1': 'ready', '#2': 'ready' });
});
test('stok 1: order lebih lama yang dapat', () => {
  assert.deepEqual(result([so('#2', '2026-12-02', [['a', 1]]), so('#1', '2026-12-01', [['a', 1]])], { a: 1 }), { '#1': 'ready', '#2': 'wait' });
});
test('hari yang sama: nomor order lebih kecil dulu', () => {
  assert.deepEqual(result([so('#S261201002', '2026-12-01', [['a', 1]]), so('#S261201001', '2026-12-01', [['a', 1]])], { a: 1 }), { '#S261201001': 'ready', '#S261201002': 'wait' });
});
test('order tertahan tetap dijatahi stok', () => {
  const q = queueOf([so('#1', '2026-12-01', [['a', 1]], { isPinned: true }), so('#2', '2026-12-02', [['a', 1]])], { a: 1 });
  assert.equal(q[0].hold, 'pin');
  assert.deepEqual(q[1].missing, [{ bookId: 'a', bookName: 'Buku a', need: 1, physical: 1, heldFor: ['#1'] }]);
  assert.equal(autoKemasSkipReason(q[1]), 'stok kurang: Buku a (sisa dijatahkan untuk #1 yang lebih lama)');
});
test('order yang stoknya kurang tidak menjatah buku lain', () => {
  assert.deepEqual(result([so('#1', '2026-12-01', [['a', 1], ['b', 1]]), so('#2', '2026-12-02', [['a', 1]])], { a: 1 }), { '#1': 'wait', '#2': 'ready' });
});
test('buku belum cocok dan order kosong: tertahan tanpa jatah', () => {
  assert.deepEqual(result([so('#1', '2026-12-01', [['a', 1], ['unknown', 1]]), so('#2', '2026-12-02', []), so('#3', '2026-12-03', [['a', 1]])], { a: 1 }), { '#1': 'match', '#2': 'empty', '#3': 'ready' });
});
test('barang tertinggal tidak dihitung', () => {
  const o = so('#1', '2026-12-01', [['a', 1], ['b', 1]]);
  o.items[1].markedTertinggal = true;
  assert.deepEqual(result([o], { a: 1 }), { '#1': 'ready' });
});
test('urutan alasan: pin, transfer, tanggal, konfirmasi', () => {
  const all = { isPinned: true, paymentMethod: 'Transfer', estimatedShippingDate: '2999-01-02', perluKonfirmasiSebelumKirim: true };
  const reason = (extra: any) => result([so('#1', '2026-12-01', [['a', 1]], { ...all, ...extra })], { a: 1 })['#1'];
  assert.equal(reason({}), 'pin');
  assert.equal(reason({ isPinned: false }), 'transfer');
  assert.equal(reason({ isPinned: false, paymentStatus: 'paid' }), 'date');
  assert.equal(reason({ isPinned: false, paymentStatus: 'paid', estimatedShippingDate: '' }), 'confirm');
});
test('filter tidak mengubah jatah stok', () => {
  const orders = [so('#1', '2026-12-01', [['a', 1]]), so('#2', '2026-12-02', [['a', 1]])];
  const g = groupOrders([orders[1]], queueOf(orders, { a: 1 }));
  assert.deepEqual([g.ready.length, g.wait.map((o) => o.orderCode)], [0, ['#2']]);
});
test('Pending: tampil order terbaru di atas, jatah stok tetap untuk yang terlama', () => {
  const orders = [so('#1', '2026-12-01', [['a', 1]]), so('#3', '2026-12-03', [['a', 1]]), so('#2', '2026-12-02', [['a', 1]])];
  const g = groupOrders(orders, queueOf(orders, { a: 2 }));
  assert.deepEqual([g.ready.map((o) => o.orderCode), g.wait.map((o) => o.orderCode)], [['#2', '#1'], ['#3']]);
});
test('Pending: yang di-pin tetap paling atas di Menunggu stok', () => {
  const orders = [so('#1', '2026-12-01', [['a', 1]], { isPinned: true }), so('#2', '2026-12-02', [['a', 1]]), so('#3', '2026-12-03', [['a', 1]])];
  assert.deepEqual(groupOrders(orders, queueOf(orders, { a: 0 })).wait.map((o) => o.orderCode), ['#1', '#3', '#2']);
});
test('Dikemas: yang terakhir dikemas di atas, draft ikut dihitung', () => {
  const packed = (code: string, extra: any) => so(code, '2026-12-01', [['a', 1]], { status: 'packed', ...extra });
  const g = groupOrders([
    packed('#1', { packedAt: at('2026-12-05'), platformOrder: '7-Eleven', shipment: { shippingNumber: 'E80120034415' } }),
    packed('#2', { packedAt: at('2026-12-04'), platformChannel: 'Shopee', shipment: { shippingNumber: 'TW268140052371' } }),
    packed('#3', { packedAt: at('2026-12-06'), platformOrder: 'FamilyMart', orderNumber: '' }),
    packed('#4', { packedAt: at('2026-12-03'), platformChannel: 'Shopee', orderNumber: '260922PH3B4R6P' }),
    so('#5', '2026-12-01', [['a', 1]], { isDraft: true }),
  ], []);
  assert.deepEqual(g.resi.map((o) => o.orderCode), ['#1', '#2']);
  assert.deepEqual(g.noresi.map((o) => o.orderCode), ['#3', '#4']);
  assert.deepEqual([countStage(g, 'pending'), countStage(g, 'dikemas'), countStage(g, 'semua')], [1, 4, 5]);
});
test('pencarian: nama, nomor tanpa #, resi, judul', () => {
  const o = so('#S261205011', '2026-12-05', [['a', 1]], { customerName: 'PEMBELI CONTOH', shipment: { shippingNumber: 'TW268140052371' } });
  for (const q of ['contoh', 's261205011', 'tw2681', 'buku a', '  ']) assert.ok(matchesSearch(o, q), q);
  assert.ok(!matchesSearch(o, 'tidak ada'));
});
test('kirim: tanggal belum tiba dan stok gudang minus menghalangi', () => {
  const packed = (extra: any = {}) => so('#1', '2026-12-01', [['a', 2]], { status: 'packed', ...extra });
  assert.equal(canShipNow(packed(), () => 0), true); // stok 0 wajar: order Dikemas sudah mengurangi stok
  assert.deepEqual(getShipBlockers(packed(), () => -1).short, [{ name: 'Buku a', stock: 1, needed: 2 }]);
  assert.equal(canShipNow(packed(), () => -1), false);
  assert.equal(canShipNow(packed({ estimatedShippingDate: '2999-01-02' }), () => 0), false);
  assert.equal(getShipBlockers(packed({ estimatedShippingDate: '2999-01-02' }), () => 0, new Date('2999-01-03')).early, false);
});

test('lewat 30 hari: 30 hari belum, 31 hari sudah', () => {
  assert.equal(LATE_SHIPPED_DAYS, 30);
  assert.equal(shippedAge(sent('#1', '2026-11-22'), today), 30);
  assert.equal(isLateShipped(sent('#1', '2026-11-22'), today), false);
  assert.equal(isLateShipped(sent('#2', '2026-11-21'), today), true);
});
test('lewat 30 hari: confirmed ikut, selesai dan return tidak', () => {
  assert.equal(isLateShipped(sent('#1', '2026-11-01', { status: 'confirmed' }), today), true);
  assert.equal(isLateShipped(sent('#2', '2026-11-01', { status: 'completed' }), today), false);
  assert.equal(isLateShipped(sent('#3', '2026-11-01', { status: 'returned' }), today), false);
});
test('lewat 30 hari: tanpa tanggal kirim memakai tanggal order', () => {
  const o = so('#1', '2026-10-01', [['a', 1]], { status: 'shipped' });
  assert.equal(isLateShipped(o, today), true);
});
test('Dikirim: terbaru di atas', () => {
  const g = groupOrders([sent('#B', '2026-12-15'), sent('#A', '2026-11-05'), sent('#C', '2026-12-01')], []);
  assert.deepEqual(g.shipped.map((o) => o.orderCode), ['#B', '#C', '#A']);
});

test('transfer belum lunas: grup Menunggu transfer, stok tetap dijatah', () => {
  const orders = [so('#1', '2026-12-01', [['a', 1]], { paymentMethod: 'Transfer' }), so('#2', '2026-12-02', [['a', 1]])];
  const q = queueOf(orders, { a: 1 });
  assert.deepEqual([q[0].group, q[0].hold, q[0].unpaid], ['hold', 'transfer', true]);
  assert.equal(q[1].group, 'wait');
  const g = groupOrders(orders, q);
  assert.deepEqual([g.transfer.map((o) => o.orderCode), g.hold.length, g.wait.map((o) => o.orderCode)], [['#1'], 0, ['#2']]);
});
test('transfer belum lunas dan stok kurang: tetap Menunggu transfer, buku yang kurang tercatat', () => {
  const o = so('#1', '2026-12-01', [['a', 1]], { paymentMethod: 'Transfer' });
  const q = queueOf([o], {});
  assert.deepEqual([q[0].group, q[0].unpaid, q[0].missing.map((m) => m.bookId)], ['wait', true, ['a']]);
  assert.deepEqual(groupOrders([o], q).transfer.map((x) => x.orderCode), ['#1']);
});
test('transfer yang datanya belum lengkap tetap Tertahan', () => {
  const orders = [so('#1', '2026-12-01', [['unknown', 1]], { paymentMethod: 'Transfer' }), so('#2', '2026-12-02', [], { paymentMethod: 'Transfer' })];
  const q = queueOf(orders, {});
  assert.deepEqual(q.map((e) => [e.hold, e.unpaid]), [['match', undefined], ['empty', undefined]]);
  assert.equal(groupOrders(orders, q).hold.length, 2);
});
test('transfer lunas: kembali ke grup biasa', () => {
  const o = so('#1', '2026-12-01', [['a', 1]], { paymentMethod: 'Transfer', paymentStatus: 'paid' });
  const g = groupOrders([o], queueOf([o], { a: 1 }));
  assert.deepEqual([g.ready.length, g.transfer.length], [1, 0]);
});
test('di-pin dan belum lunas: Menunggu transfer, alasan pin tetap tercatat', () => {
  const o = so('#1', '2026-12-01', [['a', 1]], { paymentMethod: 'Transfer', isPinned: true });
  const q = queueOf([o], { a: 1 });
  assert.deepEqual([q[0].hold, q[0].unpaid], ['pin', true]);
  assert.equal(groupOrders([o], q).transfer.length, 1);
});
test('urutan grup Pending', () => {
  assert.deepEqual(STAGE_GROUPS.pending, ['draft', 'ready', 'lengkapi', 'transfer', 'retur', 'hold', 'wait']);
  assert.deepEqual(ALL_GROUPS.slice(0, 7), ['draft', 'ready', 'lengkapi', 'transfer', 'retur', 'hold', 'wait']);
});
test('tujuan setelah lunas', () => {
  const deps = {
    stockOf: (id: string) => (({ a: 1 }) as Record<string, number>)[id] || 0,
    isUnpaidTransfer: (o: any) => o.paymentMethod === 'Transfer' && o.paymentStatus !== 'paid',
  };
  const t = (extra: any = {}) => so('#T', '2026-12-05', [['a', 1]], { paymentMethod: 'Transfer', ...extra });
  assert.equal(placeAfterPayment(t(), [t()], deps), 'ready');
  assert.equal(placeAfterPayment(t({ isPinned: true }), [], deps), 'hold');
  assert.equal(placeAfterPayment(t(), [so('#O', '2026-12-01', [['a', 1]]), t()], deps), 'wait');
});

const aheadOf = (orders: any[], stock: Record<string, number>) => Object.fromEntries(
  queueOf(orders, stock).filter((e) => e.ahead).map((e) => [e.order.orderCode, e.ahead!.map((a) => `${a.order.orderCode}:${a.bookIds.join('+')}`)])
);
const early = (extra: any = {}) => so('#12', '2026-12-12', [['a', 1], ['c', 1]], extra);
const late = (extra: any = {}) => so('#20', '2026-12-20', [['a', 1], ['b', 1]], extra);
test('mendahului: buku A dan C 12 Des, A dan B 20 Des, A tinggal 1 dan C kosong', () => {
  assert.deepEqual(result([late(), early()], { a: 1, b: 3 }), { '#12': 'wait', '#20': 'ready' });
  assert.deepEqual(aheadOf([late(), early()], { a: 1, b: 3 }), { '#20': ['#12:a'] });
});
test('mendahului: A cukup untuk dua-duanya, tidak ada peringatan', () => {
  assert.deepEqual(aheadOf([late(), early()], { a: 2, b: 3 }), {});
});
test('mendahului: order lebih awal yang sudah lengkap, dibatalkan, atau tidak memesan A tidak dihitung', () => {
  assert.deepEqual(aheadOf([late(), early()], { a: 2, b: 1, c: 1 }), {});
  assert.deepEqual(aheadOf([late(), early({ status: 'cancelled' })], { a: 1, b: 1 }), {});
  assert.deepEqual(aheadOf([late(), early({ isDraft: true })], { a: 1, b: 1 }), {});
  assert.deepEqual(aheadOf([late(), so('#12', '2026-12-12', [['c', 1]])], { a: 1, b: 1 }), {});
});
test('mendahului: order yang lebih baru tidak pernah disebut', () => {
  const newer = so('#25', '2026-12-25', [['a', 1], ['c', 1]]);
  assert.deepEqual(aheadOf([late(), newer], { a: 1, b: 1 }), {});
});
test('mendahului: hanya order yang benar-benar kehabisan yang disebut', () => {
  const o = [so('#10', '2026-12-10', [['a', 1], ['c', 1]]), early(), late()];
  assert.deepEqual(aheadOf(o, { a: 2, b: 1 }), { '#20': ['#12:a'] });
  assert.deepEqual(aheadOf(o, { a: 1, b: 1 }), { '#20': ['#10:a', '#12:a'] });
});
test('mendahului: jumlah buku ikut dihitung', () => {
  const two = so('#12', '2026-12-12', [['a', 2]]);
  assert.deepEqual(aheadOf([two, late()], { a: 1, b: 1 }), { '#20': ['#12:a'] });
});
test('mendahului: dua order baru, stok cukup untuk satu saja', () => {
  const o = [early(), so('#18', '2026-12-18', [['a', 1]]), late()];
  assert.deepEqual(aheadOf(o, { a: 2, b: 1 }), { '#20': ['#12:a'] });
});
test('mendahului: transfer belum lunas dan buku belum cocok tetap dihitung, barang tertinggal tidak', () => {
  assert.deepEqual(aheadOf([late(), early({ paymentMethod: 'Transfer' })], { a: 1, b: 1 }), { '#20': ['#12:a'] });
  assert.deepEqual(aheadOf([late(), so('#12', '2026-12-12', [['a', 1], ['unknown', 1]])], { a: 1, b: 1 }), { '#20': ['#12:a'] });
  const left = early();
  left.items[0].markedTertinggal = true;
  assert.deepEqual(aheadOf([late(), left], { a: 1, b: 1 }), {});
});
test('mendahului: Kemas sekarang menyebut order siap yang kehilangan jatahnya', () => {
  const q = queueOf([so('#12', '2026-12-12', [['a', 1]]), late()], { a: 1, b: 1 });
  assert.equal(q[1].group, 'wait');
  assert.deepEqual(overtakenBy(q[1].order, q, (id) => (({ a: 1, b: 1 }) as Record<string, number>)[id] || 0).map((a) => [a.order.orderCode, a.bookIds]), [['#12', ['a']]]);
});

if (failed) { console.log(`\n${failed} gagal`); process.exit(1); }
console.log('\nSemua lulus');
