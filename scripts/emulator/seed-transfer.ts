// Isi Firestore EMULATOR dengan contoh order transfer untuk menguji Penerimaan Transfer (tanpa data produksi).
// Menolak berjalan tanpa emulator. Membuat dua akun uji: owner@kbi.test dan staff@kbi.test (sandi: emulator-test-only).
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 npx tsx scripts/emulator/seed-transfer.ts
import { initializeApp } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';

if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) { console.error('BERHENTI: bukan emulator'); process.exit(1); }
const app = initializeApp({ projectId: 'gen-lang-client-0501656267' });
const db = getFirestore(app, 'ai-studio-53e52a01-a8d6-4019-9f99-16eb3032e0f7');
const ts = (d: string) => Timestamp.fromDate(new Date(`${d}T12:00:00`));
const RATE = 505;

type Pay = { d: string; n: number; idr?: number; legacy?: boolean };
const orders: any[] = [
  { id: 'u1', code: 'S261220003', name: 'Rina Kusuma', ch: 'Instagram', d: '2026-12-20', total: 650, books: ['Laut Bercerita', 'Pulang'], phone: '0911000001' },
  { id: 'u2', code: 'S261219005', name: 'Budi Santoso', ch: 'WhatsApp', d: '2026-12-19', total: 1120, books: ['Gadis Kretek', 'Bumi Manusia', 'Anak Semua Bangsa'] },
  { id: 'u3', code: 'S261216002', name: 'Yuliana Sari', ch: 'Messenger', d: '2026-12-16', total: 890, books: ['Cantik Itu Luka', 'Lelaki Harimau'], pays: [{ d: '2026-12-16', n: 500 }] },
  { id: 'u4', code: 'S261214006', name: 'Dedi Pratama', ch: 'WhatsApp', d: '2026-12-14', total: 480, books: ['Ronggeng Dukuh Paruk'], isDraft: true },
  { id: 'u5', code: 'S261210001', name: 'Ayu Lestari', ch: 'Instagram', d: '2026-12-10', total: 1350, books: ['Negeri 5 Menara', 'Ranah 3 Warna', 'Rantau 1 Muara'] },
  { id: 'u6', code: 'S261220007', name: 'Aniyah', ch: 'Instagram', d: '2026-12-20', total: 650, books: ['Laut Bercerita', 'Amba'] },
  { id: 'p1', code: 'S261204010', name: 'Aniyah', ch: 'Instagram', d: '2026-12-04', total: 530, books: ['Supernova', 'Perahu Kertas'], pays: [{ d: '2026-12-05', n: 530, legacy: true }] },
  { id: 'p2', code: 'S261112011', name: 'Nina Marlina', ch: 'Shopee', d: '2026-11-12', total: 0, books: ['Dilan 1990'], paid: true },
  { id: 'p3', code: 'S261104001', name: 'Elisabet Tiwi Riana', ch: 'WhatsApp', d: '2026-11-04', total: 1030, books: ['Sang Pemimpi', 'Edensor'], pays: [{ d: '2026-11-05', n: 1030, idr: 520000 }], status: 'packed' },
  { id: 'p4', code: 'S260918003', name: '王韻筑', ch: 'Messenger', d: '2026-09-18', total: 1430, books: ['Bumi Manusia', 'Jejak Langkah'], pays: [{ d: '2026-09-19', n: 1430 }] },
  { id: 'p5', code: 'S260918001', name: 'Suryani', ch: 'Messenger', d: '2026-09-18', total: 570, books: ['Hujan'], pays: [{ d: '2026-09-20', n: 570 }], status: 'shipped' },
  { id: 'r1', code: 'S261201009', name: 'Fajar Nugroho', ch: 'WhatsApp', d: '2026-12-01', total: 410, books: ['Tentang Kamu'], pays: [{ d: '2026-12-02', n: 410 }], status: 'returned' },
  { id: 'c1', code: 'S261128005', name: 'Lestari Handayani', ch: 'WhatsApp', d: '2026-11-28', total: 470, books: ['Amba'], pays: [{ d: '2026-12-01', n: 470 }], status: 'completed' },
  { id: 'c3', code: 'S261205006', name: 'Hendra Wijaya', ch: 'WhatsApp', d: '2026-12-05', total: 568, books: ['Laskar Pelangi'], pays: [{ d: '2026-12-15', n: 568, idr: 285000 }], status: 'completed' },
  { id: 'k1', code: 'S261218002', name: 'Sri Wahyuni', ch: 'WhatsApp', d: '2026-12-18', total: 420, books: ['Bumi Manusia'], cod: true },
];

(async () => {
  const b = db.batch();
  let seq = 1;
  for (const o of orders) {
    const total = o.total * 100;
    let paid = 0;
    for (const p of (o.pays || []) as Pay[]) {
      const jid = `JU${p.d.slice(2).replace(/-/g, '')}${String(seq++).padStart(4, '0')}`;
      const cents = p.n * 100;
      const idr = p.idr;
      const cash = idr ? Math.round((idr / RATE) * 100) : cents;
      const gap = cents - cash;
      const x = (d: number, c: number) => (idr ? { originalCurrency: 'IDR', originalDebitIDR: d, originalCreditIDR: c } : {});
      const bill = idr ? Math.round(p.n * RATE) : 0;
      const lines = [
        { account: idr ? 'Cash: Rupiah' : 'Cash: NTD', accountCode: idr ? '1102' : '1101', debit: cash, credit: 0, ...x(idr || 0, 0) },
        ...(gap > 0 ? [{ account: 'Beban Lain-lain', accountCode: '5500', debit: gap, credit: 0, ...x(bill - (idr || 0), 0) }] : []),
        { account: 'Pendapatan Diterima di Muka', accountCode: '2110', debit: 0, credit: cents, ...x(0, bill) },
        ...(gap < 0 ? [{ account: 'Beban Lain-lain', accountCode: '5500', debit: 0, credit: -gap, ...x(0, (idr || 0) - bill) }] : []),
      ];
      const desc = `#${o.code} - Pendapatan Diterima di Muka`;
      b.set(db.doc(`journalEntries/${jid}`), { id: jid, date: ts(p.d), description: desc, refType: 'sales_order_transfer_payment', refId: o.id, isAuto: true, createdAt: ts(p.d), lines, ...(idr ? { exchangeRate: RATE } : {}) });
      const cf = `cf-${jid}`;
      b.set(db.doc(`cashFlow/${cf}`), { id: cf, date: ts(p.d), ledger: idr ? 'IDR' : 'NTD', direction: 'inflow', amount: idr || cents, notes: desc, category: 'operating', accountCode: idr ? '1102' : '1101', refId: o.id, ...(p.legacy ? {} : { journalId: jid }) });
      paid += cents;
    }
    const done = o.paid || paid >= total - 5;
    b.set(db.doc(`salesOrders/${o.id}`), {
      id: o.id, orderCode: `#${o.code}`, orderDate: ts(o.d), createdAt: ts(o.d), customerName: o.name, phoneNumber: o.phone || '', platformChannel: o.ch, pickupLogistics: '7-Eleven',
      paymentMethod: o.cod ? 'COD' : 'Transfer', status: o.status || 'draft', isDraft: !!o.isDraft,
      items: o.books.map((t: string, i: number) => ({ bookId: `${o.id}-b${i}`, bookName: t, qty: 1, unitPrice: Math.round(total / o.books.length), lineTotal: Math.round(total / o.books.length) })),
      subtotal: total, discount: 0, totalPrice: total, amountPaid: paid,
      ...(o.cod ? {} : { paymentStatus: done ? 'paid' : paid ? 'partial' : 'unpaid', isUnpaid: !done }),
      ...(o.status === 'completed' ? { completedAt: ts(o.d) } : {}),
    });
  }
  b.set(db.doc('authorizedUsers/owner@kbi.test'), { email: 'owner@kbi.test', role: 'owner', displayName: 'Owner Uji', status: 'aktif', permissions: {} });
  b.set(db.doc('authorizedUsers/staff@kbi.test'), { email: 'staff@kbi.test', role: 'staff', displayName: 'Admin Uji', status: 'aktif', permissions: { income: true, 'sales.viewAmount': true } });
  await b.commit();
  const auth = getAuth(app);
  for (const [email, name] of [['owner@kbi.test', 'Owner Uji'], ['staff@kbi.test', 'Admin Uji']]) {
    try { await auth.getUserByEmail(email); } catch { await auth.createUser({ email, emailVerified: true, password: 'emulator-test-only', displayName: name }); }
  }
  console.log(`${orders.length} order contoh dimuat. Akun: owner@kbi.test / staff@kbi.test`);
  process.exit(0);
})();
