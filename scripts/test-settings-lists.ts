// Uji aturan daftar pilihan di Pengaturan: nama dobel, pemilik order, dan nama yang dikunci.
// Jalankan: npx tsx scripts/test-settings-lists.ts
import assert from 'node:assert/strict';
import { byPosition, feeIsOn, itemFields, itemProblem, knownBy, normalizePlatform, ownsOrder, visibleItems, type ListItem, type Lists } from '../src/lib/settings-lists';

let failed = 0;
const test = (name: string, fn: () => void) => {
  try { fn(); console.log(`✓ ${name}`); } catch (e: any) { failed++; console.log(`✗ ${name}\n  ${e.message}`); }
};
const it = (id: string, name: string, extra: Partial<ListItem> = {}): ListItem => ({ id, name, ...extra });
const so = (extra: any): any => ({ id: 'x', items: [], ...extra });
const mkp = it('c1', 'Shopee', { orderCategory: 'Marketplace' }), direct = it('c2', 'Shopee', { orderCategory: 'Direct Order' });
const lists: Lists = {
  channel: [it('c0', 'WhatsApp', { orderCategory: 'Direct Order' }), mkp, direct],
  marketplace: [it('m1', 'Shopee')], platform: [it('p1', 'Shopee'), it('p2', '7-Eleven')], logistik: [], campaign: [], belanja: [],
};

test('Shopee dobel: order dibagi menurut jenisnya, masing-masing satu pemilik', () => {
  const a = so({ buyerType: 'marketplace', platformChannel: 'Shopee' }), b = so({ buyerType: 'langsung', platformChannel: 'Shopee' }), c = so({ buyerType: 'reseller', platformChannel: 'Shopee' });
  assert.deepEqual([a, b, c].map((o) => [ownsOrder('channel', mkp, lists, o), ownsOrder('channel', direct, lists, o)]), [[true, false], [false, true], [true, false]]);
});
test('nama tunggal memiliki semua ordernya, jenis apa pun', () => {
  assert.ok(ownsOrder('channel', lists.channel[0], lists, so({ buyerType: 'reseller' })));
  assert.ok(ownsOrder('platform', lists.platform[1], lists, so({ buyerType: 'marketplace' })));
});
test('platform dan marketplace bernama sama tidak berebut order', () => {
  const m = so({ buyerType: 'marketplace', platformOrder: 'Shopee' }), d = so({ buyerType: 'langsung', platformOrder: 'Shopee' }), old = so({ platformOrder: 'Shopee' });
  assert.deepEqual([m, d, old].map((o) => ownsOrder('platform', lists.platform[0], lists, o)), [false, true, false]);
  assert.deepEqual([m, d, old].map((o) => ownsOrder('marketplace', lists.marketplace[0], lists, o)), [true, false, true]);
});
test('nama dobel: yang lama tetap bisa diubah, yang baru ditolak', () => {
  assert.equal(itemProblem('channel', mkp, { ...mkp, color: '#000' }, lists.channel), null);
  assert.match(itemProblem('channel', null, it('n', ' shopee '), lists.channel)!, /sudah ada/);
  assert.match(itemProblem('channel', lists.channel[0], it('c0', 'SHOPEE'), lists.channel)!, /sudah ada/);
  assert.equal(itemProblem('channel', lists.channel[0], it('c0', 'Whatsapp'), lists.channel), null);
  assert.match(itemProblem('channel', null, it('n', '  '), [])!, /Isi namanya/);
});
test('biaya platform: data lama hanya iOPEN yang menyala, sesudah itu ikut saklarnya', () => {
  assert.deepEqual([it('a', 'IopenMall', { adminFee: 38 }), it('a', 'IopenMall'), it('b', 'FamiStore', { adminFee: 45 }), it('b', 'FamiStore', { adminFee: 45, feeOn: true }), it('a', 'IopenMall', { adminFee: 38, feeOn: false })].map(feeIsOn), [true, false, false, true, false]);
  const { adminFee, feeOn } = itemFields('platform', it('a', 'IopenMall', { adminFee: 38, feeOn: false })) as any;
  assert.deepEqual([adminFee, feeOn], [38, false], 'nominalnya tetap tersimpan saat dimatikan');
});
test('Meta Ads terkunci dua arah, tapi warnanya bisa diubah', () => {
  const meta = it('k', 'Meta Ads'), other = it('o', 'Tiktok Ads');
  assert.match(itemProblem('campaign', meta, it('k', 'Facebook Ads'), [meta])!, /Meta/);
  assert.match(itemProblem('campaign', other, it('o', 'Meta Ads'), [other])!, /Meta/);
  assert.equal(itemProblem('campaign', meta, { ...meta, color: '#000' }, [meta]), null);
  assert.equal(itemProblem('campaign', null, it('n', 'Meta Ads'), [other]), null);
});
test('mata uang terkunci kalau sudah dipakai PO atau jumlahnya belum diketahui', () => {
  const b = it('b', 'Toko', { currency: 'IDR' }), usd = { ...b, currency: 'USD' as const };
  assert.ok(itemProblem('belanja', b, usd, [b], 3));
  assert.ok(itemProblem('belanja', b, usd, [b], undefined));
  assert.equal(itemProblem('belanja', b, usd, [b], 0), null);
});
test('kolom yang ditulis hanya milik daftarnya', () => {
  assert.deepEqual(itemFields('marketplace', it('m', ' Lazada ', { adminFee: 5, currency: 'IDR' })), { name: 'Lazada', color: '#3B82F6' });
  assert.deepEqual(itemFields('platform', it('p', 'A')), { name: 'A', color: '#3B82F6', isCod: true, isTransfer: true, adminFee: 0, feeOn: false });
});
test('urutan, yang disembunyikan, dan nama yang dikenali', () => {
  assert.deepEqual([it('a', 'a'), it('b', 'b', { position: 1 }), it('c', 'c', { position: 0 })].sort(byPosition).map((x) => x.id), ['c', 'b', 'a']);
  assert.deepEqual(visibleItems([it('a', 'a', { hidden: true }), it('b', 'b')]).map((x) => x.id), ['b']);
  assert.ok(knownBy('platform', 'iopenmall')); assert.equal(knownBy('campaign', 'Shopee'), null);
  assert.equal(normalizePlatform('郵局'), 'Post Office'); assert.equal(normalizePlatform('FamiStore'), 'FamiStore');
});
if (failed) process.exit(1);
