// Jurnal Umum: tiap jurnal ditulis lengkap dengan akun, debit, dan kreditnya. Hanya jurnal manual yang bisa diubah di sini.
import React, { useEffect, useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { accountName, type Entry } from '../../lib/accounting';
import { CATS, finder, inMonth, isBalanced, isManual, monthsOf, rupiahText, shortDay, sourceOf, type Cat } from '../../lib/double-entry';
import { monthName } from '../../lib/report';
import { saveExcel } from '../../lib/stock-export';
import { Stepper } from '../accounting/parts';
import { JournalForm } from './Windows';
import { exact, Find, leave, linesOf, Pills, Screen, type ScreenProps } from './parts';

const SHOW = 50, FROM = 'search_journal_filter';
const thisYear = (day: string, now: string) => (day.slice(0, 4) === now.slice(0, 4) ? shortDay(day) : `${shortDay(day)} ${day.slice(0, 4)}`);

export const JournalScreen: React.FC<ScreenProps> = ({ desk, led, jump, can, open }) => {
  // Nomor jurnal yang dititipkan Freight In dicari di semua bulan
  const [sent] = useState(() => localStorage.getItem(FROM) || jump.q || '');
  useEffect(() => localStorage.removeItem(FROM), []);
  const now = led?.now || '', [picked, setYm] = useState(jump.ym || ''), ym = picked || now.slice(0, 7);
  const [q, setQ] = useState(sent), [everywhere, setEverywhere] = useState(!!sent), [cat, setCat] = useState<'' | Cat>(''), [show, setShow] = useState(SHOW), [win, setWin] = useState<{ old?: Entry } | null>(null);
  const months = useMemo(() => (led ? monthsOf(led.b, now, true) : []), [led, now]), month = useMemo(() => (led ? inMonth(led.b, ym) : []), [led, ym]);
  const found = useMemo(() => (led && q.trim() ? led.b.entries.filter(finder(led.b, q)) : null), [led, q]);
  const wide = everywhere && !!found, base = found ? (wide ? found : found.filter((e) => e.day.startsWith(ym))) : month, list = useMemo(() => (cat ? base.filter((e) => sourceOf(e).cat === cat) : base), [base, cat]);
  const others = found && !wide ? found.length - base.length : 0, bad = useMemo(() => month.filter((e) => !isBalanced(e)).length, [month]), name = monthName(ym || '2026-01').split(' ')[0], rest = list.length - show;
  const search = (v: string) => { setQ(v); setShow(SHOW); if (!v.trim()) setEverywhere(false); };
  const link = (e: Entry) => {
    if (isManual(e)) return <button type="button" className="kbi-sd-btn" aria-label={`Buka ${e.title}, ${e.id}`} onClick={() => setWin({ old: e })}>{led!.closed.includes(e.day.slice(0, 7)) ? 'Lihat' : 'Ubah'}</button>;
    const s = sourceOf(e);
    return s.go && can(s.go.tab) ? <button type="button" className="kbi-de-link" aria-label={`${s.go.label}, ${e.title}`} onClick={() => leave(s, open)}>{s.go.label}</button> : null;
  };
  return (
    <>
      <Screen
        tab="journal" title="Jurnal Umum" desk={desk} can={can} open={open}
        sub={!led ? 'Memuat jurnal…' : <span className="kbi-sd-num">{month.length ? `${month.length} jurnal di ${name}, ${bad ? `${bad} tidak seimbang` : 'semuanya seimbang'}` : `Belum ada jurnal di ${name}`}</span>}
        actions={<>
          <Stepper label="Bulan" unit="Bulan" value={ym} options={months} onChange={(m) => { setYm(m); setShow(SHOW); setEverywhere(false); }} />
          <button type="button" className="kbi-sd-btn kbi-sd-btn--big kbi-ac-pdf" aria-label="Unduh Excel" disabled={!led || !list.length || desk.busy} onClick={() => void desk.track('Excel tersimpan di folder unduhan', () => saveExcel({
            title: `Jurnal ${wide ? 'semua bulan' : monthName(ym)}`, file: `Jurnal-${wide ? 'semua-bulan' : ym}`, head: ['Tanggal', 'Nomor jurnal', 'Keterangan', 'Kode', 'Akun', 'Debit', 'Kredit', 'Rupiah debit', 'Rupiah kredit'],
            rows: [...list].reverse().flatMap((e) => e.lines.map((l) => [e.day, e.id, e.title, l.code, accountName(led!.b, l.code), Math.max(0, l.net) / 100, Math.max(0, -l.net) / 100, Math.max(0, l.idr) || '', Math.max(0, -l.idr) || ''])),
          }))}><Download size={16} /><span className="kbi-ac-word">Unduh</span>Excel</button>
          <button type="button" className="kbi-sd-btn kbi-sd-btn--big kbi-sd-btn--solid" disabled={!led} onClick={() => setWin({})}>Buat jurnal</button>
        </>}
      >
        <div className="kbi-de-bar"><Find label="Cari jurnal" hint="Cari order, nomor jurnal, akun, atau jumlah" value={q} onChange={search} /><Pills label="Asal jurnal" value={cat} options={CATS} onChange={(c) => { setCat(c); setShow(SHOW); }} /></div>
        {wide && <p className="kbi-ex-note kbi-sd-num">{list.length} jurnal cocok di semua bulan. <button type="button" onClick={() => { setEverywhere(false); setShow(SHOW); }}>Hanya {monthName(ym)}</button></p>}
        {!led ? <section className="kbi-sd-card kbi-sd-wait" role="status">Memuat jurnal…</section> : list.length ? (
          <section className="kbi-sd-card kbi-de-journal" aria-label={wide ? 'Jurnal semua bulan' : `Jurnal ${monthName(ym)}`}>
            <table data-kbi-own className="kbi-de-ja">
              <thead><tr><th scope="col" className="wide" style={{ width: '9%' }}>Tanggal</th><th scope="col">Keterangan dan akun</th><th scope="col" className="r amt">Debit</th><th scope="col" className="r amt">Kredit</th><th scope="col" className="wide" style={{ width: '17%' }}><span>Asal</span></th></tr></thead>
              {list.slice(0, show).map((e) => {
                const rp = rupiahText(e), off = !isBalanced(e), to = link(e);
                return (
                  <tbody key={e.id}>
                    <tr className="head">
                      <td className="wide kbi-sd-num">{thisYear(e.day, now)}</td>
                      <th scope="rowgroup" colSpan={3}>
                        <b>{e.title}</b>
                        <span className="kbi-sd-sub kbi-sd-num"><span className="slim">{thisYear(e.day, now)}, </span>{e.id}{rp && `, ${rp}`}</span>
                        {off && <span className="kbi-de-off">Debit dan kredit tidak sama</span>}
                        {to && <span className="slim">{to}</span>}
                      </th>
                      <td className="wide r">{to}</td>
                    </tr>
                    {linesOf(led.b, e).map((l, i) => (
                      <tr key={i}><td className="wide" /><td data-credit={!!l.credit || undefined}><span className="wide kbi-sd-num">{l.code}</span>{l.name}</td><td className="r kbi-sd-num">{l.debit ? exact(l.debit) : ''}</td><td className="r kbi-sd-num">{l.credit ? exact(l.credit) : ''}</td><td className="wide" /></tr>
                    ))}
                  </tbody>
                );
              })}
            </table>
          </section>
        ) : <section className="kbi-sd-card"><p className="kbi-de-empty">{q || cat ? 'Tidak ada jurnal yang cocok di bulan ini.' : `Belum ada jurnal di ${monthName(ym)}.`}</p></section>}
        {rest > 0 && <button type="button" className="kbi-sd-btn kbi-sd-btn--big kbi-de-mid" onClick={() => setShow(show + SHOW * 2)}>Tampilkan {Math.min(rest, SHOW * 2)} jurnal lagi</button>}
        {others > 0 && <p className="kbi-ex-note kbi-sd-num">{others} jurnal lain cocok di bulan lain. <button type="button" onClick={() => { setEverywhere(true); setShow(SHOW); }}>Tampilkan</button></p>}
      </Screen>
      {led && win && <JournalForm key={win.old?.id || 'baru'} led={led} old={win.old} desk={desk} onClose={() => setWin(null)} onDone={(text, day) => { setWin(null); if (day) { setYm(day.slice(0, 7)); } desk.say(text); }} />}
      {desk.layer(!!win)}
    </>
  );
};
