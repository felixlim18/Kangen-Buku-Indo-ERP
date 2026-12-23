// Uji Salah Kirim sampai ke Firestore: stok, ledger, jurnal, SO baru, uang selisih, dan Batalkan yang mengembalikan semua angka.
//   firebase emulators:exec --only firestore --project demo-kbi-test --config <config dengan port 8188> \
//     "FIRESTORE_TEST_PORT=8188 npx tsx --import ./scripts/emulator/stub/register.mjs scripts/emulator/test-wrong-ship.ts"
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { collection, doc, getDoc, getDocs, query, setDoc, Timestamp, updateDoc, where } from 'firebase/firestore';
import { db } from '../../src/lib/firebase';
import { completeSalesOrderTransaction, packSalesOrderTransaction, reverseSalesOrderTransaction } from '../../src/lib/db-helpers';
import { markOrderReturned, revertOrder, shipOrder } from '../../src/lib/sales-actions';
import { cancelWrongShip, changeWrongShip, createBuyAgain, dropBill, markReturned, payBill, saveReturnResi, saveWrongShip, undoBill, type SaveOptions } from '../../src/lib/wrong-ship-posting';
import { buildPerpetualIndex, computePerpetualStates } from '../../src/lib/perpetual-inventory';
import { getPhysicalOnHandStockForBook } from '../../src/lib/inventory-utils';
import { getMovingAverageLandedCost } from '../../src/lib/landed-cost';
import { toLocalDateStr } from '../../src/lib/date-utils';
import { abandonedIds, type WrongShipInput } from '../../src/lib/wrong-ship';
import type { SalesOrder } from '../../src/types';

if (!(db as any)._settings?.host?.startsWith('127.0.0.1:') || (db as any)._settings.host.endsWith(':8080')) throw new Error('Bukan emulator uji');
// Firestore asli tidak menjamin urutan kolom di dalam map: pembacaan di transaksi (BatchGet) bisa berbeda urutan dari getDoc.
// Emulator selalu sama, jadi di sini urutannya dibalik. getDoc dan getDocs lewat Listen, tidak ikut dibalik.
const flip = (v: any): any => Array.isArray(v) ? v.map(flip) : v && typeof v === 'object' && !Buffer.isBuffer(v)
  ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'fields' && x ? Object.fromEntries(Object.entries(flip(x)).reverse()) : flip(x)])) : v;
let flipped = 0;
const { ClientReadableStreamImpl } = createRequire(import.meta.url)('@grpc/grpc-js/build/src/call.js');
const push = ClientReadableStreamImpl.prototype.push;
ClientReadableStreamImpl.prototype.push = function (m: any, ...rest: any[]) { if (m?.found) { flipped++; m = flip(m); } return push.call(this, m, ...rest); };

const uid = 'uji', day = toLocalDateStr(), month = day.slice(0, 7), lastMonth = toLocalDateStr(new Date(new Date().getFullYear(), new Date().getMonth() - 1, 1)).slice(0, 7);
let failed = 0, passed = 0, n = 0;
const only = process.env.ONLY;
const test = async (name: string, fn: () => Promise<void>) => {
  if (only && !name.includes(only)) return;
  try { await fn(); passed++; console.log(`✓ ${name}`); } catch (e: any) { failed++; console.log(`✗ ${name}\n  ${e.stack || e.message}`); }
};
const order = async (id: string) => ({ id, ...(await getDoc(doc(db, 'salesOrders', id))).data() } as SalesOrder);
const exists = async (id: string) => (await getDoc(doc(db, 'salesOrders', id))).exists();
const list = async (name: string) => (await getDocs(collection(db, name))).docs.map((d) => ({ id: d.id, ...d.data() }) as any);
const of = async (name: string, id: string) => (await getDocs(query(collection(db, name), where('refId', '==', id)))).docs.map((d) => d.data() as any);

const books = new Set<string>();
const seedBook = async (id: string, stock: number, cost: number) => {
  books.add(id);
  await setDoc(doc(db, 'purchaseOrders', `po-${id}`), { id: `po-${id}`, status: 'received', bookId: id, items: [{ bookId: id, qty: stock, qtyReceived: stock, priceNTDTotal: stock * cost }], receipts: [{ receivedQty: stock }] });
  await setDoc(doc(db, 'inventoryLedger', `in-${id}`), { id: `in-${id}`, bookId: id, type: 'purchase_received', qtyDelta: stock, unitCost: cost, refId: `po-${id}`, refCollection: 'purchaseOrders', timestamp: Timestamp.fromMillis(Date.now() - 864e5 * 2) });
  await setDoc(doc(db, 'inventory', id), { bookId: id, initialStock: 0, endingStock: stock, readyStock: stock, totalPurchased: stock, totalDispatched: 0, shippedStock: 0, ordersShipped: 0, movingAverageCost: cost, totalInventoryValue: stock * cost, stockStatus: 'in_stock' });
};
const inv = async (id: string) => (await getDoc(doc(db, 'inventory', id))).data()!;
const gl = async (ids: string[]) => {
  const out: Record<string, number> = {};
  for (const id of ids) for (const j of await of('journalEntries', id)) {
    assert.equal(j.lines.reduce((t: number, l: any) => t + l.debit - l.credit, 0), 0, `jurnal ${j.id} seimbang`);
    for (const l of j.lines) out[l.accountCode] = (out[l.accountCode] || 0) + l.debit - l.credit;
  }
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v).sort());
};
/** Stok di layar (dihitung dari order) harus sama dengan dokumen inventory, dan nilai laporan sama dengan buku besar */
const consistent = async (ids: string[]) => {
  const [inventory, ledger, pos, orders, damaged, journals] = await Promise.all(['inventory', 'inventoryLedger', 'purchaseOrders', 'salesOrders', 'damagedStock', 'journalEntries'].map(list));
  const index = buildPerpetualIndex({ books: ids.map((id) => ({ id })), inventoryList: inventory, ledgerEntries: ledger, purchaseOrders: pos, salesOrders: orders, damagedRecords: damaged, journals, freightRecords: [], freightIn: [], freights: [] } as any);
  for (const id of ids) {
    assert.equal(getPhysicalOnHandStockForBook(id, inventory, ledger, pos, orders, damaged), inventory.find((i: any) => i.bookId === id).endingStock, `stok layar ${id} = inventory`);
    // Rata-rata tidak boleh bergeser: harga belinya hanya satu
    const cost = pos.find((p: any) => p.id === `po-${id}`).items[0];
    assert.ok(Math.abs(getMovingAverageLandedCost(id, pos, journals, ledger, orders, [], 0, 0) - cost.priceNTDTotal / cost.qty) < 0.01, `modal rata-rata ${id}`);
  }
  return (id: string) => computePerpetualStates(index, id, lastMonth, month).curr;
};

type Over = Partial<SalesOrder>;
/** Buku A modal 120 harga 300, Buku B modal 100. SO dikirim (dan diselesaikan) lewat fungsi aplikasi yang sebenarnya. */
const start = async (completed: boolean, over: Over = {}, qty = 1) => {
  const k = `${++n}`, a = `a${k}`, b = `b${k}`, id = `o${k}`;
  await seedBook(a, 5, 12000); await seedBook(b, 5, 10000);
  await setDoc(doc(db, 'salesOrders', id), {
    id, orderCode: `#S2612${String(n).padStart(5, '0')}`, orderNumber: `NO-${k}`, status: 'draft', isDraft: false, customerName: 'PEMBELI UJI', phoneNumber: '0900000001', paymentMethod: 'COD', buyerType: 'langsung', platformOrder: 'IopenMall',
    orderDate: Timestamp.now(), createdAt: Timestamp.now(), items: [{ bookId: a, bookName: 'Buku A', bookCover: '', qty, unitPrice: 30000, lineTotal: 30000 * qty, cogsSnapshot: 0 }], subtotal: 30000 * qty, discount: 0, totalPrice: 30000 * qty, ...over,
  });
  await packSalesOrderTransaction(id, uid);
  await shipOrder(await order(id), 'RESI', new Date(), uid);
  if (completed) await completeSalesOrderTransaction(id, uid);
  return { id, a, b, o: await order(id) };
};
const input = (b: string, over: Partial<WrongShipInput> = {}): WrongShipInput => ({
  choice: 'gift', wanted: [{ index: 0, qty: 1 }], sent: [{ bookId: b, bookName: 'Buku B', bookCover: '', qty: 1, price: 30000 }], wantBl: true, more: 'store', addCents: 0, discountNote: '', less: 'keep', ...over,
});
const priced = (b: string, price: number) => [{ bookId: b, bookName: 'Buku B', bookCover: '', qty: 1, price }];
const opt: SaveOptions = { uid, pay: 'COD', returnShipping: false };
const cash = (value: number) => ({ date: day, cash: '1101' as const, value, rate: 480, note: '' });
const snap = async (x: { id: string; a: string; b: string }) => {
  const strip = (i: any) => { const { lastUpdated, ...r } = i; return r; };
  const o: any = await order(x.id);
  for (const k of ['updatedAt', 'wrongShip', 'wrongShipHistory', 'extraBills', 'completedItems', 'discountNote', 'separateCents']) delete o[k];
  const ledger = (await of('inventoryLedger', x.id)).filter((l) => l.type !== 'PACKED').map((l) => [l.bookId, l.type, l.qtyDelta, l.unitCost]).sort();
  return { o, a: strip(await inv(x.a)), b: strip(await inv(x.b)), gl: await gl([x.id]), ledger };
};
const ship = async (id: string) => { await packSalesOrderTransaction(id, uid); await shipOrder(await order(id), 'RESI-2', new Date(), uid); };

for (const done of [false, true]) {
  const st = done ? 'Selesai' : 'Dikirim';
  for (const choice of ['gift', 'return', 'buy'] as const) for (const price of [25000, 30000, 35000]) {
    if (choice !== 'buy' && price !== 30000) continue;
    await test(`${st}, ${choice} ${price / 100}: total tetap, stok benar, Batalkan mengembalikan semuanya`, async () => {
      const x = await start(done), before = await snap(x);
      const r = await saveWrongShip(x.o, input(x.b, { choice, sent: priced(x.b, price) }), opt);
      const p = await order(x.id);
      assert.equal(p.totalPrice, 30000); assert.equal(p.status, x.o.status);
      assert.equal((await inv(x.a)).endingStock, 5); assert.equal((await inv(x.b)).endingStock, 4);
      const g = await gl([x.id, ...r.created.map((o) => o.id)]);
      assert.equal(g['1201'], -10000);
      const at = await consistent([x.a, x.b]);
      if (done) {
        assert.deepEqual([g['5100'] || 0, g['5310'] || 0, g['1202'] || 0], choice === 'gift' ? [0, 10000, 0] : choice === 'buy' ? [10000, 0, 0] : [0, 0, 10000]);
        assert.equal(at(x.a).runningValueCents, 60000); assert.equal(at(x.a).runningStock, 5);
        if (choice !== 'return') { assert.equal(at(x.b).runningValueCents, 40000); assert.equal(at(x.b).runningStock, 4); }
      } else assert.equal(g['1202'], 10000);
      assert.deepEqual(r.created.map((o) => o.orderCode.slice(-3)), choice === 'gift' ? ['-KU'] : choice === 'return' ? ['-SK', '-KU'] : ['-BL']);
      // -SK dan -KU tidak boleh dikirim ke Meta sebagai pembelian; -BL penjualan sungguhan
      for (const c of r.created) assert.equal(!!(await order(c.id) as any).sudahDikirimKeMeta, c.wrongShipOf!.role !== 'bl');
      await cancelWrongShip(p, uid);
      assert.deepEqual(await snap(x), before);
      const c = await order(x.id);
      assert.equal(c.wrongShip, null); assert.equal(c.completedItems ?? null, null);
      for (const o of r.created) assert.equal(o.wrongShipOf!.role === 'sk' ? (await order(o.id)).status === 'cancelled' : !(await exists(o.id)), true);
      const left = (await list('salesOrders')).filter((o) => o.wrongShipOf?.id === p.id);
      assert.deepEqual([...abandonedIds([await order(p.id), ...left])], left.map((o) => o.id));
      assert.equal((await gl([x.id, ...r.created.map((o) => o.id)]))['1201'], -12000);
      await consistent([x.a, x.b]);
    });
  }
}
await test('gift lengkap: -KU dikirim dan selesai, untung 300 − 120 − 100', async () => {
  const x = await start(false), r = await saveWrongShip(x.o, input(x.b), opt), ku = r.created[0];
  await completeSalesOrderTransaction(x.id, uid);
  await ship(ku.id); await completeSalesOrderTransaction(ku.id, uid);
  const g = await gl([x.id, ku.id]);
  assert.deepEqual(g, { '1110': 30000, '1201': -22000, '4100': -30000, '5100': 12000, '5310': 10000 });
  assert.equal((await order(ku.id)).totalPrice, 0);
  assert.equal((await inv(x.a)).shippedStock, 0); assert.equal((await inv(x.b)).shippedStock, 0);
  const at = await consistent([x.a, x.b]);
  assert.equal(at(x.a).runningValueCents, 48000); assert.equal(at(x.b).runningValueCents, 40000);
});
await test('return lengkap: resi diisi, Sudah diambil, lalu dibatalkan dan diambil lagi', async () => {
  const x = await start(true), r = await saveWrongShip(x.o, input(x.b, { choice: 'return' }), opt), [sk, ku] = r.created;
  await assert.rejects(completeSalesOrderTransaction(sk.id, uid), /harus kembali/);
  await assert.rejects(revertOrder(await order(sk.id), uid), /Batalkan atau ganti/);
  await assert.rejects(saveReturnResi(sk, { orderNumber: '', resi: 'X', returnShipping: false }), /nomor order/);
  await saveReturnResi(sk, { orderNumber: 'R1', resi: 'RESI-R', returnShipping: true });
  assert.equal((await order(sk.id)).status, 'returned');
  const take = async () => {
    await reverseSalesOrderTransaction(sk.id, uid, 'cancelled', 'stock');
    await updateDoc(doc(db, 'salesOrders', sk.id), { diambilAt: Timestamp.now(), precedingStatus: 'returned' });
    await markReturned(sk, true);
  };
  await take();
  assert.equal((await inv(x.b)).endingStock, 5); assert.ok((await order(x.id)).wrongShip!.returned);
  await assert.rejects(changeWrongShip(await order(x.id), { ...input(x.b) }, opt), /sudah kembali/);
  await revertOrder(await order(sk.id), uid);
  assert.equal((await inv(x.b)).endingStock, 4); assert.equal((await order(x.id)).wrongShip!.returned, false);
  await take(); await ship(ku.id); await completeSalesOrderTransaction(ku.id, uid);
  assert.deepEqual(await gl([x.id, sk.id, ku.id]), { '1110': 30000, '1201': -12000, '4100': -30000, '5100': 12000 });
  await consistent([x.a, x.b]);
});
await test('semua buku lewat -KU: induk Selesai tanpa modal', async () => {
  const x = await start(false); await saveWrongShip(x.o, input(x.b, { choice: 'return' }), opt);
  await assert.rejects(markOrderReturned(await order(x.id)), /tidak perlu Return/);
  await completeSalesOrderTransaction(x.id, uid);
  assert.deepEqual(await gl([x.id]), { '1110': 30000, '4100': -30000 });
});
await test('sebagian: 1 dari 3 buku salah', async () => {
  const x = await start(false, {}, 3), before = await snap(x);
  await saveWrongShip(x.o, input(x.b), opt);
  const p = await order(x.id);
  assert.deepEqual(p.items.map((i) => [i.bookName, i.qty, i.lineTotal]), [['Buku A', 2, 60000], ['Buku A', 1, 30000], ['Buku B', 1, 0]]);
  assert.equal((await inv(x.a)).endingStock, 3);
  await consistent([x.a, x.b]);
  await cancelWrongShip(p, uid);
  assert.deepEqual(await snap(x), before);
});
for (const done of [false, true]) await test(`ganti pilihan berantai, ${done ? 'Selesai' : 'Dikirim'}: gift, return, gift, dibeli, return, batal`, async () => {
  const x = await start(done), before = await snap(x);
  const r = await saveWrongShip(x.o, input(x.b), opt), ku = r.created[0];
  const step = async (choice: any, over = {}) => { await changeWrongShip(await order(x.id), { ...input(x.b, { choice, ...over }) }, opt); await consistent([x.a, x.b]); assert.equal((await inv(x.a)).endingStock, 5); assert.equal((await inv(x.b)).endingStock, 4); return order(x.id); };
  let p = await step('return');
  assert.equal(p.wrongShip!.ku!.id, ku.id, '-KU tetap'); assert.ok(p.wrongShip!.sk); assert.ok(!p.items.some((i) => i.isFree));
  const sk = p.wrongShip!.sk!;
  p = await step('gift');
  assert.equal((await order(sk.id)).status, 'cancelled'); assert.equal(p.wrongShip!.sk, null);
  await assert.rejects(changeWrongShip(p, { ...input(x.b, { choice: 'gift' }) }, opt), /masih sama/);
  p = await step('buy', { wantBl: false });
  assert.ok(!(await exists(ku.id))); assert.equal(p.items[0].bookName, 'Buku B');
  const bl = await createBuyAgain(p, { uid, pay: 'COD' });
  assert.equal(bl.totalPrice, 30000);
  await assert.rejects(createBuyAgain(p, { uid, pay: 'COD' }), /Sudah dibuatkan/);
  p = await step('return');
  assert.ok(!(await exists(bl.id)));
  await cancelWrongShip(p, uid);
  assert.deepEqual(await snap(x), before);
});
await test('Buku A sudah dikemas: Dibeli dan Batalkan ditolak, ke Return tetap boleh', async () => {
  const x = await start(false), r = await saveWrongShip(x.o, input(x.b), opt), ku = r.created[0];
  await packSalesOrderTransaction(ku.id, uid);
  const p = await order(x.id);
  await assert.rejects(changeWrongShip(p, { ...input(x.b, { choice: 'buy' }) }, opt), /Kembalikan #S\d+-KU ke Pending/);
  await assert.rejects(cancelWrongShip(p, uid), /Kembalikan #S\d+-KU ke Pending/);
  await changeWrongShip(p, { ...input(x.b, { choice: 'return' }) }, opt);
  await revertOrder(await order(ku.id), uid);
  await cancelWrongShip(await order(x.id), uid);
});
for (const done of [false, true]) await test(`tambahan bayar, ${done ? 'Selesai' : 'Dikirim'}: diterima, sebagian, dibatalkan, jadi diskon`, async () => {
  const x = await start(done), r = await saveWrongShip(x.o, input(x.b, { choice: 'buy', wantBl: false, sent: priced(x.b, 35000), more: 'transfer', addCents: 5000 }), opt);
  assert.equal(r.bill!.cents, 5000);
  await assert.rejects(payBill(await order(x.id), r.bill!.id, cash(60)), /Lebih besar/);
  await payBill(await order(x.id), r.bill!.id, cash(30));
  let p = await order(x.id);
  assert.deepEqual(p.extraBills!.map((b) => [b.status, b.cents]), [['paid', 3000], ['open', 2000]]);
  assert.equal(p.amountPaid || 0, 0, 'Piutang tidak ikut berubah'); assert.equal(p.totalPrice, 30000);
  assert.equal((await gl([x.id]))[done ? '4100' : '2110'], done ? -33000 : -3000);
  await assert.rejects(cancelWrongShip(p, uid), /NT\$ 30/);
  await dropBill(p, p.extraBills![1].id);
  p = await order(x.id);
  assert.deepEqual([p.discount, p.separateCents, p.subtotal, p.totalPrice], [2000, 3000, 35000, 30000]);
  await assert.rejects(markOrderReturned(p), /NT\$ 30/);
  if (!done) {
    await completeSalesOrderTransaction(x.id, uid);
    assert.deepEqual(await gl([x.id]), { '1101': 3000, '1110': 30000, '1201': -10000, '4100': -33000, '5100': 10000 });
    await assert.rejects(undoBill(await order(x.id), p.extraBills![0].id, { mode: 'erase', date: day, note: '' }), /sudah Selesai/);
    await undoBill(await order(x.id), p.extraBills![0].id, { mode: 'return', date: day, note: '' });
    assert.deepEqual(await gl([x.id]), { '1110': 30000, '1201': -10000, '4100': -30000, '5100': 10000 });
    await assert.rejects(revertOrder(await order(x.id), uid), /dibalik sesudah Selesai/);
  } else {
    await undoBill(p, p.extraBills![0].id, { mode: 'erase', date: day, note: '' });
    assert.equal((await of('cashFlow', x.id)).length, 0);
    await cancelWrongShip(await order(x.id), uid);
    p = await order(x.id);
    assert.deepEqual([p.discount, p.separateCents, p.subtotal, p.totalPrice], [0, 0, 30000, 30000]);
  }
});
await test('tambahan bayar lewat Cash Rupiah: dibulatkan, selisih ke 5500', async () => {
  const x = await start(false), r = await saveWrongShip(x.o, input(x.b, { choice: 'buy', wantBl: false, sent: priced(x.b, 35000), more: 'transfer', addCents: 5000 }), opt);
  await payBill(await order(x.id), r.bill!.id, { date: day, cash: '1102', value: 20000, rate: 483, note: 'BCA' });
  const g = await gl([x.id]);
  assert.equal(g['2110'], -5000); assert.equal(g['1102']! + (g['5500'] || 0), 5000);
  const [cf] = await of('cashFlow', x.id);
  assert.deepEqual([cf.ledger, cf.amount, cf.direction], ['IDR', 20000, 'inflow']);
  const p = await order(x.id);
  await undoBill(p, p.extraBills![0].id, { mode: 'return', date: day, note: '' });
  assert.deepEqual(await gl([x.id]), { '1201': -10000, '1202': 10000 });
});
for (const done of [false, true]) await test(`kelebihan dikembalikan, ${done ? 'Selesai' : 'Dikirim'}: penjualan turun, total SO tetap`, async () => {
  const x = await start(done), r = await saveWrongShip(x.o, input(x.b, { choice: 'buy', wantBl: false, sent: priced(x.b, 25000), less: 'refund' }), opt);
  await assert.rejects(payBill(await order(x.id), r.bill!.id, cash(20)), /harus dikembalikan/);
  await payBill(await order(x.id), r.bill!.id, cash(50));
  if (!done) { await completeSalesOrderTransaction(x.id, uid); await revertOrder(await order(x.id), uid); assert.equal((await gl([x.id]))['2110'], 5000); await completeSalesOrderTransaction(x.id, uid); }
  assert.deepEqual(await gl([x.id]), { '1101': -5000, '1110': 30000, '1201': -10000, '4100': -25000, '5100': 10000 });
  assert.equal((await order(x.id)).totalPrice, 30000);
});
await test('selisih ditagih di -BL, dan nomor kedua kalinya -KU2', async () => {
  const x = await start(false, {}, 2), r = await saveWrongShip(x.o, input(x.b, { choice: 'buy', sent: priced(x.b, 35000), more: 'bl' }), opt), bl = r.created[0];
  assert.equal(bl.totalPrice, 35000);
  await ship(bl.id); await completeSalesOrderTransaction(bl.id, uid);
  assert.deepEqual(await gl([bl.id]), { '1110': 35000, '1201': -12000, '4100': -35000, '5100': 12000 });
  const p = await order(x.id), i = p.items.findIndex((it) => it.bookName === 'Buku A');
  const r2 = await saveWrongShip(p, input(x.b, { wanted: [{ index: i, qty: 1 }] }), opt);
  assert.ok(r2.created[0].orderCode.endsWith('-KU'));
  assert.equal((await order(x.id)).wrongShipHistory!.length, 1);
  await cancelWrongShip(await order(x.id), uid);
  const back = await order(x.id);
  assert.equal(back.wrongShip!.choice, 'buy'); assert.equal(back.wrongShipHistory!.length, 0);
  await consistent([x.a, x.b]);
});
await test('induk Return: yang kembali Buku B, bukan Buku A', async () => {
  const x = await start(false); await saveWrongShip(x.o, input(x.b), opt);
  await assert.rejects(revertOrder(await order(x.id), uid), /Batalkan salah kirim dulu/);
  await assert.rejects(reverseSalesOrderTransaction(x.id, uid, 'cancelled', 'stock'), /Batalkan salah kirim/);
  await markOrderReturned(await order(x.id));
  await reverseSalesOrderTransaction(x.id, uid, 'cancelled', 'stock');
  assert.equal((await inv(x.a)).endingStock, 5); assert.equal((await inv(x.b)).endingStock, 5);
  assert.deepEqual(await gl([x.id]), {});
});
await test('ditolak tanpa mengubah apa pun: stok B kosong, data sudah berubah, dobel klik, bulan ditutup', async () => {
  const x = await start(false), before = await snap(x), count = (await list('salesOrders')).length;
  await updateDoc(doc(db, 'inventory', x.b), { endingStock: 0 });
  await assert.rejects(saveWrongShip(x.o, input(x.b), opt), /tidak cukup: ada 0, yang terkirim 1/);
  await updateDoc(doc(db, 'inventory', x.b), { endingStock: 5 });
  await assert.rejects(saveWrongShip({ ...x.o, status: 'completed' }, input(x.b), opt), /baru saja berubah/);
  await setDoc(doc(db, 'periodClosings', month), { id: month, status: 'Ditutup' });
  await assert.rejects(saveWrongShip(x.o, input(x.b), opt), /sudah ditutup/);
  await updateDoc(doc(db, 'periodClosings', month), { status: 'Terbuka' });
  assert.deepEqual(await snap(x), before); assert.equal((await list('salesOrders')).length, count);
  const two = await Promise.allSettled([saveWrongShip(x.o, input(x.b), opt), saveWrongShip(x.o, input(x.b), opt)]);
  assert.equal(two.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal((await inv(x.b)).endingStock, 4);
});
await test('nominal diubah dari Piutang sesudahnya: Batalkan mempertahankan nominal itu', async () => {
  const x = await start(true); await saveWrongShip(x.o, input(x.b, { choice: 'buy', wantBl: false, sent: priced(x.b, 35000) }), opt);
  await updateDoc(doc(db, 'salesOrders', x.id), { discount: 5000 + 1000, totalPrice: 29000 });
  await cancelWrongShip(await order(x.id), uid);
  const p = await order(x.id);
  assert.deepEqual([p.subtotal, p.discount, p.totalPrice], [30000, 1000, 29000]);
});
assert.ok(flipped > 50, "pembalikan urutan tidak berjalan");
console.log(`\n${passed} lulus, ${failed} gagal`);
process.exit(failed ? 1 : 0);
