// Uji hitungan Iklan, Ongkir Transfer, Beban, Perlengkapan, dan Partner (murni, tanpa Firestore).
// Jalankan: npx tsx scripts/test-expenses.ts
import assert from 'node:assert/strict';
import { adMonths, bebanMonths, joinWords, monthlyRows, nt, ongkirOpen, ongkirPayments, ongkirSince, payoutLines, payoutText, roasText } from '../src/lib/expense-list';
import { commission, partnerViews, ruleText } from '../src/lib/partner-commission';
import { avgAfter, enoughText, historyOf, monthlyUse, packCents, packUse, stepText, suggestRule, supplies, takeFromStock } from '../src/lib/supplies';

let failed = 0;
const test = (name: string, fn: () => void) => { try { fn(); console.log(`✓ ${name}`); } catch (e: any) { failed++; console.log(`✗ ${name}\n  ${e.message}`); } };
const at = (d: string) => ({ seconds: new Date(`${d}T12:00:00`).getTime() / 1000 });
const so = (id: string, x: any = {}): any => ({ id, orderCode: `S${id}`, status: 'shipped', orderDate: at('2026-12-10'), shippedAt: at('2026-12-12'), totalPrice: 100000, items: [{ bookId: 'a', qty: 2, lineTotal: 100000, cogsSnapshot: 20000 }], customerName: 'Budi', ...x });
const today = '2026-12-23';

test('uang: pembulatan dan minus', () => { assert.deepEqual([nt(123456), nt(-5000), nt(-20)], ['NT$ 1,235', '−NT$ 50', 'NT$ 0']); });

test('iklan: hanya order dari sumber iklan, laba dari yang sudah dikirim', () => {
  const ads = [{ id: '1', date: '2026-10-05', platform: 'Meta Ads', currency: 'IDR', amount: 7000000, amountNTD: 1250000, exchangeRate: 1 / 560 }];
  const orders = [
    so('1', { orderType: 'meta ads', orderDate: at('2026-10-06') }), so('2', { orderType: 'Meta Ads', orderDate: at('2026-11-02'), status: 'packed' }), so('3', { orderType: 'Organik', orderDate: at('2026-11-02') }),
    so('4', { orderType: 'Meta Ads', orderDate: at('2026-11-03'), status: 'cancelled' }), so('5', { orderType: 'Google', orderDate: at('2026-09-03') }),
  ];
  const m = adMonths(ads, orders, ['Google'], [], today), by = Object.fromEntries(m.map((x) => [x.ym, x]));
  assert.deepEqual(m.map((x) => x.ym), ['2026-12', '2026-11', '2026-10', '2026-09']);
  assert.deepEqual([by['2026-10'].orders, by['2026-10'].laba, by['2026-10'].idr, by['2026-10'].missing], [1, 60000, 7000000, false]);
  assert.deepEqual([by['2026-11'].orders, by['2026-11'].omset, by['2026-11'].laba, by['2026-11'].waiting, by['2026-11'].missing], [1, 100000, 0, 1, true]);
  const o = by['2026-10'], meta = o.sources[0];
  assert.deepEqual([roasText(o.laba, 48000), roasText(o.omset, 48000), roasText(o.laba, 0), roasText(-24000, 48000), meta.omset, meta.laba, meta.spend], ['1.25x', '2.08x', '–', '−0.50x', 100000, 60000, 1250000]);
  assert.equal(by['2026-09'].missing, false, 'sebelum belanja pertama tidak diperingatkan');
  assert.equal(adMonths(ads, orders, ['Google'], ['2026-11'], today)[1].missing, false, 'ditandai tidak beriklan');
  assert.equal(joinWords(['Oktober', 'November', 'Desember']), 'Oktober, November, dan Desember');
});

test('ongkir: hanya Transfer yang sudah dikirim; catatan lama dipakai ulang', () => {
  const orders = [so('1', { paymentMethod: 'Transfer' }), so('2', { paymentMethod: 'COD' }), so('3', { paymentMethod: 'Transfer', status: 'packed' }), so('4', { paymentMethod: 'Transfer' }), so('5', { paymentMethod: 'Transfer', shippedAt: at('2026-01-01') }), so('6', { paymentMethod: 'Transfer' })];
  const entries = [
    { id: 'ok_auto_4', soId: '4', status: 'Dibayar', nominalNTDCents: 6000, tanggalBayar: '2026-12-13', akun: '1101 - Cash: NTD' }, { id: 'lama', sourceOrderNo: '#S1', status: 'Belum Dibayar', nominal: 60 },
    { id: 'cod', soId: '2', isAuto: true, status: 'Belum Dibayar', nominal: 0 }, { id: 'man', status: 'Belum Dibayar', ket: 'Kirim sampel', nominal: 80, tanggal: '2026-12-01' },
  ];
  const rows = ongkirOpen(orders, entries, new Date('2026-12-01').getTime());
  assert.deepEqual(rows.map((r) => [r.id, r.code, r.cents, r.saved]), [['ok_auto_6', '#S6', 0, false], ['lama', '#S1', 6000, true], ['man', 'Kirim sampel', 8000, true]]);
  assert.equal(ongkirSince({ a: { enabledAt: '2026-10-01' }, b: { enabledAt: '2026-09-01' } }, 0), new Date('2026-09-01').getTime());
  const pays = ongkirPayments([...entries, { id: 'x', soId: '9', status: 'Dibayar', payId: 'OKB1', nominalNTDCents: 5000, tanggalBayar: '2026-12-20', accountCode: '1102' }, { id: 'y', soId: '8', status: 'Dibayar', payId: 'OKB1', nominalNTDCents: 7000, tanggalBayar: '2026-12-20', accountCode: '1102' }]);
  assert.deepEqual(pays.map((p) => [p.key, p.cents, p.account, p.entries.length]), [['OKB1', 12000, 'Cash Rupiah', 2], ['2026-12-13|Cash NT$', 6000, 'Cash NT$', 1]]);
});

test('beban: per bulan dan pengingat bulanan', () => {
  const list = [{ id: '1', tanggal: '2026-12-02', keterangan: 'Internet', kategori: 'admin', amountNTD: 50000, currency: 'NTD', dibayarViaCode: '1101' }, { id: '2', tanggal: '2026-11-02', keterangan: 'Sewa', kategori: 'lain', amountNTD: 100000 }];
  const m = bebanMonths(list, ['2026-11'], today);
  assert.deepEqual(m.map((x) => [x.ym, x.cents, x.closed]), [['2026-12', 50000, false], ['2026-11', 100000, true]]);
  const mk = (id: string, what: string, day: number) => ({ id, what, kind: 'lain', kas: 'ntd' as const, amount: 1, day });
  assert.deepEqual(monthlyRows([mk('b', 'Sewa', 5), mk('a', 'internet', 2), mk('c', 'Pajak', 28)], list, today).map((r) => [r.id, r.done, r.late]), [['a', true, false], ['b', false, true], ['c', false, false]]);
});

const items = supplies([
  { id: 'bk', name: 'Buku', qty: 296, avgPrice: 6.27, categoryId: 'h' }, { id: 'ps', name: 'Pensil Mekanik', qty: 1, avgPrice: 6.77, categoryId: 'h' },
  { id: 'b1', name: 'Bubble Warp 23x28', qty: 320, avgPrice: 3.51, categoryId: 'p' }, { id: 'b2', name: 'Bubble Warp 25x30', qty: 50, avgPrice: 7.04, categoryId: 'p', minQty: 60 }, { id: 'b3', name: 'Bubble Warp 29x36', qty: 40, avgPrice: 6.88, categoryId: 'p', minQty: 0 },
], [{ id: 'h', name: 'Hadiah' }, { id: 'p', name: 'Packing' }]);
test('perlengkapan: usulan, isi paket, dan biaya', () => {
  const r = suggestRule(items);
  assert.equal(r.on, false, 'usulan tidak menyala sendiri');
  assert.deepEqual(r.wraps.map((w) => w.itemId), ['b1', 'b2', 'b3']);
  assert.deepEqual([stepText(0), stepText(1), stepText(2)], ['1–2 buku', '3–4 buku', '5 buku atau lebih']);
  assert.deepEqual([2, 3, 4, 5, 40].map((n) => packUse(r, n).at(-1)!.itemId), ['b1', 'b2', 'b2', 'b3', 'b3']);
  assert.deepEqual(packUse(r, 0), []);
  assert.equal(packCents(r, 1, items), 1655);
  assert.deepEqual(items.filter((i) => i.low).map((i) => i.id), ['b2', 'ps']);
});
test('perlengkapan: stok tidak pernah minus, rata-rata, perkiraan habis', () => {
  const stock = new Map([['ps', { name: 'Pensil', qty: 1, avg: 6.77, account: '5310' }], ['bk', { name: 'Buku', qty: 0, avg: 6, account: '5310' }]]);
  assert.deepEqual(takeFromStock([{ itemId: 'ps', qty: 3 }, { itemId: 'bk', qty: 1 }, { itemId: 'zz', qty: 1 }], stock), [{ itemId: 'ps', name: 'Pensil', qty: 1, cents: 677, account: '5310' }]);
  assert.deepEqual([avgAfter(10, 5, 10, 70), avgAfter(0, 5, 0, 0), avgAfter(20, 6, -10, -70)], [6, 5, 5]);
  const use = monthlyUse({ always: { bk: 1 }, wraps: [{ max: null, itemId: 'b1' }], on: true, since: 0 }, [so('1'), so('2')], 15);
  assert.equal(use.get('bk'), 4);
  assert.deepEqual([enoughText(296, 148), enoughText(10, 40), enoughText(0, 5), enoughText(5, undefined), enoughText(900, 10)], ['Sekitar 2 bulan', 'Sekitar 1 minggu', 'Habis', '', 'Lebih dari setahun']);
});
test('perlengkapan: riwayat menggabungkan pemakaian per hari dan membaca catatan lama', () => {
  const j = (id: string, day: string, x: any) => ({ id, date: at(day), ...x });
  const rows = historyOf(items.find((i) => i.id === 'bk')!, [{ id: 'p1', docNo: 'PL1', itemName: 'Buku', categoryId: 'h', qty: 300, qtyReceived: 300, status: 'Diterima', date: at('2026-12-01'), receipts: [{ id: 'r', date: at('2026-12-02'), qty: 300 }] }], [
    j('1', '2026-12-20', { refType: 'supplies_used', orderCode: '#S1', supplyLines: [{ itemId: 'bk', qty: 1 }] }), j('2', '2026-12-20', { refType: 'supplies_used', orderCode: '#S2', supplyLines: [{ itemId: 'bk', qty: 1 }] }),
    j('3', '2026-12-10', { refType: 'Expenses', refId: 'bk', description: 'Penyesuaian - Hadiah - Buku, Sebanyak 4' }), j('4', '2026-12-21', { refType: 'supplies_count', supplyLines: [{ itemId: 'bk', qty: -2 }] }),
  ]);
  assert.deepEqual(rows.map((r) => [r.text, r.delta]), [['Hitung stok', -2], ['Dipakai 2 order', -2], ['Hitung stok', -4], ['Beli', 300]]);
});

test('potongan FamiStore: ongkir dibagi ke SO-nya, tidak dobel, dan totalnya tetap', () => {
  const p: any = { key: '2026-12-24_12171220_905', date: '2026-12-24', collected: 1020, net: 905, fee: 10, shipping: 105, orders: [{ orderNo: 'L26C141E9X', resi: '111', shipping: 35 }, { orderNo: 'L26C141E9X', resi: '112', shipping: 35 }, { orderNo: 'L26C2709N6', resi: '113', shipping: 35 }] };
  const ku = so('1-KU', { orderNumber: 'L26C141E9X', wrongShipOf: { role: 'ku', id: '1' } }), a = so('1', { orderNumber: 'l26c141e9x ' });
  const total = (r: any) => r.lines.reduce((n: number, l: any) => n + l.cents, 0);
  let r = payoutLines(p, [ku, a], []);
  assert.deepEqual(r.lines.map((l) => [l.row.id, l.row.soId, l.cents]), [['ok_auto_1', '1', 7000], ['ok_fs_2026-12-24_12171220_905', '', 3500]], 'dua paket jadi satu SO, yang tidak ada di ERP digabung');
  assert.equal(total(r), 10500);
  const b = so('2', { orderNumber: 'L26C2709N6' });
  r = payoutLines(p, [a, b], [{ id: 'x', soId: '1', status: 'Dibayar' }, { id: 'y', sourceOrderNo: '#S2', status: 'Belum Dibayar' }]);
  assert.deepEqual([r.lines.map((l) => [l.row.id, l.cents]), r.skipped], [[['y', 3500]], ['#S1']], 'yang sudah dibayar dilewati, catatan lama dipakai');
  // Biaya platform yang sudah ada di SO: ongkir SO itu dulu, sisanya biaya transfer. SO 1 punya dua paket (NT$ 70), SO 2 satu paket (NT$ 35)
  const withFee = (fee1: number, fee2: number, entries: any[] = []) => { const x = payoutLines(p, [{ ...a, platformFee: fee1 }, { ...b, platformFee: fee2 }], entries); return [x.lines.map((l) => l.cents), x.fee]; };
  assert.deepEqual([withFee(0, 0), withFee(0, 3500), withFee(0, 4500), withFee(3500, 4000), withFee(9000, 9000)], [[[7000, 3500], 1000], [[7000], 1000], [[7000], 0], [[3500], 500], [[], 0]]);
  assert.deepEqual(withFee(0, 400, [{ id: 'x', soId: '2', status: 'Dibayar' }]), [[7000], 600], 'ongkirnya sudah dibayar: biaya SO mengurangi biaya transfer');
  assert.equal(payoutLines({ ...p, orders: [] }, [a], []).lines[0].cents, 10500, 'rincian tidak terbaca: satu baris gabungan');
  assert.deepEqual(payoutLines({ ...p, shipping: 0, orders: [] }, [], []).lines, []);
  assert.deepEqual([payoutText({ shipping: 3500, fee: 1000 }), payoutText({ shipping: 0, fee: 1000 }), payoutText({ shipping: 0, fee: 0 })], ['Potongan FamiStore NT$ 45 dicatat: ongkir NT$ 35, biaya transfer NT$ 10', 'Potongan FamiStore NT$ 10 dicatat: biaya transfer NT$ 10', '']);
});

test('partner: tiga cara komisi', () => {
  const it = [{ bookId: 'a', qty: 2, lineTotal: 100000, cogsSnapshot: 20000 }, { bookId: 'b', qty: 1, lineTotal: 50000, cogsSnapshot: 10000 }];
  const share = (basis: any, x: any = {}) => [{ bookId: 'a', bookName: 'A', sharePercent: 50, agreedPriceHistory: [], basis, ...x }];
  assert.equal(commission({ komisiMode: 'persen', komisiValue: 10 } as any, it, today), 15000);
  assert.equal(commission({ komisiMode: 'nominal', komisiValue: 5000 } as any, it, today), 5000);
  assert.equal(commission({ komisiMode: 'nominal', komisiValue: 5000, komisiPer: 'buku' } as any, it, today), 15000);
  assert.equal(commission({ komisiMode: 'persen', komisiValue: 10, coProducedBooks: share('jual') } as any, it, today), 55000);
  assert.equal(commission({ komisiValue: 0, coProducedBooks: share('laba') } as any, it, today), 30000);
  assert.equal(commission({ komisiValue: 0, coProducedBooks: share(undefined, { agreedPriceHistory: [{ price: 40000, effectiveFrom: '2026-01-01' }, { price: 90000, effectiveFrom: '2027-01-01' }] }) } as any, it, today), 20000, 'cara lama: harga sepakat dikurangi modal');
  assert.deepEqual([ruleText({} as any), ruleText({ komisiSet: true } as any), ruleText({ komisiMode: 'nominal', komisiValue: 5000, komisiPer: 'buku' } as any), ruleText({ komisiValue: 10, coProducedBooks: share('jual') } as any)], ['Belum diatur', 'Tanpa komisi', 'NT$ 50 per buku', '10% dari penjualan, bagi hasil 1 buku']);
});
test('partner: lunas per partner, yang berjalan dipisah', () => {
  const ps: any[] = [{ id: 'f', name: 'Fina', komisiValue: 10 }, { id: 'd', name: 'Daniel', coProducedBooks: [{ bookId: 'a', bookName: 'A', sharePercent: 50, basis: 'jual', agreedPriceHistory: [] }] }];
  const orders = [so('1', { partnerId: 'f', status: 'completed' }), so('2', { partnerId: 'f', status: 'completed' }), so('3', { partnerId: 'f' }), so('4', { partnerId: 'f', status: 'returned' }), so('5', { status: 'completed', items: [{ bookId: 'z', qty: 1, lineTotal: 9 }] })];
  const v = partnerViews(ps, orders, [{ id: 'PB1', partnerId: 'f', soIds: ['1'], tanggal: '2026-12-20', totalKomisi: 10000, akun: '1101', docId: 'x' } as any]);
  const f = v.find((p) => p.id === 'f')!, d = v.find((p) => p.id === 'd')!;
  assert.deepEqual([f.due.map((o) => o.id), f.dueCents, f.running.map((o) => o.id), f.paidCents, f.orders, f.pays[0].docId], [['2'], 10000, ['3'], 10000, 2, 'x']);
  assert.deepEqual([d.due.length, d.dueCents], [2, 100000], 'order yang sudah dibayar ke Fina tetap terhutang ke Daniel');
});
if (failed) { console.log(`\n${failed} gagal`); process.exit(1); }
