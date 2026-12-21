// Uji aturan form PO (src/lib/purchase-form.ts).
// Jalankan: npx tsx scripts/test-purchase-form.ts
import assert from 'node:assert/strict';
import { amountsOf, draftOf, keepsRate, keptItems, lineCost, marksShipped, poProblems, priceGap, sameOrderNo, sumsOf, type PoDraft, type PoLine } from '../src/lib/purchase-form';

let failed = 0;
const test = (name: string, fn: () => void) => {
  try { fn(); console.log(`✓ ${name}`); } catch (e: any) { failed++; console.log(`✗ ${name}\n  ${e.message}`); }
};
const line = (bookId: string, qty: number, price: string): PoLine => ({ bookId, bookName: bookId, qty, price, qtyReceived: 0, review: null });
const draft = (x: Partial<PoDraft> = {}): PoDraft => ({ platformId: 's', date: '2026-12-20', orderNo: 'A1', resi: '', payment: 'paid', paid: '', lines: [line('a', 2, '136,000'), line('b', 2, '150,000')], ...x });
const rate = 0.00195;
/** Dokumen PO seperti yang ditulis handleSavePurchaseOrder */
const stored = (d: PoDraft, r = rate, cur: 'IDR' | 'USD' | 'NTD' = 'IDR', extra: any = {}): any => {
  const a = amountsOf(d, r, cur);
  return { id: 'p', status: 'pending', supplierId: d.platformId, supplierOrderNumber: d.orderNo, supplierTrackingNumber: d.resi, paymentStatus: d.payment, items: a.items, qty: a.qty, discount: a.discountCents, exchangeRate: r,
    purchasePriceIDR: cur === 'IDR' ? a.netPlat : 0, purchasePriceUSD: cur === 'USD' ? a.netPlat : 0, purchasePriceNTD: a.netCents, ...extra };
};

test('total dibayar: selisihnya jadi diskon dan modal ikut turun', () => {
  const s = sumsOf(draft({ paid: '268,500' }), rate);
  assert.deepEqual([s.gross, s.discount, s.pcs, s.over], [286000, 17500, 4, false]);
  assert.equal(s.ntd.toFixed(2), '523.57');
  const a = amountsOf(draft({ paid: '268,500' }), rate, 'IDR');
  assert.deepEqual([a.netPlat, a.discountCents, a.netCents, a.items[0].priceNTDTotal, a.items[0].pricePerItem], [268500, 3413, 52357, 26520, 13260]);
});
test('edit tanpa mengubah apa-apa: semua nilai sama persis, IDR, USD, NTD, harga yang tidak habis dibagi', () => {
  const cases: [PoDraft, number, 'IDR' | 'USD' | 'NTD'][] = [
    [draft({ paid: '268,500' }), rate, 'IDR'], [draft({ lines: [line('a', 3, '100,000'), line('b', 7, '99,999')], paid: '187,654' }), 0.0017801, 'IDR'],
    [draft({ lines: [line('a', 3, '10.5')], paid: '9.99' }), 32.417, 'USD'], [draft({ lines: [line('a', 3, '250.5')], paid: '240' }), 1, 'NTD'],
  ];
  for (const [d, r, cur] of cases) {
    const before = stored(d, r, cur), again = draftOf(before, d.date, cur);
    assert.deepEqual(amountsOf(again, r, cur), amountsOf(d, r, cur), `${cur} ${d.paid}`);
  }
});
test('edit: hanya baris yang diubah dihitung ulang', () => {
  const d = draftOf(stored(draft({ lines: [line('a', 3, '100,000'), line('b', 1, '50,000')] })), '2026-12-20', 'IDR');
  const changed = { ...d.lines[1], price: '60,000' };
  assert.deepEqual([lineCost(d.lines[0], rate).unit, lineCost(changed, rate).ntd], [65, 117]);
});
test('edit: kurs PO dipertahankan selama mata uangnya sama', () => {
  const po = stored(draft());
  assert.deepEqual([keepsRate(po, 'IDR'), keepsRate(po, 'USD'), keepsRate(null, 'IDR'), keepsRate(po, 'NTD')], [true, false, false, false]);
});
test('edit PO yang ditutup: hanya yang datang, buku batal disimpan terpisah', () => {
  const po = stored(draft({ lines: [line('a', 4, '200,000'), line('b', 2, '80,000')] }), rate, 'IDR', { status: 'received', isClosedPartially: true });
  po.items = [{ ...po.items[0], qty: 3, qtyReceived: 3, cancelledQty: 1 }, { ...po.items[1], isCancelled: true, cancelledQty: 2 }];
  const d = draftOf(po, '2026-12-20', 'IDR');
  assert.deepEqual(d.lines.map((l) => [l.bookId, l.qty, l.price]), [['a', 3, '150,000']]);
  assert.equal(amountsOf(d, rate, 'IDR').netCents, 29250);
  assert.deepEqual(keptItems(po).map((it) => it.bookId), ['b']);
  // Setelah disimpan sekali, harganya sudah harga 3 buku: jangan dipotong lagi
  const twice = draftOf({ ...po, items: [{ ...amountsOf(d, rate, 'IDR').items[0], cancelledQty: 1 }, po.items[1]] }, '2026-12-20', 'IDR');
  assert.equal(twice.lines[0].price, '150,000');
});
test('kelengkapan: urutan yang kurang', () => {
  const f = (x: Partial<PoDraft>) => poProblems(draft(x)).map((p) => p.field);
  assert.deepEqual(f({}), []);
  assert.deepEqual(f({ lines: [], orderNo: ' ', platformId: '' }), ['platform', 'book', 'orderNo']);
  assert.deepEqual(f({ lines: [line('a', 1, '')] }), ['price']);
  assert.deepEqual(f({ paid: '300,000' }), ['paid']);
});
test('nomor order kembar: PO lain saja, yang batal tidak dihitung', () => {
  const list = [{ id: '1', status: 'pending', supplierOrderNumber: 'abc1' }, { id: '2', status: 'cancelled', supplierOrderNumber: 'X' }, { id: '3', status: 'received', supplierOrderNumber: 'ABC1' }];
  assert.equal(sameOrderNo(list, ' ABC1 ')?.id, '1');
  assert.deepEqual([sameOrderNo(list, 'X'), sameOrderNo(list, ''), sameOrderNo(list, 'abc1', list[0])], [undefined, undefined, undefined]);
});
test('resi: PO baru langsung dikirim, yang dibatalkan tandanya tidak ditandai lagi', () => {
  assert.equal(marksShipped('JP1'), true);
  assert.equal(marksShipped(' '), false);
  assert.equal(marksShipped('JP1', { status: 'pending', supplierTrackingNumber: '' }), true);
  assert.equal(marksShipped('JP1', { status: 'pending', supplierTrackingNumber: 'JP1' }), false);
  assert.equal(marksShipped('JP1', { status: 'received', supplierTrackingNumber: '' }), false);
});
test('harga jual: dibandingkan dengan patokan margin', () => {
  const tiers = [{ from: 1, to: 70000, mkt: 250, umum: 230 }, { from: 70001, to: 100000, mkt: 330, umum: 300 }];
  const l = line('a', 2, '150,000');
  assert.deepEqual(priceGap(l, 'IDR', rate, tiers, { shopeePrice: 29000, generalPrice: 30000 }), { now: { mkt: 29000, umum: 30000 }, want: { mkt: 33000, umum: 30000 } });
  assert.equal(priceGap(l, 'IDR', rate, tiers, { shopeePrice: 33000, generalPrice: 30000 }), null);
  assert.equal(priceGap(l, 'USD', 32, tiers), null);
  assert.equal(priceGap(line('a', 1, '900,000'), 'IDR', rate, tiers), null);
});
process.exit(failed ? 1 : 0);
