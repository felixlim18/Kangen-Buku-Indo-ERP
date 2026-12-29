// Uji sambungan Claude Duet (src/server/duet*.ts) lewat HTTP di Firestore Emulator, dan bandingkan hasil simpannya dengan yang dibuat layar ERP
// (saveBeban, saveAd, paySalary, payOngkir, saveEquity, dan pasangan ubah/batalnya).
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
const { collection, doc, getDoc, getDocs, setDoc } = await import('firebase/firestore');
const { db: clientDb } = await import('../../src/lib/firebase');
const { cancelOngkir, deleteAd, deleteBeban, payOngkir, saveAd, saveBeban } = await import('../../src/lib/expense-posting');
const { cancelSalary, deleteEquity, paySalary, saveEquity } = await import('../../src/lib/accounting-posting');
const { ongkirOpen, ongkirPayments } = await import('../../src/lib/expense-list');
const { records, staffList } = await import('../../src/lib/payroll');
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
/** Tanpa nomor dan waktu simpan, yang memang selalu berbeda */
const plain = (x: any) => {
  const { createdAt: _c, updatedAt: _u, journalId: _j, id: _i, refId: _r, createdVia: _v, payId: _p, ...rest } = x;
  return Object.fromEntries(Object.entries(rest).map(([k, v]: any) => [k, v?.toMillis ? v.toMillis() : v]));
};
const uiAll = async (name: string): Promise<any[]> => (await getDocs(collection(clientDb, name))).docs.map((d) => ({ ...(d.data() as any), id: d.id }));
/** Data awal yang sama di ERP uji (Duet) dan di database milik layar */
const both = async (path: string, make: (T: any) => any) => { const { Timestamp: UiTime } = await import('firebase/firestore'); await db.doc(path).set(make(Timestamp)); await setDoc(doc(clientDb, path), make(UiTime)); };
const save = async (tool: string, args: any) => { const d = await call(tool, args); assert.ok(!d.error, d.text); const r = await call('simpan_draft', { draft_id: draftId(d.text) }); assert.ok(!r.error, r.text); assert.match(r.text, /^(Tersimpan|Diubah|Dibatalkan): /); return { draft: d.text, saved: r.text }; };
const balanced = async () => { for (const j of await all('journalEntries')) assert.equal((j.lines || []).reduce((n: number, l: any) => n + l.debit - l.credit, 0), 0, j.id); };
const net = { keterangan: 'Internet kantor', kategori: 'admin', mata_uang: 'NTD', jumlah: 599 };

await db.doc('coa/a').set({ code: '5500', name: 'Beban Lain-lain', systemKey: 'beban_kerugian_pembelian' });
await db.doc('coa/b').set({ code: '1101', name: 'Cash: NTD', systemKey: 'cash_ntd' });
await db.doc('coa/c').set({ code: '1102', name: 'Cash: Rupiah', systemKey: 'cash_idr' });
await db.doc('settings/expenses').set({ monthly: [{ id: 'm1', what: 'Internet Kantor', kind: 'admin', kas: 'ntd', amount: 599, day: 1 }], noAds: [] });
await db.doc('periodClosings/2025-01').set({ status: 'Ditutup' });
for (const [k, code, name] of [['d', '5300', 'Beban Iklan'], ['e', '5230', 'Beban Ongkos Kirim'], ['f', '5120', 'Beban Gaji']]) await db.doc(`coa/${k}`).set({ code, name });
await both(`fxRates/${ym}`, () => ({ rateIdrPerNtd: 500 }));
await both('categories/config_type_meta', () => ({ name: 'Meta Ads' }));
await both('categories/config_type_lama', () => ({ name: 'Lama', hidden: true }));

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
  const draft = [false, false, false], read = [true, undefined, false];
  assert.deepEqual(tools.map((t: any) => [t.name, t.annotations.readOnlyHint, t.annotations.destructiveHint, 'run' in t]), [['lihat_erp', ...read], ['cek_belum_diisi', ...read], ['daftar_ongkir', ...read], ['siapkan_beban', ...draft], ['siapkan_iklan', ...draft], ['siapkan_gaji', ...draft], ['siapkan_ongkir', ...draft], ['siapkan_modal', ...draft], ['siapkan_utang', ...draft], ['siapkan_transfer', ...draft], ['siapkan_pindah_kas', ...draft], ['siapkan_cocokkan_saldo', ...draft], ['daftar_catatan', ...read], ['siapkan_ubah', ...draft], ['siapkan_batal', ...draft], ['simpan_draft', false, true, false]]);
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
    const s = await call('simpan_draft', { draft_id: draftId((await call('siapkan_beban', mine)).text) });
    assert.ok(!s.error, s.text); assert.match(s.text, /^Tersimpan/);
    const refId = await saveBeban({ date: today, ...theirs } as any);
    const uiBeban = (await getDoc(doc(clientDb, 'bebanLainnya', refId))).data() as any, uiJournal = (await getDoc(doc(clientDb, 'journalEntries', uiBeban.journalId))).data() as any;
    const { id: _id, createdVia, ...b } = (await all('bebanLainnya')).find((x) => x.keterangan === theirs.what)!, j = (await db.doc(`journalEntries/${b.journalId}`).get()).data()!;
    assert.equal(createdVia, 'claude_duet'); assert.equal(j.refId, _id);
    assert.deepEqual(plain(b), plain(uiBeban)); assert.deepEqual(plain(j), plain(uiJournal));
    assert.match(b.journalId, /^JU\d{10}$/); assert.equal(b.journalId.slice(2, 8), today.slice(2).replace(/-/g, ''));
    assert.equal(j.lines.reduce((n: number, l: any) => n + l.debit - l.credit, 0), 0);
  }
  assert.equal((await all('userActivities')).filter((a) => a.userDisplayName === 'Claude Duet').length, 3);
});

await test('disimpan berkali-kali sekaligus: hanya satu jurnal', async () => {
  const before = (await all('journalEntries')).length, id = draftId((await call('siapkan_beban', { ...net, keterangan: 'Air minum', jumlah: 77 })).text);
  const rs = await Promise.all(Array.from({ length: 6 }, () => call('simpan_draft', { draft_id: id })));
  assert.equal(rs.filter((r) => /^Tersimpan/.test(r.text)).length, 1, JSON.stringify(rs));
  assert.match((await call('simpan_draft', { draft_id: id })).text, /sudah pernah disimpan/);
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
  for (const [keterangan, menu] of [['Iklan FB', /siapkan_iklan/], ['Gaji Desember', /siapkan_gaji/], ['ongkir order', /siapkan_ongkir/], ['Freight JNT', /Freight In/], ['Bayar cicilan', /siapkan_utang/], ['Prive Felix', /siapkan_modal/]] as const) await rejects('siapkan_beban', { ...net, keterangan }, menu);
  await rejects('simpan_draft', { draft_id: crypto.randomUUID() }, /tidak ditemukan/);
  await rejects('simpan_draft', { draft_id: '../settings/line' }, /tidak benar/);
  assert.equal((await all('journalEntries')).length, before);
});

await test('draft basi, dan bulan yang ditutup sesudah draft dibuat', async () => {
  const before = (await all('journalEntries')).length;
  const old = draftId((await call('siapkan_beban', { ...net, keterangan: 'Basi' })).text);
  await db.doc(`duetDrafts/${old}`).update({ createdAt: Timestamp.fromMillis(Date.now() - 25 * 3_600_000) });
  await rejects('simpan_draft', { draft_id: old }, /24 jam/);
  const late = draftId((await call('siapkan_beban', { ...net, keterangan: 'Bulan lalu', tanggal: prev })).text);
  await db.doc(`periodClosings/${prevYm}`).set({ status: 'Ditutup' });
  await rejects('simpan_draft', { draft_id: late }, /sudah ditutup/);
  await db.doc(`periodClosings/${prevYm}`).delete();
  assert.equal((await all('journalEntries')).length, before);
});

await test('iklan: NT$ dan Rupiah sama dengan layar ERP, sumber harus terdaftar', async () => {
  const cases = [[{ sumber: 'meta ads', mata_uang: 'NTD', jumlah: 3000.5, catatan: 'Top up' }, { note: 'Top up', kas: 'ntd', amount: 3000.5, rate: 0 }], [{ sumber: 'Meta Ads', mata_uang: 'IDR', jumlah: 777777 }, { note: '', kas: 'idr', amount: 777777, rate: 500 }]] as const;
  for (const [mine, theirs] of cases) {
    await save('siapkan_iklan', mine);
    const ui = (await getDoc(doc(clientDb, 'adsPurchases', await saveAd({ date: today, platform: 'Meta Ads', ...theirs } as any)))).data() as any;
    const a = (await all('adsPurchases')).find((x) => x.amount === theirs.amount)!, j = (await db.doc(`journalEntries/${a.journalId}`).get()).data()!, uj = (await getDoc(doc(clientDb, 'journalEntries', ui.journalId))).data();
    assert.deepEqual(plain(a), plain(ui)); assert.deepEqual(plain(j), plain(uj)); assert.equal(j.refId, a.id); assert.match(a.docNo, /^AD\d{8}$/);
  }
  assert.match((await call('siapkan_iklan', cases[1][0])).text, /PERINGATAN/);
  await rejects('siapkan_iklan', { sumber: 'TikTok', mata_uang: 'NTD', jumlah: 1 }, /salah satu dari: Meta Ads\./);
  await rejects('siapkan_iklan', { sumber: 'Lama', mata_uang: 'NTD', jumlah: 1 }, /salah satu dari/);
  await rejects('siapkan_iklan', { sumber: 'Meta Ads', mata_uang: 'NTD', jumlah: 1, tanggal: '2025-01-05' }, /sudah ditutup/);
});

await test('gaji: sama dengan layar ERP, nominal tidak keluar, tidak bisa dobel', async () => {
  const karyawan = [{ name: 'Sari Dewi', cur: 'idr', amount: 4321000, from: prevYm, until: '' }, { name: 'Lin', cur: 'ntd', amount: 8765, from: prevYm, until: '' }];
  await both('payroll/config_karyawan', () => ({ karyawan }));
  const said: string[] = [], staff = staffList([{ id: 'config_karyawan', karyawan }]);
  // Bulan lalu dari Rupiah, bulan ini dari NT$: keempat gabungan mata uang gaji dan kas
  for (const [bulan, dibayar_dari, kas] of [[prevYm, 'IDR', 'idr'], [ym, 'NTD', 'ntd']] as const) {
    const r = await save('siapkan_gaji', { bulan, dibayar_dari }); said.push(r.draft, r.saved);
    await paySalary(staff.map((s) => ({ staff: s, ym: bulan })), kas, today);
    for (const s of ['sari-dewi', 'lin']) {
      const id = `gaji_${bulan}_${s}`, a = (await db.doc(`payroll/${id}`).get()).data()!, ui = (await getDoc(doc(clientDb, 'payroll', id))).data() as any;
      assert.deepEqual(plain(a), plain(ui)); assert.equal(a.id, id);
      const j = (await db.doc(`journalEntries/${a.journalId}`).get()).data()!, uj = (await getDoc(doc(clientDb, 'journalEntries', ui.journalId))).data();
      assert.deepEqual(plain(j), plain(uj)); assert.equal(j.refId, id);
    }
    await rejects('siapkan_gaji', { bulan, dibayar_dari }, /Tidak ada gaji .* belum dicatat/);
  }
  assert.doesNotMatch(said.join('\n'), /4[.,]?321|8[.,]?765|8[.,]?642|17[.,]?53|Sari|\bLin\b/, 'nama dan nominal gaji tidak boleh keluar');
  await rejects('siapkan_gaji', { bulan: ym, dibayar_dari: 'IDR', karyawan: ['Orang Lain'] }, /tidak ada di daftar karyawan/);
  await rejects('siapkan_gaji', { dibayar_dari: 'IDR' }, /Isi bulan/); await rejects('siapkan_gaji', { bulan: '2099-01', dibayar_dari: 'IDR' }, /belum bisa/); await rejects('siapkan_gaji', { bulan: ym }, /Mata uang/);
});

await test('gaji: satu orang saja, dan draft gugur kalau gajinya diubah', async () => {
  await db.doc('payroll/config_karyawan').update({ karyawan: [{ name: 'A', cur: 'ntd', amount: 100, from: ym, until: '' }, { name: 'B', cur: 'ntd', amount: 200, from: ym, until: '' }] });
  const a = await save('siapkan_gaji', { bulan: ym, dibayar_dari: 'NTD', karyawan: ['a'] });
  assert.match(a.draft, /Untuk: A\n/); assert.equal((await db.doc(`payroll/gaji_${ym}_b`).get()).exists, false);
  const old = await call('siapkan_gaji', { bulan: ym, dibayar_dari: 'NTD' }), twice = await call('siapkan_gaji', { bulan: ym, dibayar_dari: 'NTD' });
  await db.doc('payroll/config_karyawan').update({ karyawan: [{ name: 'B', cur: 'ntd', amount: 250, from: ym, until: '' }] });
  await rejects('simpan_draft', { draft_id: draftId(old.text) }, /berubah/);
  await db.doc('payroll/config_karyawan').update({ karyawan: [{ name: 'B', cur: 'ntd', amount: 200, from: ym, until: '' }] });
  // Dua draft berbeda untuk gaji yang sama, disimpan bersamaan
  const rs = await Promise.all([old, twice].map((d) => call('simpan_draft', { draft_id: draftId(d.text) })));
  assert.deepEqual(rs.map((r) => r.error).sort(), [false, true], JSON.stringify(rs));
  assert.equal((await all('journalEntries')).filter((j) => /^Gaji B /.test(j.description)).length, 1);
});

await test('ongkir: sama dengan layar ERP, order lain dan yang sudah dibayar ditolak', async () => {
  const order = (id: string, x: any = {}) => both(`salesOrders/${id}`, (T) => ({ orderCode: `S2612280${id.slice(-2)}`, status: 'shipped', paymentMethod: 'Transfer', shippedAt: T.fromMillis(1_798_000_000_000), customerName: 'Rahasia Pembeli', pickupLogistics: 'FamilyMart', items: [], totalPrice: 100, ...x }));
  await both('settings/ongkir_platform_config', () => ({ platforms: { x: { enabledAt: '2026-01-01T00:00:00.000Z' } } }));
  await Promise.all([order('so01'), order('so02'), order('so03'), order('so04'), order('so05', { paymentMethod: 'COD' })]);
  await both('ongkosKirim/ok_auto_so02', () => ({ id: 'ok_auto_so02', docNo: 'OKLAMA', soId: 'so02', status: 'Belum Dibayar', isAuto: true, nominal: 0 }));
  const list = (await call('daftar_ongkir')).text;
  assert.match(list, /^4 order/); assert.match(list, /#S261228001/); assert.doesNotMatch(list, /S261228005|Rahasia/);
  const ui = async () => ongkirOpen(await uiAll('salesOrders') as any, await uiAll('ongkosKirim'), 0), pick = (rows: any[], code: string) => rows.find((r) => r.code === code)!;
  // Dari NT$, satu tanpa ongkir
  await save('siapkan_ongkir', { dibayar_dari: 'NTD', order: [{ kode: 'S261228001', jumlah_ntd: 60 }, { kode: '#s261228002', jumlah_ntd: 0 }] });
  let rows = await ui(); await payOngkir([{ row: pick(rows, '#S261228001'), cents: 6000 }, { row: pick(rows, '#S261228002'), cents: 0 }], { date: today, kas: 'ntd', rate: 0 });
  // Dari Rupiah
  await save('siapkan_ongkir', { dibayar_dari: 'IDR', order: [{ kode: 'S261228003', jumlah_ntd: 65.5 }] });
  rows = await ui(); await payOngkir([{ row: pick(rows, '#S261228003'), cents: 6550 }], { date: today, kas: 'idr', rate: 500 });
  const theirs = await uiAll('ongkosKirim'), mine = await all('ongkosKirim');
  assert.equal(mine.length, 3);
  for (const a of mine) {
    const b = theirs.find((x) => x.id === a.id)!; assert.deepEqual(plain(a), plain(b)); assert.equal(a.payId, b.payId);
    const j = (await db.doc(`journalEntries/${a.journalId}`).get()).data()!, uj = (await getDoc(doc(clientDb, 'journalEntries', b.journalId))).data();
    assert.deepEqual(plain(j), plain(uj)); assert.equal(j.refId, a.payId);
  }
  assert.match((await call('daftar_ongkir')).text, /^1 order/);
  // Semua tanpa ongkir: ditandai selesai tanpa jurnal
  const before = (await all('journalEntries')).length, last = { dibayar_dari: 'NTD', order: [{ kode: 'S261228004', jumlah_ntd: 0 }] }, stale = await call('siapkan_ongkir', { ...last, order: [{ kode: 'S261228004', jumlah_ntd: 60 }] });
  await save('siapkan_ongkir', last);
  await rejects('simpan_draft', { draft_id: draftId(stale.text) }, /sudah dibayar/);
  assert.equal((await all('journalEntries')).length, before);
  assert.match((await call('daftar_ongkir')).text, /Tidak ada/);
  await rejects('siapkan_ongkir', { dibayar_dari: 'NTD', order: [{ kode: 'S261228001', jumlah_ntd: 60 }] }, /tidak ada di daftar/); await rejects('siapkan_ongkir', { dibayar_dari: 'NTD', order: [{ kode: 'S261228005', jumlah_ntd: 60 }] }, /tidak ada di daftar/);
  await order('so06');
  for (const jumlah_ntd of [undefined, null, -1, '60', 1.005]) await rejects('siapkan_ongkir', { dibayar_dari: 'NTD', order: [{ kode: 'S261228006', jumlah_ntd }] }, /harus angka/);
  await rejects('siapkan_ongkir', { dibayar_dari: 'NTD', order: [{ kode: 'S261228006', jumlah_ntd: 60 }, { kode: '#S261228006', jumlah_ntd: 60 }] }, /dua kali/); await rejects('siapkan_ongkir', { dibayar_dari: 'NTD', order: [] }, /kode order/);
});

const JU = (t: string) => t.match(/JU\d+/)![0], uiDoc = async (path: string) => (await getDoc(doc(clientDb, path))).data() as any, get = async (path: string) => (await db.doc(path).get()).data() as any;
/** Semua yang masuk pembukuan, untuk memastikan yang ditolak benar-benar tidak mengubah apa pun */
const books = async () => { const out: any = {}; for (const c of ['bebanLainnya', 'adsPurchases', 'payroll', 'ongkosKirim', 'prive', 'setoranModal', 'coa', 'journalEntries', 'userActivities']) for (const s of (await db.collection(c).get()).docs) out[s.ref.path] = `${s.updateTime.seconds}.${s.updateTime.nanoseconds}`; return out; };

await test('ubah beban dan iklan: sama dengan layar ERP, yang tidak disebut tetap', async () => {
  const steps: [any, any][] = [
    [{ jumlah: 650 }, { amount: 650 }], [{ keterangan: 'Internet rumah', kategori: 'csr' }, { what: 'Internet rumah', kind: 'csr' }],
    [{ mata_uang: 'IDR', jumlah: 333333 }, { kas: 'idr', amount: 333333, rate: 500 }], [{ jumlah: 444444 }, { amount: 444444 }], [{ kurs: 520 }, { rate: 520 }], [{ tanggal: `${ym}-01` }, { date: `${ym}-01` }], [{ mata_uang: 'NTD', jumlah: 12.5 }, { kas: 'ntd', amount: 12.5, rate: 0 }],
  ];
  const nomor = JU((await save('siapkan_beban', { ...net, keterangan: 'Internet ubah' })).saved), id = (await get(`journalEntries/${nomor}`)).refId;
  let v: any = { date: today, what: 'Internet ubah', kind: 'admin', kas: 'ntd', amount: 599, rate: 0 };
  const uiId = await saveBeban(v), uiJ = (await uiDoc(`bebanLainnya/${uiId}`)).journalId, count = (await all('journalEntries')).length;
  for (const [mine, theirs] of steps) {
    const before = await books(), d = await call('siapkan_ubah', { nomor, ...mine });
    assert.ok(!d.error, d.text); assert.match(d.text, /SEBELUM[\s\S]*SESUDAH/); assert.deepEqual(await books(), before, 'draft belum boleh mengubah');
    const done = await call('simpan_draft', { draft_id: draftId(d.text) }); assert.match(done.text, /^Diubah: .*Sebelumnya/);
    assert.match((await call('simpan_draft', { draft_id: draftId(d.text) })).text, /sudah pernah disimpan/);
    await saveBeban((v = { ...v, ...theirs }), { id: uiId, date: v.date, journalId: uiJ });
    assert.deepEqual(plain(await get(`bebanLainnya/${id}`)), plain(await uiDoc(`bebanLainnya/${uiId}`)), JSON.stringify(mine));
    assert.deepEqual(plain(await get(`journalEntries/${nomor}`)), plain(await uiDoc(`journalEntries/${uiJ}`)), JSON.stringify(mine));
  }
  assert.equal((await all('journalEntries')).length, count);
  const b = await get(`bebanLainnya/${id}`); assert.equal(b.createdVia, 'claude_duet'); assert.ok(b.createdAt && b.updatedAt);

  await db.doc('categories/config_type_shopee').set({ name: 'Shopee Ads' });
  const ad = (await save('siapkan_iklan', { sumber: 'Meta Ads', mata_uang: 'NTD', jumlah: 111, catatan: 'x' })).saved, docNo = ad.match(/AD\d+/)![0], adRow = (await all('adsPurchases')).find((x) => x.docNo === docNo)!;
  const first = { date: today, platform: 'Meta Ads', note: 'x', kas: 'ntd', amount: 111, rate: 0 } as const, uiAd = await saveAd(first), was = await uiDoc(`adsPurchases/${uiAd}`);
  await save('siapkan_ubah', { nomor: docNo, sumber: 'shopee ads', catatan: '', jumlah: 222 });
  await saveAd({ ...first, platform: 'Shopee Ads', note: '', amount: 222 }, { id: uiAd, docNo: was.docNo, date: was.date, journalId: was.journalId });
  const noDoc = (x: any) => ({ ...plain(x), docNo: '', description: String(x.description || '').replace(/^AD\d+/, 'AD') });
  assert.deepEqual(noDoc(await get(`adsPurchases/${adRow.id}`)), noDoc(await uiDoc(`adsPurchases/${uiAd}`)));
  assert.deepEqual(noDoc(await get(`journalEntries/${adRow.journalId}`)), noDoc(await uiDoc(`journalEntries/${was.journalId}`)));
  assert.match((await get(`journalEntries/${adRow.journalId}`)).description, new RegExp(`^${docNo} - Shopee Ads$`));
});

await test('batalkan beban dan iklan: catatan dan jurnalnya hilang, sama dengan layar ERP', async () => {
  for (const [tool, args, col, mk, del] of [
    ['siapkan_beban', { ...net, keterangan: 'Untuk dibatalkan' }, 'bebanLainnya', () => saveBeban({ date: today, what: 'Untuk dibatalkan', kind: 'admin', kas: 'ntd', amount: 599, rate: 0 }), deleteBeban],
    ['siapkan_iklan', { sumber: 'Meta Ads', mata_uang: 'IDR', jumlah: 90909 }, 'adsPurchases', () => saveAd({ date: today, platform: 'Meta Ads', note: '', kas: 'idr', amount: 90909, rate: 500 }), deleteAd],
  ] as const) {
    const before = await books(), uiBefore = [(await uiAll(col)).length, (await uiAll('journalEntries')).length], nomor = JU((await save(tool, args)).saved);
    const id = await mk(); await del({ ...(await uiDoc(`${col}/${id}`)), id });
    const d = await call('siapkan_batal', { nomor }); assert.match(d.text, /DRAFT PEMBATALAN[\s\S]*Akibatnya/);
    const rs = await Promise.all([1, 2, 3].map(() => call('simpan_draft', { draft_id: draftId(d.text) }))); assert.ok(rs.every((r) => !r.error), JSON.stringify(rs)); assert.ok(rs.some((r) => /^Dibatalkan/.test(r.text)));
    const after = await books(), logs = Object.keys(after).filter((k) => !before[k]); assert.equal(logs.length, 2, 'hanya riwayat mencatat dan membatalkan'); assert.ok(logs.every((k) => k.startsWith('userActivities/')));
    assert.deepEqual([(await uiAll(col)).length, (await uiAll('journalEntries')).length], uiBefore);
    await rejects('siapkan_batal', { nomor }, /tidak ditemukan/); await rejects('siapkan_ubah', { nomor, jumlah: 1 }, /tidak ditemukan/);
  }
  const log = (await all('userActivities')).filter((a) => a.action === 'DELETE'); assert.equal(log.length, 2); assert.ok(log.every((a) => a.sensitive === true && /dibatalkan/.test(a.details)));
});

await test('batalkan gaji: satu orang, tanpa nominal, lalu bisa dicatat lagi', async () => {
  const karyawan = [{ name: 'Sari Dewi', cur: 'idr', amount: 4321000, from: prevYm, until: '' }, { name: 'Lin', cur: 'ntd', amount: 8765, from: prevYm, until: '' }];
  await both('payroll/config_karyawan', () => ({ karyawan }));
  const list = (await call('daftar_catatan', { bulan: prevYm })).text, one = (await call('daftar_catatan', { bulan: prevYm, karyawan: 'sari dewi' })).text;
  assert.doesNotMatch(list, /Sari|\bLin\b|4[.,]?321|8[.,]?765|8[.,]?642|17[.,]?53/); assert.equal(one.split('\n').length, 2, one); assert.doesNotMatch(one, /Rp|NT\$/);
  const nomor = JU(one), id = `gaji_${prevYm}_sari-dewi`; assert.equal((await get(`payroll/${id}`)).journalId, nomor);
  await rejects('siapkan_ubah', { nomor, jumlah: 1 }, /tidak bisa diubah/);
  const r = await save('siapkan_batal', { nomor }); assert.match(r.draft, /Karyawan: Sari Dewi/); assert.doesNotMatch(r.draft + r.saved, /4[.,]?321|8[.,]?642/);
  await cancelSalary(records(await uiAll('payroll')).find((x) => x.id === id)!);
  assert.equal(await get(`payroll/${id}`), undefined); assert.equal(await uiDoc(`payroll/${id}`), undefined); assert.equal(await get(`journalEntries/${nomor}`), undefined); assert.ok(await get(`payroll/gaji_${prevYm}_lin`));
  await save('siapkan_gaji', { bulan: prevYm, dibayar_dari: 'IDR', karyawan: ['Sari Dewi'] }); assert.ok(await get(`payroll/${id}`));
});

await test('batalkan ongkir: order kembali ke daftar, sama dengan layar ERP, yang dibayar ulang di ERP bukan milik Duet', async () => {
  const order = (n: string) => both(`salesOrders/bt${n}`, (T) => ({ orderCode: `S2612290${n}`, status: 'shipped', paymentMethod: 'Transfer', shippedAt: T.fromMillis(1_798_000_000_000), pickupLogistics: 'FamilyMart', items: [], totalPrice: 100 }));
  await Promise.all(['01', '02', '03'].map(order));
  const pay = await save('siapkan_ongkir', { dibayar_dari: 'NTD', order: [{ kode: 'S261229001', jumlah_ntd: 60 }, { kode: 'S261229002', jumlah_ntd: 0 }] }), payId = pay.saved.match(/OKB\d+/)![0], nomor = JU(pay.saved);
  const rows = ongkirOpen(await uiAll('salesOrders') as any, await uiAll('ongkosKirim'), 0), pick = (c: string) => rows.find((r) => r.code === c)!, ui = await payOngkir([{ row: pick('#S261229001'), cents: 6000 }, { row: pick('#S261229002'), cents: 0 }], { date: today, kas: 'ntd', rate: 0 });
  assert.match((await call('daftar_catatan')).text, new RegExp(`${nomor}, ${today}, ${payId}.*NT\\$ 60`));
  await rejects('siapkan_ubah', { nomor: payId, jumlah: 1 }, /tidak bisa diubah/);
  const r = await save('siapkan_batal', { nomor: payId }); assert.match(r.draft, /#S261229002: tanpa ongkir/); assert.match(r.draft, /kembali ke daftar/);
  await cancelOngkir(ongkirPayments(await uiAll('ongkosKirim')).find((p) => p.key === ui.payId)!);
  for (const n of ['01', '02']) { const a = await get(`ongkosKirim/ok_auto_bt${n}`); assert.deepEqual(plain(a), plain(await uiDoc(`ongkosKirim/ok_auto_bt${n}`))); assert.ok(!('payId' in a) && !('tanggalBayar' in a)); assert.equal(a.journalId, ''); }
  assert.equal(await get(`journalEntries/${nomor}`), undefined); assert.match((await call('daftar_ongkir')).text, /S261229001/);
  // Pembayaran NT$ 0 tidak punya jurnal, tapi tetap bisa dibatalkan
  const zero = (await save('siapkan_ongkir', { dibayar_dari: 'NTD', order: [{ kode: 'S261229003', jumlah_ntd: 0 }] })).saved.match(/OKB\d+/)![0];
  assert.match((await call('daftar_catatan')).text, new RegExp(`${zero}, .*tanpa ongkir`)); await save('siapkan_batal', { nomor: zero }); assert.doesNotMatch((await call('daftar_catatan')).text, new RegExp(zero));
  // Catatan yang sama dibayar lagi dari layar ERP: createdVia-nya masih ada, tapi pembayarannya bukan dari Duet
  const e = db.doc('ongkosKirim/ok_auto_bt03'); assert.equal((await e.get()).data()!.createdVia, 'claude_duet');
  await e.update({ status: 'Dibayar', payId: 'OKB99010101', journalId: '', tanggalBayar: today }); await rejects('siapkan_batal', { nomor: 'OKB99010101' }, /tidak dibuat lewat Duet/);
  await db.doc('journalEntries/JU9901010001').set({ id: 'JU9901010001', date: Timestamp.now(), refType: 'Expenses', refId: 'OKB99010101', lines: [] }); await e.update({ journalId: 'JU9901010001' });
  for (const n of ['OKB99010101', 'JU9901010001']) await rejects('siapkan_batal', { nomor: n }, /tidak dibuat lewat Duet/);
  await db.doc('journalEntries/JU9901010001').delete(); await e.update({ status: 'Belum Dibayar', payId: '', journalId: '' });
});

await test('ubah dan batal: yang harus ditolak tidak mengubah apa pun', async () => {
  // Catatan buatan ERP dan buatan agen LINE
  for (const [k, via] of [['erp', {}], ['line', { createdVia: 'line_agent' }]] as const) {
    const n = k === 'erp' ? '1' : '2';
    await db.doc(`bebanLainnya/${k}`).set({ tanggal: today, keterangan: 'Bukan Duet', kategori: 'admin', currency: 'NTD', amount: 5, amountNTD: 500, journalId: `JU990102000${n}`, ...via }); await db.doc(`journalEntries/JU990102000${n}`).set({ id: `JU990102000${n}`, date: Timestamp.now(), refType: 'beban_lainnya', refId: k, lines: [], ...via });
  }
  await db.doc('adsPurchases/erp').set({ docNo: 'AD99010201', date: today, platform: 'Meta Ads', amount: 5, amountNTD: 500, journalId: 'JU9901020003' }); await db.doc('journalEntries/JU9901020003').set({ date: Timestamp.now(), refType: 'Expenses', refId: 'erp', lines: [] });
  const nomor = JU((await save('siapkan_beban', { ...net, keterangan: 'Uji tolak' })).saved), ad = JU((await save('siapkan_iklan', { sumber: 'Meta Ads', mata_uang: 'NTD', jumlah: 77 })).saved), before = await books();
  for (const n of ['JU9901020001', 'JU9901020002', 'JU9901020003', 'AD99010201']) { await rejects('siapkan_batal', { nomor: n }, /tidak dibuat lewat Duet/); await rejects('siapkan_ubah', { nomor: n, jumlah: 9 }, /tidak dibuat lewat Duet/); }
  for (const n of [undefined, '', 'erp', 'JU', '../payroll/x', 'JU2612290001/x', { a: 1 }]) await rejects('siapkan_batal', { nomor: n }, /Nomor harus/);
  await rejects('siapkan_batal', { nomor: 'JU9999999999' }, /tidak ditemukan/); await rejects('siapkan_batal', { nomor: 'AD9999999999' }, /tidak ditemukan/); await rejects('siapkan_batal', { nomor: 'OKB9999999999' }, /tidak ditemukan/);
  for (const [args, re] of [
    [{}, /Tidak ada yang berubah/], [{ jumlah: 599 }, /Tidak ada yang berubah/], [{ jumlah: 0 }, /lebih dari 0/], [{ jumlah: 'x' }, /lebih dari 0/], [{ mata_uang: 'IDR' }, /jumlah barunya/], [{ mata_uang: 'USD', jumlah: 1 }, /Mata uang/], [{ kurs: 500 }, /hanya untuk pembayaran dari Rupiah/], [{ sumber: 'Meta Ads' }, /tidak punya sumber/],
    [{ keterangan: ' ' }, /untuk apa/], [{ keterangan: 'Iklan FB' }, /siapkan_iklan/], [{ kategori: 'piutang' }, /Kategori/], [{ tanggal: '2099-01-01' }, /belum lewat/], [{ tanggal: '2025-01-05' }, /sudah ditutup/], [{ tanggal: '2026-02-30' }, /Tanggal tidak benar/],
  ] as [any, RegExp][]) await rejects('siapkan_ubah', { nomor, ...args }, re);
  await rejects('siapkan_ubah', { nomor: ad, keterangan: 'x' }, /tidak punya keterangan/); await rejects('siapkan_ubah', { nomor: ad, sumber: 'TikTok' }, /salah satu dari/);
  assert.deepEqual(await books(), before);
  for (const [c, x] of [['bebanLainnya', 'erp'], ['bebanLainnya', 'line'], ['adsPurchases', 'erp'], ['journalEntries', 'JU9901020001'], ['journalEntries', 'JU9901020002'], ['journalEntries', 'JU9901020003']]) await db.doc(`${c}/${x}`).delete();
});

await test('draft ubah dan batal gugur kalau catatannya berubah, dan bulan yang ditutup terkunci', async () => {
  const nomor = JU((await save('siapkan_beban', { ...net, keterangan: 'Uji gugur' })).saved), id = (await get(`journalEntries/${nomor}`)).refId;
  const edit = await call('siapkan_ubah', { nomor, jumlah: 700 }), edit2 = await call('siapkan_ubah', { nomor, jumlah: 800 }), cancel = await call('siapkan_batal', { nomor });
  const race = await Promise.all([edit, edit2].map((d) => call('simpan_draft', { draft_id: draftId(d.text) }))); assert.deepEqual(race.map((r) => r.error).sort(), [false, true], JSON.stringify(race));
  let before = await books(); await rejects('simpan_draft', { draft_id: draftId(cancel.text) }, /sudah berubah/); assert.deepEqual(await books(), before);
  const byJournal = await call('siapkan_batal', { nomor }); await db.doc(`journalEntries/${nomor}`).update({ note: 'diubah di Double Entry' }); await rejects('simpan_draft', { draft_id: draftId(byJournal.text) }, /sudah berubah/);
  const late = await call('siapkan_batal', { nomor }), lateEdit = await call('siapkan_ubah', { nomor, jumlah: 900 });
  await db.doc(`periodClosings/${ym}`).set({ status: 'Ditutup' }); before = await books();
  for (const d of [late, lateEdit]) await rejects('simpan_draft', { draft_id: draftId(d.text) }, /sudah ditutup/);
  await rejects('siapkan_batal', { nomor }, /sudah ditutup/); await rejects('siapkan_ubah', { nomor, jumlah: 5 }, /sudah ditutup/); assert.deepEqual(await books(), before);
  await db.doc(`periodClosings/${ym}`).delete();
  await db.doc(`bebanLainnya/${id}`).delete(); await rejects('siapkan_batal', { nomor }, /tidak cocok lagi/); await db.doc(`journalEntries/${nomor}`).delete();
});

await test('prive dan setoran: jurnal, dokumen, dan akunnya sama dengan layar ERP', async () => {
  // Kas awal: dihitung dari jurnal uji yang sudah ada, lalu dijadikan NT$ 1,000 dan Rp 1,000,000
  const kas = { NTD: 0, IDR: 0 }; for (const j of await all('journalEntries')) for (const l of j.lines || []) { if (l.accountCode === '1101') kas.NTD += l.debit - l.credit; if (l.accountCode === '1102') kas.IDR += (l.originalDebitIDR || 0) - (l.originalCreditIDR || 0); }
  const n = 100000 - kas.NTD, rp = 1000000 - kas.IDR;
  await db.doc('journalEntries/JU2001010001').set({ id: 'JU2001010001', date: Timestamp.fromDate(new Date(`${prev}T12:00:00+08:00`)), description: 'Kas awal uji', refType: 'uji', refId: '', lines: [{ accountCode: '1101', account: 'x', debit: n, credit: 0 }, { accountCode: '1102', account: 'x', debit: 200000, credit: 0, originalCurrency: 'IDR', originalDebitIDR: rp, originalCreditIDR: 0 }, { accountCode: '9999', account: 'x', debit: 0, credit: n + 200000 }] });
  assert.ok(!(await all('coa')).some((a) => ['3101', '3102'].includes(a.code)));
  for (const [args, kind, ui, col, words] of [
    [{ jenis: 'setoran', mata_uang: 'NTD', jumlah: 500, catatan: 'Tambah modal' }, 'setoran', { kas: 'ntd', amount: 500, rate: 0, note: 'Tambah modal' }, 'setoranModal', [/Setoran modal/, /Masuk ke: Cash: NTD/, /modal bertambah, laba tidak berubah/]],
    [{ jenis: 'setoran', mata_uang: 'IDR', jumlah: 333333 }, 'setoran', { kas: 'idr', amount: 333333, rate: 500, note: '' }, 'setoranModal', [/Rp 333,333, dicatat NT\$ 666.67/, /Masuk ke: Cash: Rupiah/]],
    [{ jenis: 'prive', mata_uang: 'NTD', jumlah: 1500, catatan: 'Belanja rumah' }, 'prive', { kas: 'ntd', amount: 1500, rate: 0, note: 'Belanja rumah' }, 'prive', [/Diambil dari: Cash: NTD/, /modal berkurang, laba tidak berubah/]],
    [{ jenis: 'prive', mata_uang: 'IDR', jumlah: 1000000, kurs: 520, tanggal: `${ym}-01` }, 'prive', { kas: 'idr', amount: 1000000, rate: 520, note: '', date: `${ym}-01` }, 'prive', [/Diambil dari: Cash: Rupiah/]],
  ] as any[]) {
    const before = await books(), d = await call('siapkan_modal', args); assert.ok(!d.error, d.text); for (const re of words) assert.match(d.text, re); assert.doesNotMatch(d.text, /PERINGATAN|PERHATIAN/); assert.deepEqual(await books(), before, 'draft belum boleh mengubah');
    const rs = await Promise.all([1, 2, 3].map(() => call('simpan_draft', { draft_id: draftId(d.text) }))); assert.ok(rs.every((x) => !x.error), JSON.stringify(rs)); assert.equal(rs.filter((x) => /^Tersimpan/.test(x.text)).length, 1);
    const nomor = JU(rs.find((x) => /^Tersimpan/.test(x.text))!.text), j = await get(`journalEntries/${nomor}`), mine = await get(`${col}/${j.refId}`), uiId = await saveEquity(kind, { date: today, ...ui }), theirs = await uiDoc(`${col}/${uiId}`);
    assert.deepEqual(plain(mine), plain(theirs)); assert.deepEqual(plain(j), plain(await uiDoc(`journalEntries/${theirs.journalId}`))); assert.deepEqual(Object.keys({ ...mine, createdVia: 1 }).sort(), Object.keys({ ...theirs, createdVia: 1 }).sort());
    assert.equal(mine.journalId, nomor); assert.equal(mine.id, j.refId); assert.equal(j.createdVia, 'claude_duet'); assert.equal((await all('journalEntries')).filter((x) => x.refId === j.refId).length, 1);
  }
  const made = (rows: any[]) => rows.filter((a) => ['3101', '3102'].includes(a.code)).map((a) => plain(a)).sort((a: any, b: any) => a.code.localeCompare(b.code)); assert.equal(made(await all('coa')).length, 2); assert.deepEqual(made(await all('coa')), made(await uiAll('coa')));
  // NT$ 1,000 + 500 - 1,500 = 0. Rp 1,000,000 + 333,333 - 1,000,000 = 333,333
  assert.match((await call('lihat_erp', { bagian: 'bank_kas' })).text, /Kas NTD: saldo NT\$ 0 [\s\S]*Kas Rupiah: saldo Rp 333,333 /); assert.match((await call('lihat_erp', { bagian: 'modal' })).text, /Belanja rumah/);
  assert.match((await call('daftar_catatan')).text, /Prive Pemilik — Belanja rumah, NT\$ 1,500[\s\S]*Setoran Modal Tambahan — Tambah modal, NT\$ 500/);
});

await test('prive dan setoran: kas kurang, dobel, utang ke Felix, dan isian salah', async () => {
  const before = await books();
  await rejects('siapkan_modal', { jenis: 'prive', mata_uang: 'NTD', jumlah: 1 }, /Kasnya tidak cukup. Saldo Cash: NTD sekarang NT\$ 0/); await rejects('siapkan_modal', { jenis: 'prive', mata_uang: 'IDR', jumlah: 333334 }, /tidak cukup.*Rp 333,333/);
  for (const [x, re] of [[{ jenis: undefined }, /Jenis harus/], [{ jenis: 'pinjaman' }, /Jenis harus/], [{ mata_uang: undefined }, /Mata uang/], [{ jumlah: 0 }, /lebih dari 0/], [{ jumlah: undefined }, /lebih dari 0/], [{ tanggal: '2025-01-10' }, /sudah ditutup/], [{ tanggal: '2099-01-01' }, /belum lewat/]] as [any, RegExp][]) await rejects('siapkan_modal', { jenis: 'setoran', mata_uang: 'NTD', jumlah: 5, ...x }, re);
  assert.match((await call('siapkan_modal', { jenis: 'setoran', mata_uang: 'NTD', jumlah: 500 })).text, /PERINGATAN.*Tambah modal/); assert.doesNotMatch((await call('siapkan_modal', { jenis: 'setoran', mata_uang: 'IDR', jumlah: 500 })).text, /PERINGATAN/);
  assert.deepEqual(await books(), before);
  // Dua draft yang masing-masing cukup, tetapi tidak cukup untuk dua-duanya
  const two = [await call('siapkan_modal', { jenis: 'prive', mata_uang: 'IDR', jumlah: 300000 }), await call('siapkan_modal', { jenis: 'prive', mata_uang: 'IDR', jumlah: 200000 })];
  const one = await call('simpan_draft', { draft_id: draftId(two[0].text) }); assert.ok(!one.error, one.text); await rejects('simpan_draft', { draft_id: draftId(two[1].text) }, /tidak cukup/);
  await save('siapkan_batal', { nomor: JU(one.text) });
  await db.doc('loans/uji').set({ loanCode: 'PJ', creditorName: 'Felix', loanDate: today, amountNTD: 70000, amountPaid: 20000, paymentStatus: 'partial' });
  assert.match((await call('siapkan_modal', { jenis: 'prive', mata_uang: 'IDR', jumlah: 1000 })).text, /PERHATIAN: usaha masih berutang ke Felix, sisa NT\$ 500/); assert.doesNotMatch((await call('siapkan_modal', { jenis: 'setoran', mata_uang: 'IDR', jumlah: 1000 })).text, /PERHATIAN/);
  await db.doc('loans/uji').delete();
});

await test('ubah dan batalkan prive dan setoran: sama dengan layar ERP, buatan ERP tidak tersentuh', async () => {
  await save('siapkan_modal', { jenis: 'setoran', mata_uang: 'NTD', jumlah: 1000, catatan: 'Bekal uji' });
  for (const [jenis, col] of [['prive', 'prive'], ['setoran', 'setoranModal']] as const) {
    const nomor = JU((await save('siapkan_modal', { jenis, mata_uang: 'NTD', jumlah: 100, catatan: 'awal' })).saved), id = (await get(`journalEntries/${nomor}`)).refId, v0: any = { date: today, note: 'awal', kas: 'ntd', amount: 100, rate: 0 };
    const uiId = await saveEquity(jenis, v0); let v = v0;
    for (const [mine, theirs] of [[{ jumlah: 150 }, { amount: 150 }], [{ catatan: '' }, { note: '' }], [{ mata_uang: 'IDR', jumlah: 33333 }, { kas: 'idr', amount: 33333, rate: 500 }], [{ kurs: 520 }, { rate: 520 }], [{ jumlah: 44444, catatan: 'baru' }, { amount: 44444, note: 'baru' }], [{ tanggal: `${ym}-01` }, { date: `${ym}-01` }], [{ mata_uang: 'NTD', jumlah: 12.5 }, { kas: 'ntd', amount: 12.5, rate: 0 }]] as [any, any][]) {
      const before = await books(), d = await call('siapkan_ubah', { nomor, ...mine }); assert.ok(!d.error, d.text); assert.match(d.text, /SEBELUM[\s\S]*SESUDAH/); assert.deepEqual(await books(), before);
      const done = await call('simpan_draft', { draft_id: draftId(d.text) }); assert.match(done.text, /^Diubah: .*Sebelumnya/, done.text);
      await saveEquity(jenis, (v = { ...v, ...theirs }), { ...(await uiDoc(`${col}/${uiId}`)), id: uiId });
      const ui = await uiDoc(`${col}/${uiId}`); assert.deepEqual(plain(await get(`${col}/${id}`)), plain(ui), JSON.stringify(mine)); assert.deepEqual(plain(await get(`journalEntries/${nomor}`)), plain(await uiDoc(`journalEntries/${ui.journalId}`)), JSON.stringify(mine));
    }
    await rejects('siapkan_ubah', { nomor, jumlah: 12.5 }, /Tidak ada yang berubah/); for (const k of ['keterangan', 'kategori', 'sumber']) await rejects('siapkan_ubah', { nomor, [k]: 'admin' }, new RegExp(`tidak punya ${k}`));
    if (jenis === 'prive') { await rejects('siapkan_ubah', { nomor, jumlah: 1012.51 }, /tidak cukup/); assert.ok(!(await call('siapkan_ubah', { nomor, jumlah: 1000 })).error); }
    const stale = await call('siapkan_batal', { nomor }); await save('siapkan_ubah', { nomor, jumlah: 13 }); await rejects('simpan_draft', { draft_id: draftId(stale.text) }, /sudah berubah/);
    const late = await call('siapkan_batal', { nomor }); await db.doc(`periodClosings/${ym}`).set({ status: 'Ditutup' }); await rejects('simpan_draft', { draft_id: draftId(late.text) }, /sudah ditutup/); await db.doc(`periodClosings/${ym}`).delete();
    const d = await save('siapkan_batal', { nomor }); assert.match(d.draft, jenis === 'prive' ? /uangnya kembali ke kas/ : /kas dan modal berkurang lagi/); assert.equal(await get(`${col}/${id}`), undefined); assert.equal(await get(`journalEntries/${nomor}`), undefined);
    const uiJ = (await uiDoc(`${col}/${uiId}`)).journalId; await deleteEquity(jenis, { ...(await uiDoc(`${col}/${uiId}`)), id: uiId }); assert.equal(await uiDoc(`journalEntries/${uiJ}`), undefined);
    await db.doc(`${col}/erp`).set({ id: 'erp', date: Timestamp.now(), amount: 5, amountNTD: 500, currency: 'NTD', journalId: 'JU9901030001' }); await db.doc('journalEntries/JU9901030001').set({ id: 'JU9901030001', date: Timestamp.now(), refType: col === 'prive' ? 'prive' : 'setoran_modal', refId: 'erp', lines: [] });
    for (const t of ['siapkan_batal', 'siapkan_ubah']) await rejects(t, { nomor: 'JU9901030001', ...(t === 'siapkan_ubah' ? { jumlah: 9 } : {}) }, /tidak dibuat lewat Duet/);
    await db.doc(`${col}/erp`).delete(); await db.doc('journalEntries/JU9901030001').delete();
  }
  const logs = (await all('userActivities')).filter((a) => a.entityType === 'MODAL'); assert.ok(logs.some((a) => a.action === 'CREATE') && logs.filter((a) => a.action !== 'CREATE').every((a) => a.sensitive === true));
});

await test('draft versi pertama (tanpa jenis) masih bisa disimpan, dan semua jurnal seimbang', async () => {
  const id = crypto.randomUUID();
  await db.doc(`duetDrafts/${id}`).set({ status: 'pending', createdAt: Timestamp.now(), draft: { tanggal: today, keterangan: 'Draft lama', kategori: 'lain', kas: 'ntd', jumlah: 10, kurs: 0, cents: 1000, monthlyId: '' } });
  assert.match((await call('simpan_draft', { draft_id: id })).text, /^Tersimpan: Draft lama/);
  await balanced();
  assert.deepEqual((await all('userActivities')).filter((a) => !a.entityId || !a.details || /4[.,]?321|8[.,]?765/.test(a.details)), []);
});

await test('cek isian: sebelum dan sesudah diisi', async () => {
  const noon = (d: string) => Timestamp.fromDate(new Date(`${d}T12:00:00+08:00`));
  for (const c of ['payroll', 'adsPurchases', 'salesOrders', 'ongkosKirim']) for (const x of await all(c)) await db.doc(`${c}/${x.id}`).delete();
  await db.doc('payroll/config_karyawan').set({ karyawan: [{ name: 'Sari', cur: 'idr', amount: 4321000, from: prevYm, until: '' }] });
  await db.doc('journalEntries/JUOLD').set({ id: 'JUOLD', date: noon(prev), description: 'x', lines: [] });
  await db.doc('adsPurchases/ad0').set({ date: prev, platform: 'Meta Ads', currency: 'NTD', amount: 100, amountNTD: 10000 });
  // Tengah malam tanggal 1 di Taiwan masih bulan lalu menurut UTC
  await db.doc('salesOrders/s1').set({ orderCode: 'S1', orderType: 'Meta Ads', status: 'shipped', isDraft: false, orderDate: Timestamp.fromDate(new Date(`${ym}-01T00:30:00+08:00`)), items: [], totalPrice: 0 });
  await db.doc('bankReconciliations/r1').set({ accountCode: '1101', currency: 'NTD', reconciliationDate: today, bankStatementBalance: 1, bookBalance: 1 });
  const { text, error } = await call('cek_belum_diisi');
  assert.ok(!error, text);
  const has = (re: RegExp) => assert.match(text, re);
  has(/\[BELUM\] Iklan.*ada 1 order/); has(/\[SELESAI\] Beban rutin Internet Kantor/); has(/\[BELUM\] Gaji/); has(/\[SELESAI\] Ongkir/); has(/\[SELESAI\] Cocokkan saldo Kas NTD/); has(/\[BELUM\] Cocokkan saldo Kas Rupiah/); has(/\[BELUM\] Tutup Periode/);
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
