// Uji bagian membaca sambungan Claude Duet (src/server/duet-read.ts) di Firestore Emulator. Angka harapannya dihitung tangan dari
// data di bawah. Cara menjalankan sama dengan test-duet.ts, dengan emulator sendiri (port lain) kalau dijalankan bersamaan.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

if (!/^127\.0\.0\.1:(?!8080$)\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || '')) throw new Error('Bukan emulator uji');
process.env.TZ = 'Asia/Taipei';
const { readErp, SECTIONS } = await import('../../src/server/duet-read');
const { getDb, Timestamp } = await import('../../src/server/firestore-admin');
const { toLocalDateStr } = await import('../../src/lib/date-utils');
const { shiftMonth, monthName } = await import('../../src/lib/report');
const db = getDb(), today = toLocalDateStr(), ym = today.slice(0, 7), prev = shiftMonth(ym, -1), first = `${ym}-01`, old = `${prev}-10`;
const at = (d: string) => Timestamp.fromDate(new Date(`${d}T12:00:00`));

let failed = 0;
const test = async (name: string, fn: () => Promise<void>) => { try { await fn(); console.log(`✓ ${name}`); } catch (e: any) { failed++; console.log(`✗ ${name}\n  ${e.stack || e.message}`); } };
const see = (bagian: string, x: any = {}) => readErp({ bagian, ...x });
const shows = async (bagian: string, x: any, ...res: (string | RegExp)[]) => { const t = await see(bagian, x); for (const r of res) assert.ok(typeof r === 'string' ? t.includes(r) : r.test(t), `${bagian}: harus ada ${r}\n${t}`); return t; };

await test('database kosong: semua bagian tetap menjawab', async () => { for (const k of Object.keys(SECTIONS)) assert.match(await see(k), /^Data ERP per/, k); });

await test('nama koleksi sama dengan yang dipakai layar', async () => {
  const src = (dir: string): string => readdirSync(dir, { withFileTypes: true }).map((f) => (f.isDirectory() ? src(`${dir}/${f.name}`) : /\.tsx?$/.test(f.name) ? readFileSync(`${dir}/${f.name}`, 'utf8') : '')).join('\n');
  const ui = src('src/components') + src('src/lib'), names = [...new Set([...readFileSync('src/server/duet-read.ts', 'utf8').matchAll(/(?:\ball|collection)\('(\w+)'\)/g)].map((m) => m[1]))];
  assert.ok(names.length > 25, String(names.length));
  for (const n of names) assert.ok(new RegExp(`'${n}'`).test(ui), `koleksi ${n} tidak dipakai layar`);
});

// ===== Data =====
const put: [string, any][] = [
  ...([['1101', 'Cash: NTD', 'Assets', { systemKey: 'cash_ntd' }], ['1102', 'Cash: Rupiah', 'Assets', { systemKey: 'cash_idr' }], ['1110', 'Piutang Usaha', 'Assets'], ['2100', 'Utang Usaha', 'Liabilities'], ['3101', 'Setoran Modal', 'Equity', { accountRole: 'setoran_modal' }], ['3102', 'Prive', 'Equity', { accountRole: 'prive' }], ['4100', 'Penjualan', 'Revenue'], ['5100', 'HPP', 'Expenses', { subType: 'Beban Pokok Penjualan' }], ['5300', 'Beban Iklan', 'Expenses']] as any[]).map(([code, name, type, x]): [string, any] => [`coa/c${code}`, { code, name, type, ...x }]),
  [`fxRates/${ym}`, { rateIdrPerNtd: 500 }],
  ['bankAccounts/b1', { bankName: 'Bank Uji', accountNumber: '9998887776', accountHolder: 'Rahasia', currency: 'NTD' }], ['bankAccounts/b2', { bankName: 'Bank Mati', currency: 'IDR', isActive: false }],
  ['bankReconciliations/r1', { reconciliationDate: old, currency: 'NTD', banks: [{ id: 'b1', name: 'Bank Uji', value: 9990 }], bookBalance: 10000 }],
  ['loans/l1', { loanCode: 'PJ1', creditorName: 'Budi', loanDate: old, amountNTD: 200000, amountIDR: 1000000, amountPaid: 50000, amountPaidIDR: 250000, paymentStatus: 'partial' }],
  ['manualReceivables/m1', { receivableCode: 'PM1', debtorName: 'Toko Lama', amountNTD: 30000, amountPaid: 10000, dueDate: old, createdAt: at(old) }],
  ['catalog/k1', { bookName: 'Laskar Uji', author: 'Penulis Uji', shopeePrice: 40000, generalPrice: 35000, minStok: 0, cover: `data:image/png;base64,${'A'.repeat(3000)}` }], ['catalog/k2', { bookName: 'Buku Diam', minStok: 0 }],
  ['inventory/k1', { bookId: 'k1', initialStock: 5, movingAverageCost: 10000 }], ['inventory/k2', { bookId: 'k2', initialStock: 3, movingAverageCost: 20000 }],
  ['salesOrders/o1', { orderCode: 'S260101001', orderDate: at(first), status: 'completed', completedAt: at(first), customerName: 'Pembeli Satu', phoneNumber: '0911222333', pickupDetails: 'Jalan Rahasia 1', addressPhotoUrl: `data:image/png;base64,${'B'.repeat(3000)}`, platformChannel: 'Facebook', orderType: 'Meta Ads', paymentMethod: 'COD', paymentStatus: 'unpaid', isUnpaid: true, subtotal: 80000, discount: 0, totalPrice: 80000, items: [{ bookId: 'k1', bookName: 'Laskar Uji', qty: 2, unitPrice: 40000, lineTotal: 80000, cogsSnapshot: 10000 }] }],
  ['salesOrders/o2', { orderCode: 'S260101002', orderDate: at(first), status: 'draft', isDraft: false, customerName: 'Pembeli Dua', phoneNumber: '0911222444', platformChannel: 'LINE', paymentMethod: 'Transfer', paymentStatus: 'partial', amountPaid: 10000, subtotal: 40000, discount: 0, totalPrice: 40000, items: [{ bookId: 'k1', bookName: 'Laskar Uji', qty: 1, unitPrice: 40000, lineTotal: 40000 }] }],
  ['salesOrders/o3', { orderCode: 'S260101003', orderDate: at(first), status: 'cancelled', customerName: 'Batal', paymentMethod: 'COD', totalPrice: 99900, items: [] }],
  ['purchaseOrders/p1', { purchaseCode: `PO${first.slice(2).replace(/-/g, '')}01`, purchaseDate: at(first), supplierName: 'Toko Buku A', status: 'pending', paymentStatus: 'paid', purchasePriceIDR: 500000, purchasePriceNTD: 100000, items: [{ bookId: 'k1', bookName: 'Laskar Uji', qty: 10, qtyReceived: 0, pricePlatformTotal: 500000, priceNTDTotal: 100000 }] }],
  ['freightIn/FR-1', { createdAt: at(old), totalKg: 10, ratePerKg: 50000, totalHargaPengiriman: 500000, exchangeRate: 0.002 }],
  ['perlengkapanCategories/pc', { name: 'Packing' }], ['perlengkapanItems/pi', { name: 'Bubble wrap', categoryId: 'pc', qty: 5, avgPrice: 12.5, minQty: 10 }],
  ['fixedAssets/a1', { name: 'Printer Label', acquisitionDate: at(old), depreciationStartDate: at(old), acquisitionValue: 300000, salvageValue: 0, usefulLifeMonths: 10, postedDepreciations: [{ period: prev, amount: 30000, journalId: 'JUa' }] }],
  ['bebanLainnya/x1', { tanggal: first, keterangan: 'Internet uji', kategori: 'admin', currency: 'NTD', amount: 599, amountNTD: 59900 }], ['adsPurchases/ad1', { date: first, docNo: 'AD1', platform: 'Meta Ads', currency: 'NTD', amount: 200, amountNTD: 20000 }],
  ['categories/config_type_m', { name: 'Meta Ads' }], ['categories/config_channel_f', { name: 'Facebook' }],
  ['payroll/config_karyawan', { karyawan: [{ name: 'Sari', cur: 'idr', amount: 1500000, from: prev, until: '' }] }], [`payroll/gaji_${ym}_sari`, { payee: 'Sari', period: ym, currency: 'IDR', amount: 1500000, amountNTD: 300000, paidAt: at(first), journalId: 'JUg' }],
  ['partners/pt', { name: 'Partner Uji', komisiSet: true, komisiMode: 'persen', komisiValue: 10 }], ['dashboardNotes/n1', { txt: 'Beli lakban', who: 'admin', to: 'felix', read: false, createdAt: at(first) }],
  ['userActivities/u1', { timestamp: Timestamp.now(), userDisplayName: 'Admin Uji', action: 'UPDATE', entityType: 'SO', details: 'Mengubah order' }],
];
let n = 0;
const ju = (day: string, description: string, refType: string, lines: [string, number, number?][], refId = '') => { const id = `JU${day.slice(2).replace(/-/g, '')}${String(++n).padStart(4, '0')}`; put.push([`journalEntries/${id}`, { id, date: at(day), description, refType, refId, lines: lines.map(([accountCode, v, idr]) => ({ accountCode, account: accountCode, debit: v > 0 ? v : 0, credit: v < 0 ? -v : 0, ...(idr ? { originalCurrency: 'IDR', originalDebitIDR: v > 0 ? idr : 0, originalCreditIDR: v < 0 ? idr : 0 } : {}) })) }]); return id; };
ju(old, 'Setoran awal', 'setoran_modal', [['1101', 1000000], ['3101', -1000000]]);
ju(old, 'Pinjaman Budi', 'loan_disbursement', [['1102', 200000, 1000000], ['2100', -200000]], 'l1');
ju(first, 'Penjualan S260101001', 'sales_order', [['1110', 80000], ['4100', -80000]], 'o1');
ju(first, 'Modal buku S260101001', 'sales_order', [['5100', 20000], ['1101', -20000]], 'o1');
const adJu = ju(first, 'AD1 - Meta Ads', 'Expenses', [['5300', 20000], ['1102', -20000, 100000]], 'ad1');
ju(first, 'Prive Felix', 'prive', [['3102', 5000], ['1101', -5000]]);
const payJu = ju(first, 'Transfer S260101002', 'sales_order_transfer_payment', [['1101', 10000], ['2110', -10000]], 'o2');
for (const [p, d] of put) await db.doc(p).set(d);
const stamp = async () => { const out: any = {}; for (const c of await db.listCollections()) for (const d of (await c.get()).docs) out[d.ref.path] = `${d.updateTime.seconds}.${d.updateTime.nanoseconds}`; return out; };
const before = await stamp();

await test('Bank & Kas: saldo, masuk, keluar, rekening, dan cari', async () => {
  // NTD: 10,000 - 200 - 50 + 100 = 9,850. Rupiah: 1,000,000 - 100,000 = 900,000, di buku 2,000 - 200 = 1,800
  const t = await shows('bank_kas', {}, `Kas NTD: saldo NT$ 9,850 per ${today}`, 'awal NT$ 10,000, masuk NT$ 100, keluar NT$ 250, 3 transaksi', `Kas Rupiah: saldo Rp 900,000 per ${today} (nilai di buku NT$ 1,800)`, 'awal Rp 1,000,000, masuk Rp 0, keluar Rp 100,000, 1 transaksi', `Terakhir dicocokkan ${old}: jumlah semua rekening NT$ 9,990, selisih dengan buku per ${today} NT$ 140. Ada 3 transaksi sesudah dicocokkan.`, 'Bank Uji: NT$ 9,990', adJu);
  assert.doesNotMatch(t, /9998887776|Rahasia|Bank Mati|Setoran awal/);
  await shows('bank_kas', { bulan: prev }, 'Kas NTD: saldo NT$ 10,000', 'Kas Rupiah: saldo Rp 1,000,000', 'Setoran awal');
  const cari = await shows('bank_kas', { cari: 'setoran' }, 'Setoran awal'); assert.doesNotMatch(cari, /Prive Felix/); assert.doesNotMatch(await see('bank_kas', { cari: 'setoran', bulan: ym }), /Setoran awal/);
});
await test('laporan keuangan: laba rugi, neraca, arus kas, modal', async () => {
  // Penjualan 800 - HPP 200 - iklan 200 = 400
  await shows('laba_rugi', {}, '= Laba bersih: NT$ 400 | NT$ 0', 'Laba kotor: NT$ 600'); await shows('laba_rugi', { cari: 'iklan' }, 'AD1 - Meta Ads', 'NT$ 200');
  // Aset: kas 9,850 + 1,800 + piutang 800 = 12,450
  await shows('neraca', {}, '= Total aset: NT$ 12,450', '= Total liabilitas dan ekuitas: NT$ 12,450'); await shows('arus_kas', {}, '= Saldo kas akhir bulan: NT$ 11,650 | NT$ 12,000');
  await shows('modal', {}, 'awal NT$ 10,000, laba bersih NT$ 400, setoran NT$ 0, prive NT$ 50, akhir NT$ 10,350'); await shows('laba_rugi', { cari: 'tidakada' }, /Tidak ada baris/);
});
await test('utang, jurnal, piutang, dan transfer', async () => {
  await shows('utang', {}, 'belum lunas: 1, sisa NT$ 1,500', 'Budi, sisa Rp 750,000 (di buku NT$ 1,500)'); await shows('jurnal', { cari: adJu }, /1 jurnal/, 'D 5300', 'K 1102'); await shows('jurnal', { bulan: prev }, /2 jurnal/);
  // 800 dari order, 200 dari manual (300 - 100)
  await shows('piutang', {}, 'belum diterima: 2, sisa NT$ 1,000', 'Dibayar sebagian: 1, NT$ 200', 'Toko Lama'); await shows('piutang', { cari: 'pembeli satu' }, 'sisa NT$ 800');
  await shows('transfer', {}, 'belum lunas: 1, kurang NT$ 300', 'masuk NT$ 100', payJu);
});
await test('penjualan dan order', async () => {
  await shows('penjualan', {}, 'Order: 2 (sebelumnya 0). Nominal NT$ 1,200', '1 selesai, 1 berjalan, 1 batal', '1 order, nominal NT$ 800, modal buku NT$ 200, laba kotor NT$ 600, margin 75.0%', 'Facebook: 1 order, NT$ 800', 'Meta Ads: biaya NT$ 200, 1 order, penjualan NT$ 800, ROAS 4.00', 'Laskar Uji: 3 buku');
  const t = await shows('order', {}, /3 order/, '#S260101001', 'Pembeli Satu'); const one = await shows('order', { cari: '#s260101001' }, 'Laskar Uji x2, NT$ 800', 'total NT$ 800', 'selesai'); assert.doesNotMatch(t + one, /0911222|Jalan Rahasia|base64/);
  await shows('order', { cari: 'laskar' }, 'Pembeli Satu', 'Pembeli Dua'); await shows('order', { cari: 'pending' }, 'Pembeli Dua');
});
await test('barang: pembelian, freight, stok, perlengkapan, aset', async () => {
  await shows('pembelian', {}, 'masih berjalan: 1, 10 buku belum datang', 'Rp 500,000', 'senilai NT$ 1,000'); await shows('pembelian', { cari: 'laskar' }, 'Laskar Uji: 10 dipesan, 0 datang'); await shows('freight_in', {}, 'FR-1', 'Rp 500,000');
  await shows('stok', { cari: 'laskar' }, 'di gudang 3', 'di jalan 10', 'laku 90 hari 3', 'Penulis Uji', 'harga Shopee NT$ 400', 'modal rata-rata NT$ 100', '#S260101002'); await shows('stok', {}, '2 judul. Di gudang 6 buku, perkiraan modal NT$ 900', 'Buku Diam: 3 buku');
  await shows('perlengkapan', {}, 'nilai NT$ 62.5', 'HAMPIR HABIS'); await shows('aset', {}, 'nilai buku NT$ 2,700', '1 dari 10 bulan');
});
await test('beban, iklan, gaji, partner, catatan, kegiatan, ringkasan', async () => {
  await shows('beban', {}, 'Internet uji', 'NT$ 599'); await shows('iklan', {}, '1 belanja, NT$ 200'); await shows('gaji', {}, 'Rp 1,500,000 per bulan', 'NT$ 3,000', `belum dibayar: Sari ${monthName(prev)}`); await shows('partner', {}, 'Partner Uji'); await shows('catatan', {}, 'Beli lakban'); await shows('kegiatan', {}, 'Admin Uji', 'Mengubah order');
  await shows('ringkasan', {}, 'Kas NTD: NT$ 9,850', 'Kas Rupiah: Rp 900,000', 'NT$ 400', 'Piutang sekarang: 2, NT$ 1,000', 'Order transfer belum lunas sekarang: 1, NT$ 300', 'Utang sekarang: 1, NT$ 1,500', '1 Pending');
});
await test('permintaan salah ditolak, dan tidak ada yang tertulis', async () => {
  for (const [a, re] of [[{}, /Bagian harus/], [{ bagian: 'toString' }, /Bagian harus/], [{ bagian: 'order', bulan: '2026-13' }, /YYYY-MM/], [{ bagian: 'order', bulan: '2099-01' }, /belum berjalan/]] as [any, RegExp][]) await assert.rejects(() => readErp(a), re);
  for (const k of Object.keys(SECTIONS)) for (const x of [{}, { bulan: prev }, { cari: 'a' }, { cari: '(' }]) { const t = await see(k, x); assert.doesNotMatch(t, /undefined|NaN|\[object|null/, `${k} ${JSON.stringify(x)}\n${t}`); assert.doesNotMatch(t, /0911222|Jalan Rahasia|9998887776|base64/); }
  assert.deepEqual(await stamp(), before);
});

console.log(failed ? `\n${failed} gagal` : '\nSemua lolos');
process.exit(failed ? 1 : 0);
