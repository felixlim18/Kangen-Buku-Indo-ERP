// Angka di luar SO induk sesudah Salah Kirim: laporan, komisi, ongkir, Penerimaan Transfer, pembeli, iOPEN, dan baris Sales Orders.
// npx tsx scripts/test-wrong-ship-effects.ts
import assert from 'node:assert/strict';
import type { ExtraBill, SalesOrder, SalesOrderItem, WrongShipChoice } from '../src/types';
import { ongkirOpen } from '../src/lib/expense-list';
import { isIopenManualCandidate, isIopenOrderCandidate } from '../src/lib/iopen-order';
import { isMissedParcel, pastBuyers } from '../src/lib/order-buyers';
import { partnerViews } from '../src/lib/partner-commission';
import { cashOf, lossOf, ongkirBySo, ordersIn, seriesOf, statusOf, stuckOf, topBooks, totalsOf } from '../src/lib/report';
import { groupOrders } from '../src/lib/sales-queue';
import { mainAction, menuActions, orderSteps, rowText, type Row } from '../src/lib/sales-row-view';
import { orderReason, detailSteps } from '../src/lib/order-detail';
import { soldCounts } from '../src/lib/stock-list';
import { billRows, canDelete, fromJournal, fromSalesOrder, gapOf, isOwing, isPaidOpen, liveIns } from '../src/lib/transfer-income';
import { abandonedIds, EXTRA_PAY_REF, planWrongShip, type WrongShipInput } from '../src/lib/wrong-ship';
import { previewOf } from '../src/lib/wrong-ship-view';

const groupIn = (o: SalesOrder) => Object.entries(groupOrders([o], [])).find(([, rows]) => (rows as any).orders?.length || (rows as any).length)?.[0] as Row['group'];
let n = 0;
const test = (name: string, fn: () => void) => { try { fn(); n++; console.log(`✓ ${name}`); } catch (e) { console.error(`✗ ${name}`); throw e; } };

const day = new Date('2026-12-23T10:00:00'), span = { from: '2026-12-01', to: '2026-12-31' };
const A: SalesOrderItem = { bookId: 'A', bookName: 'Buku A', bookCover: '', unitPrice: 30000, qty: 1, lineTotal: 30000, cogsSnapshot: 12000 };
const order = (over: any = {}): SalesOrder => ({
  id: 'P', orderCode: '#S1', status: 'completed', orderDate: day, createdAt: day, shippedAt: day, completedAt: day, customerName: 'RINA', customerPlatformName: 'rina', phoneNumber: '0912345678', platformChannel: 'WhatsApp',
  buyerType: 'langsung', paymentMethod: 'COD', items: [A], subtotal: 30000, discount: 0, totalPrice: 30000, ...over,
} as any);
/** SO induk dan SO turunannya seperti yang disimpan wrong-ship-posting */
const make = (choice: WrongShipChoice, over: Partial<WrongShipInput> = {}, price = 30000, parent: any = {}, kids: any = {}) => {
  const o = order(parent), p = planWrongShip(o, { choice, wanted: [{ index: 0, qty: 1 }], sent: [{ bookId: 'B', bookName: 'Buku B', bookCover: '', price, qty: 1, cost: 10000 }], wantBl: false, more: 'store', addCents: 0, discountNote: '', less: 'keep', ...over }, '#S1-KU');
  const kid = (role: 'sk' | 'ku' | 'bl', x: any) => x && order({ id: role, orderCode: `#S1-${role.toUpperCase()}`, wrongShipOf: { id: 'P', code: '#S1', role }, partnerId: parent.partnerId, paymentMethod: role === 'bl' ? 'COD' : 'Transfer', paymentStatus: 'paid', items: x.items, subtotal: x.subtotal, discount: x.discount, totalPrice: x.total, ...kids[role] });
  const sk = kid('sk', p.sk), ku = kid('ku', p.ku), bl = kid('bl', p.bl);
  if (ku) ku.items = ku.items.map((it: SalesOrderItem) => ({ ...it, cogsSnapshot: 12000 }));
  const ref = (x: any) => (x ? { id: x.id, code: x.orderCode } : null);
  const home = { ...o, items: p.items, subtotal: p.subtotal, discount: p.discount, discountNote: p.discountNote, separateCents: p.separateCents, wrongShip: { id: 'w', choice, wanted: p.wanted, sent: [], diff: p.diff, before: {}, sk: ref(sk), ku: ref(ku), bl: ref(bl), at: day } } as any as SalesOrder;
  return { home, sk, ku, bl, plan: p, all: [home, sk, ku, bl].filter(Boolean) as SalesOrder[] };
};
const bill = (over: Partial<ExtraBill> = {}): ExtraBill => ({ id: 'b1', of: 'w', kind: 'extra', cents: 5000, label: 'Buku B', status: 'open', at: day, ...over } as ExtraBill);

test('laporan: gift dihitung 1 SO, penjualan 300, modal A dan B', () => {
  const { all } = make('gift'), t = totalsOf(ordersIn(all, span, 'order', 'selesai'));
  assert.deepEqual([t.so, t.books, t.nominal, t.hpp, t.laba, t.avg], [1, 1, 30000, 22000, 8000, 30000]);
  const [a] = topBooks(ordersIn(all, span, 'order', 'selesai'));
  assert.deepEqual([a.id, a.qty, a.nominal, a.laba], ['A', 1, 30000, 18000]);
  assert.equal(seriesOf(ordersIn(all, span, 'order', 'selesai'), span, true, 'order')[0].so, 1);
  assert.deepEqual(statusOf(all, span), { dipesan: 1, selesai: 1, berjalan: 0, batal: 0 });
});
test('laporan: return tidak menambah retur, tertinggal, modal, atau order tertahan', () => {
  for (const status of ['shipped', 'returned', 'cancelled']) {
    const { all } = make('return', {}, 30000, {}, { sk: { status, precedingStatus: 'returned', shippedAt: new Date('2026-12-01') } }), list = ordersIn(all, span, 'order', 'semua');
    const t = totalsOf(list), l = lossOf(all, list, span, []);
    assert.deepEqual([t.so, t.books, t.nominal, t.hpp], [1, 1, 30000, 12000]);
    assert.deepEqual([l.dipesan, l.retur, l.batal, l.tertinggal, l.refund, l.discount], [1, 0, 0, 0, 0, 0]);
    assert.equal(stuckOf(all, day.getTime()).length, 0);
    assert.deepEqual([...soldCounts(all, day.getTime())], [['A', 1]]);
  }
});
test('laporan: tambahan bayar dihitung sesudah diterima, tidak menaikkan diskon dan piutang', () => {
  const m = make('buy', { more: 'transfer', addCents: 5000 }, 35000, { wasPiutang: true, amountPaid: 0 });
  const run = (b: ExtraBill) => { const o = { ...m.home, extraBills: [b] } as SalesOrder, list = [o]; return { t: totalsOf(list), l: lossOf(list, list, span, []), c: cashOf(list, span) }; };
  const open = run(bill()), paid = run(bill({ status: 'paid', held: '2110' } as any));
  assert.equal(open.t.nominal, 30000); assert.equal(paid.t.nominal, 35000);
  assert.equal(open.l.discount, 0); assert.equal(paid.l.discount, 0);
  assert.deepEqual([paid.c.nominal, paid.c.masuk, paid.c.piutang], [35000, 5000, 30000]);
  assert.equal(run(bill({ kind: 'refund', status: 'paid' })).t.nominal, 25000);
});
test('komisi partner: buku yang dikirim ulang dihitung sekali di SO induk', () => {
  const p: any = { id: 'p1', name: 'Mitra', komisiMode: 'percent', komisiValue: 10, komisiSet: true };
  for (const choice of ['gift', 'return'] as const) {
    const [v] = partnerViews([p], make(choice, {}, 30000, { partnerId: 'p1' }).all, []);
    assert.deepEqual([v.due.map((d) => [d.code, d.cents]), v.orders], [[['#S1', 3000]], 1]);
  }
  const share: any = { id: 'p2', name: 'Bagi', coProducedBooks: [{ bookId: 'A', sharePercent: 50, basis: 'laba' }] };
  assert.equal(partnerViews([share], make('gift').all, [])[0].dueCents, 9000);
  const wait = partnerViews([share], make('gift', {}, 30000, {}, { ku: { status: 'draft' } }).all, [])[0];
  assert.deepEqual([wait.due.length, wait.running.length], [0, 1]);
});
test('ongkir: kirim ulang masuk sesudah Dikirim, ongkir return sesudah resi diisi', () => {
  const rows = (m: ReturnType<typeof make>) => ongkirOpen(m.all, [], 0).map((r) => [r.code, r.tag]);
  assert.deepEqual(rows(make('gift', {}, 30000, {}, { ku: { status: 'draft' } })), []);
  assert.deepEqual(rows(make('gift', {}, 30000, {}, { ku: { status: 'shipped' } })), [['#S1-KU', 'Kirim ulang']]);
  const ret = (sk: any) => rows(make('return', {}, 30000, {}, { ku: { status: 'draft' }, sk }));
  assert.deepEqual(ret({ status: 'shipped', returnShipping: true }), []);
  assert.deepEqual(ret({ status: 'returned', returnedAt: day, returnShipping: true }), [['#S1-SK', 'Ongkir return']]);
  assert.deepEqual(ret({ status: 'cancelled', precedingStatus: 'returned', returnShipping: true }), [['#S1-SK', 'Ongkir return']]);
  assert.deepEqual(ret({ status: 'returned', returnShipping: false }), []);
  assert.deepEqual([...ongkirBySo([{ soId: 'sk', nominalNTDCents: 6000 }, { soId: 'ku', nominalNTDCents: 6500 }], make('return').all)], [['P', 6000], ['ku', 6500]]);
});
test('Penerimaan Transfer: tambahan bayar SO COD punya baris sendiri, SO-nya tidak ikut ditagih', () => {
  const t = fromSalesOrder({ ...order({ status: 'shipped' }), extraBills: [bill()] } as any);
  assert.ok(!t.billed && !isOwing(t) && !isPaidOpen(t));
  // Order Shopee tidak punya cara bayar: jangan ikut ditagih sebagai transfer
  const shopee = fromSalesOrder({ ...order({ status: 'shipped' }), paymentMethod: '', extraBills: [bill()] } as any);
  assert.ok(!shopee.billed && !isOwing(shopee) && billRows([shopee], 'open').length === 1);
  assert.deepEqual(billRows([t], 'open').map((x) => x.bill.cents), [5000]);
  assert.equal(billRows([fromSalesOrder({ ...order({ status: 'returned' }), extraBills: [bill()] } as any)], 'open').length, 0);
  for (const so of make('return').all.slice(1)) { const x = fromSalesOrder(so); assert.ok(!isOwing(x) && !isPaidOpen(x)); }
  const p = fromJournal('J1', { refType: EXTRA_PAY_REF, refId: 'P', date: day, lines: [{ accountCode: '1101', debit: 5000, credit: 0 }, { accountCode: '4100', debit: 0, credit: 5000 }] })!;
  assert.deepEqual([p.kind, p.cashCents, p.credited, gapOf(p), p.extra], ['in', 5000, 5000, 0, true]);
  assert.equal(canDelete(p, t), false); assert.equal(liveIns([p]).length, 0);
});
test('pembeli: tetap satu order, tidak dicap tidak ambil paket', () => {
  const { all, sk } = make('return', {}, 30000, {}, { sk: { status: 'returned' } });
  assert.equal(isMissedParcel(sk), false);
  const [b] = pastBuyers(all);
  assert.deepEqual([b.orders.length, b.missed.length], [1, 0]);
});
test('iOPEN tidak mengambil kirim ulang', () => {
  const { ku } = make('gift', {}, 30000, {}, { ku: { status: 'draft', paymentMethod: 'COD', pickupLogistics: '7-Eleven' } });
  assert.equal(isIopenOrderCandidate(ku), false); assert.equal(isIopenManualCandidate(ku), false);
  assert.equal(isIopenOrderCandidate({ ...ku, wrongShipOf: undefined }), true);
});
test('baris Sales Orders: -SK minta resi return, induk punya tombol Salah kirim', () => {
  const { sk } = make('return', {}, 30000, {}, { sk: { status: 'shipped' } });
  assert.equal(groupIn(sk), 'retur');
  const row = { order: sk, group: 'retur' } as Row, edit = { canEdit: true, canIncome: true };
  assert.equal(mainAction(row, edit)?.key, 'returnResi');
  const keys = (r: Row) => menuActions(r, edit).map((a) => a.key);
  assert.ok(!keys(row).includes('wrong') && !keys(row).includes('delete' as any));
  assert.equal(rowText(row, { courier: '', unpaidTransfer: false }).pay, 'Tidak ditagih');
  assert.ok(orderSteps(sk).length && detailSteps(sk, '').length);
  assert.ok(orderReason(row, { purchaseOrders: [], stockReady: true, canShip: true, canViewAmount: true, now: day.getTime() } as any).head);
  for (const status of ['shipped', 'completed']) assert.ok(keys({ order: order({ status }), group: groupIn(order({ status })) } as Row).includes('wrong'), status);
  assert.ok(!keys({ order: order({ status: 'packed' }), group: 'packed' } as any).includes('wrong'));
});
test('pratinjau: SO dan stok sesudah disimpan', () => {
  const o = order({ status: 'shipped' }), pick = { choice: 'gift', pay: 'Transfer', returnShipping: true } as any;
  const input = { choice: 'gift', wanted: [{ index: 0, qty: 1 }], sent: [{ bookId: 'B', bookName: 'Buku B', bookCover: '', price: 30000, qty: 1, cost: 10000 }], wantBl: true, more: 'store', addCents: 0, discountNote: '', less: 'keep' } as WrongShipInput;
  const env = (b: number) => ({ orders: [o], stockOf: (id: string) => (id === 'B' ? b : 0), canViewAmount: true }) as any;
  const v = previewOf(o, planWrongShip(o, input, '#S1-KU'), input, pick, env(2));
  assert.deepEqual(v.cards.map((c) => c.code), ['#S1', '#S1-KU']);
  assert.ok(!v.stock.some((s) => (s as any).short));
  assert.ok(previewOf(o, planWrongShip(o, input, '#S1-KU'), input, pick, env(0)).stock.some((s) => (s as any).short));
});
test('-SK dan -KU yang ditinggalkan tidak tampil; yang bukunya kembali tetap tampil', () => {
  const ref = (id: string) => ({ id, code: `#${id}` }), of = (role: string) => ({ id: 'P', code: '#S1', role });
  const so = (id: string, role: string, over: any = {}) => order({ id, orderCode: `#${id}`, status: 'cancelled', wrongShipOf: of(role), ...over });
  const ws = (over: any) => ({ id: 'w', choice: 'return', wanted: [], sent: [], sk: null, ku: null, bl: null, ...over });
  const hidden = (...list: SalesOrder[]) => [...abandonedIds(list)];
  assert.deepEqual(hidden(order({ wrongShip: null }), so('sk', 'sk'), so('ku', 'ku')), ['sk', 'ku']);
  assert.deepEqual(hidden(order({ wrongShip: ws({ sk: ref('sk2') }) }), so('sk', 'sk'), so('sk2', 'sk', { status: 'shipped' })), ['sk']);
  // Buku sudah kembali, dicatat di salah kirim sekarang atau yang lama
  assert.deepEqual(hidden(order({ wrongShip: ws({ sk: ref('sk') }) }), so('sk', 'sk', { diambilAt: day })), []);
  assert.deepEqual(hidden(order({ wrongShip: null, wrongShipHistory: [ws({ sk: ref('sk') })] }), so('sk', 'sk')), []);
  // Penjualan -BL, order batal biasa, dan -SK tanpa induk tetap tampil
  assert.deepEqual(hidden(order({ wrongShip: null }), so('bl', 'bl'), order({ id: 'x', status: 'cancelled' })), []);
  assert.deepEqual(hidden(so('sk', 'sk')), []);
});
console.log(`\n${n} lulus`);
