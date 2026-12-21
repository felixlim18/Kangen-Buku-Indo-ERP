// Tab Stock opname: hitung buku di rak, lalu selisihnya dicatat sebagai penyesuaian.
import React, { useDeferredValue, useId, useMemo, useRef, useState } from 'react';
import { Loader2, Minus, MoreHorizontal, Plus, X } from 'lucide-react';
import { toLocalDateStr } from '../../lib/date-utils';
import { isPeriodClosed } from '../../lib/period-closing-utils';
import { countRows, matchesTitle, type CountRow, type CountState, type StockRow } from '../../lib/stock-list';
import { AskDialog, BigWindow, Cover, Menu, type Ask, type ToastState } from '../sales/desktop/parts';
import { cents, neg, num } from './pieces';
import { useCounts } from './use-counts';

type Tab = 'semua' | 'belum' | 'beda' | 'sesuai' | 'ulang';
const PAGE = 60;
const isDiff = (s: CountState) => s === 'lebih' || s === 'kurang' || s === 'ulang';
const inTab = (r: CountRow, t: Tab) => t === 'semua' || (t === 'beda' ? isDiff(r.state) : r.state === t);

export interface OpnameScreenProps {
  rows: StockRow[];
  query: string;
  mobile: boolean;
  closedPeriods: string[];
  canProcess: boolean;
  /** Ambil stok terbaru sebelum selisihnya diperiksa */
  onRefresh: () => Promise<void>;
  onPost: (row: CountRow, date: string, notes: string) => Promise<void>;
  setToast: (t: ToastState | null) => void;
}

const resultOf = (r: CountRow, blind: boolean): { text: string; tone?: string } => {
  if (r.state === 'belum') return { text: 'Belum dihitung' };
  if (r.state === 'ulang') return { text: blind ? 'Stok berubah, hitung lagi' : `Stok berubah jadi ${neg(r.system)}, hitung lagi`, tone: 'amber' };
  if (blind) return { text: 'Sudah dihitung', tone: 'green' };
  return r.state === 'sesuai' ? { text: 'Sesuai', tone: 'green' } : { text: `${r.diff > 0 ? 'Lebih' : 'Kurang'} ${num(Math.abs(r.diff))}`, tone: r.diff > 0 ? 'green' : 'amber' };
};

const Line: React.FC<{ r: CountRow; blind: boolean; mobile: boolean; onSet: (r: CountRow, n: number | null) => void }> = React.memo(({ r, blind, mobile, onSet }) => {
  const res = resultOf(r, blind), from = r.n ?? (blind ? 0 : Math.max(0, r.system));
  const less = () => onSet(r, Math.max(0, from - 1)), more = () => onSet(r, from + 1);
  const type = (v: string) => { const d = v.replace(/\D/g, ''); onSet(r, d === '' ? null : Math.min(99999, parseInt(d, 10))); };
  const box = (
    <span className="kbi-sd-qty kbi-po-qty">
      <button type="button" aria-label={`Kurangi ${r.title}`} disabled={r.n === 0} onClick={less}><Minus size={16} /></button>
      <input className="kbi-sd-num" inputMode="numeric" aria-label={`Jumlah dihitung ${r.title}`} placeholder="?" value={r.n ?? ''} onFocus={(e) => e.target.select()} onChange={(e) => type(e.target.value)} />
      <button type="button" aria-label={`Tambah ${r.title}`} onClick={more}><Plus size={16} /></button>
    </span>
  );
  const same = !blind && r.system >= 0 && <button type="button" className="kbi-sd-btn kbi-st-same" aria-pressed={r.state === 'sesuai'} onClick={() => onSet(r, r.state === 'sesuai' ? null : r.system)}>{r.state === 'sesuai' ? 'Sesuai' : `Sesuai, ${num(r.system)}`}</button>;
  if (mobile) return (
    <li className="kbi-st-count">
      <div><Cover src={r.cover} small /><span><b className="kbi-sd-cut">{r.title}</b><span className="kbi-sd-sub kbi-sd-num" data-tone={res.tone}>{r.state === 'belum' ? (blind ? res.text : `Di sistem ${neg(r.system)}`) : `${res.text}${blind || r.state === 'ulang' ? '' : `, di sistem ${neg(r.system)}`}`}</span></span></div>
      <div>{box}{same}</div>
    </li>
  );
  return (
    <tr>
      <th scope="row" className="c-buku"><div className="kbi-sd-book"><Cover src={r.cover} small /><div><span className="kbi-sd-title kbi-sd-cut" title={r.title}>{r.title}</span></div></div></th>
      <td className="c-n kbi-sd-num">{blind ? '?' : neg(r.system)}</td>
      <td className="c-hitung">{box}{same}</td>
      <td className="c-hasil"><span data-tone={res.tone}>{res.text}</span>{!blind && r.diff !== 0 && r.state !== 'ulang' && r.modal > 0 && <span className="kbi-sd-sub kbi-sd-num">{r.diff > 0 ? '+' : '−'}{cents(Math.abs(r.diff) * r.modal)}</span>}</td>
    </tr>
  );
});

const ReviewWindow: React.FC<{ rows: CountRow[]; closedPeriods: string[]; done: number; total: number; error: string; onRun: (date: string, notes: string) => void; onClose: () => void }> = ({ rows, closedPeriods, done, total, error, onRun, onClose }) => {
  const id = useId();
  const [date, setDate] = useState(toLocalDateStr());
  const [notes, setNotes] = useState('');
  const busy = total > 0;
  const up = rows.filter((r) => r.diff > 0), down = rows.filter((r) => r.diff < 0);
  const value = (list: CountRow[]) => list.reduce((n, r) => n + Math.abs(r.diff) * r.modal, 0), pcs = (list: CountRow[]) => list.reduce((n, r) => n + Math.abs(r.diff), 0);
  const closed = isPeriodClosed(date, closedPeriods);
  return (
    <BigWindow className="kbi-po-win kbi-st-win" labelledBy={`${id}-judul`} busy={busy} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (!busy && date && !closed && rows.length) onRun(date, notes.trim()); }}>
        <header className="kbi-po-win__head">
          <div><h2 id={`${id}-judul`}>Catat {num(rows.length)} selisih</h2><p>Stok di sistem diubah mengikuti hitunganmu.</p></div>
          <button type="button" className="kbi-sd-ghost kbi-sd-form__x" aria-label="Tutup" disabled={busy} onClick={onClose}><X size={18} /></button>
        </header>
        <fieldset className="kbi-po-win__body" disabled={busy}>
          {!rows.length && !busy && <p>Setelah stok terbaru dimuat, tidak ada selisih lagi. Tutup jendela ini dan lanjutkan menghitung.</p>}
          <ul className="kbi-po-lines">{rows.map((r) => <li key={r.id}><Cover src={r.cover} small /><span><b>{r.title}</b><span className="kbi-sd-sub kbi-sd-num">{neg(r.system)} → {num(r.n!)}</span></span><span className="kbi-sd-num" data-tone={r.diff > 0 ? 'green' : 'amber'}>{r.diff > 0 ? '+' : '−'}{num(Math.abs(r.diff))}</span></li>)}</ul>
          <div className="kbi-po-two">
            <label className="kbi-sd-field"><span className="kbi-sd-lab">Tanggal</span><input type="date" required className="kbi-sd-in" value={date} onChange={(e) => setDate(e.target.value)} /></label>
            <label className="kbi-sd-field"><span className="kbi-sd-lab">Catatan, boleh kosong</span><input className="kbi-sd-in" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Misalnya opname akhir tahun" /></label>
          </div>
          <div className="kbi-st-journal"><span className="kbi-sd-lab">Jurnal yang akan dibuat, satu per judul</span>
            {up.length > 0 && <p><span>{num(pcs(up))} buku lebih: debit 1201, kredit 4104</span><span className="kbi-sd-num">{cents(value(up))}</span></p>}
            {down.length > 0 && <p><span>{num(pcs(down))} buku kurang: debit 5500, kredit 1201</span><span className="kbi-sd-num">{cents(value(down))}</span></p>}
            {rows.some((r) => !r.modal) && <p className="kbi-sd-sub">{num(rows.filter((r) => !r.modal).length)} judul belum punya modal, jadi nilainya NT$ 0.</p>}
          </div>
          {(error || closed) && <p className="kbi-st-error" role="alert">{closed ? `Periode ${date.slice(0, 7)} sudah ditutup. Pilih tanggal lain.` : error}</p>}
        </fieldset>
        <footer className="kbi-po-win__foot">
          <button type="button" className="kbi-sd-btn" disabled={busy} onClick={onClose}>Batal</button>
          <button type="submit" className="kbi-sd-btn kbi-sd-btn--solid" disabled={busy || closed || !rows.length}>{busy ? <><Loader2 size={16} className="animate-spin" />{done} dari {total}</> : `Catat ${num(rows.length)} selisih`}</button>
        </footer>
      </form>
    </BigWindow>
  );
};

export const OpnameScreen: React.FC<OpnameScreenProps> = (p) => {
  const { rows, mobile, setToast } = p;
  const { counts, put, clear, flush, state, startedMs, movedCount } = useCounts(true);
  const [tab, setTab] = useState<Tab>('semua');
  const [blind, setBlind] = useState(false);
  const [empty, setEmpty] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const [menu, setMenu] = useState(false);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [review, setReview] = useState<string[] | null>(null);
  const [checking, setChecking] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [error, setError] = useState('');
  const find = useDeferredValue(p.query.trim());

  const all = useMemo(() => countRows(rows, counts, empty || !!find), [rows, counts, empty, find]);
  // Yang dihitung di progres hanya yang ada di gudang, walaupun pencarian ikut memunculkan yang kosong
  const base = useMemo(() => all.filter((r) => empty || r.system !== 0 || r.n !== null), [all, empty]);
  const shownTab = tab === 'ulang' && !base.some((r) => r.state === 'ulang') ? 'semua' : tab;
  const shown = find ? all.filter((r) => matchesTitle(r.title, find)) : all.filter((r) => inTab(r, shownTab));
  const counted = base.filter((r) => r.state !== 'belum'), diffs = base.filter((r) => r.state === 'lebih' || r.state === 'kurang'), again = base.filter((r) => r.state === 'ulang');
  const sumOf = (s: 'lebih' | 'kurang') => { const l = diffs.filter((r) => r.state === s); return { pcs: l.reduce((n, r) => n + Math.abs(r.diff), 0), value: l.reduce((n, r) => n + Math.abs(r.diff) * r.modal, 0) }; };
  const pct = base.length ? Math.round((counted.length / base.length) * 100) : 0;
  const countOf = (t: Tab) => base.filter((r) => inTab(r, t)).length;

  const putRef = useRef(put);
  putRef.current = put;
  const onSet = useMemo(() => (r: CountRow, n: number | null) => putRef.current({ [r.id]: n === null ? null : { n, s: r.system } }), []);

  const check = async () => {
    setChecking(true);
    try { await flush(); await p.onRefresh(); setError(''); setReview([]); } catch { setToast({ text: 'Stok terbaru gagal diambil. Coba lagi.', error: true }); } finally { setChecking(false); }
  };
  // Isi jendela dibaca dari data yang baru dimuat ulang
  const toPost = review === null ? [] : diffs.filter((r) => !review.length || review.includes(r.id));
  const run = async (date: string, note: string) => {
    const list = toPost, ok: string[] = [], bad: CountRow[] = [];
    setError('');
    setProgress({ done: 0, total: list.length });
    // Satu per satu: kalau satu gagal, yang lain tetap tercatat utuh
    for (const r of list) {
      try { await p.onPost(r, date, note ? `Stock Opname - ${note}` : 'Stock Opname'); ok.push(r.id); } catch (err) { console.error('Opname gagal dicatat:', r.title, err); bad.push(r); }
      setProgress((x) => ({ ...x, done: x.done + 1 }));
    }
    // Sekarang sistem sama dengan hitungannya: tetap tercatat sudah dihitung, dan tidak bisa dicatat dua kali
    put(Object.fromEntries(list.filter((r) => ok.includes(r.id)).map((r) => [r.id, { n: r.n!, s: r.n! }])));
    await flush();
    let fresh = true;
    try { await p.onRefresh(); } catch { fresh = false; }
    setProgress({ done: 0, total: 0 });
    if (bad.length) { setReview(bad.map((r) => r.id)); setError(`${ok.length} tercatat. Gagal: ${bad.map((r) => r.title).join(', ')}.`); return; }
    setReview(null);
    setToast({ text: `${num(ok.length)} selisih tercatat di Penyesuaian${fresh ? '' : '. Stok terbaru gagal dimuat, tekan Data untuk memuat ulang'}` });
  };

  const left = base.length - counted.length;
  const finish = () => setAsk({
    title: left ? `Selesai, ${num(left)} judul belum dihitung?` : 'Opname selesai?', body: 'Tidak ada selisih yang perlu dicatat. Hitungannya dihapus supaya opname berikutnya mulai dari nol. Stok tidak berubah.',
    yes: 'Selesai', no: left ? 'Lanjut menghitung' : 'Batal', run: () => { void clear(Object.keys(counts)).then(() => setToast({ text: 'Opname selesai' })); },
  });

  const saved = state === 'loading' ? 'Memuat hitungan…' : state === 'error' ? 'Belum tersimpan. Periksa koneksi, lalu ubah salah satu angka lagi.' : state === 'saving' ? 'Menyimpan…' : `${startedMs ? `Dimulai ${new Date(startedMs).toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}. ` : ''}Tersimpan otomatis, bisa dilanjutkan di ${mobile ? 'laptop' : 'HP'}.`;
  const cell = (label: string, s: 'lebih' | 'kurang') => { const x = sumOf(s); return <div><span className="kbi-sd-sub">{label}</span><b className="kbi-sd-num" data-tone={x.pcs ? (s === 'lebih' ? 'green' : 'amber') : undefined}>{blind ? '?' : x.pcs ? `${num(x.pcs)} buku` : 'Tidak ada'}</b>{!blind && x.value > 0 && <span className="kbi-sd-sub kbi-sd-num">{cents(x.value)}</span>}</div>; };

  return (
    <>
      <section className="kbi-sd-card kbi-st-progress" aria-label="Progres hitung">
        <div><p><b className="kbi-sd-num">{num(counted.length)}</b> dari <span className="kbi-sd-num">{num(base.length)}</span> judul sudah dihitung</p><progress value={pct} max={100} aria-label="Progres hitung" /><span className="kbi-sd-sub" data-tone={state === 'error' ? 'red' : undefined} role="status">{saved}{movedCount > 0 && ` ${num(movedCount)} hitungan lama dari perangkat ini ikut dipindahkan.`}</span></div>
        {cell('Lebih', 'lebih')}{cell('Kurang', 'kurang')}
        <div className="kbi-st-progress__acts">
          {p.canProcess && <button type="button" className="kbi-sd-btn kbi-sd-btn--solid kbi-sd-btn--big" disabled={!counted.length || checking || state === 'loading' || (!diffs.length && again.length > 0)} onClick={diffs.length ? check : finish}>{checking ? <Loader2 size={16} className="animate-spin" aria-label="Memeriksa" /> : diffs.length ? `Periksa ${num(diffs.length)} selisih` : 'Selesai'}</button>}
          <span className="kbi-sd-more" data-kbi-sd-menu>
            <button type="button" className="kbi-sd-btn kbi-sd-btn--big kbi-sd-btn--icon" aria-label="Menu stock opname" aria-expanded={menu} onClick={() => setMenu(!menu)}><MoreHorizontal size={18} /></button>
            {menu && <Menu items={[
              { key: 'blind', label: 'Sembunyikan angka sistem', on: blind, run: () => { setBlind(!blind); setTab('semua'); setMenu(false); } },
              { key: 'empty', label: 'Ikutkan stok 0', on: empty, run: () => { setEmpty(!empty); setMenu(false); } },
              ...(counted.length ? [{ key: 'clear', label: 'Mulai dari awal', danger: true, run: () => { setMenu(false); setAsk({ title: 'Hapus semua hitungan?', body: `${num(Object.keys(counts).length)} hitungan yang belum dicatat hilang di semua perangkat. Stok tidak berubah.`, yes: 'Hapus hitungan', no: 'Batal', danger: true, run: () => { void clear(Object.keys(counts)); } }); } }] : []),
            ]} />}
          </span>
        </div>
      </section>
      {again.length > 0 && <div className="kbi-sd-strip"><p><strong>{num(again.length)} judul perlu dihitung lagi.</strong> Stoknya berubah sesudah dihitung, misalnya karena ada order yang dikemas.</p><button type="button" className="kbi-sd-btn" onClick={() => setTab(tab === 'ulang' ? 'semua' : 'ulang')}>{tab === 'ulang' ? 'Lihat semua' : 'Lihat'}</button></div>}
      <section className="kbi-sd-card" aria-label="Daftar hitung">
        <div className="kbi-st-cardtabs" role="group" aria-label="Saring hitungan">
          {([['semua', 'Semua'], ['belum', 'Belum dihitung'], ...(blind ? [] : [['beda', 'Berbeda'], ['sesuai', 'Sesuai']])] as [Tab, string][]).map(([k, label]) => <button key={k} type="button" aria-pressed={!find && shownTab === k} onClick={() => { setTab(k); setLimit(PAGE); }}>{label} <span className="kbi-sd-num">{num(countOf(k))}</span></button>)}
        </div>
        {state === 'loading' ? <p className="kbi-sd-empty" role="status">Memuat hitungan…</p> : !shown.length ? <p className="kbi-sd-empty">{find ? 'Tidak ada judul yang cocok.' : tab === 'belum' ? 'Semua judul sudah dihitung.' : 'Tidak ada buku di sini.'}</p> : mobile ? (
          <ul>{shown.slice(0, limit).map((r) => <Line key={r.id} r={r} blind={blind} mobile onSet={onSet} />)}</ul>
        ) : (
          <table className="kbi-st-table kbi-st-counts">
            <thead><tr><th scope="col" className="c-buku">Buku</th><th scope="col" className="c-n">Di sistem</th><th scope="col" className="c-hitung">Dihitung</th><th scope="col" className="c-hasil">Hasil</th></tr></thead>
            <tbody>{shown.slice(0, limit).map((r) => <Line key={r.id} r={r} blind={blind} mobile={false} onSet={onSet} />)}</tbody>
          </table>
        )}
        {shown.length > limit && <button type="button" className="kbi-sd-rest" onClick={() => setLimit(limit + PAGE)}>Tampilkan {num(Math.min(shown.length - limit, PAGE))} lainnya</button>}
      </section>
      {review !== null && <ReviewWindow rows={toPost} closedPeriods={p.closedPeriods} done={progress.done} total={progress.total} error={error} onRun={run} onClose={() => { setReview(null); setError(''); }} />}
      {ask && <AskDialog ask={ask} onClose={() => setAsk(null)} />}
    </>
  );
};
