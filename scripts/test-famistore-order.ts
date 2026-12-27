// Uji order FamiStore: aturan data dan file impor (src/lib/famistore-order.ts), dan alur extension
// (famistore-order-bg.js) dengan Chrome dan 好賣+ tiruan. Tidak membuka situs apa pun.
// Jalankan: npx tsx scripts/test-famistore-order.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import * as XLSX from 'xlsx';
import { getAutoShipPlatform, getPrintSection } from '../src/lib/auto-ship';
import {
  buildFamiImportFile, buildFamiOrderData, famistoreAmount, famistoreOrderBlockReason, famistoreProduct, famistoreReceiverName, famistoreStore,
  isFamistoreManualCandidate, isFamistoreOrderCandidate, withFamiStore,
} from '../src/lib/famistore-order';
import { isIopenOrderCandidate } from '../src/lib/iopen-order';
import { getResiSource } from '../src/lib/sales-queue';
import { menuActions, rowText } from '../src/lib/sales-row-view';

let failed = 0;
const test = async (name: string, fn: () => void | Promise<void>) => {
  try { await fn(); console.log(`✓ ${name}`); } catch (e: any) { failed++; console.log(`✗ ${name}\n  ${e.message}`); }
};

const so = (x: any = {}): any => ({
  id: 'a', orderCode: '#S261227001', buyerType: 'langsung', platformOrder: 'FamiStore', pickupLogistics: 'FamilyMart', paymentMethod: 'COD', status: 'draft', isDraft: false,
  customerName: 'SITI NURHALIZA', phoneNumber: '0912-345-678', pickupDetails: '全家新莊八德店', subtotal: 60000, discount: 3000, orderNumber: '',
  items: [{ bookId: 'b1', bookName: 'Bumi Manusia', qty: 1 }, { bookId: 'b2', bookName: 'Laskar Pelangi', qty: 2 }], ...x,
});
const found = { id: '022231', name: '全家新莊八德店', service: '10523', address: '新北市新莊區八德街' };
const request = (x: any = {}) => withFamiStore(buildFamiOrderData(so(x)), found);

const main = async () => {
  await test('syarat: hanya Platform Order FamiStore, FamilyMart, COD, Pending', () => {
    assert.equal(isFamistoreOrderCandidate(so()), true);
    assert.equal(isFamistoreOrderCandidate(so({ orderNumber: 'L26C2709N6' })), false);
    assert.equal(isFamistoreManualCandidate(so({ orderNumber: 'L26C2709N6' })), true);
    assert.equal(famistoreOrderBlockReason(so({ platformOrder: 'FamilyMart' })), 'Platform Order bukan FamiStore');
    assert.equal(famistoreOrderBlockReason(so({ pickupLogistics: '7-Eleven' })), 'Pengiriman bukan FamilyMart');
    assert.equal(famistoreOrderBlockReason(so({ paymentMethod: 'Transfer' })), 'Pembayaran bukan COD');
    assert.equal(famistoreOrderBlockReason(so({ status: 'packed' })), 'Status SO bukan Pending');
    assert.equal(famistoreOrderBlockReason(so({ isDraft: true })), 'SO masih Draft, simpan dulu jadi Pending');
    assert.equal(famistoreOrderBlockReason(so({ buyerType: 'marketplace' })), 'Bukan Direct Order');
    assert.equal(isIopenOrderCandidate(so()), false);
  });
  await test('nama: aturan iOPEN, sampai 10 huruf', () => {
    assert.equal(famistoreReceiverName('Bakiyatussoliha'), 'BAKIYATUSS');
    assert.equal(famistoreReceiverName('RIYAWAN BAGUS'), 'RIYAWAN');
    assert.equal(famistoreReceiverName('ANA'), 'ANAA');
    assert.equal(famistoreReceiverName('林治昇'), '林治昇');
  });
  await test('toko: nomor, nama, dan alamat yang ikut tertulis', () => {
    assert.deepEqual(famistoreStore('022231'), { id: '022231', names: [] });
    assert.deepEqual(famistoreStore('10523'), { service: '10523', names: [] });
    assert.deepEqual(famistoreStore('全家新莊八德店'), { names: ['新莊八德', '新莊八德店'] });
    assert.deepEqual(famistoreStore('全家便利商店新莊八德店'), { names: ['新莊八德', '新莊八德店'] });
    assert.deepEqual(famistoreStore('新莊八德'), { names: ['新莊八德'] });
    assert.deepEqual(famistoreStore('０２２２３１ 新莊八德店'), { id: '022231', names: ['新莊八德', '新莊八德店'] });
    assert.deepEqual(famistoreStore('新北市新莊區八德街15巷2號 全家新莊八德店'), { names: ['新莊八德', '新莊八德店'] });
    assert.throws(() => famistoreStore('022231 021591'));
    assert.throws(() => famistoreStore('新北市 新莊區'));
    assert.throws(() => famistoreStore(''));
  });
  await test('total: subtotal - diskon, 60 sampai 20.000', () => {
    assert.equal(famistoreAmount(so()), 570);
    assert.equal(famistoreAmount(so({ subtotal: 6000, discount: 0 })), 60);
    assert.throws(() => famistoreAmount(so({ subtotal: 5900, discount: 0 })));
    assert.throws(() => famistoreAmount(so({ subtotal: 2000100, discount: 0 })));
    assert.throws(() => famistoreAmount(so({ subtotal: 60050, discount: 0 })));
  });
  await test('商品: diawali nomor SO, maksimal 50 karakter, tanpa barang tertinggal', () => {
    assert.equal(famistoreProduct(so()), 'S261227001 Bumi Manusia, Laskar Pelangi x2');
    assert.equal(famistoreProduct(so({ items: [{ bookName: 'A', qty: 1 }, { bookName: 'B', qty: 1, markedTertinggal: true }] })), 'S261227001 A');
    assert.ok([...famistoreProduct(so({ items: [{ bookName: 'Judul '.repeat(20), qty: 1 }] }))].length <= 50);
  });
  await test('file impor: sama bentuknya dengan contoh resmi, semua sel teks', () => {
    const b64 = buildFamiImportFile(XLSX, request());
    assert.equal(Buffer.from(b64, 'base64').subarray(0, 4).toString('hex'), 'd0cf11e0');
    const wb = XLSX.read(b64, { type: 'base64' });
    assert.deepEqual(wb.SheetNames, ['大量匯單']);
    const ws = wb.Sheets['大量匯單'];
    const row = (n: number) => 'ABCDEFG'.split('').map((c) => ws[`${c}${n}`]);
    assert.deepEqual(row(20).map((c) => c.v), ['取件人姓名', '取件人手機', '取件門市', '商品金額', '運費金額', '商品', '溫層']);
    assert.deepEqual(row(21).map((c) => c.v), ['SITI', '0912345678', '022231', '570', '0', 'S261227001 Bumi Manusia, Laskar Pelangi x2', '常溫']);
    assert.ok(row(21).every((c) => c.t === 's'));
    assert.equal(ws['!ref'], 'A1:G21');
  });
  await test('resi dan cetak: hanya dari Platform Order, nomor FamilyMart biasa tidak ikut', () => {
    assert.equal(getAutoShipPlatform('L26C2709N6'), null);
    assert.equal(getAutoShipPlatform('L26C2709N6', 'FamiStore'), 'famistore');
    assert.equal(getAutoShipPlatform('L26C2709N6', 'FamilyMart'), null);
    assert.equal(getAutoShipPlatform('503397944', 'FamiStore'), 'iopen');
    assert.equal(getResiSource(so({ orderNumber: 'l26c2709n6' })), 'famistore');
    assert.equal(getPrintSection('L26C2709N6', '12345678901', 'FamiStore'), 'famistore');
  });
  await test('daftar Sales Orders: tombol dan keterangan gagal', () => {
    const row = (x: any) => ({ order: so(x), group: 'ready' }) as any;
    const keys = (x: any) => menuActions(row(x), { canEdit: true } as any).map((a) => a.key);
    assert.ok(keys({}).includes('fami') && !keys({}).includes('iopen'));
    assert.ok(!keys({ platformOrder: 'FamilyMart' }).includes('fami'));
    const t = rowText(row({ famiAutoOrder: { state: 'failed', error: 'x' } }), { courier: 'FamilyMart', unpaidTransfer: false });
    assert.deepEqual([t.pay, t.payTone, t.payError], ['COD, FamiStore gagal', 'red', 'x']);
  });

  // ----- extension, dengan Chrome dan situs tiruan -----
  const source = readFileSync(new URL('../extensions chrome/shopee-auto-ship/famistore-order-bg.js', import.meta.url), 'utf8');
  interface Site { stores?: Record<string, any[]>; orders?: any[]; onImport?: (site: Site) => any; onSerial?: (site: Site) => any; calls: string[] }
  const start = (site: Site) => {
    const store: Record<string, any> = {}, tabs = new Map<number, any>(), sent: any[] = [];
    let nextTab = 1, listener: any;
    const chrome = {
      storage: { local: {
        get: async (k: string) => ({ [k]: store[k] }), set: async (v: any) => { Object.assign(store, JSON.parse(JSON.stringify(v))); }, remove: async (k: string) => { delete store[k]; },
      } },
      runtime: { onMessage: { addListener: (f: any) => { listener = f; } }, getPlatformInfo: () => {} },
      tabs: {
        create: async ({ url }: any) => { const t = { id: nextTab++, url, status: 'complete' }; tabs.set(t.id, t); return t; },
        get: async (id: number) => { if (!tabs.has(id)) throw new Error('tidak ada'); return tabs.get(id); },
        remove: async (id: number) => { tabs.delete(id); },
        sendMessage: async (_: number, m: any) => { sent.push(m); },
      },
      scripting: { executeScript: async ({ func, args }: any) => {
        site.calls.push(func.name);
        if (func.name === 'famiPageSearchStore') return [{ result: { stores: site.stores?.[args[1]] || [] } }];
        if (func.name === 'famiPageOrders') {
          const p = args[0];
          return [{ result: { orders: (site.orders || []).filter((o) => (p.orderSerial ? o.orderNo === p.orderSerial : o.product.includes(p.merchandiseQuery))) } }];
        }
        if (func.name === 'famiPageImport') return [{ result: site.onImport!(site) }];
        return [{ result: site.onSerial!(site) }];
      } },
    };
    // Jeda dipercepat; batas waktu (20 detik ke atas) dibiarkan tidak pernah tiba
    const setTimeout = (f: any, ms: number) => (ms >= 20000 ? 0 : globalThis.setTimeout(f, 0));
    const context = createContext({ chrome, setTimeout, clearTimeout: () => {}, setInterval: () => 1, clearInterval: () => {}, console, Date, Promise });
    runInContext(source, context);
    const call = async (msg: any): Promise<any> => {
      const id = `m${Math.random()}`;
      listener({ id, ...msg }, { tab: { id: 99, windowId: 1 } });
      for (let i = 0; i < 500; i++) {
        const r = sent.find((m) => m.type === 'RESULT' && m.id === id);
        if (r) return r;
        await new Promise((ok) => globalThis.setTimeout(ok, 2));
      }
      throw new Error('extension tidak menjawab');
    };
    return { call, store, tabs };
  };
  const req = request();
  const placed = (x: any = {}) => ({ id: 'x', orderNo: 'L26C270001', state: 'handling', shippingWay: 'to store', amount: 570, product: req.product, name: req.name, phone: req.phone, storeId: '022231', storeName: '新莊八德店', resi: '', serialCount: 0, serialExpires: null, ...x });
  const order = (x: any = {}) => ({ type: 'FAMI_ORDER', soId: 'a', req, b64: 'x', ...x });

  await test('extension, toko: cocok persis, nama mirip ditolak, nomor dan nama yang beda ditolak', async () => {
    const { call, tabs } = start({ calls: [], stores: { 新莊八德: [{ ...found, id: '1', name: '全家新莊八德二店' }, found], 八德: [found], '022231': [found] } });
    assert.equal((await call({ type: 'FAMI_STORE', store: { names: ['新莊八德', '新莊八德店'] } })).store.id, '022231');
    const near = await call({ type: 'FAMI_STORE', store: { names: ['八德'] } });
    assert.ok(!near.ok && /Yang mirip: 全家新莊八德店 022231/.test(near.error));
    assert.equal((await call({ type: 'FAMI_STORE', store: { id: '022231', names: [] } })).ok, true);
    assert.match((await call({ type: 'FAMI_STORE', store: { id: '022231', names: ['中正'] } })).error, /beda dengan nama toko di SO/);
    assert.equal(tabs.size, 0);
  });
  await test('extension, order: dibuat sekali, hasil disimpan sampai ERP mengonfirmasi', async () => {
    const site: Site = { calls: [], onImport: () => ({ answered: true, failedLineNo: null, orders: [{ orderNo: 'L26C270001', amount: 570 }] }) };
    const { call, store } = start(site);
    const r = await call(order());
    assert.deepEqual([r.ok, r.state, r.orderNo], [true, 'done', 'L26C270001']);
    assert.equal(store.famiOrderResults.a.orderNo, 'L26C270001');
    assert.equal(store.famiOrderInFlight, undefined);
    assert.equal((await call({ type: 'FAMI_ORDER_PENDING' })).results.a.state, 'done');
  });
  await test('extension, Latihan: file tidak pernah dikirim', async () => {
    const site: Site = { calls: [] };
    const { call, store } = start(site);
    const r = await call(order({ dryRun: true }));
    assert.deepEqual([r.ok, r.state, r.orderNo], [true, 'done', undefined]);
    assert.ok(!site.calls.includes('famiPageImport'));
    assert.equal(store.famiOrderResults, undefined);
  });
  await test('extension: order SO yang sudah ada dipakai lagi; data beda ditolak; batal dan -KU diabaikan', async () => {
    const run = async (orders: any[]) => {
      const site: Site = { calls: [], orders, onImport: () => ({ answered: true, failedLineNo: null, orders: [{ orderNo: 'BARU' }] }) };
      return { r: await start(site).call(order()), posted: site.calls.includes('famiPageImport') };
    };
    const same = await run([placed()]);
    assert.deepEqual([same.r.orderNo, same.r.reused, same.posted], ['L26C270001', true, false]);
    const other = await run([placed({ amount: 600, phone: '0911111111' })]);
    assert.deepEqual([other.r.state, other.posted], ['failed', false]);
    assert.match(other.r.error, /nomor HP, total NT\$ 600/);
    assert.equal((await run([placed({ state: 'canceled' })])).r.orderNo, 'BARU');
    assert.equal((await run([placed({ product: 'S261227001-KU Buku' })])).r.orderNo, 'BARU');
  });
  await test('extension: ditolak = gagal; jawaban hilang = dicari dulu, tidak dikirim dua kali', async () => {
    const reject: Site = { calls: [], onImport: () => ({ answered: true, failedLineNo: 21, reason: 'invalid store', orders: [] }) };
    const r1 = await start(reject).call(order());
    assert.deepEqual([r1.state, /店號錯誤/.test(r1.error)], ['failed', true]);
    const lost: Site = { calls: [], orders: [], onImport: (s) => { s.orders!.push(placed()); return { answered: false, status: 0, error: 'Network Error' }; } };
    const r2 = await start(lost).call(order());
    assert.deepEqual([r2.state, r2.orderNo], ['done', 'L26C270001']);
    const gone: Site = { calls: [], orders: [], onImport: () => ({ answered: false, status: 502, error: '' }) };
    const r3 = await start(gone).call(order());
    assert.equal(r3.state, 'unknown');
    assert.equal(gone.calls.filter((c) => c === 'famiPageImport').length, 1);
  });
  await test('extension, 取寄件編號: yang ada dipakai, yang belum ada diminta sekali, kedaluwarsa ditolak', async () => {
    const ship = { type: 'AUTO_SHIP', platform: 'famistore', orderNo: 'l26c270001' };
    const has: Site = { calls: [], orders: [placed({ resi: '12345678901' })] };
    assert.equal((await start(has).call(ship)).resi, '12345678901');
    assert.ok(!has.calls.includes('famiPageGetSerial'));
    const none: Site = { calls: [], orders: [placed()], onSerial: (s) => { s.orders![0].resi = '10987654321'; return { ok: true }; } };
    assert.equal((await start(none).call(ship)).resi, '10987654321');
    const old: Site = { calls: [], orders: [placed({ resi: '12345678901', serialExpires: '2026-12-24T16:00:00.000Z' })] };
    assert.match((await start(old).call(ship)).error, /kedaluwarsa/);
    assert.match((await start({ calls: [], orders: [] }).call(ship)).error, /tidak ditemukan/);
  });

  process.exit(failed ? 1 : 0);
};
void main();
