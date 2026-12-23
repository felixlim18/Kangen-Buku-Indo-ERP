// Daftar Freight In untuk desktop dan HP: Siap dijurnalkan, Menunggu barang, Sudah dijurnal, dan rincian yang keluar dari samping.
// FreightInTab memegang data dan penyimpanan; komponen ini memegang tampilan.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, MoreHorizontal, Plus, ScanLine, Search, X } from 'lucide-react';
import { FREIGHT_LABEL, FREIGHT_STAGES, matchesFreight, rp, type FreightStage, type FreightView } from '../../lib/freight-list';
import { getActiveModalCount } from '../../lib/modal-stack';
import { ntd } from '../../lib/purchase-list';
import { menuGoesUp, sidePanel } from '../../lib/side-panel';
import '../sales/desktop/SalesDesktop.css';
import '../sales/desktop/OrderWindows.css';
import './Freight.css';

export type FreightAction = 'journal' | 'redo' | 'edit' | 'copy' | 'cancel' | 'remove';
const PAGE = 20;
const HINT: Record<FreightStage, string> = {
  siap: 'Barang sudah datang semua. Jurnalkan supaya biayanya masuk modal buku.',
  tunggu: 'Sudah dibayar, barangnya belum datang semua.',
  done: 'Yang terbaru di atas.',
};
const kgText = (v: FreightView) => `${(Number(v.rec.totalKg) || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })} kg`;
const rateText = (v: FreightView) => rp(v.rec.ratePerKg || (v.rec.totalKg ? v.idr / v.rec.totalKg : 0));

export interface FreightScreenProps {
  views: FreightView[];
  loading: boolean;
  mobile: boolean;
  busy: Set<string>;
  windowOpen: boolean;
  initialQuery: string;
  openCode: string;
  onOpen: (code: string) => void;
  onNew: () => void;
  onScan: () => void;
  onAct: (key: FreightAction, v: FreightView) => void;
  onUnlink: (v: FreightView, poId: string) => void;
  /** Tidak ada kalau akun ini tidak boleh melihat Jurnal Umum */
  onJournal?: (id: string) => void;
}

interface MoreItem { key: FreightAction; label: string; why?: string; off?: boolean; danger?: boolean }
const moreActions = (v: FreightView): MoreItem[] => [
  { key: 'edit', label: 'Ubah' },
  { key: 'copy', label: 'Salin nomor Freight-In' },
  ...(v.early ? [{ key: 'journal' as const, label: 'Jurnalkan sekarang', why: 'Buku yang belum datang tidak ikut kebagian' }] : []),
  ...(v.stage === 'done' && v.rec.capitalizationJournalId ? [{ key: 'cancel' as const, label: 'Batalkan jurnal' }] : []),
  { key: 'remove', label: 'Hapus', danger: true, ...(v.pos.length ? { off: true, why: 'Lepas PO-nya dulu' } : v.stage === 'done' ? { off: true, why: 'Batalkan jurnalnya dulu' } : {}) },
];
const mainAction = (v: FreightView): { key: FreightAction; label: string } | null =>
  v.stage === 'siap' ? { key: 'journal', label: 'Jurnalkan' } : v.redo ? { key: 'redo', label: 'Jurnal ulang' } : null;

const More: React.FC<{ v: FreightView; onAct: (key: FreightAction) => void }> = ({ v, onAct }) => {
  const box = useRef<HTMLDivElement>(null);
  const [up, setUp] = useState(false);
  React.useLayoutEffect(() => setUp(menuGoesUp(box.current!)), []);
  return (
    <div ref={box} className="kbi-sd-menu" data-up={up || undefined} role="menu">
      {moreActions(v).map((m) => (
        <button key={m.label} type="button" role="menuitem" disabled={m.off} className={m.danger && !m.off ? 'kbi-sd-menu__danger' : undefined} onClick={() => onAct(m.key)}>
          <span>{m.label}{m.why && <small>{m.why}</small>}</span>
        </button>
      ))}
    </div>
  );
};

type Tab = 'buku' | 'po' | 'riwayat';

// Desktop: kartu di sebelah daftar, sama seperti rincian Sales Orders. HP: satu layar penuh.
const Detail: React.FC<{
  v: FreightView; mobile: boolean; busy: boolean; menuOpen: boolean; onMenu: (open: boolean) => void; onClose: () => void;
  onAct: (key: FreightAction) => void; onUnlink: (poId: string) => void; onJournal?: (id: string) => void;
}> = ({ v, mobile, busy, menuOpen, onMenu, onClose, onAct, onUnlink, onJournal }) => {
  const [picked, setPicked] = useState<Tab>('buku');
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    box.current?.querySelector('.kbi-fi-detail__body')?.scrollTo(0, 0);
    if (mobile) { box.current?.focus(); return undefined; }
    return sidePanel(box.current);
  }, [v.code, mobile]);
  const tabs: [Tab, string, number | null][] = [...(v.books.length ? [['buku', 'Judul', v.books.length] as [Tab, string, number]] : []), ['po', 'PO', v.pos.length], ['riwayat', 'Riwayat', null]];
  const tab = tabs.some(([k]) => k === picked) ? picked : tabs[0][0];
  const main = mainAction(v);
  const steps = [
    { label: 'Dibayar', date: v.payDate, ju: v.payId },
    { label: 'Barang datang', date: v.arrived, ju: '' },
    { label: 'Dijurnal', date: v.stage === 'done' ? v.capDate || 'Sudah' : 'Belum', ju: v.capId },
  ];
  const acts = (
    <div className="kbi-fi-detail__acts">
      <button type="button" className="kbi-sd-btn" disabled={busy} onClick={() => onAct('edit')}>Ubah</button>
      {main && <button type="button" className="kbi-sd-btn kbi-sd-btn--solid" disabled={busy} onClick={() => onAct(main.key)}>{main.label}</button>}
      <span data-kbi-sd-menu className="kbi-fi-more">
        <button type="button" className="kbi-sd-btn kbi-sd-btn--icon" aria-label={`Tindakan lain di rincian ${v.code}`} aria-expanded={menuOpen} disabled={busy} onClick={() => onMenu(!menuOpen)}><MoreHorizontal size={17} /></button>
        {menuOpen && <More v={v} onAct={onAct} />}
      </span>
    </div>
  );
  const card = (
    <aside ref={box} tabIndex={-1} className={`kbi-fi-detail ${mobile ? 'kbi-sd-theme kbi-fi-detail--full' : 'kbi-sd-panel'}`} aria-label={`Rincian Freight In ${v.code}`}>
      <header>
        <div>
          <h2 className="kbi-sd-num">{v.code}</h2>
          <p data-tone={v.tone}>{v.line}</p>
        </div>
        <button type="button" className="kbi-sd-ghost" aria-label="Tutup rincian" onClick={onClose}><X size={22} /></button>
      </header>
      <div className="kbi-fi-detail__body">
        {v.warn && <p className="kbi-fi-warn">{v.warn}</p>}
        <div className="kbi-fi-total">
          <span>Total biaya</span>
          <strong className="kbi-sd-num">{rp(v.idr)}</strong>
          <span className="kbi-sd-num">sekitar {ntd(v.cents)}</span>
        </div>
        <dl className="kbi-fi-pair">
          <div>
            <dt>Biaya per buku</dt>
            <dd className="kbi-sd-num">{v.qty ? rp(v.idr / v.qty) : 'Belum ada'}</dd>
            <dd className="kbi-sd-num">{v.early ? `sementara, baru ${v.qty} buku` : v.qty ? `dibagi rata ke ${v.qty} buku` : 'menunggu barang datang'}</dd>
          </div>
          <div><dt>Berat</dt><dd className="kbi-sd-num">{kgText(v)}</dd><dd className="kbi-sd-num">{rateText(v)} per kg</dd></div>
        </dl>
        {!mobile && acts}
        <div>
          <div className="kbi-fi-tabs" role="group" aria-label="Isi rincian">
            {tabs.map(([k, label, n]) => <button key={k} type="button" aria-pressed={tab === k} onClick={() => setPicked(k)}>{label}{n !== null && <span className="kbi-sd-num"> {n}</span>}</button>)}
          </div>
          {tab === 'buku' && (
            <ul className="kbi-fi-lines">
              {v.books.map((b) => <li key={b.bookId}><span>{b.name}</span><span className="kbi-sd-num">{b.qty} buku</span><b className="kbi-sd-num">{rp(b.idr)}</b></li>)}
            </ul>
          )}
          {tab === 'po' && (v.pos.length ? (
            <ul className="kbi-fi-lines">
              {v.pos.map((p) => (
                <li key={p.id} data-row="po">
                  <span><b className="kbi-sd-num">{p.code}</b><span className="kbi-sd-num" data-tone={p.late || p.open ? 'amber' : undefined}>{p.text}</span></span>
                  <button type="button" aria-label={`Lepas ${p.code}`} disabled={busy} onClick={() => onUnlink(p.id)}>Lepas</button>
                </li>
              ))}
            </ul>
          ) : <p className="kbi-fi-none">Pilih kode ini di Purchase Orders saat menerima barangnya.</p>)}
          {tab === 'riwayat' && (
            <ul className="kbi-fi-lines">
              {steps.map((s) => (
                <li key={s.label}>
                  <span>{s.label}</span>
                  {s.ju && (onJournal ? <button type="button" className="kbi-fi-ju kbi-sd-num" onClick={() => onJournal(s.ju)}>{s.ju}</button> : <span className="kbi-sd-num">{s.ju}</span>)}
                  <b className="kbi-sd-num">{s.date}</b>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      {mobile && acts}
    </aside>
  );
  return mobile ? createPortal(card, document.body) : card;
};

export const FreightScreen: React.FC<FreightScreenProps> = (props) => {
  const { views, loading, mobile, busy, windowOpen, openCode, onOpen, onAct } = props;
  const [query, setQuery] = useState(props.initialQuery);
  const [stage, setStage] = useState<FreightStage | ''>('');
  const [menu, setMenu] = useState('');
  const [limit, setLimit] = useState(PAGE);
  useEffect(() => { if (props.initialQuery) setQuery(props.initialQuery); }, [props.initialQuery]);

  const by = useMemo(() => Object.fromEntries(FREIGHT_STAGES.map((s) => [s, views.filter((v) => v.stage === s)])) as Record<FreightStage, FreightView[]>, [views]);
  const find = query.trim();
  const found = useMemo(() => (find ? views.filter((v) => matchesFreight(v, find)) : views), [views, find]);
  const groups = FREIGHT_STAGES.filter((s) => find || !stage || s === stage).map((s) => ({ s, rows: found.filter((v) => v.stage === s) })).filter((g) => !find || g.rows.length);
  const idrOf = (s: FreightStage) => by[s].reduce((n, v) => n + v.idr, 0);
  const redos = by.done.filter((v) => v.redo).length, unposted = idrOf('siap') + idrOf('tunggu');
  // Jurnal Umum mengirim No. Doc, bukan nomor freight-nya
  const openView = openCode ? views.find((v) => v.code === openCode || v.rec.docNo === openCode) : undefined;

  useEffect(() => {
    if (!menu) return;
    const close = (e: PointerEvent) => { if (!(e.target as Element).closest?.('[data-kbi-sd-menu]')) setMenu(''); };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [menu]);
  // Fokus kembali ke barisnya sesudah rincian ditutup
  const close = () => { const code = openView?.code; onOpen(''); requestAnimationFrame(() => document.getElementById(`kbi-fi-${code}`)?.focus()); };
  // Esc menutup menu, lalu rincian. Saat jendela lain terbuka, Esc itu milik jendelanya.
  useEffect(() => {
    if (!menu && !openView) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || windowOpen || getActiveModalCount() > 0) return;
      if (menu) setMenu(''); else close();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  const act = (key: FreightAction, v: FreightView) => { setMenu(''); onAct(key, v); };
  const toggle = (code: string) => { setMenu(''); onOpen(openView?.code === code ? '' : code); };
  const pickStage = (s: FreightStage | '') => { setStage(stage === s ? '' : s); setQuery(''); setMenu(''); setLimit(PAGE); };
  const num = (n: number) => (loading ? '–' : n.toLocaleString('en-US'));
  const buttons = (v: FreightView) => {
    const main = mainAction(v), isBusy = busy.has(v.rec.id);
    return (
      <>
        {main && (
          <button type="button" className={`kbi-sd-btn ${main.key === 'journal' ? 'kbi-sd-btn--solid' : ''}`} disabled={isBusy} aria-label={`${main.label} ${v.code}`} onClick={() => act(main.key, v)}>
            {isBusy ? <Loader2 size={15} className="animate-spin" aria-label="Sedang diproses" /> : mobile && main.key === 'redo' ? 'Ulang' : main.label}
          </button>
        )}
        <span data-kbi-sd-menu className="kbi-fi-more">
          <button type="button" className="kbi-sd-dots" aria-label={`Tindakan lain untuk ${v.code}`} aria-expanded={menu === v.code} disabled={isBusy} onClick={() => setMenu(menu === v.code ? '' : v.code)}><MoreHorizontal size={17} /></button>
          {menu === v.code && <More v={v} onAct={(key) => act(key, v)} />}
        </span>
      </>
    );
  };

  return (
    <div className="kbi-sd kbi-sd-theme kbi-fi" data-mobile={mobile || undefined}>
      <header className="kbi-sd-head">
        <div className="kbi-fi-title">
          <h1>Freight In</h1>
          <p className="kbi-sd-num">{loading ? 'Memuat…' : unposted ? `${rp(unposted)} sudah dibayar, belum masuk modal buku` : 'Semua biaya sudah masuk modal buku'}</p>
        </div>
        <div className="kbi-sd-search" data-on={!!query || undefined}>
          <Search size={17} aria-hidden="true" />
          <input type="text" aria-label="Cari Freight In" placeholder={mobile ? 'Cari nomor, PO, judul' : 'Cari nomor Freight-In, No. Doc, nomor PO, judul buku'} value={query} onChange={(e) => { setQuery(e.target.value); setMenu(''); }} />
          {query && <button type="button" className="kbi-sd-ghost" aria-label="Hapus pencarian" onClick={() => setQuery('')}><X size={16} /></button>}
        </div>
        <button type="button" className="kbi-sd-btn kbi-sd-btn--big" onClick={props.onScan}><ScanLine size={17} />Scan resi</button>
        <button type="button" className="kbi-sd-btn kbi-sd-btn--big kbi-sd-btn--solid" onClick={props.onNew}><Plus size={16} />{mobile ? 'Baru' : 'Freight In baru'}</button>
      </header>

      {mobile ? (
        <div className="kbi-fi-chips" role="group" aria-label="Tahap Freight In">
          <button type="button" aria-pressed={!stage && !find} onClick={() => pickStage('')}>Semua</button>
          {FREIGHT_STAGES.map((s) => <button key={s} type="button" aria-pressed={!find && stage === s} onClick={() => pickStage(s)}>{FREIGHT_LABEL[s]} <span className="kbi-sd-num">{num(by[s].length)}</span></button>)}
        </div>
      ) : (
        <div className="kbi-sd-stages">
          <div role="group" aria-label="Tahap Freight In">
            {FREIGHT_STAGES.map((s) => (
              <button key={s} type="button" aria-pressed={!find && stage === s} onClick={() => pickStage(s)}>
                <b className="kbi-sd-num">{num(by[s].length)}</b>
                <span>
                  <strong>{FREIGHT_LABEL[s]}</strong>
                  <span className="kbi-sd-num" data-tone={s === 'done' && redos ? 'amber' : undefined}>{loading ? '' : s !== 'done' ? rp(idrOf(s)) : redos ? `${redos} perlu dijurnal ulang` : 'Sudah masuk modal buku'}</span>
                </span>
              </button>
            ))}
          </div>
          {/* Gaya .kbi-sd-stages: anak pertama = tahap, anak terakhir = status lain, yang di sini tidak ada */}
          <span hidden />
        </div>
      )}

      <div className="kbi-sd-body" data-open={(openView && !mobile) || undefined}>
      <div className="kbi-sd-list">
        {loading ? <section className="kbi-sd-card kbi-sd-wait" role="status">Memuat Freight In…</section>
          : find && !groups.length ? <section className="kbi-sd-card kbi-sd-wait">Tidak ada yang cocok. Coba nomor PO, No. Doc, atau judul buku.</section>
            : groups.map(({ s, rows }) => {
              const rest = rows.length - limit;
              return (
                <section key={s} className="kbi-sd-card" aria-label={FREIGHT_LABEL[s]}>
                  <div className="kbi-sd-card__head">
                    <i data-tone={s} aria-hidden="true" /><h2>{FREIGHT_LABEL[s]}</h2><span className="kbi-sd-num">{rows.length}</span>
                    {!mobile && <p>{HINT[s]}</p>}
                  </div>
                  {!rows.length ? <p className="kbi-sd-empty">Tidak ada sekarang.</p> : mobile ? (
                    <ul className="kbi-fi-cards">
                      {rows.slice(0, limit).map((v) => (
                        <li key={v.code}>
                          <button type="button" id={`kbi-fi-${v.code}`} onClick={() => toggle(v.code)}>
                            <b className="kbi-sd-num kbi-sd-cut">{v.code}</b>
                            <span className="kbi-sd-cut" data-tone={v.tone}>{v.info}</span>
                            <span className="kbi-sd-sub kbi-sd-num kbi-sd-cut">{kgText(v)}, {rp(v.idr)}</span>
                          </button>
                          {buttons(v)}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <table>
                      <thead><tr>{[['kode', 'Freight-In'], ['berat', 'Berat'], ['barang', 'Barang'], ['biaya', 'Biaya'], ['aksi', 'Tindakan']].map(([k, label]) => <th key={k} scope="col" className={`c-${k}`}><span>{label}</span></th>)}</tr></thead>
                      <tbody>
                        {rows.slice(0, limit).map((v) => (
                          <tr key={v.code} className={openView === v ? 'is-open' : undefined} onClick={(e) => { if (!(e.target as Element).closest('.c-aksi')) toggle(v.code); }}>
                            <th scope="row" className="c-kode">
                              <button type="button" id={`kbi-fi-${v.code}`} className="kbi-sd-title kbi-sd-num kbi-sd-cut" aria-expanded={openView === v}>{v.code}</button>
                              <span className="kbi-sd-sub kbi-sd-num kbi-sd-cut">{v.rec.docNo}, {v.payDate}</span>
                            </th>
                            <td className="c-berat kbi-sd-num"><span>{kgText(v)}</span><span className="kbi-sd-sub kbi-sd-cut">{rateText(v)}/kg</span></td>
                            <td className="c-barang"><span className="kbi-sd-info kbi-sd-cut" data-tone={v.tone} title={v.info}>{v.info}</span><span className="kbi-sd-sub kbi-sd-num kbi-sd-cut" title={v.sub}>{v.sub}</span></td>
                            <td className="c-biaya kbi-sd-num"><b>{rp(v.idr)}</b><span className="kbi-sd-sub">{ntd(v.cents)}</span></td>
                            <td className="c-aksi"><div className="kbi-sd-acts">{buttons(v)}</div></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                  {rest > 0 && <button type="button" className="kbi-sd-rest" onClick={() => setLimit(limit + PAGE)}>Tampilkan {Math.min(rest, PAGE)} lainnya</button>}
                </section>
              );
            })}
      </div>
      {openView && (
        <Detail v={openView} mobile={mobile} busy={busy.has(openView.rec.id)} menuOpen={menu === 'panel'} onMenu={(open) => setMenu(open ? 'panel' : '')} onClose={close} onAct={(key) => act(key, openView)} onUnlink={(poId) => props.onUnlink(openView, poId)} onJournal={props.onJournal} />
      )}
      </div>
    </div>
  );
};
