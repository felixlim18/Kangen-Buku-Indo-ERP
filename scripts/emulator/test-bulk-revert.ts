// Uji tombol kembalikan per baris Proses Massal (HP): stok, jurnal, dan ledger stok ikut dibalik.
// Memakai fungsi yang sama dengan jendelanya: bulkRowOrder + revertOrder. Jalankan di emulator terpisah (bukan 8080):
//   firebase emulators:exec --only firestore --project demo-kbi-test --config <config dengan port 8188> \
//     "FIRESTORE_TEST_PORT=8188 npx tsx --import ./scripts/emulator/stub/register.mjs scripts/emulator/test-bulk-revert.ts"
import assert from 'node:assert/strict';
import { collection, doc, getDoc, getDocs, query, setDoc, Timestamp, where } from 'firebase/firestore';
import { db } from '../../src/lib/firebase';
import { packSalesOrderTransaction } from '../../src/lib/db-helpers';
import { revertOrder, shipOrder } from '../../src/lib/sales-actions';
import { bulkRowOrder } from '../../src/lib/sales-row-view';
import type { SalesOrder } from '../../src/types';

if (!(db as any)._settings?.host?.startsWith('127.0.0.1:') || (db as any)._settings.host.endsWith(':8080')) throw new Error('Bukan emulator uji');

const uid = 'uji';
let failed = 0;
const test = async (name: string, fn: () => Promise<void>) => {
  try { await fn(); console.log(`✓ ${name}`); } catch (e: any) { failed++; console.log(`✗ ${name}\n  ${e.stack || e.message}`); }
};

const inv = async (bookId: string) => (await getDoc(doc(db, 'inventory', bookId))).data()!;
const order = async (id: string) => ({ id, ...(await getDoc(doc(db, 'salesOrders', id))).data() } as SalesOrder);
const journals = async (id: string) => (await getDocs(query(collection(db, 'journalEntries'), where('refId', '==', id)))).docs.map((d) => d.data());
const ledgers = async (id: string) => (await getDocs(query(collection(db, 'inventoryLedger'), where('refId', '==', id)))).docs.map((d) => d.data());

const seedBook = (id: string, stock: number) => setDoc(doc(db, 'inventory', id), {
  bookId: id, endingStock: stock, readyStock: stock, totalPurchased: stock, totalDispatched: 0, shippedStock: 0, ordersShipped: 0,
  movingAverageCost: 10000, totalInventoryValue: stock * 10000, stockStatus: 'in_stock',
});
const seedOrder = (id: string, bookId: string, qty: number) => setDoc(doc(db, 'salesOrders', id), {
  id, orderCode: `#S${id}`, orderNumber: `SP-${id}`, status: 'draft', isDraft: false, customerName: 'PEMBELI UJI',
  paymentMethod: 'COD', platformOrder: 'Shopee', orderDate: Timestamp.now(), createdAt: Timestamp.now(),
  items: [{ bookId, bookName: `Buku ${bookId}`, qty, price: 30000, subtotal: 30000 * qty }], totalAmount: 30000 * qty,
});

// Baris di jendela: data order dibaca saat jendela dibuka (status Dikemas), status baris 'success' setelah Kirim.
const rowRevert = (rowOrder: SalesOrder, shippedHere: boolean) => revertOrder(bulkRowOrder(rowOrder, shippedHere), uid);

await test('baris yang sudah dikirim: Dikirim ke Dikemas, jurnal Dikirim dihapus, stok tetap keluar', async () => {
  await seedBook('b1', 5);
  await seedOrder('o1', 'b1', 2);
  await packSalesOrderTransaction('o1', uid);
  const rowOrder = await order('o1'); // seperti saat jendela dibuka
  assert.equal(rowOrder.status, 'packed');
  const packedInv = await inv('b1');
  assert.equal(packedInv.endingStock, 3);

  await shipOrder(rowOrder, 'RESI-1', new Date(), uid);
  assert.equal((await order('o1')).status, 'shipped');
  assert.ok((await journals('o1')).length > 0, 'jurnal Dikirim tercatat');
  const shippedInv = await inv('b1');

  await rowRevert(rowOrder, true);
  const after = await order('o1');
  assert.equal(after.status, 'packed');
  assert.equal(after.shipment ?? null, null);
  assert.equal((await journals('o1')).length, 0, 'jurnal Dikirim dihapus');
  const i = await inv('b1');
  assert.equal(i.endingStock, 3, 'stok gudang tetap keluar (masih Dikemas)');
  assert.equal(i.shippedStock, Math.max(0, (shippedInv.shippedStock || 0) - 2));
  assert.equal(i.shippedStock, packedInv.shippedStock || 0, 'shippedStock kembali seperti sebelum dikirim');
});

await test('baris yang sama ditekan lagi (sekarang Dikemas): ke Pending, stok kembali ke gudang', async () => {
  // Setelah kembali ke Dikemas, jendela menyimpan order berstatus packed dan baris idle
  await rowRevert({ ...(await order('o1')) }, false);
  assert.equal((await order('o1')).status, 'draft');
  const i = await inv('b1');
  assert.equal(i.endingStock, 5);
  assert.equal(i.readyStock, 5);
  assert.equal(i.totalDispatched, 0);
  assert.equal((await journals('o1')).length, 0);
  assert.equal((await ledgers('o1')).length, 0, 'ledger PACKED dihapus');
});

await test('baris Dikemas yang belum dikirim: ke Pending, stok kembali, tidak masuk Dikirim', async () => {
  await seedBook('b2', 4);
  await seedOrder('o2', 'b2', 3);
  await packSalesOrderTransaction('o2', uid);
  const rowOrder = await order('o2');
  assert.equal((await inv('b2')).endingStock, 1);
  assert.equal((await ledgers('o2')).length, 1);

  await rowRevert(rowOrder, false);
  const after = await order('o2');
  assert.equal(after.status, 'draft');
  assert.notEqual(after.status, 'confirmed');
  const i = await inv('b2');
  assert.equal(i.endingStock, 4);
  assert.equal(i.readyStock, 4);
  assert.equal(i.totalDispatched, 0);
  assert.equal((await ledgers('o2')).length, 0);
  assert.equal((await journals('o2')).length, 0);
});

await test('status sudah berubah di perangkat lain: ditolak, tidak ada yang dibalik', async () => {
  await seedBook('b3', 2);
  await seedOrder('o3', 'b3', 1);
  await packSalesOrderTransaction('o3', uid);
  const rowOrder = await order('o3'); // jendela mengira masih Dikemas
  await shipOrder(rowOrder, 'RESI-3', new Date(), uid); // dikirim dari perangkat lain
  const before = { inv: await inv('b3'), journals: (await journals('o3')).length };
  await assert.rejects(rowRevert(rowOrder, false), /Statusnya sudah berubah/);
  assert.equal((await order('o3')).status, 'shipped');
  assert.equal((await inv('b3')).endingStock, before.inv.endingStock);
  assert.equal((await journals('o3')).length, before.journals);
});

await test('ditekan dua kali (dua klik cepat): langkah kedua ditolak, stok tidak bertambah dua kali', async () => {
  await seedBook('b4', 3);
  await seedOrder('o4', 'b4', 1);
  await packSalesOrderTransaction('o4', uid);
  const rowOrder = await order('o4');
  await rowRevert(rowOrder, false);
  await assert.rejects(rowRevert(rowOrder, false), /Statusnya sudah berubah/);
  assert.equal((await inv('b4')).endingStock, 3);
});

// Perilaku lama yang dibuang: status 'confirmed' tidak pernah ditulis
await test('tidak ada order berstatus confirmed', async () => {
  const snap = await getDocs(query(collection(db, 'salesOrders'), where('status', '==', 'confirmed')));
  assert.equal(snap.size, 0);
});

console.log(failed ? `\n${failed} gagal` : '\nSemua lulus');
process.exit(failed ? 1 : 0);
