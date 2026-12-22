// Uji rincian lengkap order desktop (src/lib/order-detail.ts).
// Jalankan: npx tsx scripts/test-order-detail.ts
import assert from 'node:assert/strict';
import { canDropLeftover, detailActions, detailFacts, detailSteps, isMarketplaceOrder, openPurchase, orderReason } from '../src/lib/order-detail';
import type { Row } from '../src/lib/sales-row-view';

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
const so = (extra: any = {}): any => ({
  id: 'x', orderCode: '#S1', orderDate: at('2026-12-02'), status: 'draft', buyerType: 'langsung', paymentMethod: 'COD',
  customerName: 'NIA CONTOH', customerPlatformName: 'nia', platformChannel: 'WhatsApp', phoneNumber: '0900000001', pickupLogistics: '7-Eleven', pickupDetails: 'Toko 123456',
  items: [{ bookId: 'a', bookName: 'Buku A', qty: 1 }, { bookId: 'b', bookName: 'Buku B', qty: 1 }], ...extra,
});
const reason = (row: Row, extra: any = {}) => orderReason(row, { purchaseOrders: [], stockReady: true, canShip: true, canViewAmount: true, now, ...extra });
const miss = (bookId: string, physical: number, need: number, heldFor: string[] = []) => ({ bookId, bookName: `Buku ${bookId.toUpperCase()}`, physical, need, heldFor });
const facts = (o: any, extra: any = {}) => detailFacts(o, { courier: '7-Eleven', unpaidTransfer: false, bankAccount: '', name: 'Nia Contoh', now, ...extra });
const owner = { canEdit: true, canIncome: true, isOwner: true };
const labels = (row: Row, o = owner) => { const a = detailActions(row, o); return { main: a.main?.label, side: a.side.map((x) => x.label), split: a.split?.label, more: a.more.map((x) => x.label) }; };

test('menunggu stok: buku yang ditunggu dan PO-nya', () => {
  const row: Row = { order: so(), group: 'wait', entry: { order: so(), group: 'wait', missing: [miss('a', 0, 1)] } };
  assert.deepEqual(reason(row), { tone: 'warn', head: 'Menunggu stok, sudah 17 hari.', text: 'Tinggal Buku A. Belum dipesan ke supplier.' });
  const purchaseOrders = [{ status: 'pending', purchaseDate: at('2026-12-08'), items: [{ bookId: 'a', qty: 5 }] }];
  assert.equal(reason(row, { purchaseOrders }).text, 'Tinggal Buku A. Sudah dipesan ke supplier 8 Des, belum datang.');
  const both: Row = { ...row, entry: { ...row.entry!, missing: [miss('a', 0, 1), miss('b', 0, 1)] } };
  assert.equal(reason(both, { purchaseOrders }).text, 'Menunggu Buku A dan Buku B. Buku B belum dipesan ke supplier.');
  const single: Row = { ...row, order: so({ items: [{ bookId: 'a', bookName: 'Buku A', qty: 1 }] }) };
  assert.equal(reason(single, { purchaseOrders }).text, 'Buku A sudah dipesan ke supplier 8 Des, belum datang.');
  assert.equal(reason(single).text, 'Buku A belum dipesan ke supplier.');
  const taken: Row = { ...row, entry: { ...row.entry!, missing: [miss('a', 2, 1, ['#S9'])] } };
  assert.equal(reason(taken).text, 'Stok Buku A ada, tapi sudah dijatah untuk #S9.');
  assert.equal(reason(row, { stockReady: false }).head, 'Mengecek stok gudang…');
});
test('PO: yang sudah datang, batal, atau bukunya dibatalkan tidak dihitung', () => {
  const po = (extra: any) => ({ status: 'pending', purchaseDate: at('2026-12-08'), items: [{ bookId: 'a', qty: 5 }], ...extra });
  assert.ok(openPurchase('a', [po({})]));
  assert.ok(openPurchase('a', [{ status: 'partial', bookId: 'a', qty: 5, qtyReceived: 2, purchaseDate: at('2026-12-01') }]));
  for (const p of [po({ status: 'received' }), po({ status: 'cancelled' }), po({ items: [{ bookId: 'a', qty: 5, qtyReceived: 5 }] }), po({ items: [{ bookId: 'a', qty: 5, isCancelled: true }] }), po({ items: [{ bookId: 'b', qty: 5 }] })]) assert.equal(openPurchase('a', [p]), null);
});
test('alasan tahap lain', () => {
  assert.equal(reason({ order: so({ status: 'packed' }), group: 'resi' }).head, 'Siap dikirim.');
  assert.equal(reason({ order: so({ status: 'packed' }), group: 'resi' }, { canShip: false }).head, 'Stok gudangnya minus.');
  assert.equal(reason({ order: so({ status: 'shipped', shippedAt: at('2026-12-15') }), group: 'shipped' }).head, 'Menunggu diambil pembeli, sudah 4 hari.');
  const done = (paymentStatus?: string, extra = {}) => reason({ order: so({ status: 'completed', paymentStatus }), group: 'done' }, extra).text;
  assert.deepEqual([done('paid'), done('unpaid'), done(), done('paid', { canViewAmount: false })], ['Uangnya sudah tercatat masuk.', 'Uangnya belum lunas di Piutang.', '', '']);
  assert.equal(reason({ order: so({ status: 'cancelled', precedingStatus: 'returned', diambilAt: at('2026-12-10') }), group: 'cancel' }).text, 'Paketnya tidak diambil pembeli dan sudah kembali 10 Des.');
});
test('langkah: nama pembuat dan paket return yang sudah kembali', () => {
  assert.equal(detailSteps(so(), 'Felix', now)[0].date, '2 Des, oleh Felix');
  assert.equal(detailSteps(so(), '', now)[0].date, '2 Des');
  const back = detailSteps(so({ status: 'cancelled', precedingStatus: 'returned', returnedAt: at('2026-12-09'), diambilAt: at('2026-12-10') }), '', now);
  assert.deepEqual(back.map((s) => s.label), ['Pending', 'Dikemas', 'Dikirim', 'Return', 'Paket kembali']);
  assert.deepEqual([back[4].date, back[4].state, back[3].state], ['10 Des', 'now', 'done']);
});
test('data: hanya yang terisi, teks kirim berisi nama, telepon, toko', () => {
  const [send, rest] = facts(so({ orderNumber: 'IP1', orderType: 'Meta Ads', status: 'packed', shipment: { shippingNumber: 'E801' }, addressPhotoUrl: 'foto' }));
  assert.equal(send.sendText, 'Nia Contoh\n0900000001\n7-Eleven Toko 123456');
  assert.deepEqual(send.facts.map((f) => f.label), ['Nomor resi', 'Telepon', '7-Eleven', 'Foto alamat']);
  assert.deepEqual(rest.facts.map((f) => f.label), ['Nomor order', 'Nama akun', 'Bayar', 'Campaign']);
  const market = facts(so({ buyerType: 'marketplace', platformChannel: 'Shopee', customerName: '', orderNumber: '261202K8MWQ21Z' }));
  assert.deepEqual(market.map((g) => [g.title, g.facts.map((f) => f.label)]), [['Pesanan Shopee', ['Nomor order', 'Nama akun', 'Nomor resi']]]);
  assert.ok(market[0].facts[2].soft);
});
test('data: rekening pribadi hanya untuk Post Office, hubungan SO bisa dibuka', () => {
  const has = (o: any, extra: any) => facts(o, extra).some((g) => g.facts.some((f) => f.label === 'Rekening'));
  assert.deepEqual([has(so(), { bankAccount: '123' }), has(so(), { courier: 'Post Office', bankAccount: '123' }), has(so(), { courier: 'Post Office' })], [false, true, false]);
  const linked = facts(so({ parentOrderCode: 'S9', childOrderCodes: ['#S10'] })).flatMap((g) => g.facts).filter((f) => f.open?.orderCode);
  assert.deepEqual(linked.map((f) => [f.label, f.value]), [['Bagian dari', '#S9'], ['Sisanya di', '#S10']]);
  const iopen = facts(so({ iopenAutoOrder: { state: 'failed', error: 'Toko tidak ada' } })).flatMap((g) => g.facts).find((f) => f.label === 'Auto iOPEN');
  assert.deepEqual([iopen?.value, iopen?.tone], ['Gagal: Toko tidak ada', 'red']);
});
test('tombol: satu utama, sisanya satu kali saja', () => {
  const wait: Row = { order: so({ buyerType: 'marketplace', platformChannel: 'Shopee' }), group: 'wait', entry: { order: so(), group: 'wait', missing: [miss('a', 0, 1)] } };
  assert.deepEqual(labels(wait), { main: undefined, side: ['Cetak invoice', 'Edit order'], split: 'Kirim sebagian', more: ['Pin order', 'Rekomendasi buku', 'Hapus order', 'Refund Marketplace'] });
  const packed: Row = { order: so({ status: 'packed', shipment: { shippingNumber: 'E801' } }), group: 'resi' };
  assert.deepEqual(labels(packed), { main: 'Kirim', side: ['Cetak resi'], split: undefined, more: ['Ubah resi', 'Cetak invoice', 'Kembalikan ke Pending', 'Edit data order'] });
  assert.ok(!labels(packed, { ...owner, isOwner: false }).more.includes('Edit data order'));
  assert.deepEqual(labels(packed, { canEdit: false, canIncome: false, isOwner: false }), { main: undefined, side: ['Cetak invoice'], split: undefined, more: ['Rekomendasi buku'] });
});
test('refund hanya Marketplace; SO sisa bisa dibatalkan', () => {
  const ready = (o: any): Row => ({ order: o, group: 'ready' });
  assert.ok(!labels(ready(so())).more.includes('Refund Marketplace'));
  assert.ok(labels(ready(so({ buyerType: 'marketplace' }))).more.includes('Refund Marketplace'));
  assert.ok(!labels(ready(so({ buyerType: 'marketplace', isMarketplaceRefunded: true }))).more.includes('Refund Marketplace'));
  assert.ok(isMarketplaceOrder(so({ buyerType: undefined, platformOrder: 'Shopee' })));
  const left = so({ parentOrderId: 'p' });
  assert.ok(canDropLeftover(left) && labels(ready(left)).more.includes('Tidak jadi dikirim'));
  assert.ok(!canDropLeftover({ ...left, status: 'shipped' }));
});

test('alasan Menunggu transfer: sebut ke mana sesudah lunas', () => {
  const order = so({ paymentMethod: 'Transfer' });
  const row = (entry: any): Row => ({ order, group: 'transfer', entry: { order, missing: [], unpaid: true, ...entry } });
  assert.deepEqual(reason(row({ group: 'hold', hold: 'transfer' })), { tone: 'warn', head: 'Menunggu transfer.', text: 'Stoknya ada dan disisihkan. Begitu diterima, langsung Siap dikemas.' });
  assert.equal(reason(row({ group: 'hold', hold: 'pin' })).text, 'Stoknya ada dan disisihkan. Begitu diterima, pindah ke Tertahan.');
  assert.equal(reason(row({ group: 'wait', missing: [{ bookId: 'a', bookName: 'A', need: 1, physical: 0, heldFor: [] }] })).text, 'Stoknya belum cukup. Begitu diterima, pindah ke Menunggu stok.');
});

if (failed) { console.log(`\n${failed} gagal`); process.exit(1); }
console.log('\nSemua lulus');
