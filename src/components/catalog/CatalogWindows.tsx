// Jendela Hapus, Ubah harga massal, Ubah kategori massal, dan Kategori.
import React, { useEffect, useId, useMemo, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import { findCat, newPrice, PALETTE, price, profit, type BookRow, type Way } from '../../lib/catalog-list';
import type { Usage } from '../../lib/catalog-save';
import type { Category } from '../../types';
import { neg, num } from '../inventory/pieces';
import { BigWindow } from '../sales/desktop/parts';
import type { PriceField } from './CatalogScreen';

export const Window: React.FC<{ title: string; sub?: string; className?: string; busy?: boolean; onClose: () => void; foot?: React.ReactNode; children: React.ReactNode }> = ({ title, sub, className = '', busy, onClose, foot, children }) => {
  const id = useId();
  return (
    <BigWindow className={`kbi-po-win ${className}`} labelledBy={id} busy={busy} onClose={onClose}>
      <div className="kbi-kt-win">
        <header className="kbi-po-win__head"><div><h2 id={id}>{title}</h2>{sub && <p className="kbi-sd-num">{sub}</p>}</div><button type="button" className="kbi-sd-ghost kbi-sd-form__x" aria-label="Tutup" disabled={busy} onClick={onClose}><X size={18} /></button></header>
        <div className="kbi-po-win__body">{children}</div>
        {foot && <footer className="kbi-po-win__foot">{foot}</footer>}
      </div>
    </BigWindow>
  );
};
/** Menjalankan satu simpanan: tombol berputar, dan pesannya tampil di jendela kalau gagal. */
export const useWork = () => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (work: () => Promise<void>, done?: () => void) => {
    setBusy(true); setError('');
    try { await work(); setBusy(false); done?.(); } catch (err: any) { console.error('Katalog gagal disimpan:', err); setError(`Gagal: ${err?.message || err}`); setBusy(false); }
  };
  return { busy, error, run };
};
export const Fail: React.FC<{ text: string }> = ({ text }) => (text ? <p className="kbi-st-error" role="alert">{text}</p> : null);
const Spin = () => <Loader2 size={16} className="animate-spin" aria-label="Menyimpan" />;

export const DeleteWindow: React.FC<{ row: BookRow; check: () => Promise<Usage>; onStop: () => void; onDelete: () => Promise<void>; onClose: () => void }> = ({ row, check, onStop, onDelete, onClose }) => {
  const [use, setUse] = useState<Usage | null>(null);
  const [bad, setBad] = useState('');
  const { busy, error, run } = useWork();
  useEffect(() => { let live = true; check().then((u) => live && setUse(u)).catch((err) => { console.error(err); if (live) setBad('Riwayat buku ini gagal diperiksa, jadi belum bisa dihapus. Tutup lalu coba lagi.'); }); return () => { live = false; }; }, []);
  const used = !!use && (use.moves + use.orders + use.pos > 0 || !!row.stock?.gudang);
  if (!use) return <Window className="kbi-kt-small" title={`Hapus ${row.title}?`} sub={row.code} onClose={onClose} foot={<button type="button" className="kbi-sd-btn" onClick={onClose}>Batal</button>}>{bad ? <Fail text={bad} /> : <p role="status">Memeriksa riwayat buku ini…</p>}</Window>;
  if (used) return (
    <Window className="kbi-kt-small" title={`${row.title} tidak bisa dihapus`} sub={use.moves ? 'Buku ini sudah punya riwayat stok.' : 'Buku ini sudah dipakai di order.'} onClose={onClose}
      foot={<><button type="button" className="kbi-sd-btn" onClick={onClose}>{row.active ? 'Batal' : 'Tutup'}</button>{row.active && <button type="button" className="kbi-sd-btn kbi-sd-btn--solid" onClick={onStop}>Berhenti jual</button>}</>}>
      <p>{use.moves ? 'Menghapusnya membuat nilai persediaan di laporan tidak cocok dengan jurnal.' : 'Menghapusnya membuat order itu kehilangan bukunya.'} {row.active ? 'Pilih berhenti jual: buku hilang dari pencarian order dan PO, riwayatnya tetap ada.' : 'Buku ini sudah tidak dijual, jadi tidak muncul lagi di pencarian order dan PO.'}</p>
      <ul className="kbi-kt-li">
        {row.stock && <li><span>Stok di gudang</span><b className="kbi-sd-num">{neg(row.stock.gudang)} buku</b></li>}
        <li><span>Riwayat masuk dan keluar gudang</span><b className="kbi-sd-num">{num(use.moves)} catatan</b></li>
        {use.orders > 0 && <li><span>Dipakai di Sales Orders</span><b className="kbi-sd-num">{num(use.orders)} order</b></li>}
        {use.pos > 0 && <li><span>Dipakai di Purchase Orders</span><b className="kbi-sd-num">{num(use.pos)} PO</b></li>}
      </ul>
    </Window>
  );
  return (
    <Window className="kbi-kt-small" title={`Hapus ${row.title}?`} sub={row.code} busy={busy} onClose={onClose}
      foot={<><button type="button" className="kbi-sd-btn" disabled={busy} onClick={onClose}>Batal</button><button type="button" className="kbi-sd-btn kbi-kt-kill" disabled={busy} onClick={() => void run(onDelete, onClose)}>{busy ? <Spin /> : 'Hapus buku'}</button></>}>
      <p>Buku ini belum pernah masuk gudang atau dipesan, jadi aman dihapus. Setelah dihapus tidak bisa dikembalikan.</p><Fail text={error} />
    </Window>
  );
};

const HINT: Record<Way, string> = { plus: 'Contoh: 30', pct: 'Contoh: 5', set: 'Contoh: 599' };
const WAY_LABEL: Record<Way, string> = { plus: 'Jumlah (NT$), pakai minus untuk menurunkan', pct: 'Persen, pakai minus untuk menurunkan', set: 'Harga baru (NT$)' };
const SHOW = 100;
export const PricesWindow: React.FC<{ rows: BookRow[]; canValue: boolean; onSave: (field: PriceField, list: { row: BookRow; cents: number }[]) => Promise<void>; onClose: () => void }> = ({ rows, canValue, onSave, onClose }) => {
  const [field, setField] = useState<PriceField>('shopeePrice');
  const [way, setWay] = useState<Way>('plus');
  const [text, setText] = useState('');
  const { busy, error, run } = useWork();
  const value = parseFloat(text.replace(',', '.')), ok = Number.isFinite(value);
  const list = rows.map((row) => { const old = field === 'shopeePrice' ? row.mp : row.um; return { row, old, cents: ok ? newPrice(old, way, value) : old }; });
  const moved = list.filter((x) => x.cents !== x.old), zero = list.filter((x) => ok && !x.cents);
  return (
    <Window title={`Ubah harga ${num(rows.length)} buku`} sub="Harga barunya langsung terlihat di bawah." busy={busy} onClose={onClose}
      foot={<><span className="kbi-kt-need" data-calm={!zero.length || undefined}>{zero.length ? `${num(zero.length)} buku jadi NT$ 0. Ubah angkanya dulu.` : 'Harga lama tetap tercatat di rincian buku.'}</span><button type="button" className="kbi-sd-btn" disabled={busy} onClick={onClose}>Batal</button><button type="button" className="kbi-sd-btn kbi-sd-btn--solid" disabled={busy || !moved.length || !!zero.length} onClick={() => void run(() => onSave(field, moved), onClose)}>{busy ? <Spin /> : `Simpan ${num(moved.length)} harga`}</button></>}>
      <div className="kbi-po-two">
        <label className="kbi-sd-field"><span className="kbi-sd-lab">Harga yang diubah</span><select className="kbi-sd-in" value={field} onChange={(e) => setField(e.target.value as PriceField)}><option value="shopeePrice">Marketplace</option><option value="generalPrice">Umum</option></select></label>
        <label className="kbi-sd-field"><span className="kbi-sd-lab">Caranya</span><select className="kbi-sd-in" value={way} onChange={(e) => { setWay(e.target.value as Way); setText(''); }}><option value="plus">Tambah atau kurangi NT$</option><option value="pct">Tambah atau kurangi persen</option><option value="set">Samakan jadi satu harga</option></select></label>
      </div>
      <label className="kbi-sd-field"><span className="kbi-sd-lab">{WAY_LABEL[way]}</span><input className="kbi-sd-in kbi-sd-num" autoFocus type="text" inputMode={way === 'set' ? 'numeric' : 'text'} value={text} placeholder={HINT[way]} onChange={(e) => setText(e.target.value.replace(way === 'set' ? /[^\d]/g : /[^\d.,-]/g, ''))} /></label>
      <Fail text={error} />
      <ul className="kbi-kt-li kbi-kt-preview">
        {list.slice(0, SHOW).map(({ row, old, cents }) => <li key={row.id}><span><span className="kbi-sd-cut">{row.title}</span><span className="kbi-sd-sub kbi-sd-num" data-tone={ok && !cents ? 'red' : undefined}>{ok && !cents ? 'Harga tidak boleh 0' : canValue && row.stock ? profit(cents, row.stock.modal) || 'Modal belum ada' : ''}</span></span><span className="kbi-kt-ba kbi-sd-num">{cents !== old && <s>{price(old)}</s>}<b>{price(cents)}</b></span></li>)}
        {list.length > SHOW && <li><span className="kbi-kt-soft">dan {num(list.length - SHOW)} buku lainnya</span></li>}
      </ul>
    </Window>
  );
};

export type CatWay = 'tambah' | 'ganti' | 'lepas';
export const RecatWindow: React.FC<{ rows: BookRow[]; cats: Category[]; onSave: (list: { row: BookRow; ids: string[] }[]) => Promise<void>; onClose: () => void }> = ({ rows, cats, onSave, onClose }) => {
  const [way, setWay] = useState<CatWay>('tambah');
  const [cat, setCat] = useState('');
  const { busy, error, run } = useWork();
  const list = rows.map((row) => { const old = row.cats.map((c) => c.id); return { row, old, ids: way === 'ganti' ? [cat] : way === 'tambah' ? [...new Set([...old, cat])] : old.filter((x) => x !== cat) }; });
  const moved = cat ? list.filter((x) => x.old.join() !== x.ids.join()) : [], empty = cat ? list.filter((x) => !x.ids.length) : [];
  const name = cats.find((c) => c.id === cat)?.name;
  return (
    <Window className="kbi-kt-small" title={`Ubah kategori ${num(rows.length)} buku`} busy={busy} onClose={onClose}
      foot={<><button type="button" className="kbi-sd-btn" disabled={busy} onClick={onClose}>Batal</button><button type="button" className="kbi-sd-btn kbi-sd-btn--solid" disabled={busy || !moved.length || !!empty.length} onClick={() => void run(() => onSave(moved), onClose)}>{busy ? <Spin /> : `Simpan ${num(moved.length)} buku`}</button></>}>
      <label className="kbi-sd-field"><span className="kbi-sd-lab">Caranya</span><select className="kbi-sd-in" value={way} onChange={(e) => setWay(e.target.value as CatWay)}><option value="tambah">Tambahkan satu kategori</option><option value="ganti">Ganti semua kategorinya</option><option value="lepas">Lepaskan satu kategori</option></select></label>
      <label className="kbi-sd-field"><span className="kbi-sd-lab">Kategori</span><select className="kbi-sd-in" autoFocus value={cat} onChange={(e) => setCat(e.target.value)}><option value="">Pilih kategori</option>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      {cat && <p className="kbi-kt-soft" role="status">{empty.length ? `${num(empty.length)} buku hanya punya kategori ini. Pilih Ganti semua kategorinya untuk buku itu.` : !moved.length ? (way === 'lepas' ? `Tidak ada yang memakai ${name}.` : `Semuanya sudah di ${name}.`) : moved.length < rows.length ? `${num(rows.length - moved.length)} buku tidak berubah.` : `Semua ${num(rows.length)} buku berubah.`}</p>}
      <Fail text={error} />
    </Window>
  );
};

export const CategoriesWindow: React.FC<{
  cats: Category[]; rows: BookRow[];
  onAdd: (name: string) => Promise<void>; onEdit: (cat: Category, name: string, color: string) => Promise<void>; onRemove: (cat: Category, to: string) => Promise<void>; onClose: () => void;
}> = ({ cats, rows, onAdd, onEdit, onRemove, onClose }) => {
  const [fresh, setFresh] = useState('');
  const [open, setOpen] = useState<{ id: string; name: string; color: string; to: string } | null>(null);
  const [note, setNote] = useState('');
  const { busy, error, run } = useWork();
  const count = useMemo(() => { const m = new Map<string, number>(); for (const r of rows) for (const c of r.cats) m.set(c.id, (m.get(c.id) || 0) + 1); return m; }, [rows]);
  const add = (e: React.FormEvent) => {
    e.preventDefault();
    const name = fresh.trim().replace(/\s+/g, ' '), twin = findCat(cats, name);
    if (!name) return;
    if (twin) return setNote(`Kategori ${twin.name} sudah ada.`);
    setNote('');
    void run(() => onAdd(name), () => setFresh(''));
  };
  const apply = (c: Category) => {
    if (!open) return;
    const name = open.name.trim().replace(/\s+/g, ' '), twin = findCat(cats.filter((x) => x.id !== c.id), name);
    setNote('');
    if (open.to) return void run(() => onRemove(c, open.to), () => setOpen(null));
    if (!name) return setNote('Namanya tidak boleh kosong.');
    if (twin) return setNote(`Kategori ${twin.name} sudah ada. Untuk menggabungkan, pilih kategori itu di pilihan hapus dan pindahkan.`);
    void run(() => onEdit(c, name, open.color), () => setOpen(null));
  };
  return (
    <Window className="kbi-kt-mid" title="Kategori" sub={`${num(cats.length)} kategori`} busy={busy} onClose={onClose} foot={<button type="button" className="kbi-sd-btn" disabled={busy} onClick={onClose}>Selesai</button>}>
      <form className="kbi-kt-new" onSubmit={add}><label className="kbi-sd-field"><span className="kbi-sd-lab">Kategori baru</span><input className="kbi-sd-in" value={fresh} placeholder="Contoh: Parenting" onChange={(e) => setFresh(e.target.value)} /></label><button type="submit" className="kbi-sd-btn kbi-sd-btn--solid" disabled={busy || !fresh.trim()}>Tambah</button></form>
      <Fail text={error || note} />
      <ul className="kbi-kt-li kbi-kt-catlist">
        {cats.map((c) => {
          const n = count.get(c.id) || 0, on = open?.id === c.id;
          return (
            <li key={c.id}>
              <span><i style={{ background: c.color || '#6366f1' }} />{c.name}</span><span className="kbi-kt-soft kbi-sd-num">{num(n)} buku</span>
              <button type="button" className="kbi-sd-link" aria-expanded={on} aria-label={`${on ? 'Tutup' : 'Ubah'} kategori ${c.name}`} disabled={busy} onClick={() => { setNote(''); setOpen(on ? null : { id: c.id, name: c.name, color: c.color || '#6366f1', to: '' }); }}>{on ? 'Tutup' : 'Ubah'}</button>
              {on && (
                <form className="kbi-kt-calc" onSubmit={(e) => { e.preventDefault(); apply(c); }}>
                  <label className="kbi-sd-field"><span className="kbi-sd-lab">Nama</span><input className="kbi-sd-in" autoFocus value={open.name} onChange={(e) => setOpen({ ...open, name: e.target.value })} /></label>
                  <div className="kbi-sd-field"><span className="kbi-sd-lab">Warna</span><div className="kbi-kt-colors">{PALETTE.map(([label, color]) => <button key={color} type="button" aria-label={label} title={label} aria-pressed={open.color === color} style={{ background: color }} onClick={() => setOpen({ ...open, color })} />)}</div></div>
                  <div className="kbi-kt-new">
                    {n > 0 ? <label className="kbi-sd-field"><span className="kbi-sd-lab">Hapus, dan pindahkan {num(n)} bukunya ke</span><select className="kbi-sd-in" value={open.to} onChange={(e) => setOpen({ ...open, to: e.target.value })}><option value="">Tidak dihapus</option>{cats.filter((x) => x.id !== c.id).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
                      : <div className="kbi-sd-field"><button type="button" className="kbi-sd-btn kbi-sd-btn--danger" disabled={busy} onClick={() => void run(() => onRemove(c, ''), () => setOpen(null))}>Hapus kategori</button></div>}
                    <button type="submit" className="kbi-sd-btn kbi-sd-btn--solid" disabled={busy}>{busy ? <Spin /> : open.to ? 'Pindahkan dan hapus' : 'Simpan'}</button>
                  </div>
                </form>
              )}
            </li>
          );
        })}
      </ul>
    </Window>
  );
};
