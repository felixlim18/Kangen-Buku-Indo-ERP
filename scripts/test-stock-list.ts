// Uji aturan Stok & Value (src/lib/stock-list.ts dan stock-value.ts).
// Jalankan: npx tsx scripts/test-stock-list.ts
import assert from 'node:assert/strict';
import { getAllBooksStockData } from '../src/lib/inventory-utils';
import { buildPerpetualIndex, buildReportRows } from '../src/lib/perpetual-inventory';
import { countRow, countRows, gapOf, matchesTitle, movesOf, soldCounts, stockRows, suggestBuy, waitersOfBook } from '../src/lib/stock-list';
import { adjustMonths, checkOf, gapStory, isBundle, ledgerBalances, monthFlow, monthName, reversedIds, shiftMonth, valueOf } from '../src/lib/stock-value';

let failed = 0;
const test = (name: string, fn: () => void) => {
  try { fn(); console.log(`✓ ${name}`); } catch (e: any) { failed++; console.log(`✗ ${name}\n  ${e.message}`); }
};
const now = new Date('2026-12-20T09:00:00').getTime();
const at = (d: string) => ({ seconds: new Date(`${d}T12:00:00`).getTime() / 1000 });
const so = (id: string, date: string, status: string, items: any[], extra: any = {}): any => ({ id, orderCode: `#${id}`, orderDate: at(date), status, customerName: id, items: items.map(([bookId, qty, x]: any) => ({ bookId, bookName: bookId, qty, ...x })), ...extra });

test('saran beli: maks(minimum, laku sebulan) - sisa, dan 0 kalau tidak perlu', () => {
  assert.equal(suggestBuy(-2, 0, 4), 4);       // 2 + 2
  assert.equal(suggestBuy(0, 5, 22), 8);       // 22 / 90 hari = 8 sebulan
  assert.equal(suggestBuy(2, 2, 1), 1);        // menyentuh minimum: paling sedikit 1
  assert.equal(suggestBuy(8, 5, 33), 0);       // masih di atas minimum
  assert.equal(suggestBuy(0, 0, 2), 0);        // habis, jarang laku
  assert.equal(suggestBuy(0, 0, 3), 1);
  assert.equal(suggestBuy(-1, 0, 0), 1);
});

test('laku 90 hari: tanpa batal, return, draft, yang tertinggal, dan yang lama', () => {
  const sold = soldCounts([
    so('1', '2026-12-01', 'completed', [['a', 2], ['b', 1, { markedRefund: true }]]), so('2', '2026-12-01', 'cancelled', [['a', 5]]), so('3', '2026-12-01', 'returned', [['a', 5]]),
    so('4', '2026-08-01', 'completed', [['a', 7]]), so('5', '2026-12-19', 'draft', [['a', 1]]), so('6', '2026-12-19', 'draft', [['a', 9]], { isDraft: true }),
  ], now);
  assert.equal(sold.get('a'), 3);
  assert.equal(sold.get('b'), undefined);
});

const books = ['a', 'b', 'c', 'd'].map((id) => ({ id, bookName: `Buku ${id}`, minOrder: id === 'b' ? 3 : 0 }));
const inv = [{ bookId: 'a', initialStock: 2, movingAverageCost: 10000 }, { bookId: 'b', initialStock: 3, movingAverageCost: 0 }, { bookId: 'c', initialStock: 4, movingAverageCost: 500 }];
const pos = [{ id: 'p1', status: 'pending', purchaseCode: 'PO1', purchaseDate: at('2026-12-18'), items: [{ bookId: 'a', bookName: 'Buku a', qty: 1, qtyReceived: 0 }] }];
const orders = [so('1', '2026-12-10', 'draft', [['a', 2]]), so('2', '2026-12-11', 'draft', [['a', 1]]), so('3', '2026-12-12', 'draft', [['a', 1]]), so('4', '2026-12-13', 'shipped', [['c', 1]])];
const rowsOf = (o = orders) => stockRows(getAllBooksStockData(books, inv, [], pos, o, []), inv, soldCounts(o, now));

test('kelompok: minus, menyentuh minimum, aman, dan persamaan gudang + jalan - dipesan = sisa', () => {
  const [a, b, c, d] = rowsOf();
  assert.deepEqual([a.gudang, a.jalan, a.dipesan, a.sisa, a.kind, a.beli], [2, 1, 4, -1, 'minus', 3]);
  assert.deepEqual([b.kind, b.diam], ['min', true]);
  assert.deepEqual([c.gudang, c.dikirim, c.kind, c.diam], [3, 1, 'aman', false]);
  assert.equal(d.kind, 'habis');
  for (const r of [a, b, c, d]) assert.equal(gapOf(r), 0);
});

test('order draft tidak mengurangi sisa, dan bedanya bisa dijelaskan', () => {
  const [a] = rowsOf([...orders, so('9', '2026-12-19', 'draft', [['a', 1]], { isDraft: true })]);
  assert.deepEqual([a.dipesan, a.sisa, gapOf(a)], [5, -1, 1]);
});

test('pembeli yang menunggu: yang lama dapat dulu dari gudang, lalu dari PO', () => {
  const w = waitersOfBook(rowsOf()[0], orders as any);
  assert.deepEqual(w.map((x) => [x.order.id, x.state]), [['1', 'gudang'], ['2', 'po'], ['3', 'belum']]);
});

test('gerak gudang: order selesai dihitung sekali, sisa berjalan, yang terbaru di atas', () => {
  const ledger = [
    { id: 'l1', bookId: 'c', type: 'DISPATCHED', qtyDelta: -1, refId: '4', timestamp: at('2026-12-13') }, { id: 'l2', bookId: 'c', type: 'DISPATCHED', qtyDelta: -1, refId: '5', timestamp: at('2026-12-01') },
    { id: 'l3', bookId: 'c', type: 'COMPLETED_SALE', qtyDelta: -1, refId: '5', timestamp: at('2026-12-05') }, { id: 'l4', bookId: 'c', type: 'purchase_received', qtyDelta: 3, refId: 'p1', timestamp: at('2026-11-01') },
    { id: 'l5', bookId: 'c', type: 'damaged_stock', qtyDelta: -1, refId: 'x', timestamp: at('2026-12-14'), reversed: true },
  ];
  const m = movesOf('c', { ledgerEntries: ledger, inventoryList: inv, salesOrders: [...orders, so('5', '2026-12-01', 'completed', [['c', 1]])], purchaseOrders: pos, damagedRecords: [] }, now);
  assert.deepEqual(m.map((x) => [x.id, x.left]), [['l1', 5], ['l3', 6], ['l4', 7]]);
});

test('cari judul: semua kata, urutan bebas', () => {
  assert.ok(matchesTitle('30 Menit Belajar Bahasa Mandarin', 'mandarin menit'));
  assert.ok(!matchesTitle('Filosofi Teras', 'teras kopi'));
});

test('opname: stok yang berubah sesudah dihitung harus dihitung lagi, kecuali memang cocok', () => {
  const c = rowsOf()[2]; // gudang 3
  const st = (n: number, s?: number) => countRow(c, { n, s }).state;
  assert.deepEqual([countRow(c).state, st(3, 3), st(5, 3), st(1, 3), st(2, 4), st(3, 4), st(2)], ['belum', 'sesuai', 'lebih', 'kurang', 'ulang', 'sesuai', 'kurang']);
  assert.deepEqual(countRows(rowsOf(), { d: { n: 1, s: 0 } }, false).map((r) => r.id), ['a', 'b', 'c', 'd']);
  assert.deepEqual(countRows(rowsOf(), {}, false).map((r) => r.id), ['a', 'b', 'c']);
});

test('bulan: lintas tahun', () => {
  assert.equal(shiftMonth('2026-01', -1), '2025-12');
  assert.equal(shiftMonth('2026-12', 1), '2027-01');
  assert.equal(monthName('2026-09'), 'September 2026');
});

const adj = (id: string, type: string, qty: number, cost: number, date: string, extra: any = {}): any => ({ id, adjustmentType: type, bookId: 'c', bookName: 'Buku c', qty, unitCost: cost, totalCost: qty * cost, date, journalId: `J${id}`, notes: '', ...extra });
const jr = (id: string, date: string, d: number, k = 0): any => ({ id, date: at(date), lines: [{ accountCode: '1201', account: 'Inventory On Hand', debit: d, credit: k }] });

test('jurnal terbalik: arah 1201 dibandingkan dengan jenisnya', () => {
  const recs = [adj('1', 'Barang Lebih', 1, 500, '2026-09-28'), adj('2', 'Barang Lebih', 1, 500, '2026-09-28'), adj('3', 'Barang Rusak', 1, 500, '2026-09-28'), adj('4', 'Barang Kurang', 1, 500, '2026-09-28'), adj('5', 'Barang Lebih', 1, 0, '2026-09-28')];
  const ids = reversedIds(recs, [jr('J1', '2026-09-28', 500), jr('J2', '2026-09-28', 0, 500), jr('J3', '2026-09-28', 0, 500), jr('J4', '2026-09-28', 500), jr('J5', '2026-09-28', 0)]);
  assert.deepEqual([...ids], ['2', '4']);
});

test('nilai bulan: awal + masuk - keluar - rusak = akhir, dan sama dengan buku besar', () => {
  const data: any = {
    inventoryList: [{ bookId: 'c', initialStock: 0 }], books: [books[2]], purchaseOrders: [{ id: 'p', items: [] }], freightIn: [], journals: [], salesOrders: [],
    ledgerEntries: [{ bookId: 'c', type: 'purchase_received', qtyDelta: 4, unitCost: 500, refId: 'p', timestamp: at('2026-11-05') }, { bookId: 'c', type: 'purchase_received', qtyDelta: 2, unitCost: 800, refId: 'p', timestamp: at('2026-12-05') }, { bookId: 'c', type: 'damaged_stock', qtyDelta: -1, unitCost: 600, timestamp: at('2026-12-09') }],
    damagedRecords: [adj('1', 'Barang Rusak', 1, 600, '2026-12-09')],
  };
  const index = buildPerpetualIndex(data, now), rows = buildReportRows(index, data.books, '2026-12'), opening = valueOf(buildReportRows(index, data.books, '2026-11'));
  const f = monthFlow(index, rows, opening, '2026-12', data.damagedRecords);
  assert.deepEqual([f.opening, f.masuk, f.rusak, f.keluar, f.closing], [2000, 1600, 600, 0, 3000]);
  assert.deepEqual([f.qty.awal, f.qty.masuk, f.qty.keluar, f.qty.rusak, f.qty.akhir], [4, 2, 0, 1, 5]);
  assert.deepEqual(ledgerBalances([jr('1', '2026-11-05', 2000), jr('2', '2026-12-05', 1600), jr('3', '2026-12-09', 0, 600)], ['2026-10', '2026-11', '2026-12']), [0, 2000, 3000]);
});

test('cerita selisih', () => {
  const c = (m: string, gap: number) => checkOf(m, 100000 + gap, 100000);
  assert.equal(gapStory([c('2026-11', 0), c('2026-12', 9)]), 'Tersisa NT$ 0.09 karena pembulatan.');
  assert.equal(gapStory([c('2026-11', 0), c('2026-12', 0)]), 'Tidak ada selisih.');
  assert.equal(gapStory([c('2026-08', 0), c('2026-09', 5000), c('2026-10', 5000)]), 'Muncul di September, lalu tidak berubah.');
  assert.equal(gapStory([c('2026-11', 0), c('2026-12', 5000)]), 'Baru muncul di Desember.');
});

test('penyesuaian per bulan: opname satu tanggal jadi satu bundel', () => {
  const recs = [adj('1', 'Barang Lebih', 2, 500, '2026-09-28', { source: 'opname' }), adj('2', 'Barang Kurang', 1, 500, '2026-09-28', { source: 'opname' }), adj('3', 'Barang Rusak', 1, 300, '2026-09-16'), adj('4', 'Barang Rusak', 1, 300, '2026-10-01')];
  const g = adjustMonths(recs, true);
  assert.deepEqual(g.map((m) => [m.month, m.net, m.items.length]), [['2026-10', -300, 1], ['2026-09', 200, 2]]);
  assert.ok(isBundle(g[1].items[0]));
  assert.equal(adjustMonths(recs, false)[1].items.length, 3);
});

console.log(failed ? `\n${failed} gagal` : '\nSemua lolos');
process.exit(failed ? 1 : 0);
