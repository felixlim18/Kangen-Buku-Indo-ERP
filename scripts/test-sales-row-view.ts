// Uji isi baris Sales Orders desktop (src/lib/sales-row-view.ts) dan format uangnya.
// Jalankan: npx tsx scripts/test-sales-row-view.ts
import assert from 'node:assert/strict';
import { formatDiscount, formatNTDShort } from '../src/lib/decimal-utils';
import { ageDays, shortDate } from '../src/lib/order-dates';
import { accountName, displayCode, displayName, draftIssue, editableFacts, mainAction, menuActions, missingText, orderFacts, orderSteps, rowText, type Row } from '../src/lib/sales-row-view';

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

const now = new Date('2026-12-18T09:00:00').getTime();
const at = (d: string) => ({ seconds: new Date(`${d}T12:00:00`).getTime() / 1000 });
const so = (extra: any = {}): any => ({
  id: 'x', orderCode: '#S261205011', orderDate: at('2026-12-05'), createdAt: at('2026-12-05'), status: 'draft',
  customerName: 'PEMBELI CONTOH', customerPlatformName: 'contoh.akun', platformChannel: 'WhatsApp', paymentMethod: 'COD',
  items: [{ bookId: 'a', bookName: 'Laut Bercerita', qty: 1 }], ...extra,
});
const text = (row: Row, extra: any = {}) => rowText(row, { courier: '7-Eleven', unpaidTransfer: false, now, ...extra });
const when = (row: Row, extra: any = {}) => { const w = text(row, extra).when; return w && [w.what, w.date, w.age, w.tone]; };
const edit = { canEdit: true, canIncome: true };
const labels = (row: Row, o = edit) => menuActions(row, o).map((a) => a.label);

test('uang: tanpa .00, diskon minus jadi tambahan', () => {
  assert.equal(formatNTDShort(180000), 'NT$ 1,800');
  assert.equal(formatNTDShort(180050), 'NT$ 1,800.50');
  assert.deepEqual([formatDiscount(4000), formatDiscount(-4000), formatDiscount(0)], ['−NT$ 40.00', '+NT$ 40.00', 'NT$ 0.00']);
});
test('tanggal: hari kalender, tahun lain ditulis', () => {
  assert.equal(ageDays(at('2026-12-05').seconds * 1000, now), 13);
  assert.equal(ageDays(at('2026-12-18').seconds * 1000, now), 0);
  assert.deepEqual([shortDate(at('2026-12-05').seconds * 1000, now), shortDate(at('2025-11-03').seconds * 1000, now)], ['5 Des', '3 Nov 2025']);
});
test('nama: huruf besar jadi biasa, akun dan Mandarin dibiarkan', () => {
  assert.equal(displayName(so()), 'Pembeli Contoh');
  assert.equal(displayName(so({ customerName: 'M. NUR-AINI' })), 'M. Nur-Aini');
  assert.equal(displayName(so({ customerName: '陳小姐' })), '陳小姐');
  assert.equal(displayName(so({ customerName: '', customerPlatformName: 'AKUN_toko' })), 'AKUN_toko');
  assert.equal(displayCode(so()), '#S261205011');
});
test('siap dikemas tapi bukunya ditunggu order lebih awal', () => {
  const old = (date: string) => ({ order: so({ id: date, orderDate: at(date) }), bookIds: ['a'] });
  const row = (...dates: string[]): Row => ({ order: so(), group: 'ready', entry: { order: so(), group: 'ready', missing: [], ahead: dates.map(old) } });
  assert.deepEqual([text(row('2026-12-02')).qty, text(row('2026-12-02')).qtyTone], ['1 buku, 1 ditunggu order 2 Des', 'amber']);
  assert.equal(text(row('2026-12-02', '2026-12-03')).qty, '1 buku, 1 ditunggu 2 order lebih awal');
});
test('siap dikemas: tanggal, umur, judul, jumlah', () => {
  const t = text({ order: so({ items: [{ bookId: 'a', bookName: 'Laut Bercerita', qty: 2 }, { bookId: 'b', bookName: 'Pulang', qty: 1 }, { bookId: 'c', bookName: 'Hujan', qty: 1, markedTertinggal: true }] }), group: 'ready' });
  assert.deepEqual([t.title, t.more, t.qty, t.info, t.sub, t.who], ['Laut Bercerita', ' +1 judul', '3 buku', '', '', 'Pembeli Contoh, dipesan 5 Des']);
  assert.deepEqual(when({ order: so(), group: 'ready' }), ['Dipesan', '5 Des', '13 hari', 'soft']);
  // Di hasil pencarian semua status bercampur, jadi tanggalnya tetap ditulis dengan kata kerjanya
  assert.equal(when({ order: so(), group: 'wait' }, { searching: true }), null);
  assert.equal(text({ order: so(), group: 'wait' }, { searching: true }).sub, 'dipesan 5 Des');
  assert.deepEqual(['2026-12-03', '2026-11-26', '2026-12-18'].map((d) => when({ order: so({ orderDate: at(d) }), group: 'ready' })), [
    ['Dipesan', '3 Des', '15 hari', 'amber'], ['Dipesan', '26 Nov', '22 hari', 'red'], ['Dipesan', '18 Des', 'Hari ini', 'soft'],
  ]);
});
test('menunggu stok: sebut buku yang kurang, atau stoknya kalau judulnya cuma satu', () => {
  const missing = (bookName: string, physical = 0, need = 1) => ({ bookId: bookName, bookName, need, physical, heldFor: [] });
  const wait = (order: any, ...list: any[]) => text({ order, group: 'wait', entry: { order, group: 'wait', missing: list } });
  const two = so({ items: [{ bookId: 'a', bookName: 'Laut Bercerita', qty: 1 }, { bookId: 'b', bookName: 'Pulang', qty: 1 }] });
  const t = wait(two, missing('Pulang'));
  assert.deepEqual([t.qty, t.qtyTone], ['2 buku, menunggu Pulang', 'amber']);
  assert.equal(wait(so(), missing('Laut Bercerita')).qty, '1 buku, stok kosong');
  assert.equal(wait(so({ items: [{ bookId: 'a', bookName: 'Laut Bercerita', qty: 3 }] }), missing('Laut Bercerita', 2, 3)).qty, '3 buku, stok 2');
  assert.equal(wait(so(), missing('Laut Bercerita', 1, 1)).qty, '1 buku, stok sudah dijatah');
  assert.equal(wait(so()).qty, '1 buku');
});
test('tertahan: alasan dan tombol yang membereskannya', () => {
  const order = so({ estimatedShippingDate: '2026-12-20' });
  const row = (hold: any): Row => ({ order, group: 'hold', entry: { order, group: 'hold', hold, missing: [] } });
  const pair = (hold: any) => [text(row(hold)).info, mainAction(row(hold), edit)?.label];
  assert.deepEqual(pair('pin'), ['Di-pin', 'Lepas pin']);
  assert.deepEqual(pair('transfer'), ['Transfer belum lunas', 'Terima transfer']);
  assert.deepEqual(pair('date'), ['Minta dikirim 20 Des', 'Ubah tanggal']);
  assert.deepEqual(pair('confirm'), ['Perlu konfirmasi', 'Sudah setuju']);
  assert.equal(mainAction(row('transfer'), { canEdit: true, canIncome: false }), null);
});
test('siap dikirim: yang diperingatkan tanggalnya, bukan resinya', () => {
  const packed = (extra: any = {}) => text({ order: so({ status: 'packed', packedAt: at('2026-12-17'), shipment: { shippingNumber: 'E1' }, ...extra }), group: 'resi' });
  const t = packed({ estimatedShippingDate: '2099-12-30' });
  assert.deepEqual([t.info, t.infoTone, t.sub, t.subTone], ['E1', 'ink', 'minta dikirim 30 Des 2099', 'amber']);
  assert.equal(packed().sub, '');
  assert.deepEqual([packed().when?.what, packed().when?.date, packed().when?.age], ['Dikemas', '17 Des', '1 hari']);
});
test('draft: Shopee rapi bisa langsung, yang lain dicek dulu', () => {
  const shopee = { isDraft: true, buyerType: 'marketplace', platformChannel: 'Shopee', orderNumber: '261218ABC', customerName: '', paymentMethod: '' };
  assert.equal(draftIssue(so(shopee)), null);
  assert.equal(draftIssue(so({ ...shopee, customerNote: '[Import Shopee] Tanggal order tidak terbaca' })), 'check');
  assert.equal(draftIssue(so({ ...shopee, items: [{ bookId: 'unknown', bookName: 'X', qty: 1 }] })), 'match');
  assert.equal(draftIssue(so({ isDraft: true, buyerType: 'langsung' })), 'check');
  assert.equal(draftIssue(so({ isDraft: true, buyerType: 'langsung', parentOrderId: 'induk' })), null);
  assert.equal(draftIssue(so({ isDraft: true, buyerType: 'langsung', parentOrderId: 'induk', pickupLogistics: '7-Eleven', totalPrice: 30000 })), 'check'); // bisa memicu Auto iOPEN
  assert.equal(draftIssue(so({ isDraft: true, buyerType: 'langsung', parentOrderId: 'induk', pickupLogistics: '7-Eleven', totalPrice: 0 })), null); // NT$ 0 tidak ikut iOPEN
  const t = text({ order: so(shopee), group: 'draft' }, { courier: '' });
  assert.deepEqual([t.courier, t.pay, t.info], ['Lewat Shopee', '', 'Lengkap']);
});
test('belum ada resi: sumbernya dan tombolnya', () => {
  const packed = (orderNumber: string): Row => ({ order: so({ status: 'packed', packedAt: at('2026-12-18'), orderNumber }), group: 'noresi' });
  assert.deepEqual([text(packed('260922PH3B4R6P')).info, mainAction(packed('260922PH3B4R6P'), edit)?.key], ['Dari Shopee', 'getResi']);
  assert.deepEqual([text(packed('')).info, mainAction(packed(''), edit)?.key], ['Isi manual', 'fillResi']);
  assert.equal(text(packed(''), { searching: true }).info, 'Belum ada resi');
});
test('belum ada resi: Shopee dan iOPEN bisa diisi manual dari menu', () => {
  const packed = (orderNumber: string): Row => ({ order: so({ status: 'packed', packedAt: at('2026-12-18'), orderNumber }), group: 'noresi' });
  const fill = (row: Row, o = edit) => menuActions(row, o).some((a) => a.key === 'fillResi' && a.label === 'Isi resi');
  assert.deepEqual([mainAction(packed('260922PH3B4R6P'), edit)?.key, fill(packed('260922PH3B4R6P'))], ['getResi', true]);
  assert.deepEqual([mainAction(packed(''), edit)?.key, fill(packed(''))], ['fillResi', false]);
  assert.equal(fill(packed('260922PH3B4R6P'), { canEdit: false, canIncome: false }), false);
  assert.equal(fill(packed(''), { canEdit: false, canIncome: false }), false);
});
test('belum ada resi: transfer 7-ELEVEN dan FamilyMart bisa diambil tanpa nomor order', () => {
  const packed = (o: object): Row => ({ order: so({ status: 'packed', packedAt: at('2026-12-18'), orderNumber: '', buyerType: 'langsung', ...o }), group: 'noresi' });
  const family = packed({ paymentMethod: 'Transfer', pickupLogistics: 'FamilyMart' });
  assert.deepEqual([text(family).info, mainAction(family, edit)?.key], ['Dari FamilyMart', 'getResi']);
  assert.equal(mainAction(packed({ paymentMethod: 'Transfer', pickupLogistics: '7-Eleven' }), edit)?.key, 'getResi');
  assert.equal(mainAction(packed({ paymentMethod: 'COD', pickupLogistics: '7-Eleven' }), edit)?.key, 'fillResi');
});
test('hasil cari: order terkirim menawarkan Salin resi', () => {
  const row: Row = { order: so({ status: 'shipped', shippedAt: at('2026-12-15'), shipment: { shippingNumber: 'E80120031092' } }), group: 'shipped' };
  assert.equal(mainAction(row, edit)?.label, 'Selesai');
  assert.equal(mainAction(row, { ...edit, searching: true })?.label, 'Salin resi');
  assert.deepEqual([text(row).info, text(row).sub, text(row).who], ['E80120031092', '', 'Pembeli Contoh, E80120031092']);
  assert.equal(text(row, { searching: true }).sub, 'dikirim 15 Des · 3 hari');
  assert.deepEqual([text(row, { searching: true }).info, text({ order: so(), group: 'ready' }, { searching: true }).sub], ['', 'siap dikemas']);
});
test('panel: langkah status dan data order', () => {
  const steps = (o: any) => orderSteps(o, now).map((s) => `${s.label} ${s.date} ${s.state}`);
  assert.deepEqual(steps(so({ status: 'packed', packedAt: at('2026-12-07') })), ['Pending 5 Des done', 'Dikemas 7 Des now', 'Dikirim  next', 'Selesai  next']);
  assert.deepEqual(steps(so({ status: 'returned', shippedAt: at('2026-12-08'), returnedAt: at('2026-12-17') })), ['Pending 5 Des done', 'Dikemas  done', 'Dikirim 8 Des done', 'Return 17 Des now']);
  assert.deepEqual(steps(so({ status: 'cancelled', cancelledAt: at('2026-12-06') })), ['Pending 5 Des done', 'Cancel 6 Des now']);
  const order = so({ phoneNumber: '0900-000-100', pickupDetails: 'toko 870110' });
  assert.deepEqual(orderFacts({ order, group: 'ready' }, '7-Eleven', now).map((f) => [f.label, f.value, f.copy]), [
    ['Nama pembeli', 'Pembeli Contoh', 'Pembeli Contoh'],
    ['Telepon', '0900-000-100', '0900-000-100'],
    ['Kirim lewat', '7-Eleven, toko 870110', 'toko 870110'],
  ]);
  assert.equal(accountName(order), 'contoh.akun');
  assert.equal(accountName(so({ customerPlatformName: '' })), 'Pembeli Contoh');
});
test('panel: nomor yang bisa diubah langsung', () => {
  const can = (group: Row['group'], isOwner = true, canEdit = true) => editableFacts({ order: so(), group }, { canEdit, isOwner });
  for (const g of ['ready', 'transfer', 'hold', 'wait', 'resi', 'noresi', 'shipped'] as const) assert.deepEqual(can(g), ['resi', 'orderNumber'], g);
  for (const g of ['retur', 'done', 'back', 'cancel'] as const) assert.deepEqual(can(g), [], g);
  assert.deepEqual([can('wait', false), can('noresi', false), can('shipped', false), can('wait', true, false)], [['resi', 'orderNumber'], ['resi'], [], []]);
  // Yang masih kosong tetap tampil supaya bisa diisi
  const facts = orderFacts({ order: so({ customerPlatformName: '' }), group: 'wait' }, '', now, ['resi', 'orderNumber']);
  assert.deepEqual(facts.map((f) => [f.label, f.value, f.edit]), [['Nama pembeli', 'Pembeli Contoh', undefined], ['Nomor order', '', 'orderNumber'], ['Nomor resi', '', 'resi']]);
});
test('menu ⋯ per status, dan tanpa izin edit', () => {
  const two = [{ bookId: 'a', bookName: 'A', qty: 1 }, { bookId: 'b', bookName: 'B', qty: 1 }];
  assert.deepEqual(labels({ order: so({ items: two }), group: 'ready' }), ['Edit order', 'Kirim sebagian', 'Cetak invoice', 'Pin order', 'Rekomendasi buku', 'Hapus order']);
  assert.deepEqual(labels({ order: so({ status: 'packed', shipment: { shippingNumber: 'TW1' } }), group: 'resi' }), ['Cetak resi', 'Ubah resi', 'Cetak invoice', 'Kembalikan ke Pending']);
  assert.deepEqual(labels({ order: so({ status: 'cancelled', precedingStatus: 'returned' }), group: 'cancel' }), ['Cetak invoice', 'Kembalikan ke Return', 'Rekomendasi buku']);
  assert.deepEqual(labels({ order: so(), group: 'ready' }, { canEdit: false, canIncome: false }), ['Cetak invoice', 'Rekomendasi buku']);
  assert.equal(mainAction({ order: so(), group: 'ready' }, { canEdit: false, canIncome: false }), null);
});
test('buku yang kurang: kosong, kurang, atau sudah dijatah', () => {
  const book = (physical: number, need: number, heldFor: string[] = []) => missingText({ bookId: 'a', bookName: 'A', need, physical, heldFor });
  assert.deepEqual([book(0, 1), book(1, 2), book(2, 1, ['#S1']), book(2, 1)], [
    'Stok kosong, butuh 1', 'Stok 1, butuh 2', 'Stok 2, sudah dijatah untuk #S1', 'Stok 2, sudah dijatah untuk order yang lebih lama',
  ]);
});
test('Kemas sekarang hanya kalau stoknya ada tapi dijatah', () => {
  const order = so();
  const row = (physical: number): Row => ({ order, group: 'wait', entry: { order, group: 'wait', missing: [{ bookId: 'a', bookName: 'A', need: 1, physical, heldFor: ['#1'] }] } });
  assert.equal(labels(row(1))[0], 'Kemas sekarang');
  assert.equal(labels(row(0))[0], 'Edit order');
});
test('iOPEN gagal terlihat di baris dan bisa diulang dari menu', () => {
  const row: Row = { order: so({ buyerType: 'langsung', pickupLogistics: '7-Eleven', iopenAutoOrder: { state: 'failed' } }), group: 'ready' };
  assert.deepEqual([text(row).pay, text(row).payTone], ['COD, iOPEN gagal', 'red']);
  assert.ok(labels(row).includes('Buat order iOPEN'));
});

test('Dikirim: umur paket ditulis, merah kalau lewat 30 hari', () => {
  const sent = (d: string): Row => ({ order: so({ status: 'shipped', shippedAt: at(d), shipment: { shippingNumber: 'E801' } }), group: 'shipped' });
  assert.deepEqual(when(sent('2026-11-05')), ['Dikirim', '5 Nov', '43 hari', 'red']);
  assert.deepEqual(when(sent('2026-12-11')), ['Dikirim', '11 Des', '7 hari', 'soft']);
  const found = text(sent('2026-11-05'), { searching: true });
  assert.deepEqual([found.sub, found.subTone], ['dikirim 5 Nov · 43 hari', 'red']);
});
test('order transfer yang sudah dibayar: Batalkan order, bukan Hapus order', () => {
  const paid = so({ paymentMethod: 'Transfer', amountPaid: 50000 });
  assert.ok(labels({ order: paid, group: 'ready' }).includes('Batalkan order'));
  assert.ok(!labels({ order: paid, group: 'ready' }).includes('Hapus order'));
  assert.ok(labels({ order: so({ paymentMethod: 'Transfer', amountPaid: 0 }), group: 'ready' }).includes('Hapus order'));
  assert.ok(labels({ order: so({ paymentMethod: 'Transfer', amountPaid: 50000, status: 'returned' }), group: 'back' }).includes('Kembalikan uang'));
});

test('menunggu transfer: bayar, stok, dan tombol Terima', () => {
  const order = so({ paymentMethod: 'Transfer', totalPrice: 53000 });
  const ok: Row = { order, group: 'transfer', entry: { order, group: 'hold', hold: 'transfer', unpaid: true, missing: [] } };
  const t = text(ok, { unpaidTransfer: true });
  assert.deepEqual([t.qty, t.qtyTone, t.info, t.infoTone, t.sub], ['1 buku, stok disisihkan', 'green', 'Belum dibayar', 'amber', '']);
  assert.deepEqual(when(ok), ['Dipesan', '5 Des', '13 hari', 'soft']);
  assert.deepEqual(mainAction(ok, edit), { key: 'transfer', label: 'Terima NT$ 530', tone: 'pay' });
  assert.equal(mainAction(ok, { canEdit: true, canIncome: false }), null);
  const part = { ...order, amountPaid: 30000 };
  const p: Row = { ...ok, order: part, entry: { ...ok.entry!, order: part } };
  assert.equal(text(p, { unpaidTransfer: true }).info, 'Dibayar NT$ 300, sisa NT$ 230');
  assert.equal(mainAction(p, edit)?.label, 'Terima NT$ 230');
  // Tanpa izin lihat nominal: tidak ada angka di info maupun who
  const hidden = text(p, { unpaidTransfer: true, canViewAmount: false });
  assert.equal(hidden.info, 'Dibayar sebagian');
  assert.ok(!/\d/.test(hidden.who), hidden.who);
  const none = text(ok, { unpaidTransfer: true, canViewAmount: false });
  assert.deepEqual([none.info, none.who.includes('belum dibayar')], ['Belum dibayar', true]);
  const empty: Row = { order, group: 'transfer', entry: { order, group: 'wait', unpaid: true, missing: [{ bookId: 'a', bookName: 'Laut Bercerita', need: 1, physical: 0, heldFor: [] }] } };
  assert.deepEqual([text(empty).qty, text(empty).qtyTone], ['1 buku, stok kosong', 'amber']);
  const pinned: Row = { ...ok, entry: { ...ok.entry!, hold: 'pin' } };
  assert.equal(text(pinned).sub, 'Di-pin');
  assert.equal(text(pinned, { searching: true }).subMore, ', dipesan 5 Des, di-pin');
  assert.ok(labels(ok).includes('Edit order'));
  assert.ok(!labels(ok).includes('Kemas sekarang'));
});

if (failed) { console.log(`\n${failed} gagal`); process.exit(1); }
console.log('\nSemua lulus');
