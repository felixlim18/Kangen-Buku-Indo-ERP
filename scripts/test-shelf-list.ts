// Uji daftar Ambil & taruh di rak (src/lib/shelf-list.ts).
// Jalankan: npx tsx scripts/test-shelf-list.ts
import assert from 'node:assert/strict';
import { buildShelfLists, putText } from '../src/lib/shelf-list';
import type { SalesOrder } from '../src/types';

let failed = 0;
const test = (name: string, fn: () => void) => {
  try { fn(); console.log(`✓ ${name}`); } catch (e: any) { failed++; console.log(`✗ ${name}\n  ${e.message}`); }
};

const so = (o: Partial<SalesOrder>) => o as SalesOrder;
const now = new Date(2026, 11, 22, 14, 0);
const yesterday = new Date(2026, 11, 21, 10, 0);

const books = [
  { id: 'b1', bookName: 'Bumi', cover: 'c1', category: 'k1' },
  { id: 'b2', bookName: 'Pulang', category: ['k2'] },
  { id: 'b4', bookName: 'Atomic Habits' },
];
const packing = [
  { orderId: 'o1', order: so({ id: 'o1', customerName: 'PEMBELI A', items: [
    { bookId: 'b1', qty: 2 } as any, { bookId: 'b2', qty: 1 } as any, { bookId: 'b3', qty: 1, markedRefund: true } as any,
  ] }) },
  { orderId: 'o2', order: so({ id: 'o2', customerName: 'PEMBELI B', items: [{ bookId: 'b1', qty: 1 } as any] }) },
];
const purchaseOrders = [
  { purchaseCode: '#P1', bookId: 'b1', bookName: 'Bumi', status: 'received', receipts: [{ receivedDate: now, receivedQty: 1 }] },
  { purchaseCode: '#P2', bookId: 'b4', status: 'received', receipts: [{ receivedDate: { toDate: () => now }, items: [
    { bookId: 'b4', qtyReceived: 2, bookName: 'Atomic' }, { bookId: 'b2', qty: 3 },
  ] }] },
  { purchaseCode: '#P3', bookId: 'b5', bookName: 'Kemarin', status: 'received', receipts: [{ receivedDate: yesterday, receivedQty: 4 }] },
  { purchaseCode: '#P4', bookId: 'b6', bookName: 'Batal', status: 'cancelled', receipts: [{ receivedDate: now, receivedQty: 1 }] },
  { purchaseCode: '#P5', bookId: 'b7', bookName: 'Buku Tanpa Katalog', status: 'partial', receipts: [{ receivedDate: { seconds: now.getTime() / 1000 }, receivedQty: 1 }] },
];
const salesOrders = [
  so({ id: 'q1', status: 'draft', items: [{ bookId: 'b4', qty: 1 } as any] }),
  so({ id: 'q2', status: 'draft', isDraft: true, items: [{ bookId: 'b4', qty: 1 } as any] }),
  so({ id: 'q3', status: 'packed', items: [{ bookId: 'b2', qty: 1 } as any] }),
];
const lists = buildShelfLists({ packing, purchaseOrders, books, categoryNames: { k1: 'Sastra' }, salesOrders, now });

test('ambil dari rak: sama seperti hitungan lama', () => {
  assert.deepEqual(lists.fromShelf, [{
    bookId: 'b1', name: 'Bumi', cover: 'c1', qty: 2, total: 3, fromToday: 1, orderCount: 2,
    orderIds: ['o1', 'o2'], buyers: ['PEMBELI A', 'PEMBELI B'], category: 'Sastra',
  }]);
  assert.deepEqual(lists.fromToday.map((x) => [x.name, x.fromToday, x.qty, x.category]), [['Bumi', 1, 2, 'Sastra'], ['Pulang', 1, 0, 'Lainnya']]);
});
test('taruh di rak: datang hari ini dikurangi yang dipakai order Dikemas, urut judul', () => {
  assert.deepEqual(lists.toShelf.map((p) => [p.bookId, p.name, p.qty, p.received, p.used, p.pendingOrders, p.poCodes]), [
    ['b4', 'Atomic Habits', 2, 2, 0, 1, ['#P2']],
    ['b7', 'Buku Tanpa Katalog', 1, 1, 0, 0, ['#P5']],
    ['b2', 'Pulang', 2, 3, 1, 0, ['#P2']],
  ]);
});
test('taruh di rak: PO kemarin dan PO batal tidak ikut, buku yang habis dipakai tidak muncul', () => {
  const ids = lists.toShelf.map((p) => p.bookId);
  assert.equal(ids.includes('b5'), false);
  assert.equal(ids.includes('b6'), false);
  assert.equal(ids.includes('b1'), false);
});
test('keterangan baris taruh', () => {
  const by = (id: string) => lists.toShelf.find((p) => p.bookId === id)!;
  assert.equal(putText(by('b2')), 'Datang 3, 1 untuk order Dikemas');
  assert.equal(putText(by('b4')), 'Datang 2 dari #P2 · untuk 1 order Pending');
  assert.equal(putText(by('b7')), 'Datang 1 dari #P5');
});
test('tanpa order Dikemas: semua yang datang hari ini ditaruh', () => {
  const l = buildShelfLists({ packing: [], purchaseOrders, books, categoryNames: {}, salesOrders: [], now });
  assert.deepEqual(l.fromShelf, []);
  assert.deepEqual(l.toShelf.map((p) => [p.bookId, p.qty]), [['b4', 2], ['b7', 1], ['b1', 1], ['b2', 3]]);
});

if (failed) { console.log(`\n${failed} gagal`); process.exit(1); }
console.log('\nSemua lulus');
