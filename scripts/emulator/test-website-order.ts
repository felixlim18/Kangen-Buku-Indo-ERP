// Uji pesanan website sampai ke Firestore: simpan sekali, foto, tanda tangan, dan batal dari dua arah. Website ditiru dengan server kecil.
//   firebase emulators:start --only firestore --project demo-kbi-test --config <config dengan port 8188>, lalu di terminal lain:
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8188 FIRESTORE_TEST_PORT=8188 TZ=UTC node --import tsx --import ./scripts/emulator/stub/register.mjs scripts/emulator/test-website-order.ts
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';

if (!/^(127\.0\.0\.1|localhost):(?!8080$)\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || '')) throw new Error('Bukan emulator uji');
process.env.WEBSITE_ORDER_KEY = 'kunci-uji';
const { default: express } = await import('express');
const { db: clientDb } = await import('../../src/lib/firebase');
void clientDb;
const { cancelWebsiteOrder, signWebsite, website, websiteOrderHandler } = await import('../../src/server/website-order');
const { getDb, Timestamp } = await import('../../src/server/firestore-admin');
const db = getDb();

const app = express();
app.use(express.json({ limit: '20mb', verify: (req: any, _res, buf) => { req.rawBody = buf; } }));
app.post('/api/website/order', websiteOrderHandler);
let web = { status: 200, body: { result: 'batal' } as any }, calls: any[] = [];
app.post('/wp-json/kbi/v1/erp-batal', (req: any, res) => {
  assert.equal(req.headers['x-kbi-sign'], signWebsite('web', String(req.headers['x-kbi-time']), req.rawBody));
  calls.push(req.body); res.status(web.status).json(web.body);
});
const server = app.listen(0, '127.0.0.1'); await new Promise((r) => server.once('listening', r));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
process.env.WEBSITE_URL = base;

const pesanan = (id: number, over = {}) => ({ id, number: String(id), createdAt: 1767300000, cancelled: false, name: 'Ana', phone: '0912345678', whatsapp: '', via: '711', store: '新中壢', storeNo: '123456', address: '', payment: 'cod', lines: [{ name: 'Laut Bercerita', qty: 1, subtotal: 432, productId: 7, variationId: 0, sku: '' }], discount: 0, coupons: [], total: 432, ...over });
const post = async (data: any, o: { time?: number; sign?: string } = {}) => {
  const body = JSON.stringify(data), time = String(o.time ?? Math.floor(Date.now() / 1000));
  const res = await fetch(`${base}/api/website/order`, { method: 'POST', body, headers: { 'Content-Type': 'application/json', 'X-KBI-Time': time, 'X-KBI-Sign': o.sign ?? signWebsite('erp', time, body) } });
  return { status: res.status, ...(await res.json() as any) };
};
const get = async (id: number) => (await db.doc(`salesOrders/web_${id}`).get()).data() as any;
/** Ubah SO seperti layar ERP, lalu jalankan pemicunya */
const change = async (id: number, patch: any) => { const before = await get(id); await db.doc(`salesOrders/web_${id}`).update(patch); return cancelWebsiteOrder(`web_${id}`, before, await get(id)); };

let failed = 0;
const test = async (name: string, fn: () => Promise<void>) => { try { await fn(); console.log(`✓ ${name}`); } catch (e: any) { failed++; console.log(`✗ ${name}\n  ${e.stack || e.message}`); } };
await db.doc('catalog/b1').set({ bookName: 'Laut Bercerita', bookNameLower: 'laut bercerita', websiteId: '7', isActive: true });
await db.doc('inventory/b1').set({ bookId: 'b1', movingAverageCost: 15000 });
await db.doc('categories/config_logistik_default_7-11').set({ name: '7-11' });

await test('tanda tangan salah, lama, atau untuk arah lain ditolak', async () => {
  const data = { order: pesanan(1) }, now = Math.floor(Date.now() / 1000);
  assert.equal((await post(data, { sign: 'a'.repeat(64) })).status, 401);
  assert.equal((await post(data, { time: now - 600 })).status, 401);
  assert.equal((await post(data, { sign: signWebsite('web', String(now), JSON.stringify(data)) })).status, 401);
  assert.equal((await post({ order: pesanan(1, { via: 'x' }) })).status, 400);
  assert.equal(await get(1), undefined);
});
await test('uji tidak menyimpan apa pun', async () => {
  const r = await post({ uji: true, order: pesanan(2) });
  assert.deepEqual([r.result, r.draft.items[0].bookId, r.draft.pickupLogistics], ['uji', 'b1', '7-11']);
  assert.equal((await db.collection('salesOrders').get()).size, 0);
  assert.equal((await db.collection('counters').get()).size, 0);
});
await test('kiriman bersamaan hanya jadi satu draft', async () => {
  const rs = await Promise.all([1, 2, 3].map(() => post({ order: pesanan(3) })));
  assert.deepEqual(rs.map((r) => r.result).sort(), ['ada', 'ada', 'dibuat']);
  assert.equal(new Set(rs.map((r) => r.code)).size, 1);
  const so = await get(3);
  assert.deepEqual([so.isDraft, so.status, so.items[0].cogsSnapshot, so.totalPrice, so.orderDate.seconds, so.orderNumber], [true, 'draft', 15000, 43200, 1767300000, '']);
  const count = (await db.collection('counters').get()).docs[0];
  assert.equal(count.data().value, 1);
  assert.equal(so.orderCode, `#${count.id.replace('_', '')}001`);
});
await test('foto tersimpan, dan gagal menyimpan foto tidak menggagalkan order', async () => {
  const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(200)]).toString('base64'), old = website.storePhoto;
  website.storePhoto = async () => 'https://foto';
  await post({ order: pesanan(4), photo: jpg });
  assert.equal((await get(4)).addressPhotoUrl, 'https://foto');
  website.storePhoto = async () => { throw new Error('penuh'); };
  await post({ order: pesanan(5), photo: jpg });
  website.storePhoto = old;
  assert.deepEqual([(await get(5)).addressPhotoUrl, (await get(5)).customerNote], ['', 'Foto alamat ada di WooCommerce']);
});
await test('batal di website: draft ikut batal dan tidak dikirim balik', async () => {
  const before = await get(3), r = await post({ order: pesanan(3, { cancelled: true }) }), so = await get(3);
  assert.deepEqual([r.result, so.status, so.websiteOrder.cancelledBy], ['batal', 'cancelled', 'website']);
  assert.equal(await cancelWebsiteOrder('web_3', before, so), '');
  assert.equal(calls.length, 0);
});
await test('batal di website sesudah dikonfirmasi: hanya peringatan', async () => {
  await db.doc('salesOrders/web_4').update({ isDraft: false });
  assert.equal((await post({ order: pesanan(4, { cancelled: true }) })).result, 'diperingatkan');
  assert.deepEqual([(await get(4)).status, (await get(4)).websiteOrder.cancelledBy], ['draft', 'website']);
});
await test('batal sebelum pernah masuk: tidak dibuat', async () => {
  assert.equal((await post({ order: pesanan(6, { cancelled: true }) })).result, 'tidak-ada');
  assert.equal(await get(6), undefined);
});
await test('batal di ERP diteruskan, gagal dicoba lagi, lalu kabar dari website tidak berputar', async () => {
  web = { status: 503, body: {} };
  await assert.rejects(change(5, { status: 'cancelled' }));
  assert.equal((await get(5)).websiteOrder.cancelSync, 'failed');
  web = { status: 200, body: { result: 'batal' } };
  assert.equal(await change(5, { 'websiteOrder.cancelRetryAt': Timestamp.now() }), 'done');
  assert.deepEqual(calls.at(-1), { id: 5, code: (await get(5)).orderCode });
  const n = calls.length;
  await post({ order: pesanan(5, { cancelled: true }) });
  assert.equal((await get(5)).websiteOrder.cancelledBy, undefined);
  assert.equal(calls.length, n);
});
await test('ditolak website, dan ditahan SO sisa', async () => {
  await post({ order: pesanan(7) }); await post({ order: pesanan(8) });
  web = { status: 409, body: { pesan: 'Pesanan sudah Selesai.' } };
  assert.equal(await change(7, { status: 'cancelled' }), 'refused');
  assert.equal((await get(7)).websiteOrder.cancelError, 'Pesanan sudah Selesai.');
  await db.doc('salesOrders/sisa').set({ status: 'draft', orderCode: '#S1-SISA' });
  const n = calls.length;
  assert.equal(await change(8, { status: 'cancelled', childOrderIds: ['sisa'] }), 'refused');
  assert.equal(calls.length, n);
});
server.close();
console.log(failed ? `${failed} gagal` : 'Semua lulus');
process.exit(failed ? 1 : 0);
