// Layar Piutang Usaha: ringkasan, daftar per kelompok, dan rincian satu piutang. Di HP rinciannya satu halaman penuh.
import React, { useMemo, useState } from 'react';
import { sidePanel } from '../../lib/side-panel';
import { createPortal } from 'react-dom';
import { ChevronLeft, ListPlus, Loader2, Pencil, Plus, RefreshCw, Search, X } from 'lucide-react';
import { shortDate } from '../../lib/order-dates';
import { useModalEsc } from '../../lib/use-modal-esc';
import { amt, isOpen, kindOf, leftOf, matches, ntd, OPEN_KINDS, rowText, SITE, siteOf, sortDone, sortOpen, type Kind, type Log, type Receivable } from '../../lib/receivables';
import type { PaymentPlatform } from '../../lib/auto-ship';
import type { CheckRun } from '../../lib/payment-check-context';
import { codes } from './ReceivableWindows';
import '../sales/desktop/SalesDesktop.css';
import '../sales/desktop/OrderWindows.css';
import '../purchases/Purchases.css';
import './Receivables.css';

const PAGE = 50;
const GROUPS: Record<Kind, { title: string; hint: string; short: string }> = {
  beda: { title: 'Nominal beda dengan platform', hint: 'Uangnya sudah cair, jumlahnya tidak sama.', short: 'Nominal beda' },
  sisa: { title: 'Sudah dibayar, masih ada sisa', hint: '', short: 'Masih ada sisa' },
  telat: { title: 'Terlambat, belum dibayar', hint: '', short: 'Terlambat' },
  tunggu: { title: 'Menunggu dibayar', hint: '', short: 'Menunggu' },
  lunas: { title: 'Lunas', hint: 'Yang terbaru di atas.', short: 'Lunas' },
};

export interface ScreenProps {
  list: Receivable[];
  loading: boolean;
  mobile: boolean;
  today: string;
  canAdjust: boolean;
  /** Platform yang bisa dicek extension di browser ini */
  ready: PaymentPlatform[];
  run: CheckRun | null;
  targets: number;
  openId: string;
  logs: Log[] | null;
  onOpen: (id: string) => void;
  onCheck: () => void;
  onCheckOne: (r: Receivable) => void;
  onBulk: () => void;
  onManual: () => void;
  onNominal: (r: Receivable, to?: number) => void;
  onPay: (r: Receivable) => void;
  onWriteOff: (r: Receivable) => void;
  onSettle: (list: Receivable[]) => void;
  onUndo: (r: Receivable, log: Log) => void;
  onOrder?: (r: Receivable) => void;
}

interface Act { label: string; solid?: boolean; run: () => void }
const actOf = (r: Receivable, p: ScreenProps): Act | null => {
  const kind = kindOf(r, p.today), site = siteOf(r);
  if (kind === 'lunas') return null;
  if (kind === 'beda' && p.canAdjust) return { label: 'Samakan nominal', solid: true, run: () => p.onNominal(r) };
  if (kind === 'sisa' && p.canAdjust && r.source === 'so') return { label: 'Selesaikan sisa', run: () => p.onNominal(r, r.paid + r.off) };
  if (site && p.ready.includes(site) && kind !== 'beda' && !p.run?.running) return { label: `Cek ${SITE[site]}`, run: () => p.onCheckOne(r) };
  return { label: 'Terima bayar', run: () => p.onPay(r) };
};

const Detail: React.FC<{ r: Receivable; p: ScreenProps }> = ({ r, p }) => {
  const { mobile, logs } = p, left = leftOf(r), open = isOpen(r), gone = !open && r.off > 0 && r.paid <= 0, text = rowText(r, p.today), act = actOf(r, p);
  const close = React.useCallback(() => p.onOpen(''), [p.onOpen]);
  useModalEsc(mobile, close);
  const rows: [string, number, boolean?][] = r.source === 'manual'
    ? [['Jumlah piutang', r.total, true], ['Sudah diterima', -r.paid]]
    : [['Harga buku', r.subtotal], ...(r.discount ? [['Diskon', -r.discount] as [string, number]] : []), ...(r.fee ? [['Biaya platform', -r.fee] as [string, number]] : []), ...(r.dp ? [['Sudah ditransfer di muka', -r.dp] as [string, number]] : []), ['Masuk ke rekening', r.total, true], ['Sudah diterima', -r.paid]];
  if (r.off) rows.push(['Tidak akan dibayar', -r.off]);
  rows.push(['Sisa', open ? left : 0, true]);
  const body = (
    <>
      <div>
        <p className="kbi-ar-big kbi-sd-num">{open ? ntd(left) : gone ? 'Tidak dibayar' : 'Lunas'}</p>
        <p data-tone={text.tone}>{open ? [text.main, text.sub && text.sub.charAt(0).toLowerCase() + text.sub.slice(1)].filter(Boolean).join(', ') : `${ntd(gone ? r.off : r.paid)} ${gone ? 'dicatat sebagai kerugian' : 'sudah diterima'}`}</p>
      </div>
      {open && (
        <div className="kbi-sd-panel__acts">
          {act && <button type="button" className="kbi-sd-btn kbi-sd-btn--solid" onClick={act.run}>{act.label}{act.label === 'Selesaikan sisa' && ` ${ntd(left)}`}</button>}
          <div>
            {p.canAdjust && r.source === 'so' && <button type="button" className="kbi-sd-btn" onClick={() => p.onNominal(r)}>Ubah nominal</button>}
            {act?.label !== 'Terima bayar' && <button type="button" className="kbi-sd-btn" onClick={() => p.onPay(r)}>Terima bayar</button>}
          </div>
        </div>
      )}
      <div className="kbi-ar-rows">{rows.map(([k, n, strong]) => <div key={k} className={strong ? 'is-strong' : undefined}><span>{k}</span><span className="kbi-sd-num">{k === 'Diskon' && n > 0 ? '+' : ''}{amt(n)}</span></div>)}</div>
      <div className="kbi-ar-log">
        <h3>Riwayat</h3>
        {!logs ? <p className="kbi-sd-soft" role="status">Memuat riwayat…</p> : !logs.length ? <p className="kbi-sd-soft">Belum ada jurnal untuk piutang ini.</p> : (
          <ul>
            {logs.map((l) => (
              <li key={l.id || 'lama'}>
                <span className="kbi-sd-num">{l.day ? shortDate(l.day) : ''}</span>
                <span>{l.text}<span className="kbi-sd-sub kbi-sd-num">{l.sub}</span></span>
                {l.undo && (l.kind !== 'nominal' || p.canAdjust) && <button type="button" className="kbi-sd-link" aria-label={`Batalkan ${l.text}`} onClick={() => p.onUndo(r, l)}>Batalkan</button>}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="kbi-ar-more">
        {p.onOrder && r.source === 'so' ? <button type="button" className="kbi-sd-link" onClick={() => p.onOrder!(r)}>Lihat di Sales Orders</button> : <span />}
        {open && <button type="button" className="kbi-sd-link" data-tone="red" onClick={() => p.onWriteOff(r)}>Tidak akan dibayar</button>}
      </div>
    </>
  );
  if (mobile) return createPortal(
    <div className="kbi-sd-theme kbi-po-page kbi-ar-page" role="dialog" aria-modal="true" aria-label={`Rincian ${r.name}`}>
      <header><button type="button" className="kbi-sd-ghost" aria-label="Kembali ke daftar" onClick={close}><ChevronLeft size={22} /></button><div><h2 className="kbi-sd-cut">{r.name}</h2><p className="kbi-sd-num">{codes(r)}</p></div></header>
      <div className="kbi-po-page__body">{body}</div>
    </div>,
    document.body
  );
  return (
    <aside ref={sidePanel} className="kbi-sd-panel" aria-label={`Rincian ${r.name}`}>
      <div>
        <div className="kbi-sd-panel__top"><span className="kbi-sd-num">{codes(r)}</span><button type="button" className="kbi-sd-ghost kbi-sd-panel__close" aria-label="Tutup rincian" onClick={close}><X size={18} /></button></div>
        <h2>{r.name}</h2>
        <p>{[r.channel, r.via].filter(Boolean).join(', ')}</p>
      </div>
      {body}
    </aside>
  );
};

export const ReceivableScreen: React.FC<ScreenProps> = (p) => {
  const { list, loading, mobile, today, canAdjust, run, openId } = p;
  const [part, setPart] = useState<'open' | 'done'>('open');
  const [kind, setKind] = useState<Kind | ''>('');
  const [channel, setChannel] = useState('');
  const [query, setQuery] = useState('');
  const [limits, setLimits] = useState<Partial<Record<Kind, number>>>({});

  const live = useMemo(() => list.filter(isOpen).sort(sortOpen), [list]);
  const done = useMemo(() => list.filter((r) => !isOpen(r)).sort(sortDone), [list]);
  const pool = part === 'open' ? live : done;
  const channels = useMemo(() => {
    const n = new Map<string, number>();
    pool.forEach((r) => n.set(r.channel, (n.get(r.channel) || 0) + 1));
    return [...n].sort((a, b) => b[1] - a[1]);
  }, [pool]);
  const inChannel = pool.filter((r) => !channel || r.channel === channel), shown = inChannel.filter((r) => matches(r, query));
  const byKind = (l: Receivable[], k: Kind) => l.filter((r) => kindOf(r, today) === k);
  const groups = (part === 'open' ? OPEN_KINDS.filter((k) => !kind || k === kind) : (['lunas'] as const)).map((k) => ({ k: k as Kind, rows: part === 'open' ? byKind(shown, k) : shown })).filter((g) => g.rows.length);
  const strip: [Kind | '', string, Receivable[]][] = [['', 'Belum diterima', inChannel], ...OPEN_KINDS.map((k): [Kind, string, Receivable[]] => [k, GROUPS[k].short, byKind(inChannel, k)])];
  const current = list.find((r) => r.id === openId), filtered = !!(query || kind || channel);
  const go = (next: 'open' | 'done') => { setPart(next); setKind(''); setChannel(''); setLimits({}); p.onOpen(''); };
  const stop = (fn: () => void) => (e: React.MouseEvent) => { e.stopPropagation(); fn(); };
  const toggle = (id: string) => p.onOpen(openId === id ? '' : id);

  return (
    <div className="kbi-sd kbi-sd-theme kbi-po kbi-ar" data-mobile={mobile || undefined}>
      <header className="kbi-sd-head">
        <h1>Piutang Usaha</h1>
        <div className="kbi-sd-search" data-on={!!query || undefined}>
          <Search size={17} aria-hidden="true" />
          <input type="text" aria-label="Cari piutang" placeholder={mobile ? 'Cari nama atau nomor order' : 'Cari nama, kode SO, nomor order, atau resi'} value={query} onChange={(e) => setQuery(e.target.value)} />
          {query && <button type="button" className="kbi-sd-ghost" aria-label="Hapus pencarian" onClick={() => setQuery('')}><X size={16} /></button>}
        </div>
        <button type="button" className="kbi-sd-btn kbi-sd-btn--big" onClick={p.onManual}><Plus size={16} />Piutang manual</button>
        <button type="button" className="kbi-sd-btn kbi-sd-btn--big" onClick={p.onBulk}><ListPlus size={16} />Terima banyak</button>
        <button type="button" className="kbi-sd-btn kbi-sd-btn--big kbi-sd-btn--solid" onClick={p.onCheck}>
          {run?.running ? <><Loader2 size={16} className="animate-spin" />Mengecek <span className="kbi-sd-num">{run.done} dari {run.total}</span></> : <><RefreshCw size={16} />Cek pelunasan <span className="kbi-sd-num">{p.targets || ''}</span></>}
        </button>
      </header>

      <div className="kbi-ar-tabs">
        <div role="group" aria-label="Status piutang">
          {([['open', 'Belum lunas', live.length], ['done', 'Lunas', done.length]] as const).map(([k, t, n]) => <button key={k} type="button" aria-pressed={part === k} onClick={() => go(k)}>{t} <span className="kbi-sd-num">{n}</span></button>)}
        </div>
        {channels.length > 1 && (
          <div className="kbi-ar-pills" role="group" aria-label="Saluran">
            {[['', pool.length] as [string, number], ...channels].map(([c, n]) => <button key={c} type="button" aria-pressed={channel === c} onClick={() => setChannel(c)}>{c || 'Semua'} <span className="kbi-sd-num">{n}</span></button>)}
          </div>
        )}
      </div>

      {part === 'open' && !loading && (
        <div className="kbi-ar-strip" role="group" aria-label="Ringkasan">
          {strip.map(([k, t, l]) => (
            <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(kind === k ? '' : k)}>
              <span><i className="kbi-ar-dot" data-kind={k || undefined} aria-hidden="true" />{t}</span>
              <b className="kbi-sd-num">{ntd(l.reduce((n, r) => n + leftOf(r), 0))}</b>
              <small className="kbi-sd-num">{l.length} {channel === 'Manual' ? 'piutang' : 'order'}</small>
            </button>
          ))}
        </div>
      )}

      <div className="kbi-sd-body" data-open={(!mobile && !!current) || undefined}>
        <div className="kbi-sd-list">
          {loading ? <section className="kbi-sd-card kbi-sd-wait" role="status">Memuat piutang…</section> : !groups.length && (
            <section className="kbi-sd-card kbi-sd-wait">
              {filtered ? <>Tidak ada piutang yang cocok. <button type="button" className="kbi-sd-link" onClick={() => { setQuery(''); setKind(''); setChannel(''); }}>Tampilkan semua</button></> : part === 'open' ? 'Semua piutang sudah lunas.' : 'Belum ada piutang yang lunas.'}
            </section>
          )}
          {!loading && groups.map(({ k, rows }) => {
            const g = GROUPS[k], limit = limits[k] || PAGE, rest = rows.length - limit;
            const shopee = k === 'sisa' && canAdjust ? rows.filter((r) => siteOf(r) === 'shopee') : [];
            return (
              <section key={k} className="kbi-sd-card" data-kind={k} aria-label={g.title}>
                <div className="kbi-sd-card__head">
                  <i className="kbi-ar-dot" data-kind={k} aria-hidden="true" /><h2>{g.title}</h2><span className="kbi-sd-num">{rows.length}</span>
                  {g.hint && <p>{g.hint}</p>}
                  {shopee.length > 1 && <button type="button" className="kbi-sd-btn kbi-sd-btn--main" onClick={() => p.onSettle(shopee)}>Samakan {shopee.length} order Shopee</button>}
                </div>
                {mobile ? (
                  <ul className="kbi-ar-cards">
                    {rows.slice(0, limit).map((r) => {
                      const t = rowText(r, today);
                      return <li key={r.id}><button type="button" onClick={() => p.onOpen(r.id)}><span><b className="kbi-sd-cut">{r.name}</b><span className="kbi-sd-sub kbi-sd-cut">{[r.channel, r.via].filter(Boolean).join(', ')}</span><span className="kbi-sd-sub" data-tone={t.tone}>{[t.main, k !== 'beda' && t.sub].filter(Boolean).join(', ')}</span></span><b className="kbi-sd-num">{amt(k === 'lunas' ? r.paid : leftOf(r))}</b></button></li>;
                    })}
                  </ul>
                ) : (
                  <table>
                    <thead><tr><th scope="col" className="c-nama">Pembeli</th><th scope="col" className="c-kanal">Saluran</th><th scope="col" className="c-tagih">Tagihan</th><th scope="col" className="c-sisa">{k === 'lunas' ? 'Masuk' : 'Sisa'}</th><th scope="col" className="c-ket">Keterangan</th><th scope="col" className="c-aksi" aria-label="Tindakan" /></tr></thead>
                    <tbody>
                      {rows.slice(0, limit).map((r) => {
                        const t = rowText(r, today), act = actOf(r, p);
                        return (
                          <tr key={r.id} className={openId === r.id ? 'is-open' : undefined} onClick={() => toggle(r.id)}>
                            <th scope="row" className="c-nama"><button type="button" className="kbi-sd-cut" aria-expanded={openId === r.id} onClick={stop(() => toggle(r.id))}>{r.name}</button><span className="kbi-sd-sub kbi-sd-num kbi-sd-cut">{codes(r)}</span></th>
                            <td className="c-kanal"><span className="kbi-sd-cut">{r.channel}</span><span className="kbi-sd-sub kbi-sd-cut">{r.via}</span></td>
                            <td className="c-tagih kbi-sd-num">{amt(r.total)}{canAdjust && k !== 'lunas' && r.source === 'so' ? <button type="button" className="kbi-sd-ghost" title="Ubah nominal" aria-label={`Ubah nominal ${r.name}`} onClick={stop(() => p.onNominal(r))}><Pencil size={14} /></button> : <span style={{ display: 'inline-block', width: 30 }} />}</td>
                            <td className="c-sisa kbi-sd-num">{amt(k === 'lunas' ? r.paid : leftOf(r))}</td>
                            <td className="c-ket"><b className="kbi-sd-num" data-tone={t.tone}>{t.main}</b><span className="kbi-sd-sub kbi-sd-num">{t.sub}</span></td>
                            <td className="c-aksi">{act && <button type="button" className={`kbi-sd-btn ${act.solid ? 'kbi-sd-btn--solid' : 'kbi-sd-btn--main'}`} onClick={stop(act.run)}>{act.label}</button>}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
                {rest > 0 && <button type="button" className="kbi-sd-rest" onClick={() => setLimits({ ...limits, [k]: limit + PAGE })}>Tampilkan {Math.min(rest, PAGE)} lainnya</button>}
              </section>
            );
          })}
        </div>
        {current && <Detail key={current.id} r={current} p={p} />}
      </div>
    </div>
  );
};
