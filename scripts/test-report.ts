// Uji aturan menu Laporan (src/lib/report.ts).
// Jalankan: npx tsx scripts/test-report.ts
import assert from 'node:assert/strict';
import {
  adsOf, bucketsOf, cashOf, channelOf, counts, groupOf, goodsOf, lossOf, monthsOf, ongkirBySo, ordersIn, periodOf, plOf, poSpeedOf,
  seriesOf, slowOf, soSpeedOf, splitEmpty, statusOf, stuckOf, targetOf, topBooks, totalsOf,
} from '../src/lib/report';
import { accountsOf, byDay, clock, fromLog, hoursOf, needsCheck, NO_ACT_FILTER, passes, peopleOf, whoOf, withNames } from '../src/lib/activity-view';

let failed = 0;
const test = (name: string, fn: () => void) => {
  try { fn(); console.log(`✓ ${name}`); } catch (e: any) { failed++; console.log(`✗ ${name}\n  ${e.message}`); }
};
const ts = (d: string, h = 12) => ({ seconds: new Date(`${d}T${String(h).padStart(2, '0')}:00:00`).getTime() / 1000 });
const so = (id: string, date: string, status: string, extra: any = {}): any => ({
  id, orderCode: id, customerName: id, orderDate: ts(date), status, totalPrice: 10000, discount: 0, platformFee: 0,
  items: [{ bookId: 'a', bookName: 'Buku A', qty: 2, unitPrice: 5000, lineTotal: 10000, cogsSnapshot: 2000 }], ...extra,
});
const pick = (x: any) => ({ mode: 'bulan', month: '2026-12', from: '', to: '', year: 2026, ...x });

test('hari ini dibanding kemarin, grafiknya 7 hari terakhir; awal bulan mundur ke bulan lalu', () => {
  const p = periodOf(pick({ mode: 'hari' }), '2026-12-01');
  assert.deepEqual(p.cur, { from: '2026-12-01', to: '2026-12-01' });
  assert.deepEqual(p.prev, { from: '2026-11-30', to: '2026-11-30' });
  assert.deepEqual(p.chart, { from: '2026-11-25', to: '2026-12-01' });
  assert.equal(p.title, 'Hari ini, 1 Des 2026');
  assert.deepEqual(periodOf(pick({}), '2026-12-21').chart, { from: '2026-12-01', to: '2026-12-21' });
});
test('periode bulan berjalan dibanding tanggal yang sama bulan lalu', () => {
  const p = periodOf(pick({}), '2026-12-21');
  assert.deepEqual(p.cur, { from: '2026-12-01', to: '2026-12-21' });
  assert.deepEqual(p.prev, { from: '2026-11-01', to: '2026-11-21' });
  assert.equal(p.prevText, 'dibanding 1–21 Nov 2026');
  assert.equal(p.running, true);
});
test('bulan yang sudah lewat dibanding bulan lalu penuh; 31 Mar tidak jadi 31 Feb', () => {
  const p = periodOf(pick({ month: '2026-03' }), '2026-12-21');
  assert.deepEqual(p.cur, { from: '2026-03-01', to: '2026-03-31' });
  assert.deepEqual(p.prev, { from: '2026-02-01', to: '2026-02-28' });
  assert.equal(p.prevText, 'dibanding Februari 2026');
  const q = periodOf(pick({ month: '2026-03' }), '2026-03-31');
  assert.deepEqual(q.prev, { from: '2026-02-01', to: '2026-02-28' });
});
test('rentang dibanding jumlah hari yang sama tepat sebelumnya, tanggal terbalik ditukar', () => {
  const p = periodOf(pick({ mode: 'rentang', from: '2026-12-10', to: '2026-12-01' }), '2026-12-21');
  assert.deepEqual(p.cur, { from: '2026-12-01', to: '2026-12-10' });
  assert.deepEqual(p.prev, { from: '2026-11-21', to: '2026-11-30' });
  assert.equal(p.days, 10);
  assert.equal(p.byMonth, false);
  assert.equal(periodOf(pick({ mode: 'rentang', from: '2026-01-01', to: '2026-06-30' }), '2026-12-21').byMonth, true);
});
test('12 bulan sampai hari ini, dibanding rentang yang sama tahun lalu, per bulan', () => {
  const p = periodOf(pick({ mode: 'tahun', year: 2026 }), '2026-12-21');
  assert.deepEqual(p.cur, { from: '2026-01-01', to: '2026-12-21' });
  assert.deepEqual(p.prev, { from: '2025-01-01', to: '2025-12-21' });
  assert.equal(bucketsOf(p.cur, true).length, 12);
  assert.deepEqual(bucketsOf(p.cur, true)[11], { key: '2026-12', label: 'Des', from: '2026-12-01', to: '2026-12-21' });
});

const orders = [
  so('1', '2026-12-02', 'completed', { completedAt: ts('2026-12-05') }),
  so('2', '2026-12-03', 'shipped'),
  so('3', '2026-12-04', 'cancelled'),
  so('4', '2026-11-28', 'completed', { completedAt: ts('2026-12-01') }),
  so('5', '2026-12-05', 'draft', { isDraft: true }),
  so('6', '2026-12-06', 'returned'),
];
const dec = { from: '2026-12-01', to: '2026-12-21' };

test('yang dihitung: selesai saja, selesai + berjalan, atau menurut tanggal selesai', () => {
  assert.deepEqual(ordersIn(orders, dec, 'order', 'selesai').map((o) => o.id), ['1']);
  assert.deepEqual(ordersIn(orders, dec, 'order', 'semua').map((o) => o.id), ['1', '2']);
  assert.deepEqual(ordersIn(orders, dec, 'selesai', 'semua').map((o) => o.id), ['1', '4']);
  assert.equal(counts(orders[4], 'order', 'semua'), false);
});
test('status yang dipesan: draft tidak ikut', () => {
  assert.deepEqual(statusOf(orders, dec), { dipesan: 4, selesai: 1, berjalan: 1, batal: 2 });
});
test('total: buku tertinggal, refund, dan hadiah tidak dihitung terjual; modal hadiah tetap', () => {
  const o = so('x', '2026-12-02', 'completed', { items: [
    { bookId: 'a', qty: 2, cogsSnapshot: 2000 }, { bookId: 'b', qty: 1, cogsSnapshot: 1000, isFree: true },
    { bookId: 'c', qty: 1, cogsSnapshot: 9000, markedTertinggal: true }, { bookId: 'd', qty: 1, cogsSnapshot: 9000, markedRefund: true },
  ] });
  const t = totalsOf([o]);
  assert.equal(t.books, 2);
  assert.equal(t.hpp, 5000);
  assert.equal(t.laba, 5000);
  assert.equal(t.margin, 0.5);
});
test('grafik per hari', () => {
  const s = seriesOf(ordersIn(orders, dec, 'order', 'semua'), dec, false, 'order');
  assert.equal(s.length, 21);
  assert.deepEqual([s[1].so, s[2].so], [1, 1]);
});
test('channel: marketplace tanpa channel ikut platformnya; yang kosong "Tidak diisi"', () => {
  assert.equal(channelOf({ buyerType: 'marketplace', platformOrder: '' } as any), 'Shopee');
  assert.equal(channelOf({} as any), 'Tidak diisi');
  assert.equal(channelOf({ platformChannel: ' LINE ' } as any), 'LINE');
});
test('per channel: laba = nominal - modal - komisi - ongkir; ejaan dari Pengaturan; kosong dipisah', () => {
  const cur = [
    so('1', '2026-12-02', 'completed', { platformChannel: 'shopee', platformFee: 900, discount: 100 }),
    so('2', '2026-12-02', 'completed', { platformChannel: 'Shopee', orderType: 'Business Partner', partnerProfitShare: 1000 }),
  ];
  const prev = [so('9', '2026-11-02', 'completed', { platformChannel: 'LINE' })];
  const rows = groupOf(cur, prev, channelOf, ['Shopee', 'LINE', 'Website'], ongkirBySo([{ soId: '1', nominalNTDCents: 600 }, { nominalNTDCents: 999 }]));
  const s = rows.find((r) => r.name === 'Shopee')!;
  assert.equal(s.so, 2);
  assert.equal(s.gross, 21000);
  assert.equal(s.laba, 20000 - 8000 - 1000 - 600);
  const { shown, empty } = splitEmpty(rows);
  assert.deepEqual(shown.map((r) => r.name), ['Shopee', 'LINE']);
  assert.deepEqual(empty, ['Website']);
});
test('iklan: biaya per SO, ROAS, laba setelah iklan; sumber tanpa iklan tidak muncul', () => {
  const list = [so('1', '2026-12-02', 'completed', { orderType: 'Meta Ads' }), so('2', '2026-12-02', 'completed', { orderType: 'meta ads' }), so('3', '2026-12-02', 'completed', { orderType: 'Teman' })];
  const ads = [{ date: '2026-12-01', platform: 'Meta Ads', amountNTD: 5000 }, { date: '2026-11-30', platform: 'Meta Ads', amountNTD: 99999 }];
  const { rows, total } = adsOf(ads, list, dec, ['Meta Ads']);
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].spend, rows[0].so, rows[0].perSo, rows[0].roas, rows[0].after], [5000, 2, 2500, 4, 12000 - 5000]);
  assert.equal(total.spend, 5000);
});
test('per bulan: dibanding bulan sebelumnya', () => {
  const rows = monthsOf(orders, [], { from: '2026-11-01', to: '2026-12-21' }, 'order', 'semua');
  assert.deepEqual(rows.map((r) => [r.month, r.so]), [['2026-11', 1], ['2026-12', 2]]);
  assert.equal(rows[1].vsPrev, 1);
});
test('target: proyeksi dari rata-rata per hari', () => {
  const t = targetOf(3_100_000, 1_050_000, '2026-12', '2026-12-21');
  assert.equal(t.proj, 1_550_000);
  assert.equal(t.daysLeft, 10);
  assert.equal(t.perDay, 205_000);
  assert.equal(targetOf(100, 200, '2026-11', '2026-12-21').proj, 200);
});
test('batal, retur, tertinggal, refund, dan potongan nominal di Piutang', () => {
  const list = [
    so('1', '2026-12-02', 'completed', { discount: 500, nominalChanges: [{ date: '2026-12-10', from: 10000, to: 9000 }, { date: '2026-11-10', from: 9, to: 1 }] }),
    so('2', '2026-12-03', 'cancelled', { platformChannel: 'Shopee' }),
    so('3', '2026-12-03', 'shipped', { items: [{ bookId: 'a', qty: 1, markedTertinggal: true }, { bookId: 'b', qty: 2, unitPrice: 300, markedRefund: true }] }),
  ];
  const l = lossOf(list, [list[0]], dec, ['Shopee']);
  assert.deepEqual([l.dipesan, l.batal, l.retur, l.lost], [3, 1, 0, 10000]);
  assert.deepEqual([l.discount, l.cut, l.cutSo], [500, 1000, 1]);
  assert.deepEqual([l.tertinggal, l.refund, l.refundValue], [1, 2, 600]);
  assert.deepEqual(l.rows.map((r) => r.name), ['Shopee']);
});
test('kecepatan SO dan yang tertahan', () => {
  const list = [
    so('1', '2026-12-01', 'completed', { shippedAt: ts('2026-12-03'), completedAt: ts('2026-12-08') }),
    so('2', '2026-12-01', 'completed', { shippedAt: ts('2026-12-02'), completedAt: ts('2026-12-04') }),
    so('3', '2026-12-10', 'draft'),
    so('4', '2026-12-20', 'draft'),
    so('5', '2026-12-01', 'shipped', { shippedAt: ts('2026-12-05') }),
  ];
  const sp = soSpeedOf(list, dec);
  assert.deepEqual([sp.n, sp.toShip, sp.toDone, sp.total], [2, 1.5, 3.5, 5]);
  const now = new Date('2026-12-21T12:00:00').getTime();
  assert.deepEqual(stuckOf(list, now).map((s) => [s.id, s.kind, s.days]), [['5', 'jalan', 16], ['3', 'belum', 11]]);
});
test('lama PO per penjual sampai diterima di Taiwan', () => {
  const po = (id: string, extra: any) => ({ id, purchaseCode: id, status: 'received', purchaseDate: ts('2026-12-01'), isShipped: true, shippedAt: ts('2026-12-03'), isArrivedAtForwarder: true, arrivedAtForwarderAt: ts('2026-12-07'), receipts: [{ receivedDate: ts('2026-12-15'), receivedQty: 3 }], ...extra });
  const { rows, total } = poSpeedOf([po('a', { supplierName: 'Toko A' }), po('b', { supplierName: 'Toko A', receipts: [{ receivedOn: '2026-12-11', receivedQty: 1 }] }), po('c', { status: 'cancelled' })], dec);
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].n, rows[0].toShip, rows[0].toWarehouse, rows[0].toTaiwan, rows[0].total], [2, 2, 4, 6, 12]);
  assert.equal(total.n, 2);
});
test('uang masuk: yang lunas langsung masuk, piutang dipisah', () => {
  const list = [
    so('1', '2026-12-01', 'completed', { completedAt: ts('2026-12-02'), paymentStatus: 'paid' }),
    so('2', '2026-12-01', 'completed', { completedAt: ts('2026-12-02'), paymentStatus: 'partial', amountPaid: 4000 }),
    so('3', '2026-12-01', 'completed', { completedAt: ts('2026-12-02'), wasPiutang: true, amountPaid: 10000 }),
  ];
  const c = cashOf(list, dec);
  assert.deepEqual([c.nominal, c.masuk, c.piutang, c.piutangSo], [30000, 24000, 6000, 1]);
});
test('buku tidak laku 60/90 hari; buku baru masuk belum dianggap tidak laku', () => {
  const now = new Date('2026-12-21T12:00:00').getTime();
  const rows = [{ id: 'a', title: 'A', gudang: 3, modal: 1000 }, { id: 'b', title: 'B', gudang: 2, modal: 500 }, { id: 'c', title: 'C', gudang: 1, modal: 100 }, { id: 'd', title: 'D', gudang: 0, modal: 100 }];
  const list = [so('1', '2026-10-01', 'completed', { items: [{ bookId: 'a', qty: 1 }] }), so('2', '2026-08-01', 'completed', { items: [{ bookId: 'b', qty: 1 }] })];
  const ledger = [{ bookId: 'c', qtyDelta: 5, timestamp: ts('2026-12-10') }, { bookId: 'b', qtyDelta: 2, timestamp: ts('2026-01-01') }];
  const s = slowOf(rows, list, ledger, now);
  assert.deepEqual([s.b60.n, s.b60.value, s.b90.n, s.b90.value], [1, 3000, 1, 1000]);
  assert.deepEqual(s.top.map((r) => r.id), ['a', 'b']);
});
test('laba rugi dari jurnal: kode akun, nama akun lama, pendapatan lain', () => {
  const j = [
    { date: ts('2026-12-02'), lines: [{ accountCode: '1110', debit: 11000, credit: 0 }, { accountCode: '4100', debit: 0, credit: 11000 }] },
    { date: ts('2026-12-02'), lines: [{ accountCode: '5100', debit: 4000, credit: 0 }, { accountCode: '1202', debit: 0, credit: 4000 }] },
    { date: '2026-12-03', lines: [{ account: 'Beban Iklan', debit: 700, credit: 0 }, { accountCode: '1101', debit: 0, credit: 700 }] },
    { date: ts('2026-12-04'), lines: [{ accountCode: '4210', debit: 0, credit: 50 }] },
    { date: ts('2026-11-04'), lines: [{ accountCode: '4100', debit: 0, credit: 999 }] },
  ];
  const pl = plOf(j, [{ code: '5300', name: 'Beban Iklan' }], dec, false);
  assert.deepEqual([pl.total.pendapatan, pl.total.lain, pl.total.hpp, pl.total.beban, pl.total.laba], [11000, 50, 4000, 700, 6350]);
  assert.deepEqual(pl.costs.map((c) => [c.code, c.cents]), [['5100', 4000], ['5300', 700]]);
});
test('kegiatan barang', () => {
  const pos = [{ status: 'pending', purchaseDate: ts('2026-12-02'), purchasePriceNTD: 5000, receipts: [{ receivedOn: '2026-12-05', receivedQty: 4 }] }, { status: 'cancelled', purchaseDate: ts('2026-12-02'), purchasePriceNTD: 9 }];
  assert.deepEqual(goodsOf(pos, orders, dec), { poMade: 1, poValue: 5000, soDone: 2, received: 4 });
});
test('buku terlaris', () => {
  const t = topBooks([so('1', '2026-12-02', 'completed'), so('2', '2026-12-02', 'completed')]);
  assert.deepEqual(t, [{ id: 'a', title: 'Buku A', qty: 4, nominal: 20000, laba: 12000 }]);
});

test('kegiatan: perlu dicek, saringan, jam ramai, per orang', () => {
  const at = (d: string, h: number, m = 0) => ({ seconds: new Date(`${d}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00`).getTime() / 1000 });
  const acts = [
    fromLog('1', { timestamp: at('2026-12-20', 8, 10), userEmail: 'a@x', userDisplayName: 'Ani', action: 'CREATE', entityType: 'SALES_ORDER', entityId: 's1', code: '#S1' }),
    fromLog('2', { timestamp: at('2026-12-20', 17, 50), userEmail: 'a@x', userDisplayName: 'Ani', action: 'STATUS', entityType: 'SALES_ORDER', entityId: 's1' }),
    fromLog('3', { timestamp: at('2026-12-21', 9, 0), userEmail: 'a@x', userDisplayName: 'Ani', action: 'DELETE', entityType: 'PURCHASE_ORDER', entityId: 'p1' }),
    fromLog('4', { timestamp: at('2026-12-21', 9, 30), userEmail: 'b@x', userDisplayName: 'Budi', action: 'UPDATE', entityType: 'PIUTANG', entityId: 's2', before: 'NT$ 690', after: 'NT$ 650', sensitive: true }),
    fromLog('5', { timestamp: at('2026-12-21', 10, 0), userEmail: 'b@x', userDisplayName: 'Budi', action: 'CREATE', entityType: 'JURNAL', entityId: 'j1' }),
  ];
  assert.deepEqual(acts.filter(needsCheck).map((a) => a.id), ['3', '4', '5']);
  assert.deepEqual(acts.filter((a) => passes(a, { ...NO_ACT_FILTER, text: '690' })).map((a) => a.id), ['4']);
  assert.deepEqual(acts.filter((a) => passes(a, { ...NO_ACT_FILTER, who: 'a@x', entity: 'SALES_ORDER' })).map((a) => a.id), ['1', '2']);
  const h = hoursOf(acts);
  assert.deepEqual([h[8], h[9], h[17]], [1, 2, 1]);
  const [ani, budi] = peopleOf(acts);
  assert.deepEqual([ani.name, ani.n, ani.so, ani.po, ani.check, ani.days.length], ['Ani', 3, 1, 1, 1, 2]);
  assert.deepEqual([clock(ani.start), clock(ani.end)], ['08:35', '13:25']);
  assert.equal(budi.check, 2);
  assert.deepEqual(byDay(acts).map((d) => [d.day, d.acts.length]), [['2026-12-21', 3], ['2026-12-20', 2]]);
});
test('kegiatan: akun tanpa kegiatan tetap tampil di Siapa', () => {
  const accounts = accountsOf([
    { id: 'felix@x', data: { displayName: 'Felix', status: 'aktif' } }, { id: 'admin@x', data: { displayName: 'Admin' } }, { id: 'lama@x', data: { displayName: 'Lama', status: 'nonaktif' } },
  ]);
  assert.deepEqual(accounts.map((a) => a.name), ['Admin', 'Felix']);
  const acts = withNames([fromLog('1', { timestamp: ts('2026-12-24', 0), userEmail: 'Felix@x', userDisplayName: 'felix@x', action: 'UPDATE', entityType: 'PARTNER' })], accounts);
  assert.equal(acts[0].name, 'Felix');
  assert.deepEqual(whoOf(peopleOf(acts), accounts), [{ email: 'felix@x', name: 'Felix' }, { email: 'admin@x', name: 'Admin' }]);
  // Akun yang sudah dihapus atau nonaktif tapi punya kegiatan tetap ada
  assert.deepEqual(whoOf([{ email: 'lama@x', name: 'Lama' }], accounts).map((a) => a.name), ['Lama', 'Admin', 'Felix']);
});

if (failed) { console.log(`\n${failed} gagal`); process.exit(1); }
console.log('\nSemua lulus');
