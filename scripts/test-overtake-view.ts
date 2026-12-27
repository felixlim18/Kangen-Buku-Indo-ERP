// Uji isi peringatan order lebih awal (src/lib/overtake-view.ts).
// Jalankan: npx tsx scripts/test-overtake-view.ts
import assert from 'node:assert/strict';
import { overtakeView } from '../src/lib/overtake-view';

let failed = 0;
const test = (name: string, fn: () => void) => {
  try { fn(); console.log(`✓ ${name}`); } catch (e: any) { failed++; console.log(`✗ ${name}\n  ${e.message}`); }
};
const at = (d: string) => ({ seconds: new Date(`${d}T12:00:00`).getTime() / 1000 });
const now = new Date('2026-12-21T09:00:00').getTime();
const T: Record<string, string> = { a: 'Laut Bercerita', b: 'Cantik Itu Luka', c: 'Bumi Manusia' };
const so = (code: string, date: string, name: string, items: [string, number][], extra: any = {}): any => ({
  id: code, orderCode: code, orderDate: at(date), status: 'draft', customerName: name, platformChannel: 'Shopee', paymentMethod: 'COD',
  items: items.map(([bookId, qty]) => ({ bookId, bookName: T[bookId] || 'Judul asing', qty })), ...extra,
});
const rina = (extra: any = {}) => so('#S1', '2026-12-12', 'RINA WIJAYA', [['a', 1], ['c', 1]], extra);
const siti = (extra: any = {}) => so('#S2', '2026-12-20', 'Siti Rahma', [['a', 1], ['b', 1]], extra);
const po = [{ status: 'pending', purchaseDate: at('2026-12-14'), items: [{ bookId: 'c', qty: 2 }] }];
const deps = (stock: Record<string, number>, purchaseOrders: any[] = po) => ({
  stockOf: (id: string) => stock[id] || 0, purchaseOrders, now, isUnpaidTransfer: (o: any) => o.paymentMethod === 'Transfer',
});
const hit = (order: any, ...bookIds: string[]) => ({ order, bookIds });

test('contoh 12 Des dan 20 Des', () => {
  const v = overtakeView(siti(), [hit(rina(), 'a')], deps({ a: 1, b: 3 }));
  assert.equal(v.title, 'Ada order lebih awal yang belum dikirim');
  assert.equal(`${v.lead} ${v.text}`, 'Laut Bercerita tinggal 1 di gudang. Kalau dipakai untuk Siti Rahma, order Rina Wijaya dari 12 Des harus menunggu stok lagi.');
  assert.deepEqual([v.older[0].date, v.older[0].age, v.older[0].code], ['12 Des', '9 hari lalu', 'Shopee #S1']);
  assert.deepEqual(v.older[0].books.map((b) => [b.name, b.state, b.note, b.hit]), [
    ['Laut Bercerita', 'Ada 1', '', true], ['Bumi Manusia', 'Belum ada stok', 'Sudah dipesan ke supplier 14 Des', false],
  ]);
  assert.deepEqual(v.mine.books.map((b) => [b.name, b.state, b.tone, b.hit]), [
    ['Laut Bercerita', 'Memakai stok terakhir', 'amber', true], ['Cantik Itu Luka', 'Ada 3 di gudang', 'green', false],
  ]);
  assert.deepEqual([v.confirm, v.split?.label], ['Tetap kemas untuk Siti', 'Kirim sebagian ke Rina dulu']);
});
test('belum dipesan ke supplier disebut', () => {
  assert.equal(overtakeView(siti(), [hit(rina(), 'a')], deps({ a: 1 }, [])).older[0].books[1].note, 'Belum dipesan ke supplier');
});
test('pembeli yang sama', () => {
  const v = overtakeView(siti({ customerName: 'Rina Wijaya' }), [hit(rina(), 'a')], deps({ a: 1, b: 1 }));
  assert.ok(v.text.endsWith('Kalau dipakai untuk order ini, order 12 Des dari pembeli yang sama harus menunggu stok lagi.'), v.text);
  assert.deepEqual([v.confirm, v.split?.label], ['Tetap kemas order ini', 'Kirim sebagian order 12 Des dulu']);
});
test('beberapa order lebih awal', () => {
  const v = overtakeView(siti(), [hit(rina(), 'a'), hit(so('#S3', '2026-12-15', 'Budi', [['a', 1], ['c', 1]]), 'a')], deps({ a: 1, b: 1 }));
  assert.equal(v.title, 'Ada 2 order lebih awal yang belum dikirim');
  assert.ok(v.text.includes('2 order lebih awal harus menunggu'), v.text);
});
test('kirim sebagian tidak ditawarkan kalau tidak masuk akal', () => {
  const split = (order: any, stock = { a: 1, b: 1 } as Record<string, number>) => overtakeView(siti(), [hit(order, 'a')], deps(stock)).split;
  assert.equal(split(rina({ paymentMethod: 'Transfer' })), null);          // belum dibayar
  assert.equal(split(rina({ needsData: true })), null);
  assert.equal(split(so('#S1', '2026-12-12', 'Rina', [['a', 1]])), null);   // semua bukunya sudah ada
  assert.equal(split(so('#S1', '2026-12-12', 'Rina', [['a', 2], ['c', 1]])), null); // tidak ada yang cukup
  assert.equal(split(so('#S1', '2026-12-12', 'Rina', [['a', 1], ['unknown', 1]])), null);
});
test('jumlah lebih dari satu dan nama akun panjang', () => {
  const v = overtakeView(siti({ customerName: '', customerPlatformName: 'pembeli_buku_1988' }), [hit(so('#S1', '2026-12-12', 'Rina', [['a', 2]]), 'a')], deps({ a: 2, b: 1 }));
  assert.deepEqual([v.older[0].books[0].name, v.mine.books[0].state, v.confirm], ['Laut Bercerita ×2', 'Tersisa 1 setelah dikemas', 'Tetap kemas order ini']);
});

if (failed) { console.log(`\n${failed} gagal`); process.exit(1); }
console.log('\nSemua lulus');
