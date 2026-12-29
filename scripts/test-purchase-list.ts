// Uji aturan daftar Purchase Orders (src/lib/purchase-list.ts).
// Jalankan: npx tsx scripts/test-purchase-list.ts
import assert from 'node:assert/strict';
import { buildPendingQueue } from '../src/lib/sales-queue';
import {
  buyerNeeds, filterCount, freightCodes, groupPos, lateOf, mainPoAction, matchesPo, missingValue, money, morePoActions, NO_FILTER, onOrder, passesFilter,
  poCode, poDiscount, poLabel, poPcs, poRowText, poSteps, rateText, readyAfter, receiptLines, remainingCents, stageOf, waitersOf,
} from '../src/lib/purchase-list';

let failed = 0;
const test = (name: string, fn: () => void) => {
  try { fn(); console.log(`✓ ${name}`); } catch (e: any) { failed++; console.log(`✗ ${name}\n  ${e.message}`); }
};
const now = new Date('2026-12-20T09:00:00').getTime();
const at = (d: string) => ({ seconds: new Date(`${d}T12:00:00`).getTime() / 1000 });
const it = (bookId: string, qty: number, extra: any = {}) => ({ bookId, bookName: `Buku ${bookId.toUpperCase()}`, qty, qtyReceived: 0, pricePlatformTotal: 50000 * qty, priceNTDTotal: 9750 * qty, ...extra });
const po = (extra: any = {}): any => ({
  id: 'p1', purchaseCode: 'PO26121802', status: 'pending', purchaseDate: at('2026-12-18'), supplierId: 'shopee', supplierOrderNumber: '261218P3VV7KD2', supplierTrackingNumber: '',
  items: [it('a', 2)], purchasePriceIDR: 100000, purchasePriceNTD: 19500, exchangeRate: 0.00195, discount: 0, paymentStatus: 'paid', ...extra,
});
const so = (id: string, date: string, items: any[], extra: any = {}): any => ({ id, orderCode: `#${id}`, orderDate: at(date), status: 'draft', customerName: id, items: items.map(([bookId, qty]) => ({ bookId, bookName: `Buku ${bookId.toUpperCase()}`, qty })), ...extra });
const all = { edit: true, receive: true };
const keys = (p: any, can = all) => morePoActions(p, can).map((a) => a.key);

test('tahap: dari tanda kirim, PO batal tanpa isi masuk Cancel', () => {
  assert.equal(stageOf(po()), 'order');
  assert.equal(stageOf(po({ isShipped: true })), 'jalan');
  assert.equal(stageOf(po({ isShipped: true, isArrivedAtForwarder: true })), 'gudang');
  assert.equal(stageOf(po({ status: 'received', items: [it('a', 2, { qtyReceived: 2 })] })), 'done');
  assert.equal(stageOf(po({ status: 'cancelled' })), 'cancel');
  assert.equal(stageOf(po({ status: 'received', isClosedPartially: true, items: [it('a', 2, { isCancelled: true, cancelledQty: 2 })] })), 'cancel');
  assert.equal(stageOf(po({ status: 'received', isClosedPartially: true, items: [it('a', 1, { qtyReceived: 1, cancelledQty: 1 })] })), 'done');
});
test('perlu dicek: 3 hari belum dikirim, 4 hari di jalan, 10 hari merah', () => {
  assert.equal(lateOf(po(), now), null);
  assert.equal(lateOf(po({ purchaseDate: at('2026-12-17') }), now)?.text, '3 hari belum dikirim');
  assert.equal(lateOf(po({ purchaseDate: at('2026-12-14'), isShipped: true, shippedAt: at('2026-12-17') }), now), null);
  assert.equal(lateOf(po({ purchaseDate: at('2026-12-14'), isShipped: true, shippedAt: at('2026-12-16') }), now)?.text, '4 hari di jalan');
  assert.equal(lateOf(po({ purchaseDate: at('2026-12-12'), isShipped: true, isArrivedAtForwarder: true }), now), null);
  assert.deepEqual(lateOf(po({ purchaseDate: at('2026-12-08'), isShipped: true, isArrivedAtForwarder: true }), now), { text: '12 hari sejak dibeli', level: 'red', days: 12 });
  assert.equal(lateOf(po({ purchaseDate: at('2026-11-01'), status: 'received' }), now), null);
});
test('kelompok: yang terlambat urut dari yang paling lama, tahap dari yang terbaru', () => {
  const g = groupPos([po({ id: '1', purchaseDate: at('2026-12-15') }), po({ id: '2', purchaseDate: at('2026-12-08') }), po({ id: '3' }), po({ id: '4', purchaseDate: at('2026-12-19') })], now);
  assert.deepEqual(g.late.map((p) => p.id), ['2', '1']);
  assert.deepEqual(g.byStage.order.map((p) => p.id), ['4', '3', '1', '2']);
});
test('uang: diskon di rupiah tepat, USD, NTD, dan PO lama tanpa items', () => {
  assert.equal(poDiscount(po({ purchasePriceIDR: 94000, discount: 1170 })), 6000);
  assert.equal(poDiscount(po({ purchasePriceIDR: 0, purchasePriceUSD: 9, items: [it('a', 1, { pricePlatformTotal: 10 })], discount: 3250, exchangeRate: 32.5 })), 1);
  assert.equal(poDiscount(po({ purchasePriceIDR: 0, purchasePriceNTD: 9500, items: [it('a', 1, { pricePlatformTotal: 100 })], discount: 500, exchangeRate: 1 })), 5);
  assert.equal(poPcs({ bookId: 'x', bookName: 'Lama', qty: 3, purchasePriceNTD: 100 }), 3);
  assert.deepEqual([money(94000, 'IDR'), money(9.5, 'USD'), money(120, 'NTD'), rateText(0.00195)], ['Rp 94,000', 'US$ 9.50', 'NT$ 120', '0.00195']);
});
test('sisa: nilai buku yang belum datang sudah dikurangi diskon', () => {
  const part = po({ status: 'partial', items: [it('a', 4, { qtyReceived: 1 })], purchasePriceIDR: 180000, purchasePriceNTD: 35100, discount: 3900 });
  assert.equal(remainingCents(part), 26325);
  const v = missingValue(part);
  assert.deepEqual([v.lines[0].left, Math.round(v.plat), Math.round(v.cents), v.grossCents], [3, 135000, 26325, 29250]);
  assert.equal(remainingCents(po({ status: 'received' })), 0);
});
test('Freight-In: dari PO, penerimaan, dan catatan lama', () => {
  assert.deepEqual(freightCodes(po({ kodeEkspedisi: 'ax1 ', receipts: [{ kodeEkspedisi: 'AX2' }, { notes: '[Nomor Freight-In: ax3] oke' }, { notes: 'oke' }] })), ['AX1', 'AX2', 'AX3']);
  assert.deepEqual(receiptLines(po({ receipts: [{ receivedDate: at('2026-12-18'), receivedQty: 2, kodeEkspedisi: 'AX2', notes: '[Nomor Freight-In: AX2] Received batch partial run' }, { receivedDate: at('2026-12-19'), receivedQty: 0, notes: 'kosong' }] }), now),
    [{ text: '18 Des, 2 buku masuk lewat AX2', note: '' }, { text: '19 Des, sisanya dibatalkan', note: 'kosong' }]);
});
test('cari: judul, kode, nomor order, resi, platform, tanpa peduli tanda baca', () => {
  const p = po({ purchaseCode: '#P26121802', supplierOrderNumber: 'INV/20261218/MPL/5093', supplierTrackingNumber: 'JP77 1884-6201' });
  assert.equal(poCode(p), 'PO26121802');
  for (const q of ['buku a', 'po26121802', 'mpl5093', 'jp7718846201', 'tokopedia', ' ']) assert.ok(matchesPo(p, q, 'Tokopedia'), q);
  for (const q of ['buku z', '/', 'shopee']) assert.ok(!matchesPo(p, q, 'Tokopedia'), q);
});
test('saring: platform, belum dibayar, tanggal beli', () => {
  assert.ok(passesFilter(po(), { ...NO_FILTER, platform: 'shopee', from: '2026-12-18', to: '2026-12-18' }));
  assert.ok(!passesFilter(po(), { ...NO_FILTER, pay: 'unpaid' }));
  assert.ok(passesFilter(po({ paymentStatus: 'card' }), { ...NO_FILTER, pay: 'card' }));
  assert.ok(!passesFilter(po({ paymentStatus: 'card' }), { ...NO_FILTER, pay: 'paid' }));
  assert.ok(!passesFilter(po(), { ...NO_FILTER, from: '2026-12-19' }));
  assert.equal(filterCount({ platform: 'x', pay: 'unpaid', from: 'a', to: 'b' }), 3);
});
test('ditunggu: hanya order yang stoknya kurang; yang belum dipesan dikurangi stok dan PO berjalan', () => {
  const orders = [so('S1', '2026-12-01', [['a', 2]]), so('S2', '2026-12-02', [['a', 1], ['b', 1]]), so('S3', '2026-12-03', [['c', 1]]), so('S4', '2026-12-04', [['c', 2]])];
  const deps = { stockOf: (id: string) => (id === 'c' ? 2 : 0), isUnpaidTransfer: () => false };
  const p = po({ items: [it('a', 2), it('c', 1)] });
  const needs = buyerNeeds(buildPendingQueue(orders, deps), [p]);
  assert.deepEqual(waitersOf(p, needs.waiting).map((o) => o.id), ['S1', 'S2', 'S4']);
  // a: butuh 3, dipesan 2. b: butuh 1. c: S3 memakai 1, sisa 1, S4 butuh 2, dipesan 1
  assert.deepEqual(needs.toBuy.map((b) => [b.bookId, b.qty]), [['a', 1], ['b', 1]]);
  assert.deepEqual(waitersOf({ ...p, status: 'received' }, needs.waiting), []);
  assert.deepEqual(readyAfter(orders, deps, new Map([['a', 2]])).map((o) => o.id), ['S1']);
  assert.deepEqual(readyAfter(orders, deps, new Map([['a', 1]])).map((o) => o.id), []);
});
test('sedang dipesan: buku batal dan yang sudah datang tidak dihitung', () => {
  const list = [po({ id: '1', status: 'partial', items: [it('a', 3, { qtyReceived: 1 }), it('b', 1, { isCancelled: true })] }), po({ id: '2', status: 'received' })];
  assert.deepEqual(onOrder('a', list).map((o) => o.qty), [2]);
  assert.deepEqual([onOrder('b', list), onOrder('a', list, '1')], [[], []]);
});
test('baris: teks tiap tahap', () => {
  const row = (p: any, w = 0) => { const t = poRowText(p, w, now); return [t.qty, t.info, t.sub]; };
  assert.deepEqual(row(po(), 2), ['2 buku, ditunggu 2 order', 'Dibeli 18 Des', '']);
  assert.deepEqual(row(po({ isShipped: true, shippedAt: at('2026-12-19') })), ['2 buku', 'Dikirim 19 Des', 'Resi belum diisi']);
  assert.deepEqual(row(po({ purchaseDate: at('2026-12-08'), isShipped: true, isArrivedAtForwarder: true, arrivedAtForwarderAt: at('2026-12-13') })), ['2 buku', '12 hari sejak dibeli', 'Sampai ekspedisi 13 Des']);
  assert.deepEqual(row(po({ status: 'partial', items: [it('a', 5, { qtyReceived: 2 })] })), ['2 dari 5 buku sudah datang', 'Dibeli 18 Des', '']);
  assert.deepEqual(row(po({ status: 'received', kodeEkspedisi: 'AX2', receipts: [{ receivedDate: at('2026-12-19'), receivedQty: 2 }] })), ['2 buku', 'Diterima 19 Des', 'AX2']);
  assert.equal(poLabel(po({ items: [it('a', 1), it('b', 1), it('c', 1, { isCancelled: true })] })), 'Buku A +1 judul');
});
test('langkah: tanggal yang belum terjadi kosong', () => {
  assert.deepEqual(poSteps(po({ isShipped: true, shippedAt: at('2026-12-19') }), now).map((s) => [s.date, s.state]), [['18 Des', 'done'], ['19 Des', 'now'], ['', 'next'], ['', 'next']]);
  assert.deepEqual(poSteps(po({ status: 'cancelled', cancelledAt: at('2026-12-19') }), now).map((s) => s.label), ['Dibeli', 'Dibatalkan']);
});
test('tindakan: sesuai tahap dan izin', () => {
  assert.equal(mainPoAction(po(), all)?.key, 'ship');
  assert.equal(mainPoAction(po({ isShipped: true }), all)?.key, 'arrive');
  assert.equal(mainPoAction(po({ isShipped: true, isArrivedAtForwarder: true }), { ...all, receive: false }), null);
  assert.equal(mainPoAction(po({ status: 'partial' }), all)?.key, 'receive');
  assert.equal(mainPoAction(po(), { edit: false, receive: true }), null);
  assert.deepEqual(keys(po()), ['edit', 'receive', 'close', 'remove']);
  assert.deepEqual(keys(po({ isShipped: true })), ['edit', 'receive', 'unship', 'close', 'remove']);
  // Yang sudah ada isinya tidak boleh dihapus: stoknya sudah masuk
  assert.deepEqual(keys(po({ status: 'partial', items: [it('a', 5, { qtyReceived: 2 })] })), ['edit', 'ship', 'close', 'revert']);
  assert.deepEqual(keys(po({ status: 'received', items: [it('a', 2, { qtyReceived: 2 })] })), ['revert', 'edit']);
  assert.deepEqual(keys(po({ status: 'cancelled' })), ['revert', 'remove']);
});

process.exit(failed ? 1 : 0);
