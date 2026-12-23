// Aturan daftar Katalog Buku: isi baris, pencarian, urutan, harga massal, untung, kategori, dan riwayat harga.
// Modul ini murni (tanpa Firebase dan React): scripts/test-catalog.ts.
import type { Book, Category } from '../types';
import type { Act } from './activity-view';
import { getTimestampMs } from './order-dates';
import { bookShopeeIds } from './shopee-import';
import type { StockRow } from './stock-list';

/** Foto contoh yang dulu dipasang ke buku tanpa sampul. Dianggap belum ada sampul. */
const OLD_COVER = 'images.unsplash.com/photo-1543002588';
export const coverOf = (b: { cover?: string }): string => (b.cover && !b.cover.includes(OLD_COVER) ? b.cover : '');

export const PALETTE: [string, string][] = [['Biru', '#2563a8'], ['Toska', '#0f7a6c'], ['Ungu', '#6d4bc0'], ['Merah muda', '#b8337a'], ['Merah', '#b42318'], ['Jingga', '#c2410c'], ['Cokelat', '#7c5a1e'], ['Abu-abu', '#475569']];
/** Warna kategori baru: yang paling jarang dipakai */
export const nextColor = (cats: { color?: string }[]): string => {
  const used = (c: string) => cats.filter((x) => x.color === c).length;
  return PALETTE.map(([, c]) => c).reduce((a, b) => (used(b) < used(a) ? b : a));
};

// ===== Kategori =====
export interface Cat { id: string; name: string; color: string }
const same = (a?: string, b?: string) => (a || '').trim().toLowerCase() === (b || '').trim().toLowerCase();
export const findCat = <T extends { name: string }>(cats: T[], name: string): T | undefined => cats.find((c) => same(c.name, name));
const rawCats = (v: Book['category'] | undefined): string[] => (Array.isArray(v) ? v : v ? [v] : []).filter(Boolean);

/** Kategori di buku bisa berupa ID, atau nama dari data lama. Yang tidak terdaftar tetap ditampilkan dengan namanya. */
export const catsOf = (v: Book['category'] | undefined, cats: Category[]): Cat[] => {
  const out: Cat[] = [];
  for (const raw of rawCats(v)) {
    const c = cats.find((x) => x.id === raw) || findCat(cats, raw);
    const cat = c ? { id: c.id, name: c.name, color: c.color || '#6366f1' } : { id: raw, name: raw, color: '#6366f1' };
    if (!out.some((x) => x.id === cat.id)) out.push(cat);
  }
  return out;
};
/** Isi kolom category yang baru waktu satu kategori diganti nama (`to` = dirinya sendiri) atau dipindahkan. null = tidak berubah. */
export const moveCat = (v: Book['category'] | undefined, from: Category, to: string): string[] | null => {
  const raw = rawCats(v), next = [...new Set(raw.map((x) => (x === from.id || same(x, from.name) ? to : x)))];
  return next.length === raw.length && next.every((x, i) => x === raw[i]) ? null : next;
};

// ===== Baris =====
export interface BookRow {
  id: string; title: string; author: string; code: string; cover: string;
  cats: Cat[];
  /** Sen NTD. reseller 0 = sama dengan umum */
  mp: number; um: number; rs: number;
  min: number; active: boolean;
  shopeeId: string; websiteId: string;
  /** Bisa dicocokkan dengan order Shopee, termasuk lewat ID yang dipelajari dari Tarik Shopee */
  linked: boolean;
  desc: string; createdMs: number;
  /** null selama angka stok masih dimuat */
  stock: StockRow | null;
}
export const bookRows = (books: Book[], cats: Category[], stock: Map<string, StockRow> | null): BookRow[] => books.filter((b) => b?.bookName).map((b) => ({
  id: b.id, title: b.bookName, author: b.author || '', code: b.productId || '', cover: coverOf(b), cats: catsOf(b.category, cats),
  mp: b.shopeePrice || 0, um: b.generalPrice || 0, rs: b.resellerPrice || 0, min: b.minOrder || 0, active: b.isActive !== false,
  shopeeId: String(b.shopeeId || ''), websiteId: String(b.websiteId || ''), linked: bookShopeeIds(b).length > 0,
  desc: b.description || '', createdMs: getTimestampMs(b.createdAt) || 0, stock: stock?.get(b.id) || null,
}));

export const lacks = (r: BookRow): string[] => [!r.linked && 'Shopee ID', !r.websiteId && 'Website ID'].filter((x): x is string => !!x);

/** Semua kata harus ada di judul atau pengarang, urutan bebas. Kode dan ID baru dicocokkan mulai 4 huruf, supaya "5 menara" tidak memunculkan semua buku yang ID-nya berangka 5. */
export const matchesBook = (r: BookRow, text: string): boolean => {
  const t = `${r.title} ${r.author}`.toLowerCase(), codes = `${r.code} ${r.shopeeId} ${r.websiteId}`.toLowerCase();
  return text.toLowerCase().split(/\s+/).every((w) => t.includes(w) || (w.length >= 4 && codes.includes(w)));
};

export type Sort = 'baru' | 'laku' | 'judul' | 'mahal' | 'sisa';
export const SORTS: [Sort, string][] = [['baru', 'Terbaru'], ['laku', 'Paling laku'], ['judul', 'Judul A sampai Z'], ['mahal', 'Harga tertinggi'], ['sisa', 'Stok paling sedikit']];
const byTitle = (a: BookRow, b: BookRow) => a.title.localeCompare(b.title, 'id');
const byNew = (a: BookRow, b: BookRow) => b.code.localeCompare(a.code) || b.createdMs - a.createdMs;
const ORDER: Record<Sort, (a: BookRow, b: BookRow) => number> = {
  baru: byNew, judul: byTitle,
  laku: (a, b) => (b.stock?.laku || 0) - (a.stock?.laku || 0) || byTitle(a, b),
  mahal: (a, b) => b.mp - a.mp || byTitle(a, b),
  sisa: (a, b) => (a.stock?.sisa || 0) - (b.stock?.sisa || 0) || (b.stock?.laku || 0) - (a.stock?.laku || 0) || byTitle(a, b),
};
export const sortBooks = (rows: BookRow[], by: Sort): BookRow[] => [...rows].sort(ORDER[by]);

const flatTitle = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** Buku lain dengan judul yang sama, tanda baca dan huruf besar diabaikan */
export const sameTitle = <T extends { id: string; title: string }>(rows: T[], title: string, except = ''): T | undefined => {
  const n = flatTitle(title);
  return n ? rows.find((r) => r.id !== except && flatTitle(r.title) === n) : undefined;
};

// ===== Harga =====
/** Tulisan harga jadi sen. Kosong atau bukan angka = null. "1.200" dan "1,200" sama-sama seribu dua ratus. */
export const toCents = (text: string): number | null => {
  const t = String(text ?? '').replace(/nt\$|\s/gi, '');
  if (!/^-?\d[\d.,]*$/.test(t)) return null;
  const plain = /^-?\d{1,3}([.,]\d{3})+$/.test(t) ? t.replace(/[.,]/g, '') : /,\d{1,2}$/.test(t) ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
  const n = Number(plain);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
};
/** Sen jadi angka tanpa mata uang: 59900 -> "599", 59950 -> "599.5" */
export const price = (cents: number): string => (cents / 100 || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });

export const profit = (sell: number, cost: number): string => (cost > 0 && sell > 0 ? `${sell < cost ? 'Rugi' : 'Untung'} ${Math.round(Math.abs(sell - cost) / 100).toLocaleString('en-US')} (${Math.round((Math.abs(sell - cost) / sell) * 100)}%)` : '');

export type Way = 'plus' | 'pct' | 'set';
/** Harga massal, dibulatkan ke dolar penuh. 0 = tidak boleh disimpan. */
export const newPrice = (old: number, way: Way, value: number): number => {
  const nt = old / 100, v = way === 'plus' ? nt + value : way === 'pct' ? nt * (1 + value / 100) : value;
  return Math.max(0, Math.round(v)) * 100;
};

// ===== Riwayat harga =====
type Prices = Pick<Book, 'shopeePrice' | 'generalPrice' | 'resellerPrice'>;
/** Teks sebelum/sesudah di Kegiatan user. Bentuknya dibaca lagi oleh priceHistory, jadi jangan diubah. */
export const priceText = (b: Partial<Prices>): string => [`Shopee NT$ ${price(b.shopeePrice || 0)}`, `Umum NT$ ${price(b.generalPrice || 0)}`, ...(b.resellerPrice ? [`Reseller NT$ ${price(b.resellerPrice)}`] : [])].join(' · ');
export const pricesMoved = (a: Partial<Prices>, b: Partial<Prices>): boolean => (['shopeePrice', 'generalPrice', 'resellerPrice'] as const).some((k) => (a[k] || 0) !== (b[k] || 0));

export interface PriceChange { key: string; ms: number; who: string; label: string; from: string; to: string }
const LABEL: [string, string][] = [['Shopee', 'Marketplace'], ['Umum', 'Umum'], ['Reseller', 'Reseller']];
const readPrice = (text: string, name: string) => new RegExp(`${name} NT\\$ ([\\d.,]+)`).exec(text)?.[1] || '';
export const priceHistory = (acts: Act[]): PriceChange[] => acts.filter((a) => a.before && a.after).sort((a, b) => b.ms - a.ms).flatMap((a) => LABEL.flatMap(([name, label]) => {
  const from = readPrice(a.before, name), to = readPrice(a.after, name);
  return from === to ? [] : [{ key: `${a.id}-${name}`, ms: a.ms, who: a.name, label, from: from || 'sama dengan umum', to: to || 'sama dengan umum' }];
}));

// ===== Isian =====
/** Huruf pertama tiap kata dibesarkan, sisanya dibiarkan: "NKCTHI" tetap "NKCTHI". */
export const titleCase = (text: string): string => text.trim().replace(/(^|\s)(\S)/g, (_, gap, c) => gap + c.toUpperCase());
export const cleanDesc = (text: string): string => text.replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

/** Nama kategori dari jawaban AI: hanya yang terdaftar, paling banyak tiga. */
export const aiCats = <T extends { name: string }>(answer: string, cats: T[]): T[] => {
  const parts = String(answer || '').split(/[,;\n]/).map((x) => x.replace(/[*_`"“”[\].:-]+/g, ' ').replace(/\s+/g, ' ').trim());
  const flat = (x: string) => x.replace(/[*_`"“”[\].:-]+/g, ' ').replace(/\s+/g, ' ').trim();
  const exact = [...new Set(parts.map((x) => cats.find((c) => same(flat(c.name), x))).filter((c): c is T => !!c))];
  if (exact.length) return exact.slice(0, 3);
  // Tidak menurut dan menjawab dengan kalimat: ambil nama kategori yang disebut, yang paling dulu disebut di depan
  const t = ` ${String(answer || '').toLowerCase()} `, at = (c: T) => t.search(new RegExp(`(?<![\\p{L}\\p{N}])${c.name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'u'));
  return cats.filter((c) => at(c) >= 0).sort((a, b) => at(a) - at(b)).slice(0, 3);
};
