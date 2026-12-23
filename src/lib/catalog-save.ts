// Semua yang menulis ke katalog dan kategori. Catatan kegiatan ditulis satu batch dengan perubahannya,
// supaya riwayat harga di rincian buku tidak pernah ketinggalan dari harganya.
import { collection, deleteField, doc, getCountFromServer, getDocs, query, setDoc, Timestamp, where, writeBatch, type WriteBatch } from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import type { Book, Category } from '../types';
import { fromLog, type Act } from './activity-view';
import { logActivity, logActivityIn } from './activity-logger';
import { apiFetch } from './api-fetch';
import { createCatalogBook } from './catalog-create';
import { catIds, type Change, type Fresh, type Patch } from './catalog-import';
import { aiCats, moveCat, nextColor, pricesMoved, priceText } from './catalog-list';
import { cachedCollection } from './collection-fetch';
import { propagateBookNameChange } from './db-helpers';
import { db, storage } from './firebase';
import { invalidateCollections } from './firestore-cache';

export type BookEdit = Partial<Pick<Book, 'bookName' | 'author' | 'category' | 'shopeePrice' | 'generalPrice' | 'resellerPrice' | 'minOrder' | 'description' | 'cover' | 'shopeeId' | 'websiteId' | 'isActive'>>;

const CHUNK = 200;
const inBatches = async <T>(list: T[], put: (b: WriteBatch, item: T) => void) => {
  for (let i = 0; i < list.length; i += CHUNK) {
    const batch = writeBatch(db);
    list.slice(i, i + CHUNK).forEach((x) => put(batch, x));
    await batch.commit();
  }
};

const putEdit = (batch: WriteBatch, old: Book, edit: BookEdit) => {
  const now = { ...old, ...edit }, moved = pricesMoved(old, now), name = now.bookName;
  batch.update(doc(db, 'catalog', old.id), {
    ...edit, ...(edit.bookName ? { bookNameLower: edit.bookName.toLowerCase() } : {}),
    // Harga reseller kosong = ikut harga umum
    ...(edit.resellerPrice === 0 ? { resellerPrice: deleteField() } : {}), updatedAt: Timestamp.now(),
  });
  const flip = edit.isActive !== undefined && edit.isActive !== (old.isActive !== false);
  logActivityIn(batch, {
    action: 'UPDATE', entityType: 'CATALOG', entityId: old.id, code: old.productId,
    details: moved ? `Harga jual ${name} diubah` : flip ? `Buku ${name} ${edit.isActive ? 'dijual lagi' : 'berhenti dijual'}` : `Buku ${name} diperbarui`,
    ...(moved ? { before: priceText(old), after: priceText(now), sensitive: true } : {}),
  });
};

/** Judul yang berubah ikut diganti di stok, SO, dan PO. */
const rename = async (old: Book, name?: string) => {
  if (!name || name === old.bookName) return;
  await propagateBookNameChange(old.id, name);
  invalidateCollections('inventory', 'inventoryLedger', 'damagedStock', 'salesOrders', 'purchaseOrders');
};

export const editBooks = async (list: { book: Book; edit: BookEdit }[]): Promise<void> => {
  await inBatches(list, (b, x) => putEdit(b, x.book, x.edit));
  invalidateCollections('catalog');
  for (const { book, edit } of list) await rename(book, edit.bookName);
};

export const addBook = async (edit: BookEdit, books: Book[], code = ''): Promise<Book> => {
  const { resellerPrice, ...rest } = edit;
  const book = await createCatalogBook({
    author: '', category: [], shopeePrice: 0, generalPrice: 0, minOrder: 0, description: '', cover: '', shopeeId: '', websiteId: '', bookName: '', ...rest,
    ...(resellerPrice ? { resellerPrice } : {}), bookNameLower: (edit.bookName || '').toLowerCase(), isActive: true, updatedAt: Timestamp.now(),
  }, books, code);
  invalidateCollections('catalog', 'inventory');
  logActivity({ action: 'CREATE', entityType: 'CATALOG', entityId: book.id, code: book.productId, details: `Buku ${book.bookName} dibuat` });
  return book;
};

// ===== Hapus =====
export interface Usage { moves: number; orders: number; pos: number }
/** Riwayat gudang, SO, dan PO yang memakai buku ini. Buku yang dipakai tidak boleh dihapus. */
export const usageOf = async (bookId: string): Promise<Usage> => {
  invalidateCollections('salesOrders', 'purchaseOrders');
  const [ledger, orders, pos] = await Promise.all([
    getCountFromServer(query(collection(db, 'inventoryLedger'), where('bookId', '==', bookId))), cachedCollection('salesOrders'), cachedCollection('purchaseOrders'),
  ]);
  const uses = (list: any[]) => list.filter((x) => Array.isArray(x.items) && x.items.some((it: any) => it?.bookId === bookId)).length;
  return { moves: ledger.data().count, orders: uses(orders), pos: uses(pos) };
};
export const deleteBook = async (book: Book): Promise<void> => {
  const use = await usageOf(book.id);
  if (use.moves || use.orders || use.pos) throw new Error('buku ini baru saja dipakai di order atau stok');
  const batch = writeBatch(db);
  batch.delete(doc(db, 'catalog', book.id));
  batch.delete(doc(db, 'inventory', book.id));
  logActivityIn(batch, { action: 'DELETE', entityType: 'CATALOG', entityId: book.id, code: book.productId, details: `Buku ${book.bookName} dihapus`, sensitive: true });
  await batch.commit();
  invalidateCollections('catalog', 'inventory');
};

// ===== Kategori =====
export const addCategory = async (name: string, cats: Category[]): Promise<string> => {
  const id = doc(collection(db, 'categories')).id;
  await setDoc(doc(db, 'categories', id), { id, name, color: nextColor(cats), createdAt: Timestamp.now() });
  return id;
};
const recat = (books: Book[], from: Category, to: string) => inBatches(
  books.flatMap((b) => { const category = moveCat(b.category, from, to); return category ? [{ b, category }] : []; }),
  (batch, x) => batch.update(doc(db, 'catalog', x.b.id), { category: x.category, updatedAt: Timestamp.now() })
);
/** Buku dari data lama menyimpan nama kategorinya, jadi diganti ke ID dulu; kalau tidak, bukunya lepas dari kategori ini. */
export const editCategory = async (cat: Category, name: string, color: string, books: Book[]): Promise<void> => {
  if (name !== cat.name) await recat(books, cat, cat.id);
  const batch = writeBatch(db);
  batch.update(doc(db, 'categories', cat.id), { name, color });
  await batch.commit();
  invalidateCollections('catalog');
};
/** Bukunya dipindahkan dulu; kategorinya baru dihapus setelah semua buku punya tempat. */
export const removeCategory = async (cat: Category, to: string, books: Book[]): Promise<void> => {
  if (to) await recat(books, cat, to);
  const batch = writeBatch(db);
  batch.delete(doc(db, 'categories', cat.id));
  await batch.commit();
  invalidateCollections('catalog');
};

/** Kategori yang cocok menurut AI, hanya dari yang sudah terdaftar */
export const suggestCats = async (book: { title: string; author: string; description: string }, cats: Category[]): Promise<Category[]> => {
  const res = await apiFetch('/api/category-ai', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: 'Pilih satu sampai tiga kategori yang paling cocok untuk buku di bawah. Jawab HANYA dengan nama kategori persis seperti di daftar, dipisah koma, dalam satu baris. Jangan memberi penjelasan dan jangan mengusulkan kategori baru.', categories: cats.map((c) => c.name), bookInfo: book }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'AI tidak menjawab');
  return aiCats(data.response || '', cats);
};

// ===== Impor =====
export interface ImportJob { changes: Change[]; fresh: Fresh[]; newCats: string[]; pick: Record<string, string> }
/** Hasilnya baris yang gagal. Satu baris gagal tidak menghentikan yang lain. */
export const runImport = async (job: ImportJob, books: Book[], cats: Category[], step: (done: number) => void): Promise<string[]> => {
  const made: Record<string, string> = {}, all = [...cats];
  for (const name of job.newCats) if ((job.pick[name.toLowerCase()] ?? 'buat') === 'buat') {
    const id = await addCategory(name, all);
    made[name.toLowerCase()] = id;
    all.push({ id, name, createdAt: null });
  }
  const editOf = ({ cats: names, ...rest }: Patch): BookEdit => {
    const ids = names ? catIds(names, cats, job.pick, made) : [];
    return { ...rest, ...(ids.length ? { category: ids } : {}) };
  };
  const failed: string[] = [], known = [...books];
  let done = 0;
  const attempt = async (line: number, title: string, work: () => Promise<void>) => {
    try { await work(); } catch (err: any) { console.error('Impor gagal:', line, err); failed.push(`Baris ${line}, ${title}: ${err?.message || err}`); }
    step(++done);
  };
  for (const c of job.changes) await attempt(c.line, c.book.bookName, async () => { const edit = editOf(c.patch); if (Object.keys(edit).length) await editBooks([{ book: c.book, edit }]); });
  for (const f of job.fresh) await attempt(f.line, f.title, async () => { known.push(await addBook(editOf(f.patch), known, f.code)); });
  return failed;
};

// ===== Riwayat harga dan sampul =====
export const bookActs = async (bookId: string): Promise<Act[]> => (await getDocs(query(collection(db, 'userActivities'), where('entityId', '==', bookId)))).docs.map((d) => fromLog(d.id, d.data()));

const shrink = async (file: Blob): Promise<Blob> => {
  const img = await createImageBitmap(file), scale = Math.min(1, 300 / img.width, 400 / img.height);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(img.width * scale); canvas.height = Math.round(img.height * scale);
  const pen = canvas.getContext('2d')!;
  pen.fillStyle = '#fff'; pen.fillRect(0, 0, canvas.width, canvas.height); // PNG transparan jadi putih, bukan hitam
  pen.drawImage(img, 0, 0, canvas.width, canvas.height);
  return new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error('gambar tidak bisa diolah'))), 'image/jpeg', 0.75));
};
const asDataUrl = (b: Blob): Promise<string> => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => no(r.error); r.readAsDataURL(b); });
const putCover = async (path: string, b: Blob) => { const at = ref(storage, path); await uploadBytes(at, b, { contentType: b.type || 'image/jpeg' }); return getDownloadURL(at); };

export const uploadCover = async (file: Blob): Promise<string> => {
  let small: Blob;
  try { small = await shrink(file); } catch { throw new Error('File ini bukan gambar yang bisa dibaca. Pakai JPG, PNG, atau WebP.'); }
  try { return await putCover(`catalog/${Date.now()}_${Math.random().toString(36).slice(2, 8)}.jpg`, small); } catch (err) {
    console.warn('Penyimpanan gambar gagal, sampul disimpan di data buku:', err);
    return asDataUrl(small);
  }
};
/** Sampul lama yang tersimpan di dalam data buku dipindah ke penyimpanan gambar. Hasilnya jumlah yang berhasil. */
export const moveCovers = async (books: Book[]): Promise<number> => {
  let n = 0;
  for (const b of books) try {
    const cover = await putCover(`catalog/${b.id}_migrated.jpg`, await (await fetch(b.cover)).blob());
    const batch = writeBatch(db);
    batch.update(doc(db, 'catalog', b.id), { cover });
    await batch.commit();
    n++;
  } catch (err) { console.error('Sampul gagal dipindah:', b.bookName, err); }
  if (n) invalidateCollections('catalog');
  return n;
};
