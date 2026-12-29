// Daftar Purchase Orders untuk desktop dan HP: perjalanan buku (Dipesan -> Menuju ekspedisi -> Di ekspedisi) dan rinciannya.
// PurchasesTab memegang data, simpan stok dan jurnal, serta jendelanya; komponen ini memegang tampilan dan tanda kirim.
import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { sidePanel } from '../../lib/side-panel';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Copy, Loader2, MoreHorizontal, Plus, ScanLine, Search, SlidersHorizontal, X } from 'lucide-react';
import { Timestamp } from 'firebase/firestore';
import { toLocalDateStr } from '../../lib/date-utils';
import { getActiveModalCount } from '../../lib/modal-stack';
import { billName, billOfPo, type CardBill } from '../../lib/card';
import { dayText } from '../../lib/report';
import { displayCode, displayName } from '../../lib/sales-row-view';
import type { SalesOrder } from '../../types';
import {
  ALL_STAGES, NO_FILTER, RUNNING, STAGE_LABEL, filterCount, freightCodes, groupPos, isCardPo, isOpenPo, isUnpaid, lateOf, mainPoAction, matchesPo, money, morePoActions, ntd,
  passesFilter, poCode, poCurrency, poDiscount, poItems, poLabel, poLeft, poPaid, poPcs, poRate, poReceived, poResi, poRowText, poSteps, rateText, receiptLines,
  remainingCents, stageOf, waitersOf, type PoAction, type PoCan, type PoPay, type PoStage, type PoTab,
} from '../../lib/purchase-list';
import '../sales/desktop/SalesDesktop.css';
import '../sales/desktop/OrderWindows.css';
import './Purchases.css';
import { AskDialog, Cover, Menu, type Ask, type ToastState } from '../sales/desktop/parts';

export interface PoChange { id: string; update: Record<string, any> }

export interface PurchaseScreenProps {
  purchaseOrders: any[];
  cardBills: CardBill[];
  loading: boolean;
  mobile: boolean;
  platforms: { id: string; name: string }[];
  coverOf: (bookId: string) => string;
  /** Order pembeli yang menunggu stok, per buku */
  waiting: Map<string, SalesOrder[]>;
  can: PoCan;
  canViewAmount: boolean;
  initialQuery: string;
  /** Isi menu ⋯ atas */
  tools: { label: string; run: () => void }[];
  /** Kemajuan simpan Scan terima di latar belakang, '' kalau tidak ada */
  saving: string;
  windowOpen: boolean;
  onNew: () => void;
  onScan: () => void;
  onFreight?: () => void;
  onWindow: (key: 'edit' | 'receive' | 'close', po: any) => void;
  /** Tanda kirim dan resi: tidak menyentuh stok atau jurnal */
  onMark: (changes: PoChange[]) => Promise<void>;
  onRevert: (po: any) => Promise<void>;
  onRemove: (po: any) => Promise<void>;
  setToast: (toast: ToastState | null) => void;
}

const PAGE = 50;
const HINT: Record<PoStage, string> = {
  order: 'Menunggu penjual mengirim.', jalan: 'Sudah dikirim penjual, belum sampai di gudang ekspedisi.',
  gudang: 'Tinggal menunggu sampai di Taiwan, lalu diterima.', done: 'Yang terbaru di atas.', cancel: '',
};
const BULK: Partial<Record<PoStage, 'ship' | 'arrive'>> = { order: 'ship', jalan: 'arrive' };
const TABS: { key: PoTab; label: string }[] = [
  { key: 'jalanan', label: 'Berjalan' }, { key: 'done', label: 'Diterima' }, { key: 'cancel', label: 'Cancel' }, { key: 'semua', label: 'Semua' },
];
const stop = (fn: () => void) => (e: React.MouseEvent) => { e.stopPropagation(); fn(); };

/** Yang sama untuk semua baris. Harus stabil (useMemo) supaya baris tidak digambar ulang percuma. */
interface RowView {
  platformOf: (po: any) => string;
  coverOf: (bookId: string) => string;
  waitersOf: (po: any) => SalesOrder[];
  billOf: (po: any) => CardBill | undefined;
  can: PoCan;
  canViewAmount: boolean;
  act: (key: PoAction, po: any) => void;
  open: (id: string) => void;
  tick: (id: string) => void;
  menu: (id: string) => void;
}
interface RowProps { po: any; view: RowView; searching: boolean; selected: boolean; menuOpen: boolean; busy: boolean; picking: boolean; ticked?: boolean }

const Amount: React.FC<{ po: any }> = ({ po }) => (
  <>
    <b>{ntd(po.purchasePriceNTD || 0)}</b>
    {poCurrency(po) !== 'NTD' && <span className="kbi-sd-sub">{money(poPaid(po), poCurrency(po))}</span>}
  </>
);
const Tick: React.FC<{ on: boolean; label: string; run: () => void }> = ({ on, label, run }) => (
  <input type="checkbox" className="kbi-po-tick" aria-label={`Pilih ${label}`} checked={on} onClick={(e) => e.stopPropagation()} onChange={run} />
);

const PoRow: React.FC<RowProps> = React.memo(({ po, view, searching, selected, menuOpen, busy, picking, ticked }) => {
  const t = poRowText(po, view.waitersOf(po).length);
  const main = picking ? null : mainPoAction(po, view.can);
  const items = poItems(po), stage = stageOf(po), more = morePoActions(po, view.can);
  const pickable = picking && ticked !== undefined;
  const go = () => (pickable ? view.tick(po.id) : view.open(po.id));
  return (
    <tr className={selected || ticked ? 'is-open' : ''} onClick={go}>
      <th scope="row" className="c-buku">
        <div className="kbi-sd-book">
          {pickable && <Tick on={!!ticked} label={poLabel(po)} run={() => view.tick(po.id)} />}
          <Cover src={view.coverOf(items[0].bookId)} titles={items.length} />
          <div>
            <button type="button" className="kbi-sd-title kbi-sd-cut" aria-expanded={pickable ? undefined : selected} onClick={stop(go)}>{t.title}<span>{t.more}</span></button>
            <span className="kbi-sd-sub kbi-sd-cut" data-tone={t.part ? 'amber' : undefined} title={t.qty}>{t.qty}</span>
            <span className="kbi-sd-who kbi-sd-cut" data-tone={t.tone}>{t.info}</span>
          </div>
        </div>
      </th>
      <td className="c-beli">
        <span className="kbi-po-shop"><span className="kbi-sd-cut">{view.platformOf(po)}</span>{isUnpaid(po) && <span className="kbi-sd-chip" data-tone="return">Belum bayar</span>}</span>
        <span className="kbi-sd-sub kbi-sd-num kbi-sd-cut" title={po.supplierOrderNumber}>{po.supplierOrderNumber}</span>
      </td>
      <td className="c-info">
        {searching && <span className="kbi-sd-chip kbi-po-chip" data-tone={stage}>{STAGE_LABEL[stage]}</span>}
        {(!searching || t.tone) && <span className="kbi-sd-info kbi-sd-cut" data-tone={t.tone} title={t.info}>{t.info}</span>}
        <span className="kbi-sd-sub kbi-sd-num kbi-sd-cut" title={t.sub}>{t.sub}</span>
      </td>
      <td className="c-total kbi-sd-num">{view.canViewAmount && <Amount po={po} />}</td>
      <td className="c-aksi">
        <div className="kbi-sd-acts">
          {main && (
            <button type="button" className={`kbi-sd-btn ${main.main ? 'kbi-sd-btn--main' : ''}`} disabled={busy} onClick={stop(() => view.act(main.key, po))}>
              {busy ? <Loader2 size={15} className="animate-spin" aria-label="Sedang diproses" /> : main.label}
            </button>
          )}
          {!picking && more.length > 0 && (
            <button type="button" className="kbi-sd-dots" data-kbi-sd-menu aria-label={`Tindakan lain untuk ${poCode(po)}`} aria-expanded={menuOpen} disabled={busy} onClick={stop(() => view.menu(menuOpen ? '' : po.id))}><MoreHorizontal size={17} /></button>
          )}
        </div>
        {menuOpen && <div data-kbi-sd-menu onClick={(e) => e.stopPropagation()}><Menu items={more.map((a) => ({ ...a, run: () => view.act(a.key, po) }))} /></div>}
      </td>
    </tr>
  );
});

/** Baris di HP: satu kartu, seluruhnya membuka rincian kecuali tombolnya */
const PoCard: React.FC<RowProps> = React.memo(({ po, view, busy, picking, ticked }) => {
  const t = poRowText(po, view.waitersOf(po).length);
  const main = picking ? null : mainPoAction(po, view.can);
  const items = poItems(po), pickable = picking && ticked !== undefined;
  const short = { ship: 'Dikirim', arrive: 'Sampai', receive: 'Terima' } as Record<string, string>;
  return (
    <li className={ticked ? 'is-open' : ''}>
      {pickable && <Tick on={!!ticked} label={poLabel(po)} run={() => view.tick(po.id)} />}
      <button type="button" className="kbi-po-open" onClick={() => (pickable ? view.tick(po.id) : view.open(po.id))}>
        <Cover src={view.coverOf(items[0].bookId)} titles={items.length} />
        <span>
          <b className="kbi-sd-cut">{t.title}{t.more}</b>
          <span className="kbi-sd-sub kbi-sd-cut" data-tone={t.tone}>{t.info}{isUnpaid(po) && ', belum bayar'}</span>
          <span className="kbi-sd-sub" data-tone={t.part ? 'amber' : undefined}>{t.qty}{view.canViewAmount && `, ${money(poPaid(po), poCurrency(po)).replace(' ', '\u00a0')}`}</span>
        </span>
      </button>
      {main && (
        <button type="button" className={`kbi-sd-btn ${main.main ? 'kbi-sd-btn--main' : ''}`} disabled={busy} aria-label={`${main.long}: ${poLabel(po)}`} onClick={() => view.act(main.key, po)}>
          {busy ? <Loader2 size={15} className="animate-spin" aria-label="Sedang diproses" /> : short[main.key]}
        </button>
      )}
    </li>
  );
});

const Panel: React.FC<{
  po: any; view: RowView; busy: boolean; mobile: boolean; menuOpen: boolean;
  onCopy: (text: string, label: string) => void; onFreight?: () => void; onClose: () => void;
}> = ({ po, view, busy, mobile, menuOpen, onCopy, onFreight, onClose }) => {
  const cur = poCurrency(po), late = lateOf(po), waiters = view.waitersOf(po), logs = receiptLines(po), codes = freightCodes(po), open = isOpenPo(po);
  const main = mainPoAction(po, view.can);
  const more = morePoActions(po, view.can).filter((a) => a.key !== 'receive' || main?.key !== 'receive');
  const resi = poResi(po), discount = poDiscount(po), platform = view.platformOf(po);
  const shown = mobile ? 0 : 2;
  const bill = view.billOf(po), day = (v?: string) => (v ? dayText(v, false) : '');
  const pays: [string, string][] = [['Dibeli', poSteps(po)[0].date], ['Masuk tagihan', day(bill?.cut)], ['Dibayar', bill && !bill.paid ? `paling lambat ${day(bill.due)}` : day(bill?.paid?.day)]], paidAt = !bill ? 0 : bill.paid ? 2 : 1;

  const body = (
    <>
      <ol className="kbi-sd-steps">
        {poSteps(po).map((s) => <li key={s.label} data-state={s.state} aria-current={s.state === 'now' ? 'step' : undefined}><b>{s.label}</b><span>{s.date}</span></li>)}
      </ol>
      {waiters.length > 0 && (
        <div className="kbi-po-wait">
          <b>Ditunggu {waiters.length} order pembeli</b>
          <ul>{waiters.slice(0, 6).map((o) => <li key={o.id}><span className="kbi-sd-cut">{displayName(o)}</span><span className="kbi-sd-num">{displayCode(o)}</span></li>)}</ul>
          {waiters.length > 6 && <span className="kbi-sd-sub">dan {waiters.length - 6} order lain</span>}
        </div>
      )}
      <dl className="kbi-sd-facts">
        <div><dt>Dibeli di</dt><dd>{platform}</dd></div>
        <div>
          <dt>Nomor order</dt><dd className="kbi-sd-num">{po.supplierOrderNumber || 'Tidak ada'}</dd>
          {po.supplierOrderNumber && <button type="button" className="kbi-sd-link" aria-label="Salin nomor order" onClick={() => onCopy(po.supplierOrderNumber, 'Nomor order')}>Salin</button>}
        </div>
        <div>
          <dt>Nomor resi</dt><dd className="kbi-sd-num" data-tone={resi || !open ? undefined : 'amber'}>{resi || 'Belum ada'}</dd>
          {resi && <button type="button" className="kbi-sd-link" aria-label="Salin nomor resi" onClick={() => onCopy(resi, 'Resi')}>Salin</button>}
          {open && view.can.edit && <button type="button" className="kbi-sd-link" aria-label={resi ? 'Ubah nomor resi' : 'Isi nomor resi'} onClick={() => view.act('resi', po)}>{resi ? 'Ubah' : 'Isi'}</button>}
        </div>
        {codes.map((c) => (
          <div key={c}><dt>Freight-In</dt><dd className="kbi-sd-num">{c}</dd>{onFreight && <button type="button" className="kbi-sd-link" onClick={onFreight}>Lihat</button>}</div>
        ))}
        <div><dt>Pembayaran</dt><dd data-tone={isUnpaid(po) ? 'red' : undefined}>{isCardPo(po) ? `Kartu kredit, ${bill ? `tagihan ${billName(bill.id)}` : 'belum masuk tagihan'}` : isUnpaid(po) ? 'Belum dibayar' : po.paymentStatus === 'partial' ? 'Dibayar sebagian' : 'Lunas'}</dd></div>
      </dl>
      {isCardPo(po) && (
        <ol className="kbi-sd-steps" aria-label="Pembayaran kartu kredit">
          {pays.map(([label, date], i) => <li key={label} data-state={i < paidAt ? 'done' : i === paidAt ? 'now' : 'next'} aria-current={i === paidAt ? 'step' : undefined}><b>{label}</b><span>{date}</span></li>)}
        </ol>
      )}
      <ul className="kbi-sd-books">
        {poItems(po).map((it, i) => {
          const part = open && it.qtyReceived > 0 && it.qtyReceived < it.qty;
          const sub = it.isCancelled ? `${it.cancelledQty || it.qty} buku batal` : part ? `${it.qtyReceived} dari ${it.qty} sudah datang`
            : `${view.canViewAmount && it.qty ? `${it.qty} × ${money(it.platTotal / it.qty, cur)}` : `${it.qty} buku`}${it.cancelledQty ? `, ${it.cancelledQty} batal` : ''}`;
          return (
            <li key={`${it.bookId}-${i}`} className={it.isCancelled ? 'is-out' : ''}>
              <Cover src={view.coverOf(it.bookId)} small />
              <span><b>{it.bookName}</b><span className="kbi-sd-sub" data-tone={part ? 'amber' : undefined}>{sub}</span></span>
              {view.canViewAmount && <span className="kbi-sd-num">{money(it.platTotal, cur).replace(/^\S+ /, '')}</span>}
            </li>
          );
        })}
      </ul>
      {view.canViewAmount && (
        <div className="kbi-sd-totals kbi-sd-num">
          {discount > 0 && <div><span>Diskon</span><span>−{money(discount, cur)}</span></div>}
          <div className="is-total"><span>Total dibayar</span><span>{money(poPaid(po), cur)}</span></div>
          {cur !== 'NTD' && <div><span>Modal</span><span>{ntd(po.purchasePriceNTD || 0)}, kurs {rateText(poRate(po))}</span></div>}
        </div>
      )}
      {logs.length > 0 && (
        <div className="kbi-po-logs"><h3>Riwayat penerimaan</h3><ul>{logs.map((l, i) => <li key={i}>{l.text}{l.note && <span className="kbi-sd-sub">{l.note}</span>}</li>)}</ul></div>
      )}
    </>
  );
  const dots = more.length > shown && (
    <span className="kbi-sd-more" data-kbi-sd-menu>
      <button type="button" className={mobile ? 'kbi-sd-btn' : 'kbi-sd-btn kbi-sd-btn--icon'} aria-label={mobile ? undefined : 'Tindakan lain'} aria-expanded={menuOpen} disabled={busy} onClick={() => view.menu(menuOpen ? '' : 'panel')}>
        {mobile ? 'Lainnya' : <MoreHorizontal size={17} />}
      </button>
      {menuOpen && <Menu items={more.slice(shown).map((a) => ({ ...a, run: () => view.act(a.key, po) }))} />}
    </span>
  );
  const mainButton = main && (
    <button type="button" className="kbi-sd-btn kbi-sd-btn--solid" disabled={busy} onClick={() => view.act(main.key, po)}>
      {busy ? <Loader2 size={16} className="animate-spin" aria-label="Sedang diproses" /> : main.long}
    </button>
  );
  const line = late ? <p data-tone={late.level}>{late.text}, belum diterima</p> : <p>{platform}, {poPcs(po)} buku</p>;

  if (mobile) return createPortal(
    <div className="kbi-sd-theme kbi-po-page" role="dialog" aria-modal="true" aria-label={`Rincian ${poCode(po)}`}>
      <header>
        <button type="button" className="kbi-sd-ghost" aria-label="Kembali ke daftar" onClick={onClose}><ChevronLeft size={22} /></button>
        <div><h2 className="kbi-sd-cut">{poLabel(po)}</h2><p><span className="kbi-sd-num">{poCode(po)}</span>{late && <span data-tone={late.level}>, {late.text}</span>}</p></div>
      </header>
      <div className="kbi-po-page__body">{body}</div>
      {(mainButton || dots) && <footer>{dots}{mainButton}</footer>}
    </div>,
    document.body
  );
  return (
    <aside ref={sidePanel} className="kbi-sd-panel" aria-label={`Rincian ${poCode(po)}`}>
      <div>
        <div className="kbi-sd-panel__top">
          <span className="kbi-sd-num">{poCode(po)}</span>
          <button type="button" className="kbi-sd-ghost" aria-label="Salin kode PO" onClick={() => onCopy(poCode(po), 'Kode PO')}><Copy size={15} /></button>
          <button type="button" className="kbi-sd-ghost kbi-sd-panel__close" aria-label="Tutup rincian" onClick={onClose}><X size={18} /></button>
        </div>
        <h2>{poLabel(po)}</h2>
        {line}
      </div>
      {body}
      <div className="kbi-sd-panel__acts">
        {mainButton}
        {more.length > 0 && (
          <div>
            {more.slice(0, shown).map((a) => <button key={a.key} type="button" className={`kbi-sd-btn ${a.danger ? 'kbi-sd-btn--danger' : ''}`} disabled={busy} onClick={() => view.act(a.key, po)}>{a.label}</button>)}
            {dots}
          </div>
        )}
      </div>
    </aside>
  );
};

const Chips: React.FC<{ label: string; value: string; options: [string, string][]; onPick: (v: string) => void }> = ({ label, value, options, onPick }) => (
  <div role="group" aria-label={label}>
    <span className="kbi-sd-lab">{label}</span>
    <div className="kbi-sd-picks">{options.map(([v, text]) => <button key={v} type="button" aria-pressed={value === v} onClick={() => onPick(v)}>{text}</button>)}</div>
  </div>
);

export const PurchaseScreen: React.FC<PurchaseScreenProps> = (props) => {
  const { purchaseOrders, loading, mobile, platforms, coverOf, waiting, can, canViewAmount, setToast } = props;
  const [tab, setTab] = useState<PoTab>('jalanan');
  const [query, setQuery] = useState(props.initialQuery);
  const [filter, setFilter] = useState(NO_FILTER);
  const [openId, setOpenId] = useState('');
  const [menu, setMenu] = useState(''); // id PO, 'panel', 'top', atau 'filter'
  const [pick, setPick] = useState<{ stage: PoStage; ids: string[] } | null>(null);
  const [limits, setLimits] = useState<Record<string, number>>({});
  const [ask, setAsk] = useState<Ask | null>(null);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());

  // ===== Data layar =====
  const names = useMemo(() => new Map(platforms.map((p) => [p.id, p.name])), [platforms]);
  const platformOf = useMemo(() => (po: any): string => names.get(po.supplierId) || po.supplierName || 'Tanpa platform', [names]);
  const filters = filterCount(filter);
  const visible = useMemo(() => (filters ? purchaseOrders.filter((po) => passesFilter(po, filter)) : purchaseOrders), [purchaseOrders, filter, filters]);
  const { byStage, late } = useMemo(() => groupPos(visible), [visible]);
  const lateIds = useMemo(() => new Set(late.map((po) => po.id)), [late]);
  const find = useDeferredValue(query.trim());
  const found = useMemo(() => (find ? ALL_STAGES.flatMap((s) => byStage[s].filter((po) => matchesPo(po, find, platformOf(po)))) : []), [byStage, find, platformOf]);
  const openPo = openId ? purchaseOrders.find((po) => po.id === openId) : undefined;

  const section = (key: string, tone: string, title: string, hint: string, rows: any[], empty = filters ? 'Tidak ada yang cocok dengan filter.' : 'Tidak ada pembelian di sini sekarang.') => ({ key, tone, title, hint, rows, empty });
  const ofStage = (s: PoStage, split = false) => section(s, s, STAGE_LABEL[s], HINT[s], split ? byStage[s].filter((po) => !lateIds.has(po.id)) : byStage[s]);
  const sections = find ? [section('search', 'search', 'Hasil pencarian', 'Dicari di semua status, termasuk yang sudah diterima.', found, filters ? 'Tidak ada yang cocok. Filter sedang aktif, jadi sebagian pembelian disembunyikan.' : 'Tidak ada yang cocok. Coba judul lain, nomor PO, nomor order, atau resi.')]
    : tab === 'jalanan' ? [...(late.length ? [section('late', 'late', 'Perlu dicek', 'Terlalu lama di satu tempat. Hilang sendiri setelah bergerak.', late)] : []), ...RUNNING.map((s) => ofStage(s, true))]
      : tab === 'semua' ? ALL_STAGES.filter((s) => byStage[s].length || s !== 'cancel').map((s) => ofStage(s))
        : [ofStage(tab)];
  const shown = sections.flatMap((s) => s.rows);
  const limitOf = (key: string) => limits[key] || PAGE;

  // ===== Tindakan =====
  const busyRef = useRef(new Set<string>());
  const track = async (ids: string[], work: () => Promise<unknown>) => {
    if (ids.some((id) => busyRef.current.has(id))) return;
    ids.forEach((id) => busyRef.current.add(id));
    setBusy(new Set(busyRef.current));
    try { await work(); } catch (err: any) { setToast({ text: `Gagal menyimpan: ${err?.message || err}`, error: true }); } finally {
      ids.forEach((id) => busyRef.current.delete(id));
      setBusy(new Set(busyRef.current));
    }
  };
  /** Tanda kirim dan resi: ditulis sekaligus, dan Urungkan menulis balik isian yang lama */
  const mark = (list: any[], text: string, next: (po: any) => Record<string, any>) => track(list.map((po) => po.id), async () => {
    const changes = list.map((po) => ({ id: po.id, update: next(po) }));
    const before = list.map((po, i) => ({ id: po.id, update: Object.fromEntries(Object.keys(changes[i].update).map((k) => [k, po[k] ?? (k === 'supplierTrackingNumber' ? '' : k.startsWith('is') ? false : null)])) }));
    await props.onMark(changes);
    setPick(null);
    setToast({ text, undo: () => track(list.map((po) => po.id), async () => { await props.onMark(before); setToast({ text: 'Kembali seperti semula' }); }) });
  });
  const shipped = (resi?: string) => ({ isShipped: true, shippedAt: Timestamp.now(), ...(resi ? { supplierTrackingNumber: resi } : {}) });
  const arrived = () => ({ isArrivedAtForwarder: true, arrivedAtForwarderAt: Timestamp.now() });

  const act = (key: PoAction, po: any) => {
    setMenu('');
    if (busyRef.current.has(po.id)) return;
    const label = poLabel(po), code = poCode(po);
    switch (key) {
      case 'ship':
        if (poResi(po)) return mark([po], `${label} ditandai dikirim`, () => shipped());
        return setAsk({
          title: 'Penjual sudah kirim?', body: `${label}, ${code}. Resinya boleh kosong dulu dan diisi nanti.`, yes: 'Tandai dikirim', field: { label: 'Nomor resi', type: 'text', value: '' },
          run: (resi) => mark([po], `${label} ditandai dikirim`, () => shipped(resi)),
        });
      case 'arrive': return mark([po], `${label} sampai di ekspedisi`, () => (po.isShipped ? arrived() : { ...shipped(), ...arrived() }));
      case 'unship': return mark([po], `${code} kembali ke Dipesan`, () => ({ isShipped: false, shippedAt: null, isArrivedAtForwarder: false, arrivedAtForwarderAt: null }));
      case 'unarrive': return mark([po], `${code} kembali ke Menuju ekspedisi`, () => ({ isArrivedAtForwarder: false, arrivedAtForwarderAt: null }));
      case 'resi': return setAsk({
        title: 'Nomor resi', body: `${label}, ${code}.${po.isShipped || poResi(po) ? '' : ' Setelah diisi, PO ini ikut ditandai dikirim.'}`, yes: 'Simpan', field: { label: 'Nomor resi', type: 'text', value: poResi(po) },
        run: (resi) => mark([po], `Resi ${code} disimpan`, () => ({ ...(resi && !poResi(po) && !po.isShipped ? shipped() : {}), supplierTrackingNumber: resi })),
      });
      case 'revert': {
        const got = poReceived(po);
        return setAsk({
          title: stageOf(po) === 'cancel' ? `Kembalikan ${code}?` : `Batalkan penerimaan ${code}?`,
          body: `${got ? `${got} buku keluar lagi dari stok. ` : ''}Jurnal penerimaan dan refund PO ini dihapus, lalu PO kembali ke ${STAGE_LABEL[stageOf({ ...po, status: 'pending' })]}. Tidak bisa diurungkan.`,
          yes: 'Kembalikan', no: 'Batal', danger: true, run: () => track([po.id], () => props.onRevert(po)),
        });
      }
      case 'remove': return setAsk({
        title: `Hapus ${code}?`, body: 'Pembelian ini hilang dari daftar dan jurnalnya ikut dihapus. Pakai hanya kalau salah catat. Tidak bisa diurungkan.',
        yes: 'Hapus', no: 'Batal', danger: true, run: () => track([po.id], async () => { await props.onRemove(po); setOpenId(''); }),
      });
      default: return props.onWindow(key, po);
    }
  };
  const copy = (text: string, label: string) =>
    navigator.clipboard.writeText(text).then(() => setToast({ text: `${label} disalin` }), () => setToast({ text: 'Tidak bisa menyalin. Izinkan akses papan klip.', error: true }));

  // Baris dibungkus React.memo, jadi fungsi yang diberikan harus tetap sama antar render.
  const actRef = useRef(act);
  actRef.current = act;
  const view = useMemo((): RowView => ({
    platformOf, coverOf, can, canViewAmount, waitersOf: (po) => waitersOf(po, waiting), billOf: (po) => billOfPo(props.cardBills, po.id),
    act: (key, po) => { actRef.current(key, po); },
    open: (id) => { setMenu(''); setOpenId((prev) => (prev === id ? '' : id)); },
    tick: (id) => setPick((p) => p && { ...p, ids: p.ids.includes(id) ? p.ids.filter((x) => x !== id) : [...p.ids, id] }),
    menu: setMenu,
  }), [platformOf, coverOf, can, canViewAmount, waiting, props.cardBills]);

  const pickable = pick ? byStage[pick.stage].filter((po) => tab !== 'jalanan' || !lateIds.has(po.id)) : [];
  const picked = pick ? pickable.filter((po) => pick.ids.includes(po.id)) : [];
  const bulkRun = () => {
    if (!pick || !picked.length) return;
    const to = STAGE_LABEL[pick.stage === 'order' ? 'jalan' : 'gudang'];
    return mark(picked, `${picked.length} pembelian pindah ke ${to}`, () => (pick.stage === 'order' ? shipped() : arrived()));
  };

  // ===== Efek =====
  useEffect(() => {
    if (!menu) return;
    const close = (e: PointerEvent) => { if (!(e.target as Element).closest?.('[data-kbi-sd-menu]')) setMenu(''); };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [menu]);
  // Esc menutup menu, lalu mode pilih, lalu panel. Saat jendela lain terbuka, Esc itu milik jendelanya.
  useEffect(() => {
    if (!menu && !openId && !pick) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || props.windowOpen || getActiveModalCount() > 0) return;
      if (menu) setMenu(''); else if (pick) setPick(null); else setOpenId('');
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [menu, openId, pick, props.windowOpen]);

  // ===== Tampilan =====
  const goTab = (next: PoTab) => { setTab(next); setQuery(''); setOpenId(''); setMenu(''); setPick(null); setLimits({}); };
  const running = RUNNING.reduce((n, s) => n + byStage[s].length, 0);
  const countOf: Record<string, number> = { jalanan: running, done: byStage.done.length, cancel: byStage.cancel.length, semua: visible.length };
  const num = (n: number) => (loading ? '–' : n.toLocaleString('en-US'));
  const today = new Date();
  const month = (back: number) => [toLocalDateStr(new Date(today.getFullYear(), today.getMonth() - back, 1)), toLocalDateStr(new Date(today.getFullYear(), today.getMonth() - back + 1, 0))];
  const when = !filter.from && !filter.to ? '' : [0, 1].map(String).find((b) => month(+b)[0] === filter.from && month(+b)[1] === filter.to) ?? 'lain';
  const used = useMemo(() => new Set(purchaseOrders.map((po) => po.supplierId)), [purchaseOrders]);
  const setF = (x: Partial<typeof filter>) => { setFilter({ ...filter, ...x }); setPick(null); setLimits({}); };
  const value = shown.reduce((n, po) => n + (isOpenPo(po) ? remainingCents(po) : po.purchasePriceNTD || 0), 0);
  const Row = mobile ? PoCard : PoRow;
  const rowsOf = (s: (typeof sections)[number]) => {
    const picking = !!pick && !find;
    return s.rows.slice(0, limitOf(s.key)).map((po) => (
      <Row key={po.id} po={po} view={view} searching={!!find} selected={openId === po.id} menuOpen={menu === po.id} busy={busy.has(po.id)} picking={picking} ticked={picking && s.key === pick!.stage ? pick!.ids.includes(po.id) : undefined} />
    ));
  };

  return (
    <div className="kbi-sd kbi-sd-theme kbi-po" data-mobile={mobile || undefined} data-picking={!!pick || undefined}>
      <header className="kbi-sd-head">
        <h1>Purchase Orders</h1>
        <div className="kbi-sd-search" data-on={!!query || undefined}>
          <Search size={17} aria-hidden="true" />
          <input type="text" aria-label="Cari pembelian di semua status" placeholder={mobile ? 'Cari buku, PO, order, resi' : 'Cari judul buku, nomor PO, nomor order, resi'} value={query} onChange={(e) => { setQuery(e.target.value); setOpenId(''); setMenu(''); setPick(null); }} />
          {query && <button type="button" className="kbi-sd-ghost" aria-label="Hapus pencarian" onClick={() => setQuery('')}><X size={16} /></button>}
        </div>
        <span className="kbi-sd-more kbi-po-filterbox" data-kbi-sd-menu>
          <button type="button" className="kbi-sd-btn kbi-sd-btn--big" data-on={filters > 0 || undefined} aria-expanded={menu === 'filter'} aria-label={mobile ? `Filter${filters ? `, ${filters} aktif` : ''}` : undefined} onClick={() => setMenu(menu === 'filter' ? '' : 'filter')}>
            <SlidersHorizontal size={16} />{mobile ? filters || '' : `Filter${filters ? ` (${filters})` : ''}`}
          </button>
          {menu === 'filter' && (
            <div className="kbi-po-filter" role="group" aria-label="Filter">
              <Chips label="Platform" value={filter.platform} options={[['', 'Semua'], ...platforms.filter((p) => used.has(p.id)).map((p): [string, string] => [p.id, p.name])]} onPick={(platform) => setF({ platform })} />
              <Chips label="Pembayaran" value={filter.pay} options={[['', 'Semua'], ['paid', 'Lunas'], ['card', 'Kartu kredit'], ['unpaid', 'Belum dibayar']]} onPick={(v) => setF({ pay: v as PoPay })} />
              <Chips label="Tanggal beli" value={when} options={[['', 'Kapan saja'], ['0', 'Bulan ini'], ['1', 'Bulan lalu']]} onPick={(v) => { const [from, to] = v ? month(+v) : ['', '']; setF({ from, to }); }} />
              <div className="kbi-po-dates">
                <label>Dari<input type="date" className="kbi-sd-in" value={filter.from} max={filter.to || undefined} onChange={(e) => setF({ from: e.target.value })} /></label>
                <label>Sampai<input type="date" className="kbi-sd-in" value={filter.to} min={filter.from || undefined} onChange={(e) => setF({ to: e.target.value })} /></label>
              </div>
              <div className="kbi-po-filter__foot">
                {filters > 0 && <button type="button" className="kbi-sd-link" onClick={() => { setFilter(NO_FILTER); setMenu(''); }}>Hapus semua filter</button>}
                <button type="button" className="kbi-sd-btn" onClick={() => setMenu('')}>Tutup</button>
              </div>
            </div>
          )}
        </span>
        {can.receive && <button type="button" className="kbi-sd-btn kbi-sd-btn--big kbi-po-scan" onClick={props.onScan}>{props.saving ? <Loader2 size={17} className="animate-spin" /> : <ScanLine size={17} />}Scan terima</button>}
        {can.edit && <button type="button" className="kbi-sd-btn kbi-sd-btn--big kbi-sd-btn--solid kbi-po-new" onClick={props.onNew}><Plus size={16} />PO Baru</button>}
        {!mobile && props.tools.length > 0 && (
          <span className="kbi-sd-more" data-kbi-sd-menu>
            <button type="button" className="kbi-sd-btn kbi-sd-btn--big kbi-sd-btn--icon" aria-label="Menu lain" aria-expanded={menu === 'top'} onClick={() => setMenu(menu === 'top' ? '' : 'top')}><MoreHorizontal size={18} /></button>
            {menu === 'top' && <Menu items={props.tools.map((t) => ({ key: t.label, label: t.label, run: () => { setMenu(''); t.run(); } }))} />}
          </span>
        )}
      </header>

      {props.saving && <button type="button" className="kbi-po-saving" onClick={props.onScan}><Loader2 size={16} className="animate-spin" /><span><b>{props.saving}</b> Kamu bisa lanjut kerja di halaman lain.</span></button>}

      <div className="kbi-sd-stages">
        <div role="group" aria-label="Perjalanan buku">
          {RUNNING.map((s, i) => {
            const on = !find && tab === s, n = byStage[s].filter((po) => lateIds.has(po.id)).length;
            return (
              <button key={s} type="button" aria-pressed={on} onClick={() => goTab(on ? 'jalanan' : s)}>
                <b className="kbi-sd-num">{num(byStage[s].length)}</b>
                <span>
                  <strong>{STAGE_LABEL[s]}</strong>
                  <span>{canViewAmount && !mobile && !loading && <span className="kbi-sd-num">{ntd(byStage[s].reduce((t, po) => t + remainingCents(po), 0))}</span>}{n > 0 && <em data-tone="amber">{n} perlu dicek</em>}</span>
                </span>
                {i < 2 && !mobile && <ChevronRight size={20} aria-hidden="true" />}
              </button>
            );
          })}
        </div>
        <div role="group" aria-label="Status lain">
          {TABS.map((t) => <button key={t.key} type="button" aria-pressed={!find && tab === t.key} onClick={() => goTab(t.key)}>{t.label} <span className="kbi-sd-num">{num(countOf[t.key])}</span></button>)}
        </div>
      </div>

      <div className="kbi-sd-body" data-open={(!mobile && !!openPo) || undefined}>
        <div className="kbi-sd-list">
          {loading ? <section className="kbi-sd-card kbi-sd-wait" role="status">Memuat pembelian…</section> : sections.map((s) => {
            const rest = s.rows.length - limitOf(s.key);
            const bulk = !find && !pick && can.edit && s.rows.length > 1 && BULK[s.key as PoStage];
            return (
              <section key={s.key} className="kbi-sd-card" data-kind={s.key} aria-label={s.title}>
                <div className="kbi-sd-card__head">
                  <i data-tone={s.tone} aria-hidden="true" /><h2>{s.title}</h2><span className="kbi-sd-num">{s.rows.length}</span>
                  {!mobile && <p>{s.hint}</p>}
                  {bulk && <button type="button" className="kbi-sd-link" onClick={() => { setOpenId(''); setMenu(''); setToast(null); setPick({ stage: s.key as PoStage, ids: [] }); }}>Pilih beberapa</button>}
                </div>
                {!s.rows.length ? <p className="kbi-sd-empty">{s.empty}</p> : mobile ? <ul className="kbi-po-cards">{rowsOf(s)}</ul> : (
                  <table>
                    <thead><tr>{[['buku', 'Buku'], ['beli', 'Dibeli di'], ['info', 'Keterangan'], ['total', 'Nilai'], ['aksi', 'Tindakan']].map(([k, label]) => <th key={k} scope="col" className={`c-${k}`}><span>{label}</span></th>)}</tr></thead>
                    <tbody>{rowsOf(s)}</tbody>
                  </table>
                )}
                {rest > 0 && <button type="button" className="kbi-sd-rest" onClick={() => setLimits({ ...limits, [s.key]: limitOf(s.key) + PAGE })}>Tampilkan {Math.min(rest, PAGE)} lainnya</button>}
              </section>
            );
          })}
        </div>
        {openPo && (
          <Panel key={openPo.id} po={openPo} view={view} busy={busy.has(openPo.id)} mobile={mobile} menuOpen={menu === 'panel'} onCopy={copy} onFreight={props.onFreight} onClose={() => { setMenu(''); setOpenId(''); }} />
        )}
      </div>

      {!loading && (
        <p className="kbi-sd-foot">
          {shown.length} pembelian{canViewAmount && `, nilai ${ntd(value)}`}{!find && tab === 'jalanan' && `, ${shown.reduce((n, po) => n + poLeft(po), 0)} buku belum datang`}.{filters > 0 && ' Filter sedang aktif.'}
        </p>
      )}

      {pick && createPortal(
        <div className="kbi-sd-theme kbi-po-bar" role="region" aria-label="Pilih beberapa">
          <span aria-live="polite">{picked.length ? `${picked.length} dipilih` : 'Pilih pembeliannya'}</span>
          <button type="button" className="kbi-sd-btn" onClick={() => setPick(null)}>Batal</button>
          <button type="button" className="kbi-sd-btn" onClick={() => setPick({ ...pick, ids: picked.length === pickable.length ? [] : pickable.map((po) => po.id) })}>{picked.length === pickable.length ? 'Kosongkan' : 'Pilih semua'}</button>
          <button type="button" className="kbi-sd-btn kbi-sd-btn--solid" disabled={!picked.length || picked.some((po) => busy.has(po.id))} onClick={bulkRun}>{pick.stage === 'order' ? 'Tandai dikirim' : 'Tandai sampai'}</button>
        </div>,
        document.body
      )}
      {ask && <AskDialog key={ask.title} ask={ask} onClose={() => setAsk(null)} />}
    </div>
  );
};
