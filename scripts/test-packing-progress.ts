// Uji penghitung centang Ambil dari rak dan Checklist packing (src/lib/packing-progress.ts).
// Jalankan: npx tsx scripts/test-packing-progress.ts
import assert from 'node:assert/strict';
import { bookKey, isPacked, isPicked, lastTouch, type ProgressMap } from '../src/lib/packing-progress';

let failed = 0;
const test = (name: string, fn: () => void) => {
  try { fn(); console.log(`✓ ${name}`); } catch (e: any) { failed++; console.log(`✗ ${name}\n  ${e.message}`); }
};

test('kunci buku: bookId, kalau kosong nama buku', () => {
  assert.equal(bookKey({ bookId: 'b1', bookName: 'Pulang' }), 'b1');
  assert.equal(bookKey({ bookId: '', bookName: 'Pulang' }), 'Pulang');
  assert.equal(bookKey({}), '');
});
test('diambil: baru terhitung kalau semua order yang butuh sudah dicentang', () => {
  const map: ProgressMap = { o1: { picked: { b1: true }, packed: {} } };
  assert.equal(isPicked(map, 'b1', ['o1', 'o2']), false);
  assert.equal(isPicked({ ...map, o2: { picked: { b1: true }, packed: {} } }, 'b1', ['o1', 'o2']), true);
  assert.equal(isPicked(map, 'b1', []), false);
});
test('dikemas: per order per buku', () => {
  const map: ProgressMap = { o1: { picked: {}, packed: { b1: true } } };
  assert.equal(isPacked(map, 'o1', 'b1'), true);
  assert.equal(isPacked(map, 'o1', 'b2'), false);
  assert.equal(isPacked(map, 'o9', 'b1'), false);
});
test('terakhir disentuh: yang paling baru di antara order itu', () => {
  const map: ProgressMap = {
    o1: { picked: {}, packed: {}, updatedBy: 'Felix', updatedAt: 100 },
    o2: { picked: {}, packed: {}, updatedBy: 'Staf', updatedAt: 200 },
  };
  assert.deepEqual(lastTouch(map, ['o1', 'o2']), { by: 'Staf', at: 200 });
  assert.equal(lastTouch(map, ['o3']), null);
});

if (failed) { console.log(`\n${failed} gagal`); process.exit(1); }
console.log('\nSemua lulus');
