// Isi Firestore EMULATOR dengan contoh Katalog Buku untuk menguji tabnya (tanpa data produksi).
// Menolak berjalan tanpa emulator. Akun uji: owner@kbi.test dan staff@kbi.test (sandi: emulator-test-only).
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 npx tsx scripts/emulator/seed-catalog.ts
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';

if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) { console.error('BERHENTI: bukan emulator'); process.exit(1); }
const app = initializeApp({ projectId: 'gen-lang-client-0501656267' });
const db = getFirestore(app, 'ai-studio-53e52a01-a8d6-4019-9f99-16eb3032e0f7');
const ago = (days: number) => Timestamp.fromMillis(Date.now() - days * 86_400_000);
const cover = (a: string, b: string) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="250" height="350"><rect width="250" height="350" fill="${a}"/><circle cx="125" cy="140" r="62" fill="${b}"/><rect y="250" width="250" height="100" fill="${b}" opacity=".35"/></svg>`)}`;
const DOT = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const CATS: [string, string][] = [['Novel Sastra', '#2563a8'], ['Novel Romantis', '#b8337a'], ['Pengembangan Diri', '#0f7a6c'], ['Bisnis & Keuangan', '#b45309'], ['Keluarga & Hubungan', '#6d4bc0'], ['Anak', '#c2410c'], ['Sejarah', '#7c5a1e'], ['Kosong', '#475569']];
const catId = (name: string) => `kat-${name.toLowerCase().replace(/\W+/g, '-')}`;
type B = [title: string, author: string, cats: string[], mp: number, um: number, cost: number, got: number, out: number, ordered: number, min: number, shopee: string, web: string, x?: any];
const BOOKS: B[] = [
  ['Laut Bercerita', 'Leila S. Chudori', ['Novel Sastra', 'Sejarah'], 599, 570, 271, 31, 24, 3, 5, '24563310987', '2104', { cover: cover('#12406b', '#e8f1f7'), description: 'Kisah Biru Laut dan kawan-kawannya, aktivis mahasiswa yang hilang pada 1998.\n\nDan keluarga yang terus menunggu mereka pulang.' }],
  ['Surat Terakhir Dari Ayah', 'Kusdinaain', ['Keluarga & Hubungan'], 599, 570, 262, 3, 3, 2, 0, '', ''],
  ['Filosofi Teras', 'Henry Manampiring', ['Pengembangan Diri'], 549, 520, 238, 43, 31, 4, 6, '19877120456', '1688', { cover: cover('#efe3c8', '#b5502f') }],
  ['Gadis Kretek', 'Ratih Kumala', ['Novel Sastra'], 579, 550, 254, 17, 14, 5, 3, '20119384475', '1802', { cover: cover('#8c1f2b', '#f0d9b0'), resellerPrice: 50000 }],
  ['NKCTHI: Nanti Kita Cerita Tentang Hari Ini, Edisi Khusus Ulang Tahun dengan Judul yang Sangat Panjang', 'Marchella FP', ['Pengembangan Diri', 'Keluarga & Hubungan', 'Anak'], 649, 620, 300, 0, 0, 0, 0, '', '1900'],
  ['Laskar Pelangi', 'Andrea Hirata', [], 529, 500, 229, 16, 11, 0, 3, '18200456612', '1502', { category: 'Novel Sastra' }],
  ['Buku Aktivitas Balita', 'Tim Redaksi', ['Anak'], 399, 380, 0, 0, 0, 0, 0, '26102237789', '', { isActive: false }],
  ['Sang Pemimpi', 'Andrea Hirata', ['Novel Sastra'], 529, 500, 600, 3, 2, 0, 0, '', '1503', { shopeeIds: ['123:456'], cover: DOT }],
  ['Buku Tanpa Pengarang', '', [], 0, 300, 0, 0, 0, 0, 0, '', '', { cover: 'https://images.unsplash.com/photo-1543002588-bfa74002ed7e?w=400&q=80' }],
  ...Array.from({ length: 130 }, (_, i): B => [`Judul Contoh ${String(i + 1).padStart(3, '0')}`, `Penulis ${i % 9}`, [CATS[i % 7][0]], 400 + i, 380 + i, 200, i % 5, 0, 0, 0, `30000${i}`, `50${i}`]),
];

(async () => {
  const old = await db.listCollections();
  for (const c of old) if (['catalog', 'categories', 'inventory', 'inventoryLedger', 'salesOrders', 'purchaseOrders', 'userActivities'].includes(c.id)) await db.recursiveDelete(c);
  let batch = db.batch(), n = 0;
  const put = async (path: string, d: any) => { batch.set(db.doc(path), d); if (++n % 400 === 0) { await batch.commit(); batch = db.batch(); } };
  for (const [name, color] of CATS) await put(`categories/${catId(name)}`, { id: catId(name), name, color, createdAt: ago(200) });
  await put('categories/config_urutan', { order: [] });
  for (const [i, [title, author, cats, mp, um, cost, got, out, ordered, min, shopeeId, websiteId, x]] of BOOKS.entries()) {
    const id = `b${i}`;
    await put(`catalog/${id}`, { id, productId: `KB-2612${String(19 - (i % 18)).padStart(2, '0')}-${String(i + 1).padStart(4, '0')}`, bookName: title, bookNameLower: title.toLowerCase(), author, category: cats.map(catId), shopeePrice: mp * 100, generalPrice: um * 100, minOrder: min, description: '', cover: '', shopeeId, websiteId, isActive: true, createdAt: ago(60), updatedAt: ago(60), ...x });
    await put(`inventory/${id}`, { bookId: id, bookName: title, initialStock: 0, totalPurchased: got, endingStock: got - out, readyStock: got - out, movingAverageCost: got ? cost * 100 : 0 });
    if (got) {
      await put(`purchaseOrders/po-${id}`, { id: `po-${id}`, purchaseCode: `PO2611-${i}`, status: 'received', createdAt: ago(80), items: [{ bookId: id, bookName: title, qty: got, qtyReceived: got, priceNTDTotal: got * cost * 100 }], receipts: [{ receivedQty: got, receivedDate: ago(70), items: [{ bookId: id, bookName: title, qtyReceived: got }] }] });
      await put(`inventoryLedger/in-${id}`, { id: `in-${id}`, bookId: id, bookName: title, type: 'purchase_received', qtyDelta: got, unitCost: cost * 100, refId: `po-${id}`, timestamp: ago(70) });
    }
    for (const [qty, status] of [[out, 'completed'], [ordered, 'draft']] as [number, string][]) if (qty) {
      await put(`salesOrders/${status}-${id}`, { id: `${status}-${id}`, orderCode: `#S26${status[0]}${i}`, orderDate: ago(20), createdAt: ago(20), customerName: 'Pembeli Uji', status, isDraft: false, buyerType: 'langsung', platformChannel: 'WhatsApp', items: [{ bookId: id, bookName: title, bookCover: '', qty, unitPrice: um * 100, lineTotal: qty * um * 100, cogsSnapshot: cost * 100 }], subtotal: qty * um * 100, totalPrice: qty * um * 100, amountPaid: 0 });
      if (status === 'completed') await put(`inventoryLedger/out-${id}`, { id: `out-${id}`, bookId: id, bookName: title, type: 'COMPLETED_SALE', qtyDelta: -qty, unitCost: cost * 100, refId: `completed-${id}`, timestamp: ago(18) });
    }
  }
  const act = (id: string, d: number, who: string, before: string, after: string) => put(`userActivities/act-${id}-${d}`, { timestamp: ago(d), userEmail: 'owner@kbi.test', userDisplayName: who, userRole: 'owner', action: 'UPDATE', entityType: 'CATALOG', entityId: id, details: 'Harga jual diubah', before, after, sensitive: true });
  await act('b0', 20, 'Felix', 'Shopee NT$ 579 · Umum NT$ 570', 'Shopee NT$ 599 · Umum NT$ 570');
  await act('b0', 42, 'Fina', 'Shopee NT$ 579 · Umum NT$ 545', 'Shopee NT$ 579 · Umum NT$ 570');
  await put('authorizedUsers/owner@kbi.test', { email: 'owner@kbi.test', role: 'owner', displayName: 'Owner Uji', status: 'aktif', permissions: {} });
  await put('authorizedUsers/staff@kbi.test', { email: 'staff@kbi.test', role: 'staff', displayName: 'Admin Uji', status: 'aktif', permissions: { catalog: true, sales: true } });
  await batch.commit();
  const auth = getAuth(app);
  // role = custom claim yang di produksi diisi syncErpRoleClaims, dipakai aturan penyimpanan gambar
  for (const [email, name, role] of [['owner@kbi.test', 'Owner Uji', 'owner'], ['staff@kbi.test', 'Admin Uji', 'staff']]) {
    try { await auth.getUserByEmail(email); } catch { await auth.createUser({ email, emailVerified: true, password: 'emulator-test-only', displayName: name }); }
    await auth.setCustomUserClaims((await auth.getUserByEmail(email)).uid, { role });
  }
  console.log(`${BOOKS.length} buku contoh dimuat. Akun: owner@kbi.test / staff@kbi.test`);
  process.exit(0);
})();
