// Laba Rugi, Neraca, dan Arus Kas untuk satu bulan. Klik satu baris untuk melihat asal angkanya.
import React, { useMemo, useState } from 'react';
import { Check, Download } from 'lucide-react';
import { firstMonth, statements, type Row, type Statements, type Sum } from '../../lib/accounting';
import { MIN, nt } from '../../lib/expense-list';
import { dayText, monthName, shiftMonth } from '../../lib/report';
import { reportPdf } from '../../lib/report-pdf';
import { Panel, useSetting } from '../expenses/shared';
import { Screen, Stepper, type ScreenProps } from './parts';

type Key = 'lr' | 'nr' | 'ks';
const NAMES: [Key, string, string][] = [['lr', 'Laba Rugi', 'Laba bersih'], ['nr', 'Neraca', 'Ekuitas'], ['ks', 'Arus Kas', 'Saldo kas']];
const plain = (cents: number): string => { const v = Math.round(Math.abs(cents) / 100); return v ? `${cents < 0 ? MIN : ''}${v.toLocaleString('en-US')}` : '–'; };
const diff = (cents: number): string => { const v = Math.round(Math.abs(cents) / 100); return v ? `${cents < 0 ? MIN : '+'}${v.toLocaleString('en-US')}` : '–'; };
const SHOW = 12;

const Detail: React.FC<{ r: Row; st: Statements; mobile: boolean; covered: boolean; can: ScreenProps['can']; setTab: ScreenProps['setTab']; onClose: () => void }> = ({ r, st, mobile, covered, can, setTab, onClose }) => {
  const list = useMemo(() => r.items?.() || [], [r]), [all, setAll] = useState(false);
  return (
    <Panel
      id={r.id} title={r.t} line={r.line} label={`Rincian ${r.t}`} mobile={mobile} covered={covered} rowId={`kbi-ac-${r.id}`} onClose={onClose}
      acts={r.go && can(r.go.tab) ? <button type="button" className="kbi-sd-btn" onClick={() => setTab(r.go!.tab)}>{r.go.label}</button> : undefined}
    >
      <div className="kbi-fi-total">
        <strong className="kbi-sd-num" data-tone={r.missA ? 'amber' : undefined}>{r.missA ? 'Belum dicatat' : nt(r.a)}</strong>
        <span className="kbi-sd-num">{r.missB ? `${st.prev.name} juga belum dicatat` : `${st.prev.name} ${nt(r.b)}`}</span>
      </div>
      {list.length > 0 && (
        <div><h3>{r.lt}</h3>
          <ul className="kbi-ex-rows">
            {(all ? list : list.slice(0, SHOW)).map((i, k) => <li key={k}><span><b className="kbi-ac-item">{i.t}</b>{i.s && <span className="kbi-sd-sub kbi-sd-num">{i.s}</span>}</span><b className="kbi-sd-num">{plain(i.cents)}</b></li>)}
          </ul>
          {!all && list.length > SHOW && <button type="button" className="kbi-sd-link kbi-ac-all" onClick={() => setAll(true)}>Lihat semua {list.length}</button>}
        </div>
      )}
    </Panel>
  );
};

export const LaporanKeuangan: React.FC<ScreenProps> = ({ desk, led, tab, setTab, can }) => {
  const settings = useSetting('expenses'), loading = !led || settings === undefined, now = led?.now || '';
  const [picked, setYm] = useState(''), [key, setKey] = useState<Key>('lr'), [open, setOpen] = useState('');
  const ym = picked || now.slice(0, 7);
  const months = useMemo(() => { const out: [string, string][] = []; if (led) for (let m = now.slice(0, 7), first = firstMonth(led.b, now); m >= first; m = shiftMonth(m, -1)) out.push([m, monthName(m)]); return out; }, [led, now]);
  const st = useMemo(() => {
    if (loading) return null;
    const who = new Map<string, string>(led.loans.map((l) => [l.id, String(l.creditorName || '')]));
    return statements({ b: led.b, ym, today: now, loanWho: (id) => who.get(id), noAds: settings?.noAds || [] });
  }, [loading, led, ym, now, settings]);
  const nr = key === 'nr', rep = st?.[key], short = st ? monthName(st.prev.ym).slice(0, 3) : '';
  const cols: [string, string] = st ? (nr ? [dayText(st.cur.to, false), dayText(st.prev.to, false)] : [st.cur.name, st.prev.name]) : ['', ''];
  const long = (day: string) => `${Number(day.slice(8))} ${monthName(day.slice(0, 7))}`;
  const period = !st ? 'Memuat jurnal…' : nr ? `Per ${long(st.cur.to)}, dibanding ${long(st.prev.to)}` : st.cur.running ? `Periode 1–${long(st.cur.to)}, dibanding ${st.prev.name} penuh` : `Periode ${monthName(st.cur.ym)}, dibanding ${monthName(st.prev.ym)}`;
  const find = (t: string): Sum | undefined => st?.nr.sections.flatMap((s) => s.sums).find((s) => s.t === t);
  const assets = find('Total aset')?.a || 0, both = find('Total liabilitas dan ekuitas')?.a || 0, balanced = !st || (Math.abs(assets - both) < 1 && !st.broken.length);
  const own = st?.nr.sections.flatMap((s) => s.rows).find((r) => r.id === 'nr-uf'), row = rep?.sections.flatMap((s) => s.rows).find((r) => r.id === open);
  const miss = (r: Row, m?: boolean) => (m ? 'Belum dicatat' : null);
  const pick = (k: Key) => { setKey(k); setOpen(''); };

  return (
    <Screen
      title="Laporan Keuangan" sub={period} tab={tab} setTab={setTab} can={can} desk={desk}
      actions={<>
        <Stepper label="Bulan" unit="Bulan" value={ym} options={months} onChange={setYm} />
        <button type="button" className="kbi-sd-btn kbi-sd-btn--big kbi-ac-pdf" aria-label="Unduh PDF" disabled={!st || desk.busy} onClick={() => void desk.track('PDF tersimpan di folder unduhan', () => reportPdf(NAMES.find((n) => n[0] === key)![1], period, cols, rep!, st!.prev, `${NAMES.find((n) => n[0] === key)![1].replace(' ', '-')}-${ym}.pdf`))}><Download size={16} /><span className="kbi-ac-word">Unduh</span>PDF</button>
      </>}
    >
      <div className="kbi-ac-sw">
        {NAMES.map(([k, name, what]) => (
          <button key={k} type="button" aria-pressed={k === key} onClick={() => pick(k)}>
            <b>{name}</b><strong className="kbi-sd-num">{st ? <><span className="kbi-ac-cap">NT$ </span>{plain(st[k].total.a)}</> : '…'}</strong>
            <span className="kbi-sd-num"><span className="kbi-ac-cap">{what}, </span>{st && `${short} ${plain(st[k].total.b)}`}</span>
          </button>
        ))}
      </div>
      {!balanced && (
        <div className="kbi-ex-warn" role="alert">
          <p className="kbi-sd-num">{st!.broken.length ? <><b>Neraca belum seimbang.</b> Jurnal {st!.broken.slice(0, 3).join(', ')}{st!.broken.length > 3 ? ` dan ${st!.broken.length - 3} lainnya` : ''} debit dan kreditnya tidak sama.</> : <><b>Neraca belum seimbang.</b> Selisihnya {nt(assets - both)}.</>}</p>
          {can('journal') && <button type="button" className="kbi-sd-btn" onClick={() => setTab('journal')}>Buka Jurnal</button>}
        </div>
      )}
      {rep?.note && (
        <div className="kbi-ex-warn"><p className="kbi-sd-num">{rep.note}</p>{rep.go && can(rep.go.tab) && <button type="button" className="kbi-sd-btn" onClick={() => setTab(rep.go!.tab)}>{rep.go.label}</button>}</div>
      )}
      <div className="kbi-sd-body" data-open={(row && !desk.mobile) || undefined}>
        <div className="kbi-sd-list">
          {!st ? <section className="kbi-sd-card kbi-sd-wait" role="status">Memuat laporan…</section> : rep!.sections.map((s) => (
            <section key={s.id} className="kbi-sd-card" aria-label={s.title}>
              <table data-kbi-own className="kbi-ex-t kbi-ac-t">
                <thead><tr><th scope="col" className="kbi-ac-gt">{s.title}</th><th scope="col" className="r" style={{ width: '22%' }}>{cols[0]}</th><th scope="col" className="r x2" style={{ width: '20%' }}>{cols[1]}</th><th scope="col" className="r x2" style={{ width: '18%' }}>Selisih</th></tr></thead>
                <tbody>
                  {s.rows.map((r) => (
                    <tr key={r.id} data-pick className={open === r.id ? 'is-open' : undefined} onClick={() => setOpen(open === r.id ? '' : r.id)}>
                      <th scope="row"><button type="button" id={`kbi-ac-${r.id}`} className="kbi-ac-name" aria-expanded={open === r.id}>{r.t}</button></th>
                      <td className="r kbi-sd-num"><b data-tone={r.missA ? 'amber' : undefined} data-plain={!r.missA || undefined}>{miss(r, r.missA) || plain(r.a)}</b><span className="kbi-sd-sub kbi-ac-ph">{r.missB ? '' : `${short} ${plain(r.b)}`}</span></td>
                      <td className="r x2 kbi-sd-num kbi-ex-off">{miss(r, r.missB) || plain(r.b)}</td>
                      <td className="r x2 kbi-sd-num kbi-ex-off">{r.missA || r.missB ? '' : diff(r.a - r.b)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  {s.sums.map((r) => (
                    <tr key={r.t}><th scope="row"><b>{r.t}</b>{r.sub && <span className="kbi-sd-sub kbi-sd-num">{r.sub}</span>}</th><td className="r kbi-sd-num"><b>{plain(r.a)}</b><span className="kbi-sd-sub kbi-ac-ph">{short} {plain(r.b)}</span></td><td className="r x2 kbi-sd-num">{plain(r.b)}</td><td className="r x2 kbi-sd-num">{diff(r.a - r.b)}</td></tr>
                  ))}
                </tfoot>
              </table>
            </section>
          ))}
          {st && nr && own && <p className="kbi-ex-note kbi-sd-num">Dana pemilik di usaha ini, pinjaman ditambah ekuitas: {nt(own.a + st.nr.total.a)}. {cols[1]} {nt(own.b + st.nr.total.b)}.</p>}
          {st && balanced && <p className="kbi-ac-ok"><Check size={18} strokeWidth={2.4} />Neraca seimbang dan saldo kas sesuai.</p>}
        </div>
        {row && st && <Detail key={`${ym}${row.id}`} r={row} st={st} mobile={desk.mobile} covered={desk.asking} can={can} setTab={setTab} onClose={() => setOpen('')} />}
      </div>
    </Screen>
  );
};
