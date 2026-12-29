// Uji simpan kartu kredit: belanja, tagihan, bayar, batal, dan kunci sesudah masuk tagihan.
//   firebase emulators:exec --only firestore --project demo-kbi-test --config <config dengan port 8188> \
//     "FIRESTORE_TEST_PORT=8188 npx tsx --import ./scripts/emulator/stub/register.mjs scripts/emulator/test-card-posting.ts"
import assert from 'node:assert/strict';
import { collection, doc, getDoc, getDocs, setDoc, Timestamp } from 'firebase/firestore';
import { db } from '../../src/lib/firebase';
import { books, statements } from '../../src/lib/accounting';
import { deleteEquity } from '../../src/lib/accounting-posting';
import { cardBook, type CardBill } from '../../src/lib/card';
import { cancelBill, cancelBillPay, payBill, saveBill } from '../../src/lib/card-posting';
import { ongkirPayments } from '../../src/lib/expense-list';
import { cancelOngkir, deleteAd, deleteBeban, payManualOngkir, saveAd, saveBeban } from '../../src/lib/expense-posting';
import { buySupplies, cancelPurchase, receiveSupply } from '../../src/lib/supplies-posting';

if (!(db as any)._settings?.host?.startsWith('127.0.0.1:') || (db as any)._settings.host.endsWith(':8080')) throw new Error('Bukan emulator uji');
(globalThis as any).localStorage = { getItem: () => null, setItem: () => {} };
let failed = 0;
const test = async (name: string, fn: () => Promise<void>) => { try { await fn(); console.log(`✓ ${name}`); } catch (e: any) { failed++; console.log(`✗ ${name}\n  ${e.stack || e.message}`); } };
const all = async (name: string): Promise<any[]> => (await getDocs(collection(db, name))).docs.map((d) => ({ ...d.data(), id: d.id, docId: d.id }));
const one = async (name: string, id: string) => (await getDoc(doc(db, name, id))).data() as any;
const pad = (n: number) => String(n).padStart(2, '0'), d = new Date(), today = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, ym = today.slice(0, 7);
const card = { kas: 'card' as const, rate: 0 };
const book = async () => { const b = books(await all('journalEntries'), await all('coa')); return { b, c: cardBook(b, await all('purchaseOrders'), await all('cardBills') as CardBill[]) }; };
const bal = (b: any, code: string) => b.entries.reduce((n: number, e: any) => n + e.lines.reduce((m: number, l: any) => m + (l.code === code ? l.net : 0), 0), 0);
/** Neraca seimbang, dan saldo akun kartu = belum masuk tagihan + tagihan yang belum dibayar */
const sound = async () => {
  const { b, c } = await book(), s = statements({ b, ym, today, loanWho: () => undefined }), sum = (t: string) => s.nr.sections.flatMap((x) => x.sums).find((x) => x.t === t)!.a;
  assert.deepEqual(s.broken, []); assert.equal(sum('Total aset'), sum('Total liabilitas dan ekuitas'));
  assert.equal(c.owed, c.openCents + c.due.reduce((n, x) => n + x.total - x.own, 0));
  return { b, c };
};
await setDoc(doc(db, 'periodClosings', '2025-01'), { status: 'Ditutup' });
await setDoc(doc(db, 'purchaseOrders', 'po1'), { purchaseCode: 'PO26122901', bookName: 'Buku A', purchaseDate: Timestamp.fromDate(new Date(`${today}T12:00:00`)), paymentStatus: 'card', purchasePriceNTD: 72400, purchasePriceIDR: 398127 });
await setDoc(doc(db, 'journalEntries', 'JPO1'), { id: 'JPO1', date: Timestamp.now(), description: 'Pemesanan Barang', refType: 'System', refId: 'PO26122901', sourceId: 'po1', lines: [{ account: 'Inventory in Transit', accountCode: '1203', debit: 72400, credit: 0, originalCurrency: 'IDR', originalDebitIDR: 398127, originalCreditIDR: 0 }, { account: 'Utang Kartu Kredit', accountCode: '2103', debit: 0, credit: 72400 }] });

let adId = '', bebanId = '';
await test('belanja kartu: utang bertambah, kas tetap', async () => {
  adId = await saveAd({ date: today, platform: 'Meta Ads', note: '', amount: 600, ...card });
  bebanId = await saveBeban({ date: today, what: 'Domain', kind: 'admin', amount: 100, ...card });
  await payManualOngkir({ date: today, note: 'Sampel', kurir: '', amount: 65, ...card });
  await buySupplies([{ itemId: '', name: 'Kardus', qty: 10, total: 200 } as any], { day: today, kas: 'card', rate: 0, arrived: false });
  const { b, c } = await sound();
  assert.deepEqual([c.owed, c.open.length, bal(b, '1101'), bal(b, '1102')], [168900, 5, 0, 0]);
  const acc = (await all('coa')).filter((a) => a.code === '2103');
  assert.deepEqual([acc.length, acc[0].type, acc[0].name], [1, 'Liabilities', 'Utang Kartu Kredit']);
});
await test('ubah belanja sebelum masuk tagihan boleh, termasuk pindah ke kas', async () => {
  const raw = () => one('bebanLainnya', bebanId).then((x) => ({ ...x, id: bebanId, date: x.tanggal }));
  await saveBeban({ date: today, what: 'Domain', kind: 'admin', kas: 'ntd', rate: 0, amount: 100 }, await raw());
  assert.equal((await sound()).c.owed, 158900);
  await saveBeban({ date: today, what: 'Domain', kind: 'admin', amount: 120, ...card }, await raw());
  assert.equal((await sound()).c.owed, 170900);
});
await test('perlengkapan tidak datang, uangnya kembali ke kartu', async () => {
  const p = (await all('perlengkapanPurchases'))[0];
  await receiveSupply(p.id, 6, 'uang', today);
  const { b, c } = await sound();
  assert.deepEqual([c.owed, c.open.filter((i) => i.cents < 0).map((i) => i.cents), bal(b, '1101')], [162900, [-8000], 0]);
});
await test('tagihan: selisih, biaya, belanja pribadi; satu bulan satu tagihan; tidak dobel', async () => {
  const { c } = await book(), items = c.open.filter((i) => i.ref === adId || i.poId === 'po1');
  await assert.rejects(saveBill({ cut: '2025-01-15', due: '2025-02-01', total: 135000, fee: 0, own: 0, items }), /sudah ditutup/);
  await saveBill({ cut: today, due: today, total: 185000, fee: 2000, own: 50000, items });
  const after = await sound();
  assert.deepEqual([after.c.open.length, after.c.due.length, after.c.due[0].gap, bal(after.b, '4210'), after.c.owed], [4, 1, 600, 600, 165500]);
  await assert.rejects(saveBill({ cut: today, due: today, total: 100, fee: 0, own: 0, items: after.c.open }), /sudah dicocokkan/);
  const other = `${Number(today.slice(0, 4)) + 1}-03-15`;
  await assert.rejects(saveBill({ cut: other, due: other, total: 135000, fee: 0, own: 0, items }), /sudah masuk tagihan/);
  await assert.rejects(saveBill({ cut: other, due: other, total: 135000, fee: 0, own: 0, items: after.c.open.map((i) => ({ ...i, cents: i.cents + 1 })) }), /baru saja diubah/);
});
await test('belanja di dalam tagihan terkunci', async () => {
  const ad = { ...(await one('adsPurchases', adId)), id: adId };
  await assert.rejects(deleteAd(ad), /sudah masuk tagihan kartu/);
  await assert.rejects(saveAd({ date: today, platform: 'Meta Ads', note: '', amount: 1, ...card }, ad), /sudah masuk tagihan kartu/);
  await sound();
});
await test('bayar: kas berkurang, belanja pribadi jadi prive, dan bisa dibatalkan', async () => {
  const b0 = (await book()).c.bills[0], cash0 = bal((await book()).b, '1101');
  await payBill(b0, { day: today, withOwn: true });
  let x = await sound();
  assert.deepEqual([bal(x.b, '1101') - cash0, bal(x.b, '3102'), x.c.due.length, (await all('prive')).length], [-185000, 50000, 0, 1]);
  await assert.rejects(deleteEquity('prive', (await all('prive'))[0]), /sudah masuk tagihan kartu/, 'prive dari tagihan tidak bisa dihapus sendiri');
  await assert.rejects(payBill(b0, { day: today, withOwn: false }), /sudah dibayar/);
  await assert.rejects(cancelBill(x.c.bills[0]), /sudah dibayar/);
  await cancelBillPay(x.c.bills[0]);
  x = await sound();
  assert.deepEqual([bal(x.b, '1101') - cash0, bal(x.b, '3102'), x.c.due.length, (await all('prive')).length], [0, 0, 1, 0]);
  await payBill(x.c.bills[0], { day: today, withOwn: false });
  x = await sound(); assert.deepEqual([bal(x.b, '1101') - cash0, bal(x.b, '3102')], [-135000, 0]);
  await cancelBillPay(x.c.bills[0]);
});
await test('batalkan tagihan: semuanya kembali seperti semula', async () => {
  await cancelBill((await book()).c.bills[0]);
  const { b, c } = await sound();
  assert.deepEqual([c.bills.length, c.open.length, c.owed, bal(b, '4210')], [0, 6, 162900, 0]);
  await deleteAd({ ...(await one('adsPurchases', adId)), id: adId }); await deleteBeban({ ...(await one('bebanLainnya', bebanId)), id: bebanId });
  await cancelOngkir(ongkirPayments(await all('ongkosKirim'))[0]); await cancelPurchase((await all('perlengkapanPurchases'))[0]);
  const end = await sound(); assert.deepEqual([end.c.owed, end.c.open.map((i) => i.poId)], [72400, ['po1']]);
});
if (failed) process.exit(1);
console.log('\nSemua lulus');
