// Uji aturan Piutang Usaha (src/lib/receivables.ts).
// Jalankan: npx tsx scripts/test-receivables.ts
import assert from 'node:assert/strict';
import {
  afterUndo, amt, applyEntry, checkState, compare, discountAfter, findByCode, fromManual, fromOrder, historyOf, isReceivableOrder, kindOf, lateDays, leftOf, matches, nominalProblem,
  pasteRows, readBulk, rowText, siteOf, sortOpen, statusOf, toCents, type Receivable,
} from '../src/lib/receivables';

let failed = 0;
const test = (name: string, fn: () => void) => {
  try { fn(); console.log(`✓ ${name}`); } catch (e: any) { failed++; console.log(`✗ ${name}\n  ${e.message}`); }
};
const today = '2026-12-20';
const sec = (d: string) => ({ seconds: new Date(`${d}T12:00:00`).getTime() / 1000 });
const so = (x: any = {}): Receivable => fromOrder(x.id || 'a', {
  orderCode: '#S261124002', orderNumber: '503397944', customerName: 'SITI NURHALIZA', platformChannel: 'WhatsApp', pickupLogistics: '7-Eleven', status: 'completed', paymentStatus: 'unpaid',
  subtotal: 47000, discount: 0, platformFee: 3800, totalPrice: 43200, dueDate: '2027-01-12', completedAt: sec('2026-12-13'), ...x,
});

test('baca order: kode tanpa #, nama rapi, sisa sama dengan saldo 1110', () => {
  const r = so({ amountPaid: 10000, writtenOff: 200 });
  assert.deepEqual([r.code, r.name, leftOf(r)], ['S261124002', 'Siti Nurhaliza', 33000]);
  assert.equal(isReceivableOrder({ status: 'shipped', paymentStatus: 'unpaid' }), false);
  assert.equal(isReceivableOrder({ status: 'completed', paymentStatus: 'paid' }), false);
  assert.equal(isReceivableOrder({ status: 'completed', paymentStatus: 'paid', wasPiutang: true }), true);
});
test('situs cek: Shopee, iOPEN, dan FamiStore dari nomor order, FamilyMart dari resi', () => {
  const shipment = { shippingNumber: '16357410038' };
  assert.equal(siteOf(so({ orderNumber: 'L26C141E9X', shipment })), 'famistore');
  assert.equal(siteOf(so({ orderNumber: '#S261030002', shipment })), 'familymart');
  assert.equal(siteOf(so()), 'iopen');
  assert.equal(siteOf(so({ orderNumber: '261130PH3B4R6P' })), 'shopee');
  assert.equal(siteOf(so({ orderNumber: '' })), null);
  assert.equal(siteOf(fromManual('m', { receivableCode: 'PT1', amountNTD: 100 })), null);
});
test('kelompok: beda, sisa, telat, menunggu, lunas', () => {
  const p = (amount: number) => ({ platformPayment: { platform: 'iopen', amount, paidDate: '2026-12-18' } });
  assert.equal(kindOf(so(), today), 'tunggu');
  assert.equal(kindOf(so({ dueDate: '2026-12-15' }), today), 'telat');
  assert.equal(lateDays(so({ dueDate: '2026-12-15' }), today), 5);
  assert.equal(kindOf(so({ amountPaid: 100 }), today), 'sisa');
  assert.equal(kindOf(so(p(41700)), today), 'beda');
  assert.equal(kindOf(so(p(43200)), today), 'tunggu');
  assert.equal(kindOf(so({ ...p(41700), amountPaid: 41700 }), today), 'sisa'); // platform sudah bayar semua
  assert.equal(checkState(so({ ...p(41700), amountPaid: 41700 })), 'settled');
  assert.equal(kindOf(so({ amountPaid: 43200, ...p(41700) }), today), 'lunas');
  assert.equal(compare(so({ amountPaid: 13200 }), 30000), 'match'); // DP 132, sisanya cair di platform
  assert.equal(compare(so({ amountPaid: 13200 }), 29000), 'diff');
});
test('keterangan baris', () => {
  const r = so({ platformPayment: { platform: 'iopen', amount: 41700, paidDate: '2026-12-18' } });
  assert.deepEqual(rowText(r, today), { main: 'iOPEN 417, beda −15', sub: 'Cair 18 Des', tone: 'amber' });
  assert.equal(rowText(so({ platformPayment: { platform: 'iopen', amount: 45000, paidDate: '' } }), today).main, 'iOPEN 450, beda +18');
  assert.equal(rowText(so({ amountPaid: 36800 }), today).main, 'Sudah masuk 368');
  assert.equal(rowText(so({ amountPaid: 0, writtenOff: 43200 }), today).main, 'Tidak dibayar');
  assert.equal(amt(43250), '432.50');
  assert.equal(toCents('1,234.5'), 123450);
});
test('ubah nominal: selisih masuk diskon, biaya platform tetap, subtotal - diskon - biaya = total', () => {
  const r = so(), n = applyEntry(r, { nominal: 41700, pay: 41700 });
  assert.deepEqual([n.total, n.discount, n.fee, n.paid, n.status], [41700, 1500, 3800, 41700, 'paid']);
  assert.equal(r.subtotal - n.discount - n.fee, n.total);
  const up = applyEntry(r, { nominal: 46400 });
  assert.deepEqual([up.discount, up.status], [-3200, 'unpaid']);
  assert.equal(r.subtotal - up.discount - up.fee, up.total);
  assert.equal(discountAfter(so({ discount: 5000, totalPrice: 38200 }), 40000), 3200);
});
test('nominal tidak boleh lebih kecil dari yang sudah masuk, dan menolak data basi', () => {
  const r = so({ amountPaid: 30000 });
  assert.ok(nominalProblem(r, 29000)); assert.ok(nominalProblem(r, 0)); assert.equal(nominalProblem(r, 30000), '');
  assert.throws(() => applyEntry(r, { nominal: 29000 }));
  assert.throws(() => applyEntry(so(), { nominal: 41700, expectTotal: 43000 }), /berubah/);
  assert.equal(applyEntry(r, { nominal: 30000 }).status, 'paid');
});
test('pembayaran: sebagian, lunas, kelebihan, klik ganda, dan sisa dihapus sekaligus', () => {
  assert.equal(applyEntry(so(), { pay: 20000 }).status, 'partial');
  assert.equal(applyEntry(so(), { pay: 43200 }).status, 'paid');
  assert.throws(() => applyEntry(so(), { pay: 43300 }), /tinggal/);
  assert.throws(() => applyEntry(so({ amountPaid: 43200 }), { pay: 43200 }), /tinggal/);
  const n = applyEntry(so(), { pay: 40000, off: 3200 });
  assert.deepEqual([n.status, n.off], ['paid', 3200]);
  assert.equal(applyEntry(so(), { off: 43200 }).status, 'written_off');
});
test('piutang manual bisa dilunasi (dulu selalu ditolak karena totalnya terbaca 0)', () => {
  const m = fromManual('m', { receivableCode: 'PT261220001', debtorName: 'Toko', amountNTD: 300000, amountPaid: 0 });
  assert.equal(applyEntry(m, { pay: 300000 }).status, 'paid');
  assert.throws(() => applyEntry(m, { nominal: 200000 }));
});
test('biaya iOPEN yang terbukti masuk 5330, bukan diskon', () => {
  const n = applyEntry(so({ platformFee: 0, totalPrice: 47000 }), { fee: 1175, pay: 45825 });
  assert.deepEqual([n.total, n.fee, n.discount, n.status], [45825, 1175, 0, 'paid']);
});
test('batalkan: pembayaran, nominal, hapus; urutan salah ditolak', () => {
  const done = so({ totalPrice: 41700, discount: 1500, amountPaid: 41700 });
  const a = afterUndo(done, { kind: 'pay', amount: 41700 });
  assert.deepEqual([a.paid, a.status], [0, 'unpaid']);
  const b = afterUndo({ ...done, paid: 0 }, { kind: 'nominal', amount: 1500, from: 43200, to: 41700 });
  assert.deepEqual([b.total, b.discount], [43200, 0]);
  assert.throws(() => afterUndo(so({ totalPrice: 46400, discount: -3200, amountPaid: 46400 }), { kind: 'nominal', amount: 3200, from: 43200, to: 46400 }), /Batalkan dulu/);
  assert.equal(afterUndo(so({ writtenOff: 43200 }), { kind: 'off', amount: 43200 }).status, 'unpaid');
  assert.equal(statusOf(100, 97, 0), 'paid');
});
test('riwayat dari jurnal: hanya yang menyentuh 1110, dan pembayaran tanpa jurnal tetap terlihat', () => {
  const l = (accountCode: string, debit: number, credit: number) => ({ accountCode, debit, credit });
  const js = [
    { id: 'J1', refType: 'sales_order_completed', date: sec('2026-12-13'), createdAt: sec('2026-12-13'), lines: [l('1110', 43200, 0), l('5330', 3800, 0), l('4100', 0, 47000)] },
    { id: 'J2', refType: 'sales_order_completed', date: sec('2026-12-13'), createdAt: sec('2026-12-13'), lines: [l('5100', 20000, 0), l('1202', 0, 20000)] },
    { id: 'J3', refType: 'sales_order_nominal', nominalFrom: 43200, nominalTo: 41700, date: sec('2026-12-20'), createdAt: sec('2026-12-19'), lines: [l('4100', 1500, 0), l('1110', 0, 1500)] },
    { id: 'J4', refType: 'sales_order_payment', date: sec('2026-12-18'), createdAt: sec('2026-12-20'), lines: [l('1101', 41700, 0), l('1110', 0, 41700)] },
  ];
  const h = historyOf(js, so({ totalPrice: 41700, amountPaid: 41700 }));
  assert.deepEqual(h.map((x) => [x.id, x.kind, x.undo]), [['J4', 'pay', true], ['J3', 'nominal', true], ['J1', 'start', false]]);
  assert.equal(h[1].text, 'Nominal diubah dari 432 jadi 417');
  const ghost = historyOf([js[0]], so({ amountPaid: 43200 })).at(-1)!;
  assert.deepEqual([ghost.text, ghost.undo], ['Pembayaran lama tanpa jurnal', true]);
  const upfront = historyOf([{ ...js[0], lines: [l('2110', 43200, 0), l('4100', 0, 43200)] }], so({ amountPaid: 43200 })).at(-1)!;
  assert.deepEqual([upfront.text, upfront.undo], ['Dibayar di muka', false]);
});
test('terima banyak: cocok lewat kode, nomor order, dan resi; kembar dan lebih bayar ditandai', () => {
  const list = [so(), so({ id: 'b', orderCode: '#S2', orderNumber: '', totalPrice: 56800 }), so({ id: 'c', orderCode: '#S3', orderNumber: '', amountPaid: 43200 })];
  const got = readBulk([{ code: '503397944', amount: '417' }, { code: '#s2', amount: '568' }, { code: 'S2', amount: '1' }, { code: 'S3', amount: '1' }, { code: 'X', amount: '1' }, { code: '', amount: '' }], list);
  assert.deepEqual(got.map((g) => g.state), ['less', 'ok', 'twice', 'paid', 'none', '']);
  assert.equal(readBulk([{ code: 'S2', amount: '600' }], list)[0].state, 'over');
  assert.equal(findByCode(list, ' s261124002 ')?.id, 'a');
  assert.deepEqual(pasteRows('A\t1,200\r\nB\t3\r\n'), [['A', '1,200'], ['B', '3']]);
});
test('cari dan urutan', () => {
  assert.ok(matches(so(), '#s261124')); assert.ok(matches(so(), 'siti')); assert.ok(!matches(so(), 'budi'));
  assert.deepEqual([so({ id: '1', dueDate: '2027-01-01' }), so({ id: '2', dueDate: '' }), so({ id: '3', dueDate: '2026-12-01' })].sort(sortOpen).map((r) => r.id), ['3', '1', '2']);
});
process.exit(failed ? 1 : 0);
