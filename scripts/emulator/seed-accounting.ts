// Isi Firestore EMULATOR dengan contoh Accounting Suite: jurnal enam bulan, pinjaman dua mata uang, prive, dan gaji (tanpa data produksi).
// Menolak berjalan tanpa emulator. Akun uji: owner@kbi.test dan staff@kbi.test (sandi: emulator-test-only); staff tanpa izin Gaji.
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 npx tsx scripts/emulator/seed-accounting.ts
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';

if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) { console.error('BERHENTI: bukan emulator'); process.exit(1); }
const app = initializeApp({ projectId: 'gen-lang-client-0501656267' });
const db = getFirestore(app, 'ai-studio-53e52a01-a8d6-4019-9f99-16eb3032e0f7');
const ts = (d: string) => Timestamp.fromDate(new Date(`${d}T12:00:00`));
const COA: [string, string, string, string, any?][] = [
  ['1101', 'Cash: NTD', 'Assets', 'Aset Lancar', { systemKey: 'cash_ntd' }], ['1102', 'Cash: Rupiah', 'Assets', 'Aset Lancar', { systemKey: 'cash_rupiah' }], ['1110', 'Piutang Usaha', 'Assets', 'Aset Lancar'], ['1120', 'Freight In', 'Assets', 'Aset Lancar'],
  ['1130', 'Perlengkapan', 'Assets', 'Aset Lancar'], ['1201', 'Persediaan Buku', 'Assets', 'Aset Lancar'], ['1202', 'Persediaan Dikirim', 'Assets', 'Aset Lancar'], ['1203', 'Persediaan Dalam Perjalanan', 'Assets', 'Aset Lancar'], ['1400', 'Biaya Dibayar Dimuka', 'Assets', 'Aset Lancar'],
  ['2100', 'Utang Usaha', 'Liabilities', 'Kewajiban Lancar', { systemKey: 'utang_usaha' }], ['2110', 'Pendapatan Diterima di Muka', 'Liabilities', 'Kewajiban Lancar'], ['3100', 'Modal Awal', 'Equity', 'Ekuitas Pemilik', { accountRole: 'modal_awal' }],
  ['3101', 'Setoran Modal Tambahan', 'Equity', 'Ekuitas Pemilik', { accountRole: 'setoran_modal', systemKey: 'setoran_modal' }], ['3102', 'Prive', 'Equity', 'Ekuitas Pemilik', { accountRole: 'prive', systemKey: 'prive' }],
  ['4100', 'Penjualan Buku', 'Revenue', 'Pendapatan Usaha'], ['4104', 'Pendapatan Lain-lain', 'Revenue', 'Pendapatan Lain-lain'], ['4210', 'Laba/Rugi Selisih Kurs', 'Revenue', 'Pendapatan Lain-lain', { systemKey: 'laba_rugi_kurs' }], ['5100', 'Harga Pokok Penjualan', 'Expenses', 'Harga Pokok Penjualan'],
  ['5120', 'Beban Gaji', 'Expenses', 'Beban Operasional', { accountRole: 'beban_gaji', systemKey: 'beban_gaji' }], ['5300', 'Beban Iklan', 'Expenses', 'Beban Operasional'], ['5310', 'Beban Hadiah Pelanggan', 'Expenses', 'Beban Operasional'], ['5330', 'Beban Biaya Platform', 'Expenses', 'Beban Operasional'], ['5500', 'Beban Lain-lain', 'Expenses', 'Beban Operasional'],
];
const RATE = 560;

(async () => {
  const batches = [db.batch()]; let used = 0, n = 0;
  const put = (path: string, d: any) => { if (++used % 400 === 0) batches.push(db.batch()); batches[batches.length - 1].set(db.doc(path), d); };
  const name = new Map(COA.map(([c, t]) => [c, t]));
  /** [akun, NT$ (minus = kredit), Rupiah] */
  const ju = (day: string, description: string, refType: string, refId: string, lines: [string, number, number?][]) => {
    const id = `JU${day.slice(2).replace(/-/g, '')}${String(++n).padStart(4, '0')}`;
    put(`journalEntries/${id}`, { id, date: ts(day), createdAt: ts(day), description, refType, refId, lines: lines.map(([c, v, idr]) => ({ accountCode: c, account: name.get(c), debit: v > 0 ? Math.round(v * 100) : 0, credit: v < 0 ? Math.round(-v * 100) : 0, ...(idr ? { originalCurrency: 'IDR', originalDebitIDR: v > 0 ? idr : 0, originalCreditIDR: v < 0 ? idr : 0 } : {}) })) });
    return id;
  };
  for (const [code, title, type, subType, x] of COA) put(`coa/${code}`, { id: code, code, name: title, type, subType, isActive: true, ...x });
  for (const m of ['07', '08', '09', '10', '11', '12']) put(`fxRates/2026-${m}`, { rateIdrPerNtd: RATE });
  const loan = (id: string, day: string, who: string, ntd: number, idr = 0, paid = 0) => {
    const code = `PY${day.slice(2).replace(/-/g, '')}${id.slice(-3)}`, kas = idr ? '1102' : '1101', j = ju(day, `Penerimaan Pinjaman ${code} dari ${who}`, 'loan_disbursement', id, [[kas, ntd, idr || undefined], ['2100', -ntd, idr || undefined]]);
    put(`loans/${id}`, { id, loanCode: code, creditorName: who, amountNTD: Math.round(ntd * 100), amountIDR: idr, currency: idr ? 'IDR' : 'NTD', exchangeRate: idr ? idr / ntd : 1, cashAccount: kas, amountPaid: Math.round(paid * 100), paymentStatus: !paid ? 'unpaid' : paid >= ntd ? 'paid' : 'partial', loanDate: day, dueDate: '', notes: '', journalId: j, isLoan: true, createdAt: ts(day) });
    return code;
  };
  const back = (id: string, code: string, day: string, who: string, ntd: number, idr = 0) => ju(day, `Pelunasan Pinjaman ${code} - ${who}`, 'loan_payment', id, [['2100', ntd, idr || undefined], [idr ? '1102' : '1101', -ntd, idr || undefined]]);
  loan('ln-001', '2026-07-01', 'Felix', 97085.63, 53800000); loan('ln-002', '2026-08-04', 'Felix', 26942.56, 15000000);
  const c3 = loan('ln-003', '2026-08-14', 'Felix', 51622.36, 28884773, 15611.48); back('ln-003', c3, '2026-10-20', 'Felix', 15611.48, 8735247);
  loan('ln-004', '2026-09-12', 'Felix', 9991.64, 5590721);
  const c5 = loan('ln-005', '2026-09-15', 'Felix', 50000, 0, 30900); back('ln-005', c5, '2026-11-08', 'Felix', 20000); back('ln-005', c5, '2026-11-20', 'Felix', 10000);
  loan('ln-006', '2026-12-23', 'Felix', 100000);
  const c7 = loan('ln-007', '2026-11-08', 'Ervina', 50000, 0, 50000); back('ln-007', c7, '2026-11-25', 'Ervina', 50000);
  loan('ln-008', '2026-12-02', '崇義', 8000);
  // Penjualan, pembelian, dan ongkos angkut
  const sales = [['07', 24], ['08', 38], ['09', 41], ['10', 33], ['11', 48], ['12', 40]] as const;
  for (const [m, count] of sales) for (let i = 1; i <= count; i++) {
    const day = `2026-${m}-${String(1 + (i * 7) % 23).padStart(2, '0')}`, price = 900 + ((i * 137) % 1700), code = `S${day.slice(2).replace(/-/g, '')}${String(i).padStart(3, '0')}`;
    ju(day, `Penyelesaian Pesanan ${code}`, 'sales_order_completed', code, [[i % 9 ? '1101' : '1110', price * 0.98], ['5330', price * 0.02], ['4100', -price]]);
    ju(day, `HPP Pesanan ${code}`, 'sales_order_completed', code, [['5100', price * 0.45], ['1201', -price * 0.45]]);
  }
  for (const [m, buy] of [['07', 60000], ['08', 42000], ['09', 30000], ['10', 26000], ['11', 32600], ['12', 20170]] as const) for (let i = 1; i <= 4; i++) {
    const day = `2026-${m}-${String(i * 5).padStart(2, '0')}`, ntd = buy / 4;
    ju(day, `Pembelian PO26${m}${String(i * 5).padStart(2, '0')}00${i}`, 'purchase_order', `po${m}${i}`, [['1201', ntd], ['1102', -ntd, Math.round(ntd * RATE)]]);
    ju(day, `FI26${m}${i} - Ongkos angkut`, 'freight', `fi${m}${i}`, [[i === 4 ? '1120' : '1201', 1400], ['1101', -1400]]);
  }
  ju('2026-09-10', 'AD26091001 - Meta Ads', 'Expenses', 'ad1', [['5300', 5340], ['1102', -5340, 2990400]]); ju('2026-10-12', 'AD26101201 - Meta Ads', 'Expenses', 'ad2', [['5300', 12500], ['1102', -12500, 7000000]]);
  ju('2026-12-05', 'Hadiah pelanggan S261112008', 'sales_order_completed', 'h1', [['5310', 675.84], ['1201', -675.84]]); ju('2026-11-14', 'Internet', 'beban_lainnya', 'b1', [['5500', 524.03], ['1101', -524.03]]);
  ju('2026-12-22', 'Uang muka S261222003', 'sales_order_payment', 'S261222003', [['1101', 527], ['2110', -527]]); ju('2026-07-20', 'Beli kardus', 'Expenses', 'p1', [['1130', 6964], ['1101', -6964]]);
  // PO kredit yang belum dibayar
  put('purchaseOrders/po-kredit', { purchaseCode: 'PO261218001', supplierName: 'Toko Buku Bandung', bookName: 'Laut Bercerita', purchasePriceNTD: 150000, purchasePriceIDR: 840000, amountPaid: 0, paymentStatus: 'unpaid', isUnpaid: true, status: 'ordered', purchaseDate: ts('2026-12-18'), createdAt: ts('2026-12-18'), items: [] });
  ju('2026-12-18', 'Pembelian kredit PO261218001', 'purchase_order', 'po-kredit', [['1203', 1500], ['2100', -1500, 840000]]);
  // Modal
  const own = (id: string, col: 'prive' | 'setoranModal', day: string, ntd: number, idr = 0, note = '') => {
    const cash = idr ? '1102' : '1101', acc = col === 'prive' ? '3102' : '3101', s = col === 'prive' ? 1 : -1, j = ju(day, col === 'prive' ? 'Prive Pemilik' : 'Setoran Modal Tambahan', col === 'prive' ? 'prive' : 'setoran_modal', id, [[acc, ntd * s, idr || undefined], [cash, -ntd * s, idr || undefined]]);
    put(`${col}/${id}`, { id, date: ts(day), amount: idr || ntd, amountNTD: Math.round(ntd * 100), currency: idr ? 'IDR' : 'NTD', cashAccountCode: cash, fxRateUsed: idr ? RATE : 1, description: note, journalId: j, createdAt: ts(day) });
  };
  own('st1', 'setoranModal', '2026-07-02', 100000, 56000000, 'Tabungan Rupiah'); own('st2', 'setoranModal', '2026-07-03', 20000); own('pv1', 'prive', '2026-07-26', 8000); own('pv2', 'prive', '2026-10-11', 60000); own('pv3', 'prive', '2026-11-22', 60000); own('pv4', 'prive', '2026-12-16', 30000, 0, 'Belanja rumah'); own('pv5', 'prive', '2026-12-23', 5000, 2800000);
  for (const m of ['07', '08', '09']) {
    const day = `2026-${m}-28`, ntd = 1854.17, j = ju(day, `Penggajian Gaji Karyawan untuk Periode 2026-${m}`, 'payroll', `pay${m}`, [['5120', ntd, 1038333], ['1102', -ntd, 1038333]]);
    put(`payroll/pay${m}`, { id: `pay${m}`, payee: 'Karyawan', period: `2026-${m}`, currency: 'IDR', amount: 1038333, amountNTD: Math.round(ntd * 100), paidAt: ts(day), notes: '', journalId: j, fxRateUsed: 1 / RATE });
  }
  put('periodClosings/2026-07', { status: 'Ditutup' }); put('settings/expenses', { monthly: [], noAds: [] });
  put('authorizedUsers/owner@kbi.test', { email: 'owner@kbi.test', role: 'owner', displayName: 'Owner Uji', status: 'aktif', permissions: {} });
  put('authorizedUsers/staff@kbi.test', { email: 'staff@kbi.test', role: 'staff', displayName: 'Admin Uji', status: 'aktif', permissions: { financial: true } });
  for (const b of batches) await b.commit();
  const auth = getAuth(app);
  for (const [email, title] of [['owner@kbi.test', 'Owner Uji'], ['staff@kbi.test', 'Admin Uji']]) try { await auth.getUserByEmail(email); } catch { await auth.createUser({ email, emailVerified: true, password: 'emulator-test-only', displayName: title }); }
  console.log(`${n} jurnal contoh dimuat. Akun: owner@kbi.test / staff@kbi.test`);
  process.exit(0);
})();
