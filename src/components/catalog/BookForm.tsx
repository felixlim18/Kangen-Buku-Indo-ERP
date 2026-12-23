// Jendela Tambah buku dan Ubah buku.
import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import { cleanDesc, price, profit, sameTitle, titleCase, toCents, type BookRow } from '../../lib/catalog-list';
import { suggestCats, uploadCover, type BookEdit } from '../../lib/catalog-save';
import type { Book, Category } from '../../types';
import { AskDialog, BigWindow, type Ask } from '../sales/desktop/parts';

interface Draft { title: string; author: string; cats: string[]; mp: string; um: string; rs: string; shopeeId: string; websiteId: string; min: string; desc: string; cover: string }
const cash = (c?: number) => (c ? price(c).replace(/,/g, '') : '');
const blank = (title = ''): Draft => ({ title, author: '', cats: [], mp: '', um: '', rs: '', shopeeId: '', websiteId: '', min: '', desc: '', cover: '' });
const fill = (r: BookRow): Draft => ({ title: r.title, author: r.author, cats: r.cats.map((c) => c.id), mp: cash(r.mp), um: cash(r.um), rs: cash(r.rs), shopeeId: r.shopeeId, websiteId: r.websiteId, min: r.min ? String(r.min) : '', desc: r.desc, cover: r.cover });

export const BookForm: React.FC<{
  /** null = buku baru */
  row: BookRow | null;
  /** Dokumen aslinya, supaya yang disimpan hanya yang berubah */
  book: Book | null;
  startTitle?: string;
  rows: BookRow[];
  cats: Category[];
  canValue: boolean;
  onSave: (edit: BookEdit, again: boolean) => Promise<void>;
  onOpenBook: (id: string) => void;
  onClose: () => void;
}> = ({ row, book, startTitle, rows, cats, canValue, onSave, onOpenBook, onClose }) => {
  const id = useId();
  const [d, setD] = useState<Draft>(() => (row ? fill(row) : blank(startTitle)));
  const [first, setFirst] = useState(() => JSON.stringify(row ? fill(row) : blank(startTitle)));
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [over, setOver] = useState(false);
  const [error, setError] = useState('');
  const [ai, setAi] = useState<{ state: 'idle' | 'busy' | 'done' | 'error'; list: Category[]; note?: string }>({ state: 'idle', list: [] });
  const [ask, setAsk] = useState<Ask | null>(null);
  const titleBox = useRef<HTMLInputElement>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const set = (x: Partial<Draft>) => { setD((p) => ({ ...p, ...x })); setError(''); };

  const twin = useMemo(() => (d.title.trim().length > 2 && (!row || d.title.trim() !== row.title) ? sameTitle(rows, d.title, row?.id) : undefined), [rows, d.title, row]);
  const mp = toCents(d.mp) || 0, um = toCents(d.um) || 0, rs = toCents(d.rs) || 0;
  const missing = [!d.title.trim() && 'judul', !d.cats.length && 'kategori', !(mp > 0) && 'harga marketplace', !(um > 0) && 'harga umum'].filter(Boolean);
  const nameOf = (c: string) => cats.find((x) => x.id === c) || { name: c, color: '#6366f1' };
  const cost = canValue ? row?.stock?.modal || 0 : 0;

  const pick = async (file?: Blob | null) => {
    if (!file || loading || busy) return;
    setLoading(true); setError('');
    try { const cover = await uploadCover(file); if (alive.current) setD((p) => ({ ...p, cover })); } catch (err: any) { if (alive.current) setError(err?.message || 'Sampul gagal diunggah.'); }
    if (alive.current) setLoading(false);
  };
  const paste = (e: React.ClipboardEvent) => {
    const f = [...e.clipboardData.items].find((i) => i.type.startsWith('image/'))?.getAsFile();
    if (f) { e.preventDefault(); void pick(f); }
  };
  const suggest = async () => {
    if (!d.title.trim()) { setAi({ state: 'error', list: [], note: 'Isi judulnya dulu.' }); titleBox.current?.focus(); return; }
    setAi({ state: 'busy', list: [] });
    try {
      const list = await suggestCats({ title: d.title.trim(), author: d.author.trim(), description: d.desc.trim() }, cats);
      if (alive.current) setAi(list.length ? { state: 'done', list } : { state: 'error', list: [], note: 'AI tidak menemukan kategori yang cocok.' });
    } catch (err: any) { if (alive.current) setAi({ state: 'error', list: [], note: `Saran gagal: ${err?.message || err}` }); }
  };
  const ideas = ai.list.filter((c) => !d.cats.includes(c.id));

  const save = async (again: boolean) => {
    if (busy || loading || missing.length) return;
    const all: Required<Omit<BookEdit, 'isActive'>> = {
      bookName: row && d.title.trim() === row.title.trim() ? book!.bookName : titleCase(d.title), author: row && d.author.trim() === row.author.trim() ? book!.author || '' : titleCase(d.author), category: d.cats,
      shopeePrice: mp, generalPrice: um, resellerPrice: rs, minOrder: Math.max(0, parseInt(d.min, 10) || 0), description: cleanDesc(d.desc), cover: d.cover, shopeeId: d.shopeeId.trim(), websiteId: d.websiteId.trim(),
    };
    const old = JSON.parse(first) as Draft;
    const edit: BookEdit = !row ? all : Object.fromEntries(Object.entries(all).filter(([k]) => {
      if (k === 'category') return old.cats.join() !== d.cats.join();
      if (k === 'cover') return old.cover !== d.cover;
      if (k === 'description') return old.desc !== d.desc;
      return ((book as any)[k] ?? (typeof (all as any)[k] === 'number' ? 0 : '')) !== (all as any)[k];
    }));
    if (row && !Object.keys(edit).length) return onClose();
    setBusy(true); setError('');
    try {
      await onSave(edit, again);
      if (!again) return onClose();
      setD(blank()); setFirst(JSON.stringify(blank())); setAi({ state: 'idle', list: [] }); setBusy(false);
      requestAnimationFrame(() => titleBox.current?.focus());
    } catch (err: any) { console.error('Buku gagal disimpan:', err); setError(`Gagal menyimpan: ${err?.message || err}`); setBusy(false); }
  };
  const dirty = JSON.stringify(d) !== first || loading;
  const leave = (run: () => void) => (dirty ? setAsk({ title: 'Tutup tanpa menyimpan?', body: 'Isian ini hilang.', yes: 'Tutup', no: 'Lanjut mengisi', danger: true, run }) : run());
  const text = (k: 'mp' | 'um' | 'rs' | 'min' | 'shopeeId' | 'websiteId', label: string, hint: string, clean = /[^\d.,]/g) => (
    <label className="kbi-sd-field" data-wide={k === 'rs' || k === 'min' ? 'hp' : undefined}><span className="kbi-sd-lab">{label}</span><input className="kbi-sd-in kbi-sd-num" type="text" inputMode={k === 'mp' || k === 'um' || k === 'rs' ? 'decimal' : 'numeric'} value={d[k]} placeholder={hint} onChange={(e) => set({ [k]: e.target.value.replace(clean, '') })} /></label>
  );

  return (
    <BigWindow className="kbi-po-win kbi-kt-form" labelledBy={`${id}-judul`} covered={!!ask} busy={busy} onClose={() => leave(onClose)} onPaste={paste}>
      <form onSubmit={(e) => { e.preventDefault(); void save(false); }}
        onDragOver={(e) => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); setOver(true); } }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }}
        onDrop={(e) => { if (e.dataTransfer.files.length) { e.preventDefault(); setOver(false); void pick(e.dataTransfer.files[0]); } }}>
        <header className="kbi-po-win__head">
          <div><h2 id={`${id}-judul`}>{row ? 'Ubah buku' : 'Tambah buku'}</h2><p className="kbi-sd-num">{row ? row.code : 'Product ID dibuat otomatis saat disimpan.'}</p></div>
          <button type="button" className="kbi-sd-ghost kbi-sd-form__x" aria-label="Tutup" disabled={busy} onClick={() => leave(onClose)}><X size={18} /></button>
        </header>
        <div className="kbi-po-win__body"><fieldset className="kbi-kt-form__body" disabled={busy}>
          <div className="kbi-kt-form__cover" data-over={over || undefined}>
            <span className="kbi-kt-cover" data-none={!d.cover || undefined}>{loading ? <span><Loader2 size={20} className="animate-spin" aria-label="Mengunggah sampul" /></span> : d.cover ? <img src={d.cover} alt="" referrerPolicy="no-referrer" /> : <span>Belum ada sampul</span>}</span>
            <div>
              <label className="kbi-sd-btn">{d.cover ? 'Ganti sampul' : 'Pilih sampul'}<input type="file" accept="image/*" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }} /></label>
              {d.cover && !loading && <button type="button" className="kbi-sd-link" onClick={() => set({ cover: '' })}>Lepas sampul</button>}
              <span className="kbi-sd-sub kbi-kt-paste">Bisa juga ditempel (Cmd+V) atau diseret ke sini</span>
            </div>
          </div>
          <div className="kbi-kt-fields">
            <label className="kbi-sd-field" data-wide="3"><span className="kbi-sd-lab">Judul buku</span><input ref={titleBox} className="kbi-sd-in" autoFocus={!row} value={d.title} placeholder="Judul lengkap" onChange={(e) => set({ title: e.target.value })} /></label>
            {twin && <div className="kbi-sd-note" role="status"><p>Sudah ada di katalog: <b>{twin.title}</b>{twin.author && `, ${twin.author}`}{!twin.active && ' (tidak dijual)'}</p><button type="button" className="kbi-sd-btn" onClick={() => onOpenBook(twin.id)}>Buka buku itu</button></div>}
            <label className="kbi-sd-field" data-wide="3"><span className="kbi-sd-lab">Pengarang</span><input className="kbi-sd-in" value={d.author} placeholder="Boleh kosong" onChange={(e) => set({ author: e.target.value })} /></label>
            <div className="kbi-sd-field" data-wide="3">
              <span className="kbi-sd-lab">Kategori</span>
              <div className="kbi-kt-cats kbi-kt-cats--big">
                {d.cats.map((c) => <span key={c} className="kbi-kt-chip"><i style={{ background: nameOf(c).color }} />{nameOf(c).name}<button type="button" aria-label={`Lepas kategori ${nameOf(c).name}`} onClick={() => set({ cats: d.cats.filter((x) => x !== c) })}><X size={14} /></button></span>)}
                <select className="kbi-sd-in" aria-label="Tambah kategori" value="" onChange={(e) => e.target.value && set({ cats: [...d.cats, e.target.value] })}><option value="">Pilih kategori</option>{cats.filter((c) => !d.cats.includes(c.id)).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
                <button type="button" className="kbi-sd-link" disabled={ai.state === 'busy'} onClick={() => void suggest()}>{ai.state === 'busy' ? 'Mencari saran…' : 'Sarankan dengan AI'}</button>
              </div>
              {(ai.note || (ai.state === 'done' && ideas.length > 0)) && (
                <div className="kbi-kt-cats kbi-kt-ideas" role="status">{ai.note ? <span className="kbi-kt-soft">{ai.note}</span> : <><span className="kbi-kt-soft">Saran AI, tekan untuk memakai:</span>{ideas.map((c) => <button key={c.id} type="button" onClick={() => set({ cats: [...d.cats, c.id] })}>+ {c.name}</button>)}</>}</div>
              )}
            </div>
            {text('mp', 'Harga marketplace (NT$)', '0')}{text('um', 'Harga umum (NT$)', '0')}{text('rs', 'Harga reseller (NT$)', 'Sama dengan umum')}
            {row && canValue && <p className="kbi-kt-calc kbi-sd-num">{cost ? <>Modal rata-rata NT$ {price(Math.round(cost / 100) * 100)}.{mp > 0 && ` Marketplace: ${profit(mp, cost).toLowerCase()}.`}{um > 0 && ` Umum: ${profit(um, cost).toLowerCase()}.`}{rs > 0 && ` Reseller: ${profit(rs, cost).toLowerCase()}.`}</> : 'Modal belum ada karena buku ini belum pernah dibeli.'}</p>}
            {text('shopeeId', 'Shopee ID', 'Bisa menyusul', /\s/g)}{text('websiteId', 'Website ID', 'Bisa menyusul', /\s/g)}{text('min', 'Stok minimum', '0', /\D/g)}
            <label className="kbi-sd-field" data-wide="3"><span className="kbi-sd-lab">Deskripsi</span><textarea className="kbi-sd-in" rows={4} value={d.desc} placeholder="Untuk listing Shopee dan website" onChange={(e) => set({ desc: e.target.value })} /></label>
            {error && <p className="kbi-st-error kbi-kt-wide" role="alert">{error}</p>}
          </div>
        </fieldset></div>
        <footer className="kbi-po-win__foot">
          <span className="kbi-kt-need" aria-live="polite">{missing.length ? `Belum diisi: ${missing.join(', ')}` : ''}</span>
          <button type="button" className="kbi-sd-btn" disabled={busy} onClick={() => leave(onClose)}>Batal</button>
          {!row && <button type="button" className="kbi-sd-btn" disabled={busy || loading || !!missing.length} onClick={() => void save(true)}>Simpan, tambah lagi</button>}
          <button type="submit" className="kbi-sd-btn kbi-sd-btn--solid" disabled={busy || loading || !!missing.length}>{busy ? <Loader2 size={16} className="animate-spin" aria-label="Menyimpan" /> : 'Simpan'}</button>
        </footer>
      </form>
      {ask && <AskDialog ask={ask} onClose={() => setAsk(null)} />}
    </BigWindow>
  );
};
