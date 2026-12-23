// Uji aturan Katalog Buku (src/lib/catalog-list.ts dan catalog-import.ts).
// Jalankan: npx tsx scripts/test-catalog.ts
import assert from 'node:assert/strict';
import { fromLog } from '../src/lib/activity-view';
import { catIds, exportCsv, parseCsv, planImport, sampleCsv, type Plan } from '../src/lib/catalog-import';
import { aiCats, bookRows, catsOf, coverOf, lacks, matchesBook, moveCat, newPrice, nextColor, PALETTE, price, priceHistory, priceText, pricesMoved, profit, sameTitle, sortBooks, titleCase, toCents } from '../src/lib/catalog-list';

let failed = 0;
const test = (name: string, fn: () => void) => {
  try { fn(); console.log(`✓ ${name}`); } catch (e: any) { failed++; console.log(`✗ ${name}\n  ${e.message}`); }
};
const cats: any[] = [{ id: 'k1', name: 'Novel Sastra', color: '#2563a8' }, { id: 'k2', name: 'Sejarah' }, { id: 'k3', name: 'Bisnis, Uang' }, { id: 'k4', name: 'Anak' }];
const book = (id: string, title: string, x: any = {}): any => ({ id, productId: `KB-261201-${id}`, bookName: title, bookNameLower: title.toLowerCase(), author: 'Penulis', category: ['k1'], shopeePrice: 59900, generalPrice: 57000, minOrder: 0, description: '', cover: '', isActive: true, ...x });
const books = [book('0001', 'Laut Bercerita', { shopeeId: '24563310987', websiteId: '2104' }), book('0002', 'NKCTHI', { category: 'Sejarah', resellerPrice: 50000 }), book('0003', 'Uang & Kita', { category: ['k3', 'k2'], shopeeIds: ['1:2'], isActive: false })];
const stock = (o: Record<string, [sisa: number, laku: number]>): any => new Map(Object.entries(o).map(([id, [sisa, laku]]) => [id, { id, sisa, laku }]));
const plan = (text: string): Plan => { const p = planImport(text, books, cats); if ('error' in p) throw new Error(p.error); return p; };
const H = 'Product ID,Nama Buku,Pengarang,Kategori,Shopee Price (TWD),General Price (TWD),Safety Stock,Shopee SKU';

test('kategori: ID, nama lama, dan yang tidak terdaftar', () => {
  assert.deepEqual(catsOf(['k1', 'sejarah', 'k2'], cats).map((c) => c.id), ['k1', 'k2']);
  assert.equal(catsOf('Hantu', cats)[0].name, 'Hantu');
  assert.deepEqual(catsOf(undefined, cats), []);
});
test('ganti nama kategori: buku yang menyimpan nama lama ikut memakai ID', () => {
  assert.deepEqual(moveCat('Sejarah', cats[1], 'k2'), ['k2']);
  assert.equal(moveCat(['k1', 'k2'], cats[1], 'k2'), null);
  assert.deepEqual(moveCat(['k1', 'k2'], cats[1], 'k1'), ['k1']);
  assert.equal(moveCat(['k1'], cats[1], 'k4'), null);
});
test('cari: semua kata, di judul, pengarang, kode, atau ID', () => {
  const [a] = bookRows(books, cats, null);
  assert.ok(matchesBook(a, 'bercerita laut') && matchesBook(a, 'penulis laut') && matchesBook(a, '24563310987') && matchesBook(a, 'kb-261201-0001'));
  assert.ok(!matchesBook(a, 'laut biru') && !matchesBook(a, 'laut 210') && matchesBook(a, 'laut 2104'));
});
test('urutan dan kekurangan', () => {
  const rows = bookRows(books, cats, stock({ '0001': [5, 1], '0002': [-1, 9], '0003': [0, 0] }));
  const ids = (s: any) => sortBooks(rows, s).map((r) => r.id).join();
  assert.equal(ids('baru'), '0003,0002,0001'); assert.equal(ids('laku'), '0002,0001,0003'); assert.equal(ids('sisa'), '0002,0003,0001'); assert.equal(ids('judul'), '0001,0002,0003');
  assert.deepEqual(rows.map(lacks), [[], ['Shopee ID', 'Website ID'], ['Website ID']]);
  assert.equal(rows[2].active, false);
});
test('sampul contoh lama dianggap kosong', () => {
  assert.equal(coverOf({ cover: 'https://images.unsplash.com/photo-1543002588-bfa74002ed7e?w=400&q=80' }), '');
  assert.equal(coverOf({ cover: 'https://x/y.jpg' }), 'https://x/y.jpg');
});
test('judul yang sama', () => {
  const rows = books.map((b) => ({ id: b.id, title: b.bookName }));
  assert.equal(sameTitle(rows, ' laut  bercerita! ')?.id, '0001');
  assert.equal(sameTitle(rows, 'Laut Bercerita', '0001'), undefined);
  assert.equal(sameTitle(rows, ''), undefined);
});
test('membaca tulisan harga', () => {
  assert.deepEqual(['599', '1,200', '1.200', '599.5', '599,5', 'NT$ 620', '1.234,50', '', 'gratis', '5a'].map(toCents), [59900, 120000, 120000, 59950, 59950, 62000, 123450, null, null, null]);
  assert.equal(price(120000), '1,200');
});
test('harga massal dan untung', () => {
  assert.equal(newPrice(59900, 'plus', 30), 62900); assert.equal(newPrice(59900, 'plus', -700), 0);
  assert.equal(newPrice(59900, 'pct', 5), 62900); assert.equal(newPrice(59900, 'set', 450), 45000);
  assert.equal(profit(59900, 27100), 'Untung 328 (55%)'); assert.equal(profit(20000, 25000), 'Rugi 50 (25%)'); assert.equal(profit(59900, 0), '');
});
test('riwayat harga dibaca dari catatan kegiatan, juga catatan lama tanpa reseller', () => {
  const act = (id: string, s: number, before: string, after: string) => fromLog(id, { timestamp: { seconds: s }, userDisplayName: 'Fina', before, after });
  const h = priceHistory([
    act('1', 10, 'Shopee NT$ 579 · Umum NT$ 570', 'Shopee NT$ 1,599 · Umum NT$ 570'),
    act('2', 20, priceText({ shopeePrice: 59900, generalPrice: 57000 }), priceText({ shopeePrice: 59900, generalPrice: 58000, resellerPrice: 50000 })), act('3', 30, '', ''),
  ]);
  assert.deepEqual(h.map((x) => [x.label, x.from, x.to]), [['Umum', '570', '580'], ['Reseller', 'sama dengan umum', '500'], ['Marketplace', '579', '1,599']]);
  assert.ok(pricesMoved({ shopeePrice: 1 }, { shopeePrice: 2 }) && !pricesMoved({ resellerPrice: 0 }, {}));
});
test('huruf besar di judul dipertahankan', () => { assert.equal(titleCase('  nkcthi NKCTHI (edisi baru)'), 'Nkcthi NKCTHI (edisi Baru)'); });
test('saran AI: hanya kategori yang terdaftar', () => {
  assert.deepEqual(aiCats('**Sejarah**, novel sastra, Horor', cats).map((c) => c.id), ['k2', 'k1']);
  assert.deepEqual(aiCats('Buku ini cocok masuk Sejarah, bukan Kanak-kanak.', cats).map((c) => c.id), ['k2']);
  assert.deepEqual(aiCats('Anakonda', cats), []);
});
test('warna kategori baru', () => { assert.equal(nextColor([{ color: PALETTE[0][1] }]), PALETTE[1][1]); });

test('CSV: tanda kutip, baris baru di dalam sel, titik koma, BOM', () => {
  assert.deepEqual(parseCsv('\uFEFFa,b\r\n"x ""y"", z","1\n2"\r\n'), [['a', 'b'], ['x "y", z', '1\n2']]);
  assert.deepEqual(parseCsv('a;b\n1,5;2'), [['a', 'b'], ['1,5', '2']]);
});
test('ekspor lalu impor lagi: tidak ada yang berubah', () => {
  const p = plan(exportCsv([...books, book('0004', 'Deskripsi', { description: 'satu\r\n\r\ndua "tiga"' })], cats).replace(/0004/g, '0001').split('\n').slice(0, 4).join('\n'));
  assert.deepEqual([p.same, p.changes.length, p.fresh.length, p.skipped.length, p.newCats.length], [3, 0, 0, 0, 0]);
});
test('yang berubah saja yang disimpan, sel kosong tidak menghapus', () => {
  const p = plan(`${H}\nKB-261201-0001,,,,629,,2,`);
  assert.deepEqual(p.changes[0].patch, { shopeePrice: 62900, minOrder: 2 });
  assert.deepEqual(p.changes[0].diffs, [{ label: 'Marketplace', from: '599', to: '629' }, { label: 'Stok minimum', from: '0', to: '2' }]);
});
test('huruf besar di judul CSV tidak diubah', () => {
  const p = plan(`${H}\n,NKCTHI Jilid 2,,Anak,480,450,,\nKB-261201-0002,NKCTHI,,,,,,`);
  assert.equal(p.fresh[0].patch.bookName, 'NKCTHI Jilid 2'); assert.equal(p.same, 1);
});
test('judul yang sudah ada tanpa Product ID ditanyakan dulu', () => {
  const p = plan(`${H}\n,laut bercerita,,,650,,,`);
  assert.equal(p.fresh.length, 0); assert.equal(p.twins[0].twin!.id, '0001');
  assert.deepEqual(p.twins[0].twinChange!.patch, { shopeePrice: 65000 });
});
test('baris yang dilewati beserta alasannya', () => {
  const p = plan(`${H}\n,,Fina,,1,1,,\n,Buku A,,,abc,,,\n,Buku B,,,1,1,,\n,buku b,,,1,1,,\nKB-261201-0001,,,,1,,,\nkb-261201-0001,,,,2,,,\n,,,,,,,`);
  assert.deepEqual(p.skipped.map((s) => s.line), [2, 3, 5, 7]); assert.equal(p.rows, 6);
});
test('ID yang dirusak Excel tidak dipakai', () => {
  const p = plan(`${H}\nKB-261201-0001,,,,,,,2.45633E+10`);
  assert.equal(p.changes.length, 0); assert.equal(p.same, 1); assert.equal(p.notes.length, 1);
});
test('kategori belum terdaftar, dan nama kategori yang mengandung koma', () => {
  const p = plan(`${H}\n,Buku A,,"Parenting, anak, parenting",1,1,,\n,Buku B,,"Bisnis, Uang",1,1,,`);
  assert.deepEqual(p.newCats, ['Parenting']); assert.deepEqual(p.fresh[0].patch.cats, ['Parenting', 'Anak']); assert.deepEqual(p.fresh[1].patch.cats, ['Bisnis, Uang']);
  assert.deepEqual(catIds(['Parenting', 'Anak'], cats, {}, { parenting: 'baru' }), ['baru', 'k4']);
  assert.deepEqual(catIds(['Parenting', 'Anak'], cats, { parenting: 'k4' }, {}), ['k4']);
  assert.deepEqual(catIds(['Parenting', 'Anak'], cats, { parenting: '' }, {}), ['k4']);
});
test('file yang salah', () => {
  assert.ok('error' in planImport('a,b\n1,2', books, cats)); assert.ok('error' in planImport('', books, cats));
  assert.equal(plan(sampleCsv()).fresh.length, 1);
});
if (failed) { console.log(`\n${failed} gagal`); process.exit(1); }
console.log('\nSemua lulus');
