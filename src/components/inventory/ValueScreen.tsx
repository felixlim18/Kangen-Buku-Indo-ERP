// Tab Nilai bulanan: perubahan nilai persediaan satu bulan, kecocokannya dengan buku besar, dan nilai per buku.
import React, { useDeferredValue, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { ReportRow } from '../../lib/perpetual-inventory';
import { matchesTitle } from '../../lib/stock-list';
import { gapStory, monthName, type MonthCheck, type MonthFlow } from '../../lib/stock-value';
import { Cover } from '../sales/desktop/parts';
import { cents, Equation, neg, num, plain } from './pieces';

type Tab = 'gerak' | 'nilai' | 'sisa' | 'semua';
const PAGE = 50;
const moved = (r: ReportRow) => !!(r.stokMasuk || r.stokKeluar || r.rusak);
/** Di bawah setengah sen dianggap nol: sisa pembagian */
const hasValue = (r: ReportRow) => Math.abs(r.totalNilaiStok) >= 0.5;
const TEST: Record<Tab, (r: ReportRow) => boolean> = { gerak: moved, nilai: hasValue, sisa: (r) => r.stokAkhir <= 0 && hasValue(r), semua: () => true };
const TABS: [Tab, string][] = [['gerak', 'Bergerak'], ['nilai', 'Punya nilai'], ['sisa', 'Nilai tanpa stok'], ['semua', 'Semua']];
const COLS: [string, (r: ReportRow) => number][] = [['Awal', (r) => r.stokAwal], ['+ Masuk', (r) => r.stokMasuk], ['− Keluar', (r) => r.stokKeluar], ['− Rusak', (r) => r.rusak], ['= Akhir', (r) => r.stokAkhir]];

export const ValueScreen: React.FC<{
  month: string;
  thisMonth: string;
  onMonth: (by: number) => void;
  rows: ReportRow[];
  flow: MonthFlow;
  checks: MonthCheck[];
  /** Penyesuaian yang jurnalnya terbalik sampai bulan ini, dan pengaruhnya ke selisih (sen) */
  reversed: { count: number; effect: number };
  closed: boolean;
  query: string;
  mobile: boolean;
  onOpenBook?: (id: string) => void;
  onReversed?: () => void;
  onPost?: () => void;
}> = (p) => {
  const { rows, flow, checks, reversed, mobile } = p;
  const [tab, setTab] = useState<Tab>('gerak');
  const [limit, setLimit] = useState(PAGE);
  const find = useDeferredValue(p.query.trim());
  const now = checks[checks.length - 1];
  const list = useMemo(() => (find ? rows.filter((r) => matchesTitle(r.book.bookName || '', find)) : rows.filter(TEST[tab]))
    .sort((a, b) => b.totalNilaiStok - a.totalNilaiStok || b.stokAkhir - a.stokAkhir || (a.book.bookName || '').localeCompare(b.book.bookName || '')), [rows, tab, find]);
  const counts = useMemo(() => Object.fromEntries(TABS.map(([k]) => [k, rows.filter(TEST[k]).length])), [rows]);
  const total = list.reduce((n, r) => n + r.totalNilaiStok, 0);
  const pick = (t: Tab) => { setTab(t); setLimit(PAGE); };
  const q = flow.qty;

  return (
    <>
      <div className="kbi-st-month">
        <button type="button" className="kbi-sd-btn kbi-sd-btn--icon" aria-label="Bulan sebelumnya" onClick={() => p.onMonth(-1)}><ChevronLeft size={17} /></button>
        <h2 aria-live="polite">{monthName(p.month)}</h2>
        <button type="button" className="kbi-sd-btn kbi-sd-btn--icon" aria-label="Bulan berikutnya" disabled={p.month >= p.thisMonth} onClick={() => p.onMonth(1)}><ChevronRight size={17} /></button>
        {p.closed && <span className="kbi-sd-chip" data-tone="cancel">Periode ditutup</span>}
        <p>Termasuk buku yang sedang dikirim ke pembeli dan belum selesai.</p>
      </div>
      <Equation label="Perubahan nilai bulan ini" small mobile={mobile} cells={[
        { key: 'awal', op: '', label: 'Nilai awal', value: plain(flow.opening), sub: `${num(q.awal)} buku` },
        { key: 'masuk', op: '+', label: 'Masuk', value: plain(flow.masuk), sub: `${num(q.masuk)} buku${Math.abs(flow.freight) >= 0.5 ? `, freight ${plain(flow.freight)}` : ''}` },
        { key: 'keluar', op: '−', label: 'Keluar', value: plain(flow.keluar), sub: `${num(q.keluar)} buku` },
        { key: 'rusak', op: '−', label: 'Rusak dan kurang', value: plain(flow.rusak), sub: q.rusak ? `${num(q.rusak)} buku` : 'tidak ada' },
        { key: 'akhir', op: '=', label: 'Nilai akhir', value: plain(flow.closing), sub: `${num(q.akhir)} buku` },
      ]} />

      {now && (
        <section className="kbi-sd-card kbi-st-check" data-ok={now.ok || undefined} aria-label="Kecocokan dengan buku besar">
          <div>
            <div><h2>{now.ok ? 'Cocok dengan buku besar' : `Beda ${cents(Math.abs(now.gap))} dengan buku besar`}</h2><p>{gapStory(checks)}</p></div>
            <dl><div><dt>Laporan ini</dt><dd className="kbi-sd-num">{cents(now.value)}</dd></div><div><dt>Buku besar 1201 + 1202</dt><dd className="kbi-sd-num">{cents(now.ledger)}</dd></div></dl>
          </div>
          <ol aria-label="Selisih enam bulan terakhir">
            {checks.map((c) => <li key={c.month} data-bad={!c.ok || undefined} aria-current={c.month === p.month || undefined}><span>{monthName(c.month, false)}</span><span className="kbi-sd-num kbi-sd-cut">{c.ok ? 'Cocok' : `Beda ${plain(Math.abs(c.gap))}`}</span></li>)}
          </ol>
          {reversed.count > 0 && (
            <div className="kbi-st-why">
              <div><b>{reversed.count} penyesuaian punya jurnal yang terbalik</b><span className="kbi-sd-sub">Catatannya menambah stok tapi jurnalnya mengurangi persediaan, atau sebaliknya. Ini menjelaskan {cents(reversed.effect)} dari selisihnya. Betulkan jurnalnya di Akun Jurnal.</span></div>
              {p.onReversed && <button type="button" className="kbi-sd-btn" onClick={p.onReversed}>Lihat {reversed.count} penyesuaian</button>}
            </div>
          )}
          {!now.ok && !reversed.count && p.onPost && (
            <div className="kbi-st-why">
              <div><b>Cari dulu penyebabnya</b><span className="kbi-sd-sub">Lihat bulan pertama yang berbeda. Selisih hanya dicatat sebagai jurnal penyesuaian kalau sebabnya memang tidak bisa dibetulkan.</span></div>
              <button type="button" className="kbi-sd-btn" onClick={p.onPost}>Catat jurnal selisih</button>
            </div>
          )}
        </section>
      )}

      <section className="kbi-sd-card" aria-label="Nilai per buku">
        <div className="kbi-st-cardtabs" role="group" aria-label="Saring buku">
          {TABS.map(([k, label]) => <button key={k} type="button" aria-pressed={!find && tab === k} onClick={() => pick(k)}>{label} <span className="kbi-sd-num">{num(counts[k])}</span></button>)}
        </div>
        {!list.length ? <p className="kbi-sd-empty">{find ? 'Tidak ada judul yang cocok.' : 'Tidak ada buku di sini bulan ini.'}</p> : mobile ? (
          <ul className="kbi-po-cards">{list.slice(0, limit).map((r) => (
            <li key={r.book.id}><button type="button" className="kbi-po-open" disabled={!p.onOpenBook} onClick={() => p.onOpenBook!(r.book.id)}>
              <Cover src={r.book.cover} />
              <span><b className="kbi-sd-cut">{r.book.bookName}</b><span className="kbi-sd-sub kbi-sd-num kbi-sd-cut">{neg(r.stokAwal)} + {num(r.stokMasuk)} − {num(r.stokKeluar + r.rusak)} = {neg(r.stokAkhir)} buku</span><span className="kbi-sd-sub kbi-sd-num">{cents(r.hargaRataRata)} per buku</span></span>
              <span className="kbi-sd-num kbi-st-money">{plain(r.totalNilaiStok)}</span>
            </button></li>
          ))}</ul>
        ) : (
          <table className="kbi-st-table kbi-st-values">
            <thead><tr><th scope="col" className="c-buku">Buku</th>{COLS.map(([t]) => <th key={t} scope="col" className="c-n">{t}</th>)}<th scope="col" className="c-m">Modal per buku</th><th scope="col" className="c-m">Nilai</th></tr></thead>
            <tbody>{list.slice(0, limit).map((r) => (
              <tr key={r.book.id} onClick={() => p.onOpenBook?.(r.book.id)}>
                <th scope="row" className="c-buku"><div className="kbi-sd-book"><Cover src={r.book.cover} small /><div><button type="button" className="kbi-sd-title kbi-sd-cut" title={r.book.bookName} disabled={!p.onOpenBook}>{r.book.bookName}</button></div></div></th>
                {COLS.map(([t, get]) => <td key={t} className="c-n kbi-sd-num" data-zero={!get(r) || undefined}>{neg(get(r))}</td>)}
                <td className="c-m kbi-sd-num" data-zero={!r.hargaRataRata || undefined}>{plain(r.hargaRataRata)}</td><td className="c-m kbi-sd-num" data-tone={r.totalNilaiStok <= -0.5 ? 'red' : undefined}>{plain(r.totalNilaiStok)}</td>
              </tr>
            ))}</tbody>
            <tfoot><tr><th scope="row" className="c-buku">{num(list.length)} judul</th>{COLS.map(([t, get]) => <td key={t} className="c-n kbi-sd-num">{neg(list.reduce((n, r) => n + get(r), 0))}</td>)}<td className="c-m" /><td className="c-m kbi-sd-num">{cents(total)}</td></tr></tfoot>
          </table>
        )}
        {list.length > limit && <button type="button" className="kbi-sd-rest" onClick={() => setLimit(limit + PAGE * 2)}>Tampilkan {num(Math.min(list.length - limit, PAGE * 2))} lainnya</button>}
      </section>
      {mobile && list.length > 0 && <p className="kbi-sd-foot">{num(list.length)} judul, nilai {cents(total)}.</p>}
    </>
  );
};
