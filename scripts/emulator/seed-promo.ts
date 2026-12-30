// Isi Firestore EMULATOR dengan contoh promo dan order untuk menguji tab Promo. Jalankan SESUDAH seed-catalog.ts.
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 npx tsx scripts/emulator/seed-promo.ts
import { initializeApp } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';

if (!process.env.FIRESTORE_EMULATOR_HOST) { console.error('BERHENTI: bukan emulator'); process.exit(1); }
const db = getFirestore(initializeApp({ projectId: 'gen-lang-client-0501656267' }), 'ai-studio-53e52a01-a8d6-4019-9f99-16eb3032e0f7');
const DAY = 86_400_000, ago = (n: number) => Timestamp.fromMillis(Date.now() - n * DAY);
const key = (n: number) => { const d = new Date(Date.now() + n * DAY); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const base = { unit: 'persen', value: 0, tiers: [], setQty: 0, setCents: 0, minCents: 0, packCents: 0, buy: 0, get: 0, giftId: '', books: 'all', minPriceCents: 0, buyers: ['langsung'], auto: true, maxOrders: 0, oncePerBuyer: false, stoppedOn: '', lossBooks: 0, createdAt: ago(12) };
const PROMOS: any[] = [
  { id: 'tier', name: 'Akhir Tahun Hemat', type: 'tier', tiers: [{ qty: 2, percent: 5 }, { qty: 3, percent: 10 }], from: key(-10), to: key(5) },
  { id: 'multi', name: 'Pilih 2 Hemat 200', type: 'multi', setQty: 2, setCents: 20000, books: ['b3', 'b4', 'b9'], from: key(-1), to: key(9) },
  { id: 'floor', name: 'Tahun Baru Hemat', type: 'multi', setQty: 2, setCents: 15000, minPriceCents: 29900, from: key(-1), to: key(9) },
  { id: 'gift', name: 'Beli 2 Gratis Laskar Pelangi', type: 'gift', buy: 2, get: 1, giftId: 'b5', books: ['b0', 'b2'], from: key(-3), to: key(0), maxOrders: 50, oncePerBuyer: true },
  { id: 'soon', name: 'Imlek Baca Bareng', type: 'min', unit: 'nominal', value: 15000, minCents: 150000, from: key(20), to: key(40) },
  { id: 'done', name: '12.12 Semua Buku', type: 'cut', value: 8, from: key(-18), to: key(-18) },
];
const item = (id: string, name: string, qty: number, price: number, per = 0) => ({ bookId: id, bookName: name, bookCover: '', qty, unitPrice: price * 100, lineTotal: qty * price * 100, isFree: false, cogsSnapshot: 25000, ...(per ? { promoPerUnit: per * 100 } : {}) });

(async () => {
  for (const { id, ...p } of PROMOS) await db.doc(`promos/${id}`).set({ ...base, ...p });
  // Buku untuk menguji harga minimal NT$ 299
  for (const n of [530, 330, 299, 298, 170]) await db.doc(`catalog/h${n}`).set({ id: `h${n}`, productId: `KB-HARGA-${n}`, bookName: `Harga ${n}`, bookNameLower: `harga ${n}`, author: 'Penulis Uji', category: [], shopeePrice: n * 100, generalPrice: n * 100, minOrder: 0, description: '', cover: '', isActive: true, createdAt: ago(60), updatedAt: ago(60) });
  const so = (id: string, days: number, x: any) => db.doc(`salesOrders/${id}`).set({ id, orderCode: `#S2612${id}`, orderDate: ago(days), createdAt: ago(days), customerName: 'DEWI A.', customerPlatformName: 'dewi.a', phoneNumber: '0955555014', pickupLogistics: '7-ELEVEN', pickupDetails: '123456', paymentMethod: 'COD', platformChannel: 'WhatsApp', platformOrder: '', orderType: '', buyerType: 'langsung', isDraft: false, status: 'draft', platformFee: 0, ...x });
  await so('90001', 2, { items: [item('b0', 'Laut Bercerita', 1, 570, 57), item('b2', 'Filosofi Teras', 1, 520, 52), item('b3', 'Gadis Kretek', 1, 550, 55)], subtotal: 164000, discount: 18400, totalPrice: 145600, promoId: 'tier', promoName: 'Akhir Tahun Hemat', promoCents: 16400 });
  await so('90002', 18, { status: 'completed', customerName: 'WATI R.', phoneNumber: '0955555015', items: [item('b0', 'Laut Bercerita', 2, 570, 45.5)], subtotal: 114000, discount: 9100, totalPrice: 104900, promoId: 'done', promoName: '12.12 Semua Buku', promoCents: 9100, completedAt: ago(10) });
  await so('90003', 1, { customerName: 'SARI N.', phoneNumber: '0955555016', items: [item('b2', 'Filosofi Teras', 1, 520)], subtotal: 52000, discount: 2000, totalPrice: 50000 });
  await db.doc('partners/par1').set({ id: 'par1', name: 'Toko Mitra', type: 'reseller', komisiSet: true, komisiMode: 'persen', komisiValue: 10, isActive: true });
  await db.doc('authorizedUsers/staff@kbi.test').set({ permissions: { sales: true, 'sales.viewAmount': true, catalog: true, promo: true } }, { merge: true });
  // Stok lama: datang 100 hari lalu, tidak pernah terjual
  for (const i of [10, 11, 12, 13]) await db.doc(`inventoryLedger/in-b${i}`).set({ timestamp: ago(100) }, { merge: true });
  console.log('Contoh promo terisi');
  process.exit(0);
})();
