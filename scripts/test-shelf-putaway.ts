// Uji penghitung centang Taruh di rak (src/lib/shelf-putaway.ts).
// Jalankan: npx tsx scripts/test-shelf-putaway.ts
import assert from 'node:assert/strict';
import { dayKey, isPut, putCount, putLastTouch, type PutawayDay } from '../src/lib/shelf-putaway';

let failed = 0;
const test = (name: string, fn: () => void) => {
  try { fn(); console.log(`✓ ${name}`); } catch (e: any) { failed++; console.log(`✗ ${name}\n  ${e.message}`); }
};

test('kunci hari memakai tanggal lokal, dua digit', () => {
  assert.equal(dayKey(new Date(2026, 0, 5, 23, 59)), '2026-01-05');
  assert.equal(dayKey(new Date(2026, 11, 22, 0, 0)), '2026-12-22');
});
test('sudah ditaruh: per kunci buku', () => {
  const day: PutawayDay = { put: { b1: true } };
  assert.equal(isPut(day, 'b1'), true);
  assert.equal(isPut(day, 'b2'), false);
  assert.equal(isPut(null, 'b1'), false);
  assert.equal(putCount(day, ['b1', 'b2', 'b3']), 1);
  assert.equal(putCount(null, ['b1']), 0);
});
test('terakhir dicentang', () => {
  assert.deepEqual(putLastTouch({ put: {}, updatedBy: 'Felix', updatedAt: 1000 }), { by: 'Felix', at: 1000 });
  assert.equal(putLastTouch({ put: {} }), null);
  assert.equal(putLastTouch(null), null);
});

if (failed) { console.log(`\n${failed} gagal`); process.exit(1); }
console.log('\nSemua lulus');
