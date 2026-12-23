// Uji aturan catatan Felix dan Admin (src/lib/notes.ts).
// Jalankan: npx tsx scripts/test-notes.ts
import assert from 'node:assert/strict';
import { doneLabel, doneNotesFor, noteTo, openNotesFor, sideOf } from '../src/lib/notes';

let failed = 0;
const test = (name: string, fn: () => void) => {
  try { fn(); console.log(`✓ ${name}`); } catch (e: any) { failed++; console.log(`✗ ${name}\n  ${e.message}`); }
};
const at = (d: string) => ({ seconds: new Date(d).getTime() / 1000 });
const note = (id: string, who: string, x: any = {}): any => ({ id, txt: id, who, authorName: who, when: '', pin: false, read: false, createdAt: at('2026-12-20T09:00:00'), ...x });
const ids = (l: any[]) => l.map((n) => n.id).join(',');

test('catatan lama tanpa penerima masuk ke lawan penulisnya', () => {
  assert.equal(noteTo(note('a', 'felix')), 'admin');
  assert.equal(noteTo(note('b', 'admin')), 'felix');
  assert.equal(noteTo(note('c', 'felix', { to: 'felix' })), 'felix');
});
test('yang belum selesai: hanya untuk penerimanya, terbaru dulu', () => {
  const list = [note('lama', 'felix'), note('baru', 'felix', { to: 'admin', createdAt: at('2026-12-24T09:00:00') }), note('beres', 'felix', { read: true }), note('lain', 'admin')];
  assert.equal(ids(openNotesFor(list, 'admin')), 'baru,lama');
  assert.equal(ids(openNotesFor(list, 'felix')), 'lain');
  assert.equal(ids(doneNotesFor(list, 'admin')), 'beres');
});
test('keterangan selesai', () => {
  assert.equal(doneLabel(note('a', 'felix', { read: true })), 'Sudah selesai');
  assert.equal(doneLabel(note('a', 'felix', { read: true, doneAt: at('2026-12-24T08:05:00'), doneBy: 'Rina' })), 'Dicentang Rina, 24 Des, 08:05');
});
test('partner tidak ikut', () => { assert.equal(sideOf('owner'), 'felix'); assert.equal(sideOf('staff'), 'admin'); assert.equal(sideOf('partner'), null); });
process.exit(failed ? 1 : 0);
