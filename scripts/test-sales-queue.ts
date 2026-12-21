// Uji aturan antrian Sales Orders (src/lib/sales-queue.ts).
// Jalankan: npx tsx scripts/test-sales-queue.ts
import assert from 'node:assert/strict';
import {
  autoKemasSkipReason, buildPendingQueue, canShipNow, countStage, getShipBlockers, groupOrders, isLateShipped, LATE_SHIPPED_DAYS,
  matchesSearch, shippedAge,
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
test('Dikemas: urut kurir, yang resinya otomatis di atas, draft ikut dihitung', () => {
  const packed = (code: string, extra: any) => so(code, '2026-12-01', [['a', 1]], { status: 'packed', ...extra });
  const g = groupOrders([
    packed('#1', { platformOrder: '7-Eleven', shipment: { shippingNumber: 'E80120034415' } }),
    packed('#2', { platformChannel: 'Shopee', shipment: { shippingNumber: 'TW268140052371' } }),
    packed('#3', { platformOrder: 'FamilyMart', orderNumber: '' }),
    packed('#4', { platformChannel: 'Shopee', orderNumber: '260922PH3B4R6P' }),
    so('#5', '2026-12-01', [['a', 1]], { isDraft: true }),
  ], []);
  assert.deepEqual(g.resi.map((o) => o.orderCode), ['#2', '#1']);
  assert.deepEqual(g.noresi.map((o) => o.orderCode), ['#4', '#3']);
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
test('Dikirim: paling lama di atas', () => {
  const g = groupOrders([sent('#B', '2026-12-15'), sent('#A', '2026-11-05'), sent('#C', '2026-12-01')], []);
  assert.deepEqual(g.shipped.map((o) => o.orderCode), ['#A', '#C', '#B']);
});

if (failed) { console.log(`\n${failed} gagal`); process.exit(1); }
console.log('\nSemua lulus');
