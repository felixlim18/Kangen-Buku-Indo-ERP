// Isi Firestore EMULATOR dengan order Dikemas untuk menguji resi order yang bukan COD (tanpa data produksi). Jalankan sesudah seed-wrong-ship.ts.
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 npx tsx scripts/emulator/seed-transfer-resi.ts
import { initializeApp } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';

if (!process.env.FIRESTORE_EMULATOR_HOST) { console.error('BERHENTI: bukan emulator'); process.exit(1); }
const db = getFirestore(initializeApp({ projectId: 'gen-lang-client-0501656267' }), 'ai-studio-53e52a01-a8d6-4019-9f99-16eb3032e0f7');
const ago = (n: number) => Timestamp.fromMillis(Date.now() - n * 864e5);
const base = {
  platformChannel: 'WhatsApp', platformOrder: '', orderType: '', buyerType: 'langsung', phoneNumber: '0922333444', discount: 0, isDraft: false,
  status: 'packed', orderNumber: '', orderDate: ago(1), createdAt: ago(1), updatedAt: ago(1), packedAt: ago(0),
};
const item = (title: string, price: number) => ({ bookId: title.toLowerCase().replace(/\W+/g, '-'), bookName: title, bookCover: '', qty: 1, unitPrice: price * 100, lineTotal: price * 100, cogsSnapshot: 10000 });
const transfer = (total: number) => ({ paymentMethod: 'Transfer', paymentStatus: 'paid', amountPaid: total * 100, subtotal: total * 100, totalPrice: total * 100 });
const ORDERS: Record<string, any> = {
  'r-seven': { orderCode: '#S261228101', customerName: 'Budi Santoso', pickupLogistics: '7-Eleven', pickupDetails: '旗津門市', items: [item('Laut Bercerita', 300)], ...transfer(300) },
  'r-family': { orderCode: '#S261228102', customerName: 'Rina Wulandari', pickupLogistics: 'FamilyMart', pickupDetails: '全家斗六新光店', items: [item('Bumi Manusia', 300)], ...transfer(300) },
  'r-ku': { orderCode: '#S261228103-KU', customerName: 'Sari Puspita', pickupLogistics: '7-Eleven', pickupDetails: '654321', items: [{ ...item('Pulang', 280), lineTotal: 0 }], paymentMethod: 'COD', paymentStatus: 'unpaid', amountPaid: 0, subtotal: 0, totalPrice: 0, wrongShipOf: { role: 'ku', id: 'cod', code: '#S261223001' } },
  'r-cod': { orderCode: '#S261228104', customerName: 'Lina Kartika', pickupLogistics: '7-Eleven', pickupDetails: '旗津門市', items: [item('Gadis Kretek', 250)], ...transfer(250), paymentMethod: 'COD', paymentStatus: 'unpaid', amountPaid: 0 },
  'r-salah': { orderCode: '#S261228105', customerName: 'Dian Anggraini', pickupLogistics: 'FamilyMart', pickupDetails: '全家斗六新店', items: [item('Gadis Kretek', 250)], ...transfer(250) },
};
(async () => {
  for (const [id, o] of Object.entries(ORDERS)) await db.doc(`salesOrders/${id}`).set({ ...base, id, ...o });
  console.log(`${Object.keys(ORDERS).length} order Dikemas dimuat.`);
  process.exit(0);
})();
