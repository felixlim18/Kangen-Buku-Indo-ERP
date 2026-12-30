// Promo: daftar promo, rincian dan hasilnya, serta stok lama yang bisa dipromokan. Diskonnya terisi sendiri di form order (lib/promo.ts).
import React, { useEffect, useMemo, useState } from 'react';
import { Plus, Search, X } from 'lucide-react';
import type { Book, SalesOrder } from '../types';
import { useAuth } from '../lib/auth-context';
import { cachedCollection } from '../lib/collection-fetch';
import { nt } from '../lib/expense-list';
import { getAllBooksStockData } from '../lib/inventory-utils';
import { getTimestampMs } from '../lib/order-dates';
import {
  booksText, BUYER_LABEL, liftOf, readPromo, ruleText, staleBooks, stateOf, statsOf, suggestPercent, timeText, usedBy, type Promo, type PromoState, type PromoStats, type StaleRow,
} from '../lib/promo';
import { deletePromo, savePromo, stopPromo } from '../lib/promo-posting';
import { addDays, dayText } from '../lib/report';
import { displayCode, displayName } from '../lib/sales-row-view';
import { soldCounts, stockRows } from '../lib/stock-list';
import { usePromos } from '../lib/use-promos';
import { CardHead, Page, Panel, today, useCol, useDesk } from './expenses/shared';
import { PromoWindow, TYPE_ICON } from './promo/PromoWindow';
import { Cover } from './sales/desktop/parts';
import './promo/Promo.css';

const STAGES: [PromoState, string, string, string][] = [
  ['now', 'Berjalan', 'berlaku hari ini', 'Diskonnya terisi sendiri di order yang cocok.'], ['soon', 'Akan datang', 'sudah dijadwalkan', 'Mulai sendiri pada tanggalnya.'], ['done', 'Selesai', 'bisa dipakai lagi', 'Order lama tetap memakai diskonnya.'],
];
const STALE_SHOW = 5, USED_SHOW = 5;
const perDay = (n: number) => n.toLocaleString('id-ID', { maximumFractionDigits: 1 });
const blank = (now: string, x: Partial<Promo> = {}): Promo => ({ ...readPromo({ unit: 'persen', tiers: [{ qty: 2, percent: 5 }, { qty: 3, percent: 10 }], setQty: 2, buy: 3, get: 1, books: 'all', from: now, to: addDays(now, 13), buyers: ['langsung'] }), name: '', ...x });

interface StockData { catalog: Book[]; inventory: any[]; inventoryLedger: any[]; purchaseOrders: any[]; damagedStock: any[] }
const STOCK = ['catalog', 'inventory', 'inventoryLedger', 'purchaseOrders', 'damagedStock'] as const;

export const PromoTab: React.FC<{ setTab?: (tab: string) => void }> = ({ setTab }) => {
  const { profile } = useAuth(), desk = useDesk(), { mobile, say } = desk, now = today();
  const isOwner = profile?.role === 'owner', can = (key: string) => isOwner || !!profile?.permissions?.[key];
  const canValue = can('inventory.laporan'), canAmount = can('sales.viewAmount');
  const promos = usePromos(true, say), orders = useCol<SalesOrder>('salesOrders', say);
  const [stock, setStock] = useState<StockData | null>(null);
  useEffect(() => {
    let on = true;
    Promise.all(STOCK.map((n) => cachedCollection(n))).then((r) => { if (on) setStock(Object.fromEntries(STOCK.map((n, i) => [n, r[i]])) as unknown as StockData); }, (err) => { console.error('Stok untuk promo tidak terbaca:', err); say({ text: 'Data buku tidak bisa dimuat. Periksa koneksi, lalu muat ulang halaman.', error: true }); });
    return () => { on = false; };
  }, []);

  const [stage, setStage] = useState<PromoState>('now'), [q, setQ] = useState(''), [open, setOpen] = useState(''), [win, setWin] = useState<Promo | null>(null);
  const [ticked, setTicked] = useState<string[]>([]), [allStale, setAllStale] = useState(false);
  const loading = !promos || !orders || !stock;

  const byId = useMemo(() => new Map((stock?.catalog || []).map((b): [string, Book] => [b.id, b])), [stock]);
  const titleOf = (id: string) => byId.get(id)?.bookName || 'Buku yang sudah dihapus';
  const cost = useMemo(() => new Map((stock?.inventory || []).map((i): [string, number] => [i.bookId, Math.max(0, i.movingAverageCost || 0)])), [stock]);
  const costOf = useMemo(() => (id: string) => cost.get(id) || 0, [cost]);
  const stats = useMemo(() => new Map((promos || []).map((p): [string, PromoStats] => [p.id, statsOf(usedBy(p.id, orders || []))])), [promos, orders]);
  const stale = useMemo((): StaleRow[] => {
    if (!stock || !orders || !promos) return [];
    const lastIn = new Map<string, number>();
    for (const e of stock.inventoryLedger) if (e.type === 'purchase_received') lastIn.set(e.bookId, Math.max(lastIn.get(e.bookId) || 0, getTimestampMs(e.timestamp)));
    const rows = stockRows(getAllBooksStockData(stock.catalog, stock.inventory, stock.inventoryLedger, stock.purchaseOrders, orders, stock.damagedStock), stock.inventory, soldCounts(orders));
    return staleBooks(rows, lastIn, byId, promos, now, Date.now());
  }, [stock, orders, promos, byId, now]);

  const word = q.trim().toLowerCase();
  const inStage = (s: PromoState) => (promos || []).filter((p) => stateOf(p, now) === s);
  const shown = (word ? (promos || []).filter((p) => [p.name, ...(p.books === 'all' ? [] : p.books.map(titleOf))].some((t) => t.toLowerCase().includes(word))) : inStage(stage))
    .sort((a, b) => (stage === 'done' && !word ? b.to.localeCompare(a.to) : a.to.localeCompare(b.to)) || a.name.localeCompare(b.name));
  const d = (promos || []).find((p) => p.id === open), ds = d && stats.get(d.id)!, state = d && stateOf(d, now);
  const lift = useMemo(() => (d && orders ? liftOf(d, orders, now) : null), [d, orders, now]);
  const [, label, , hint] = STAGES.find(([k]) => k === stage)!;
  const fade = (p: Promo) => (p.maxOrders ? `${usedBy(p.id, orders || []).length} dari ${p.maxOrders}` : '');

  const stop = (p: Promo) => desk.confirm({
    title: `Hentikan ${p.name}?`, body: 'Mulai sekarang promo ini tidak dipakai lagi di order baru. Order yang sudah memakainya tidak berubah.', yes: 'Hentikan', no: 'Tidak jadi', danger: true,
    run: () => { void desk.track(`${p.name} dihentikan`, () => stopPromo(p, now), isOwner || !p.lossBooks ? () => { void desk.track(`${p.name} berjalan lagi`, () => stopPromo(p, '')); } : undefined); },
  });
  const remove = (p: Promo) => desk.confirm({
    title: `Hapus ${p.name}?`, body: 'Promo ini belum pernah dipakai. Sesudah dihapus tidak bisa dikembalikan.', yes: 'Hapus', no: 'Tidak jadi', danger: true,
    run: () => { void desk.track(`${p.name} dihapus`, async () => { await deletePromo(p); setOpen(''); }); },
  });
  const again = (p: Promo) => setWin({ ...p, id: '', stoppedOn: '', createdAt: undefined, from: now, to: addDays(now, 13) });
  const openOrder = setTab && can('sales') ? (o: SalesOrder) => { localStorage.setItem('search_sales_order_filter', String(o.orderCode || '').replace(/^#+/, '')); setTab('sales'); } : undefined;
  const fromStale = () => {
    const rows = stale.filter((r) => ticked.includes(r.id));
    setWin(blank(now, { name: 'Habiskan stok lama', books: rows.map((r) => r.id), value: suggestPercent(rows) }));
  };
  const picked = stale.filter((r) => ticked.includes(r.id));

  return (
    <>
      <Page
        title="Promo" mobile={mobile} sub={loading ? 'Memuat…' : 'Diskon terisi sendiri di order baru yang cocok.'}
        actions={<>
          <div className="kbi-sd-search" data-on={!!q || undefined}>
            <Search size={17} aria-hidden="true" />
            <input type="text" aria-label="Cari promo" placeholder="Cari nama promo atau judul buku" value={q} onChange={(e) => setQ(e.target.value)} />
            {q && <button type="button" className="kbi-sd-ghost" aria-label="Hapus pencarian" onClick={() => setQ('')}><X size={16} /></button>}
          </div>
          <button type="button" className="kbi-sd-btn kbi-sd-btn--big kbi-sd-btn--solid" disabled={loading} onClick={() => setWin(blank(now))}><Plus size={16} />Buat promo</button>
        </>}
      >
        <div className="kbi-pm-stages" role="group" aria-label="Tahap promo">
          {STAGES.map(([k, l, sub]) => <button key={k} type="button" aria-pressed={stage === k && !word} onClick={() => { setStage(k); setQ(''); setOpen(''); }}><b className="kbi-sd-num">{loading ? '–' : inStage(k).length}</b><span><strong>{l}</strong><span className="kbi-sd-sub">{sub}</span></span></button>)}
        </div>

        <div className="kbi-sd-body" data-open={(d && !mobile) || undefined}>
          <div className="kbi-sd-list">
            {loading ? <section className="kbi-sd-card kbi-sd-wait" role="status">Memuat promo…</section> : (
              <section className="kbi-sd-card" aria-label={word ? 'Hasil cari' : label}>
                <CardHead tone={word || stage === 'done' ? undefined : stage === 'now' ? 'green' : 'blue'} title={word ? 'Hasil cari' : label} count={shown.length} hint={word ? undefined : hint} />
                {!shown.length && <p className="kbi-sd-empty">{word ? 'Tidak ada promo dengan nama atau buku itu.' : stage === 'now' ? 'Tidak ada promo yang berjalan hari ini. Tekan Buat promo untuk memulai.' : stage === 'soon' ? 'Belum ada promo yang dijadwalkan.' : 'Belum ada promo yang selesai.'}</p>}
                <ul className="kbi-pm-list">
                  {shown.map((p) => {
                    const Icon = TYPE_ICON[p.type], s = stats.get(p.id)!, quota = fade(p);
                    return (
                      <li key={p.id}><button type="button" id={`kbi-pm-${p.id}`} aria-expanded={open === p.id} data-off={stateOf(p, now) === 'done' || undefined} onClick={() => setOpen(open === p.id ? '' : p.id)}>
                        <i aria-hidden="true"><Icon size={19} /></i>
                        <span><b>{p.name}</b><span className="kbi-sd-sub">{ruleText(p, titleOf)}</span><span className="kbi-sd-sub">{booksText(p, titleOf)}</span></span>
                        <span className="when"><span>{timeText(p, now)}</span><span className="kbi-sd-sub kbi-sd-num">{dayText(p.from, false)} – {dayText(p.to, false)}</span></span>
                        <span className="use kbi-sd-num"><b>{quota || s.so} order</b><span className="kbi-sd-sub">{!s.so ? 'belum dipakai' : canAmount ? `diskon ${nt(s.discount)}` : 'memakai'}</span></span>
                      </button></li>
                    );
                  })}
                </ul>
              </section>
            )}

            {!loading && !word && stage !== 'done' && stale.length > 0 && (
              <section className="kbi-sd-card" aria-label="Stok lama">
                <CardHead tone="amber" title="Stok lama" count={stale.length} hint="Ada di gudang, tidak terjual 90 hari, dan belum ikut promo." />
                <ul className="kbi-pm-stale">
                  {(allStale ? stale : stale.slice(0, STALE_SHOW)).map((r) => (
                    <li key={r.id}><label><input type="checkbox" checked={ticked.includes(r.id)} onChange={(e) => setTicked(e.target.checked ? [...ticked, r.id] : ticked.filter((x) => x !== r.id))} /><Cover src={r.cover} small /><span><b>{r.title}</b><span className="kbi-sd-sub kbi-sd-num">{r.qty} buku, harga {nt(r.price)}</span></span>{canValue && r.value > 0 && <span className="kbi-sd-num">modal {nt(r.value)}</span>}</label></li>
                  ))}
                </ul>
                {!allStale && stale.length > STALE_SHOW && <button type="button" className="kbi-sd-link kbi-pm-all" onClick={() => setAllStale(true)}>Tampilkan semua {stale.length} buku</button>}
                {picked.length > 0 && (
                  <div className="kbi-ex-pay"><div className="kbi-ex-pay__sum"><b className="kbi-sd-num">{picked.length} buku dipilih</b><span className="kbi-sd-num">Saran diskon {suggestPercent(picked)}%{canValue ? `, modal tertahan ${nt(picked.reduce((n, r) => n + r.value, 0))}` : ''}</span></div>
                    <button type="button" className="kbi-sd-btn kbi-sd-btn--big" onClick={() => setTicked([])}>Batal pilih</button><button type="button" className="kbi-sd-btn kbi-sd-btn--big kbi-sd-btn--solid" onClick={fromStale}>Buat promo</button></div>
                )}
              </section>
            )}
          </div>

          {d && ds && !loading && (
            <Panel
              id={d.id} title={d.name} line={timeText(d, now)} label={`Rincian ${d.name}`} mobile={mobile} covered={!!win || desk.asking} rowId={`kbi-pm-${d.id}`} onClose={() => setOpen('')}
              acts={state === 'done' ? <><button type="button" className="kbi-sd-btn kbi-sd-btn--solid" onClick={() => again(d)}>Pakai lagi</button>{!usedBy(d.id, orders!).length && <button type="button" className="kbi-sd-btn kbi-sd-btn--danger" disabled={desk.busy} onClick={() => remove(d)}>Hapus</button>}</>
                : <><button type="button" className="kbi-sd-btn kbi-sd-btn--danger" disabled={desk.busy} onClick={() => stop(d)}>Hentikan</button><button type="button" className="kbi-sd-btn kbi-sd-btn--solid" onClick={() => setWin(d)}>Ubah</button></>}
            >
              <dl className="kbi-fi-pair">
                <div><dt>Order memakai</dt><dd className="kbi-sd-num">{ds.so}</dd></div>
                {canAmount && <div><dt>Diskon diberikan</dt><dd className="kbi-sd-num">{nt(ds.discount)}</dd></div>}
                {canAmount && <div><dt>Penjualan sesudah diskon</dt><dd className="kbi-sd-num">{nt(ds.sales)}</dd></div>}
                {canAmount && canValue && <div><dt>Laba kotor</dt><dd className="kbi-sd-num" data-tone={ds.profit < 0 ? 'red' : undefined}>{nt(ds.profit)}</dd></div>}
              </dl>
              {lift && (
                <div className="kbi-pm-lift"><h3>{d.books === 'all' ? 'Buku terjual per hari' : 'Buku promo terjual per hari'}</h3>
                  {([['Sebelum promo', lift.before, false], ['Selama promo', lift.during, true]] as [string, number, boolean][]).map(([t, n, on]) => <div key={t}><span>{t}</span><i data-on={on || undefined} style={{ width: `${Math.max(2, (n / Math.max(lift.before, lift.during, 0.01)) * 100)}%` }} /><b className="kbi-sd-num">{perDay(n)}</b></div>)}
                  {lift.days < 7 && <p className="kbi-sd-sub">Baru {lift.days} hari, jadi belum bisa jadi patokan.</p>}
                </div>
              )}
              <dl className="kbi-sd-facts">
                <div><dt>Aturan</dt><dd>{ruleText(d, titleOf)}</dd></div>
                <div><dt>Buku</dt><dd>{d.books === 'all' ? 'Semua buku' : d.books.map(titleOf).join(', ')}</dd></div>
                <div><dt>Berlaku</dt><dd className="kbi-sd-num">{dayText(d.from)} – {dayText(d.to)}</dd></div>
                <div><dt>Pembeli</dt><dd>{d.buyers.map((b) => BUYER_LABEL[b]).join(', ')}</dd></div>
                <div><dt>Batas</dt><dd>{[d.maxOrders ? `${d.maxOrders} order (${fade(d)} terpakai)` : '', d.oncePerBuyer ? 'sekali per pembeli' : ''].filter(Boolean).join(', ') || 'Tanpa batas'}</dd></div>
                <div><dt>Di order</dt><dd>{d.auto ? 'Terisi otomatis' : 'Dipilih sendiri di form order'}</dd></div>
                {d.lossBooks > 0 && <div><dt>Catatan</dt><dd data-tone="amber">{d.lossBooks} buku dijual rugi, disetujui owner</dd></div>}
              </dl>
              {ds.orders.length > 0 && (
                <div><h3>Order terakhir yang memakai</h3>
                  <ul className="kbi-ex-rows">{ds.orders.slice(0, USED_SHOW).map((o) => <li key={o.id}><span>{openOrder ? <button type="button" className="kbi-sd-inline kbi-sd-num" onClick={() => openOrder(o)}>{displayCode(o)}</button> : <b className="kbi-sd-num">{displayCode(o)}</b>}<span className="kbi-sd-sub">{displayName(o)}</span></span>{canAmount && <b className="kbi-sd-num">{nt(-(o.promoCents || 0))}</b>}</li>)}</ul>
                </div>
              )}
            </Panel>
          )}
        </div>
      </Page>
      {win && stock && (
        <PromoWindow
          key={win.id || 'baru'} start={win} books={stock.catalog} costOf={costOf} isOwner={isOwner} canValue={canValue} used={win.id ? usedBy(win.id, orders || []).length : 0} covered={desk.asking} onClose={() => setWin(null)}
          onSave={async (p) => { const id = await savePromo(p, titleOf); setWin(null); setTicked([]); setQ(''); setStage(stateOf(p, now)); if (!mobile) setOpen(id); say(`${p.name.trim()} disimpan`); }}
        />
      )}
      {desk.layer(!!win || !!d)}
    </>
  );
};
