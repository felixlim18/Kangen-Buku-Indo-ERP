// Uji Transfer + COD sampai ke Firestore: DP masuk, kemas, kirim, Selesai, piutang sisa, lalu semuanya dibatalkan lagi.
//   firebase emulators:exec --only firestore --project demo-kbi-test --config <config dengan port 8188> \
//     "FIRESTORE_TEST_PORT=8188 npx tsx --import ./scripts/emulator/stub/register.mjs scripts/emulator/test-dp.ts"
import assert from 'node:assert/strict';
import { collection, doc, getDoc, getDocs, setDoc, Timestamp, updateDoc } from 'firebase/firestore';
import { db } from '../../src/lib/firebase';
import { completeSalesOrderTransaction, confirmSalesOrderTransaction, packSalesOrderTransaction, revertCompletedSalesOrderToShipped } from '../../src/lib/db-helpers';
import { toLocalDateStr } from '../../src/lib/date-utils';
import { iopenAmount } from '../../src/lib/iopen-order';
import { postEntries, undoEntry } from '../../src/lib/receivable-posting';
import { fromOrder, isOpen, isReceivableOrder, leftOf } from '../../src/lib/receivables';
import { agreedRp, fromSalesOrder, leftOf as transferLeft, planReceive, type Cash } from '../../src/lib/transfer-income';
import { deletePayment, moveToOrder, receiveTransfers, refundOrder } from '../../src/lib/transfer-posting';
import type { SalesOrder } from '../../src/types';

if (!(db as any)._settings?.host?.startsWith('127.0.0.1:') || (db as any)._settings.host.endsWith(':8080')) throw new Error('Bukan emulator uji');
const uid = 'uji', today = toLocalDateStr();
let failed = 0, passed = 0, n = 0;
const test = async (name: string, fn: () => Promise<void>) => {
  try { await fn(); passed++; console.log(`✓ ${name}`); } catch (e: any) { failed++; console.log(`✗ ${name}\n  ${e.stack || e.message}`); }
};
const order = async (id: string) => ({ ...(await getDoc(doc(db, 'salesOrders', id))).data(), id } as SalesOrder);
/** Saldo per akun dari semua jurnal order ini (debit − kredit). Setiap jurnal harus seimbang. */
const saldo = async (...ids: string[]) => {
  const out: Record<string, number> = {};
  for (const d of (await getDocs(collection(db, 'journalEntries'))).docs.map((x) => x.data()).filter((x) => ids.includes(x.refId))) {
    assert.equal(d.lines.reduce((a: number, l: any) => a + l.debit - l.credit, 0), 0, `jurnal ${d.id} seimbang`);
    for (const l of d.lines) out[l.accountCode] = (out[l.accountCode] || 0) + l.debit - l.credit;
  }
  return out;
};
const start = async (over: any = {}) => {
  const k = ++n, id = `dp${k}`, b = `bk${k}`;
  await setDoc(doc(db, 'purchaseOrders', `po-${b}`), { id: `po-${b}`, status: 'received', bookId: b, items: [{ bookId: b, qty: 5, qtyReceived: 5, priceNTDTotal: 50000 }], receipts: [], purchaseDate: Timestamp.now(), createdAt: Timestamp.now() });
  await setDoc(doc(db, 'inventoryLedger', `in-${b}`), { id: `in-${b}`, bookId: b, type: 'purchase_received', qtyDelta: 5, unitCost: 10000, refId: `po-${b}`, refCollection: 'purchaseOrders', timestamp: Timestamp.now() });
  await setDoc(doc(db, 'inventory', b), { bookId: b, initialStock: 0, endingStock: 5, readyStock: 5, totalPurchased: 5, totalDispatched: 0, shippedStock: 0, ordersShipped: 0, movingAverageCost: 10000 });
  await setDoc(doc(db, 'salesOrders', id), {
    id, orderCode: `#S27010190${k}`, status: 'draft', isDraft: false, customerName: 'PEMBELI UJI', customerPlatformName: 'uji', phoneNumber: '0900000001', paymentMethod: 'COD', buyerType: 'langsung',
    platformChannel: 'LINE', platformOrder: 'Iopen Mall', pickupLogistics: '7-11', pickupDetails: '123456', orderDate: Timestamp.now(), createdAt: Timestamp.now(), updatedAt: Timestamp.now(),
    items: [{ bookId: b, bookName: b, bookCover: '', qty: 1, unitPrice: 100000, lineTotal: 100000, cogsSnapshot: 0 }],
    subtotal: 100000, discount: 0, platformFee: 3800, totalPrice: 96200, dpCents: 50000, ...over,
  });
  return id;
};
const receive = async (id: string, value: number, cash: Cash = '1101', rate = 500) => {
  const t = fromSalesOrder(await order(id));
  const plan = planReceive({ left: transferLeft(t), cash, value, rate, mode: 'tagih', agreed: agreedRp(t) });
  return receiveTransfers([{ t, plan }], { date: today, cash, rate, closedPeriods: [] });
};
const ship = async (id: string) => { await packSalesOrderTransaction(id, uid); await updateDoc(doc(db, 'salesOrders', id), { resiNumber: 'R1', shipment: { shippingNumber: 'R1' } }); await confirmSalesOrderTransaction(id, uid); };
const ar = async (id: string) => fromOrder(id, await order(id));
const opts = { date: today, cash: '1101' as const, fx: 500, by: 'uji', closedPeriods: [] as string[] };

await test('alur penuh: DP 500 masuk, kemas, kirim, Selesai, sisa 462 jadi piutang lalu lunas', async () => {
  const id = await start();
  await assert.rejects(() => packSalesOrderTransaction(id, uid), /belum tercatat lunas/);
  await assert.rejects(async () => receiveTransfers([{ t: fromSalesOrder(await order(id)), plan: planReceive({ left: 96200, cash: '1101', value: 962, rate: 500 }) }], { date: today, cash: '1101', rate: 500, closedPeriods: [] }), /sisa tagihannya hanya/);
  await receive(id, 300);
  await assert.rejects(() => packSalesOrderTransaction(id, uid), /belum tercatat lunas/);
  await receive(id, 200);
  let o = await order(id);
  assert.deepEqual([o.amountPaid, o.paymentStatus], [50000, 'partial']);
  assert.equal(iopenAmount(o), 500);
  await ship(id);
  await completeSalesOrderTransaction(id, uid, 30);
  o = await order(id);
  assert.deepEqual([o.status, o.amountPaid, o.dpApplied, o.isUnpaid, o.totalPrice], ['completed', 50000, 50000, true, 96200]);
  const s = await saldo(id);
  assert.deepEqual([s['1101'], s['2110'] || 0, s['1110'], s['5330'], s['4100']], [50000, 0, 46200, 3800, -100000]);
  const r = await ar(id);
  assert.equal(isReceivableOrder(o), true);
  assert.equal(leftOf(r), 46200);
  const [p] = await postEntries([{ r, entry: { pay: 46200, expectTotal: 46200 } }], opts);
  o = await order(id);
  assert.deepEqual([o.amountPaid, o.paymentStatus, isOpen(await ar(id))], [96200, 'paid', false]);
  assert.equal((await saldo(id))['1110'], 0);
  // Dibatalkan satu per satu sampai kembali ke Dikirim
  await assert.rejects(() => revertCompletedSalesOrderToShipped(id, uid), /sudah dilunasi/);
  await undoEntry(await ar(id), p.journals[0], []);
  assert.deepEqual([(await order(id)).amountPaid, leftOf(await ar(id))], [50000, 46200]);
  await revertCompletedSalesOrderToShipped(id, uid);
  o = await order(id);
  assert.deepEqual([o.status, o.amountPaid, o.dpApplied, o.paymentStatus], ['shipped', 50000, null, 'partial']);
  assert.deepEqual([(await saldo(id))['2110'], (await saldo(id))['1110'] || 0], [-50000, 0]);
  await completeSalesOrderTransaction(id, uid, 30);
  assert.equal(leftOf(await ar(id)), 46200, 'diselesaikan lagi hasilnya sama');
});

await test('nominal piutang diubah: total SO tetap memuat DP', async () => {
  const id = await start(); await receive(id, 500); await ship(id); await completeSalesOrderTransaction(id, uid, 30);
  const [p] = await postEntries([{ r: await ar(id), entry: { nominal: 45000, expectTotal: 46200 } }], opts);
  let o = await order(id);
  assert.deepEqual([o.totalPrice, o.discount, leftOf(await ar(id)), (await saldo(id))['1110']], [95000, 1200, 45000, 45000]);
  await undoEntry(await ar(id), p.journals[0], []);
  o = await order(id);
  assert.deepEqual([o.totalPrice, o.discount, leftOf(await ar(id))], [96200, 0, 46200]);
});

await test('DP rupiah yang disepakati: lunas walau kurs naik, selisihnya ke 5500', async () => {
  const id = await start({ dpRp: 250000 });
  await receive(id, 250000, '1102', 520);
  const o = await order(id), s = await saldo(id);
  assert.equal(o.amountPaid, 50000);
  assert.deepEqual([s['2110'], s['1102'] + s['5500']], [-50000, 50000]);
  await packSalesOrderTransaction(id, uid);
  assert.equal((await order(id)).status, 'packed');
});

await test('DP belum masuk: tidak bisa diselesaikan', async () => {
  const id = await start(); await receive(id, 500); await ship(id);
  await updateDoc(doc(db, 'salesOrders', id), { dpCents: 60000 });
  await assert.rejects(() => completeSalesOrderTransaction(id, uid, 30), /belum lunas/);
  assert.equal((await order(id)).status, 'confirmed', 'tetap Dikirim');
});

await test('penerimaan salah catat dihapus: kembali menunggu DP', async () => {
  const id = await start(), [jid] = await receive(id, 500);
  await deletePayment(fromSalesOrder(await order(id)), jid, []);
  assert.equal((await order(id)).amountPaid, 0);
  await assert.rejects(() => packSalesOrderTransaction(id, uid), /belum tercatat lunas/);
});

await test('batal: DP dikembalikan, atau dipindah ke order lain paling banyak sebesar DP-nya', async () => {
  const a = await start(); await receive(a, 500);
  await refundOrder(fromSalesOrder(await order(a)), { date: today, note: 'batal', closedPeriods: [], uid });
  assert.deepEqual([(await order(a)).status, (await saldo(a))['2110'], (await saldo(a))['1101']], ['cancelled', 0, 0]);
  const b = await start(), c = await start({ dpCents: 40000 }), d = await start(); await receive(b, 500);
  await assert.rejects(async () => moveToOrder(fromSalesOrder(await order(b)), fromSalesOrder(await order(c)), { note: 'ganti', uid }), /lebih besar dari sisa tagihan/);
  await moveToOrder(fromSalesOrder(await order(b)), fromSalesOrder(await order(d)), { note: 'ganti', uid });
  assert.deepEqual([(await order(b)).status, (await order(d)).amountPaid, (await order(d)).paymentStatus], ['cancelled', 50000, 'partial']);
  await packSalesOrderTransaction(d, uid);
});

await test('COD biasa dan Transfer tidak berubah', async () => {
  const c = await start({ dpCents: null }); await ship(c); await completeSalesOrderTransaction(c, uid, 30);
  const s = await saldo(c), o = await order(c);
  assert.deepEqual([s['1110'], s['5330'], s['4100'], s['2110'], o.amountPaid, o.dpApplied, o.paymentStatus], [96200, 3800, -100000, undefined, 0, undefined, 'unpaid']);
  const t = await start({ dpCents: null, paymentMethod: 'Transfer', platformFee: 0, totalPrice: 100000 }); await receive(t, 1000); await ship(t); await completeSalesOrderTransaction(t, uid, 30);
  const st = await saldo(t);
  assert.deepEqual([st['1101'], st['2110'], st['4100'], st['1110'], (await order(t)).paymentStatus], [100000, 0, -100000, undefined, 'paid']);
});

console.log(`${passed} lulus, ${failed} gagal`);
process.exit(failed ? 1 : 0);
