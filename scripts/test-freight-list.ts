// Uji aturan daftar Freight In dan pembagian jurnal modal (src/lib/freight-list.ts).
// Jalankan: npx tsx scripts/test-freight-list.ts
import assert from 'node:assert/strict';
import { freightBookAllocations, stockOfFreight } from '../src/lib/perpetual-inventory';
import { buildFreightViews, capitalPlan, freightCents, freightIdr, matchesFreight, nextDocNo, redoPlan, rescalePlan, shareByQty, withDocNo } from '../src/lib/freight-list';

let failed = 0;
const test = (name: string, fn: () => void) => {
  try { fn(); console.log(`✓ ${name}`); } catch (e: any) { failed++; console.log(`✗ ${name}\n  ${e.message}`); }
};
const now = new Date('2026-12-23T09:00:00').getTime();
const at = (d: string) => ({ seconds: new Date(`${d}T12:00:00`).getTime() / 1000 });
const rec = (extra: any = {}): any => ({ id: 'AX1', freightCode: 'AX1', totalKg: 12.5, ratePerKg: 85000, totalHargaPengiriman: 1062500, totalHargaPengirimanNTD: 2075.2, exchangeRate: 1 / 512, docNo: 'FI26121801', createdAt: at('2026-12-18'), journalId: 'JU1', ...extra });
/** PO dengan satu penerimaan: [buku, dipesan, datang] */
const po = (id: string, lines: [string, number, number][], extra: any = {}): any => {
  const got = lines.reduce((n, l) => n + l[2], 0);
  return {
    id, purchaseCode: `PO-${id}`, status: lines.every((l) => l[1] === l[2]) ? 'received' : got ? 'partial' : 'pending', kodeEkspedisi: 'AX1',
    items: lines.map(([b, qty, qtyReceived]) => ({ bookId: b, bookName: `Buku ${b}`, qty, qtyReceived })),
    receipts: got ? [{ receivedDate: at('2026-12-21'), receivedQty: got, kodeEkspedisi: 'AX1', items: lines.filter((l) => l[2]).map(([bookId, , qtyReceived]) => ({ bookId, bookName: `Buku ${bookId}`, qtyReceived })) }] : [],
    ...extra,
  };
};
const one = (r: any, pos: any[], js: any[] = []) => buildFreightViews([r], pos, js, now)[0];
const lines = (p: any) => p.lines.map((l: any) => [l.accountCode, l.debit, l.credit]);
const balanced = (p: any) => assert.equal(p.lines.reduce((n: number, l: any) => n + l.debit - l.credit, 0), 0, 'debit = kredit');

test('siap: semua PO sudah lengkap, biaya per judul persis jumlahnya', () => {
  const v = one(rec(), [po('1', [['a', 10, 10], ['b', 4, 4]]), po('2', [['c', 9, 9], ['a', 3, 3]])]);
  assert.deepEqual([v.stage, v.qty, v.info, v.arrived], ['siap', 26, '2 PO, 26 buku diterima', '21 Des']);
  assert.deepEqual(v.books.map((b) => [b.bookId, b.qty]), [['a', 13], ['c', 9], ['b', 4]]);
  assert.equal(v.books.reduce((n, b) => n + b.idr, 0), 1062500);
});
test('menunggu: kosong, belum datang, dan datang sebagian (boleh dijurnal lebih awal)', () => {
  const none = one(rec(), []);
  assert.deepEqual([none.stage, none.info, none.early, none.arrived], ['tunggu', 'Belum dipakai PO', false, 'Belum']);
  const onWay = one(rec(), [po('1', [['a', 5, 0]])]);
  assert.deepEqual([onWay.stage, onWay.info, onWay.early], ['tunggu', '1 PO belum datang', false]);
  const part = one(rec(), [po('1', [['a', 5, 5]]), po('2', [['b', 8, 3]])]);
  assert.deepEqual([part.stage, part.info, part.sub, part.early, part.tone], ['tunggu', '1 dari 2 PO sudah lengkap', 'PO-2 kurang 5 buku', true, 'amber']);
  assert.equal(part.pos[1].text, '3 buku, diterima 21 Des, 5 buku lagi belum datang');
});
test('PO lama: kode hanya di catatan atau di PO', () => {
  const noted = po('1', [['a', 2, 2]], { kodeEkspedisi: '', receipts: [{ receivedQty: 2, notes: '[Nomor Freight-In: AX1] Scan terima', receivedDate: at('2026-12-20') }] });
  const v = one(rec(), [noted]);
  assert.deepEqual([v.pos.length, v.pos[0].qty, v.stage, v.early], [1, 2, 'tunggu', false], 'jurnal hanya membaca kode di penerimaan, jadi belum bisa dijurnal');
  const whole = one(rec(), [po('1', [['a', 2, 2]], { receipts: undefined, qty: 2 })]);
  assert.deepEqual([whole.stage, whole.qty], ['siap', 2]);
});
const alloc = (bookId: string, qty: number, onHandQty: number, each: number) => ({ bookId, qty, cents: qty * each, onHandQty, inventoryCents: Math.min(qty, onHandQty) * each, cogsCents: (qty - Math.min(qty, onHandQty)) * each });
const cap = (allocs: any[]) => ({ id: 'JU9', freightCode: 'AX1', refId: 'AX1', description: 'AX1 - Kapitalisasi Freight-in', date: at('2026-12-21'), createdAt: { seconds: at('2026-12-21').seconds + 3600 }, freightAllocations: allocs });
const doneRec = rec({ isCapitalized: true, capitalizationJournalId: 'JU9' });

test('sudah dijurnal: buku yang datang sesudahnya minta Jurnal ulang', () => {
  const first = po('1', [['a', 10, 10]]), late = po('2', [['b', 5, 5]], {});
  late.receipts[0].receivedDate = at('2026-12-22');
  const same = one(doneRec, [first], [cap([alloc('a', 10, 10, 100)])]);
  assert.deepEqual([same.stage, same.redo, same.info, same.capId, same.sub], ['done', false, '1 PO, 10 buku', 'JU9', 'Dijurnal 21 Des, JU9']);
  const v = one(doneRec, [first, late], [cap([alloc('a', 10, 10, 100)])]);
  assert.deepEqual([v.redo, v.extra, v.qty, v.info], [true, 5, 10, '1 PO datang sesudah dijurnal']);
  assert.match(v.warn, /5 buku dari PO-2 belum kebagian biaya freight\. Jurnal ulang membagi Rp 1,062,500 ke 15 buku/);
  const { freightAllocations, ...legacy } = cap([]);
  assert.equal(one(doneRec, [first, late], [legacy]).redo, false, 'jurnal lama tanpa rincian tidak ditandai');
});
test('yang perlu dijurnal ulang di atas, lalu yang terbaru dicatat', () => {
  const list = [rec({ id: 'OLD', freightCode: 'OLD', createdAt: at('2026-12-01') }), rec({ id: 'NEW', freightCode: 'NEW', createdAt: at('2026-12-10') }), doneRec];
  const late = po('1', [['a', 12, 12]]);
  assert.deepEqual(buildFreightViews(list, [late], [cap([alloc('a', 10, 10, 100)])], now).map((v) => v.code), ['AX1', 'NEW', 'OLD']);
});
test('cari: nomor freight, No. Doc, PO, jurnal, judul', () => {
  const v = one(rec(), [po('1', [['a', 1, 1]])], [{ id: 'JU1', freightCode: 'AX1', description: 'FI26121801 - Pembayaran Freight-in' }]);
  for (const q of ['ax1', 'fi261218', 'po1', 'ju1', 'buku a']) assert.ok(matchesFreight(v, q), q);
  assert.ok(!matchesFreight(v, 'zzz'));
  assert.ok(!matchesFreight(v, '--'));
});
test('No. Doc: yang kosong dihitung, nomor berikutnya tidak kembar sesudah ada yang dihapus', () => {
  const list = [{ freightCode: 'B', createdAt: at('2026-12-18') }, { freightCode: 'A', createdAt: at('2026-12-18') }, { freightCode: 'C', docNo: 'FI26121803', createdAt: at('2026-12-18') }];
  assert.deepEqual(withDocNo(list).map((r) => r.docNo), ['FI26121802', 'FI26121801', 'FI26121803']);
  assert.equal(nextDocNo([list[2]], at('2026-12-18').seconds * 1000), 'FI26121804');
  assert.equal(nextDocNo([], at('2026-12-18').seconds * 1000), 'FI26121801');
});
test('uang: nominal tersimpan, atau kg kali tarif untuk data lama', () => {
  assert.deepEqual([freightIdr(rec()), freightCents(rec())], [1062500, 207520]);
  assert.deepEqual([freightIdr({ totalKg: 2, ratePerKg: 85000 }), freightCents({ totalKg: 2, ratePerKg: 85000, exchangeRate: 0.002 })], [170000, 34000]);
  assert.equal(shareByQty([{ bookId: 'a', qty: 1 }, { bookId: 'b', qty: 1 }, { bookId: 'c', qty: 1 }], 100).reduce((n, a) => n + a.cents, 0), 100);
});
test('jurnal: yang di gudang ke 1201, yang sudah terjual ke 5100', () => {
  const p = capitalPlan([{ bookId: 'a', qty: 10, cents: 1000 }, { bookId: 'b', qty: 5, cents: 500 }], new Map([['a', 4], ['b', 20]]), 1500);
  assert.deepEqual([lines(p), p.onHand, p.sold], [[['1201', 900, 0], ['5100', 600, 0], ['1120', 0, 1500]], 9, 6]);
});
test('ubah nominal: pembagian mengikuti stok saat dijurnal dulu', () => {
  const p = rescalePlan([alloc('a', 10, 4, 100)], 2000);
  assert.deepEqual(lines(p), [['1201', 800, 0], ['5100', 1200, 0], ['1120', 0, 2000]]);
});
test('jurnal ulang: buku yang terjual sesudah jurnal lama tidak masuk HPP dua kali', () => {
  // Jurnal lama: 10 buku a, semua di gudang, 100 sen per buku. Lalu 5 terjual (jurnal kirim membawa 5 x 100 dari 1201 ke HPP).
  // Datang 10 buku b, jadi biaya per buku menjadi 50.
  const p = redoPlan([{ bookId: 'a', qty: 10, cents: 500 }, { bookId: 'b', qty: 10, cents: 500 }], [alloc('a', 10, 10, 100)], new Map([['a', 5], ['b', 10]]), 1000);
  balanced(p);
  // 1201 sesudah semua jurnal = 5 a dan 10 b di gudang x 50
  assert.equal(p.lines.find((l) => l.accountCode === '1201')!.debit - 5 * 100, 15 * 50);
  assert.deepEqual([p.onHand, p.sold], [15, 5]);
});
test('jurnal ulang: buku lama habis terjual, sisanya tidak nyangkut di 1201', () => {
  const p = redoPlan([{ bookId: 'a', qty: 10, cents: 500 }, { bookId: 'b', qty: 10, cents: 500 }], [alloc('a', 10, 10, 100)], new Map([['a', 0], ['b', 10]]), 1000);
  balanced(p);
  assert.equal(p.split[0].inventoryCents, 1000, 'sudah keluar lewat jurnal kirim');
  assert.deepEqual(lines(p), [['1201', 1500, 0], ['5100', 0, 500], ['1120', 0, 1000]]);
});
test('jurnal ulang: judul yang sama datang lagi, sebagian sudah terjual sebelum jurnal lama', () => {
  // Dulu 10 datang, 6 di gudang. Datang 5 lagi, tidak ada yang terjual: stok 11.
  const p = redoPlan([{ bookId: 'a', qty: 15, cents: 1500 }], [alloc('a', 10, 6, 150)], new Map([['a', 11]]), 1500);
  balanced(p);
  assert.deepEqual([lines(p), p.onHand, p.sold], [[['1201', 1100, 0], ['5100', 400, 0], ['1120', 0, 1500]], 11, 4]);
});

/** Satu buku judul `a` per kiriman, tanggal terima berbeda */
const lot = (id: string, code: string, date: string, qty = 1) => {
  const p = po(id, [['a', qty, qty]], { kodeEkspedisi: code });
  p.receipts[0] = { ...p.receipts[0], kodeEkspedisi: code, receivedDate: at(date) };
  return p;
};
test('beberapa kiriman dijurnal bersamaan: buku sisa hanya menanggung ongkir kirimannya sendiri', () => {
  // Kasus S261111005 (22 Nov 2026): empat kiriman, satu buku tersisa, dulu menanggung 183,43 padahal jatahnya 38,66
  const pos = [lot('4', 'AX4', '2026-11-21'), lot('1', 'AX1', '2026-11-01'), lot('3', 'AX3', '2026-11-12'), lot('2', 'AX2', '2026-11-08')];
  const inv = ([['AX1', 4505], ['AX2', 4225], ['AX3', 5747], ['AX4', 3866]] as [string, number][]).map(([code, cents]) => {
    const p = capitalPlan(freightBookAllocations({ freightCode: code }, pos, cents), new Map([['a', stockOfFreight(code, 'a', 1, pos)]]), cents);
    balanced(p);
    return p.split[0].inventoryCents;
  });
  assert.deepEqual(inv, [0, 0, 0, 3866]);
});
test('stok per kiriman: yang datang dulu dianggap keluar dulu', () => {
  const pos = [lot('1', 'AX1', '2026-11-01', 5), lot('2', 'AX2', '2026-11-08', 3)], of = (n: number) => ['AX1', 'ax2 '].map((c) => stockOfFreight(c, 'a', n, pos));
  assert.deepEqual([of(0), of(2), of(4), of(8), of(20)], [[0, 0], [0, 2], [1, 3], [5, 3], [5, 3]]);
  assert.deepEqual(['AX1', 'AX2'].map((c) => stockOfFreight(c, 'a', 4, [...pos].reverse())), [1, 3], 'tidak tergantung urutan daftar PO');
  const same = [lot('1', 'AX1', '2026-11-01'), lot('2', 'AX2', '2026-11-01')];
  for (const list of [same, [...same].reverse()]) assert.equal(stockOfFreight('AX1', 'a', 1, list) + stockOfFreight('AX2', 'a', 1, list), 1, 'tanggal sama: tetap satu kiriman');
});
test('stok per kiriman: penerimaan tanpa kode ikut memakai stok, PO batal dan yang belum datang tidak', () => {
  const pos = [lot('1', 'AX1', '2026-11-01'), lot('2', '', '2026-11-08')];
  assert.equal(stockOfFreight('AX1', 'a', 1, pos), 0);
  assert.equal(stockOfFreight('AX1', 'a', 1, [pos[0], { ...pos[1], status: 'cancelled' }]), 1);
  assert.equal(stockOfFreight('AX1', 'a', 1, [pos[0], { id: '3', status: 'shipped', kodeEkspedisi: 'AX3', qty: 1, items: [{ bookId: 'a', qty: 1 }] }]), 1);
});
test('jurnal ulang atas jurnal lama yang mencatat seluruh stok gudang, bukan stok kirimannya', () => {
  // Dulu: 5 dari kiriman ini, tapi stok judulnya 20. Semua 5 masih ada, lalu datang 5 buku b.
  const p = redoPlan([{ bookId: 'a', qty: 5, cents: 500 }, { bookId: 'b', qty: 5, cents: 500 }], [alloc('a', 5, 20, 200)], new Map([['a', 5], ['b', 5]]), 1000);
  balanced(p);
  assert.deepEqual([lines(p), p.onHand, p.sold], [[['1201', 1000, 0], ['1120', 0, 1000]], 10, 0]);
});

if (failed) { console.log(`\n${failed} gagal`); process.exit(1); }
console.log('\nSemua lulus');
