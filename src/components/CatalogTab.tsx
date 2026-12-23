// Katalog Buku: memuat data, menyimpan lewat lib/catalog-save.ts, dan membuka jendela. Tampilannya di ./catalog.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { collection, onSnapshot } from 'firebase/firestore';
import { MoreHorizontal, Plus, RotateCw, Search, X } from 'lucide-react';
import { useAuth } from '../lib/auth-context';
import { exportCsv, sampleCsv } from '../lib/catalog-import';
import { bookRows, price, type BookRow } from '../lib/catalog-list';
import { addBook, addCategory, bookActs, deleteBook, editBooks, editCategory, moveCovers, removeCategory, runImport, usageOf, type BookEdit } from '../lib/catalog-save';
import { cachedCollection } from '../lib/collection-fetch';
import { toLocalDateStr } from '../lib/date-utils';
import { db } from '../lib/firebase';
import { getAllBooksStockData } from '../lib/inventory-utils';
import { soldCounts, stockRows, type StockRow } from '../lib/stock-list';
import { stockNav } from '../lib/stock-nav';
import { useMediaQuery } from '../lib/use-media-query';
import type { Book, Category } from '../types';
import './sales/desktop/SalesDesktop.css';
import './sales/desktop/OrderWindows.css';
import './purchases/Purchases.css';
import './inventory/Inventory.css';
import './catalog/Catalog.css';
import { BookForm } from './catalog/BookForm';
import { CatalogScreen, type ListTab, type PriceField } from './catalog/CatalogScreen';
import { CategoriesWindow, DeleteWindow, PricesWindow, RecatWindow } from './catalog/CatalogWindows';
import { ImportWindow } from './catalog/ImportWindow';
import { num } from './inventory/pieces';
import { AskDialog, Menu, Toast, type Ask, type MenuItem, type ToastState } from './sales/desktop/parts';

const STOCK_COLLECTIONS = ['inventory', 'inventoryLedger', 'purchaseOrders', 'salesOrders', 'damagedStock'] as const;
type Win = { kind: 'form'; id: string; title?: string } | { kind: 'hapus'; id: string } | { kind: 'harga' | 'massal' | 'kategori' | 'impor' };

const download = (text: string, file: string) => {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: file });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
const byRow = (books: Book[]) => new Map(books.map((b) => [b.id, b]));

export const CatalogTab: React.FC<{ setTab?: (tab: string) => void }> = ({ setTab }) => {
  const { profile } = useAuth();
  const mobile = useMediaQuery('(max-width: 767px)');
  const canEdit = profile?.role === 'owner' || profile?.role === 'staff';
  const hasPerm = (key: string) => profile?.role === 'owner' || !!profile?.permissions?.[key];
  const canValue = hasPerm('inventory.laporan'), canExport = hasPerm('catalog.export'), canImport = canEdit && hasPerm('catalog.import');

  const [books, setBooks] = useState<Book[]>([]);
  const [cats, setCats] = useState<Category[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [stockData, setStockData] = useState<any[][] | null>(null);
  const [q, setQ] = useState('');
  const [tab, setList] = useState<ListTab>('semua');
  const [openId, setOpenId] = useState('');
  const [picked, setPicked] = useState<string[] | null>(null);
  const [win, setWin] = useState<Win | null>(null);
  const [menu, setMenu] = useState(false);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const shown = useRef<BookRow[]>([]);
  const onShown = useCallback((r: BookRow[]) => { shown.current = r; }, []);

  // ===== Data =====
  useEffect(() => {
    const got = { books: false, cats: false };
    const fail = (what: string) => (err: unknown) => { console.error(`${what} gagal dimuat:`, err); setStatus((s) => (s === 'ready' ? s : 'error')); };
    const mark = (k: keyof typeof got) => { got[k] = true; if (got.books && got.cats) setStatus('ready'); };
    const stopBooks = onSnapshot(collection(db, 'catalog'), (s) => { setBooks(s.docs.map((d) => ({ ...(d.data() as Book), id: d.id }))); mark('books'); }, fail('Katalog'));
    const stopCats = onSnapshot(collection(db, 'categories'), (s) => {
      setCats(s.docs.filter((d) => !d.id.startsWith('config_')).map((d) => ({ ...(d.data() as Category), id: d.id })).filter((c) => c.name).sort((a, b) => a.name.localeCompare(b.name, 'id')));
      mark('cats');
    }, fail('Kategori'));
    // Angka stok menyusul: daftarnya sudah bisa dipakai sebelum ini selesai
    Promise.all(STOCK_COLLECTIONS.map((n) => cachedCollection(n))).then(setStockData).catch((err) => { console.error('Angka stok gagal dimuat:', err); setToast({ text: 'Angka stok gagal dimuat. Harga dan data buku tetap bisa diubah.', error: true }); });
    return () => { stopBooks(); stopCats(); };
  }, []);

  // Stok hanya dihitung ulang kalau daftar buku atau minimumnya berubah, bukan setiap ada harga yang diubah
  const stockKey = useMemo(() => books.map((b) => `${b.id}:${b.minOrder || 0}`).join(), [books]);
  const stock = useMemo((): Map<string, StockRow> | null => {
    if (!stockData) return null;
    const [inventory, ledger, pos, orders, damaged] = stockData;
    return new Map(stockRows(getAllBooksStockData(books, inventory, ledger, pos, orders, damaged), inventory, soldCounts(orders)).map((r) => [r.id, r]));
  }, [stockData, stockKey]);
  const rows = useMemo(() => bookRows(books, cats, stock), [books, cats, stock]);
  const byId = useMemo(() => byRow(books), [books]);
  const rowOf = (id: string) => rows.find((r) => r.id === id);
  const embedded = useMemo(() => books.filter((b) => b.cover?.startsWith('data:image/')), [books]);

  // ===== Menyimpan =====
  const fail = (what: string) => (err: any) => { console.error(`${what}:`, err); setToast({ text: `${what}: ${err?.message || err}`, error: true }); };
  /** Menyimpan, lalu menawarkan Urungkan yang mengembalikan isi lamanya */
  const change = async (list: { id: string; edit: BookEdit }[], text: string, undo = true): Promise<boolean> => {
    const now = list.flatMap(({ id, edit }) => { const book = byId.get(id); return book ? [{ book, edit }] : []; });
    const back = now.map(({ book, edit }) => ({ book: { ...book, ...edit } as Book, edit: Object.fromEntries(Object.keys(edit).map((k) => [k, (book as any)[k] ?? (k === 'isActive' ? true : k.endsWith('Price') ? 0 : '')])) as BookEdit }));
    try {
      await editBooks(now);
      setToast({ text, undo: undo ? () => { editBooks(back).then(() => setToast({ text: 'Perubahan diurungkan' })).catch(fail('Gagal mengurungkan')); } : undefined });
      return true;
    } catch (err) { fail('Gagal menyimpan')(err); return false; }
  };
  const FIELD: Record<PriceField, string> = { shopeePrice: 'marketplace', generalPrice: 'umum' };
  const savePrice = (r: BookRow, field: PriceField, cents: number) => { void change([{ id: r.id, edit: { [field]: cents } }], `Harga ${FIELD[field]} ${r.title} jadi NT$ ${price(cents)}`); };
  const sell = (list: BookRow[], active: boolean) => {
    const rowsToFlip = list.filter((r) => r.active !== active);
    if (!rowsToFlip.length) return;
    const what = rowsToFlip.length === 1 ? rowsToFlip[0].title : `${num(rowsToFlip.length)} buku`;
    const run = async () => { if (await change(rowsToFlip.map((r) => ({ id: r.id, edit: { isActive: active } })), active ? `${what} dijual lagi` : `${what} berhenti dijual`)) setPicked((p) => p && []); };
    if (active || rowsToFlip.length === 1) return void run();
    setAsk({ title: `Berhenti jual ${what}?`, body: 'Buku-buku ini tidak muncul lagi saat membuat order atau PO. Stok dan riwayatnya tetap ada.', yes: 'Berhenti jual', run: () => { void run(); } });
  };
  const saveForm = async (id: string, edit: BookEdit, again: boolean) => {
    const old = byId.get(id);
    if (old) { await editBooks([{ book: old, edit }]); setToast({ text: `${edit.bookName || old.bookName} disimpan` }); return; }
    const made = await addBook(edit, books);
    setToast({ text: `${made.bookName} ditambahkan ke katalog` });
    if (!again) { setPicked(null); setOpenId(made.id); }
  };
  const copy = (text: string, what: string) => { navigator.clipboard.writeText(text).then(() => setToast({ text: `${what} disalin` })).catch(fail('Gagal menyalin')); };
  const exportRows = (list: BookRow[], file = `katalog-buku-${toLocalDateStr()}.csv`) => download(exportCsv(list.map((r) => byId.get(r.id)!).filter(Boolean), cats), file);
  const relocate = () => setAsk({
    title: `Rapikan ${num(embedded.length)} sampul lama?`, body: 'Gambarnya dipindah dari data buku ke penyimpanan gambar supaya katalog lebih cepat dibuka. Tampilannya tidak berubah.', yes: 'Rapikan',
    run: () => { setToast({ text: 'Merapikan sampul. Jangan tutup halaman ini.' }); moveCovers(embedded).then((n) => setToast({ text: `${num(n)} dari ${num(embedded.length)} sampul dirapikan`, error: n < embedded.length })).catch(fail('Sampul gagal dirapikan')); },
  });

  const search = (text: string) => { setQ(text); setOpenId(''); };
  const add = () => { setMenu(false); setWin({ kind: 'form', id: '', title: q.trim() && !shown.current.length ? q.trim() : '' }); };
  const items: MenuItem[] = [
    ...(canEdit ? [{ key: 'k', label: 'Kategori', run: () => setWin({ kind: 'kategori' }) }] : []),
    ...(canImport ? [{ key: 'i', label: 'Impor CSV', run: () => setWin({ kind: 'impor' }) }] : []),
    ...(canExport ? [{ key: 'e', label: 'Ekspor daftar ini (CSV)', run: () => exportRows(shown.current) }] : []),
    ...(canEdit && embedded.length ? [{ key: 's', label: `Rapikan ${num(embedded.length)} sampul lama`, run: relocate }] : []),
  ].map((m) => ({ ...m, run: () => { setMenu(false); m.run(); } }));

  useEffect(() => {
    if (!menu) return;
    const close = (e: PointerEvent) => { if (!(e.target as Element).closest?.('[data-kbi-sd-menu]')) setMenu(false); };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [menu]);
  useEffect(() => {
    if (!toast || toast.error) return;
    const t = setTimeout(() => setToast(null), toast.undo ? 8000 : 5000);
    return () => clearTimeout(t);
  }, [toast]);

  const chosen = picked ? rows.filter((r) => picked.includes(r.id)) : [];
  const winRow = win && 'id' in win && win.id ? rowOf(win.id) : undefined;

  return (
    <div className="kbi-sd kbi-sd-theme kbi-po kbi-st kbi-kt" data-mobile={mobile || undefined}>
      <header className="kbi-sd-head">
        <h1>Katalog Buku</h1>
        <div className="kbi-sd-search" data-on={!!q || undefined}>
          <Search size={17} aria-hidden="true" />
          <input type="text" aria-label="Cari judul, pengarang, atau kode" placeholder="Judul, pengarang, atau kode" value={q} onChange={(e) => search(e.target.value)} />
          {q && <button type="button" className="kbi-sd-ghost" aria-label="Hapus pencarian" onClick={() => search('')}><X size={16} /></button>}
        </div>
        {items.length > 0 && (
          <span className="kbi-sd-more" data-kbi-sd-menu>
            <button type="button" className="kbi-sd-btn kbi-sd-btn--big kbi-sd-btn--icon" aria-label="Menu katalog" aria-expanded={menu} disabled={status !== 'ready'} onClick={() => setMenu(!menu)}><MoreHorizontal size={18} /></button>
            {menu && <Menu items={items} />}
          </span>
        )}
        {canEdit && <button type="button" className="kbi-sd-btn kbi-sd-btn--big kbi-sd-btn--solid" disabled={status !== 'ready'} onClick={add}><Plus size={16} />Tambah buku</button>}
      </header>

      {status === 'loading' ? <section className="kbi-sd-card kbi-sd-wait" role="status"><RotateCw size={16} className="animate-spin" />Memuat katalog…</section>
        : status === 'error' ? <div className="kbi-sd-strip" role="alert"><p><strong>Katalog gagal dimuat.</strong> Periksa koneksi lalu muat ulang halaman ini.</p></div> : (
          <CatalogScreen rows={rows} cats={cats} query={q} mobile={mobile} tab={tab} setTab={setList} openId={openId} onOpen={setOpenId} picked={picked} setPicked={setPicked}
            windowOpen={!!win || !!ask} canValue={canValue} copy={copy} history={bookActs} onShown={onShown}
            onExport={canExport ? (list) => exportRows(list) : undefined}
            onStock={setTab && hasPerm('inventory.kontrol') ? (r) => { stockNav.bookId = r.id; setTab('inventory'); } : undefined}
            edit={canEdit ? {
              price: savePrice, save: (r, edit, done) => change([{ id: r.id, edit }], done), sell, add,
              form: (r) => setWin({ kind: 'form', id: r.id }), prices: () => setWin({ kind: 'harga' }), recat: () => setWin({ kind: 'massal' }),
              remove: profile?.role === 'owner' ? (r) => setWin({ kind: 'hapus', id: r.id }) : undefined,
            } : undefined} />
        )}

      {win?.kind === 'form' && (!win.id || winRow) && (
        <BookForm key={win.id || 'baru'} row={winRow || null} book={byId.get(win.id) || null} startTitle={win.title} rows={rows} cats={cats} canValue={canValue} onSave={(edit, again) => saveForm(win.id, edit, again)}
          onOpenBook={(id) => { setWin(null); setPicked(null); setQ(''); setList('semua'); setOpenId(id); }} onClose={() => setWin(null)} />
      )}
      {win?.kind === 'hapus' && winRow && (
        <DeleteWindow key={win.id} row={winRow} check={() => usageOf(win.id)} onStop={() => { setWin(null); sell([winRow], false); }}
          onDelete={async () => { await deleteBook(byId.get(win.id)!); setOpenId(''); setToast({ text: `${winRow.title} dihapus` }); }} onClose={() => setWin(null)} />
      )}
      {win?.kind === 'harga' && (
        <PricesWindow rows={chosen} canValue={canValue} onClose={() => setWin(null)}
          onSave={async (field, list) => { if (!(await change(list.map((x) => ({ id: x.row.id, edit: { [field]: x.cents } })), `Harga ${FIELD[field]} ${num(list.length)} buku diubah`))) throw new Error('periksa koneksi lalu coba lagi'); setPicked(null); }} />
      )}
      {win?.kind === 'massal' && (
        <RecatWindow rows={chosen} cats={cats} onClose={() => setWin(null)}
          onSave={async (list) => { if (!(await change(list.map((x) => ({ id: x.row.id, edit: { category: x.ids } })), `Kategori ${num(list.length)} buku diubah`))) throw new Error('periksa koneksi lalu coba lagi'); setPicked(null); }} />
      )}
      {win?.kind === 'kategori' && (
        <CategoriesWindow cats={cats} rows={rows} onClose={() => setWin(null)} onAdd={async (name) => { await addCategory(name, cats); }}
          onEdit={(c, name, color) => editCategory(c, name, color, books)} onRemove={(c, to) => removeCategory(c, to, books)} />
      )}
      {win?.kind === 'impor' && (
        <ImportWindow books={books} cats={cats} onSave={(job, step) => runImport(job, books, cats, step)} onSample={() => download(sampleCsv(), 'contoh-katalog-buku.csv')}
          onExport={canExport ? () => exportRows(rows) : undefined} onDone={(text) => setToast({ text })} onClose={() => setWin(null)} />
      )}
      {ask && <AskDialog key={ask.title} ask={ask} onClose={() => setAsk(null)} />}
      {toast && <Toast toast={toast} above={!!win} onClose={() => setToast(null)} />}
    </div>
  );
};
