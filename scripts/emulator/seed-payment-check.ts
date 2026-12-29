// Isi Firestore EMULATOR dengan contoh piutang tiap platform untuk menguji Cek pelunasan (tanpa data produksi).
// Menolak berjalan tanpa emulator. Akun uji: owner@kbi.test (sandi: emulator-test-only).
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 npx tsx scripts/emulator/seed-payment-check.ts
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';

if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) { console.error('BERHENTI: bukan emulator'); process.exit(1); }
const app = initializeApp({ projectId: 'gen-lang-client-0501656267' });
const db = getFirestore(app, 'ai-studio-53e52a01-a8d6-4019-9f99-16eb3032e0f7');
const ago = (n: number) => Timestamp.fromMillis(Date.now() - n * 864e5);
// kode, nama, saluran, logistik, nomor order, resi, total
const ORDERS: [string, string, string, string, string, string, number][] = [
  ['S261201001', 'RINA WULANDARI', 'Shopee', '', '261201PH3B4R6P', 'TW268812340011', 343],
  ['S261201002', 'BUDI SANTOSO', 'Shopee', '', '261201PH3B4R6Q', 'TW268812340012', 652],
  ['S261201003', 'SARI PUSPITA', 'WhatsApp', '7-Eleven', '503397944', 'E80120041001', 432],
  ['S261201004', 'LINA KARTIKA', 'WhatsApp', '7-Eleven', '503397945', 'E80120041002', 592],
  ['S261201005', 'DIAN ANGGRAINI', 'Messenger', 'FamilyMart', '#S261201005', '16356953061', 670],
  ['S261201006', 'MAYA LESTARI', 'Instagram', 'FamilyMart', 'L26C141E9X', '16357410038', 570],
  ['S261201007', 'ANDIKA PRATAMA', 'Website', 'FamilyMart', 'L26C220U5F', '16358165790', 1000],
  ['S261201008', 'AYU ROSITA', 'WhatsApp', 'FamilyMart', 'L26C2709N6', '16356962973', 480],
];

(async () => {
  const b = db.batch(), put = (path: string, d: any) => b.set(db.doc(path), d);
  ORDERS.forEach(([code, name, ch, via, orderNumber, resi, price], i) => {
    const total = price * 100, id = code.toLowerCase();
    put(`salesOrders/${id}`, {
      id, orderCode: `#${code}`, orderDate: ago(20), createdAt: ago(20), updatedAt: ago(3), customerName: name, customerPlatformName: name.toLowerCase().replace(' ', '.'), phoneNumber: `09120000${10 + i}`,
      platformChannel: ch, platformOrder: orderNumber.startsWith('L') ? 'FamiStore' : '', pickupLogistics: via, paymentMethod: 'COD', paymentStatus: 'unpaid', isUnpaid: true, wasPiutang: true, amountPaid: 0, isDraft: false, status: 'completed',
      orderNumber, items: [{ bookId: 'pulang', bookName: 'Pulang', qty: 1, unitPrice: total, lineTotal: total }], subtotal: total, discount: 0, totalPrice: total, dueDate: `2027-01-${10 + i}`,
      shippedAt: ago(12), completedAt: ago(3), shipment: { shippingNumber: resi },
    });
    put(`journalEntries/JDN-${id}`, { id: `JDN-${id}`, date: ago(3), createdAt: ago(3), description: `Penjualan ${code}`, refType: 'sales_order_completed', refId: id, isAuto: true, lines: [{ accountCode: '1110', account: 'Piutang Usaha', debit: total, credit: 0 }, { accountCode: '4100', account: 'Penjualan Buku', debit: 0, credit: total }] });
  });
  put('settings/exchangeRate', { rate: 505 });
  put('authorizedUsers/owner@kbi.test', { email: 'owner@kbi.test', role: 'owner', displayName: 'Owner Uji', status: 'aktif', permissions: {} });
  await b.commit();
  const auth = getAuth(app), email = 'owner@kbi.test';
  try { await auth.getUserByEmail(email); } catch { await auth.createUser({ email, emailVerified: true, password: 'emulator-test-only', displayName: 'Owner Uji' }); }
  console.log(`${ORDERS.length} piutang contoh dimuat.`);
  process.exit(0);
})();
