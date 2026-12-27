// Uji form Orderan Baru desktop: pembeli lama, kelengkapan, dan ke mana order masuk.
// Jalankan: npx tsx scripts/test-order-form.ts
import assert from 'node:assert/strict';
import { buyerHistory, buyerNotes, buyerRecord, findBuyers, pastBuyers, phoneDigits } from '../src/lib/order-buyers';
import { findSameOrderNumber, formProblems, orderOutcome, partnerCommission, reservedStock, stockLabel, willOrderAt } from '../src/lib/order-form';
import { isValidOrderPhone } from '../src/lib/order-data';
import { buildPendingQueue } from '../src/lib/sales-queue';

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

const now = new Date('2026-12-19T09:00:00').getTime();
const at = (d: string) => ({ seconds: new Date(`${d}T12:00:00`).getTime() / 1000 });
const so = (code: string, date: string, extra: any = {}): any => ({
  id: code, orderCode: `#${code}`, orderDate: at(date), status: 'draft', buyerType: 'langsung', paymentMethod: 'COD',
  customerName: 'SARI CONTOH', customerPlatformName: 'sari.contoh', platformChannel: 'WhatsApp', phoneNumber: '0900000001', pickupLogistics: '7-Eleven',
  items: [{ bookId: 'a', bookName: 'Buku A', qty: 1 }], ...extra,
});
const deps = (stock: Record<string, number>) => ({
  stockOf: (id: string) => stock[id] || 0,
  isUnpaidTransfer: (o: any) => o.paymentMethod === 'Transfer' && o.paymentStatus !== 'paid',
});
const book = (bookId: string, qty = 1) => ({ bookId, bookName: `Buku ${bookId.toUpperCase()}`, qty });

test('pembeli lama: digabung dari nomor telepon, data dari order terakhir', () => {
  const list = pastBuyers([
    so('S2', '2026-12-05', { phoneNumber: '+886 900-000-001', pickupDetails: 'Toko baru', customerPlatformName: 'sari.baru' }),
    so('S1', '2026-11-01', { status: 'completed' }),
    so('S3', '2026-12-06', { phoneNumber: '0900000002', customerName: 'DEWI' }),
    so('M1', '2026-12-07', { buyerType: 'marketplace', customerName: '' }),
  ]);
  assert.deepEqual(list.map((b) => [b.name, b.orders.length, b.pending.length]), [['Dewi', 1, 1], ['Sari Contoh', 2, 1]]);
  assert.equal(list[1].last.pickupDetails, 'Toko baru');
  assert.equal(phoneDigits('+886900000001'), '0900000001');
});
test('pembeli tanpa telepon dikenali dari akun di kanal yang sama', () => {
  const o = { phoneNumber: '' };
  assert.equal(pastBuyers([so('1', '2026-12-01', o), so('2', '2026-12-02', o)]).length, 1);
  assert.equal(pastBuyers([so('1', '2026-12-01', o), so('2', '2026-12-02', { ...o, platformChannel: 'LINE' })]).length, 2);
  assert.equal(pastBuyers([so('1', '2026-12-01', { ...o, customerPlatformName: '' })]).length, 0);
});
test('cari pembeli: nama, akun, telepon; minimal 2 huruf', () => {
  const list = pastBuyers([so('1', '2026-12-01')]);
  for (const q of ['sari', 'SARI.CON', '0900 000', '900000001']) assert.equal(findBuyers(list, q).length, 1, q);
  for (const q of ['s', 'budi', '0911', '  ']) assert.equal(findBuyers(list, q).length, 0, q);
});
test('catatan: order yang bisa digabung dan paket yang tidak diambil', () => {
  const back = so('S1', '2026-11-01', { status: 'cancelled', precedingStatus: 'returned' });
  const open = so('S2', '2026-12-05', { items: [book('a', 2), book('b')] });
  const [b] = pastBuyers([back, open]);
  const notes = buyerNotes(b, true, undefined, now);
  assert.equal(notes[0].text, 'Order #S2 (3 buku) belum dikirim, bisa digabung.');
  assert.equal(notes[0].order?.id, 'S2');
  assert.equal(notes[1].text, 'Sari Contoh pernah tidak mengambil 1 paket, terakhir order 1 Nov. Pertimbangkan minta Transfer.');
  assert.equal(buyerNotes(b, false, 'S2', now).length, 1);
  assert.equal(buyerRecord(b), '2 order, 1 tidak diambil');
  assert.equal(buyerRecord(pastBuyers([so('1', '2026-12-01', { status: 'completed' })])[0]), '1 order, selalu diambil');
  // Dibatalkan biasa bukan paket yang tidak diambil
  assert.equal(pastBuyers([so('1', '2026-12-01', { status: 'cancelled' })])[0].missed.length, 0);
});
test('riwayat pembeli di rincian', () => {
  const all = [so('S1', '2026-10-01', { status: 'completed' }), so('S2', '2026-11-01', { status: 'returned' }), so('S3', '2026-12-01', { status: 'shipped' }), so('S4', '2026-12-05')];
  assert.equal(buyerHistory(all, all[3]), 'Order ke-4 dari Sari. Sebelumnya: 1 selesai, 1 tidak diambil, 1 masih berjalan.');
  assert.equal(buyerHistory([all[0]], all[0]), 'Order pertama dari Sari.');
  assert.equal(buyerHistory(all, all[0]), 'Order pertama dari Sari. Setelah ini ada 3 order lagi.');
  assert.equal(buyerHistory(all, so('X', '2026-12-01', { buyerType: 'marketplace' })), '');
  // SO sisa kirim sebagian bukan order tersendiri
  const rest = so('S5', '2026-12-06', { parentOrderId: 'S4' });
  assert.equal(buyerHistory([...all, rest], rest), '');
});
test('telepon: aturan lama tetap', () => {
  for (const ok of ['0912345678', '0912-345-678', '+886912345678', '886912345678']) assert.ok(isValidOrderPhone(ok), ok);
  for (const no of ['', '912345678', '09123', '09123456789', '+12']) assert.ok(!isValidOrderPhone(no), no);
});
test('kelengkapan: yang kurang disebut berurutan', () => {
  const empty = { customerName: '', customerPlatformName: '', phoneNumber: '', items: [] };
  assert.deepEqual(formProblems({ ...empty, buyerType: 'langsung' }).map((p) => p.field), ['customerName', 'customerPlatformName', 'phoneNumber', 'books']);
  assert.deepEqual(formProblems({ ...empty, buyerType: 'marketplace' }).map((p) => p.field), ['customerPlatformName', 'books']);
  const full = { buyerType: 'langsung' as const, customerName: 'Sari', customerPlatformName: 'sari', phoneNumber: '0912345678' };
  assert.deepEqual(formProblems({ ...full, items: [book('a')] }), []);
  const unmatched = formProblems({ ...full, items: [book('a'), book('unknown')] });
  assert.deepEqual(unmatched.map((p) => [p.field, p.short, p.draftOk]), [['match', '1 buku belum cocok', true]]);
  assert.equal(formProblems({ ...full, customerName: 'x'.repeat(101), items: [book('a')] })[0].text, 'Maksimal 100 huruf');
});
test('nomor order dobel: spasi dan huruf kecil diabaikan, yang batal tidak dihitung', () => {
  const all = [so('S1', '2026-12-01', { orderNumber: '261201AB' }), so('S2', '2026-12-01', { orderNumber: '99', status: 'cancelled' })];
  assert.equal(findSameOrderNumber(all, ' 261201 ab ')?.id, 'S1');
  assert.equal(findSameOrderNumber(all, '261201AB', 'S1'), undefined);
  assert.equal(findSameOrderNumber(all, '99'), undefined);
  assert.equal(findSameOrderNumber(all, ''), undefined);
});
test('tujuan order: siap, menunggu, tertahan', () => {
  const o = so('baru', '2026-12-19');
  assert.deepEqual([orderOutcome(o, [], deps({ a: 1 })).place, orderOutcome(o, [], deps({})).why], ['Siap dikemas', 'Buku A belum cukup stoknya.']);
  assert.deepEqual(
    [orderOutcome({ ...o, paymentMethod: 'Transfer' }, [], deps({ a: 1 })).place, orderOutcome({ ...o, paymentMethod: 'Transfer' }, [], deps({ a: 1 })).why],
    ['Menunggu transfer', 'Lanjut setelah transfernya diterima.'],
  );
  assert.equal(orderOutcome({ ...o, perluKonfirmasiSebelumKirim: true }, [], deps({ a: 1 })).why, 'Lanjut setelah pembeli setuju dikirim.');
  assert.equal(orderOutcome({ ...o, estimatedShippingDate: '2099-01-02' }, [], deps({ a: 1 }), now).why, 'Siap dikemas mulai 2 Jan 2099.');
  // Transfer belum lunas tetap Menunggu transfer walau stoknya kurang, sama seperti di daftar; buku yang kurang ikut disebut
  const short = orderOutcome({ ...o, paymentMethod: 'Transfer' }, [], deps({}));
  assert.deepEqual([short.place, short.why, short.missing.length], ['Menunggu transfer', 'Lanjut setelah transfernya diterima. Buku A belum cukup stoknya.', 1]);
});
test('tujuan order: jatah order yang lebih lama ikut dihitung, order yang diedit tidak dihitung dua kali', () => {
  const o = so('baru', '2026-12-19'), old = so('lama', '2026-12-01');
  const r = orderOutcome(o, [old], deps({ a: 1 }));
  assert.deepEqual([r.place, r.why], ['Menunggu stok', 'Stok Buku A sudah dijatah untuk order yang lebih lama.']);
  assert.equal(orderOutcome(o, [old], deps({ a: 2 })).place, 'Siap dikemas');
  assert.equal(orderOutcome({ ...old, customerNote: 'x' }, [old], deps({ a: 1 })).place, 'Siap dikemas');
});
test('label stok: jatah dan PO', () => {
  const queue = buildPendingQueue([so('1', '2026-12-01', { items: [book('a', 2)] }), so('2', '2026-12-02', { items: [book('b')] })], deps({ a: 5 }));
  assert.deepEqual([...reservedStock(queue)], [['a', 2]]);
  assert.deepEqual([...reservedStock(queue, '1')], []);
  assert.equal(stockLabel(5, 2, 3).text, 'Stok 5, 2 sudah dijatah');
  assert.equal(stockLabel(5, 0, 5).text, 'Stok 5');
  assert.deepEqual(stockLabel(2, 2, 0), { text: 'Stok 2, semua sudah dijatah, perlu PO', low: true });
  assert.equal(stockLabel(0, 0, 4).text, 'Stok kosong, sudah ada PO');
});
test('Auto iOPEN hanya disebut kalau saklarnya nyala dan datanya cocok', () => {
  const o = so('baru', '2026-12-19');
  const at = (x: any, iopen = true, famistore = true) => willOrderAt({ ...o, ...x }, { iopen, famistore });
  assert.deepEqual([at({}), at({}, false), at({ orderNumber: '5' }), at({ pickupLogistics: 'FamilyMart' }), at({ isDraft: true })], ['iOPEN', '', '', '', '']);
  const fami = { pickupLogistics: 'FamilyMart', platformOrder: 'FamiStore' };
  assert.deepEqual([at(fami), at(fami, true, false), at({ ...fami, orderNumber: 'L26C2709N6' })], ['FamiStore', '', '']);
});
test('komisi reseller: persen, nominal, dan barang ko-produksi', () => {
  const items = [{ bookId: 'a', lineTotal: 30000 }, { bookId: 'b', lineTotal: 10000 }];
  assert.deepEqual(partnerCommission({ id: 'p', name: 'P', komisiMode: 'persen', komisiValue: 10 }, items), { cents: 4000, percent: 10 });
  assert.deepEqual(partnerCommission({ id: 'p', name: 'P', komisiMode: 'nominal', komisiValue: 5000 }, items), { cents: 5000 });
  assert.equal(partnerCommission({ id: 'p', name: 'P', komisiValue: 10, coProducedBooks: [{ bookId: 'b' } as any] }, items).cents, 3000);
  assert.equal(partnerCommission({ id: 'p', name: 'P' }, items).cents, 0);
  assert.equal(partnerCommission(undefined, items).cents, 0);
});

if (failed) { console.log(`\n${failed} gagal`); process.exit(1); }
console.log('\nSemua lulus');
