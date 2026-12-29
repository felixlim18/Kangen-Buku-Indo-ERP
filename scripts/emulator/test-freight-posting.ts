// Uji simpan Freight In di Firestore Emulator: catat, jurnalkan, jurnal ulang, ubah, batalkan, lepas PO, hapus, periode tertutup.
//   firebase emulators:exec --only firestore --project demo-kbi-test --config <config dengan port 8188> \
//     "FIRESTORE_TEST_PORT=8188 npx tsx --import ./scripts/emulator/stub/register.mjs scripts/emulator/test-freight-posting.ts"
import assert from 'node:assert/strict';
import { collection, deleteDoc, doc, getDoc, getDocs, setDoc, Timestamp } from 'firebase/firestore';
import { db } from '../../src/lib/firebase';
import { buildFreightViews } from '../../src/lib/freight-list';
import { cancelCapital, createFreight, deleteFreight, editFreight, postCapital, previewCapital, unlinkPo } from '../../src/lib/freight-posting';

if (!(db as any)._settings?.host?.startsWith('127.0.0.1:') || (db as any)._settings.host.endsWith(':8080')) throw new Error('Bukan emulator uji');
(globalThis as any).localStorage = { getItem: (k: string) => (k === 'last_fetched_rates' ? '{"IDR":0.002}' : null) };

let failed = 0;
const test = async (name: string, fn: () => Promise<void>) => {
  try { await fn(); console.log(`✓ ${name}`); } catch (e: any) { failed++; console.log(`✗ ${name}\n  ${e.stack || e.message}`); }
};
const all = async (name: string) => (await getDocs(collection(db, name))).docs.map((d) => ({ ...d.data(), id: d.id } as any));
const one = async (name: string, id: string) => (await getDoc(doc(db, name, id))).data() as any;
const view = async (code: string) => buildFreightViews(await all('freightIn'), await all('purchaseOrders'), await all('journalEntries')).find((v) => v.code === code)!;
const lines = (j: any) => j.lines.map((l: any) => [l.accountCode, l.debit, l.credit]);
const stock = (bookId: string, endingStock: number) => setDoc(doc(db, 'inventory', bookId), { bookId, endingStock });
const receive = (id: string, bookId: string, qty: number, code: string) => setDoc(doc(db, 'purchaseOrders', id), {
  purchaseCode: `PO-${id}`, status: 'received', kodeEkspedisi: code, items: [{ bookId, bookName: `Buku ${bookId}`, qty, qtyReceived: qty }],
  receipts: [{ receivedDate: Timestamp.now(), receivedQty: qty, kodeEkspedisi: code, notes: `[Nomor Freight-In: ${code}] Scan terima`, items: [{ bookId, bookName: `Buku ${bookId}`, qtyReceived: qty }] }],
});
const month = new Date().toISOString().slice(0, 7), today = `${month}-01`;

await test('catat: dokumen, nomor, dan jurnal bayar', async () => {
  await createFreight({ code: ' ax1 ', date: today, kg: 10, cost: 500000 }, []);
  const f = await one('freightIn', 'AX1');
  assert.deepEqual([f.ratePerKg, f.totalHargaPengiriman, f.totalHargaPengirimanNTD, f.docNo.slice(-2)], [50000, 500000, 1000, '01']);
  assert.deepEqual(lines(await one('journalEntries', f.journalId)), [['1120', 100000, 0], ['1102', 0, 100000]]);
  await assert.rejects(createFreight({ code: 'AX1', date: today, kg: 1, cost: 1 }, []), /sudah tercatat/);
});
await test('jurnalkan: belum ada buku ditolak, lalu buku di gudang dan yang dikemas masuk 1201', async () => {
  await assert.rejects(postCapital((await view('AX1')).rec, await all('purchaseOrders'), false), /Belum ada buku/);
  await receive('p1', 'a', 10, 'AX1');
  await stock('a', 6);
  await setDoc(doc(db, 'salesOrders', 's1'), { status: 'packed', items: [{ bookId: 'a', qty: 2 }] });
  const v = await view('AX1');
  assert.equal(v.stage, 'siap');
  const plan = await previewCapital(v.rec, await all('purchaseOrders'), false);
  assert.deepEqual([plan.onHand, plan.sold], [8, 2]);
  const id = await postCapital(v.rec, await all('purchaseOrders'), false);
  const j = await one('journalEntries', id);
  assert.deepEqual(lines(j), [['1201', 80000, 0], ['5100', 20000, 0], ['1120', 0, 100000]]);
  assert.deepEqual(lines(j), plan.lines.map((l) => [l.accountCode, l.debit, l.credit]), 'pratinjau = yang tersimpan');
  await assert.rejects(postCapital(v.rec, await all('purchaseOrders'), false), /sudah dijurnal/);
});
await test('jurnal ulang: jurnal lama diganti dalam satu langkah', async () => {
  await deleteDoc(doc(db, 'salesOrders', 's1'));
  await stock('a', 4); // 4 dari 8 buku a terjual sesudah dijurnal
  await receive('p2', 'b', 10, 'AX1');
  await stock('b', 10);
  const v = await view('AX1'), oldId = v.capId;
  assert.deepEqual([v.redo, v.extra], [true, 10]);
  const id = await postCapital(v.rec, await all('purchaseOrders'), true);
  assert.equal(await one('journalEntries', oldId), undefined);
  const j = await one('journalEntries', id), next = await view('AX1');
  // a: 4 di gudang x 5000 + 4 yang sudah membawa 10000 ke HPP; b: 10 x 5000
  assert.deepEqual(lines(j), [['1201', 4 * 5000 + 4 * 10000 + 50000, 0], ['5100', 0, 10000], ['1120', 0, 100000]]);
  assert.deepEqual([next.redo, next.capId, next.qty], [false, id, 20]);
  await assert.rejects(postCapital(v.rec, await all('purchaseOrders'), true), /baru saja berubah/);
});
await test('ubah: nomor berganti, PO dan kedua jurnal ikut', async () => {
  const v = await view('AX1');
  await editFreight(v.rec, { code: 'AX2', date: today, kg: 20, cost: 1000000 }, await all('purchaseOrders'), await all('journalEntries'));
  assert.equal(await one('freightIn', 'AX1'), undefined);
  const next = await view('AX2');
  assert.deepEqual([next.pos.length, next.stage, next.redo, next.idr], [2, 'done', false, 1000000]);
  assert.deepEqual(lines(await one('journalEntries', next.payId)), [['1120', 200000, 0], ['1102', 0, 200000]]);
  const cap = await one('journalEntries', next.capId);
  assert.equal(cap.lines.reduce((n: number, l: any) => n + l.debit - l.credit, 0), 0);
  assert.equal(cap.lines.at(-1).credit, 200000);
  assert.equal((await one('purchaseOrders', 'p1')).receipts[0].kodeEkspedisi, 'AX2');
});
await test('periode tertutup: batal, lepas, ubah, dan jurnal ulang ditolak', async () => {
  await setDoc(doc(db, 'periodClosings', month), { status: 'Ditutup' });
  const { rec } = await view('AX2');
  await assert.rejects(cancelCapital(rec), /sudah ditutup/);
  await assert.rejects(unlinkPo(rec, 'p1'), /sudah ditutup/);
  await assert.rejects(postCapital(rec, await all('purchaseOrders'), true), /sudah ditutup/);
  await assert.rejects(editFreight(rec, { code: 'AX2', date: today, kg: 1, cost: 1 }, await all('purchaseOrders'), await all('journalEntries')), /sudah ditutup/);
  await assert.rejects(createFreight({ code: 'AX9', date: today, kg: 1, cost: 1 }, []), /sudah ditutup/);
  await deleteDoc(doc(db, 'periodClosings', month));
});
await test('batalkan, jurnalkan lagi, lepas PO: jurnal modal hilang dan kode dilepas dari catatan', async () => {
  const first = await view('AX2');
  await cancelCapital(first.rec);
  assert.equal(await one('journalEntries', first.capId), undefined);
  assert.equal((await view('AX2')).stage, 'siap');
  const id = await postCapital((await view('AX2')).rec, await all('purchaseOrders'), false);
  // Catatan penerimaan memakai kode baru supaya pelepasannya ikut teruji
  const p2 = await one('purchaseOrders', 'p2');
  await setDoc(doc(db, 'purchaseOrders', 'p2'), { ...p2, receipts: [{ ...p2.receipts[0], notes: '[Nomor Freight-In: AX2] Scan terima' }] });
  await unlinkPo((await view('AX2')).rec, 'p2');
  assert.equal(await one('journalEntries', id), undefined);
  const r = (await one('purchaseOrders', 'p2')).receipts[0], v = await view('AX2');
  assert.deepEqual([r.kodeEkspedisi, r.notes], [undefined, 'Scan terima']);
  assert.deepEqual([v.pos.map((p) => p.id), v.stage], [['p1'], 'siap']);
});
await test('hapus: dokumen dan jurnal bayarnya hilang', async () => {
  await unlinkPo((await view('AX2')).rec, 'p1');
  const v = await view('AX2');
  await deleteFreight(v.rec);
  assert.deepEqual([(await all('freightIn')).length, (await all('journalEntries')).length], [0, 0]);
});
await test('dua kiriman dijurnal bersamaan: buku sisa hanya menanggung ongkir kirimannya sendiri', async () => {
  await createFreight({ code: 'BX1', date: today, kg: 1, cost: 10000 }, []);
  await createFreight({ code: 'BX2', date: today, kg: 1, cost: 20000 }, await all('freightIn'));
  await receive('q1', 'c', 1, 'BX1');
  await receive('q2', 'c', 1, 'BX2');
  const old = await one('purchaseOrders', 'q1');
  await setDoc(doc(db, 'purchaseOrders', 'q1'), { ...old, receipts: [{ ...old.receipts[0], receivedDate: Timestamp.fromMillis(Date.now() - 7 * 864e5) }] });
  await stock('c', 1); // buku dari BX1 sudah dikirim
  for (const [code, want] of [['BX1', [['5100', 2000, 0], ['1120', 0, 2000]]], ['BX2', [['1201', 4000, 0], ['1120', 0, 4000]]]] as const) {
    const id = await postCapital((await view(code)).rec, await all('purchaseOrders'), false);
    assert.deepEqual(lines(await one('journalEntries', id)), want, code);
  }
});

console.log(failed ? `\n${failed} gagal` : '\nSemua lulus');
process.exit(failed ? 1 : 0);
