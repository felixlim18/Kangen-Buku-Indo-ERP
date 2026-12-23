// Isi Firestore EMULATOR dengan contoh Freight In untuk menguji tabnya (tanpa data produksi).
// Menolak berjalan tanpa emulator. Akun uji: owner@kbi.test dan staff@kbi.test (sandi: emulator-test-only).
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 npx tsx scripts/emulator/seed-freight.ts
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';

if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) { console.error('BERHENTI: bukan emulator'); process.exit(1); }
const app = initializeApp({ projectId: 'gen-lang-client-0501656267' });
const db = getFirestore(app, 'ai-studio-53e52a01-a8d6-4019-9f99-16eb3032e0f7');
const ts = (d: string) => Timestamp.fromDate(new Date(`${d}T12:00:00`));
const FX = 1 / 512;

type Line = [title: string, qty: number, got?: number];
type Po = { code: string; on: string; lines: Line[] };
const freights: { code: string; doc: string; on: string; kg: number; rate: number; cap?: string; capPos?: number; pos: Po[] }[] = [
  { code: 'AX2612KPLMQ', doc: 'FI26121801', on: '2026-12-18', kg: 12.5, rate: 85000, pos: [
    { code: 'PO2612-041', on: '2026-12-21', lines: [['Laut Bercerita', 10], ['Gadis Kretek', 4]] },
    { code: 'PO2612-044', on: '2026-12-21', lines: [['Filosofi Teras', 9], ['Pulang', 3]] },
    { code: 'PO2612-047', on: '2026-12-21', lines: [['Bumi Manusia', 8], ['Negeri 5 Menara', 2], ['Ronggeng Dukuh Paruk', 1]] },
    { code: 'PO2612-052', on: '2026-12-21', lines: [['Cantik Itu Luka', 7], ['Gadis Kretek', 2]] }] },
  { code: 'AX2612HTRWS', doc: 'FI26121501', on: '2026-12-15', kg: 8, rate: 85000, pos: [
    { code: 'PO2612-038', on: '2026-12-19', lines: [['Amba', 11]] }, { code: 'PO2612-050', on: '2026-12-19', lines: [['Hujan', 9, 4]] }] },
  { code: 'JT2612009871', doc: 'FI26122101', on: '2026-12-21', kg: 3, rate: 85000, pos: [] },
  { code: 'AX2612MMVQR', doc: 'FI26120901', on: '2026-12-09', kg: 14, rate: 84000, cap: '2026-12-12', capPos: 1, pos: [
    { code: 'PO2612-030', on: '2026-12-11', lines: [['Dilan 1990', 15], ['Sang Pemimpi', 26]] }, { code: 'PO2612-049', on: '2026-12-15', lines: [['Edensor', 8]] }] },
  ...Array.from({ length: 24 }, (_, i) => ({
    code: `AX2611Q${String(i + 1).padStart(3, '0')}`, doc: `FI2611${String(28 - i).padStart(2, '0')}01`, on: `2026-11-${String(28 - i).padStart(2, '0')}`, kg: 5 + i, rate: 85000, cap: '2026-12-02', capPos: 1,
    pos: [{ code: `PO2611-${100 + i}`, on: '2026-12-01', lines: [['Supernova', 12 + i]] as Line[] }],
  })),
];

(async () => {
  const b = db.batch(), stock = new Map<string, [string, number]>();
  let seq = 0;
  const idOf = (title: string) => title.toLowerCase().replace(/\W+/g, '-');
  for (const f of freights) {
    const idr = f.kg * f.rate, cents = Math.round(idr * FX * 100), pay = `JU${f.on.slice(2).replace(/-/g, '')}${String(++seq).padStart(4, '0')}`;
    for (const p of f.pos) {
      const items = p.lines.map(([title, qty, got = qty]) => ({ bookId: idOf(title), bookName: title, qty, qtyReceived: got, priceNTDTotal: 9000 * qty, pricePlatformTotal: 46000 * qty }));
      const got = items.reduce((n, it) => n + it.qtyReceived, 0);
      for (const it of items) stock.set(it.bookId, [it.bookName, (stock.get(it.bookId)?.[1] || 0) + it.qtyReceived]);
      b.set(db.doc(`purchaseOrders/${p.code}`), {
        purchaseCode: p.code, status: items.every((it) => it.qty === it.qtyReceived) ? 'received' : 'partial', supplierId: 'shopee', purchaseDate: ts(f.on), createdAt: ts(f.on), items, kodeEkspedisi: f.code,
        purchasePriceIDR: items.reduce((n, it) => n + it.pricePlatformTotal, 0), purchasePriceNTD: items.reduce((n, it) => n + it.priceNTDTotal, 0), exchangeRate: FX, isShipped: true, isArrivedAtForwarder: true,
        receipts: [{ receivedDate: ts(p.on), receivedQty: got, kodeEkspedisi: f.code, notes: `[Nomor Freight-In: ${f.code}] Scan terima`, items: items.filter((it) => it.qtyReceived).map((it) => ({ bookId: it.bookId, bookName: it.bookName, qtyReceived: it.qtyReceived })) }],
      });
    }
    let capId = '';
    if (f.cap) {
      capId = `JU${f.cap.slice(2).replace(/-/g, '')}${String(++seq).padStart(4, '0')}`;
      const books = f.pos.slice(0, f.capPos).flatMap((p) => p.lines), all = books.reduce((n, l) => n + l[1], 0);
      const freightAllocations = books.map(([title, qty]) => { const c = Math.round((qty / all) * cents); return { bookId: idOf(title), qty, cents: c, onHandQty: qty, inventoryCents: c, cogsCents: 0 }; });
      freightAllocations[0].cents += cents - freightAllocations.reduce((n, a) => n + a.cents, 0);
      freightAllocations[0].inventoryCents = freightAllocations[0].cents;
      b.set(db.doc(`journalEntries/${capId}`), {
        id: capId, date: ts(f.cap), createdAt: ts(f.cap), description: `${f.code} - Kapitalisasi Freight-in`, refType: 'System', refId: f.code, freightCode: f.code, freightAllocations,
        lines: [{ account: 'Inventory On Hand', accountCode: '1201', debit: cents, credit: 0 }, { account: 'Freight-in Dalam Kapitalisasi', accountCode: '1120', debit: 0, credit: cents }],
      });
    }
    b.set(db.doc(`journalEntries/${pay}`), {
      id: pay, date: ts(f.on), createdAt: ts(f.on), description: `${f.doc} - Pembayaran Freight-in`, refType: 'System', refId: f.code, freightCode: f.code,
      lines: [{ account: 'Freight-in Dalam Kapitalisasi', accountCode: '1120', debit: cents, credit: 0, originalCurrency: 'IDR', originalDebitIDR: idr, originalCreditIDR: 0 },
        { account: 'Cash: Rupiah', accountCode: '1102', debit: 0, credit: cents, originalCurrency: 'IDR', originalDebitIDR: 0, originalCreditIDR: idr }],
    });
    b.set(db.doc(`freightIn/${f.code}`), {
      id: f.code, freightCode: f.code, ratePerKg: f.rate, totalKg: f.kg, exchangeRate: FX, docNo: f.doc, createdAt: ts(f.on), inputAt: ts(f.on), status: 'sudah_dijurnal', sudahDijurnal: true,
      totalHargaPengiriman: idr, totalHargaPengirimanNTD: idr * FX, journalId: pay, ...(capId ? { isCapitalized: true, capitalizationJournalId: capId } : {}),
    });
  }
  // Sebagian sudah terjual, supaya jurnalnya terbagi ke 1201 dan 5100
  const sold: Record<string, number> = { 'laut-bercerita': 4, pulang: 2, 'dilan-1990': 5 };
  for (const [id, [title, qty]] of stock) {
    b.set(db.doc(`inventory/${id}`), { bookId: id, endingStock: qty - (sold[id] || 0), readyStock: qty - (sold[id] || 0) });
    b.set(db.doc(`catalog/${id}`), { id, title, name: title });
  }
  b.set(db.doc('authorizedUsers/owner@kbi.test'), { email: 'owner@kbi.test', role: 'owner', displayName: 'Owner Uji', status: 'aktif', permissions: {} });
  b.set(db.doc('authorizedUsers/staff@kbi.test'), { email: 'staff@kbi.test', role: 'staff', displayName: 'Admin Uji', status: 'aktif', permissions: { 'freight-in': true } });
  await b.commit();
  const auth = getAuth(app);
  for (const [email, name] of [['owner@kbi.test', 'Owner Uji'], ['staff@kbi.test', 'Admin Uji']]) {
    try { await auth.getUserByEmail(email); } catch { await auth.createUser({ email, emailVerified: true, password: 'emulator-test-only', displayName: name }); }
  }
  console.log(`${freights.length} freight contoh dimuat. Akun: owner@kbi.test / staff@kbi.test`);
  process.exit(0);
})();
