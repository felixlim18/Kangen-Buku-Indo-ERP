// Uji Kirim sebagian sampai ke Firestore: SO baru, jaga-jaga kemas, dan Batalkan yang mengembalikan SO awal.
//   firebase emulators:exec --only firestore --project demo-kbi-test --config <config dengan port 8188> \
//     "FIRESTORE_TEST_PORT=8188 npx tsx --import ./scripts/emulator/stub/register.mjs scripts/emulator/test-split-order.ts"
import assert from 'node:assert/strict';
import { collection, doc, getDoc, getDocs, setDoc, Timestamp, updateDoc } from 'firebase/firestore';
import { db } from '../../src/lib/firebase';
import { cancelTertinggalChildOrderTransaction, completeSalesOrderTransaction, confirmSalesOrderTransaction, packSalesOrderTransaction, reverseSalesOrderTransaction, splitSalesOrderTransaction, undoSplitTransaction } from '../../src/lib/db-helpers';
import { ongkirOpen } from '../../src/lib/expense-list';
import { getPhysicalOnHandStockForBook } from '../../src/lib/inventory-utils';
import type { SalesOrder } from '../../src/types';

if (!(db as any)._settings?.host?.startsWith('127.0.0.1:') || (db as any)._settings.host.endsWith(':8080')) throw new Error('Bukan emulator uji');
const uid = 'uji';
let failed = 0, passed = 0, n = 0;
const test = async (name: string, fn: () => Promise<void>) => {
  try { await fn(); passed++; console.log(`✓ ${name}`); } catch (e: any) { failed++; console.log(`✗ ${name}\n  ${e.stack || e.message}`); }
};
const order = async (id: string) => ({ ...(await getDoc(doc(db, 'salesOrders', id))).data(), id } as SalesOrder);
const list = async (name: string) => (await getDocs(collection(db, name))).docs.map((d) => ({ id: d.id, ...d.data() }) as any);
const stock = async (id: string) => {
  const [inv, ledger, pos, sos, damaged] = await Promise.all(['inventory', 'inventoryLedger', 'purchaseOrders', 'salesOrders', 'damagedStock'].map(list));
  return getPhysicalOnHandStockForBook(id, inv, ledger, pos, sos, damaged);
};
const seedBook = async (id: string) => {
  await setDoc(doc(db, 'purchaseOrders', `po-${id}`), { id: `po-${id}`, status: 'received', bookId: id, items: [{ bookId: id, qty: 5, qtyReceived: 5, priceNTDTotal: 50000 }], receipts: [], purchaseDate: Timestamp.now(), createdAt: Timestamp.now() });
  await setDoc(doc(db, 'inventoryLedger', `in-${id}`), { id: `in-${id}`, bookId: id, type: 'purchase_received', qtyDelta: 5, unitCost: 10000, refId: `po-${id}`, refCollection: 'purchaseOrders', timestamp: Timestamp.now() });
  await setDoc(doc(db, 'inventory', id), { bookId: id, initialStock: 0, endingStock: 5, readyStock: 5, totalPurchased: 5, totalDispatched: 0, shippedStock: 0, ordersShipped: 0, movingAverageCost: 10000 });
};
const start = async (over: Partial<SalesOrder> = {}) => {
  const k = ++n, id = `s${k}`, a = `sa${k}`, b = `sb${k}`;
  await seedBook(a); await seedBook(b);
  const item = (bookId: string, price: number) => ({ bookId, bookName: bookId, bookCover: '', qty: 1, unitPrice: price, lineTotal: price, cogsSnapshot: 0 });
  await setDoc(doc(db, 'salesOrders', id), {
    id, orderCode: `#S26122390${k}`, orderNumber: `NO-${k}`, status: 'draft', isDraft: false, customerName: 'PEMBELI UJI', customerPlatformName: 'uji', phoneNumber: '0900000001', paymentMethod: 'COD', buyerType: 'langsung',
    platformChannel: 'LINE', pickupLogistics: '7-11', pickupDetails: '123456', addressPhotoUrl: 'foto', orderDate: Timestamp.now(), createdAt: Timestamp.now(), updatedAt: Timestamp.now(),
    items: [item(a, 30000), item(b, 20000)], subtotal: 50000, discount: 1000, totalPrice: 49000, ...over,
  });
  return { id, a, b, before: await order(id) };
};
const strip = ({ updatedAt, childOrderIds, childOrderCodes, ...o }: any) => o;

for (const pricing of ['separate', 'zero'] as const) {
  await test(`${pricing}: dibagi lalu dibatalkan, SO awal persis seperti semula dan SO baru hilang`, async () => {
    const x = await start(), r = await splitSalesOrderTransaction(x.id, [x.b], uid, pricing);
    const child = await order(r.childOrderId), parent = await order(x.id);
    assert.deepEqual([child.status, child.isDraft, child.needsData, child.addressPhotoUrl, child.phoneNumber], ['draft', false, true, 'foto', '0900000001']);
    assert.equal(parent.totalPrice + child.totalPrice, 49000);
    assert.equal(child.orderCode, `${x.before.orderCode}-SISA`);
    assert.deepEqual([parent.childOrderIds, parent.childOrderCodes], [[child.id], [child.orderCode]]);
    const back = await undoSplitTransaction(child.id);
    assert.equal(back.parentOrderCode, x.before.orderCode);
    assert.equal((await getDoc(doc(db, 'salesOrders', child.id))).exists(), false);
    assert.deepEqual(strip(await order(x.id)), strip(x.before));
  });
}
await test('Belum dilengkapi tidak bisa dikemas, sesudah disimpan bisa', async () => {
  const x = await start(), r = await splitSalesOrderTransaction(x.id, [x.b], uid, 'separate');
  await assert.rejects(() => packSalesOrderTransaction(r.childOrderId, uid), /belum dilengkapi/);
  assert.equal(await stock(x.b), 5);
  await updateDoc(doc(db, 'salesOrders', r.childOrderId), { needsData: false });
  await packSalesOrderTransaction(r.childOrderId, uid);
  assert.equal(await stock(x.b), 4);
});
await test('Dikemas: ditolak dan tidak ada yang berubah, setelah kembali ke Pending bisa dibatalkan', async () => {
  const x = await start(), r = await splitSalesOrderTransaction(x.id, [x.b], uid, 'separate');
  await packSalesOrderTransaction(x.id, uid);
  assert.deepEqual([await stock(x.a), await stock(x.b)], [4, 5]);
  await assert.rejects(() => undoSplitTransaction(r.childOrderId), /sudah Dikemas/);
  assert.equal((await order(r.childOrderId)).status, 'draft');
  await reverseSalesOrderTransaction(x.id, uid, 'draft', 'stock');
  await undoSplitTransaction(r.childOrderId);
  const o = await order(x.id);
  assert.deepEqual([o.totalPrice, o.items.some((it) => it.markedTertinggal), await stock(x.a), await stock(x.b)], [49000, false, 5, 5]);
});
await test('SO awal sudah dikirim: ditolak, Tidak jadi dikirim tetap jalan', async () => {
  const x = await start(), r = await splitSalesOrderTransaction(x.id, [x.b], uid, 'zero');
  await updateDoc(doc(db, 'salesOrders', x.id), { status: 'shipped' });
  await assert.rejects(() => undoSplitTransaction(r.childOrderId), /Tidak jadi dikirim/);
  assert.equal((await cancelTertinggalChildOrderTransaction(r.childOrderId, uid)).reducedAmount, 20000);
  await assert.rejects(() => undoSplitTransaction(r.childOrderId), /sudah dibatalkan/);
});
await test('Dua kali ditekan bersamaan: hanya satu yang jalan, total tidak naik dua kali', async () => {
  const x = await start(), r = await splitSalesOrderTransaction(x.id, [x.b], uid, 'separate');
  const both = await Promise.allSettled([undoSplitTransaction(r.childOrderId), undoSplitTransaction(r.childOrderId)]);
  assert.equal(both.filter((p) => p.status === 'fulfilled').length, 1);
  assert.equal((await order(x.id)).totalPrice, 49000);
});
await test('Dibagi dua kali: -SISA lalu -SISA2, dan kode yang dibatalkan bisa dipakai lagi', async () => {
  const x = await start(), c = `sc${n}`;
  await seedBook(c);
  await updateDoc(doc(db, 'salesOrders', x.id), { items: [...x.before.items, { ...x.before.items[0], bookId: c, bookName: c }] });
  const one = await splitSalesOrderTransaction(x.id, [x.b], uid, 'zero'), two = await splitSalesOrderTransaction(x.id, [c], uid, 'zero');
  assert.deepEqual([one.childOrderCode, two.childOrderCode], [`${x.before.orderCode}-SISA`, `${x.before.orderCode}-SISA2`]);
  await undoSplitTransaction(one.childOrderId);
  assert.equal((await splitSalesOrderTransaction(x.id, [x.b], uid, 'zero')).childOrderCode, one.childOrderCode);
});
await test('Dibagi dari dua perangkat bersamaan: kodenya tidak kembar', async () => {
  const x = await start(), c = `sc${n}`;
  await seedBook(c);
  await updateDoc(doc(db, 'salesOrders', x.id), { items: [...x.before.items, { ...x.before.items[0], bookId: c, bookName: c }] });
  const both = await Promise.all([splitSalesOrderTransaction(x.id, [x.b], uid, 'zero'), splitSalesOrderTransaction(x.id, [c], uid, 'zero')]);
  assert.equal(new Set(both.map((r) => r.childOrderCode)).size, 2);
  assert.deepEqual([...(await order(x.id)).childOrderCodes!].sort(), both.map((r) => r.childOrderCode).sort());
});
await test('NT$ 0 dikemas, dikirim, dan selesai tanpa menunggu pembayaran', async () => {
  const x = await start(), r = await splitSalesOrderTransaction(x.id, [x.b], uid, 'zero');
  await updateDoc(doc(db, 'salesOrders', r.childOrderId), { needsData: false });
  await packSalesOrderTransaction(r.childOrderId, uid);
  await confirmSalesOrderTransaction(r.childOrderId, uid);
  await updateDoc(doc(db, 'salesOrders', r.childOrderId), { status: 'shipped', shippedAt: Timestamp.now() }); // sama dengan sales-actions.ts
  assert.deepEqual(ongkirOpen([await order(r.childOrderId)], [], 0).map((o) => [o.code, o.tag]), [[r.childOrderCode, 'Sisa kirim']]);
  await completeSalesOrderTransaction(r.childOrderId, uid);
  assert.equal((await order(r.childOrderId)).status, 'completed');
  const lines = (await list('journalEntries')).filter((j) => j.refId === r.childOrderId).flatMap((j) => j.lines);
  const net = (code: string) => lines.filter((l) => l.accountCode === code).reduce((s, l) => s + l.debit - l.credit, 0);
  assert.deepEqual([net('5100'), net('1110'), lines.reduce((s, l) => s + l.debit - l.credit, 0)], [10000, 0, 0]);
});
await test('Sisa order Shopee menjadi Direct Order', async () => {
  const x = await start({ buyerType: 'marketplace', platformChannel: 'Shopee', customerName: '', phoneNumber: '', pickupLogistics: '', pickupDetails: '', addressPhotoUrl: '', paymentMethod: '' as any });
  const c = await order((await splitSalesOrderTransaction(x.id, [x.b], uid, 'zero')).childOrderId);
  assert.deepEqual([c.buyerType, c.needsData, c.totalPrice, (c as any).sudahDikirimKeMeta], ['langsung', true, 0, true]);
});
await new Promise((r) => setTimeout(r, 500));
console.log(`${passed} lulus, ${failed} gagal`);
process.exit(failed ? 1 : 0);
