// Uji simpan Iklan, Ongkir Transfer, Beban, Perlengkapan (termasuk potong stok waktu dikirim), dan komisi Partner di Firestore Emulator.
//   firebase emulators:exec --only firestore --project demo-kbi-test --config <config dengan port 8188> \
//     "FIRESTORE_TEST_PORT=8188 npx tsx --import ./scripts/emulator/stub/register.mjs scripts/emulator/test-expense-posting.ts"
import assert from 'node:assert/strict';
import { collection, doc, getDoc, getDocs, setDoc, Timestamp, updateDoc } from 'firebase/firestore';
import { db } from '../../src/lib/firebase';
import { confirmSalesOrderTransaction, reverseSalesOrderTransaction } from '../../src/lib/db-helpers';
import { ongkirOpen, ongkirPayments } from '../../src/lib/expense-list';
import { cancelOngkir, deleteAd, deleteBeban, payManualOngkir, payOngkir, saveAd, saveBeban } from '../../src/lib/expense-posting';
import { postPayout } from '../../src/lib/famistore-payout';
import { postIopenPayout } from '../../src/lib/iopen-payout';
import { partnerViews } from '../../src/lib/partner-commission';
import { cancelPartnerPay, payPartner, savePartner } from '../../src/lib/partner-posting';
import { buySupplies, cancelPurchase, catchUpSupplies, countStock, deleteSupply, receiveSupply, saveRule, suppliesIdle, useSuppliesFor } from '../../src/lib/supplies-posting';
import { supplies } from '../../src/lib/supplies';

if (!(db as any)._settings?.host?.startsWith('127.0.0.1:') || (db as any)._settings.host.endsWith(':8080')) throw new Error('Bukan emulator uji');
(globalThis as any).localStorage = { getItem: () => null, setItem: () => {} };

let failed = 0;
const test = async (name: string, fn: () => Promise<void>) => {
  try { await fn(); console.log(`✓ ${name}`); } catch (e: any) { failed++; console.log(`✗ ${name}\n  ${e.stack || e.message}`); }
};
const all = async (name: string): Promise<any[]> => (await getDocs(collection(db, name))).docs.map((d) => ({ ...d.data(), id: d.id, docId: d.id }));
const one = async (name: string, id: string) => (await getDoc(doc(db, name, id))).data() as any;
const lines = (j: any) => j.lines.map((l: any) => [l.accountCode, l.debit, l.credit]);
const balanced = async () => { for (const j of await all('journalEntries')) assert.equal(j.lines.reduce((n: number, l: any) => n + l.debit - l.credit, 0), 0, `${j.id} debit = kredit`); };
const pad = (n: number) => String(n).padStart(2, '0');
const d = new Date(), today = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const ntd = { kas: 'ntd' as const, rate: 0 }, idr = { kas: 'idr' as const, rate: 500 };
await setDoc(doc(db, 'periodClosings', '2025-01'), { status: 'Ditutup' });
await setDoc(doc(db, 'periodClosings', '2025-02'), { status: 'Dibuka' });

await test('iklan: Rupiah, ubah jadi NT$, hapus, bulan tertutup', async () => {
  const id = await saveAd({ date: today, platform: 'Meta Ads', note: '', amount: 500000, ...idr });
  let a = await one('adsPurchases', id), j = await one('journalEntries', a.journalId);
  assert.deepEqual([a.amountNTD, a.currency, a.exchangeRate, a.docNo.slice(-2)], [100000, 'IDR', 0.002, '01']);
  assert.deepEqual([lines(j), j.lines[1].originalCreditIDR], [[['5300', 100000, 0], ['1102', 0, 100000]], 500000]);
  await saveAd({ date: today, platform: 'Google', note: 'x', amount: 300.5, ...ntd }, a);
  const next = await one('adsPurchases', id); j = await one('journalEntries', next.journalId);
  assert.deepEqual([next.journalId === a.journalId, next.docNo === a.docNo, lines(j)], [true, true, [['5300', 30050, 0], ['1101', 0, 30050]]]);
  assert.equal(j.lines[1].originalCreditIDR, undefined);
  assert.equal(j.lines.length, 2);
  await deleteAd(next);
  assert.deepEqual([(await all('adsPurchases')).length, (await all('journalEntries')).length], [0, 0]);
  await assert.rejects(saveAd({ date: '2025-01-05', platform: 'Meta Ads', note: '', amount: 1, ...ntd }), /sudah ditutup/);
  await saveAd({ date: '2025-02-05', platform: 'Meta Ads', note: '', amount: 1, ...ntd });
});

await test('ongkir: bayar banyak satu jurnal, nol tanpa jurnal, dobel ditolak, batal', async () => {
  const mk = (id: string) => setDoc(doc(db, 'salesOrders', id), { orderCode: `S${id}`, status: 'shipped', paymentMethod: 'Transfer', shippedAt: Timestamp.now(), customerName: 'A', items: [] });
  await Promise.all(['t1', 't2', 't3'].map(mk));
  const open = async () => ongkirOpen(await all('salesOrders'), await all('ongkosKirim'), 0);
  const rows = await open(), before = (await all('journalEntries')).length;
  assert.equal(rows.length, 3);
  const r = await payOngkir([{ row: rows[0], cents: 6000 }, { row: rows[1], cents: 8000 }], { date: today, ...idr });
  const j = await one('journalEntries', r.journalId);
  assert.deepEqual([lines(j), j.lines[1].originalCreditIDR, (await all('journalEntries')).length], [[['5230', 14000, 0], ['1102', 0, 14000]], 70000, before + 1]);
  await assert.rejects(payOngkir([{ row: rows[0], cents: 6000 }], { date: today, ...ntd }), /sudah dibayar/);
  await payOngkir([{ row: rows[2], cents: 0 }], { date: today, ...ntd });
  assert.deepEqual([(await open()).length, (await all('journalEntries')).length], [0, before + 1]);
  await payManualOngkir({ date: today, kurir: '7-11', note: 'Sampel', amount: 65, ...ntd });
  const pays = ongkirPayments(await all('ongkosKirim'));
  assert.equal(pays.length, 3);
  await cancelOngkir(pays.find((p) => p.key === r.payId)!);
  assert.deepEqual((await open()).map((x) => x.cents).sort(), [6000, 8000]);
  assert.equal(await one('journalEntries', r.journalId), undefined);
  await cancelOngkir(pays.find((p) => p.names[0] === 'Sampel')!);
  assert.equal((await all('ongkosKirim')).some((e) => e.ket === 'Sampel'), false);
});

await test('potongan FamiStore: dua jurnal per pencairan, sekali saja, tetap begitu sesudah dibatalkan', async () => {
  await setDoc(doc(db, 'salesOrders', 'f1'), { orderCode: '#Sf1', orderNumber: 'L26C141E9X', status: 'completed', paymentMethod: 'COD', customerName: 'Nia', items: [] });
  const p = { key: `${today}_12171220_525`, date: today, collected: 570, net: 525, fee: 10, shipping: 35, orders: [{ orderNo: 'L26C141E9X', resi: '16357410038', shipping: 35 }] };
  const before = (await all('journalEntries')).length, count = async () => (await all('journalEntries')).length - before;
  // Dua perangkat bersamaan: hanya satu yang mencatat
  const both = await Promise.all([postPayout(p), postPayout(p)]);
  assert.deepEqual([both.filter(Boolean), await count()], [[{ shipping: 3500, fee: 1000 }], 2]);
  const e = await one('ongkosKirim', 'ok_auto_f1'), b = (await all('bebanLainnya')).find((x) => x.id === `famistore_${p.key}`)!;
  assert.deepEqual([e.status, e.nominalNTDCents, e.soId, e.accountCode, b.amountNTD, b.kategori, b.dibayarViaCode], ['Dibayar', 3500, 'f1', '1101', 1000, 'admin', '1101']);
  assert.deepEqual([lines(await one('journalEntries', e.journalId)), lines(await one('journalEntries', b.journalId))], [[['5230', 3500, 0], ['1101', 0, 3500]], [['5500', 1000, 0], ['1101', 0, 1000]]]);
  await cancelOngkir(ongkirPayments(await all('ongkosKirim')).find((x) => x.key === e.payId)!);
  await deleteBeban(b);
  assert.deepEqual([await count(), await postPayout(p), await count()], [0, null, 0]);
  await assert.rejects(postPayout({ ...p, key: 'x', date: '2025-01-05' }), /sudah ditutup/);
  // Rincian tidak terbaca: ongkirnya tetap dicatat, tanpa order
  await postPayout({ ...p, key: `${today}_1_1`, fee: 0, orders: [] });
  const loose = await one('ongkosKirim', `ok_fs_${today}_1_1`);
  assert.deepEqual([loose.nominalNTDCents, loose.soId, loose.sourceOrderNo, await count()], [3500, undefined, undefined, 1]);
  await cancelOngkir(ongkirPayments(await all('ongkosKirim')).find((x) => x.key === loose.payId)!);
  await updateDoc(doc(db, 'ongkosKirim', 'ok_auto_f1'), { nominal: 0, nominalNTDCents: 0 });
  assert.equal(await count(), 0);
});

await test('potongan FamiStore: yang sudah ada di biaya platform SO tidak dicatat lagi', async () => {
  const so = (id: string, orderNo: string, platformFee: number) => setDoc(doc(db, 'salesOrders', id), { orderCode: `#S${id}`, orderNumber: orderNo, status: 'completed', paymentMethod: 'COD', customerName: 'Nia', items: [], platformFee });
  await so('g1', 'L26C141E8A', 4500); await so('g2', 'L26C141E8B', 4000);
  const pay = (key: string, orderNo: string) => postPayout({ key: `${today}_${key}`, date: today, collected: 570, net: 525, fee: 10, shipping: 35, orders: [{ orderNo, resi: '', shipping: 35 }] });
  const before = (await all('journalEntries')).length, count = async () => (await all('journalEntries')).length - before;
  assert.deepEqual([await pay('g1', 'L26C141E8A'), await count(), await pay('g1', 'L26C141E8A')], [{ shipping: 0, fee: 0 }, 0, null], 'biaya 45 = ongkir 35 + transfer 10: tidak ada jurnal, tetap ditandai');
  assert.deepEqual([await pay('g2', 'L26C141E8B'), await count()], [{ shipping: 0, fee: 500 }, 1], 'biaya 40: kurang 5');
  const b = (await all('bebanLainnya')).find((x) => x.id === `famistore_${today}_g2`)!;
  assert.deepEqual([b.amount, b.amountNTD, lines(await one('journalEntries', b.journalId))], [5, 500, [['5500', 500, 0], ['1101', 0, 500]]]);
  await deleteBeban(b);
  assert.equal(await count(), 0);
});

await test('biaya transfer iOPEN: sekali per 對帳單, yang lama dilewati, tetap begitu sesudah dihapus', async () => {
  const day = today < '2026-12-29' ? '2026-12-29' : today, p = { no: 'BN26122100504971', date: day, payable: 3904, fee: 10, net: 3894 };
  const before = (await all('journalEntries')).length, count = async () => (await all('journalEntries')).length - before;
  const mine = async () => (await all('bebanLainnya')).filter((x) => x.id.startsWith('iopen_'));
  assert.deepEqual([await postIopenPayout({ ...p, no: 'lama', date: '2026-12-28' }), await postIopenPayout({ ...p, no: 'nol', fee: 0 }), await count()], [0, 0, 0]);
  // Dua perangkat bersamaan: hanya satu yang mencatat
  assert.deepEqual([(await Promise.all([postIopenPayout(p), postIopenPayout(p)])).sort((a, b) => a - b), await count(), (await mine()).length], [[0, 1000], 1, 1]);
  const [b] = await mine(), j = await one('journalEntries', b.journalId);
  assert.deepEqual([b.amount, b.amountNTD, b.kategori, b.dibayarViaCode, b.tanggal, lines(j), j.refType, j.refId], [10, 1000, 'admin', '1101', day, [['5500', 1000, 0], ['1101', 0, 1000]], 'beban_lainnya', b.id]);
  assert.match(j.description, /^Beban Lain-lain \(Administrasi\): Biaya transfer iOPEN, cair /);
  assert.equal(await postIopenPayout({ ...p, no: 'BN2' }), 1000, '對帳單 lain di hari yang sama tetap dicatat');
  for (const x of await mine()) await deleteBeban(x);
  assert.deepEqual([await count(), await postIopenPayout(p), await count()], [0, 0, 0]);
});

await test('beban: simpan, ubah, hapus', async () => {
  const id = await saveBeban({ date: today, what: 'Internet', kind: 'admin', amount: 500, monthlyId: 'm1', ...ntd });
  let b = await one('bebanLainnya', id);
  assert.deepEqual([b.dibayarViaCode, b.amountNTD, b.monthlyId, lines(await one('journalEntries', b.journalId))], ['1101', 50000, 'm1', [['5500', 50000, 0], ['1101', 0, 50000]]]);
  await saveBeban({ date: today, what: 'Internet', kind: 'admin', amount: 100000, ...idr }, { id, date: b.tanggal, journalId: b.journalId });
  b = await one('bebanLainnya', id);
  assert.deepEqual([b.amountNTD, b.monthlyId, lines(await one('journalEntries', b.journalId))], [20000, 'm1', [['5500', 20000, 0], ['1102', 0, 20000]]]);
  await deleteBeban({ ...b, id });
  assert.equal(await one('journalEntries', b.journalId), undefined);
});

const stock = async () => Object.fromEntries((await all('perlengkapanItems')).map((i) => [i.name, [i.qty, Math.round(i.avgPrice * 100) / 100]]));
const item = async (name: string) => supplies(await all('perlengkapanItems'), await all('perlengkapanCategories')).find((i) => i.name === name)!;
await test('perlengkapan: beli banyak barang, terima sebagian, uang kembali, batal', async () => {
  const packing = { name: 'Packing', account: '5220' }, gift = { name: 'Hadiah pelanggan', account: '5310' };
  await buySupplies([{ itemId: '', name: 'Pensil', kind: gift, qty: 10, total: 100 }, { itemId: '', name: 'Bubble 23x28', kind: packing, qty: 5, total: 25 }], { day: today, arrived: true, ...ntd });
  assert.deepEqual(await stock(), { Pensil: [10, 10], 'Bubble 23x28': [5, 5] });
  assert.equal((await all('perlengkapanCategories')).length, 2);
  const pensil = await item('Pensil');
  await assert.rejects(buySupplies([{ itemId: '', name: 'pensil', qty: 1, total: 1 }], { day: today, arrived: true, ...ntd }), /sudah ada/);
  const [no] = await buySupplies([{ itemId: pensil.id, name: 'Pensil', qty: 10, total: 100000 }], { day: today, arrived: false, ...idr });
  assert.deepEqual((await stock()).Pensil, [10, 10]);
  let p = (await all('perlengkapanPurchases')).find((x) => x.docNo === no);
  assert.equal(no.slice(-2), '03');
  await assert.rejects(receiveSupply(p.id, 11, 'tunggu', today), /lebih banyak/);
  await receiveSupply(p.id, 4, 'tunggu', today);
  assert.deepEqual((await stock()).Pensil, [14, 12.86]);
  await receiveSupply(p.id, 1, 'uang', today);
  p = (await all('perlengkapanPurchases')).find((x) => x.docNo === no);
  const refund = await one('journalEntries', p.journalIds[1]);
  assert.deepEqual([p.status, p.qtyReceived, p.qtyClosed, lines(refund), refund.lines[0].originalDebitIDR], ['Diterima', 5, 5, [['1102', 10000, 0], ['1130', 0, 10000]], 50000]);
  await cancelPurchase(p);
  assert.deepEqual((await stock()).Pensil, [10, 10]);
  assert.equal((await all('journalEntries')).filter((j) => j.refId === p.id).length, 0);
});
await test('hitung stok: kurang jadi beban, lebih mengurangi beban, stok yang berubah ditolak', async () => {
  const p = await item('Pensil'), b = await item('Bubble 23x28');
  await countStock([{ itemId: p.id, seen: 10, actual: 8 }, { itemId: b.id, seen: 5, actual: 6 }], today);
  const j = (await all('journalEntries')).find((x) => x.refType === 'supplies_count');
  assert.deepEqual(lines(j).sort(), [['1130', 0, 1500], ['5220', 0, 500], ['5310', 2000, 0]]);
  await assert.rejects(countStock([{ itemId: p.id, seen: 10, actual: 9 }], today), /baru saja berubah/);
  await assert.rejects(deleteSupply(p), /belum nol/);
});

await test('order dikirim: tanpa aturan tidak memotong; dengan aturan dipotong sekali; kembali ke Dikemas dipulihkan; batal tidak', async () => {
  const inv = { bookId: 'a', endingStock: 50, readyStock: 50, dispatchedStock: 0, totalDispatched: 0, movingAverageCost: 100, totalInventoryValue: 5000 };
  await setDoc(doc(db, 'inventory', 'a'), inv);
  const mk = (id: string, x: any = {}) => setDoc(doc(db, 'salesOrders', id), { orderCode: `K${id}`, status: 'packed', orderDate: Timestamp.now(), items: [{ bookId: 'a', bookName: 'A', qty: 2, lineTotal: 1000, unitPrice: 500 }], totalPrice: 1000, ...x });
  await mk('k1'); await mk('k2'); await mk('k3');
  const start = await stock(), qty = async () => { await suppliesIdle(); const s = await stock(); return [s.Pensil[0], s['Bubble 23x28'][0]]; };
  await confirmSalesOrderTransaction('k1', 'u');
  assert.deepEqual(await qty(), [start.Pensil[0], start['Bubble 23x28'][0]]);
  const p = await item('Pensil'), b = await item('Bubble 23x28');
  await saveRule({ on: true, always: { [p.id]: 1 }, wraps: [{ max: 2, itemId: b.id }, { max: null, itemId: '' }] });
  await confirmSalesOrderTransaction('k2', 'u');
  assert.deepEqual(await qty(), [7, 5]);
  let o = await one('salesOrders', 'k2');
  assert.deepEqual([o.suppliesUsed.lines.map((l: any) => [l.qty, l.cents, l.account]), lines(await one('journalEntries', o.suppliesUsed.journalId)).sort()], [[[1, 1000, '5310'], [1, 500, '5220']], [['1130', 0, 1500], ['5220', 500, 0], ['5310', 1000, 0]]]);
  await updateDoc(doc(db, 'salesOrders', 'k2'), { status: 'shipped', shippedAt: Timestamp.now() });
  assert.equal(await useSuppliesFor('k2'), false, 'tidak dua kali');
  const jid = o.suppliesUsed.journalId;
  await reverseSalesOrderTransaction('k2', 'u', 'packed', 'stock');
  assert.deepEqual(await qty(), [8, 6]);
  assert.deepEqual([(await one('salesOrders', 'k2')).suppliesUsed, await one('journalEntries', jid)], [null, undefined]);
  await confirmSalesOrderTransaction('k3', 'u'); await suppliesIdle();
  await updateDoc(doc(db, 'salesOrders', 'k3'), { status: 'shipped', shippedAt: Timestamp.now() });
  await reverseSalesOrderTransaction('k3', 'u', 'cancelled', 'stock');
  assert.deepEqual(await qty(), [7, 5]);
  assert.ok(await one('journalEntries', (await one('salesOrders', 'k3')).suppliesUsed.journalId), 'jurnal bahan tetap ada walau order batal');
  // Dikirim agen LINE: aplikasi tidak ikut memotong, jadi disusulkan. Yang dikirim sebelum aturan menyala dilewati.
  await setDoc(doc(db, 'salesOrders', 'k4'), { orderCode: 'K4', status: 'shipped', shippedAt: Timestamp.now(), items: [{ bookId: 'a', qty: 1 }] });
  await setDoc(doc(db, 'salesOrders', 'k5'), { orderCode: 'K5', status: 'shipped', shippedAt: Timestamp.fromMillis(Date.now() - 86400000), items: [{ bookId: 'a', qty: 1 }] });
  await catchUpSupplies(); await catchUpSupplies();
  assert.deepEqual(await qty(), [6, 4]);
  assert.equal((await one('salesOrders', 'k5')).suppliesUsed, undefined);
  await Promise.all(Array.from({ length: 6 }, (_, k) => mk(`m${k}`)));
  await Promise.all(Array.from({ length: 6 }, (_, k) => confirmSalesOrderTransaction(`m${k}`, 'u')));
  assert.deepEqual(await qty(), [0, 0], 'stok habis berhenti di nol');
});

await test('partner: aturan, bayar Rupiah, dua partner satu order, batal', async () => {
  const fina = await savePartner(null, 'Fina', { komisiMode: 'persen', komisiValue: 10 } as any);
  const dan = await savePartner(null, 'Daniel', { komisiMode: 'persen', komisiValue: 0, coProducedBooks: [{ bookId: 'a', bookName: 'A', sharePercent: 50, agreedPriceHistory: [], basis: 'jual' }] } as any);
  await assert.rejects(savePartner(null, ' fina '), /sudah ada/);
  for (const id of ['q1', 'q2']) await setDoc(doc(db, 'salesOrders', id), { orderCode: id, status: 'completed', completedAt: Timestamp.now(), orderDate: Timestamp.now(), partnerId: fina, totalPrice: 100000, items: [{ bookId: id === 'q1' ? 'a' : 'z', qty: 1, lineTotal: 100000 }] });
  const views = async () => { const v = partnerViews(await all('partners'), await all('salesOrders'), await all('paymentBatches')); return { f: v.find((x) => x.id === fina)!, d: v.find((x) => x.id === dan)! }; };
  let v = await views();
  assert.deepEqual([v.f.dueCents, v.d.dueCents, v.d.due.map((o) => o.id)], [20000, 50000, ['q1']]);
  const pay = await payPartner(v.f, v.f.due, { day: today, ...idr }), batch = await one('paymentBatches', pay.docId), j = await one('journalEntries', batch.journalId);
  assert.deepEqual([lines(j), j.lines[1].originalCreditIDR, batch.amounts], [[['5320', 20000, 0], ['1102', 0, 20000]], 100000, { q1: 10000, q2: 10000 }]);
  await assert.rejects(payPartner(v.f, v.f.due, { day: today, ...ntd }), /sudah dibayar/);
  const pay2 = await payPartner(v.d, v.d.due, { day: today, ...ntd });
  assert.equal((await one('salesOrders', 'q1')).paidKomisi, 60000);
  v = await views();
  assert.deepEqual([v.f.dueCents, v.d.dueCents, v.f.paidCents], [0, 0, 20000]);
  await cancelPartnerPay(v.d, v.d.pays[0]);
  assert.deepEqual([(await one('salesOrders', 'q1')).paidKomisi, (await one('salesOrders', 'q1')).dibayar], [10000, true]);
  await cancelPartnerPay(v.f, v.f.pays[0]);
  const q = await one('salesOrders', 'q1'); v = await views();
  assert.deepEqual([q.paidKomisi, q.dibayar, v.f.dueCents, v.d.dueCents, (await all('paymentBatches')).length], [undefined, false, 20000, 50000, 0]);
  assert.equal((await all('journalEntries')).some((x) => x.refId === pay2.id), false);
});
await test('partner: komisi yang sudah jadi utang waktu order selesai tidak jadi beban dua kali', async () => {
  const id = await savePartner(null, 'Lama', { komisiMode: 'persen', komisiValue: 10 } as any);
  for (const [so, owed] of [['w1', 4000], ['w2', 15000]] as const) {
    await setDoc(doc(db, 'salesOrders', so), { orderCode: so, status: 'completed', completedAt: Timestamp.now(), orderDate: Timestamp.now(), partnerId: id, orderType: 'Business Partner', partnerProfitShare: owed, totalPrice: 100000, items: [{ bookId: 'z', qty: 1, lineTotal: 100000 }] });
    await setDoc(doc(db, 'journalEntries', `acc-${so}`), { id: `acc-${so}`, refType: 'sales_order_completed', refId: so, date: Timestamp.now(), lines: [{ accountCode: '5130', debit: owed, credit: 0 }, { accountCode: '2101', debit: 0, credit: owed }] });
  }
  const view = async () => partnerViews(await all('partners'), await all('salesOrders'), await all('paymentBatches')).find((x) => x.id === id)!;
  const journalOf = async (pay: { docId: string }) => lines(await one('journalEntries', (await one('paymentBatches', pay.docId)).journalId));
  const v = await view();
  assert.deepEqual(await journalOf(await payPartner(v, v.due.filter((o) => o.id === 'w1'), { day: today, ...ntd })), [['2101', 4000, 0], ['5320', 6000, 0], ['1101', 0, 10000]]);
  assert.deepEqual(await journalOf(await payPartner(v, v.due.filter((o) => o.id === 'w2'), { day: today, ...idr })), [['2101', 15000, 0], ['1102', 0, 10000], ['5130', 0, 5000]]);
});
await test('semua jurnal seimbang', balanced);
await suppliesIdle();
console.log(failed ? `\n${failed} gagal` : '\nSemua lulus');
process.exit(failed ? 1 : 0);
