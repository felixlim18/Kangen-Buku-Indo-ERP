// Isi Firestore EMULATOR dengan contoh order untuk menguji Salah Kirim di layar (tanpa data produksi).
// Menolak berjalan tanpa emulator. Akun uji: owner@kbi.test dan staff@kbi.test (sandi: emulator-test-only).
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 npx tsx scripts/emulator/seed-wrong-ship.ts
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';

if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) { console.error('BERHENTI: bukan emulator'); process.exit(1); }
const app = initializeApp({ projectId: 'gen-lang-client-0501656267' });
const db = getFirestore(app, 'ai-studio-53e52a01-a8d6-4019-9f99-16eb3032e0f7');
const ago = (n: number) => Timestamp.fromMillis(Date.now() - n * 864e5);
// judul, harga, modal, stok gudang
const BOOKS: [string, number, number, number][] = [
  ['Bumi Manusia', 300, 120, 4], ['Laut Bercerita', 300, 100, 5], ['Cantik Itu Luka', 350, 130, 3], ['Gadis Kretek', 250, 90, 6], ['Pulang', 280, 110, 2], ['Amba', 320, 125, 0],
];
const idOf = (t: string) => t.toLowerCase().replace(/\W+/g, '-');
const ORDERS: any[] = [
  { id: 'cod', code: 'S261223001', name: 'RINA WULANDARI', d: 3, status: 'shipped', books: ['Bumi Manusia'] },
  { id: 'tf', code: 'S261222008', name: 'SARI PUSPITA', d: 4, status: 'shipped', books: ['Bumi Manusia', 'Pulang'], pay: 'Transfer' },
  { id: 'done', code: 'S261218003', name: 'LINA KARTIKA', d: 9, status: 'completed', books: ['Pulang'] },
  { id: 'shopee', code: 'S261221004', name: '', d: 5, status: 'shipped', books: ['Gadis Kretek'], shopee: true },
  { id: 'hp', code: 'S261223004', name: 'DIAN ANGGRAINI', d: 3, status: 'shipped', books: ['Laut Bercerita'] },
  { id: 'draft', code: 'S261223009', name: 'BUDI SANTOSO', d: 1, status: 'draft', books: ['Gadis Kretek'] },
  // Untuk Kirim sebagian: Amba stoknya kosong
  { id: 'bagi', code: 'S261222011', name: 'MAYA LESTARI', d: 2, status: 'draft', books: ['Laut Bercerita', 'Cantik Itu Luka', 'Amba'] },
  { id: 'bagi-shopee', code: 'S261222012', name: '', d: 2, status: 'draft', books: ['Laut Bercerita', 'Amba'], shopee: true },
];

(async () => {
  const b = db.batch(), put = (path: string, d: any) => b.set(db.doc(path), d);
  const out = (t: string, kinds: string[]) => ORDERS.filter((o) => kinds.includes(o.status) && o.books.includes(t)).length;
  for (const [title, price, cost, stock] of BOOKS) {
    const id = idOf(title), gone = out(title, ['shipped', 'completed']), all = stock + gone;
    put(`catalog/${id}`, { id, title, bookName: title, bookNameLower: title.toLowerCase(), author: '', category: ['Novel'], generalPrice: price * 100, shopeePrice: price * 100 + 2000, resellerPrice: price * 100 - 3000, cover: '', isActive: true, createdAt: ago(60) });
    if (!all) continue;
    put(`purchaseOrders/po-${id}`, { id: `po-${id}`, poCode: `PO-${id}`, status: 'received', bookId: id, orderDate: ago(40), createdAt: ago(40), items: [{ bookId: id, bookName: title, qty: all, qtyReceived: all, priceNTDTotal: all * cost * 100 }], receipts: [{ receivedQty: all, receivedDate: ago(20) }] });
    put(`inventoryLedger/in-${id}`, { id: `in-${id}`, bookId: id, type: 'purchase_received', qtyDelta: all, unitCost: cost * 100, refId: `po-${id}`, refCollection: 'purchaseOrders', timestamp: ago(20) });
    put(`inventory/${id}`, { bookId: id, initialStock: 0, endingStock: stock, readyStock: stock, totalPurchased: all, totalDispatched: gone, shippedStock: out(title, ['shipped']), ordersShipped: gone, movingAverageCost: cost * 100, totalInventoryValue: stock * cost * 100 });
  }
  let n = 0;
  for (const o of ORDERS) {
    const sent = o.status !== 'draft', items = o.books.map((t: string) => { const [, price, cost] = BOOKS.find((x) => x[0] === t)!; return { bookId: idOf(t), bookName: t, bookCover: '', qty: 1, unitPrice: price * 100, lineTotal: price * 100, cogsSnapshot: sent ? cost * 100 : 0 }; });
    const total = items.reduce((a: number, it: any) => a + it.lineTotal, 0), cogs = items.reduce((a: number, it: any) => a + it.cogsSnapshot, 0), paid = o.pay === 'Transfer';
    put(`salesOrders/${o.id}`, {
      id: o.id, orderCode: `#${o.code}`, orderDate: ago(o.d), createdAt: ago(o.d), updatedAt: ago(o.d), customerName: o.name, customerPlatformName: o.shopee ? 'buku_lover88' : o.name.toLowerCase().replace(' ', '.'), phoneNumber: o.shopee ? '' : `09120000${10 + n}`,
      platformChannel: o.shopee ? 'Shopee' : 'WhatsApp', platformOrder: '', orderType: '', buyerType: o.shopee ? 'marketplace' : 'langsung', pickupLogistics: o.shopee ? '' : '7-Eleven', pickupDetails: o.shopee ? '' : '台北門市 131386',
      paymentMethod: o.shopee ? '' : o.pay || 'COD', paymentStatus: paid ? 'paid' : 'unpaid', amountPaid: paid ? total : 0, isDraft: false, status: o.status, orderNumber: sent ? `NO${1000 + n}` : '', items, subtotal: total, discount: 0, totalPrice: total,
      ...(sent ? { shippedAt: ago(o.d - 1), packedAt: ago(o.d - 1), shipment: { shippingNumber: `E8012004${1000 + n}`, arrangedAt: ago(o.d - 1) } } : {}), ...(o.status === 'completed' ? { completedAt: ago(1), paymentStatus: 'paid' } : {}),
    });
    n++;
    if (!sent) continue;
    const journal = (id: string, refType: string, d: number, lines: [string, string, number, number][]) => put(`journalEntries/${id}`, { id, date: ago(d), createdAt: ago(d), description: `#${o.code} - ${refType}`, refType, refId: o.id, isAuto: true, lines: lines.map(([accountCode, account, debit, credit]) => ({ accountCode, account, debit, credit })) });
    journal(`JSH-${o.id}`, 'sales_order_shipped', o.d - 1, [['1202', 'Persediaan Dalam Pengiriman', cogs, 0], ['1201', 'Persediaan Buku', 0, cogs]]);
    if (paid) journal(`JTF-${o.id}`, 'sales_order_transfer_payment', o.d, [['1101', 'Cash: NTD', total, 0], ['2110', 'Pendapatan Diterima di Muka', 0, total]]);
    if (o.status === 'completed') {
      journal(`JDN-${o.id}`, 'sales_order_completed', 1, [['1101', 'Cash: NTD', total, 0], ['4100', 'Penjualan Buku', 0, total]]);
      journal(`JCG-${o.id}`, 'sales_order_completed', 1, [['5100', 'Harga Pokok Penjualan', cogs, 0], ['1202', 'Persediaan Dalam Pengiriman', 0, cogs]]);
    }
    // Order Selesai punya dua baris ledger, sama seperti yang ditulis aplikasi
    for (const it of items) for (const [type, d] of [['DISPATCHED', o.d - 1], ...(o.status === 'completed' ? [['COMPLETED_SALE', 1]] : [])] as [string, number][]) {
      put(`inventoryLedger/${type}-${o.id}-${it.bookId}`, { id: `${type}-${o.id}-${it.bookId}`, bookId: it.bookId, type, qtyDelta: -1, unitCost: it.cogsSnapshot, refId: o.id, refCollection: 'salesOrders', timestamp: ago(d) });
    }
  }
  put('settings/exchangeRate', { rate: 505 });
  put('settings/ongkir_platform_config', { platforms: { '7-Eleven': { enabled: true, enabledAt: '2026-11-25T00:00:00.000Z' } } });
  put('authorizedUsers/owner@kbi.test', { email: 'owner@kbi.test', role: 'owner', displayName: 'Owner Uji', status: 'aktif', permissions: {} });
  put('authorizedUsers/staff@kbi.test', { email: 'staff@kbi.test', role: 'staff', displayName: 'Admin Uji', status: 'aktif', permissions: { sales: true } });
  await b.commit();
  const auth = getAuth(app);
  for (const [email, name] of [['owner@kbi.test', 'Owner Uji'], ['staff@kbi.test', 'Admin Uji']]) {
    try { await auth.getUserByEmail(email); } catch { await auth.createUser({ email, emailVerified: true, password: 'emulator-test-only', displayName: name }); }
  }
  console.log(`${ORDERS.length} order dan ${BOOKS.length} buku contoh dimuat.`);
  process.exit(0);
})();
