// Tambahkan contoh belanja kartu kredit ke Firestore EMULATOR, sesudah seed-catalog.ts dan seed-accounting.ts (tanpa data produksi).
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 npx tsx scripts/emulator/seed-card.ts
import { initializeApp } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';

if (!/^127\.0\.0\.1:/.test(process.env.FIRESTORE_EMULATOR_HOST || '')) { console.error('BERHENTI: bukan emulator'); process.exit(1); }
const db = getFirestore(initializeApp({ projectId: 'gen-lang-client-0501656267' }), 'ai-studio-53e52a01-a8d6-4019-9f99-16eb3032e0f7');
const ts = (d: string) => Timestamp.fromDate(new Date(`${d}T12:00:00`)), RATE = 550;
await db.doc('platforms/shopee-id').set({ id: 'shopee-id', name: 'Shopee Indonesia', currency: 'IDR' });
await db.doc('platforms/toko-tw').set({ id: 'toko-tw', name: 'Toko Taiwan', currency: 'NTD' });
await db.doc('categories/config_type_meta').set({ id: 'config_type_meta', type: 'orderType', name: 'Meta Ads', isActive: true });
await db.doc('coa/2103').set({ id: '2103', code: '2103', name: 'Utang Kartu Kredit', type: 'Liabilities', subType: 'Kewajiban Lancar', systemKey: 'utang_kartu_kredit', isActive: true });
let n = 0;
for (const [day, name, idr] of [['2026-12-03', 'Bumi Manusia', 398127], ['2026-12-03', 'Laskar Pelangi', 313043], ['2026-12-12', 'Cantik Itu Luka', 1204500], ['2026-12-20', 'Negeri 5 Menara', 226600], ['2026-12-28', 'Pulang', 94849]] as const) {
  const id = `kartu-${++n}`, code = `PO${day.slice(2).replace(/-/g, '')}9${n}`, cents = Math.round(idr / RATE) * 100, bookId = `b-${id}`;
  await db.doc(`purchaseOrders/${id}`).set({ id, purchaseCode: code, supplierId: 'shopee-id', supplierName: 'Shopee Indonesia', bookId, bookName: name, currency: 'IDR', originalCurrency: 'IDR', exchangeRate: 1 / RATE, exchangeRateUsed: 1 / RATE, items: [{ bookId, bookName: name, qty: 2, qtyReceived: 0, pricePerUnitIDR: idr / 2, priceNTDTotal: cents }], qty: 2, qtyReceived: 0, purchasePriceNTD: cents, purchasePriceIDR: idr, netNTD: cents, amountPaid: 0, paymentStatus: 'card', isUnpaid: false, status: 'ordered', purchaseDate: ts(day), createdAt: ts(day) });
  await db.doc(`journalEntries/JUKARTU${n}`).set({ id: `JUKARTU${n}`, date: ts(day), createdAt: ts(day), description: 'Pemesanan Barang', refType: 'System', refId: code, sourceId: id, lines: [{ account: 'Inventory in Transit', accountCode: '1203', debit: cents, credit: 0, originalCurrency: 'IDR', originalDebitIDR: idr, originalCreditIDR: 0 }, { account: 'Utang Kartu Kredit', accountCode: '2103', debit: 0, credit: cents }] });
}
console.log(`${n} PO kartu kredit contoh dimuat`); process.exit(0);
