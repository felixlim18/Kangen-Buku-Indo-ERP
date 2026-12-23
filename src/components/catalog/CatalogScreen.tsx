// Daftar Katalog Buku, tampilan sampul, Perlu dilengkapi, pilih banyak, dan rincian di samping (halaman penuh di HP).
import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, X } from 'lucide-react';
import { lacks, matchesBook, price, priceHistory, profit, sortBooks, SORTS, toCents, type BookRow, type PriceChange, type Sort } from '../../lib/catalog-list';
import type { BookEdit } from '../../lib/catalog-save';
import type { Act } from '../../lib/activity-view';
import { getActiveModalCount } from '../../lib/modal-stack';
import { shortDate } from '../../lib/order-dates';
import { sidePanel } from '../../lib/side-panel';
import type { Category } from '../../types';
import { neg, num } from '../inventory/pieces';
import { Cover } from '../sales/desktop/parts';

export type ListTab = 'semua' | 'kurang' | 'mati';
export type PriceField = 'shopeePrice' | 'generalPrice';

export interface CatalogScreenProps {
  rows: BookRow[];
  cats: Category[];
  query: string;
  mobile: boolean;
  tab: ListTab;
  setTab: (t: ListTab) => void;
  openId: string;
  onOpen: (id: string) => void;
  picked: string[] | null;
  setPicked: React.Dispatch<React.SetStateAction<string[] | null>>;
  windowOpen: boolean;
  /** Boleh melihat modal dan untung */
  canValue: boolean;
  /** Tidak ada = hanya melihat */
  edit?: {
    price: (r: BookRow, field: PriceField, cents: number) => void;
    save: (r: BookRow, edit: BookEdit, done: string) => Promise<boolean>;
    sell: (rows: BookRow[], active: boolean) => void;
    form: (r: BookRow) => void;
    add: () => void;
    remove?: (r: BookRow) => void;
    prices: () => void;
    recat: () => void;
  };
  onExport?: (rows: BookRow[]) => void;
  onStock?: (r: BookRow) => void;
  copy: (text: string, what: string) => void;
  history: (id: string) => Promise<Act[]>;
  /** Buku yang sedang tampil, untuk Ekspor daftar ini */
  onShown: (rows: BookRow[]) => void;
}

const PAGE = 50;
const stop = (fn: () => void) => (e: React.MouseEvent) => { e.stopPropagation(); fn(); };
const toneOf = (r: BookRow) => (!r.stock ? undefined : r.stock.sisa < 0 ? 'red' : r.min && r.stock.sisa <= r.min ? 'amber' : undefined);
const sisaOf = (r: BookRow) => (r.stock ? neg(r.stock.sisa) : '–');

/** Harga di tabel: diklik lalu langsung ditik. Enter atau pindah tempat = simpan, Esc = batal. */
const Price: React.FC<{ label: string; cents: number; onSave?: (cents: number) => void }> = ({ label, cents, onSave }) => {
  const [text, setText] = useState<string | null>(null);
  const cancelled = useRef(false);
  if (text === null) return onSave
    ? <button type="button" className="kbi-kt-price" title="Ubah harga" aria-label={`Ubah ${label}, sekarang ${price(cents)}`} onClick={stop(() => { cancelled.current = false; setText(cents ? price(cents).replace(/,/g, '') : ''); })}>{cents ? price(cents) : '–'}</button>
    : <>{cents ? price(cents) : '–'}</>;
  return (
    <input className="kbi-kt-pe" type="text" inputMode="decimal" autoFocus aria-label={label} value={text}
      onFocus={(e) => e.target.select()} onClick={(e) => e.stopPropagation()} onChange={(e) => setText(e.target.value.replace(/[^\d.,]/g, ''))}
      onBlur={() => { const c = toCents(text); setText(null); if (!cancelled.current && c && c > 0 && c !== cents) onSave!(c); }}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } if (e.key === 'Escape') { e.stopPropagation(); cancelled.current = true; e.currentTarget.blur(); } }} />
  );
};

interface View { go: (r: BookRow) => void; price?: (r: BookRow, f: PriceField, c: number) => void }
interface ItemProps { r: BookRow; view: View; on: boolean; ticked?: boolean }

const Who: React.FC<{ r: BookRow }> = ({ r }) => <span className="kbi-sd-sub kbi-kt-who"><span className="kbi-sd-cut">{r.author || 'Pengarang belum diisi'}</span>{!r.active && <em className="kbi-kt-tag">Tidak dijual</em>}</span>;

const Row: React.FC<ItemProps> = React.memo(({ r, view, on, ticked }) => {
  const picking = ticked !== undefined, save = picking || !view.price ? undefined : view.price;
  return (
    <tr className={on || ticked ? 'is-open' : ''} onClick={() => view.go(r)}>
      <th scope="row" className="c-buku">
        <div className="kbi-sd-book">
          {picking && <input type="checkbox" className="kbi-po-tick" aria-label={`Pilih ${r.title}`} checked={ticked} onClick={(e) => e.stopPropagation()} onChange={() => view.go(r)} />}
          <Cover src={r.cover} />
          <div><button type="button" className="kbi-sd-title kbi-kt-two" aria-expanded={picking ? undefined : on} onClick={stop(() => view.go(r))}>{r.title}</button><Who r={r} /></div>
        </div>
      </th>
      <td className="c-kat">{r.cats[0] ? <><span className="kbi-kt-chip" title={r.cats.map((c) => c.name).join(', ')}><i style={{ background: r.cats[0].color }} />{r.cats[0].name}</span>{r.cats.length > 1 && <span className="kbi-kt-more kbi-sd-num">+{r.cats.length - 1}</span>}</> : <span className="kbi-kt-soft">Belum ada</span>}</td>
      <td className="c-h kbi-sd-num"><Price label={`Harga marketplace ${r.title}`} cents={r.mp} onSave={save && ((c) => save(r, 'shopeePrice', c))} /></td>
      <td className="c-h kbi-sd-num"><Price label={`Harga umum ${r.title}`} cents={r.um} onSave={save && ((c) => save(r, 'generalPrice', c))} /></td>
      <td className="c-n c-sisa kbi-sd-num" data-tone={toneOf(r)} data-zero={!r.stock?.sisa || undefined}>{sisaOf(r)}</td>
      <td className="c-x kbi-sd-num" data-zero={!r.stock?.laku || undefined}>{r.stock ? num(r.stock.laku) : '–'}</td>
    </tr>
  );
});

const Card: React.FC<ItemProps> = React.memo(({ r, view, ticked }) => (
  <li className={ticked ? 'is-open' : ''}>
    {ticked !== undefined && <input type="checkbox" className="kbi-po-tick" aria-label={`Pilih ${r.title}`} checked={ticked} onChange={() => view.go(r)} />}
    <button type="button" className="kbi-po-open" onClick={() => view.go(r)}>
      <Cover src={r.cover} />
      <span><b className="kbi-kt-two">{r.title}</b><Who r={r} /><span className="kbi-kt-prices kbi-sd-num">NT$ {price(r.mp)}, umum {price(r.um)}</span></span>
      <span className="kbi-st-left kbi-sd-num" data-tone={toneOf(r)} ><small>sisa</small>{sisaOf(r)}</span>
    </button>
  </li>
));

const Big: React.FC<{ src: string; title?: string }> = ({ src, title }) => (
  <span className="kbi-kt-cover" data-none={!src || undefined}>{src ? <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <span>{title || 'Belum ada sampul'}</span>}</span>
);

const Tile: React.FC<ItemProps> = React.memo(({ r, view, on, ticked }) => (
  <button type="button" className="kbi-kt-tile" data-on={on || ticked || undefined} aria-pressed={ticked} onClick={() => view.go(r)}>
    <Big src={r.cover} title={r.title} />
    <span><b className="kbi-kt-two">{r.title}</b><Who r={r} /><span className="kbi-kt-tile__foot kbi-sd-num"><b>NT$ {price(r.mp)}</b><span data-tone={toneOf(r)}>sisa {sisaOf(r)}</span></span></span>
  </button>
));

// ===== Perlu dilengkapi =====
const Fill: React.FC<{ r: BookRow; onSave?: (r: BookRow, e: BookEdit, done: string) => Promise<boolean> }> = ({ r, onSave }) => {
  const [ids, setIds] = useState({ shopeeId: '', websiteId: '' });
  const [busy, setBusy] = useState(false);
  const filled = (Object.entries(ids) as [string, string][]).filter(([, v]) => v.trim());
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!filled.length || busy) return;
    setBusy(true);
    await onSave!(r, Object.fromEntries(filled.map(([k, v]) => [k, v.trim()])), `ID ${r.title} disimpan`);
    setBusy(false);
  };
  const cell = (k: 'shopeeId' | 'websiteId', label: string, has: string) => (has
    ? <span className="kbi-kt-has"><span>{label}</span><span className="kbi-sd-num">{has}</span></span>
    : onSave ? <input className="kbi-sd-in kbi-sd-num" type="text" inputMode="numeric" aria-label={`${label} ${r.title}`} placeholder={`Isi ${label}`} value={ids[k]} disabled={busy} onChange={(e) => setIds({ ...ids, [k]: e.target.value })} /> : <span className="kbi-kt-soft">Belum ada</span>);
  return (
    <li>
      <form onSubmit={save}>
        <div className="kbi-sd-book"><Cover src={r.cover} /><div><b className="kbi-kt-two">{r.title}</b><span className="kbi-sd-sub" data-tone="amber">Belum ada {lacks(r).join(' dan ')}</span></div></div>
        {cell('shopeeId', 'Shopee ID', r.shopeeId || (r.linked ? 'Cocok lewat Tarik Shopee' : ''))}
        {cell('websiteId', 'Website ID', r.websiteId)}
        {onSave && <button type="submit" className="kbi-sd-btn" disabled={busy || !filled.length} aria-label={`Simpan ID ${r.title}`}>Simpan</button>}
      </form>
    </li>
  );
};

// ===== Rincian =====
const Detail: React.FC<{ r: BookRow; p: CatalogScreenProps }> = ({ r, p }) => {
  const { edit, mobile, canValue, copy } = p, s = r.stock;
  const [log, setLog] = useState<PriceChange[] | null>(null);
  const [all, setAll] = useState(false);
  const { history } = p;
  useEffect(() => {
    let live = true;
    history(r.id).then((a) => { if (live) setLog(priceHistory(a)); }).catch((err) => { console.error('Riwayat harga gagal dimuat:', err); if (live) setLog([]); });
    return () => { live = false; };
  }, [r.id, r.mp, r.um, r.rs, history]);

  const cost = canValue && s ? s.modal : 0;
  const ids: [string, string, string][] = [['Shopee ID', r.shopeeId, r.linked ? 'Cocok lewat Tarik Shopee' : 'Belum diisi'], ['Website ID', r.websiteId, 'Belum diisi']];
  const top = (
    <div className="kbi-kt-top">
      <Big src={r.cover} />
      <div><h2>{r.title}</h2><p>{r.author || 'Pengarang belum diisi'}</p><p className="kbi-kt-soft kbi-sd-num">{r.code}</p>
        <div className="kbi-kt-cats">{r.cats.map((c) => <span key={c.id} className="kbi-kt-tag">{c.name}</span>)}</div></div>
      {!mobile && <button type="button" className="kbi-sd-ghost kbi-sd-panel__close" aria-label="Tutup rincian" onClick={() => p.onOpen('')}><X size={18} /></button>}
    </div>
  );
  const body = (
    <>
      {top}
      {!r.active && <div className="kbi-sd-note"><p><b>Tidak dijual.</b> Tidak muncul saat membuat order atau PO.</p>{edit && <button type="button" className="kbi-sd-btn" onClick={() => edit.sell([r], true)}>Jual lagi</button>}</div>}
      <div className="kbi-sd-num">
        <div className="kbi-kt-duo">
          {([['Marketplace', r.mp], ['Umum', r.um]] as const).map(([label, c]) => <div key={label}><span>{label}</span><b>NT$ {price(c)}</b>{cost > 0 && <small data-tone={c < cost ? 'red' : undefined}>{profit(c, cost)}</small>}</div>)}
        </div>
        {r.rs > 0 && <p className="kbi-kt-soft kbi-kt-under">Reseller NT$ {price(r.rs)}{cost > 0 && `, ${profit(r.rs, cost).toLowerCase()}`}</p>}
        {canValue && s && <p className="kbi-kt-soft kbi-kt-under">{cost ? `Modal rata-rata NT$ ${num(Math.round(cost / 100))}. Untung belum dipotong biaya platform dan ongkir.` : 'Belum pernah dibeli, jadi modalnya belum ada.'}</p>}
      </div>
      <div>
        <dl className="kbi-st-eq4">
          {([['Gudang', s?.gudang], ['+ Jalan', s?.jalan], ['− Dipesan', s?.dipesan], ['= Sisa', s?.sisa]] as const).map(([t, n]) => <div key={t}><dt>{t}</dt><dd className="kbi-sd-num" data-tone={(n || 0) < 0 ? 'red' : undefined}>{n === undefined ? '–' : neg(n)}</dd></div>)}
        </dl>
        <div className="kbi-kt-line"><span className="kbi-sd-num">{s ? `Laku ${num(s.laku)} dalam 90 hari, minimum ${num(r.min)}` : 'Memuat stok…'}</span>{p.onStock && <button type="button" className="kbi-sd-link" onClick={() => p.onStock!(r)}>Buka stok</button>}</div>
      </div>
      <ul className="kbi-kt-li">
        {ids.map(([label, v, none]) => <li key={label}><span>{label}</span><span className="kbi-sd-num" data-zero={!v || undefined}>{v || none}</span>{v && <button type="button" className="kbi-sd-link" aria-label={`Salin ${label}`} onClick={() => copy(v, label)}>Salin</button>}</li>)}
      </ul>
      <section>
        <div className="kbi-kt-line"><h3>Deskripsi</h3>{r.desc && <button type="button" className="kbi-sd-link" aria-label="Salin deskripsi" onClick={() => copy(r.desc, 'Deskripsi')}>Salin</button>}</div>
        <p className="kbi-kt-desc">{r.desc || 'Belum ada deskripsi.'}</p>
      </section>
      <section>
        <h3>Perubahan harga</h3>
        {!log ? <p className="kbi-sd-sub">Memuat…</p> : !log.length ? <p className="kbi-kt-soft">Belum pernah diubah.</p> : (
          <ul className="kbi-kt-li">{log.slice(0, all ? undefined : 5).map((h) => (
            <li key={h.key}><span>{h.label}<span className="kbi-sd-sub">{shortDate(h.ms)}, {h.who}</span></span><span className="kbi-kt-ba kbi-sd-num"><s>{h.from}</s><b>{h.to}</b></span></li>
          ))}</ul>
        )}
        {log && log.length > 5 && !all && <button type="button" className="kbi-sd-link" onClick={() => setAll(true)}>Tampilkan {log.length - 5} lainnya</button>}
      </section>
    </>
  );
  const acts = edit && (
    <>
      <button type="button" className="kbi-sd-btn kbi-sd-btn--solid" onClick={() => edit.form(r)}>Ubah buku</button>
      <button type="button" className="kbi-sd-btn" onClick={() => edit.sell([r], !r.active)}>{r.active ? 'Berhenti jual' : 'Jual lagi'}</button>
      {edit.remove && <button type="button" className="kbi-sd-btn kbi-sd-btn--danger" onClick={() => edit.remove!(r)}>Hapus</button>}
    </>
  );
  if (mobile) return createPortal(
    <div className="kbi-sd-theme kbi-po-page kbi-st-page kbi-kt-page" role="dialog" aria-modal="true" aria-label={`Rincian ${r.title}`}>
      <header><button type="button" className="kbi-sd-ghost" aria-label="Kembali ke daftar" onClick={() => p.onOpen('')}><ChevronLeft size={22} /></button><div><p>Rincian buku</p></div></header>
      <div className="kbi-po-page__body">{body}</div>
      {acts && <footer>{acts}</footer>}
    </div>,
    document.body
  );
  return <aside ref={sidePanel} className="kbi-sd-panel kbi-st-panel kbi-kt-panel" aria-label={`Rincian ${r.title}`}>{body}{acts && <div className="kbi-kt-acts">{acts}</div>}</aside>;
};

export const CatalogScreen: React.FC<CatalogScreenProps> = (p) => {
  const { rows, cats, mobile, tab, openId, onOpen, picked, setPicked, edit, onShown } = p;
  const [cat, setCat] = useState('');
  const [sort, setSort] = useState<Sort>('baru');
  const [grid, setGrid] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const find = useDeferredValue(p.query.trim());

  const need = useMemo(() => rows.filter((r) => r.active && lacks(r).length), [rows]);
  const off = useMemo(() => rows.filter((r) => !r.active), [rows]);
  const list = useMemo(() => {
    const base = tab === 'kurang' ? need : tab === 'mati' ? off : rows;
    return sortBooks(base.filter((r) => (tab === 'kurang' || !cat || r.cats.some((c) => c.id === cat)) && (!find || matchesBook(r, find))), tab === 'kurang' ? 'baru' : sort);
  }, [rows, need, off, tab, cat, sort, find]);
  useEffect(() => onShown(list), [list, onShown]);
  useEffect(() => setLimit(PAGE), [tab, cat, sort, find]);
  useEffect(() => { if (cat && !cats.some((c) => c.id === cat)) setCat(''); }, [cats, cat]);

  const opened = openId ? rows.find((r) => r.id === openId) : undefined;
  const chosen = useMemo(() => (picked ? rows.filter((r) => picked.includes(r.id)) : []), [picked, rows]);
  const set = useMemo(() => new Set(picked || []), [picked]);
  const go = (t: ListTab) => { p.setTab(t); setPicked(null); onOpen(''); };

  // Baris dibungkus React.memo, jadi fungsi yang diberikan harus tetap sama antar render.
  const latest = useRef(p);
  latest.current = p;
  const canEdit = !!edit;
  const view = useMemo((): View => ({
    go: (r) => {
      const { picked: now, setPicked: put, openId: id, onOpen: open } = latest.current;
      if (now) put((l) => l && (l.includes(r.id) ? l.filter((x) => x !== r.id) : [...l, r.id])); else open(id === r.id ? '' : r.id);
    },
    price: canEdit ? (r, f, c) => latest.current.edit!.price(r, f, c) : undefined,
  }), [canEdit]);

  useEffect(() => {
    if (!openId && !picked) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || p.windowOpen || getActiveModalCount() > 0 || (e.target as Element)?.matches?.('.kbi-kt-pe')) return;
      if (picked) setPicked(null); else onOpen('');
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [openId, picked, p.windowOpen, onOpen, setPicked]);

  const shown = list.slice(0, limit), rest = list.length - shown.length;
  const item = (r: BookRow): ItemProps => ({ r, view, on: openId === r.id, ticked: picked ? set.has(r.id) : undefined });
  const title = find ? 'Hasil pencarian' : tab === 'kurang' ? 'Perlu dilengkapi' : tab === 'mati' ? 'Tidak dijual' : cats.find((c) => c.id === cat)?.name || 'Semua buku';
  const allPicked = list.length > 0 && list.every((r) => set.has(r.id));

  return (
    <>
      <div className="kbi-kt-bar">
        <div className="kbi-st-tabs2" role="group" aria-label="Saring daftar">
          {([['semua', 'Semua buku', rows.length], ['kurang', 'Perlu dilengkapi', need.length], ['mati', 'Tidak dijual', off.length]] as const).map(([k, label, n]) => <button key={k} type="button" aria-pressed={tab === k} onClick={() => go(k)}>{label} <span className="kbi-sd-num">{num(n)}</span></button>)}
        </div>
        {tab !== 'kurang' && (
          <div className="kbi-kt-tools">
            <select className="kbi-sd-in" aria-label="Kategori" value={cat} onChange={(e) => setCat(e.target.value)}><option value="">Semua kategori</option>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
            <select className="kbi-sd-in" aria-label="Urutkan" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>{SORTS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select>
            {!mobile && <div className="kbi-sd-seg" role="group" aria-label="Tampilan"><button type="button" aria-pressed={!grid} onClick={() => setGrid(false)}>Daftar</button><button type="button" aria-pressed={grid} onClick={() => setGrid(true)}>Sampul</button></div>}
          </div>
        )}
      </div>
      <div className="kbi-sd-body" data-open={(!mobile && !!opened) || undefined} data-picking={!!picked || undefined}>
        <div className="kbi-sd-list">
          <section className="kbi-sd-card" aria-label={title}>
            <div className="kbi-sd-card__head">
              <h2>{title}</h2><span className="kbi-sd-num">{num(list.length)}</span>
              {tab === 'kurang' ? <p>Tanpa Shopee ID, order Shopee tidak bisa dicocokkan otomatis</p> : <p />}
              {tab !== 'kurang' && (edit || p.onExport) && list.length > 0 && <button type="button" className="kbi-sd-link" onClick={() => { onOpen(''); setPicked(picked ? null : []); }}>{picked ? 'Selesai memilih' : 'Pilih banyak'}</button>}
            </div>
            {!list.length ? (
              <p className="kbi-sd-empty">{find
                ? <>Tidak ada buku yang cocok. {tab !== 'semua' ? <button type="button" className="kbi-sd-inline" onClick={() => p.setTab('semua')}>Cari di semua buku</button> : cat ? <button type="button" className="kbi-sd-inline" onClick={() => setCat('')}>Cari di semua kategori</button> : <>Coba kata lain{edit && <>, atau <button type="button" className="kbi-sd-inline" onClick={edit.add}>tambah sebagai buku baru</button></>}.</>}</>
                : tab === 'kurang' ? 'Semua buku yang dijual sudah punya Shopee ID dan Website ID.' : tab === 'mati' ? 'Semua buku sedang dijual.' : 'Belum ada buku di sini.'}</p>
            ) : tab === 'kurang' ? <ul className="kbi-kt-fill">{shown.map((r) => <Fill key={r.id} r={r} onSave={edit?.save} />)}</ul>
              : mobile ? <ul className="kbi-po-cards">{shown.map((r) => <Card key={r.id} {...item(r)} />)}</ul>
                : grid ? <div className="kbi-kt-grid">{shown.map((r) => <Tile key={r.id} {...item(r)} />)}</div> : (
                  <table className="kbi-st-table kbi-kt-table">
                    <thead><tr><th scope="col" className="c-buku">Buku</th><th scope="col" className="c-kat">Kategori</th><th scope="col" className="c-h">Marketplace</th><th scope="col" className="c-h">Umum</th><th scope="col" className="c-n">Sisa stok</th><th scope="col" className="c-x">Laku 90 hari</th></tr></thead>
                    <tbody>{shown.map((r) => <Row key={r.id} {...item(r)} />)}</tbody>
                  </table>
                )}
            {rest > 0 && <button type="button" className="kbi-sd-rest" onClick={() => setLimit(limit + PAGE)}>Tampilkan {num(Math.min(rest, PAGE))} lainnya</button>}
          </section>
        </div>
        {opened && !picked && <Detail key={opened.id} r={opened} p={p} />}
      </div>
      {picked && !p.windowOpen && createPortal(
        <div className="kbi-sd-theme kbi-po-bar kbi-kt-many" role="region" aria-label="Tindakan untuk buku terpilih">
          <span aria-live="polite" className="kbi-sd-num">{chosen.length ? `${num(chosen.length)} buku dipilih` : 'Pilih bukunya'}</span>
          <button type="button" className="kbi-sd-btn" onClick={() => setPicked(allPicked ? [] : list.map((r) => r.id))}>{allPicked ? 'Kosongkan pilihan' : `Pilih semua ${num(list.length)}`}</button>
          {edit && <>
            <button type="button" className="kbi-sd-btn" disabled={!chosen.length} onClick={edit.prices}>Ubah harga</button>
            <button type="button" className="kbi-sd-btn" disabled={!chosen.length} onClick={edit.recat}>Ubah kategori</button>
            <button type="button" className="kbi-sd-btn" disabled={!chosen.length} onClick={() => edit.sell(chosen, chosen.every((r) => !r.active))}>{chosen.length && chosen.every((r) => !r.active) ? 'Jual lagi' : 'Berhenti jual'}</button>
          </>}
          {p.onExport && <button type="button" className="kbi-sd-btn" disabled={!chosen.length} onClick={() => p.onExport!(chosen)}>Ekspor</button>}
        </div>,
        document.body
      )}
    </>
  );
};
