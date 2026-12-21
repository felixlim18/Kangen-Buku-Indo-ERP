// Tab Penyesuaian: semua barang rusak, kurang, dan lebih, dikelompokkan per bulan.
import React, { useState } from 'react';
import { isPeriodClosed } from '../../lib/period-closing-utils';
import { shortDate } from '../../lib/order-dates';
import { adjustKind, adjustMonths, adjustValue, isBundle, isSurplus, monthName, type AdjustBundle, type AdjustKind } from '../../lib/stock-value';
import type { DamagedStock } from '../../types';
import { num, plain } from './pieces';

type Tab = 'semua' | AdjustKind | 'terbalik';
const day = (date: string) => shortDate(new Date(`${date}T12:00:00`).getTime());
const signed = (v: number) => (Math.abs(v) < 0.5 ? 'NT$ 0' : `${v > 0 ? '+' : ''}${plain(v)}`);
const haystack = (r: DamagedStock) => `${r.bookName} ${r.docNo || ''} ${r.notes || ''} ${r.journalId || ''}`.toLowerCase();

export const AdjustScreen: React.FC<{
  records: DamagedStock[];
  reversed: ReadonlySet<string>;
  closedPeriods: string[];
  query: string;
  mobile: boolean;
  startTab: 'semua' | 'terbalik';
  onOpen: (r: DamagedStock) => void;
}> = ({ records, reversed, closedPeriods, query, mobile, startTab, onOpen }) => {
  const [tab, setTab] = useState<Tab>(startTab);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [months, setMonths] = useState(12);
  const q = query.trim().toLowerCase();
  const inTab = (r: DamagedStock, t: Tab) => t === 'semua' || (t === 'terbalik' ? reversed.has(r.id) : adjustKind(r) === t);
  const shown = records.filter((r) => inTab(r, tab) && (!q || q.split(/\s+/).every((w) => haystack(r).includes(w))));
  // Bundel opname hanya di daftar lengkap; saat menyaring atau mencari, bukunya langsung terlihat
  const groups = adjustMonths(shown, tab === 'semua' && !q);
  const tabs: [Tab, string][] = [['semua', 'Semua'], ['Lebih', 'Lebih'], ['Kurang', 'Kurang'], ['Rusak', 'Rusak'], ...(reversed.size || tab === 'terbalik' ? [['terbalik', 'Jurnal terbalik'] as [Tab, string]] : [])];

  const flip = (key: string) => setOpen((s) => { const n = new Set(s); if (!n.delete(key)) n.add(key); return n; });
  const noteOf = (r: DamagedStock): { text: string; tone?: string } => {
    if (reversed.has(r.id)) return { text: `${r.docNo || ''}, jurnal ${r.journalId} terbalik`, tone: 'red' };
    const note = r.notes || (r.source === 'opname' ? 'Stock opname' : '');
    return { text: [r.docNo, note, r.totalCost ? '' : 'modal belum ada, nilainya NT$ 0'].filter(Boolean).join(', ') };
  };
  const bundleText = (b: AdjustBundle) => {
    const up = b.records.filter(isSurplus).length, bad = b.records.filter((r) => reversed.has(r.id)).length;
    return { text: `${[up ? `${up} judul lebih` : '', b.records.length - up ? `${b.records.length - up} judul kurang` : ''].filter(Boolean).join(', ')}${bad ? `, ${bad} jurnal terbalik` : ''}`, tone: bad ? 'red' : undefined };
  };

  const line = (x: DamagedStock | AdjustBundle, inside = false) => {
    const b = isBundle(x) ? x : null, r = b ? null : (x as DamagedStock);
    const date = b ? b.date : r!.date, title = b ? `Stock opname ${day(b.date)}` : r!.bookName, note = b ? bundleText(b) : noteOf(r!);
    const kind = b ? 'Opname' : adjustKind(r!), value = b ? b.records.reduce((n, i) => n + adjustValue(i), 0) : adjustValue(r!);
    const qty = b ? `${b.records.length} judul` : `${isSurplus(r!) ? '+' : '−'}${num(r!.qty || 0)}`;
    const locked = !b && isPeriodClosed(date, closedPeriods), isOpen = !!b && open.has(b.key);
    const run = () => (b ? flip(b.key) : onOpen(r!));
    const button = b ? (isOpen ? 'Tutup' : 'Lihat isi') : locked ? 'Lihat' : 'Ubah';
    const key = b ? b.key : r!.id;
    return [
      mobile ? (
        <li key={key} data-inside={inside || undefined}><button type="button" className="kbi-po-open" aria-expanded={b ? isOpen : undefined} onClick={run}>
          <span><b className="kbi-sd-cut">{title}</b><span className="kbi-sd-sub kbi-sd-cut" data-tone={note.tone}>{note.text}</span><span className="kbi-st-kindline"><i className="kbi-st-kind" data-kind={kind}>{kind}</i><span className="kbi-sd-sub kbi-sd-num">{day(date)}</span></span></span>
          <span className="kbi-st-right kbi-sd-num"><b>{qty}</b><span className="kbi-sd-sub">{signed(value)}</span></span>
        </button></li>
      ) : (
        <tr key={key} data-inside={inside || undefined} onClick={run}>
          <td className="c-tgl kbi-sd-num">{day(date)}</td>
          <th scope="row" className="c-buku"><span className="kbi-sd-title kbi-sd-cut" title={title}>{title}</span><span className="kbi-sd-sub kbi-sd-num kbi-sd-cut" data-tone={note.tone} title={note.text}>{note.text}</span></th>
          <td className="c-jenis"><i className="kbi-st-kind" data-kind={kind}>{kind}</i></td>
          <td className="c-m kbi-sd-num">{qty}</td><td className="c-m kbi-sd-num">{signed(value)}</td>
          <td className="c-act"><button type="button" className="kbi-sd-btn" aria-expanded={b ? isOpen : undefined} aria-label={`${button}: ${title}`} onClick={(e) => { e.stopPropagation(); run(); }}>{button}</button></td>
        </tr>
      ),
      ...(b && isOpen ? b.records.flatMap((i) => line(i, true)) : []),
    ];
  };

  return (
    <>
      <div className="kbi-st-tabs2" role="group" aria-label="Saring penyesuaian">
        {tabs.map(([k, label]) => <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k)}>{label} <span className="kbi-sd-num">{num(records.filter((r) => inTab(r, k)).length)}</span></button>)}
      </div>
      {!groups.length && <section className="kbi-sd-card"><p className="kbi-sd-empty">{q ? 'Tidak ada penyesuaian yang cocok.' : 'Belum ada penyesuaian di sini.'}</p></section>}
      {groups.slice(0, months).map((g) => (
        <section key={g.month} className="kbi-sd-card" aria-label={monthName(g.month)}>
          <div className="kbi-sd-card__head"><h2>{monthName(g.month)}</h2><p>{closedPeriods.includes(g.month) ? 'Periode ditutup' : ''}</p><span className="kbi-sd-num" title="Pengaruhnya ke nilai persediaan">{signed(g.net)}</span></div>
          {mobile ? <ul className="kbi-po-cards">{g.items.flatMap((x) => line(x))}</ul> : (
            <table className="kbi-st-table kbi-st-adjust">
              <thead><tr><th scope="col" className="c-tgl">Tanggal</th><th scope="col" className="c-buku">Buku</th><th scope="col" className="c-jenis">Jenis</th><th scope="col" className="c-m">Jumlah</th><th scope="col" className="c-m">Nilai</th><th scope="col" className="c-act"><span>Tindakan</span></th></tr></thead>
              <tbody>{g.items.flatMap((x) => line(x))}</tbody>
            </table>
          )}
        </section>
      ))}
      {groups.length > months && <button type="button" className="kbi-sd-btn" onClick={() => setMonths(months + 12)}>Tampilkan bulan sebelumnya</button>}
    </>
  );
};
