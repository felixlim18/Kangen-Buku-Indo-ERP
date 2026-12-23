// Uji simpan Modal, Utang, dan Gaji sampai ke Firestore, lalu cocokkan dengan laporan.
//   firebase emulators:exec --only firestore --project demo-kbi-test --config <config dengan port 8188> \
//     "FIRESTORE_TEST_PORT=8188 npx tsx --import ./scripts/emulator/stub/register.mjs scripts/emulator/test-accounting-posting.ts"
import assert from 'node:assert/strict';
import { collection, doc, getDoc, getDocs, setDoc, Timestamp } from 'firebase/firestore';
import { db } from '../../src/lib/firebase';
import { books, equityMonths, statements } from '../../src/lib/accounting';
import { addLoan, cancelDebtPay, cancelSalary, deleteEquity, deleteLoan, payDebts, paySalary, saveEquity, saveStaff } from '../../src/lib/accounting-posting';
import { debtList, loanDebt } from '../../src/lib/debts';
import { calculateFxRevaluations } from '../../src/lib/period-closing-utils';
import { dueMonths, records, staffList } from '../../src/lib/payroll';
import { shiftMonth } from '../../src/lib/report';

if (!(db as any)._settings?.host?.startsWith('127.0.0.1:') || (db as any)._settings.host.endsWith(':8080')) throw new Error('Bukan emulator uji');
let failed = 0;
const test = async (name: string, fn: () => Promise<void>) => { try { await fn(); console.log(`✓ ${name}`); } catch (e: any) { failed++; console.log(`✗ ${name}\n  ${e.stack || e.message}`); } };
const all = async (name: string): Promise<any[]> => (await getDocs(collection(db, name))).docs.map((d) => ({ ...d.data(), id: d.id }));
const one = async (name: string, id: string) => (await getDoc(doc(db, name, id))).data() as any;
const pad = (n: number) => String(n).padStart(2, '0'), d = new Date(), today = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, ym = today.slice(0, 7), last = shiftMonth(ym, -1);
const book = async () => books(await all('journalEntries'), await all('coa'));
const debts = async () => debtList(await all('loans'), await all('purchaseOrders'), await book());
const owe = async (id: string) => (await debts()).find((x) => x.id === id)!;
/** Neraca seimbang, utang di buku = sisa semua pinjaman, dan tiap jurnal seimbang */
const sound = async () => {
  const b = await book(), loans = await all('loans'), s = statements({ b, ym, today, loanWho: (id) => loans.find((l) => l.id === id)?.creditorName }), sum = (t: string) => s.nr.sections.flatMap((x) => x.sums).find((x) => x.t === t)!.a;
  assert.deepEqual(s.broken, []);
  assert.equal(sum('Total aset'), sum('Total liabilitas dan ekuitas'));
  const inBooks = s.nr.sections.flatMap((x) => x.rows).filter((r) => ['nr-uf', 'nr-uo', 'nr-up'].includes(r.id)).reduce((n, r) => n + r.a, 0);
  assert.equal(inBooks, (await debts()).reduce((n, x) => n + x.left, 0), 'sisa utang = akun 2100');
  // Rupiah di akun 2100 = sisa Rupiah semua utang Rupiah
  const rp = b.entries.flatMap((e) => e.lines).filter((l) => l.code === '2100').reduce((n, l) => n - l.idr, 0);
  assert.equal(rp, (await debts()).reduce((n, x) => n + x.leftIdr, 0), 'sisa Rupiah = Rupiah di akun 2100');
};
const ntd = { kas: 'ntd' as const, rate: 0, note: '' }, idr = { kas: 'idr' as const, rate: 500, note: '' };
await setDoc(doc(db, 'periodClosings', '2025-01'), { status: 'Ditutup' });
for (const m of [ym, last, shiftMonth(ym, -2)]) await setDoc(doc(db, 'fxRates', m), { rateIdrPerNtd: 500 });

await test('setoran dan prive: Rupiah, ubah, hapus, bulan tertutup', async () => {
  await saveEquity('setoran', { date: today, amount: 100000, ...ntd });
  const id = await saveEquity('prive', { date: today, amount: 500000, ...idr, note: 'Belanja' }), a = await one('prive', id), j = await one('journalEntries', a.journalId);
  assert.deepEqual([a.amountNTD, a.currency, a.fxRateUsed, j.description], [100000, 'IDR', 500, 'Prive Pemilik — Belanja']);
  assert.deepEqual(j.lines.map((l: any) => [l.accountCode, l.debit, l.credit, l.originalDebitIDR, l.originalCreditIDR]), [['3102', 100000, 0, 500000, 0], ['1102', 0, 100000, 0, 500000]]);
  await saveEquity('prive', { date: today, amount: 750, ...ntd }, a);
  const n = await one('prive', id), j2 = await one('journalEntries', n.journalId);
  assert.deepEqual([n.journalId, n.createdAt.seconds, n.amountNTD, j2.lines[1].accountCode, j2.lines[1].originalCurrency], [a.journalId, a.createdAt.seconds, 75000, '1101', undefined]);
  assert.equal(equityMonths(await book(), today, await all('prive'), await all('setoranModal'))[0].prive, 75000);
  await deleteEquity('prive', { ...n, id });
  assert.deepEqual([(await all('prive')).length, await one('journalEntries', a.journalId)], [0, undefined]);
  await assert.rejects(saveEquity('prive', { date: '2025-01-05', amount: 5, ...ntd }), /sudah ditutup/);
  await sound();
});
let L1 = '', L2 = '', L3 = '';
await test('pinjaman: nomor urut, Rupiah dan NT$', async () => {
  await setDoc(doc(db, 'loans', 'lama'), { loanCode: `PY${today.slice(2).replace(/-/g, '')}004`, creditorName: 'Budi', amountNTD: 1000, amountPaid: 1000, paymentStatus: 'paid', loanDate: today });
  const a = await addLoan({ date: today, who: 'Felix', amount: 5000000, ...idr }), b = await addLoan({ date: today, who: 'Felix', amount: 2000, ...ntd }), c = await addLoan({ date: today, who: 'Felix', amount: 1000001, ...idr, rate: 480 });
  [L1, L2, L3] = [a.id, b.id, c.id];
  assert.deepEqual([a.code.slice(-3), b.code.slice(-3), c.code.slice(-3)], ['005', '006', '007']);
  assert.deepEqual([(await owe(L1)).leftIdr, (await owe(L1)).left, (await owe(L2)).cur], [5000000, 1000000, 'ntd']);
  await sound();
});
await test('bayar Rupiah dari Kas NT$: utang turun, selisih kurs tercatat', async () => {
  await payDebts([await owe(L1)], { date: today, amount: 1000, ...ntd, rate: 550 });
  const x = await owe(L1), j = await one('journalEntries', x.pays[0].journalId);
  assert.deepEqual([x.paidIdr, x.paid, x.leftIdr, x.pays[0].kas, x.pays[0].cash], [550000, 110000, 4450000, 'ntd', 100000]);
  assert.deepEqual(j.lines.map((l: any) => [l.accountCode, l.debit, l.credit]), [['2100', 110000, 0], ['1101', 0, 100000], ['4210', 0, 10000]]);
  await sound();
});
await test('bayar NT$ dari Kas Rupiah: tanpa Rupiah di akun utang', async () => {
  await payDebts([await owe(L2)], { date: today, amount: 500000, ...idr });
  const j = await one('journalEntries', (await owe(L2)).pays[0].journalId);
  assert.deepEqual([(await owe(L2)).left, j.lines[0].originalCurrency, j.lines[1].originalCreditIDR], [100000, undefined, 500000]);
  await sound();
});
await test('beberapa pinjaman sekaligus sampai lunas, lalu batalkan satu', async () => {
  const list = (await debts()).filter((x) => x.open && x.cur === 'idr');
  const r = await payDebts(list, { date: today, amount: 5450001, ...idr, rate: 520 });
  assert.equal(r.journalIds.length, 2);
  assert.deepEqual([(await owe(L1)).open, (await owe(L3)).open, (await one('loans', L1)).paymentStatus], [false, false, 'paid']);
  await sound();
  const x = await owe(L1), late = x.pays.find((p) => p.kas === 'idr')!;
  await cancelDebtPay(x, late);
  assert.deepEqual([(await owe(L1)).leftIdr, (await owe(L1)).pays.length, (await owe(L3)).open, (await one('loans', L1)).paymentStatus], [4450000, 1, false, 'partial']);
  await assert.rejects(cancelDebtPay(x, late), /sudah dibatalkan/);
  await sound();
});
await test('ditolak: kelebihan, data basi, tanpa kurs, tanggal sebelum pinjaman', async () => {
  const x = await owe(L1), n = (await all('journalEntries')).length;
  await assert.rejects(payDebts([x], { date: today, amount: 9999999, ...idr }), /lebih besar dari sisa/);
  await assert.rejects(payDebts([{ ...x, left: x.left + 5 }], { date: today, amount: 1000, ...idr }), /berubah/);
  await assert.rejects(payDebts([x], { date: today, amount: 10, ...ntd }), /kurs/);
  await assert.rejects(payDebts([x], { date: `${last}-01`, amount: 1000, ...idr }), /lebih awal/);
  await assert.rejects(deleteLoan(x), /pernah dibayar/);
  assert.equal((await all('journalEntries')).length, n, 'tidak ada jurnal tersisa');
});
await test('PO kredit: bayar dan batal mengubah isUnpaid', async () => {
  await setDoc(doc(db, 'purchaseOrders', 'po1'), { purchaseCode: 'PO1', supplierName: 'Toko', purchasePriceNTD: 50000, purchasePriceIDR: 250000, amountPaid: 0, paymentStatus: 'unpaid', isUnpaid: true, status: 'ordered', purchaseDate: Timestamp.now() });
  await setDoc(doc(db, 'journalEntries', 'JUPO1'), { id: 'JUPO1', date: Timestamp.now(), refType: 'purchase_order', refId: 'po1', lines: [{ accountCode: '1203', debit: 50000, credit: 0 }, { accountCode: '2100', debit: 0, credit: 50000, originalCurrency: 'IDR', originalDebitIDR: 0, originalCreditIDR: 250000 }] });
  await sound();
  await payDebts([await owe('po1')], { date: today, amount: 100000, ...idr });
  const x = await owe('po1');
  assert.deepEqual([x.leftIdr, x.pays.length, (await one('purchaseOrders', 'po1')).isUnpaid], [150000, 1, true]);
  await cancelDebtPay(x, x.pays[0]);
  assert.equal((await one('purchaseOrders', 'po1')).paymentStatus, 'unpaid');
  await sound();
});
await test('hapus pinjaman yang belum pernah dibayar', async () => {
  const a = await addLoan({ date: today, who: 'Felix', amount: 10, ...ntd });
  await deleteLoan(loanDebt(await one('loans', a.id)));
  assert.equal(await one('loans', a.id), undefined);
  await sound();
});
await test('revaluasi tutup buku memakai sisa Rupiah utang yang benar', async () => {
  const adj = calculateFxRevaluations(await all('journalEntries'), 500, ym).find((a) => a.accountCode === '2100'), left = (await debts()).filter((x) => x.cur === 'idr'), rp = left.reduce((n, x) => n + x.leftIdr, 0), nt = left.reduce((n, x) => n + x.left, 0);
  assert.equal(adj?.adjustmentCents ?? 0, nt - Math.round((rp / 500) * 100));
});
await test('gaji: beberapa bulan sekaligus, tiap bulan bebannya sendiri, tidak bisa dobel', async () => {
  const two = shiftMonth(ym, -2);
  await saveStaff([{ name: 'Sari', cur: 'idr', amount: 1000000, from: two, until: '' }], 'Sari ditambah');
  let docs = await all('payroll');
  const staff = staffList(docs), due = dueMonths(staff, records(docs), today);
  assert.deepEqual(due.map((x) => x.ym), [two, last]);
  await paySalary(due, 'idr', today);
  docs = await all('payroll');
  const r = records(docs);
  assert.deepEqual([r.map((x) => [x.ym, x.day.slice(0, 7), x.cents, x.amount]), dueMonths(staff, r, today)], [[[two, two, 200000, 1000000], [last, last, 200000, 1000000]], []]);
  await assert.rejects(paySalary([due[0]], 'idr', today), /sudah dicatat/);
  await paySalary([{ staff: staff[0], ym }], 'ntd', today);
  const now = records(await all('payroll')).find((x) => x.ym === ym)!, j = await one('journalEntries', now.journalId);
  assert.deepEqual([now.amount, now.day, j.lines.map((l: any) => [l.accountCode, l.debit, l.credit])], [2000, today, [['5120', 200000, 0], ['1101', 0, 200000]]]);
  await cancelSalary(now);
  assert.deepEqual([records(await all('payroll')).length, await one('journalEntries', now.journalId)], [2, undefined]);
  await sound();
});
if (failed) { console.log(`\n${failed} gagal`); process.exit(1); }
console.log('\nSemua lolos'); process.exit(0);
