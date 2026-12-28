// Uji sambungan Claude Duet (src/server/duet.ts) lewat HTTP di Firestore Emulator, dan bandingkan hasil simpannya dengan saveBeban milik layar ERP.
//   firebase emulators:start --only firestore --project demo-kbi-test --config <config dengan port 8188>, lalu di terminal lain:
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8188 FIRESTORE_TEST_PORT=8188 TZ=UTC node --import tsx --import ./scripts/emulator/stub/register.mjs scripts/emulator/test-duet.ts
// TZ=UTC meniru server Google.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';

if (!/^127\.0\.0\.1:(?!8080$)\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || '')) throw new Error('Bukan emulator uji');
const KEY = crypto.randomBytes(32).toString('hex');
process.env.DUET_API_KEY = KEY;

const { default: express } = await import('express');
const { collection, doc, getDoc, getDocs } = await import('firebase/firestore');
const { db: clientDb } = await import('../../src/lib/firebase');
const { saveBeban } = await import('../../src/lib/expense-posting');
const { duetApp } = await import('../../src/server/duet');
const { getDb, Timestamp } = await import('../../src/server/firestore-admin');
const db = getDb();

let failed = 0;
const test = async (name: string, fn: () => Promise<void>) => {
  try { await fn(); console.log(`✓ ${name}`); } catch (e: any) { failed++; console.log(`✗ ${name}\n  ${e.stack || e.message}`); }
};
const all = async (name: string): Promise<any[]> => (await db.collection(name).get()).docs.map((d) => ({ ...d.data(), id: d.id }));

const app = express();
app.use(express.json(), duetApp);
const server = app.listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const URL_ = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/duet/mcp`;
const post = (body: any, auth = `Bearer ${KEY}`, method = 'POST') => fetch(URL_, { method, headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: auth } : {}) }, ...(method === 'POST' ? { body: JSON.stringify(body) } : {}) });
const rpc = async (method: string, params?: any) => (await post({ jsonrpc: '2.0', id: 1, method, params })).json() as any;
const call = async (name: string, args: any = {}) => { const r = (await rpc('tools/call', { name, arguments: args })).result; return { text: r.content[0].text as string, error: !!r.isError }; };
const draftId = (text: string) => text.match(/draft_id: (\S+)/)![1];
const rejects = async (name: string, args: any, re: RegExp) => { const r = await call(name, args); assert.ok(r.error, `harus ditolak: ${r.text}`); assert.match(r.text, re); };

const taipei = (ms = Date.now()) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' });
const today = taipei(), ym = today.slice(0, 7), prev = taipei(Date.parse(`${ym}-01T12:00:00Z`) - 86_400_000 * 3), prevYm = prev.slice(0, 7);
const net = { keterangan: 'Internet kantor', kategori: 'admin', mata_uang: 'NTD', jumlah: 599 };

await db.doc('coa/a').set({ code: '5500', name: 'Beban Lain-lain', systemKey: 'beban_kerugian_pembelian' });
await db.doc('coa/b').set({ code: '1101', name: 'Cash: NTD', systemKey: 'cash_ntd' });
await db.doc('coa/c').set({ code: '1102', name: 'Cash: Rupiah', systemKey: 'cash_idr' });
await db.doc('settings/expenses').set({ monthly: [{ id: 'm1', what: 'Internet Kantor', kind: 'admin', kas: 'ntd', amount: 599, day: 1 }], noAds: [] });
await db.doc('periodClosings/2025-01').set({ status: 'Ditutup' });
await db.doc(`fxRates/${ym}`).set({ rateIdrPerNtd: 500 });

await test('kunci: tanpa kunci, salah, dan kunci server kosong ditolak', async () => {
  const ping = { jsonrpc: '2.0', id: 1, method: 'ping' };
  for (const auth of ['', 'Bearer salah', KEY, `Bearer ${KEY}x`]) assert.equal((await post(ping, auth)).status, 401);
  process.env.DUET_API_KEY = '';
  assert.equal((await post(ping, 'Bearer ')).status, 401);
  process.env.DUET_API_KEY = KEY;
  assert.equal((await post(ping)).status, 200);
  assert.equal((await post(null, undefined, 'GET')).status, 405);
});

await test('protokol: initialize, daftar alat, notifikasi, permintaan rusak', async () => {
  assert.equal((await rpc('initialize', { protocolVersion: '2025-06-18' })).result.protocolVersion, '2025-06-18');
  assert.equal((await rpc('initialize', { protocolVersion: '1999-01-01' })).result.protocolVersion, '2025-11-25');
  const { tools } = (await rpc('tools/list')).result;
  assert.deepEqual(tools.map((t: any) => [t.name, t.annotations.readOnlyHint, t.annotations.destructiveHint, 'run' in t]), [['cek_belum_diisi', true, undefined, false], ['siapkan_beban', false, false, false], ['simpan_beban', false, true, false]]);
  assert.equal((await post({ jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);
  assert.equal((await rpc('tools/call', { name: 'hapus_semua' })).error.code, -32602);
  assert.equal((await rpc('resources/list')).error.code, -32601);
  assert.equal((await (await post({ halo: 1 })).json() as any).error.code, -32600);
});

await test('draft saja tidak mengubah pembukuan', async () => {
  const r = await call('siapkan_beban', net);
  assert.ok(!r.error, r.text); assert.match(r.text, /belum masuk pembukuan/); assert.match(r.text, /NT\$ 599/); assert.match(r.text, new RegExp(today));
  assert.deepEqual([(await all('bebanLainnya')).length, (await all('journalEntries')).length], [0, 0]);
});

await test('simpan NT$ dan Rupiah: dokumennya sama dengan yang dibuat layar ERP', async () => {
  const cases = [
    [{ ...net }, { what: 'Internet kantor', kind: 'admin', kas: 'ntd', amount: 599, rate: 0, monthlyId: 'm1' }],
    [{ keterangan: 'Listrik gudang', kategori: 'lain', mata_uang: 'NTD', jumlah: 120.5 }, { what: 'Listrik gudang', kind: 'lain', kas: 'ntd', amount: 120.5, rate: 0 }],
    [{ keterangan: 'Sumbangan panti', kategori: 'csr', mata_uang: 'IDR', jumlah: 333333 }, { what: 'Sumbangan panti', kind: 'csr', kas: 'idr', amount: 333333, rate: 500 }],
  ] as const;
  for (const [mine, theirs] of cases) {
    const s = await call('simpan_beban', { draft_id: draftId((await call('siapkan_beban', mine)).text) });
    assert.ok(!s.error, s.text); assert.match(s.text, /^Tersimpan/);
    const refId = await saveBeban({ date: today, ...theirs } as any);
    const uiBeban = (await getDoc(doc(clientDb, 'bebanLainnya', refId))).data() as any, uiJournal = (await getDoc(doc(clientDb, 'journalEntries', uiBeban.journalId))).data() as any;
    const { id: _id, createdVia, ...b } = (await all('bebanLainnya')).find((x) => x.keterangan === theirs.what)!, j = (await db.doc(`journalEntries/${b.journalId}`).get()).data()!;
    assert.equal(createdVia, 'claude_duet'); assert.equal(j.refId, _id);
    const plain = (x: any) => { const { createdAt: _c, updatedAt: _u, journalId: _j, id: _i, refId: _r, createdVia: _v, ...rest } = x; return { ...rest, ...(rest.date ? { date: rest.date.toMillis() } : {}) }; };
    assert.deepEqual(plain(b), plain(uiBeban)); assert.deepEqual(plain(j), plain(uiJournal));
    assert.match(b.journalId, /^JU\d{10}$/); assert.equal(b.journalId.slice(2, 8), today.slice(2).replace(/-/g, ''));
    assert.equal(j.lines.reduce((n: number, l: any) => n + l.debit - l.credit, 0), 0);
  }
  assert.equal((await all('userActivities')).filter((a) => a.userDisplayName === 'Claude Duet').length, 3);
});

await test('disimpan berkali-kali sekaligus: hanya satu jurnal', async () => {
  const before = (await all('journalEntries')).length, id = draftId((await call('siapkan_beban', { ...net, keterangan: 'Air minum', jumlah: 77 })).text);
  const rs = await Promise.all(Array.from({ length: 6 }, () => call('simpan_beban', { draft_id: id })));
  assert.equal(rs.filter((r) => /^Tersimpan/.test(r.text)).length, 1, JSON.stringify(rs));
  assert.match((await call('simpan_beban', { draft_id: id })).text, /sudah pernah disimpan/);
  assert.deepEqual([(await all('journalEntries')).length, (await all('bebanLainnya')).filter((b) => b.keterangan === 'Air minum').length], [before + 1, 1]);
});

await test('peringatan kalau mungkin sudah dicatat', async () => {
  assert.match((await call('siapkan_beban', net)).text, /PERINGATAN/);
  assert.match((await call('siapkan_beban', { ...net, keterangan: 'Lain nama' })).text, /PERINGATAN/);
  assert.doesNotMatch((await call('siapkan_beban', { ...net, keterangan: 'Parkir', jumlah: 40 })).text, /PERINGATAN/);
});

await test('yang harus ditolak', async () => {
  const before = (await all('journalEntries')).length;
  await rejects('siapkan_beban', { ...net, tanggal: '2025-01-10' }, /sudah ditutup/);
  await rejects('siapkan_beban', { ...net, tanggal: taipei(Date.now() + 2 * 86_400_000) }, /belum lewat/);
  await rejects('siapkan_beban', { ...net, tanggal: '2026-02-31' }, /Tanggal tidak benar/);
  await rejects('siapkan_beban', { ...net, mata_uang: undefined }, /Mata uang/);
  for (const jumlah of [0, -5, 'abc', undefined, 1.005, Infinity]) assert.ok((await call('siapkan_beban', { ...net, jumlah })).error, String(jumlah));
  await rejects('siapkan_beban', { ...net, mata_uang: 'IDR', jumlah: 100.5 }, /bulat/);
  await rejects('siapkan_beban', { ...net, mata_uang: 'IDR', jumlah: 50000, kurs: 0.002 }, /Kurs tidak wajar/);
  await rejects('siapkan_beban', { ...net, kategori: 'piutang' }, /Kategori/);
  for (const [keterangan, menu] of [['Iklan FB', /Iklan/], ['Gaji Desember', /Gaji/], ['ongkir order', /Ongkir/], ['Freight JNT', /Freight In/], ['Bayar cicilan', /Utang/]] as const) await rejects('siapkan_beban', { ...net, keterangan }, menu);
  await rejects('simpan_beban', { draft_id: crypto.randomUUID() }, /tidak ditemukan/);
  await rejects('simpan_beban', { draft_id: '../settings/line' }, /tidak benar/);
  assert.equal((await all('journalEntries')).length, before);
});

await test('draft basi, dan bulan yang ditutup sesudah draft dibuat', async () => {
  const before = (await all('journalEntries')).length;
  const old = draftId((await call('siapkan_beban', { ...net, keterangan: 'Basi' })).text);
  await db.doc(`duetDrafts/${old}`).update({ createdAt: Timestamp.fromMillis(Date.now() - 25 * 3_600_000) });
  await rejects('simpan_beban', { draft_id: old }, /24 jam/);
  const late = draftId((await call('siapkan_beban', { ...net, keterangan: 'Bulan lalu', tanggal: prev })).text);
  await db.doc(`periodClosings/${prevYm}`).set({ status: 'Ditutup' });
  await rejects('simpan_beban', { draft_id: late }, /sudah ditutup/);
  await db.doc(`periodClosings/${prevYm}`).delete();
  assert.equal((await all('journalEntries')).length, before);
});

await test('cek isian: sebelum dan sesudah diisi', async () => {
  const noon = (d: string) => Timestamp.fromDate(new Date(`${d}T12:00:00+08:00`));
  await db.doc('payroll/config_karyawan').set({ karyawan: [{ name: 'Sari', cur: 'idr', amount: 4321000, from: prevYm, until: '' }] });
  await db.doc('journalEntries/JUOLD').set({ id: 'JUOLD', date: noon(prev), description: 'x', lines: [] });
  await db.doc('categories/config_type_meta').set({ name: 'Meta Ads' });
  await db.doc('adsPurchases/ad0').set({ date: prev, platform: 'Meta Ads', currency: 'NTD', amount: 100, amountNTD: 10000 });
  // Tengah malam tanggal 1 di Taiwan masih bulan lalu menurut UTC
  await db.doc('salesOrders/s1').set({ orderCode: 'S1', orderType: 'Meta Ads', status: 'shipped', isDraft: false, orderDate: Timestamp.fromDate(new Date(`${ym}-01T00:30:00+08:00`)), items: [], totalPrice: 0 });
  await db.doc('bankReconciliations/r1').set({ accountCode: '1101', currency: 'NTD', reconciliationDate: today, bankStatementBalance: 1, bookBalance: 1 });
  const { text, error } = await call('cek_belum_diisi');
  assert.ok(!error, text);
  const has = (re: RegExp) => assert.match(text, re);
  has(/\[BELUM\] Iklan.*ada 1 order/); has(/\[SELESAI\] Beban rutin Internet Kantor/); has(/\[BELUM\] Gaji/); has(/\[SELESAI\] Cocokkan saldo Kas NTD/); has(/\[BELUM\] Cocokkan saldo Kas Rupiah/); has(/\[BELUM\] Tutup Periode/);
  assert.doesNotMatch(text, /4[.,]?321|Sari/, 'nama dan nominal gaji tidak boleh keluar');
  assert.match((await call('cek_belum_diisi', { bulan: prevYm })).text, /\[SELESAI\] Iklan[\s\S]*\[BELUM\] Beban rutin Internet Kantor/);
  await db.doc('settings/expenses').set({ noAds: [ym] }, { merge: true });
  assert.match((await call('cek_belum_diisi')).text, /\[SELESAI\] Iklan.*tidak beriklan/);
  await rejects('cek_belum_diisi', { bulan: '2099-01' }, /belum berjalan/);
  await rejects('cek_belum_diisi', { bulan: 'Desember' }, /YYYY-MM/);
});

server.close();
console.log(failed ? `\n${failed} gagal` : '\nSemua lolos');
process.exit(failed ? 1 : 0);
