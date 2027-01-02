// Uji Claude Duet untuk transfer pembeli, utang, pindah kas, dan cocokkan saldo: hasilnya dibandingkan dengan fungsi yang dipakai layar ERP
// (receiveTransfers, deletePayment, addLoan, payDebts, cancelDebtPay, deleteLoan, postTransfer, saveCheck). Cara menjalankan sama dengan
// test-duet.ts, dengan emulator sendiri (port lain) kalau dijalankan bersamaan.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';

if (!/^127\.0\.0\.1:(?!8080$)\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || '')) throw new Error('Bukan emulator uji');
const KEY = crypto.randomBytes(32).toString('hex');
process.env.DUET_API_KEY = KEY;
const { default: express } = await import('express');
const { collection, doc, getDoc, getDocs, setDoc, Timestamp: UiTime } = await import('firebase/firestore');
const { db: ui } = await import('../../src/lib/firebase');
const { addLoan, cancelDebtPay, deleteLoan, payDebts } = await import('../../src/lib/accounting-posting');
const { postTransfer, saveCheck } = await import('../../src/lib/bank-kas-posting');
const { deletePayment, receiveTransfers } = await import('../../src/lib/transfer-posting');
const { fromSalesOrder, leftOf, planReceive } = await import('../../src/lib/transfer-income');
const { books } = await import('../../src/lib/accounting');
const { debtList, poDebt } = await import('../../src/lib/debts');
const { duetApp } = await import('../../src/server/duet');
const { getDb, Timestamp } = await import('../../src/server/firestore-admin');
const db = getDb();

let failed = 0;
const test = async (name: string, fn: () => Promise<void>) => { try { await fn(); console.log(`✓ ${name}`); } catch (e: any) { failed++; console.log(`✗ ${name}\n  ${e.stack || e.message}`); } };
const app = express(); app.use(express.json(), duetApp);
const server = app.listen(0, '127.0.0.1'); await new Promise((r) => server.once('listening', r));
const call = async (name: string, args: any = {}) => {
  const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/duet/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });
  const r = (await res.json() as any).result; return { text: r.content[0].text as string, error: !!r.isError };
};
const idOf = (t: string) => t.match(/draft_id: (\S+)/)![1], JU = (t: string) => t.match(/JU\d+/g)!, commit = (d: { text: string }) => call('simpan_draft', { draft_id: idOf(d.text) });
const rejects = async (name: string, args: any, re: RegExp) => { const r = await call(name, args); assert.ok(r.error, `harus ditolak: ${r.text}`); assert.match(r.text, re); };
const all = async (c: string): Promise<any[]> => (await db.collection(c).get()).docs.map((d) => ({ ...d.data(), id: d.id })), uiAll = async (c: string): Promise<any[]> => (await getDocs(collection(ui, c))).docs.map((d) => ({ ...(d.data() as any), id: d.id }));
const get = async (p: string) => (await db.doc(p).get()).data() as any, uiGet = async (p: string) => (await getDoc(doc(ui, p))).data() as any;
/** Tanpa nomor dan waktu simpan, yang memang selalu berbeda (menyimpan bersamaan melompati nomor PY dan JU) */
const plain = (x: any) => { const { createdAt: _c, updatedAt: _u, journalId: _j, id: _i, createdVia: _v, ...rest } = x; if (/^TRF-/.test(rest.refId)) delete rest.refId; return Object.fromEntries(Object.entries(rest).map(([k, v]: any) => [k, v?.toMillis ? v.toMillis() : typeof v === 'string' ? v.replace(/PY(\d{6})\d{3}/, 'PY$1') : v])); };
const DATA = ['journalEntries', 'loans', 'purchaseOrders', 'salesOrders', 'cashFlow', 'bankReconciliations', 'userActivities'];
const stamp = async () => { const out: any = {}; for (const c of DATA) for (const s of (await db.collection(c).get()).docs) out[s.ref.path] = `${s.updateTime.seconds}.${s.updateTime.nanoseconds}`; return out; };
/** Draft tidak mengubah apa pun. Tiap jenis catatan dan pembatalan sekali disimpan dua kali bersamaan (emulator menunggu kuncinya ±3 detik) dan hanya jadi satu */
const raced = new Set<string>();
const save = async (tool: string, args: any) => {
  const before = await stamp(), d = await call(tool, args); assert.ok(!d.error, d.text); assert.deepEqual(await stamp(), before, 'draft belum boleh mengubah');
  const kind = `${tool} ${args.jenis || ''} ${d.text.match(/Membatalkan: (\S+)/)?.[1] || ''}`, rs = await Promise.all((raced.has(kind) ? [1] : [1, 2]).map(() => commit(d))); raced.add(kind); assert.ok(rs.every((r) => !r.error), JSON.stringify(rs)); const won = rs.filter((r) => /^(Tersimpan|Dibatalkan)/.test(r.text)); assert.equal(won.length, 1, JSON.stringify(rs));
  return { draft: d.text, saved: won[0].text };
};
/** Semua dokumen koleksi ini sama di kedua sisi, tanpa melihat nomornya */
const sameAll = async (...cols: string[]) => {
  for (const c of cols) { const key = (rows: any[]) => rows.filter((x) => !String(x.id).startsWith('lain')).map((x) => plain(x)).sort((x, y) => JSON.stringify(Object.entries(x).sort()).localeCompare(JSON.stringify(Object.entries(y).sort()))); assert.deepEqual(key(await all(c)), key(await uiAll(c)), c); }
};
const both = async (path: string, make: (T: any) => any) => { await db.doc(path).set(make(Timestamp)); await setDoc(doc(ui, path), make(UiTime)); };
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' }), ym = today.slice(0, 7), first = `${ym}-01`, old = '2026-02-10';
process.env.TZ = 'Asia/Taipei';
const noon = (T: any, d: string) => T.fromDate(new Date(`${d}T12:00:00+08:00`));

for (const [code, name, type] of [['1101', 'Cash: NTD', 'Assets'], ['1102', 'Cash: Rupiah', 'Assets'], ['2100', 'Utang Usaha', 'Liabilities'], ['2110', 'Pendapatan Diterima di Muka', 'Liabilities'], ['4210', 'Laba/Rugi Selisih Kurs', 'Revenue'], ['5500', 'Beban Lain-lain', 'Expenses']]) await both(`coa/c${code}`, () => ({ code, name, type }));
await both(`fxRates/${ym}`, () => ({ rateIdrPerNtd: 500 })); await db.doc('periodClosings/2025-01').set({ status: 'Ditutup' });
await both('journalEntries/JU2602010001', (T) => ({ id: 'JU2602010001', date: noon(T, '2026-02-01'), description: 'Kas awal uji', refType: 'uji', refId: 'uji', lines: [{ accountCode: '1101', account: 'a', debit: 10000000, credit: 0 }, { accountCode: '1102', account: 'b', debit: 8000000, credit: 0, originalCurrency: 'IDR', originalDebitIDR: 40000000, originalCreditIDR: 0 }, { accountCode: '3100', account: 'c', debit: 0, credit: 18000000 }] }));
for (const [id, bankName, currency, extra] of [['b1', 'E.SUN', 'NTD', {}], ['b2', 'Pos Taiwan', 'NTD', {}], ['b3', 'BCA', 'IDR', {}], ['b4', 'Lama', 'NTD', { isActive: false }]] as any[]) await both(`bankAccounts/${id}`, () => ({ bankName, currency, accountNumber: '9998887776', ...extra }));

// ===================================================================== Pindah kas
await test('pindah kas: jurnalnya sama dengan layar ERP, dua arah, dengan dan tanpa biaya', async () => {
  for (const [mine, theirs] of [
    [{ dari: 'NTD', dikirim: 5000, diterima: 2500000 }, { from: 'ntd', out: 500000, got: 2500000, fee: 0, note: '' }],
    [{ dari: 'NTD', dikirim: 1000.5, diterima: 499999, biaya: 15.25, catatan: 'Tukar di Wise', tanggal: first }, { from: 'ntd', out: 100050, got: 499999, fee: 1525, note: 'Tukar di Wise', date: first }],
    [{ dari: 'IDR', dikirim: 1000000, diterima: 1990, biaya: 6500 }, { from: 'idr', out: 1000000, got: 199000, fee: 6500, note: '' }],
  ] as any[]) {
    const nomor = JU((await save('siapkan_pindah_kas', mine)).saved)[0], id = await postTransfer({ date: today, by: 'Claude Duet', ...theirs }, []);
    assert.deepEqual(plain(await get(`journalEntries/${nomor}`)), plain(await uiGet(`journalEntries/${id}`))); assert.equal((await get(`journalEntries/${nomor}`)).createdVia, 'claude_duet');
  }
  await sameAll('journalEntries');
  // NT$ 100,000 - 5,000 - 1,015.75 + 1,990; Rp 40,000,000 + 2,500,000 + 499,999 - 1,006,500
  assert.match((await call('lihat_erp', { bagian: 'bank_kas' })).text, /Kas NTD: saldo NT\$ 95,974\.25 [\s\S]*Kas Rupiah: saldo Rp 41,993,499 /);
});
await test('pindah kas: peringatan, yang ditolak, dan dibatalkan', async () => {
  const again = (await call('siapkan_pindah_kas', { dari: 'NTD', dikirim: 5000, diterima: 2500000 })).text; assert.match(again, /PERINGATAN, mungkin sudah pernah dicatat/); assert.doesNotMatch(again, /beda|jadi −/);
  assert.match((await call('siapkan_pindah_kas', { dari: 'NTD', dikirim: 1000, diterima: 540000 })).text, /kursnya beda 8\.0% dari kurs ERP/); assert.match((await call('siapkan_pindah_kas', { dari: 'NTD', dikirim: 100000, diterima: 50000000 })).text, /saldo Kas NTD di buku jadi −NT\$ 4,025\.75/);
  const ok = { dari: 'NTD', dikirim: 100, diterima: 50000 }, before = await stamp();
  for (const [x, re] of [[{ diterima: undefined }, /yang diterima harus angka/], [{ dikirim: 0 }, /lebih dari 0/], [{ dikirim: '100' }, /harus angka/], [{ biaya: -1 }, /tidak boleh minus/], [{ diterima: 100.5 }, /bulat/], [{ diterima: 100 }, /tidak wajar/], [{ dari: 'USD' }, /Mata uang/], [{ tanggal: '2025-01-05' }, /sudah ditutup/], [{ tanggal: '2099-01-01' }, /belum lewat/]] as [any, RegExp][]) await rejects('siapkan_pindah_kas', { ...ok, ...x }, re);
  assert.deepEqual(await stamp(), before);
  const nomor = JU((await save('siapkan_pindah_kas', ok)).saved)[0]; await rejects('siapkan_ubah', { nomor, jumlah: 1 }, /siapkan_batal.*siapkan_pindah_kas/); assert.match((await save('siapkan_batal', { nomor })).draft, /Cash: Rupiah: masuk Rp 50,000[\s\S]*Cash: NTD: keluar NT\$ 100[\s\S]*kedua kas kembali/); assert.equal(await get(`journalEntries/${nomor}`), undefined); await sameAll('journalEntries');
});

// ===================================================================== Cocokkan saldo
await test('cocokkan saldo: catatannya sama dengan layar ERP, buku tidak berubah', async () => {
  const jurnal = (await all('journalEntries')).length;
  const a = await save('siapkan_cocokkan_saldo', { kas: 'NTD', rekening: [{ nama: 'e.sun', saldo: 90000 }, { nama: 'pos', saldo: 5974.25 }] }); assert.match(a.draft, /Jumlah semua rekening: NT\$ 95,974\.25[\s\S]*Hasil: cocok/); assert.doesNotMatch(a.draft + a.saved, /9998887776/);
  await saveCheck({ kas: 'ntd', date: today, banks: [{ id: 'b1', name: 'E.SUN', value: 9000000 }, { id: 'b2', name: 'Pos Taiwan', value: 597425 }], book: 9597425, note: '', by: 'Claude Duet' }, []);
  const b = await save('siapkan_cocokkan_saldo', { kas: 'IDR', tanggal: '2026-03-01', rekening: [{ nama: 'BCA', saldo: 39000000 }], catatan: 'Cek dulu' }); assert.match(b.draft, /Saldo di buku: Rp 40,000,000[\s\S]*rekening kurang Rp 1,000,000 dari buku[\s\S]*Buku TIDAK berubah/);
  await saveCheck({ kas: 'idr', date: '2026-03-01', banks: [{ id: 'b3', name: 'BCA', value: 39000000 }], book: 40000000, note: 'Cek dulu', by: 'Claude Duet' }, []);
  await sameAll('bankReconciliations', 'journalEntries'); assert.equal((await all('journalEntries')).length, jurnal); assert.match((await call('cek_belum_diisi')).text, /\[SELESAI\] Cocokkan saldo Kas NTD/);
  for (const [x, re] of [[{ rekening: [{ nama: 'E.SUN', saldo: 1 }] }, /Tanyakan juga saldo: Pos Taiwan/], [{ rekening: [] }, /E\.SUN, Pos Taiwan/], [{ rekening: [{ nama: 'Lama', saldo: 1 }] }, /tidak ada. Pilihannya: E\.SUN, Pos Taiwan/], [{ rekening: [{ nama: 'E.SUN', saldo: 1 }, { nama: 'sun', saldo: 1 }] }, /dua kali/], [{ rekening: [{ nama: 's', saldo: 1 }] }, /2 rekening yang cocok/], [{ rekening: [{ nama: 'E.SUN' }, { nama: 'pos', saldo: 1 }] }, /harus angka/], [{ kas: undefined }, /Mata uang/], [{ tanggal: '2099-01-01' }, /belum lewat/]] as [any, RegExp][]) await rejects('siapkan_cocokkan_saldo', { kas: 'NTD', rekening: [{ nama: 'E.SUN', saldo: 1 }, { nama: 'pos', saldo: 1 }], ...x }, re);
  const late = await call('siapkan_cocokkan_saldo', { kas: 'NTD', rekening: [{ nama: 'E.SUN', saldo: -5 }, { nama: 'pos', saldo: 0 }] }); assert.match(late.text, /sudah pernah dicocokkan/); const mv = JU((await save('siapkan_pindah_kas', { dari: 'NTD', dikirim: 1, diterima: 500 })).saved)[0];
  const r = await commit(late); assert.ok(r.error); assert.match(r.text, /Saldo di buku berubah/); await save('siapkan_batal', { nomor: mv });
  const nomor = b.saved.match(/REC-\d+/)![0]; assert.match((await call('daftar_catatan', { bulan: '2026-03' })).text, new RegExp(`${nomor}, 2026-03-01, Cocokkan saldo Kas Rupiah, selisih −Rp 1,000,000`)); await rejects('siapkan_ubah', { nomor, jumlah: 1 }, /tidak bisa diubah/); await save('siapkan_batal', { nomor }); assert.equal(await get(`bankReconciliations/${nomor.toLowerCase()}`), undefined);
  await db.doc('bankReconciliations/rec-123456').set({ currency: 'NTD', reconciliationDate: today }); await rejects('siapkan_batal', { nomor: 'REC-123456' }, /tidak dibuat lewat Duet/); await db.doc('bankReconciliations/rec-123456').delete();
});

// ===================================================================== Utang
const debts = async () => { const [l, p, j, c] = await Promise.all(['loans', 'purchaseOrders', 'journalEntries', 'coa'].map(uiAll)); return debtList(l, p, books(j, c)); };
let loanJu: string[] = [];
await test('pinjaman: NT$ dan Rupiah sama dengan layar ERP, nomor PY ikut', async () => {
  for (const [mine, theirs] of [[{ siapa: 'Felix', mata_uang: 'NTD', jumlah: 20000, tanggal: old, catatan: 'Modal beli stok' }, { who: 'Felix', kas: 'ntd', amount: 20000, rate: 0, date: old, note: 'Modal beli stok' }], [{ siapa: 'felix', mata_uang: 'IDR', jumlah: 5000000, tanggal: old, kurs: 490 }, { who: 'Felix', kas: 'idr', amount: 5000000, rate: 490, date: old, note: '' }], [{ siapa: 'Budi', mata_uang: 'NTD', jumlah: 3000 }, { who: 'Budi', kas: 'ntd', amount: 3000, rate: 0, date: today, note: '' }]] as any[]) {
    const s = await save('siapkan_utang', { jenis: 'pinjam', ...mine }), r = await addLoan(theirs); assert.equal(s.saved.match(/PY\d{6}/)![0], r.code.slice(0, 8)); loanJu.push(JU(s.saved)[0]);
  }
  await sameAll('loans'); const strip = (rows: any[]) => rows.filter((j) => j.refType === 'loan_disbursement').map((j) => ({ ...plain(j), refId: '' })).sort((a: any, b: any) => a.description.localeCompare(b.description)); assert.deepEqual(strip(await all('journalEntries')), strip(await uiAll('journalEntries')));
  assert.match((await call('siapkan_utang', { jenis: 'pinjam', siapa: 'Budi', mata_uang: 'NTD', jumlah: 3000 })).text, /PERINGATAN/);
});
await both('purchaseOrders/po1', (T) => ({ purchaseCode: 'PO26030101', supplierName: 'Toko Kredit', purchaseDate: noon(T, '2026-03-01'), purchasePriceNTD: 100000, purchasePriceIDR: 480000, isUnpaid: true, paymentStatus: 'unpaid', status: 'pending', items: [] }));
await test('bayar utang: sebagian, lunas, lintas mata uang, dan PO sama dengan layar ERP', async () => {
  const steps: [any, (d: any) => boolean, any, RegExp][] = [
    [{ siapa: 'Felix', mata_uang: 'NTD', jumlah: 5000 }, (d) => d.who === 'Felix' && d.cur === 'ntd', { kas: 'ntd', amount: 5000, rate: 0 }, /dibayar NT\$ 5,000, tersisa NT\$ 15,000[\s\S]*masih ada utang Rupiah ke Felix/],
    [{ siapa: 'felix', mata_uang: 'IDR', jumlah: 1000000, kurs: 500 }, (d) => d.who === 'Felix' && d.cur === 'idr', { kas: 'idr', amount: 1000000, rate: 500 }, /dibayar Rp 1,000,000, tersisa Rp 4,000,000[\s\S]*Laba selisih kurs/],
    [{ kode: 'IDRLOAN', mata_uang: 'NTD', jumlah: 2000.5, catatan: 'cicil' }, (d) => d.who === 'Felix' && d.cur === 'idr', { kas: 'ntd', amount: 2000.5, rate: 500, note: 'cicil' }, /Kurs: Rp 500 per NT\$ 1/],
    [{ kode: 'po26030101', mata_uang: 'IDR', jumlah: 480000 }, (d) => d.kind === 'po', { kas: 'idr', amount: 480000, rate: 500 }, /PO PO26030101 ke Toko Kredit.*LUNAS/],
    [{ siapa: 'Budi', mata_uang: 'IDR', jumlah: 1500000 }, (d) => d.who === 'Budi', { kas: 'idr', amount: 1500000, rate: 500 }, /LUNAS/],
  ];
  for (const [mine, pick, theirs, re] of steps) {
    if (mine.kode === 'IDRLOAN') mine.kode = (await all('loans')).find((l) => l.creditorName === 'Felix' && l.currency === 'IDR')!.loanCode;
    const s = await save('siapkan_utang', { jenis: 'bayar', ...mine }); assert.match(s.draft, re); await payDebts((await debts()).filter(pick), { date: today, note: '', ...theirs });
    const by = (rows: any[]) => rows.map((x) => plain(x)).sort((a: any, b: any) => `${a.loanCode}${a.creditorName}${a.currency}`.localeCompare(`${b.loanCode}${b.creditorName}${b.currency}`)); assert.deepEqual(by(await all('loans')), by(await uiAll('loans')), JSON.stringify(mine)); assert.deepEqual(plain(await get('purchaseOrders/po1')), plain(await uiGet('purchaseOrders/po1')));
    const pays = (rows: any[]) => rows.filter((j) => /_payment$/.test(j.refType) && j.refType !== 'sales_order_transfer_payment').map((j) => ({ ...plain(j), refId: '' })).sort((a: any, b: any) => (a.description + JSON.stringify(a.lines)).localeCompare(b.description + JSON.stringify(b.lines))); assert.deepEqual(pays(await all('journalEntries')), pays(await uiAll('journalEntries')), JSON.stringify(mine));
  }
});
await test('bayar utang: beberapa utang sekaligus, yang ditolak, dan draft basi', async () => {
  await both('loans/lama', () => ({ loanCode: 'PY260301001', creditorName: 'Toko Kertas', loanDate: '2026-03-01', amountNTD: 10000, amountPaid: 0, paymentStatus: 'unpaid' })); await both('loans/baru', () => ({ loanCode: 'PY260302001', creditorName: 'Toko Kertas', loanDate: '2026-03-02', amountNTD: 20000, amountPaid: 0, paymentStatus: 'unpaid' }));
  const args = { jenis: 'bayar', siapa: 'Toko Kertas', mata_uang: 'NTD', jumlah: 150 }, before = await stamp();
  for (const [x, re] of [[{ jumlah: 301 }, /Lebih NT\$ 1 dari sisa/], [{ jumlah: undefined }, /lebih dari 0/], [{ siapa: 'Tono' }, /Tidak ada utang "Tono"[\s\S]*Toko Kertas sisa NT\$ 100/], [{ siapa: undefined }, /Sebutkan utang ke siapa/], [{ tanggal: '2026-02-20' }, /lebih awal/], [{ jenis: 'lain' }, /Jenis harus/], [{ jenis: 'pinjam', siapa: '' }, /dari siapa/], [{ mata_uang: 'IDR', jumlah: 150000, kurs: 5 }, /Kurs tidak wajar/], [{ tanggal: '2025-01-05' }, /sudah ditutup/]] as [any, RegExp][]) await rejects('siapkan_utang', { ...args, ...x }, re);
  await db.doc('loans/lain-besar').set({ loanCode: 'PY260101001', creditorName: 'Bank', loanDate: '2026-01-01', amountNTD: 90000000, amountPaid: 0 }); await rejects('siapkan_utang', { ...args, siapa: 'Bank', jumlah: 500000 }, /Kasnya tidak cukup/); await db.doc('loans/lain-besar').delete();
  assert.deepEqual(await stamp(), before);
  const stale = await call('siapkan_utang', args), s = await save('siapkan_utang', args); assert.match(s.draft, /PY260301001.*LUNAS\n.*PY260302001.*dibayar NT\$ 50, tersisa NT\$ 150/); assert.equal(JU(s.saved).length, 2); await payDebts((await debts()).filter((d) => d.who === 'Toko Kertas'), { date: today, kas: 'ntd', amount: 150, rate: 0, note: '' });
  for (const id of ['lama', 'baru']) assert.deepEqual(plain(await get(`loans/${id}`)), plain(await uiGet(`loans/${id}`)));
  const r = await commit(stale); assert.ok(r.error); assert.match(r.text, /berubah sejak draft/);
});
await test('batalkan pembayaran dan pinjaman: sama dengan layar ERP', async () => {
  const mine = (await all('journalEntries')).filter((j) => /^(loan|purchase_order)_payment$/.test(j.refType)), blocked = loanJu[1];
  await rejects('siapkan_batal', { nomor: blocked }, /sudah pernah dibayar/);
  for (const j of mine) {
    const d = (await debts()), p = d.flatMap((x) => x.pays.map((y) => ({ x, y }))).find(({ x, y }) => { const m = j.lines.find((l: any) => /^110/.test(l.accountCode)); return j.description.includes(` - ${x.who}`) && (x.kind === 'po' || x.who !== 'Toko Kertas' || j.description.includes(x.code)) && (x.cur === 'idr') === !!j.lines.find((l: any) => l.accountCode === '2100').originalDebitIDR && y.cash === (m.originalCurrency === 'IDR' ? m.originalCreditIDR : m.credit) && y.kas === (m.accountCode === '1102' ? 'idr' : 'ntd'); });
    assert.match((await save('siapkan_batal', { nomor: j.id })).draft, /utangnya bertambah lagi/); assert.equal(await get(`journalEntries/${j.id}`), undefined);
    // PO yang sudah lunas tidak tampil lagi di daftar Utang, jadi utangnya dibuat langsung dari dokumennya
    if (p) await cancelDebtPay(p.x, p.y);
    else {
      assert.equal(j.refType, 'purchase_order_payment'); const twin = (await uiAll('journalEntries')).find((x) => x.refType === j.refType)!, [cut, m] = twin.lines;
      await cancelDebtPay(poDebt({ ...(await uiGet('purchaseOrders/po1')), id: 'po1' }), { journalId: twin.id, day: today, cents: cut.debit, idr: cut.originalDebitIDR || 0, kas: 'idr', cash: m.originalCreditIDR });
    }
    assert.deepEqual(plain(await get('purchaseOrders/po1')), plain(await uiGet('purchaseOrders/po1')));
    const by = (rows: any[]) => rows.map((x) => plain(x)).sort((a: any, b: any) => `${a.loanCode}${a.creditorName}${a.currency}`.localeCompare(`${b.loanCode}${b.creditorName}${b.currency}`)); assert.deepEqual(by(await all('loans')), by(await uiAll('loans')), j.description);
  }
  for (const x of loanJu) await save('siapkan_batal', { nomor: x }); for (const d of (await debts()).filter((x) => ['Felix', 'Budi'].includes(x.who))) await deleteLoan(d);
  assert.equal(new Set((await all('journalEntries')).map((j) => j.id)).size, (await all('journalEntries')).length); await sameAll('loans', 'purchaseOrders', 'journalEntries'); assert.equal((await all('loans')).length, 2); assert.equal((await all('journalEntries')).filter((j) => /loan|purchase_order/.test(j.refType)).length, 0); assert.doesNotMatch((await call('lihat_erp', { bagian: 'utang' })).text, /Felix/);
});

// ===================================================================== Transfer pembeli
const order = (id: string, n: number, total: number, x: any = {}) => both(`salesOrders/${id}`, (T) => ({ orderCode: `#S2612280${String(n).padStart(2, '0')}`, orderDate: noon(T, first), customerName: `Pembeli ${n}`, paymentMethod: 'Transfer', paymentStatus: 'unpaid', isUnpaid: true, status: 'draft', isDraft: false, totalPrice: total, amountPaid: 0, items: [{ bookId: 'k', bookName: 'Buku', qty: 1 }], phoneNumber: '0911222333', ...x }));
await order('t1', 1, 85000); await order('t2', 2, 65000); await order('t3', 3, 47000); await order('t4', 4, 30500); await order('t5', 5, 103000, { status: 'packed' }); await order('t6', 6, 20000); await order('t7', 7, 100000, { paymentMethod: 'COD', dpCents: 50000 }); // Transfer + COD
await order('x1', 11, 100, { paymentMethod: 'COD' }); await order('x2', 12, 100, { status: 'completed' }); await order('x3', 13, 100, { status: 'cancelled' }); await order('x4', 14, 100, { paymentStatus: 'paid', amountPaid: 100, isUnpaid: false });
const uiReceive = async (list: [string, number, any?][], o: any) => receiveTransfers(await Promise.all(list.map(async ([id, value, mode]) => { const t = fromSalesOrder({ ...(await uiGet(`salesOrders/${id}`)), id }); return { t, plan: planReceive({ left: leftOf(t), cash: o.cash, value, rate: 500, mode: mode || 'tagih' }) }; })), { date: today, rate: 500, closedPeriods: [], ...o });
const made: string[] = [];
await test('transfer pembeli: pas, kurang, lebih, Rupiah dibulatkan, dan banyak order sama dengan layar ERP', async () => {
  for (const [mine, list, o, re] of [
    [{ masuk_ke: 'NTD', order: [{ kode: '#S261228001', jumlah: 850 }], catatan: '12345' }, [['t1', 850]], { cash: '1101', note: '12345' }, /Pembeli 1, sisa NT\$ 850: masuk NT\$ 850\. LUNAS\./],
    [{ masuk_ke: 'NTD', tanggal: first, order: [{ kode: 's261228002', jumlah: 400 }, { kode: 'S261228003', jumlah: 450, anggap_lunas: true }] }, [['t2', 400], ['t3', 450, 'beban']], { cash: '1101', date: first }, /MASIH KURANG NT\$ 250, tetap ditagih\.\n.*LUNAS\. Kurangnya NT\$ 20 dicatat ke Beban Lain-lain/],
    [{ masuk_ke: 'IDR', order: [{ kode: 'S261228002', jumlah: 125000 }] }, [['t2', 125000]], { cash: '1102' }, /sudah masuk NT\$ 400.*LUNAS/],
    [{ masuk_ke: 'IDR', order: [{ kode: 'S261228005', jumlah: 510000 }] }, [['t5', 510000]], { cash: '1102' }, /MASIH KURANG/],
    [{ masuk_ke: 'IDR', order: [{ kode: 'S261228004', jumlah: 155000 }] }, [['t4', 155000]], { cash: '1102' }, /LUNAS\. Selisih pembulatan NT\$ 5 /],
    [{ masuk_ke: 'NTD', order: [{ kode: 'S261228006', jumlah: 250 }] }, [['t6', 250]], { cash: '1101' }, /PERINGATAN: lebih NT\$ 50 dari tagihan/],
    [{ masuk_ke: 'NTD', order: [{ kode: 'S261228007', jumlah: 500 }] }, [['t7', 500]], { cash: '1101' }, /sisa NT\$ 500: masuk NT\$ 500\. LUNAS untuk transfer di mukanya, sisa NT\$ 500 dibayar COD/],
  ] as any[]) {
    const s = await save('siapkan_transfer', mine); assert.match(s.draft, re); assert.doesNotMatch(s.draft + s.saved, /0911222/); made.push(...JU(s.saved)); await uiReceive(list, o); await sameAll('salesOrders', 'cashFlow'); await sameAll('journalEntries');
  }
  for (const j of made) { const x = await get(`journalEntries/${j}`); assert.equal(x.lines.reduce((n: number, l: any) => n + l.debit - l.credit, 0), 0); assert.equal((await db.collection('cashFlow').where('journalId', '==', j).get()).size, 1); }
  assert.match((await call('lihat_erp', { bagian: 'transfer' })).text, /belum lunas: 1, kurang NT\$ 10/);
});
await test('transfer pembeli: yang ditolak, draft basi, dan dibatalkan', async () => {
  const before = await stamp(), base = { masuk_ke: 'NTD' };
  for (const [kode, re] of [['S261228001', /sudah lunas/], ['S261228011', /bukan order transfer/], ['S261228012', /Selesai; pelunasannya.*Piutang/], ['S261228013', /Dibatalkan/], ['S261228014', /sudah lunas/], ['S999', /tidak ditemukan/], ['', /tidak ditemukan/]] as [string, RegExp][]) await rejects('siapkan_transfer', { ...base, order: [{ kode, jumlah: 1 }] }, re);
  await rejects('siapkan_transfer', { ...base, order: [{ kode: 'S261228005' }] }, /Sisa tagihannya NT\$ 10\. Tanyakan/); await rejects('siapkan_transfer', { ...base, order: [{ kode: 'S261228005', jumlah: 1 }, { kode: 's261228005', jumlah: 1 }] }, /dua kali/); await rejects('siapkan_transfer', { order: [{ kode: 'S261228005', jumlah: 1 }] }, /Mata uang/); await rejects('siapkan_transfer', { ...base, order: [] }, /Sebutkan kode/);
  await rejects('siapkan_transfer', { ...base, tanggal: '2025-01-05', order: [{ kode: 'S261228005', jumlah: 1 }] }, /sudah ditutup/); assert.deepEqual(await stamp(), before);
  const two = [await call('siapkan_transfer', { ...base, order: [{ kode: 'S261228005', jumlah: 10 }] }), await call('siapkan_transfer', { ...base, order: [{ kode: 'S261228005', jumlah: 10 }] })], rs = await Promise.all(two.map(commit)); assert.deepEqual(rs.map((r) => r.error).sort(), [false, true], JSON.stringify(rs)); assert.match(rs.find((r) => r.error)!.text, /berubah sejak draft/); await save('siapkan_batal', { nomor: JU(rs.find((r) => !r.error)!.text)[0] }); await sameAll('salesOrders', 'cashFlow');
  await db.doc('salesOrders/t1').update({ status: 'completed' }); await rejects('siapkan_batal', { nomor: made[0] }, /sudah Selesai/); await db.doc('salesOrders/t1').update({ status: 'draft' });
  await db.doc(`journalEntries/${made[0]}`).update({ refundedBy: 'JU1' }); await rejects('siapkan_batal', { nomor: made[0] }, /sudah dikembalikan ke pembeli/); const { FieldValue } = await import('firebase-admin/firestore'); await db.doc(`journalEntries/${made[0]}`).update({ refundedBy: FieldValue.delete() });
  const stale = await call('siapkan_batal', { nomor: made[0] }); await db.doc('salesOrders/t1').update({ totalPrice: 85000 }); await db.doc(`periodClosings/${ym}`).set({ status: 'Ditutup' }); await rejects('siapkan_batal', { nomor: made[0] }, /sudah ditutup/); assert.match((await commit(stale)).text, /sudah ditutup/); await db.doc(`periodClosings/${ym}`).delete();
  for (const nomor of made) { const j = await get(`journalEntries/${nomor}`), twin = (await uiAll('journalEntries')).find((x) => x.refType === j.refType && x.refId === j.refId && JSON.stringify(x.lines.map((l: any) => l.debit)) === JSON.stringify(j.lines.map((l: any) => l.debit)))!; assert.match((await save('siapkan_batal', { nomor })).draft, /Order tidak dibatalkan/); await deletePayment(fromSalesOrder({ ...(await uiGet(`salesOrders/${j.refId}`)), id: j.refId }), twin.id, []); await sameAll('salesOrders', 'cashFlow', 'journalEntries'); }
  assert.equal((await all('cashFlow')).length, 0);
});
await test('buatan ERP tidak bisa dibatalkan, riwayat lengkap, dan jurnal seimbang', async () => {
  for (const [refType, refId, path] of [['Transfer Valas', 'TRF-1', ''], ['loan_disbursement', 'lama', ''], ['loan_payment', 'lama', ''], ['sales_order_transfer_payment', 't1', '']]) { await db.doc('journalEntries/JU9901010001').set({ date: Timestamp.now(), refType, refId, lines: [] }); await rejects('siapkan_batal', { nomor: 'JU9901010001' }, /tidak dibuat lewat Duet/); assert.equal(path, ''); }
  await db.doc('journalEntries/JU9901010001').delete(); await db.doc('loans/lama').update({ journalId: 'JU2602010001' }); await rejects('siapkan_batal', { nomor: 'PY260301001' }, /tidak dibuat lewat Duet/);
  const logs = await all('userActivities'); assert.ok(logs.every((l) => l.entityId && l.details && l.userDisplayName === 'Claude Duet' && !/undefined|NaN/.test(l.details + (l.after || '')))); assert.deepEqual([...new Set(logs.map((l) => l.entityType))].sort(), ['BANK_KAS', 'UTANG']); assert.ok(logs.filter((l) => l.action === 'DELETE').every((l) => l.sensitive));
  for (const j of await all('journalEntries')) assert.equal((j.lines || []).reduce((n: number, l: any) => n + l.debit - l.credit, 0), 0, j.id);
});

server.close();
console.log(failed ? `\n${failed} gagal` : '\nSemua lolos');
process.exit(failed ? 1 : 0);
