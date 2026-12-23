// Isi Firestore EMULATOR dengan contoh Expenses, Perlengkapan, dan Partner (tanpa data produksi).
// Menolak berjalan tanpa emulator. Akun uji: owner@kbi.test dan staff@kbi.test (sandi: emulator-test-only).
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 npx tsx scripts/emulator/seed-expenses.ts
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';

if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) { console.error('BERHENTI: bukan emulator'); process.exit(1); }
const app = initializeApp({ projectId: 'gen-lang-client-0501656267' });
const db = getFirestore(app, 'ai-studio-53e52a01-a8d6-4019-9f99-16eb3032e0f7');
const ts = (d: string) => Timestamp.fromDate(new Date(`${d}T12:00:00`));
const TITLES = ['Laut Bercerita', 'Gadis Kretek', 'Bumi Manusia', 'Filosofi Teras', 'Pulang', 'Cantik Itu Luka', 'Hujan', 'Negeri 5 Menara'];
const idOf = (t: string) => t.toLowerCase().replace(/\W+/g, '-');
const NAMES = ['Rina Kusuma', 'Budi Santoso', 'Yuliana Sari', 'Dedi Pratama', 'Ayu Lestari', 'Aniyah', 'Nina Marlina', 'Elisabet Tiwi Riana', '王韻筑', 'Suryani'];

(async () => {
  const b = db.batch(), put = (path: string, d: any) => b.set(db.doc(path), d);
  const journal = (id: string, day: string, description: string, refId: string, lines: [string, string, number, number, number?][], refType = 'Expenses') => put(`journalEntries/${id}`, {
    id, date: ts(day), createdAt: ts(day), description, refType, refId, isAuto: true,
    lines: lines.map(([accountCode, account, debit, credit, idr]) => ({ accountCode, account, debit, credit, ...(idr ? { originalCurrency: 'IDR', originalDebitIDR: debit ? idr : 0, originalCreditIDR: credit ? idr : 0 } : {}) })),
  });
  let n = 0;
  const order = (day: string, x: any) => {
    const id = `so${++n}`, titles: string[] = x.books || [TITLES[n % 8], TITLES[(n + 3) % 8]].slice(0, 1 + (n % 2));
    const items = titles.map((t) => ({ bookId: idOf(t), bookName: t, qty: 1, unitPrice: 42000, lineTotal: 42000, cogsSnapshot: 21000 }));
    put(`salesOrders/${id}`, {
      orderCode: `S${day.slice(2).replace(/-/g, '')}${String(n).padStart(3, '0')}`, orderDate: ts(day), createdAt: ts(day), customerName: NAMES[n % 10], isDraft: false, status: 'shipped', shippedAt: ts(day), items, totalPrice: items.length * 42000, subtotal: items.length * 42000,
      paymentMethod: 'COD', paymentStatus: 'paid', platformOrder: ['7-Eleven', 'FamilyMart', 'Post Office'][n % 3], pickupLogistics: ['7-Eleven', 'FamilyMart', 'Post Office'][n % 3], source: 'WhatsApp', orderCategory: 'Direct Order', ...x, books: null,
      ...(x.status === 'completed' ? { completedAt: ts(day) } : {}), ...(x.status === 'packed' ? { shippedAt: null } : {}),
    });
    return id;
  };
  // Iklan
  const ad = (k: number, day: string, platform: string, note: string, idr: number, ntd: number) => {
    const cents = idr ? Math.round((idr / 505) * 100) : ntd * 100, doc = `ADS${day.slice(2).replace(/-/g, '')}01`, j = `JUAD${k}`;
    put(`adsPurchases/ad${k}`, { id: `ad${k}`, docNo: doc, date: day, platform, note, amount: idr || ntd, currency: idr ? 'IDR' : 'NTD', exchangeRate: idr ? 1 / 505 : 1, amountNTD: cents, journalId: j, createdAt: ts(day) });
    journal(j, day, `${doc} - Iklan ${platform}`, `ad${k}`, [['5300', 'Beban Iklan', cents, 0], [idr ? '1102' : '1101', idr ? 'Cash: Rupiah' : 'Cash: NTD', 0, cents, idr || undefined]]);
  };
  ad(1, '2026-10-12', 'Meta Ads', 'Top up', 7000000, 0); ad(2, '2026-09-10', 'Meta Ads', '', 3000000, 0); ad(3, '2026-09-22', 'Shopee Ads', 'Promo 9.9', 0, 1500);
  for (const [d, src] of [['2026-12-20', 'Meta Ads'], ['2026-12-18', 'Meta Ads'], ['2026-12-11', 'Shopee Ads'], ['2026-11-21', 'Meta Ads'], ['2026-11-04', 'Meta Ads'], ['2026-10-25', 'Meta Ads'], ['2026-10-14', 'Meta Ads'], ['2026-10-03', 'Meta Ads'], ['2026-09-15', 'Meta Ads']]) order(d, { orderType: src, status: d > '2026-12-19' ? 'packed' : 'completed' });
  // Ongkir Transfer
  put('settings/ongkir_platform_config', { platforms: { '7-Eleven': { enabled: true, enabledAt: '2026-11-25T00:00:00.000Z' } } });
  for (const d of ['2026-12-22', '2026-12-21', '2026-12-21', '2026-12-19', '2026-12-15', '2026-12-08', '2026-12-02']) order(d, { paymentMethod: 'Transfer', shipment: { shippingNumber: `F${70000000 + n * 7919}` } });
  const old = order('2026-11-28', { paymentMethod: 'Transfer', status: 'completed' });
  put('ongkosKirim/okold', { docNo: 'OK26112801', soId: old, sourceOrderNo: `S261128${String(n).padStart(3, '0')}`, status: 'Dibayar', tanggal: '2026-11-28', tanggalBayar: '2026-11-30', nominal: 65, nominalNTDCents: 6500, akun: 'Cash: NTD', accountCode: '1101', journalId: 'JUOK1', kurir: '7-Eleven' });
  journal('JUOK1', '2026-11-30', 'OK26112801 - Ongkos kirim', 'okold', [['5230', 'Beban Ongkos Kirim', 6500, 0], ['1101', 'Cash: NTD', 0, 6500]]);
  // Beban
  const cost = (k: number, day: string, keterangan: string, kategori: string, idr: number, ntd: number, line = false) => {
    const cents = idr ? Math.round((idr / 505) * 100) : ntd * 100;
    put(`bebanLainnya/bl${k}`, { tanggal: day, keterangan, kategori, currency: idr ? 'IDR' : 'NTD', amount: idr || ntd, exchangeRate: idr ? 1 / 505 : 1, amountNTD: cents, dibayarViaCode: idr ? '1102' : '1101', dibayarViaName: idr ? 'Cash: Rupiah' : 'Cash: NTD', journalId: `JUBL${k}`, ...(line ? { createdVia: 'line_agent' } : {}) });
    journal(`JUBL${k}`, day, keterangan, `bl${k}`, [['5500', 'Beban Lain-lain', cents, 0], [idr ? '1102' : '1101', idr ? 'Cash: Rupiah' : 'Cash: NTD', 0, cents, idr || undefined]]);
  };
  cost(1, '2026-12-19', 'Biaya transfer antar bank', 'admin', 6500, 0, true); cost(2, '2026-12-10', 'Tinta printer', 'lain', 0, 380); cost(3, '2026-12-03', 'Sumbangan panti', 'csr', 500000, 0); cost(4, '2026-11-12', 'Internet kantor', 'admin', 0, 599); cost(5, '2026-10-12', 'Internet kantor', 'admin', 0, 599);
  put('settings/expenses', { monthly: [{ id: 'm1', what: 'Internet kantor', kind: 'admin', kas: 'ntd', amount: 599, day: 12 }], noAds: [] });
  put('periodClosings/2026-10', { status: 'Ditutup' });
  // Perlengkapan
  put('perlengkapanCategories/packing', { name: 'Packing', adjustmentAccountCode: '5220' }); put('perlengkapanCategories/hadiah', { name: 'Hadiah pelanggan', adjustmentAccountCode: '5310' });
  for (const [id, name, categoryId, qty, avgPrice] of [['buku', 'Buku', 'hadiah', 296, 6.27], ['penghapus', 'Penghapus', 'hadiah', 300, 2.23], ['pensil', 'Pensil Mekanik', 'hadiah', 216, 6.77], ['bw1', 'Bubble Warp 23 x 28', 'packing', 320, 3.51], ['bw2', 'Bubble Warp 25 x 30', 'packing', 50, 7.04], ['bw3', 'Bubble Warp 29 x 36', 'packing', 24, 6.88]] as const) {
    put(`perlengkapanItems/${id}`, { name, categoryId, qty, avgPrice });
    put(`perlengkapanPurchases/pl-${id}`, { docNo: `PL260912${id === 'buku' ? '01' : '02'}`, itemId: id, itemName: name, categoryId, qty, qtyReceived: qty, status: 'Diterima', currency: 'NTD', pricePerUnit: avgPrice, pricePerUnitNTD: avgPrice, totalNTD: Math.round(qty * avgPrice), date: '2026-09-12', createdAt: ts('2026-09-12'), receivedAt: ts('2026-09-15'), journalIds: [] });
  }
  put('perlengkapanPurchases/pl-wait', { docNo: 'PL26102401', itemId: 'buku', itemName: 'Buku', categoryId: 'hadiah', qty: 200, qtyReceived: 0, status: 'Pending', currency: 'RP', exchangeRate: 1 / 505, pricePerUnit: 3095, pricePerUnitNTD: 6.13, totalNTD: 1226, date: '2026-10-24', createdAt: ts('2026-10-24'), journalIds: ['JUPL1'] });
  journal('JUPL1', '2026-10-24', 'PL26102401 - Beli Buku', 'pl-wait', [['1130', 'Perlengkapan', 122600, 0], ['1102', 'Cash: Rupiah', 0, 122600, 619000]]);
  // Partner
  put('partners/daniel', { name: 'Daniel Tanali', komisiMode: 'persen', komisiValue: 0, coProducedBooks: [] }); put('partners/fina', { name: 'Fina', komisiMode: 'persen', komisiValue: 10, komisiSet: true, coProducedBooks: [] }); put('partners/baru', { name: 'Partner Kosong' });
  for (const [p, d, status, books] of [['daniel', '2026-12-20', 'completed', ['Laut Bercerita', 'Pulang']], ['daniel', '2026-12-15', 'completed', ['Gadis Kretek', 'Hujan']], ['daniel', '2026-12-04', 'completed', ['Bumi Manusia']], ['daniel', '2026-12-22', 'packed', ['Hujan']], ['fina', '2026-12-18', 'completed', ['Pulang', 'Hujan']], ['fina', '2026-12-11', 'completed', ['Bumi Manusia']]] as const) order(d, { partnerId: p, status, source: 'Business Partner', books: [...books] });
  for (const t of TITLES) { put(`catalog/${idOf(t)}`, { id: idOf(t), bookName: t, bookNameLower: t.toLowerCase(), title: t, category: 'Novel', shopeePrice: 42000, generalPrice: 42000 }); put(`inventory/${idOf(t)}`, { bookId: idOf(t), endingStock: 20, readyStock: 20 }); }
  put('categories/config_type_meta', { name: 'Meta Ads' });
  put('settings/exchangeRate', { rate: 505 });
  put('authorizedUsers/owner@kbi.test', { email: 'owner@kbi.test', role: 'owner', displayName: 'Owner Uji', status: 'aktif', permissions: {} });
  put('authorizedUsers/staff@kbi.test', { email: 'staff@kbi.test', role: 'staff', displayName: 'Admin Uji', status: 'aktif', permissions: { iklan: true, 'beban-lainnya': true } });
  await b.commit();
  const auth = getAuth(app);
  for (const [email, name] of [['owner@kbi.test', 'Owner Uji'], ['staff@kbi.test', 'Admin Uji']]) {
    try { await auth.getUserByEmail(email); } catch { await auth.createUser({ email, emailVerified: true, password: 'emulator-test-only', displayName: name }); }
  }
  console.log(`${n} order contoh dimuat. Akun: owner@kbi.test / staff@kbi.test`);
  process.exit(0);
})();
