// Impor dan ekspor CSV Katalog Buku. planImport hanya menghitung apa yang akan berubah; yang menyimpan CatalogTab.
// Modul ini murni (tanpa Firebase dan React): scripts/test-catalog.ts.
import type { Book, Category } from '../types';
import { catsOf, coverOf, findCat, price, sameTitle, toCents } from './catalog-list';

/** Dipilih titik koma kalau di baris judulnya lebih banyak dari koma (Excel berbahasa Indonesia). */
export const parseCsv = (input: string): string[][] => {
  const text = input.replace(/^\uFEFF/, ''), head = text.split('\n')[0] || '';
  const sep = (head.match(/;/g) || []).length > (head.match(/,/g) || []).length ? ';' : ',';
  const out: string[][] = [];
  let row: string[] = [], cell = '', quoted = false;
  const endCell = () => { row.push(cell.trim()); cell = ''; };
  const endRow = () => { endCell(); out.push(row); row = []; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') { if (quoted && text[i + 1] === '"') { cell += '"'; i++; } else quoted = !quoted; }
    else if (quoted) cell += c;
    else if (c === sep) endCell();
    else if (c === '\n') endRow();
    else if (c === '\r') { if (text[i + 1] !== '\n') endRow(); }
    else cell += c;
  }
  if (cell || row.length) endRow();
  return out;
};

type Field = 'code' | 'title' | 'author' | 'cats' | 'mp' | 'um' | 'rs' | 'min' | 'cover' | 'shopeeId' | 'websiteId' | 'desc';
const HEAD: [Field, string, string[]][] = [
  ['code', 'Product ID', ['product id', 'id produk', 'product_id']],
  ['title', 'Nama Buku', ['nama buku', 'nama', 'judul', 'book name', 'title']],
  ['author', 'Pengarang', ['pengarang', 'author', 'penulis']],
  ['cats', 'Kategori', ['kategori', 'category']],
  ['mp', 'Shopee Price (TWD)', ['shopee price', 'harga shopee', 'harga marketplace']],
  ['um', 'General Price (TWD)', ['general price', 'harga umum']],
  ['rs', 'Reseller Price (TWD)', ['reseller price', 'harga reseller']],
  ['min', 'Safety Stock', ['safety stock', 'stok aman', 'stok minimum', 'min order']],
  ['cover', 'Link Cover', ['cover']],
  ['shopeeId', 'Shopee SKU', ['shopee sku', 'shopee id', 'sku shopee']],
  ['websiteId', 'Website SKU', ['website sku', 'website id', 'sku website']],
  ['desc', 'Deskripsi', ['deskripsi', 'description', 'catatan']],
];

const csv = (rows: string[][]): string => `\uFEFF${rows.map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n')}`;
const plain = (cents?: number) => (cents ? price(cents).replace(/,/g, '') : '');
const catCell = (b: Book, cats: Category[]) => catsOf(b.category, cats).map((c) => c.name).join(', ');
export const exportCsv = (books: Book[], cats: Category[]): string => csv([HEAD.map(([, h]) => h), ...books.map((b) => [
  b.productId || '', b.bookName, b.author || '', catCell(b, cats), plain(b.shopeePrice), plain(b.generalPrice), plain(b.resellerPrice), String(b.minOrder || 0), coverOf(b), String(b.shopeeId || ''), String(b.websiteId || ''), b.description || '',
])]);
export const sampleCsv = (): string => csv([HEAD.map(([, h]) => h), ['', 'Laskar Pelangi', 'Andrea Hirata', 'Novel', '529', '500', '', '3', '', '', '', 'Contoh, hapus baris ini']]);

/** Yang diisi di file. Yang tidak ada di sini tidak diubah. */
export interface Patch { bookName?: string; author?: string; cats?: string[]; shopeePrice?: number; generalPrice?: number; resellerPrice?: number; minOrder?: number; cover?: string; shopeeId?: string; websiteId?: string; description?: string }
export interface Diff { label: string; from: string; to: string }
export interface Change { line: number; book: Book; patch: Patch; diffs: Diff[] }
export interface Fresh { line: number; code: string; title: string; patch: Patch; /** Buku di katalog dengan judul yang sama */ twin?: Book; twinChange?: Change }
export interface Plan { rows: number; changes: Change[]; twins: Fresh[]; fresh: Fresh[]; newCats: string[]; same: number; skipped: { line: number; why: string }[]; notes: string[] }

const LABEL: Record<keyof Patch, string> = { bookName: 'Judul', author: 'Pengarang', cats: 'Kategori', shopeePrice: 'Marketplace', generalPrice: 'Umum', resellerPrice: 'Reseller', minOrder: 'Stok minimum', cover: 'Sampul', shopeeId: 'Shopee ID', websiteId: 'Website ID', description: 'Deskripsi' };
const MONEY = ['shopeePrice', 'generalPrice', 'resellerPrice'];
const cut = (v: string) => (v.length > 60 ? `${v.slice(0, 57)}…` : v || 'kosong');

/** Yang benar-benar berbeda dari buku di katalog */
const changeOf = (line: number, book: Book, patch: Patch, cats: Category[]): Change => {
  const out: Patch = {}, diffs: Diff[] = [];
  for (const k of Object.keys(patch) as (keyof Patch)[]) {
    if (patch[k] === undefined) continue;
    if (k === 'cats') {
      const old = catsOf(book.category, cats).map((c) => c.name), next = patch.cats!;
      const key = (l: string[]) => l.map((x) => x.toLowerCase()).sort().join('|');
      if (key(old) !== key(next)) { out.cats = next; diffs.push({ label: LABEL.cats, from: old.join(', ') || 'kosong', to: next.join(', ') }); }
      continue;
    }
    const old = book[k] ?? (typeof patch[k] === 'number' ? 0 : ''), next = patch[k]!;
    const flat = (v: unknown) => String(v).replace(/\r\n?/g, '\n').trim();
    if (flat(old) === flat(next)) continue;
    (out as any)[k] = next;
    diffs.push({ label: LABEL[k], from: MONEY.includes(k) ? price(old as number) : cut(String(old)), to: MONEY.includes(k) ? price(next as number) : cut(String(next)) });
  }
  return { line, book, patch: out, diffs };
};

export const planImport = (text: string, books: Book[], cats: Category[]): Plan | { error: string } => {
  const all = parseCsv(text);
  const head = (all[0] || []).map((h) => h.toLowerCase());
  const col: Partial<Record<Field, number>> = {};
  for (const [f, , names] of HEAD) {
    const at = names.map((n) => head.indexOf(n)).find((i) => i >= 0) ?? names.map((n) => head.findIndex((h, i) => h.includes(n) && !Object.values(col).includes(i))).find((i) => i >= 0);
    if (at !== undefined) col[f] = at;
  }
  if (col.title === undefined && col.code === undefined) return { error: 'Kolom "Nama Buku" tidak ada di baris pertama. Pakai file dari Ekspor katalog atau Unduh contoh.' };
  const plan: Plan = { rows: 0, changes: [], twins: [], fresh: [], newCats: [], same: 0, skipped: [], notes: [] };
  const byCode = new Map(books.filter((b) => b.productId).map((b) => [b.productId!.toLowerCase(), b]));
  const titles = books.filter((b) => b.bookName).map((b) => ({ id: b.id, title: b.bookName, book: b }));
  const seenCode = new Map<string, number>(), seenNew: { id: string; title: string }[] = [];

  all.slice(1).forEach((r, i) => {
    if (r.every((v) => !v)) return;
    const line = i + 2, get = (f: Field) => (col[f] === undefined ? '' : (r[col[f]!] || '').trim());
    plan.rows++;
    const skip = (why: string) => { plan.skipped.push({ line, why }); };
    const code = get('code'), title = get('title'), known = code ? byCode.get(code.toLowerCase()) : undefined;
    if (!known && !title) return skip(code ? `Product ID ${code} tidak ada di katalog dan judulnya kosong` : 'judulnya kosong');
    if (code) {
      const before = seenCode.get(code.toLowerCase());
      if (before) return skip(`Product ID-nya sama dengan baris ${before}`);
      seenCode.set(code.toLowerCase(), line);
    }

    const patch: Patch = {};
    if (title) patch.bookName = title;
    for (const [f, k] of [['author', 'author'], ['cover', 'cover'], ['desc', 'description']] as const) if (get(f)) patch[k] = get(f);
    for (const f of ['shopeeId', 'websiteId'] as const) {
      const v = get(f);
      // Excel mengubah angka panjang jadi 2.45633E+10; angka aslinya sudah hilang
      if (/^\d+([.,]\d+)?e\+?\d+$/i.test(v)) plan.notes.push(`Baris ${line}: ${LABEL[f]} tidak diubah, karena Excel menyingkatnya jadi ${v}.`);
      else if (v) patch[f] = v;
    }
    for (const [f, k] of [['mp', 'shopeePrice'], ['um', 'generalPrice'], ['rs', 'resellerPrice']] as const) {
      const v = get(f), c = toCents(v);
      if (v && (c === null || c < 0)) return skip(`harga "${v}" bukan angka`);
      if (c !== null) patch[k] = c;
    }
    const min = get('min');
    if (min) {
      const n = toCents(min);
      if (n === null || n < 0) return skip(`stok minimum "${min}" bukan angka`);
      patch.minOrder = Math.round(n / 100);
    }
    const catText = get('cats');
    // Nama kategori boleh mengandung koma, jadi dicocokkan utuh dulu
    if (catText && known && catText.toLowerCase() === catCell(known, cats).toLowerCase()) patch.cats = catsOf(known.category, cats).map((c) => c.name);
    else if (catText) patch.cats = (findCat(cats, catText) ? [catText] : catText.split(',')).map((x) => x.trim()).filter(Boolean).map((x) => findCat(cats, x)?.name || x).filter((x, n, l) => l.findIndex((y) => y.toLowerCase() === x.toLowerCase()) === n);

    if (known) {
      const c = changeOf(line, known, patch, cats);
      if (c.diffs.length) plan.changes.push(c); else plan.same++;
      return;
    }
    const twice = sameTitle(seenNew, title);
    if (twice) return skip(`judulnya sama dengan baris ${twice.id}`);
    seenNew.push({ id: String(line), title });
    const f: Fresh = { line, code, title, patch }, twin = sameTitle(titles, title)?.book;
    if (!twin) { plan.fresh.push(f); return; }
    plan.twins.push({ ...f, twin, twinChange: changeOf(line, twin, { ...patch, bookName: undefined } as Patch, cats) });
  });

  // Kategori yang hanya ada di buku lama dan tidak terdaftar bukan kategori baru dari file ini
  for (const name of [...plan.changes, ...plan.twins, ...plan.fresh].flatMap((x) => x.patch.cats || [])) if (!findCat(cats, name) && !plan.newCats.some((n) => n.toLowerCase() === name.toLowerCase())) plan.newCats.push(name);
  return plan;
};

export type TwinChoice = 'ubah' | 'baru' | 'lewati';
/** Nama kategori jadi ID. `pick`: 'buat' = ID kategori yang baru dibuat ada di `made`, '' = jangan dipakai, selain itu ID kategori tujuan. */
export const catIds = (names: string[], cats: Category[], pick: Record<string, string>, made: Record<string, string>): string[] => [...new Set(names.map((n) => findCat(cats, n)?.id || (pick[n.toLowerCase()] === 'buat' || pick[n.toLowerCase()] === undefined ? made[n.toLowerCase()] : pick[n.toLowerCase()])).filter(Boolean))];
