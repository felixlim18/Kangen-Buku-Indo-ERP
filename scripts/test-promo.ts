// Uji aturan promo (murni, tanpa Firestore).
// Jalankan: npx tsx scripts/test-promo.ts
import assert from 'node:assert/strict';
import { commission, netLine } from '../src/lib/partner-commission';
import { planSplit } from '../src/lib/split-order';
import {
  booksText, cartSig, choosePromo, discountLines, evaluate, liftOf, marginCheck, offersFor, promoFields, promoProblem, promoReport, readPromo, ruleText, savedPromo,
  staleBooks, stateOf, statsOf, suggestPercent, timeText, usedBy, withPromoLines, type OfferContext, type Promo,
} from '../src/lib/promo';

let failed = 0;
const test = (name: string, fn: () => void) => { try { fn(); console.log(`✓ ${name}`); } catch (e: any) { failed++; console.log(`✗ ${name}\n  ${e.message}`); } };
const today = '2026-12-30';
const at = (d: string) => ({ seconds: new Date(`${d}T12:00:00`).getTime() / 1000 });
const promo = (x: any = {}): Promo => readPromo({ id: 'p', name: 'Akhir Tahun', type: 'cut', unit: 'persen', value: 20, books: 'all', from: '2026-12-20', to: '2027-01-05', buyers: ['langsung'], auto: true, ...x });
const it = (bookId: string, qty: number, price: number, x: any = {}): any => ({ bookId, bookName: bookId, qty, unitPrice: price * 100, lineTotal: price * 100 * qty, cogsSnapshot: 0, ...x });
const so = (id: string, x: any = {}): any => ({ id, orderCode: `S${id}`, status: 'shipped', orderDate: at('2026-12-22'), items: [it('a', 1, 300)], subtotal: 30000, discount: 0, totalPrice: 30000, ...x });
const ctx = (x: Partial<OfferContext> = {}): OfferContext => ({ buyerType: 'langsung', buyer: '', keyOf: (o) => (o as any).phoneNumber || '', orders: [], today, titleOf: (id) => id.toUpperCase(), ...x });
/** Jumlah bagian tiap baris harus sama dengan potongannya */
const adds = (items: any[], r: { cents: number; lines: any[] }) => assert.ok(Math.abs(items.reduce((n, x, i) => n + (r.lines[i]?.perUnit || 0) * x.qty, 0) - r.cents) < 0.001, 'bagian baris = potongan');

test('potongan harga: persen dibulatkan ke NT$ utuh, nominal tidak melebihi harga', () => {
  const items = [it('a', 1, 333), it('b', 2, 295), it('c', 1, 100, { isFree: true, lineTotal: 0 })], r = evaluate(promo(), items);
  assert.equal(r.cents, 18500); adds(items, r); assert.equal(r.lines[2], null);
  assert.equal(evaluate(promo({ unit: 'nominal', value: 5000 }), items).cents, 15000);
  assert.equal(evaluate(promo({ unit: 'nominal', value: 90000 }), items).cents, 92300);
  assert.match(evaluate(promo({ books: ['z'] }), items).why, /tidak ada/);
});
test('baris yang tidak ditagih di order ini tidak ikut dihitung', () => {
  assert.equal(evaluate(promo(), [it('a', 1, 300, { tertinggalPriceMoved: true }), it('b', 1, 300, { tertinggalCancelled: true }), it('c', 1, 300, { chargeOnly: true }), it('unknown', 1, 300)]).cents, 0);
});
test('beli banyak: tingkat tertinggi yang dicapai, dan ajakan ke tingkat berikutnya', () => {
  const p = promo({ type: 'tier', tiers: [{ qty: 5, percent: 15 }, { qty: 3, percent: 10 }] });
  const two = evaluate(p, [it('a', 2, 300)]), three = evaluate(p, [it('a', 2, 300), it('b', 1, 400)]), five = evaluate(p, [it('a', 5, 300)]);
  assert.deepEqual([two.cents, two.tip], [0, 'Tambah 1 buku lagi, diskon 10%']);
  assert.deepEqual([three.cents, three.tip], [10000, 'Tambah 2 buku lagi, diskon jadi 15%']);
  assert.deepEqual([five.cents, five.tip], [22500, '']);
});
const multi = (x: any = {}) => promo({ type: 'multi', value: 0, setQty: 2, setCents: 20000, books: ['a', 'b', 'c'], ...x });
test('kelipatan buku: 1 sampai 6 buku, judul yang sama ikut dihitung', () => {
  const got = [1, 2, 3, 4, 5, 6].map((n) => { const items = [it('a', n, 400)], r = evaluate(multi(), items); if (r.cents) adds(items, r); return [r.cents, r.tip]; });
  assert.deepEqual(got, [
    [0, 'Tambah 1 buku lagi, dipotong NT$ 200'], [20000, ''], [20000, 'Tambah 1 buku lagi, potongannya jadi NT$ 400'],
    [40000, ''], [40000, 'Tambah 1 buku lagi, potongannya jadi NT$ 600'], [60000, ''],
  ]);
  assert.equal(evaluate(multi({ setQty: 3 }), [it('a', 4, 400)]).tip, 'Tambah 2 buku lagi, potongannya jadi NT$ 400');
});
test('kelipatan buku: judul campur dibagi menurut harga, yang tidak ikut tidak dihitung', () => {
  const mix = [it('a', 1, 333), it('b', 1, 520), it('c', 1, 295)], r = evaluate(multi(), mix);
  assert.equal(r.cents, 20000); adds(mix, r); assert.ok(r.lines.every((l) => l!.perUnit > 0), 'semua buku yang ikut dapat bagian');
  const out = [it('a', 1, 400), it('z', 3, 400), it('b', 1, 0, { isFree: true }), it('c', 1, 400, { tertinggalPriceMoved: true })];
  assert.deepEqual([evaluate(multi(), out).cents, evaluate(multi(), out).tip], [0, 'Tambah 1 buku lagi, dipotong NT$ 200']);
  const two = evaluate(multi(), [...out, it('b', 1, 400)]);
  assert.deepEqual([two.cents, two.lines.map((l) => !!l)], [20000, [true, false, false, false, true]]);
  assert.match(evaluate(multi(), [it('z', 2, 400)]).why, /tidak ada/);
});
test('kelipatan buku: harga nego tetap dapat, potongan tidak melebihi harga bukunya', () => {
  const nego = [it('a', 1, 150), it('b', 1, 180)], r = evaluate(multi(), nego);
  assert.equal(r.cents, 20000); adds(nego, r);
  const cheap = [it('a', 1, 50), it('b', 2, 40)], c = evaluate(multi(), cheap);
  assert.deepEqual([c.cents, c.tip], [13000, '']); adds(cheap, c); assert.ok(cheap.every((x, i) => c.lines[i]!.perUnit <= x.unitPrice + 0.001));
  assert.equal(evaluate(multi(), [it('a', 2, 0)]).cents, 0, 'harga 0 tidak jadi NaN');
  assert.equal(evaluate(multi({ setQty: 0 }), [it('a', 2, 400)]).cents, 0, 'N kosong tidak dibagi nol');
});
test('kelipatan buku: order lama yang jumlah bukunya diubah dihitung ulang dan diberitahukan', () => {
  const first = choosePromo([multi()], [it('a', 2, 400)], 'auto', null, true, ctx()).applied!;
  const items = withPromoLines([it('a', 2, 400)], first), o = so('9', { items, discount: 20000, ...promoFields(first) }), saved = savedPromo(o, 'langsung');
  const go = (list: any[], n: number) => choosePromo(list, withPromoLines([it('a', n, 400)], null), 'auto', saved, false, ctx({ orders: [o], orderId: '9' }));
  const same = go([multi({ setCents: 5000 })], 2), four = go([multi()], 4), one = go([multi()], 1);
  assert.deepEqual([same.applied?.cents, same.change], [20000, null], 'isi sama, potongan lama tetap');
  assert.deepEqual([go([multi()], 3).applied?.cents, go([multi()], 3).change], [20000, null]);
  assert.deepEqual([four.applied?.cents, four.change?.from, four.change?.to], [40000, 20000, 40000]);
  assert.deepEqual([one.applied, one.change?.to], [null, 0]);
  assert.equal(choosePromo([multi()], [it('a', 2, 400)], 'auto', null, false, ctx()).applied, null, 'order lama tidak dipasangi sendiri');
});
test('ERP versi lama yang membaca jenis baru tidak memberi potongan', () => {
  assert.equal(evaluate(readPromo({ ...multi(), type: 'belumdikenal' }), [it('a', 4, 400)]).cents, 0);
});
const newYear = (x: any = {}) => multi({ setCents: 15000, books: 'all', minPriceCents: 29900, ...x });
test('harga minimal: contoh Promo Tahun Baru', () => {
  const go = (...prices: number[]) => evaluate(newYear(), prices.map((n, i) => it(`b${i}`, 1, n)));
  assert.deepEqual([go(530, 330).cents, go(530, 299).cents, go(530, 298).cents, go(170, 170).cents], [15000, 15000, 0, 0]);
  assert.equal(evaluate(newYear(), [it('a', 4, 330)]).cents, 30000);
  const items = [it('a', 1, 530), it('b', 1, 330), it('c', 1, 170)], mix = evaluate(newYear(), items);
  assert.equal(mix.cents, 15000); assert.equal(mix.lines[2], null, 'buku 170 tidak dapat bagian'); adds(items, mix); assert.equal(mix.tip, '');
  assert.deepEqual([go(530, 298).tip, go(530, 330, 400).tip], ['Tambah 1 buku lagi (minimal NT$ 299), dipotong NT$ 150', 'Tambah 1 buku lagi (minimal NT$ 299), potongannya jadi NT$ 300']);
  assert.equal(go(170, 170).why, 'Harga bukunya di bawah NT$ 299');
  assert.match(evaluate(newYear({ books: ['a'] }), [it('z', 2, 100)]).why, /tidak ada/, 'buku di luar daftar bukan soal harga');
});
test('harga minimal: yang dilihat harga satuan di order, termasuk harga nego', () => {
  assert.equal(evaluate(newYear(), [it('a', 1, 530), it('b', 1, 290)]).cents, 0);
  assert.equal(evaluate(newYear(), [it('a', 2, 200)]).cents, 0, 'total baris 400, satuannya 200');
});
test('harga minimal: promo lama tanpa isian ini hasilnya sama', () => {
  const { minPriceCents, ...old } = multi() as any, items = [it('a', 1, 40), it('b', 1, 530)], noPrice = [{ ...it('a', 2, 400), unitPrice: undefined }];
  assert.equal(readPromo(old).minPriceCents, 0);
  assert.deepEqual(evaluate(readPromo(old), items), evaluate(multi(), items)); assert.equal(evaluate(readPromo(old), items).cents, 20000);
  assert.equal(evaluate(readPromo(old), noPrice).cents, 20000);
  assert.equal(booksText(readPromo({ ...old, books: 'all' }), (id) => id), 'Semua buku');
});
test('harga minimal: tiap jenis promo', () => {
  const f = { books: 'all', minPriceCents: 29900 }, items = [it('a', 1, 500), it('b', 1, 100)], t = (id: string) => id.toUpperCase();
  assert.equal(evaluate(promo({ ...f, value: 10 }), items).cents, 5000);
  const tier = evaluate(promo({ ...f, type: 'tier', tiers: [{ qty: 2, percent: 10 }] }), items);
  assert.deepEqual([tier.cents, tier.tip], [0, 'Tambah 1 buku lagi (minimal NT$ 299), diskon 10%']);
  const min = promo({ ...f, type: 'min', unit: 'nominal', value: 5000, minCents: 60000 });
  assert.deepEqual([evaluate(min, items).cents, evaluate(min, items).tip], [0, 'Belanja NT$ 100 lagi (buku minimal NT$ 299), dipotong NT$ 50']);
  assert.equal(evaluate(promo({ ...f, type: 'pack', books: ['a', 'b'], packCents: 50000 }), items).cents, 10000, 'paket tidak memakai harga minimal');
  const free = evaluate(promo({ ...f, type: 'gift', buy: 1, get: 1 }), [...items, it('c', 1, 400)]);
  assert.deepEqual([free.cents, free.lines.map((l) => l?.free || 0)], [40000, [0, 0, 1]], 'yang gratis yang termurah dari yang ikut');
  const gift = promo({ ...f, type: 'gift', buy: 1, get: 1, giftId: 'g' });
  assert.equal(evaluate(gift, [it('a', 1, 500), it('g', 1, 100)], t).cents, 10000, 'hadiahnya boleh murah');
  assert.deepEqual([evaluate(gift, [it('b', 1, 100), it('g', 1, 100)], t).why, evaluate(gift, [it('g', 1, 100)], t).why], ['Harga bukunya di bawah NT$ 299', 'Bukunya tidak ada di order ini']);
});
test('harga minimal: order lama yang harganya diubah dihitung ulang dan diberitahukan', () => {
  const first = choosePromo([newYear()], [it('a', 1, 530), it('b', 1, 330)], 'auto', null, true, ctx()).applied!;
  const items = withPromoLines([it('a', 1, 530), it('b', 1, 330)], first), saved = savedPromo(so('9', { items, discount: 15000, ...promoFields(first) }), 'langsung');
  const go = (price: number) => choosePromo([newYear()], [it('a', 1, 530), it('b', 1, price)], 'auto', saved, false, ctx({ orderId: '9' }));
  assert.deepEqual([go(330).change, go(330).applied?.cents], [null, 15000]);
  assert.deepEqual([go(299).change, go(299).applied?.cents], [null, 15000]);
  assert.deepEqual([go(250).applied, go(250).change?.from, go(250).change?.to], [null, 15000, 0]);
});
test('minimal belanja: hanya buku yang ikut, potongan sekali', () => {
  const p = promo({ type: 'min', unit: 'nominal', value: 10000, minCents: 100000, books: ['a'] });
  assert.equal(evaluate(p, [it('a', 3, 300), it('b', 5, 300)]).tip, 'Belanja NT$ 100 lagi, dipotong NT$ 100');
  const items = [it('a', 7, 300), it('b', 1, 300)], r = evaluate(p, items);
  assert.equal(r.cents, 10000); adds(items, r); assert.equal(r.lines[1], null);
});
test('paket: butuh semua buku, berlaku per set, satu judul boleh dua baris', () => {
  const p = promo({ type: 'pack', books: ['a', 'b'], packCents: 50000 });
  const items = [it('a', 1, 300), it('b', 2, 300), it('a', 2, 300)], r = evaluate(p, items);
  assert.equal(r.cents, 20000); adds(items, r);
  const half = evaluate(p, [it('a', 1, 300)], (id) => id.toUpperCase());
  assert.deepEqual([half.cents, half.add, half.tip], [0, 'b', 'Tambah B, jadi harga paket NT$ 500']);
  assert.match(evaluate(promo({ type: 'pack', books: ['a', 'b'], packCents: 70000 }), items).why, /tidak lebih murah/);
});
test('hadiah: yang termurah digratiskan', () => {
  const p = promo({ type: 'gift', buy: 3, get: 1 }), items = [it('a', 2, 400), it('b', 2, 250)], r = evaluate(p, items);
  assert.equal(r.cents, 25000); adds(items, r); assert.deepEqual(r.lines.map((l) => l?.free || 0), [0, 1]);
  assert.equal(evaluate(p, [it('a', 3, 400)]).tip, 'Tambah 1 buku lagi, gratis 1 yang termurah');
  assert.equal(evaluate(p, [it('a', 1, 400)]).tip, '');
});
test('hadiah judul tertentu: ditawarkan sampai bukunya masuk order', () => {
  const p = promo({ type: 'gift', buy: 2, get: 1, giftId: 'g' }), t = (id: string) => id.toUpperCase();
  const before = evaluate(p, [it('a', 2, 300)], t);
  assert.deepEqual([before.cents, before.add, before.tip], [0, 'g', 'Dapat 1 G gratis, belum ada di order']);
  const items = [it('a', 2, 300), it('g', 1, 180)], r = evaluate(p, items, t);
  assert.deepEqual([r.cents, r.add, r.lines[1]?.free], [18000, '', 1]); adds(items, r);
  assert.equal(evaluate(p, [it('a', 2, 300), it('g', 2, 180)], t).cents, 18000, 'yang kedua tetap dibayar');
  const manual = evaluate(p, [it('a', 2, 300), it('g', 1, 0, { isFree: true })], t);
  assert.deepEqual([manual.add, manual.tip], ['', ''], 'sudah digratiskan sendiri oleh admin');
});

test('otomatis: potongan terbesar, hanya promo yang berjalan dan untuk pembeli itu', () => {
  const list = [promo(), promo({ id: 'q', name: 'Besar', value: 30 }), promo({ id: 'r', name: 'Lewat', value: 50, to: '2026-12-29' }), promo({ id: 's', name: 'Stop', value: 60, stoppedOn: today }), promo({ id: 't', name: 'Manual', value: 40, auto: false })];
  const items = [it('a', 1, 500)], c = choosePromo(list, items, 'auto', null, true, ctx());
  assert.deepEqual([c.applied?.id, c.applied?.cents], ['q', 15000]);
  assert.deepEqual(c.offers.map((o) => o.promo.id), ['t', 'q', 'p']);
  assert.equal(choosePromo(list, items, 't', null, true, ctx()).applied?.cents, 20000);
  assert.equal(choosePromo(list, items, 'none', null, true, ctx()).applied, null);
  assert.equal(choosePromo(list, items, 'auto', null, true, ctx({ buyerType: 'marketplace' })).applied, null);
  assert.equal(choosePromo(list, items, 'auto', null, false, ctx()).applied, null, 'order lama tidak dipasangi sendiri');
});
test('batas order dan sekali per pembeli; batal dan return mengembalikan kuota', () => {
  const orders = [so('1', { promoId: 'p', phoneNumber: '09' }), so('2', { promoId: 'p', status: 'cancelled' }), so('3', { promoId: 'p', status: 'returned' })], items = [it('a', 1, 500)];
  assert.equal(usedBy('p', orders).length, 1);
  assert.equal(offersFor([promo({ maxOrders: 1 })], items, ctx({ orders }))[0].why, 'Kuota 1 order sudah habis');
  assert.equal(offersFor([promo({ maxOrders: 1 })], items, ctx({ orders, orderId: '1' }))[0].cents, 10000, 'order ini sendiri tidak dihitung');
  assert.equal(offersFor([promo({ maxOrders: 2 })], items, ctx({ orders }))[0].cents, 10000);
  const once = [promo({ oncePerBuyer: true })];
  assert.equal(offersFor(once, items, ctx({ orders, buyer: '09' }))[0].cents, 0);
  assert.equal(offersFor(once, items, ctx({ orders, buyer: '08' }))[0].cents, 10000);
  assert.equal(choosePromo(once, items, 'auto', null, true, ctx({ orders, buyer: '09' })).blocked, 'Akhir Tahun: pembeli ini sudah pernah memakai');
});
test('order lama: tetap sama kalau isinya sama, dihitung ulang dan diberitahukan kalau berubah', () => {
  const items = withPromoLines([it('a', 2, 500)], { id: 'p', name: 'Akhir Tahun', cents: 20000, lines: [{ perUnit: 10000, free: 0 }], kept: false });
  const o = so('9', { items, discount: 20000, promoId: 'p', promoName: 'Akhir Tahun', promoCents: 20000 }), saved = savedPromo(o, 'langsung');
  const stopped = [promo({ value: 5, stoppedOn: '2026-12-25', maxOrders: 1 })];
  const same = choosePromo(stopped, items, 'auto', saved, false, ctx({ orders: [o], orderId: '9' }));
  assert.deepEqual([same.applied?.cents, same.applied?.kept, same.change], [20000, true, null]);
  assert.deepEqual(withPromoLines(items, same.applied), items);
  const more = choosePromo(stopped, [it('a', 3, 500)], 'auto', saved, false, ctx({ orders: [o], orderId: '9' }));
  assert.deepEqual([more.applied?.cents, more.change], [7500, { name: 'Akhir Tahun', from: 20000, to: 7500, why: '' }]);
  const gone = choosePromo([promo({ books: ['a'] })], [it('b', 1, 500)], 'auto', saved, false, ctx());
  assert.deepEqual([gone.applied, gone.change?.to, gone.change?.why], [null, 0, 'Bukunya tidak ada di order ini']);
  assert.match(choosePromo([], [it('a', 3, 500)], 'auto', saved, false, ctx()).change!.why, /sudah tidak ada/);
  assert.match(choosePromo([promo()], items, 'auto', saved, false, ctx({ buyerType: 'reseller' })).change!.why, /Reseller/);
  assert.equal(choosePromo(stopped, items, 'none', saved, false, ctx()).change?.to, 0);
  assert.notEqual(cartSig(items, 'langsung'), cartSig(items, 'reseller'));
});
test('yang ditulis ke SO, dan baris diskon di rincian', () => {
  const applied = { id: 'p', name: 'X', cents: 100, lines: [{ perUnit: 50, free: 1 }, null], kept: false };
  const w = withPromoLines([it('a', 2, 1), it('b', 1, 1, { promoPerUnit: 9, promoFree: 1 })], applied);
  assert.deepEqual([w[0].promoPerUnit, w[0].promoFree, 'promoPerUnit' in w[1], 'promoFree' in w[1]], [50, 1, false, false]);
  assert.deepEqual(promoFields(null, {}), {}); assert.deepEqual(promoFields(null, { promoId: 'p' }), { promoId: '', promoName: '', promoCents: 0 });
  assert.deepEqual(discountLines({ discount: 500, promoId: 'p', promoName: 'X', promoCents: 300 }), [{ label: 'Promo X', cents: 300 }, { label: 'Diskon lain', cents: 200 }]);
  assert.deepEqual(discountLines({ discount: 500 }), [{ label: 'Diskon', cents: 500 }]);
  assert.deepEqual(discountLines({ discount: 0 }), []);
});

test('komisi partner dihitung sesudah promo, hadiah tidak dihitung sebagai buku', () => {
  const rule = (x: any): any => ({ komisiSet: true, komisiMode: 'persen', komisiValue: 10, ...x }), plain = [it('a', 2, 500)], cut = [it('a', 2, 500, { promoPerUnit: 10000 })];
  assert.equal(netLine(cut[0]), 80000);
  assert.deepEqual([commission(rule({}), plain, today), commission(rule({}), cut, today)], [10000, 8000]);
  const perBook = rule({ komisiMode: 'nominal', komisiPer: 'buku', komisiValue: 2000 });
  assert.equal(commission(perBook, [it('a', 3, 500), it('b', 2, 200, { promoPerUnit: 10000, promoFree: 1 })], today), 8000, '5 buku, 1 hadiah');
  const share = (basis: string) => rule({ komisiValue: 0, coProducedBooks: [{ bookId: 'a', sharePercent: 50, basis }] }), costed = [{ ...cut[0], cogsSnapshot: 20000 }];
  assert.deepEqual([commission(share('jual'), costed, today), commission(share('laba'), costed, today)], [40000, 20000]);
});
test('kirim sebagian: bagian promo ikut bukunya, komisi kedua SO sama dengan sebelum dibagi', () => {
  const o = so('1', { status: 'draft', items: [it('a', 2, 500, { promoPerUnit: 10000 }), it('b', 1, 300, { promoPerUnit: 6000 })], subtotal: 130000, discount: 26000, promoId: 'p', promoCents: 26000, totalPrice: 104000 });
  const plan = planSplit(o, ['b'], 'separate', '2'), r: any = { komisiSet: true, komisiMode: 'persen', komisiValue: 10 };
  assert.equal(plan.child.items![0].promoPerUnit, 6000);
  assert.equal(commission(r, [plan.parent.items![0], ...plan.child.items!], today), commission(r, o.items, today));
});

test('pengaman rugi: diskon terbesar, harga terendah, modal hadiah', () => {
  const books: any[] = [{ id: 'a', bookName: 'A', generalPrice: 40000, resellerPrice: 30000 }, { id: 'b', bookName: 'B', generalPrice: 50000 }, { id: 'c', bookName: 'C', generalPrice: 50000 }, { id: 'g', bookName: 'G', generalPrice: 10000 }];
  const cost = (id: string) => ({ a: 26000, b: 30000, g: 8000 } as any)[id] || 0;
  const r = marginCheck(promo({ books: ['a', 'b', 'c'] }), books, cost);
  assert.deepEqual([r.loss, r.unknown, r.rows.map((x) => [x.id, x.margin])], [0, 1, [['a', 6000], ['b', 10000]]]);
  assert.equal(marginCheck(promo({ books: ['a'], buyers: ['langsung', 'reseller'] }), books, cost).loss, 1);
  assert.equal(marginCheck(promo({ books: ['a', 'b'], type: 'pack', packCents: 45000 }), books, cost).loss, 2);
  assert.deepEqual(marginCheck(promo({ books: ['a'], type: 'gift', buy: 1, get: 1, giftId: 'g' }), books, cost).rows.map((x) => x.margin), [6000]);
  assert.equal(marginCheck(promo({ books: ['a'], type: 'gift', buy: 1, get: 1 }), books, cost).loss, 1);
  assert.equal(marginCheck(promo({ books: ['a'], type: 'min', unit: 'nominal', value: 20000, minCents: 50000 }), books, cost).loss, 1);
});
test('kelipatan buku: cek rugi pada N buku termurah, per jenis pembeli', () => {
  const books: any[] = [{ id: 'a', bookName: 'A', generalPrice: 40000, resellerPrice: 25000 }, { id: 'b', bookName: 'B', generalPrice: 80000 }], cost = (id: string) => ({ a: 26000, b: 50000 } as any)[id] || 0;
  const go = (x: any = {}) => marginCheck(multi({ books: ['a', 'b'], ...x }), books, cost).rows.map((r) => [r.id, r.after, r.margin]);
  assert.deepEqual(go(), [['a', 30000, 4000], ['b', 60000, 10000]], '200 dari 2 x 400 = 25%');
  assert.deepEqual(go({ buyers: ['langsung', 'reseller'] }), [['a', 15000, -11000], ['b', 48000, -2000]], 'reseller: 200 dari 2 x 250 = 40%');
  assert.deepEqual(go({ setCents: 900000 }).map((r) => r[1]), [0, 0], 'paling besar 100%');
});
test('harga minimal: cek rugi, isian, dan tulisan hanya memakai buku yang ikut, per jenis pembeli', () => {
  const books: any[] = [{ id: 'a', bookName: 'A', generalPrice: 40000, resellerPrice: 25000 }, { id: 'b', bookName: 'B', generalPrice: 10000 }, { id: 'n', bookName: 'N', generalPrice: 0 }], cost = (id: string) => ({ a: 20000, b: 9000 } as any)[id] || 0;
  const go = (x: any = {}) => { const r = marginCheck(newYear(x), books, cost); return [r.rows.map((y) => [y.id, y.after]), r.unknown]; };
  assert.deepEqual(go(), [[['a', 32500]], 0], '150 dari 2 x 400, bukan 2 x 100');
  assert.deepEqual(go({ buyers: ['langsung', 'reseller'] }), go(), 'harga reseller 250 tidak ikut');
  assert.deepEqual(go({ minPriceCents: 0 })[1], 1, 'tanpa harga minimal, buku tanpa harga tetap disebut');
  assert.equal(promoProblem(newYear({ setCents: 50000 }), books), ''); assert.match(promoProblem(newYear({ setCents: 50000, minPriceCents: 0 }), books), /2 buku termurah/);
  assert.equal(promoProblem(newYear({ minPriceCents: 90000 }), books), 'Tidak ada buku dengan harga NT$ 900 atau lebih.');
  assert.equal(promoProblem(newYear({ buyers: ['reseller'], books: ['a'] }), books), 'Tidak ada buku dengan harga NT$ 299 atau lebih.');
  assert.equal(promoProblem(promo({ type: 'pack', books: ['a', 'b'], packCents: 45000, minPriceCents: 90000 }), books), '', 'paket');
  const t = (id: string) => id.toUpperCase(), text = (x: any, full = false) => booksText(newYear(x), t, full);
  assert.deepEqual([text({}), text({ books: ['a', 'b'] }), text({ books: ['a', 'b', 'c', 'd'] }), text({ books: ['a', 'b', 'c', 'd'] }, true)], ['Semua buku mulai NT$ 299', 'A, B (mulai NT$ 299)', '4 buku mulai NT$ 299', 'A, B, C, D (mulai NT$ 299)']);
  assert.equal(booksText(promo({ type: 'pack', books: ['a', 'b'], minPriceCents: 29900 }), t), 'A, B');
});
test('isian promo yang belum benar', () => {
  assert.equal(promoProblem(promo(), []), '');
  const low: any[] = [{ id: 'a', bookName: 'A', generalPrice: 40000, resellerPrice: 9000 }, { id: 'z', bookName: 'Z', generalPrice: 1000 }], bad = (x: any) => promoProblem(multi({ books: ['a'], ...x }), low);
  assert.deepEqual([bad({}), bad({ setCents: 80000 })], ['', '']);
  assert.match(bad({ setQty: 1 }), /minimal 2/); assert.match(bad({ setCents: 0 }), /besar potongannya/); assert.match(bad({ setCents: 80100 }), /2 buku termurah/);
  assert.match(bad({ buyers: ['langsung', 'reseller'] }), /2 buku termurah/, 'harga reseller lebih rendah');
  for (const x of [{ name: '' , id: 'p' }, { books: [] }, { value: 0 }, { value: 120 }, { type: 'tier', tiers: [] }, { type: 'pack', books: ['a'] }, { type: 'gift' }, { to: '2026-01-01' }, { buyers: [] }]) {
    const p = { ...promo(x), ...('name' in x ? { name: '' } : {}) }; assert.notEqual(promoProblem(p, []), '', JSON.stringify(x));
  }
});
test('tulisan dan status', () => {
  const t = (id: string) => id.toUpperCase();
  assert.equal(ruleText(promo(), t), 'Potong 20% per buku'); assert.equal(ruleText(multi(), t), 'Tiap 2 buku, potong NT$ 200'); assert.equal(booksText(promo({ books: ['a', 'b'] }), t), 'A, B');
  assert.deepEqual([stateOf(promo(), today), stateOf(promo({ from: '2027-01-01' }), today), stateOf(promo({ to: '2026-12-29' }), today)], ['now', 'soon', 'done']);
  assert.deepEqual([timeText(promo(), today), timeText(promo({ to: today }), today), timeText(promo({ from: '2027-01-01' }), today)], ['Sisa 6 hari', 'Hari terakhir', 'Mulai 2 hari lagi']);
});

test('hasil promo: penjualan, diskon, dan laju sebelum dibanding selama', () => {
  const orders = [
    so('1', { promoId: 'p', promoCents: 6000, discount: 6000, totalPrice: 24000, orderDate: at('2026-12-21') }), so('2', { orderDate: at('2026-12-22'), items: [it('a', 10, 300)] }),
    so('3', { orderDate: at('2026-12-10'), items: [it('a', 7, 300), it('b', 5, 300)] }), so('4', { promoId: 'p', status: 'cancelled' }), so('5', { orderDate: at('2026-11-01') }),
  ];
  const p = promo({ books: ['a'] }), s = statsOf(orders.filter((o) => o.promoId)), l = liftOf(p, orders, today)!;
  assert.deepEqual([s.so, s.discount, s.sales], [1, 6000, 24000]);
  assert.deepEqual([l.days, l.before, l.during], [11, 0.5, 1]);
  assert.equal(liftOf(promo({ from: '2027-01-01' }), orders, today), null);
  const cheap = [so('6', { items: [it('a', 11, 300), it('b', 5, 100)] })];
  assert.deepEqual([liftOf(promo(), cheap, today)!.during, liftOf(promo({ minPriceCents: 29900 }), cheap, today)!.during], [16 / 11, 1], 'buku di bawah harga minimal tidak dihitung');
  const r = promoReport(orders, orders, [p], today); assert.deepEqual([r.length, r[0].so, r[0].name], [1, 1, 'Akhir Tahun']);
  assert.equal(promoReport([{ ...orders[0], promoId: 'hilang', promoName: 'Lama' }], orders, [p], today)[0].name, 'Lama');
});
test('hadiah yang belum dimasukkan ditawarkan kalau nilainya mengalahkan promo yang terpasang', () => {
  const list = [promo({ id: 't', name: 'Potong', value: 10 }), promo({ id: 'g', name: 'Hadiah', type: 'gift', buy: 2, get: 1, giftId: 'g', books: ['a'] })], items = [it('a', 2, 500)];
  const go = (price: number, x: any = {}) => { const c = choosePromo(list, items, x.pick || 'auto', null, x.isNew ?? true, ctx({ priceOf: () => price * 100 })); return [c.applied?.id, c.tip, c.add]; };
  assert.deepEqual(go(500), ['t', 'Hadiah: dapat 1 G gratis, belum ada di order', 'g']);
  assert.deepEqual(go(50), ['t', '', ''], 'hadiah murah tidak ditawarkan, pembeli malah membayar bukunya');
  assert.deepEqual(go(500, { pick: 't' }), ['t', '', ''], 'admin sudah memilih sendiri');
  const after = choosePromo(list, [...items, it('g', 1, 500)], 'auto', null, true, ctx({ priceOf: () => 50000 }));
  assert.deepEqual([after.applied?.id, after.applied?.cents], ['g', 50000]);
});
test('stok lama: bukan yang baru datang, belum ikut promo, modal terbesar dulu', () => {
  const now = new Date(`${today}T12:00:00`).getTime(), row = (id: string, gudang: number, x: any = {}) => ({ id, title: id, cover: '', gudang, diam: true, modal: 10000, ...x });
  const books = new Map(['a', 'b', 'c', 'd'].map((id): [string, any] => [id, { id, bookName: id, generalPrice: 20000 }]));
  const rows = staleBooks([row('a', 1), row('b', 5), row('c', 9), row('d', 9), row('e', 3, { diam: false })], new Map([['c', now - 86_400_000]]), books, [promo({ books: ['d'] })], today, now);
  assert.deepEqual(rows.map((r) => [r.id, r.value]), [['b', 50000], ['a', 10000]]);
  assert.deepEqual([suggestPercent([{ cost: 10000, price: 20000 }]), suggestPercent([{ cost: 17500, price: 20000 }]), suggestPercent([{ cost: 19900, price: 20000 }])], [20, 10, 5]);
});

console.log(failed ? `\n${failed} gagal` : '\nSemua lulus');
process.exit(failed ? 1 : 0);
