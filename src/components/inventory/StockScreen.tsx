// Tab Stok: buku yang perlu dibeli di atas, dan rincian satu buku di samping (halaman penuh di HP).
import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { sidePanel } from '../../lib/side-panel';
import { createPortal } from 'react-dom';
import { ChevronLeft, X } from 'lucide-react';
import { getActiveModalCount } from '../../lib/modal-stack';
import { ntd, onOrder, poCode, stageOf, STAGE_LABEL } from '../../lib/purchase-list';
import type { BuyLine } from '../../lib/purchase-nav';
import { displayCode, displayName } from '../../lib/sales-row-view';
import { byShort, bySold, byValue, gapOf, matchesTitle, movesOf, openPoCount, perMonth, WAIT_LABEL, waitersOfBook, type StockRow } from '../../lib/stock-list';
import { Cover } from '../sales/desktop/parts';
import { Stepper } from '../purchases/PurchaseWindows';
import type { InventoryData } from '../InventoryTab';
import { Equation, neg, num } from './pieces';

export interface StockScreenProps {
  rows: StockRow[];
  data: InventoryData;
  query: string;
  mobile: boolean;
  openId: string;
  onOpen: (id: string) => void;
  windowOpen: boolean;
  canValue: boolean;
  onBuy?: (lines: BuyLine[]) => void;
  onMin?: (row: StockRow, min: number) => void;
  onAdjust?: (row: StockRow) => void;
  onOrder?: (code: string) => void;
  onPo?: (code: string) => void;
}

type Tab = 'perlu' | 'laku' | 'aman' | 'lama' | 'semua' | 'gudang' | 'jalan' | 'dipesan';
interface Group { key: string; tone: string; title: string; n: string; hint: string; rows: StockRow[]; pick?: boolean; cap: number }
const PAGE = 50;
const TABS: [Tab, string][] = [['perlu', 'Perlu dibeli'], ['laku', 'Belum punya minimum'], ['aman', 'Stok aman'], ['lama', 'Lama tidak laku'], ['semua', 'Semua judul']];
const stop = (fn: () => void) => (e: React.MouseEvent) => { e.stopPropagation(); fn(); };
const sum = (rows: StockRow[], k: 'gudang' | 'jalan' | 'dipesan' | 'sisa' | 'dikirim') => rows.reduce((n, r) => n + r[k], 0);
const lineOf = (r: StockRow): BuyLine => ({ bookId: r.id, bookName: r.title, qty: Math.max(1, r.beli) });

/** Keterangan di bawah judul: kenapa buku ini ada di kelompoknya */
const noteOf = (r: StockRow, canValue: boolean): { text: string; tone?: string } => {
  if (r.kind === 'minus') return { text: r.jalan ? `${num(r.jalan)} di jalan, masih kurang ${num(-r.sisa)}` : 'Belum ada yang dibeli', tone: 'red' };
  if (r.kind === 'laku') return { text: `Laku sekitar ${perMonth(r.laku)} per bulan` };
  if (r.kind === 'min' && !r.laku) return { text: 'Tidak laku 90 hari' };
  if (r.kind === 'min') return { text: r.jalan ? `${num(r.jalan)} di jalan` : 'Belum ada yang dibeli' };
  if (r.diam) return { text: `Tidak laku 90 hari${canValue && r.modal ? `, modal ${ntd(r.modal * r.gudang)}` : ''}` };
  return { text: r.dikirim ? `${num(r.dikirim)} sedang dikirim ke pembeli` : r.kind === 'habis' ? 'Habis' : '' };
};

interface RowView {
  canValue: boolean;
  act?: (r: StockRow, kind: 'buy' | 'min') => void;
  canBuy: boolean; canMin: boolean;
  open: (id: string) => void;
  tick: (id: string) => void;
}
interface RowProps { r: StockRow; view: RowView; selected: boolean; ticked?: boolean; picking: boolean }

const mainOf = (r: StockRow, v: RowView): { label: string; kind: 'buy' | 'min' | 'open' } | null => {
  if (r.kind === 'laku') return v.canMin ? { label: `Minimum ${perMonth(r.laku)}`, kind: 'min' } : null;
  if (r.kind === 'min' && !r.laku) return v.canMin ? { label: 'Ubah minimum', kind: 'open' } : null;
  return r.beli && v.canBuy ? { label: `Beli ${num(r.beli)}`, kind: 'buy' } : null;
};
const N: React.FC<{ v: number; tone?: string; className?: string }> = ({ v, tone, className = 'c-n' }) => <td className={`${className} kbi-sd-num`} data-tone={tone} data-zero={!v || undefined}>{neg(v)}</td>;

const Row: React.FC<RowProps> = React.memo(({ r, view, selected, ticked, picking }) => {
  const note = noteOf(r, view.canValue), main = picking ? null : mainOf(r, view), pickable = ticked !== undefined;
  const go = () => (pickable ? view.tick(r.id) : view.open(r.id));
  return (
    <tr className={selected || ticked ? 'is-open' : ''} onClick={go}>
      <th scope="row" className="c-buku">
        <div className="kbi-sd-book">
          {pickable && <input type="checkbox" className="kbi-po-tick" aria-label={`Pilih ${r.title}`} checked={ticked} onClick={(e) => e.stopPropagation()} onChange={() => view.tick(r.id)} />}
          <Cover src={r.cover} />
          <div>
            <button type="button" className="kbi-sd-title kbi-sd-cut" title={r.title} aria-expanded={pickable ? undefined : selected} onClick={stop(go)}>{r.title}</button>
            {note.text && <span className="kbi-sd-sub kbi-sd-cut" data-tone={note.tone}>{note.text}</span>}
          </div>
        </div>
      </th>
      <N v={r.gudang} tone={r.gudang < 0 ? 'red' : undefined} /><N v={r.jalan} /><N v={r.dipesan} />
      <N v={r.sisa} className="c-n c-sisa" tone={r.sisa < 0 ? 'red' : r.kind === 'min' ? 'amber' : undefined} />
      <td className="c-x kbi-sd-num" data-zero={!r.min || undefined}>{r.min || '–'}</td><N v={r.laku} className="c-x" />
      <td className="c-act">{main && <button type="button" className={`kbi-sd-btn ${main.kind === 'buy' ? 'kbi-sd-btn--main' : ''}`} aria-label={`${main.label}: ${r.title}`} onClick={stop(() => (main.kind === 'open' ? view.open(r.id) : view.act!(r, main.kind)))}>{main.label}</button>}</td>
    </tr>
  );
});

const Card: React.FC<RowProps> = React.memo(({ r, view, ticked }) => {
  const note = noteOf(r, view.canValue), pickable = ticked !== undefined;
  const text = r.kind === 'minus' ? note.text : r.beli && !(r.kind === 'min' && !r.laku) ? `Beli ${num(r.beli)}${r.laku ? `, laku ${num(r.laku)} per 90 hari` : ''}` : note.text;
  return (
    <li className={ticked ? 'is-open' : ''}>
      {pickable && <input type="checkbox" className="kbi-po-tick" aria-label={`Pilih ${r.title}`} checked={ticked} onChange={() => view.tick(r.id)} />}
      <button type="button" className="kbi-po-open" onClick={() => (pickable ? view.tick(r.id) : view.open(r.id))}>
        <Cover src={r.cover} />
        <span>
          <b className="kbi-sd-cut">{r.title}</b>
          <span className="kbi-sd-sub kbi-sd-num kbi-sd-cut">{neg(r.gudang)} gudang, {num(r.jalan)} jalan, {num(r.dipesan)} dipesan</span>
          {text && <span className="kbi-sd-sub kbi-sd-cut" data-tone={r.kind === 'minus' ? 'red' : r.kind === 'min' ? 'amber' : undefined}>{text}</span>}
        </span>
        <span className="kbi-st-left kbi-sd-num" data-tone={r.sisa < 0 ? 'red' : r.kind === 'min' ? 'amber' : undefined} aria-label={`Sisa ${neg(r.sisa)}`}>{neg(r.sisa)}</span>
      </button>
    </li>
  );
});

const Detail: React.FC<{ r: StockRow; p: StockScreenProps }> = ({ r, p }) => {
  const { data, mobile, canValue } = p;
  const waits = useMemo(() => waitersOfBook(r, data.salesOrders), [r, data.salesOrders]);
  const comes = useMemo(() => onOrder(r.id, data.purchaseOrders), [r.id, data.purchaseOrders]);
  const moves = useMemo(() => movesOf(r.id, data), [r.id, data]);
  const book = useMemo(() => data.books.find((b) => b.id === r.id), [r.id, data.books]);
  const [all, setAll] = useState(false);
  const gap = gapOf(r), last = moves[0]?.left;
  // Disimpan setelah berhenti menekan, supaya menekan + lima kali tidak jadi lima kali tulis
  const [min, setMin] = useState(r.min);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<(() => void) | null>(null);
  useEffect(() => setMin(r.min), [r.min]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); pending.current?.(); }, []);
  const changeMin = (n: number) => {
    setMin(n);
    if (timer.current) clearTimeout(timer.current);
    pending.current = () => { pending.current = null; if (n !== r.min) p.onMin!(r, n); };
    timer.current = setTimeout(() => pending.current?.(), 900);
  };
  const price = [book?.generalPrice ? `Umum ${ntd(book.generalPrice)}` : '', book?.shopeePrice ? `Shopee ${ntd(book.shopeePrice)}` : ''].filter(Boolean).join(', ');
  const why = [r.sisa < 0 ? `${num(-r.sisa)} untuk pembeli yang menunggu` : '', r.laku ? `laku ${num(r.laku)} dalam 90 hari` : '', r.min ? `minimum ${num(r.min)}` : ''].filter(Boolean).join(', ');
  const buyButton = p.onBuy && <button type="button" className="kbi-sd-btn kbi-sd-btn--solid" onClick={() => p.onBuy!([lineOf(r)])}>{r.beli ? `Buat PO ${num(r.beli)} buku` : 'Buat PO'}</button>;
  const adjustButton = p.onAdjust && <button type="button" className="kbi-sd-btn" onClick={() => p.onAdjust!(r)}>{mobile ? 'Penyesuaian' : 'Catat rusak, kurang, atau lebih'}</button>;

  const body = (
    <>
      <dl className="kbi-st-eq4">
        {([['Di gudang', r.gudang], ['+ Di jalan', r.jalan], ['− Dipesan', r.dipesan], ['= Sisa', r.sisa]] as const).map(([t, n]) => <div key={t}><dt>{t}</dt><dd className="kbi-sd-num" data-tone={n < 0 ? 'red' : undefined}>{neg(n)}</dd></div>)}
      </dl>
      {gap !== 0 && <p className="kbi-sd-sub">Sisa berbeda {neg(gap)} karena ada return yang belum diambil kembali atau order draft.</p>}
      {r.beli > 0 && (
        <div className="kbi-st-buy">
          <div><b>Saran beli {num(r.beli)} buku</b>{why && <span className="kbi-sd-sub">{why.charAt(0).toUpperCase() + why.slice(1)}.</span>}</div>
          {!mobile && buyButton}
        </div>
      )}
      {waits.length > 0 && (
        <section><h3>Pembeli yang menunggu</h3>
          <ul className="kbi-st-lines">{waits.map((w) => (
            <li key={w.order.id}><button type="button" disabled={!p.onOrder} onClick={() => p.onOrder!(w.order.orderCode)}>
              <span><span className="kbi-sd-cut">{displayName(w.order)}</span><span className="kbi-sd-sub kbi-sd-num">{displayCode(w.order)}, {num(w.qty)} buku</span></span>
              <span data-tone={w.state === 'belum' ? 'red' : w.state === 'draft' ? undefined : 'green'}>{WAIT_LABEL[w.state]}</span>
            </button></li>
          ))}</ul>
        </section>
      )}
      {comes.length > 0 && (
        <section><h3>Sedang di jalan</h3>
          <ul className="kbi-st-lines">{comes.map(({ po, qty }) => (
            <li key={po.id}><button type="button" disabled={!p.onPo} onClick={() => p.onPo!(poCode(po))}>
              <span><span className="kbi-sd-num">{poCode(po)}</span><span className="kbi-sd-sub">{STAGE_LABEL[stageOf(po)]}</span></span>
              <span className="kbi-sd-num">{num(qty)} buku</span>
            </button></li>
          ))}</ul>
        </section>
      )}
      <div className="kbi-st-facts">
        <div><span>Stok minimum<span className="kbi-sd-sub">{r.laku ? `Laku sekitar ${num(perMonth(r.laku))} per bulan` : 'Tidak ada penjualan 90 hari'}</span></span>
          {p.onMin ? <Stepper value={min} label={`stok minimum ${r.title}`} onChange={changeMin} /> : <span className="kbi-sd-num">{r.min || 'Belum diisi'}</span>}
        </div>
        {r.dikemas > 0 && <div><span>Dikemas, belum dikirim</span><span className="kbi-sd-num">{num(r.dikemas)} buku</span></div>}
        <div><span>Sedang dikirim ke pembeli</span><span className="kbi-sd-num">{num(r.dikirim)} buku</span></div>
        <div><span>Laku 90 hari</span><span className="kbi-sd-num">{num(r.laku)} buku</span></div>
        {canValue && r.modal > 0 && <div><span>Modal per buku</span><span className="kbi-sd-num">{ntd(r.modal)}</span></div>}
        {canValue && r.modal > 0 && r.gudang > 0 && <div><span>Nilai di gudang</span><span className="kbi-sd-num">{ntd(r.modal * r.gudang)}</span></div>}
      </div>
      <section><h3>Masuk dan keluar gudang</h3>
        {!moves.length ? <p className="kbi-sd-sub">Belum pernah masuk gudang.</p> : (
          <ul className="kbi-st-moves">{moves.slice(0, all ? undefined : 8).map((m) => (
            <li key={m.id}><span className="kbi-sd-num">{m.date}</span><span><span className="kbi-sd-cut">{m.title}</span><span className="kbi-sd-sub kbi-sd-num kbi-sd-cut" title={m.sub}>{m.sub}</span></span><b className="kbi-sd-num" data-tone={m.qty > 0 ? 'green' : undefined}>{m.qty > 0 ? '+' : ''}{neg(m.qty)}</b><span className="kbi-sd-num">sisa {neg(m.left)}</span></li>
          ))}</ul>
        )}
        {moves.length > 8 && !all && <button type="button" className="kbi-sd-link" onClick={() => setAll(true)}>Tampilkan {moves.length - 8} lainnya</button>}
        {last !== undefined && last !== r.gudang && <p className="kbi-sd-sub">Di gudang {neg(r.gudang)} karena {r.dikemas ? `${num(r.dikemas)} buku sudah dikemas dan belum dikirim` : 'ada order yang catatan keluarnya tidak lengkap'}.</p>}
      </section>
    </>
  );

  if (mobile) return createPortal(
    <div className="kbi-sd-theme kbi-po-page kbi-st-page" role="dialog" aria-modal="true" aria-label={`Rincian stok ${r.title}`}>
      <header>
        <button type="button" className="kbi-sd-ghost" aria-label="Kembali ke daftar" onClick={() => p.onOpen('')}><ChevronLeft size={22} /></button>
        <div><h2 className="kbi-sd-cut">{r.title}</h2>{price && <p className="kbi-sd-num">{price}</p>}</div>
      </header>
      <div className="kbi-po-page__body">{body}</div>
      {(buyButton || adjustButton) && <footer>{adjustButton}{buyButton}</footer>}
    </div>,
    document.body
  );
  return (
    <aside ref={sidePanel} className="kbi-sd-panel kbi-st-panel" aria-label={`Rincian stok ${r.title}`}>
      <div className="kbi-st-panel__top">
        <Cover src={r.cover} />
        <div><h2>{r.title}</h2>{price && <p className="kbi-sd-num">{price}</p>}</div>
        <button type="button" className="kbi-sd-ghost kbi-sd-panel__close" aria-label="Tutup rincian" onClick={() => p.onOpen('')}><X size={18} /></button>
      </div>
      {body}
      {adjustButton}
    </aside>
  );
};

export const StockScreen: React.FC<StockScreenProps> = (p) => {
  const { rows, data, mobile, openId, onOpen, canValue } = p;
  const [tab, setTab] = useState<Tab>('perlu');
  const [limits, setLimits] = useState<Record<string, number>>({});
  const [pick, setPick] = useState<string[] | null>(null);
  const find = useDeferredValue(p.query.trim());

  const kinds = useMemo(() => {
    const of = (k: StockRow['kind'], order: typeof byShort) => rows.filter((r) => r.kind === k).sort(order);
    return { minus: of('minus', byShort), min: of('min', bySold), laku: of('laku', bySold), aman: of('aman', bySold), lama: rows.filter((r) => r.diam).sort(byValue) };
  }, [rows]);
  const counts: Partial<Record<Tab, number>> = { perlu: kinds.minus.length + kinds.min.length, laku: kinds.laku.length, aman: kinds.aman.length, lama: kinds.lama.length, semua: rows.length };
  const running = useMemo(() => openPoCount(data.purchaseOrders), [data.purchaseOrders]);

  const groups = useMemo((): Group[] => {
    const g = (key: string, tone: string, title: string, hint: string, list: StockRow[], x: Partial<Group> = {}): Group => ({ key, tone, title, hint, rows: list, n: num(list.length), cap: PAGE, ...x });
    const minus = g('minus', 'red', 'Pembeli menunggu, stok kurang', 'Yang sedang di jalan pun belum cukup', kinds.minus, { pick: true });
    const min = g('min', 'amber', 'Menyentuh stok minimum', 'Sisanya sama dengan minimum atau kurang', kinds.min, { pick: true });
    const laku = g('laku', 'brand', 'Laku, belum punya stok minimum', 'Terjual 3 atau lebih dalam 90 hari, sisanya habis', kinds.laku, tab === 'perlu' ? { cap: 5 } : {});
    if (find) return [g('cari', 'plain', 'Hasil pencarian', '', rows.filter((r) => matchesTitle(r.title, find)).sort((a, b) => Number(b.gudang !== 0 || b.sisa !== 0) - Number(a.gudang !== 0 || a.sisa !== 0) || bySold(a, b)))];
    const has = (k: 'gudang' | 'jalan' | 'dipesan') => rows.filter((r) => r[k] !== 0).sort((a, b) => b[k] - a[k] || bySold(a, b));
    switch (tab) {
      case 'perlu': return [...(kinds.minus.length ? [minus] : []), min, ...(kinds.laku.length ? [laku] : [])];
      case 'laku': return [laku];
      case 'aman': return [g('aman', 'green', 'Stok aman', 'Sisanya di atas batas', kinds.aman)];
      case 'lama': return [g('lama', 'plain', 'Lama tidak laku', `Ada di gudang, tidak terjual 90 hari${canValue ? `, modal ${ntd(kinds.lama.reduce((n, r) => n + r.modal * r.gudang, 0))}` : ''}`, kinds.lama)];
      case 'gudang': return [g('gudang', 'plain', 'Ada di gudang', `${num(sum(rows, 'gudang'))} buku`, has('gudang'))];
      case 'jalan': return [g('jalan', 'plain', 'Sedang di jalan', `${num(sum(rows, 'jalan'))} buku dari ${num(running)} PO berjalan`, has('jalan'))];
      case 'dipesan': return [g('dipesan', 'plain', 'Dipesan pembeli', `${num(sum(rows, 'dipesan'))} buku, order yang belum dikemas`, has('dipesan'))];
      default: return [g('semua', 'plain', 'Semua judul', `Termasuk ${num(rows.filter((r) => r.sisa === 0 && r.gudang === 0).length)} judul yang habis`, [...rows].sort((a, b) => Number(b.gudang !== 0 || b.sisa !== 0) - Number(a.gudang !== 0 || a.sisa !== 0) || b.sisa - a.sisa || bySold(a, b)))];
    }
  }, [rows, kinds, tab, find, canValue, running]);

  const picked = useMemo(() => (pick ? rows.filter((r) => pick.includes(r.id)) : []), [pick, rows]);
  const opened = openId ? rows.find((r) => r.id === openId) : undefined;
  const go = (next: Tab) => { setTab(next); setPick(null); setLimits({}); onOpen(''); };
  useEffect(() => { setPick(null); setLimits({}); }, [find]);

  // Baris dibungkus React.memo, jadi fungsi yang diberikan harus tetap sama antar render.
  const latest = useRef(p);
  latest.current = p;
  const openRef = useRef(openId);
  openRef.current = openId;
  const canBuy = !!p.onBuy, canMin = !!p.onMin;
  const view = useMemo((): RowView => ({
    canValue, canBuy, canMin,
    act: (r, kind) => (kind === 'buy' ? latest.current.onBuy!([lineOf(r)]) : latest.current.onMin!(r, perMonth(r.laku))),
    open: (id) => latest.current.onOpen(openRef.current === id ? '' : id),
    tick: (id) => setPick((x) => x && (x.includes(id) ? x.filter((i) => i !== id) : [...x, id])),
  }), [canValue, canBuy, canMin]);

  useEffect(() => {
    if (!openId && !pick) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || p.windowOpen || getActiveModalCount() > 0) return;
      if (pick) setPick(null); else onOpen('');
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [openId, pick, p.windowOpen, onOpen]);

  const total = { gudang: sum(rows, 'gudang'), jalan: sum(rows, 'jalan'), dipesan: sum(rows, 'dipesan'), sisa: sum(rows, 'sisa') };
  const gap = gapOf(total), sent = sum(rows, 'dikirim');
  const cell = (key: Tab, op: string, label: string, n: number, sub: string) => ({ key, op, label, value: neg(n), sub, on: !find && tab === key, go: () => go(tab === key ? 'perlu' : key) });
  const R = mobile ? Card : Row;

  return (
    <>
      <Equation label="Dari mana angka sisa" mobile={mobile} cells={[
        cell('gudang', '', 'Di gudang', total.gudang, `${num(rows.filter((r) => r.gudang > 0).length)} judul`),
        cell('jalan', '+', 'Di jalan', total.jalan, `${num(running)} PO berjalan`),
        cell('dipesan', '−', mobile ? 'Dipesan' : 'Dipesan pembeli', total.dipesan, 'belum dikemas'),
        cell('semua', '=', mobile ? 'Sisa' : 'Sisa bisa dijual', total.sisa, gap ? `termasuk ${neg(gap)} dari return dan draft` : sent ? `${num(sent)} lagi dalam kiriman, tidak dihitung` : 'sesudah dikurangi pesanan'),
      ]} />
      <div className="kbi-st-tabs2" role="group" aria-label="Saring daftar">
        {TABS.map(([key, label]) => <button key={key} type="button" aria-pressed={!find && tab === key} onClick={() => go(key)}>{label} <span className="kbi-sd-num">{num(counts[key] || 0)}</span></button>)}
      </div>
      <div className="kbi-sd-body" data-open={(!mobile && !!opened) || undefined} data-picking={!!pick || undefined}>
        <div className="kbi-sd-list">
          {groups.map((g) => {
            const limit = limits[g.key] || g.cap, rest = g.rows.length - limit;
            return (
              <section key={g.key} className="kbi-sd-card" data-kind={g.key} aria-label={g.title}>
                <div className="kbi-sd-card__head">
                  <i data-tone={g.tone} aria-hidden="true" /><h2>{g.title}</h2><span className="kbi-sd-num">{g.n}</span>
                  {!mobile && <p>{g.hint}</p>}
                  {g.pick && !pick && p.onBuy && g.rows.length > 0 && g === groups[0] && <button type="button" className="kbi-sd-link" onClick={() => { onOpen(''); setPick(kinds.minus.map((r) => r.id)); }}>Pilih untuk PO</button>}
                </div>
                {!g.rows.length ? <p className="kbi-sd-empty">{find ? 'Tidak ada judul yang cocok. Coba kata lain dari judulnya.' : g.key === 'min' ? 'Tidak ada buku yang menyentuh stok minimum.' : 'Tidak ada buku di sini.'}</p> : mobile ? (
                  <ul className="kbi-po-cards">{g.rows.slice(0, limit).map((r) => <R key={r.id} r={r} view={view} selected={false} picking={!!pick} ticked={pick && g.pick ? pick.includes(r.id) : undefined} />)}</ul>
                ) : (
                  <table className="kbi-st-table">
                    <thead><tr>
                      <th scope="col" className="c-buku">Buku</th><th scope="col" className="c-n">Gudang</th><th scope="col" className="c-n">+ Jalan</th><th scope="col" className="c-n">− Dipesan</th><th scope="col" className="c-n">= Sisa</th>
                      <th scope="col" className="c-x">Minimum</th><th scope="col" className="c-x">Laku 90 hari</th><th scope="col" className="c-act"><span>Tindakan</span></th>
                    </tr></thead>
                    <tbody>{g.rows.slice(0, limit).map((r) => <R key={r.id} r={r} view={view} selected={openId === r.id} picking={!!pick} ticked={pick && g.pick ? pick.includes(r.id) : undefined} />)}</tbody>
                  </table>
                )}
                {rest > 0 && <button type="button" className="kbi-sd-rest" onClick={() => (g.key === 'laku' && tab === 'perlu' ? go('laku') : setLimits({ ...limits, [g.key]: limit + PAGE }))}>{g.key === 'laku' && tab === 'perlu' ? `Lihat ${num(rest)} lainnya` : `Tampilkan ${num(Math.min(rest, PAGE))} lainnya`}</button>}
              </section>
            );
          })}
        </div>
        {opened && <Detail key={opened.id} r={opened} p={p} />}
      </div>
      {pick && createPortal(
        <div className="kbi-sd-theme kbi-po-bar" role="region" aria-label="Buku dipilih">
          <span aria-live="polite">{picked.length ? `${num(picked.length)} judul, ${num(picked.reduce((n, r) => n + Math.max(1, r.beli), 0))} buku` : 'Pilih bukunya'}</span>
          <button type="button" className="kbi-sd-btn" onClick={() => setPick(null)}>Batal</button>
          <button type="button" className="kbi-sd-btn kbi-sd-btn--solid" disabled={!picked.length} onClick={() => p.onBuy!(picked.map(lineOf))}>Buat satu PO</button>
        </div>,
        document.body
      )}
    </>
  );
};
