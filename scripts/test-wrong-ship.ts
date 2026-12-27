// npx tsx scripts/test-wrong-ship.ts
import assert from 'node:assert/strict';
import type { ExtraBill, SalesOrder, SalesOrderItem, WrongShip } from '../src/types';
import {
  balanced, cancelBlock, changeBlock, copiedBuyer, eventText, extraNet, freeCode, heldLines, isWaitingReturn, itemNote, leaves, moveBetween, moveLines,
  planBuyAgain, planWrongShip, removeBlock, returnBlock, revertBlock, rootCode, soldItems, startBlock, stockChange, suffixOf, wrongShipTag, type WrongShipInput,
} from '../src/lib/wrong-ship';
import { isIncomplete } from '../src/lib/order-data';
import { isIopenOrderCandidate } from '../src/lib/iopen-order';
import { formProblems } from '../src/lib/order-form';
import { autoKemasSkipReason, buildPendingQueue, groupOrders } from '../src/lib/sales-queue';
import { mainAction, menuActions, rowText, type Row } from '../src/lib/sales-row-view';
import { isShipCandidate } from '../src/server/shipAgent';
import { previewOf } from '../src/lib/wrong-ship-view';

let n = 0;
const test = (name: string, fn: () => void) => { try { fn(); n++; } catch (e) { console.error(`GAGAL: ${name}`); throw e; } };

const A = (over: Partial<SalesOrderItem> = {}): SalesOrderItem => ({ bookId: 'A', bookName: 'Buku A', bookCover: '', unitPrice: 30000, qty: 1, lineTotal: 30000, cogsSnapshot: 12000, ...over });
const body = (items = [A()], over = {}) => ({ items, subtotal: items.reduce((t, i) => t + i.lineTotal, 0), discount: 0, ...over });
const B = (price = 30000, qty = 1) => ({ bookId: 'B', bookName: 'Buku B', bookCover: '', price, qty, cost: 10000 });
const input = (over: Partial<WrongShipInput> = {}): WrongShipInput => ({ choice: 'gift', wanted: [{ index: 0, qty: 1 }], sent: [B()], wantBl: true, more: 'store', addCents: 0, discountNote: '', less: 'keep', ...over });
const total = (p: { subtotal: number; discount: number; separateCents: number }) => p.subtotal - p.discount - p.separateCents;
const sumRows = (items: SalesOrderItem[]) => items.reduce((t, i) => t + i.lineTotal, 0);

test('semua pilihan: total induk tetap, subtotal = jumlah baris, jurnal seimbang, batal kembali nol', () => {
  let cases = 0;
  for (const qty of [1, 3]) for (const wrong of [1, qty]) for (const choice of ['gift', 'return', 'buy'] as const) for (const price of [25000, 30000, 35000])
    for (const wantBl of [true, false]) for (const more of ['store', 'transfer', 'bl'] as const) for (const less of ['keep', 'refund'] as const) for (const addCents of [2000, 5000, 999999])
      for (const discount of [0, 1500]) for (const completed of [false, true]) {
        const o = body([A({ qty, lineTotal: 30000 * qty }), A({ bookId: 'C', bookName: 'Buku C', unitPrice: 20000, lineTotal: 20000 })], { discount });
        const p = planWrongShip(o, input({ choice, wanted: [{ index: 0, qty: wrong }], sent: [B(price)], wantBl, more, less, addCents }), '#S1-KU');
        const was = o.subtotal - discount;
        assert.equal(total(p), was);
        assert.equal(sumRows(p.items), p.subtotal);
        for (const so of [p.sk, p.ku, p.bl]) if (so) { assert.equal(so.subtotal - so.discount, so.total); assert.equal(sumRows(so.items), so.subtotal); assert.ok(so.total >= 0); }
        const go = moveBetween(o.items, p.items), back = moveBetween(p.items, o.items);
        assert.ok(balanced(moveLines(go, completed)));
        assert.ok(balanced(moveLines(back, completed)));
        assert.equal(go.reduce((t, m) => t + m.cents, 0) + back.reduce((t, m) => t + m.cents, 0), 0);
        assert.equal(stockChange(go).get('A'), wrong);
        assert.equal(stockChange(go).get('B'), choice === 'return' ? undefined : -1);
        cases++;
      }
  assert.ok(cases > 1000);
});
test('gift', () => {
  const p = planWrongShip(body(), input(), '#S1-KU');
  assert.equal(p.items.length, 2);
  assert.ok(p.items[0].markedTertinggal && p.items[0].sentVia === '#S1-KU' && p.items[0].lineTotal === 30000);
  assert.ok(p.items[1].isFree && p.items[1].lineTotal === 0 && p.items[1].cogsSnapshot === 10000);
  assert.equal(p.ku!.total, 0); assert.equal(p.ku!.items[0].bookId, 'A'); assert.ok(!p.ku!.items[0].isFree && leaves(p.ku!.items[0]));
  assert.equal(p.sk, null); assert.equal(p.bl, null);
  assert.equal(itemNote(p.items[0]), 'Dikirim lewat -KU'); assert.equal(itemNote(p.items[1]), 'Gratis, dari salah kirim');
  // Dikirim: A kembali dari 1202, B masuk 1202. Selesai: A kurangi modal, B jadi hadiah
  assert.deepEqual(moveLines(moveBetween(body().items, p.items), false).map((l) => [l.accountCode, l.debit, l.credit]), [['1201', 12000, 0], ['1202', 0, 12000], ['1202', 10000, 0], ['1201', 0, 10000]]);
  assert.deepEqual(moveLines(moveBetween(body().items, p.items), true).map((l) => [l.accountCode, l.debit, l.credit]), [['1201', 12000, 0], ['5100', 0, 12000], ['5310', 10000, 0], ['1201', 0, 10000]]);
});
test('return: B hanya di -SK, bukan di induk', () => {
  const p = planWrongShip(body(), input({ choice: 'return' }), '#S1-KU');
  assert.equal(p.items.length, 1); assert.equal(p.sk!.total, 0); assert.equal(p.sk!.items[0].cogsSnapshot, 10000); assert.ok(p.ku);
});
test('dibeli, lebih mahal', () => {
  const buy = (over: Partial<WrongShipInput>) => planWrongShip(body(), input({ choice: 'buy', sent: [B(35000)], ...over }));
  const toko = buy({});
  assert.deepEqual([toko.subtotal, toko.discount, toko.separateCents, toko.diff], [35000, 5000, 0, 'store']);
  assert.equal(toko.discountNote, 'Salah kirim: Buku B (350) dijual seharga Buku A (300)');
  assert.equal(buy({ discountNote: 'Bonus' }).discountNote, 'Bonus');
  const tf = buy({ more: 'transfer', addCents: 5000 });
  assert.deepEqual([tf.discount, tf.separateCents, tf.autoNote, tf.bill], [0, 5000, '', { kind: 'extra', cents: 5000, label: 'Buku B' }]);
  const sebagian = buy({ more: 'transfer', addCents: 3000 });
  assert.deepEqual([sebagian.discount, sebagian.separateCents], [2000, 3000]);
  const bl = buy({ more: 'bl' });
  assert.equal(bl.subtotal, 30000); assert.equal(bl.bl!.total, 35000);
  assert.ok(bl.bl!.items[1].chargeOnly && !leaves(bl.bl!.items[1])); assert.equal(bl.bl!.items[1].bookName, 'Kekurangan Buku B');
  assert.equal(buy({ more: 'bl', wantBl: false }).diff, 'store');
});
test('dibeli, lebih murah atau sama', () => {
  const buy = (over: Partial<WrongShipInput>) => planWrongShip(body(), input({ choice: 'buy', sent: [B(25000)], ...over }));
  assert.equal(buy({}).bl!.total, 25000); assert.equal(buy({}).subtotal, 30000);
  assert.equal(buy({ wantBl: false }).bill, null);
  assert.deepEqual(buy({ wantBl: false, less: 'refund' }).bill, { kind: 'refund', cents: 5000, label: 'Buku B' });
  const sama = buy({ sent: [B(30000)] });
  assert.equal(sama.diff, 'same'); assert.equal(sama.bl!.total, 30000); assert.equal(itemNote(sama.items[0]), 'Menggantikan Buku A');
});
test('beberapa buku terkirim: harga A dibagi habis', () => {
  const p = planWrongShip(body([A({ unitPrice: 10000, lineTotal: 10000 })]), input({ choice: 'buy', wantBl: false, sent: [B(5000), { ...B(5000), bookId: 'D' }, { ...B(5001), bookId: 'E' }], more: 'store' }));
  assert.equal(sumRows(p.items), p.subtotal); assert.equal(total(p), 10000);
  const m = planWrongShip(body([A({ unitPrice: 10000, lineTotal: 10000 })]), input({ choice: 'buy', sent: [B(1000), { ...B(1000), bookId: 'D' }, { ...B(1000), bookId: 'E' }] }));
  assert.equal(sumRows(m.items), 10000); assert.equal(m.bl!.total, 3000);
});
test('diskon lama tetap ada, catatannya digabung', () => {
  const p = planWrongShip(body([A()], { discount: 1000, discountNote: 'Langganan' }), input({ choice: 'buy', sent: [B(35000)] }));
  assert.equal(p.discount, 6000); assert.ok(p.discountNote.startsWith('Langganan. Salah kirim')); assert.equal(total(p), 29000);
});
test('kode SO', () => {
  assert.equal(rootCode('#S261223001-KU2'), 'S261223001'); assert.equal(suffixOf('#S261223001-KU2'), '-KU2'); assert.equal(suffixOf('#S261223001'), 'S261223001');
  assert.equal(freeCode('#S1', 'ku', ['S1', '#S1-SK']), '#S1-KU');
  assert.equal(freeCode('#S1-KU', 'ku', ['S1-KU', '#S1-KU2']), '#S1-KU3');
});

// ===== berubah pikiran =====
const ws = (over: Partial<WrongShip> = {}): WrongShip => ({
  id: 'w1', choice: 'gift', wanted: [{ index: 0, qty: 1, bookId: 'A', bookName: 'Buku A' }], sent: [B()], diff: 'same',
  before: { items: [A()], subtotal: 30000, discount: 0, discountNote: '', separateCents: 0 }, ku: { id: 'ku', code: '#S1-KU' }, sk: null, bl: null, at: null, by: '', ...over,
});
const so = (over: Partial<SalesOrder> = {}) => ({ id: 'p', orderCode: '#S1', status: 'shipped', items: [A()], totalPrice: 30000, subtotal: 30000, discount: 0, ...over }) as SalesOrder;
const find = (...list: SalesOrder[]) => (id: string) => list.find((x) => x.id === id);
const ku = (over: Partial<SalesOrder> = {}) => so({ id: 'ku', orderCode: '#S1-KU', status: 'draft', wrongShipOf: { id: 'p', code: '#S1', role: 'ku' }, ...over });
const sk = (over: Partial<SalesOrder> = {}) => so({ id: 'sk', orderCode: '#S1-SK', wrongShipOf: { id: 'p', code: '#S1', role: 'sk' }, ...over });

test('gift ke return selalu boleh; ke dibeli hanya selama -KU Pending', () => {
  const o = so({ wrongShip: ws() });
  assert.equal(changeBlock(o, 'return', find(ku({ status: 'shipped' }))), null);
  assert.equal(changeBlock(o, 'buy', find(ku())), null);
  const b = changeBlock(o, 'buy', find(ku({ status: 'packed' })))!;
  assert.equal(b.text, 'Buku A untuk pembeli ini sudah dikemas. Kembalikan #S1-KU ke Pending dulu.'); assert.equal(b.openId, 'ku');
  assert.ok(cancelBlock(o, find(ku({ status: 'packed' })))); assert.equal(cancelBlock(o, find(ku())), null);
});
test('return ke gift tidak boleh sesudah Sudah diambil', () => {
  const o = so({ wrongShip: ws({ choice: 'return', sk: { id: 'sk', code: '#S1-SK' } }) });
  assert.equal(changeBlock(o, 'gift', find(ku({ status: 'shipped' }), sk({ status: 'returned' }))), null);
  assert.ok(changeBlock(o, 'gift', find(ku(), sk({ status: 'cancelled', diambilAt: {} as any }))));
});
test('uang harus dibalik dulu', () => {
  const bill = (over: Partial<ExtraBill>): ExtraBill => ({ id: 'b', of: 'w1', kind: 'extra', cents: 5000, label: 'Buku B', status: 'paid', at: null, held: '2110', ...over });
  const o = so({ wrongShip: ws({ choice: 'buy', ku: null }), extraBills: [bill({})] });
  assert.match(cancelBlock(o, find())!.text, /NT\$ 50/);
  assert.equal(cancelBlock({ ...o, extraBills: [bill({ status: 'open' })] }, find()), null);
  assert.match(returnBlock(o), /NT\$ 50/);
  assert.ok(cancelBlock(so({ wrongShip: ws({ choice: 'buy', ku: null, bl: { id: 'bl', code: '#S1-BL' } }) }), find(so({ id: 'bl', orderCode: '#S1-BL', status: 'draft', amountPaid: 100 }))));
  assert.equal(extraNet(o), 5000);
  assert.deepEqual(heldLines(o).map((l) => [l.accountCode, l.debit, l.credit]), [['2110', 5000, 0], ['4100', 0, 5000]]);
  assert.deepEqual(heldLines({ extraBills: [bill({ kind: 'refund' })] }).map((l) => [l.accountCode, l.debit, l.credit]), [['4100', 5000, 0], ['2110', 0, 5000]]);
  assert.deepEqual(heldLines({ extraBills: [bill({ held: '4100' })] }), []);
});
test('penjagaan status', () => {
  assert.ok(revertBlock(so({ wrongShip: ws() }))); assert.ok(revertBlock(so({ status: 'completed', completedItems: [A()] }))); assert.equal(revertBlock(so()), '');
  assert.ok(revertBlock(sk())); assert.equal(revertBlock(sk({ status: 'returned' })), '');
  assert.ok(removeBlock(ku())); assert.ok(removeBlock(so({ wrongShip: ws() }))); assert.equal(removeBlock(so()), '');
  assert.match(returnBlock(so({ wrongShip: ws({ choice: 'return', sk: { id: 'sk', code: '#S1-SK' } }) })), /Buku B sudah diurus di #S1-SK/);
  assert.ok(isWaitingReturn(sk())); assert.ok(!isWaitingReturn(sk({ status: 'returned' })));
  assert.equal(startBlock(so()), ''); assert.ok(startBlock(so({ status: 'packed' }))); assert.ok(startBlock(sk())); assert.equal(startBlock(ku({ status: 'shipped' })), '');
  assert.ok(startBlock(so({ items: [A({ fromWrongShip: true })] })));
});
test('label dan kalimat', () => {
  assert.equal(wrongShipTag(so({ wrongShip: ws() }))!.text, 'Ada gift');
  assert.equal(wrongShipTag(so({ wrongShip: ws({ choice: 'return', returned: true }) }))!.text, 'Buku sudah kembali');
  assert.equal(wrongShipTag(ku())!.text, 'Kirim ulang');
  assert.equal(eventText(ws()), 'Salah kirim: Buku B dijadikan gift, Buku A dikirim ulang lewat #S1-KU');
});
test('Buat SO Buku A belakangan memakai harga penuh', () => {
  const p = planBuyAgain(ws({ choice: 'buy', wanted: [{ index: 0, qty: 2, bookId: 'A', bookName: 'Buku A' }], before: { items: [A({ qty: 3, lineTotal: 90000 })], subtotal: 90000, discount: 0, discountNote: '', separateCents: 0 } }));
  assert.equal(p.total, 60000); assert.equal(p.items[0].cogsSnapshot, 0);
});
test('isi order untuk laporan nilai stok', () => {
  const plain = so({ items: [A(), A()] });
  assert.equal(soldItems(plain), plain.items);
  const merged = soldItems(so({ wrongShip: ws(), items: [A(), A({ qty: 2, cogsSnapshot: 15000 }), A({ bookId: 'Z', markedTertinggal: true })] }));
  assert.equal(merged.length, 1); assert.equal(merged[0].qty, 3); assert.equal(merged[0].cogsSnapshot, 14000);
});
test('kirim ulang dari order Shopee: Perlu dilengkapi sampai data kirimnya diisi', () => {
  const shopee = so({ buyerType: 'marketplace', platformChannel: 'Shopee', customerName: '', customerPlatformName: 'zxjay277', orderDate: { seconds: 1766000000 } as any });
  const bare = ku({ ...copiedBuyer(shopee), totalPrice: 0, paymentMethod: 'Transfer', paymentStatus: 'paid', orderDate: { seconds: 1766000000 } as any });
  const full = { ...bare, customerName: 'JAY', phoneNumber: '0912345678', pickupLogistics: 'FamilyMart', pickupDetails: 'Toko 1' } as SalesOrder;
  const place = (o: SalesOrder): Row => { const q = buildPendingQueue([o], { stockOf: () => 1, isUnpaidTransfer: () => false }), g = groupOrders([o], q); return { order: o, entry: q[0], group: (Object.keys(g) as (keyof typeof g)[]).find((k) => g[k].length)! }; };
  const row = place(bare), can = { canEdit: true, canIncome: true }, text = rowText(row, { courier: '', unpaidTransfer: false });
  assert.equal(bare.buyerType, 'langsung');
  assert.deepEqual([row.group, row.entry!.hold], ['lengkapi', 'data']); // stoknya tetap disisihkan
  assert.equal(autoKemasSkipReason(row.entry!), 'datanya belum dilengkapi');
  assert.equal(text.info, 'Belum ada nama pembeli, telepon, kurir dan toko tujuan');
  assert.equal(text.courier, 'Belum diisi'); assert.match(text.sub, /^dipesan /);
  assert.equal(mainAction(row, can)?.label, 'Lengkapi');
  assert.ok(!menuActions(row, can).some((a) => a.key === 'pack' || a.key === 'packNow'));
  assert.equal(isShipCandidate(bare), false); assert.equal(isShipCandidate(full), true); // kartu LINE siap kirim
  assert.equal(place(full).group, 'ready');
  assert.equal(place({ ...full, pickupDetails: '', addressPhotoUrl: 'foto' }).group, 'ready');
  // Hanya selama Pending, dan hanya order dari Salah Kirim
  assert.deepEqual([{ ...bare, status: 'packed' }, { ...bare, wrongShipOf: undefined }, sk({ ...copiedBuyer(shopee) })].map((x) => isIncomplete(x as SalesOrder)), [false, false, false]);
  const again = { ...bare, wrongShipOf: { id: 'p', code: '#S1', role: 'bl' }, paymentMethod: 'COD', pickupLogistics: '7-Eleven' } as SalesOrder;
  assert.equal(place(again).group, 'lengkapi'); assert.equal(isIopenOrderCandidate(again), false);
  assert.deepEqual(formProblems({ buyerType: 'langsung', customerName: 'JAY', customerPlatformName: 'j', phoneNumber: '0912345678', items: [{ bookId: 'A' }], needsData: isIncomplete(bare) }).map((p) => p.field), ['courier', 'store']);
  // Jendela Salah Kirim menyebut tempat yang sama
  const input: WrongShipInput = { choice: 'gift', wanted: [{ index: 0, qty: 1 }], sent: [B()], note: '' } as any, env = { orders: [shopee], stockOf: () => 5, isUnpaidTransfer: () => false, canViewAmount: true };
  const where = (o: SalesOrder) => previewOf(o, planWrongShip(o, input, '#S1-KU'), input, { choice: 'gift', pay: 'COD', returnShipping: false }, env).cards.find((c) => c.code === '#S1-KU')!.place;
  assert.equal(where(shopee), 'Pending, Perlu dilengkapi');
  assert.equal(where({ ...full, id: 'p', orderCode: '#S1', status: 'shipped', wrongShipOf: undefined }), 'Pending, Siap dikemas');
});
console.log(`wrong-ship: ${n} tes lulus`);
