// Bagan Akun: semua akun dengan saldonya di akhir bulan. "Semua transaksi" membuka isi buku besar satu akun.
import React, { useMemo, useState } from 'react';
import { Check, ChevronLeft, Download } from 'lucide-react';
import type { Entry } from '../../lib/accounting';
import { asOf, canDelete, chartOf, FILLED_BY, finder, isManual, ledgerOf, monthsOf, oddAssets, shortDay, SIDE_NAME, SIDES, sourceOf, sumOf, type Account, type Chart } from '../../lib/double-entry';
import { nt, ntExact } from '../../lib/expense-list';
import { monthName, shiftMonth } from '../../lib/report';
import { saveExcel } from '../../lib/stock-export';
import { Stepper } from '../accounting/parts';
import { Panel } from '../expenses/shared';
import { AccountForm, JournalForm } from './Windows';
import { exact, Find, leave, linesOf, money, Pills, plain, Screen, signed, type Ledger, type ScreenProps } from './parts';

const SHOW = 50;
const monthOnly = (ym: string) => monthName(ym).split(' ')[0];
const usage = (a: Account): string => (FILLED_BY[a.code] ? `Diisi otomatis dari ${FILLED_BY[a.code]}, jadi tidak bisa dihapus.` : a.auto ? 'Dipakai otomatis oleh aplikasi, jadi tidak bisa dihapus.' : a.uses ? `Dipakai di ${a.uses} jurnal, jadi tidak bisa dihapus.` : a.children.length ? 'Punya akun bagian, jadi tidak bisa dihapus.' : a.doc ? 'Belum pernah dipakai di jurnal.' : 'Akun ini hanya ada di jurnal, belum ada di bagan akun.');

const AccountPanel: React.FC<{ a: Account; chart: Chart; led: Ledger; ym: string; desk: ScreenProps['desk']; covered: boolean; onAll: () => void; onEdit: () => void; onClose: () => void }> = ({ a, chart, led, ym, desk, covered, onAll, onEdit, onClose }) => {
  const rows = useMemo(() => ledgerOf(led.b, a.code, ym, led.now).rows.slice(0, 4), [led, a.code, ym]), kids = a.children.map((c) => chart.byCode.get(c)!), parent = chart.byCode.get(a.parent);
  return (
    <Panel
      id={a.code} title={a.name} line={<span className="kbi-sd-num">{a.code}, {a.kindText}</span>} label="Rincian akun" mobile={desk.mobile} covered={covered} rowId={`kbi-de-${a.code}`} onClose={onClose}
      acts={<><button type="button" className="kbi-sd-btn" onClick={onAll}>Semua transaksi</button>{a.doc && <button type="button" className="kbi-sd-btn" onClick={onEdit}>Ubah akun</button>}</>}
    >
      <div className="kbi-fi-total">
        <strong className="kbi-sd-num" data-tone={a.odd ? 'amber' : undefined}>{nt(a.end)}</strong>
        <span className="kbi-sd-num">{a.odd ? 'Seharusnya tidak minus. ' : ''}Akhir {monthOnly(shiftMonth(ym, -1))} {nt(a.prev)}</span>
        {kids.length > 0 && <span className="kbi-sd-num">Dengan {kids.length} akun bagiannya {nt(a.end + sumOf(kids))}</span>}
      </div>
      <div><h3>Transaksi terbaru</h3>
        {rows.length ? (
          <ul className="kbi-ex-rows">{rows.map(({ e, move }) => <li key={e.id}><span><b className="kbi-ac-item">{e.title}</b><span className="kbi-sd-sub kbi-sd-num">{shortDay(e.day)}, {e.id}</span></span><b className="kbi-sd-num">{signed(move)}</b></li>)}</ul>
        ) : <p className="kbi-ex-off">Belum ada transaksi di {monthName(ym)}.</p>}
      </div>
      <p className="kbi-de-note">{parent ? `Bagian dari ${parent.code} ${parent.name}. ` : ''}{usage(a)}</p>
    </Panel>
  );
};

/** Isi satu jurnal, dengan tombol ke menu yang membuatnya */
const JournalPanel: React.FC<{ e: Entry; led: Ledger; desk: ScreenProps['desk']; can: ScreenProps['can']; open: ScreenProps['open']; covered: boolean; onEdit: () => void; onClose: () => void }> = ({ e, led, desk, can, open, covered, onEdit, onClose }) => {
  const list = linesOf(led.b, e), src = sourceOf(e), manual = isManual(e), sum = list.reduce((n, l) => n + l.debit, 0), by = e.journal.createdByName, shut = led.closed.includes(e.day.slice(0, 7));
  return (
    <Panel
      id={e.id} title={e.title} line={<span className="kbi-sd-num">{e.id}, {asOf(e.day)}</span>} label="Rincian jurnal" mobile={desk.mobile} covered={covered} rowId={`kbi-de-${e.id}`} onClose={onClose}
      acts={manual ? (can('journal') ? <button type="button" className="kbi-sd-btn" onClick={onEdit}>{shut ? 'Lihat jurnal' : 'Ubah'}</button> : undefined) : src.go && can(src.go.tab) ? <button type="button" className="kbi-sd-btn" onClick={() => leave(src, open)}>{src.go.label}</button> : undefined}
    >
      <div className="kbi-fi-total"><strong className="kbi-sd-num">{ntExact(sum)}</strong></div>
      <table data-kbi-own className="kbi-de-lines kbi-sd-num">
        <thead><tr><th scope="col">Akun</th><th scope="col">Debit</th><th scope="col">Kredit</th></tr></thead>
        <tbody>{list.map((l, i) => <tr key={i}><th scope="row">{l.name}<span className="kbi-sd-sub kbi-sd-num">{l.code}</span></th><td>{l.debit ? exact(l.debit) : ''}</td><td>{l.credit ? exact(l.credit) : ''}</td></tr>)}</tbody>
        <tfoot><tr><th scope="row">Total</th><td>{exact(sum)}</td><td>{exact(list.reduce((n, l) => n + l.credit, 0))}</td></tr></tfoot>
      </table>
      <p className="kbi-de-note">{manual ? `Dicatat manual${by ? ` oleh ${by}` : ''}, ${shut ? 'dan terkunci karena bulannya sudah ditutup' : 'jadi bisa diubah di sini'}.` : `Dibuat otomatis${src.from ? ` dari ${src.from}` : ' oleh aplikasi'}. Kalau ada yang salah, betulkan di sana dan jurnalnya ikut berubah.`}</p>
    </Panel>
  );
};

export const AccountsScreen: React.FC<ScreenProps> = ({ desk, led, jump, can, open }) => {
  const now = led?.now || '', [picked, setYm] = useState(jump.ym || ''), ym = picked || now.slice(0, 7);
  const [q, setQ] = useState(''), [side, setSide] = useState<'' | (typeof SIDES)[number]>(''), [code, setCode] = useState(jump.code || ''), [idle, setIdle] = useState(false), [win, setWin] = useState<'tambah' | 'ubah' | 'jurnal' | null>(null);
  const [all, setAll] = useState(false), [find, setFind] = useState(''), [jid, setJid] = useState(''), [show, setShow] = useState(SHOW);
  const chart = useMemo(() => (led ? chartOf(led.b, ym, now) : null), [led, ym, now]), months = useMemo(() => (led ? monthsOf(led.b, now) : []), [led, now]);
  const a = chart?.byCode.get(code), view = useMemo(() => (led && all && code ? ledgerOf(led.b, code, ym, now) : null), [led, all, code, ym, now]);
  const cap = (day: string) => day.slice(0, 7) === now.slice(0, 7) ? shortDay(day) : `${Number(day.slice(8))} ${monthOnly(day.slice(0, 7)).slice(0, 3)}`;
  const step = <Stepper label="Bulan" unit="Bulan" value={ym} options={months} onChange={(m) => { setYm(m); setJid(''); setShow(SHOW); }} />;
  const excel = (run: () => Promise<void>) => <button type="button" className="kbi-sd-btn kbi-sd-btn--big kbi-ac-pdf" aria-label="Unduh Excel" disabled={!chart || desk.busy} onClick={() => void desk.track('Excel tersimpan di folder unduhan', run)}><Download size={16} /><span className="kbi-ac-word">Unduh</span>Excel</button>;
  const windows = (
    <>
      {chart && (win === 'tambah' || (win === 'ubah' && a)) && <AccountForm chart={chart} old={win === 'ubah' ? a : undefined} byName={!!a && led!.b.entries.some((e) => e.journal.lines.some((l: any) => !l.accountCode && String(l.account || '').trim().toLowerCase() === String(a.doc?.name || '').trim().toLowerCase()))} canDelete={!!a && canDelete(a)} desk={desk} onClose={() => setWin(null)} onDone={(text, c) => { setWin(null); setCode(c); if (c) setIdle(true); desk.say(text); }} />}
      {led && win === 'jurnal' && jid && <JournalForm led={led} old={led.b.entries.find((e) => e.id === jid)} desk={desk} onClose={() => setWin(null)} onDone={(text) => { setWin(null); setJid(''); desk.say(text); }} />}
    </>
  );

  if (all && a && view && led && chart) {
    const hit = finder(led.b, find), rows = view.rows.filter((r) => hit(r.e)), e = view.rows.find((r) => r.e.id === jid)?.e, rest = rows.length - show;
    const back = <button type="button" className="kbi-sd-link kbi-de-back" onClick={() => { setAll(false); setJid(''); setFind(''); }}><ChevronLeft size={18} />Bagan Akun</button>;
    return (
      <>
        <Screen
          tab="coa" title={a.name} sub={<span className="kbi-sd-num">{desk.mobile && <b className="kbi-de-of">{a.name}</b>}{a.code}, {a.kindText}</span>} desk={desk} can={can} open={open} back={back}
          actions={<>{step}{excel(() => saveExcel({
            title: `${a.code} ${a.name}`, file: `Buku-besar-${a.code}-${ym}`, head: ['Tanggal', 'Nomor jurnal', 'Keterangan', 'Debit', 'Kredit', 'Saldo'],
            rows: [[view.from, '', 'Saldo awal', '', '', view.open / 100], ...[...view.rows].reverse().map((r) => [r.e.day, r.e.id, r.e.title, r.debit / 100, r.credit / 100, r.balance / 100]), [view.to, '', 'Saldo akhir', view.debit / 100, view.credit / 100, view.end / 100]],
          }))}</>}
        >
          {!desk.mobile && <div className="kbi-de-backrow">{back}</div>}
          <Find alone label="Cari transaksi" hint="Cari order, nomor jurnal, atau jumlah" value={find} onChange={(v) => { setFind(v); setShow(SHOW); }} />
          <section className="kbi-sd-card kbi-de-four kbi-sd-num" aria-label="Ringkasan akun">
            {([[`Saldo awal, ${cap(view.from)}`, view.open], ['Debit', view.debit], ['Kredit', view.credit], [`Saldo akhir, ${cap(view.to)}`, view.end]] as const).map(([t, v]) => <div key={t}><span>{t}</span><b>{plain(v)}</b></div>)}
          </section>
          <div className="kbi-sd-body" data-open={(e && !desk.mobile) || undefined}>
            <div className="kbi-sd-list">
              <section className="kbi-sd-card" aria-label="Transaksi">
                {rows.length ? (
                  <table data-kbi-own className="kbi-ex-t kbi-ac-t kbi-de-t">
                    <thead><tr><th scope="col" className="kbi-ac-gt">Transaksi</th><th scope="col" className="r x2" style={{ width: '18%' }}>Debit</th><th scope="col" className="r x2" style={{ width: '18%' }}>Kredit</th><th scope="col" className="r" style={{ width: '20%' }}>Saldo</th></tr></thead>
                    <tbody>
                      {rows.slice(0, show).map((r) => (
                        <tr key={r.e.id} data-pick className={jid === r.e.id ? 'is-open' : undefined} onClick={() => setJid(jid === r.e.id ? '' : r.e.id)}>
                          <th scope="row"><button type="button" id={`kbi-de-${r.e.id}`} className="kbi-ac-name" aria-expanded={jid === r.e.id}>{r.e.title}</button><span className="kbi-sd-sub kbi-sd-num">{shortDay(r.e.day)}, {r.e.id}</span></th>
                          <td className="r x2 kbi-sd-num">{r.debit ? money(r.debit) : ''}</td><td className="r x2 kbi-sd-num">{r.credit ? money(r.credit) : ''}</td>
                          <td className="r kbi-sd-num"><b className="kbi-de-ph">{signed(r.move)}</b><span>{plain(r.balance)}</span></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : <p className="kbi-de-empty">{find ? 'Tidak ada transaksi yang cocok di bulan ini.' : `Tidak ada transaksi di ${monthName(ym)}.`}</p>}
                {rest > 0 && <div className="kbi-de-more kbi-sd-num"><span>{rest} transaksi sebelumnya</span><button type="button" className="kbi-sd-btn" onClick={() => setShow(show + SHOW * 2)}>Tampilkan</button></div>}
              </section>
            </div>
            {e && <JournalPanel key={e.id} e={e} led={led} desk={desk} can={can} open={open} covered={!!win || desk.asking} onEdit={() => setWin('jurnal')} onClose={() => setJid('')} />}
          </div>
        </Screen>
        {windows}
        {desk.layer(!!win || !!e)}
      </>
    );
  }

  const text = q.trim().toLowerCase(), used = (x: Account) => x.uses > 0 || x.end !== 0, match = (x: Account) => !text || `${x.code} ${x.name} ${x.doc?.name || ''}`.toLowerCase().includes(text);
  const groups = !chart ? [] : SIDES.filter((s) => !side || s === side).map((s) => { const every = chart.list.filter((x) => x.side === s); return { s, every, rows: every.filter((x) => match(x) && (text || idle || used(x))) }; }).filter((g) => g.rows.length);
  const hidden = chart ? chart.list.filter((x) => !used(x) && (!side || x.side === side)).length : 0, start = chart?.first.slice(0, 7) || ym, since = start.slice(0, 4) < ym.slice(0, 4) ? `, sejak ${monthName(start)}` : '';
  const total = (s: (typeof SIDES)[number]) => (s === 'Equity' ? `Total, belum termasuk laba ${since ? `sejak ${monthName(start)}` : 'tahun ini'}` : `Total ${SIDE_NAME[s].toLowerCase()}${s === 'Revenue' || s === 'Expenses' ? since : ''}`);
  const go = (c: string) => { setCode(c); setSide(''); setQ(''); };
  return (
    <>
      <Screen
        tab="coa" title="Bagan Akun" sub={chart ? <span className="kbi-sd-num">Saldo per {asOf(chart.to)}</span> : 'Memuat jurnal…'} desk={desk} can={can} open={open}
        actions={<>{step}{excel(() => saveExcel({
          title: `Neraca saldo ${monthName(ym)}`, file: `Neraca-saldo-${ym}`, head: ['Kode', 'Akun', 'Kelompok', 'Jenis', 'Debit', 'Kredit'],
          rows: [...chart!.list.filter((x) => used(x)).map((x) => [x.code, x.name, SIDE_NAME[x.side], x.kindText, Math.max(0, x.net) / 100, Math.max(0, -x.net) / 100]), ['', 'Total', '', '', chart!.debit / 100, chart!.credit / 100]],
        }))}<button type="button" className="kbi-sd-btn kbi-sd-btn--big kbi-sd-btn--solid" disabled={!chart} onClick={() => setWin('tambah')}>Tambah akun</button></>}
      >
        <div className="kbi-de-bar"><Find label="Cari akun" hint="Cari nama atau kode akun" value={q} onChange={setQ} /><Pills label="Kelompok akun" value={side} options={[['', 'Semua'], ...SIDES.map((s): [typeof s, string] => [s, SIDE_NAME[s]])]} onChange={setSide} /></div>
        {chart && led && oddAssets(led.b, chart).slice(0, 3).map(({ a: x, cash }) => (
          <div key={x.code} className="kbi-ex-warn" role="alert">
            <p className="kbi-sd-num"><b>{x.name} minus {nt(-x.end)}.</b> {cash ? `Kas tidak mungkin minus. Biasanya ada uang masuk${x.code === '1102' ? ' Rupiah' : ''} yang belum dicatat.` : 'Aset tidak mungkin minus. Biasanya ada jurnal yang belum dicatat atau tercatat dua kali.'}</p>
            {cash && can('bank-kas') ? <button type="button" className="kbi-sd-btn" onClick={() => open('bank-kas')}>Buka Bank & Kas</button> : code !== x.code && <button type="button" className="kbi-sd-btn" onClick={() => go(x.code)}>Lihat</button>}
          </div>
        ))}
        <div className="kbi-sd-body" data-open={(a && !desk.mobile) || undefined}>
          <div className="kbi-sd-list">
            {!chart ? <section className="kbi-sd-card kbi-sd-wait" role="status">Memuat akun…</section> : groups.map((g) => (
              <section key={g.s} className="kbi-sd-card" aria-label={SIDE_NAME[g.s]}>
                <table data-kbi-own className="kbi-ex-t kbi-ac-t kbi-de-t">
                  <thead><tr><th scope="col" className="kbi-ac-gt">{SIDE_NAME[g.s]}</th><th scope="col" className="x2" style={{ width: '28%' }}>Jenis</th><th scope="col" className="r" style={{ width: '24%' }}>Saldo</th></tr></thead>
                  <tbody>
                    {g.rows.map((x) => (
                      <tr key={x.code} data-pick className={code === x.code ? 'is-open' : undefined} onClick={() => setCode(code === x.code ? '' : x.code)}>
                        <th scope="row"><button type="button" id={`kbi-de-${x.code}`} className="kbi-ac-name kbi-de-acc" aria-expanded={code === x.code}><span className="kbi-sd-num">{x.code}</span>{x.name}</button></th>
                        <td className="x2 kbi-ex-off">{x.kindText}</td><td className="r kbi-sd-num"><span data-tone={x.odd ? 'amber' : undefined}>{plain(x.end)}</span></td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot><tr><th scope="row">{total(g.s)}{text ? ', semua akun' : ''}</th><td className="x2" /><td className="r kbi-sd-num"><b>{plain(sumOf(g.every))}</b></td></tr></tfoot>
                </table>
              </section>
            ))}
            {chart && !groups.length && <section className="kbi-sd-card"><p className="kbi-de-empty">Tidak ada akun yang cocok dengan pencarian ini.</p></section>}
            {chart && !text && !side && (
              <section className="kbi-sd-card" aria-label="Neraca saldo">
                <table data-kbi-own className="kbi-ex-t kbi-ac-t kbi-de-t">
                  <thead><tr><th scope="col" className="kbi-ac-gt">Neraca saldo</th><td style={{ width: '36%' }} /></tr></thead>
                  <tbody><tr><th scope="row">Total debit semua akun</th><td className="r kbi-sd-num"><b>{plain(chart.debit)}</b></td></tr><tr><th scope="row">Total kredit semua akun</th><td className="r kbi-sd-num"><b>{plain(chart.credit)}</b></td></tr></tbody>
                </table>
                {chart.debit === chart.credit ? <p className="kbi-ac-ok kbi-de-foot"><Check size={18} strokeWidth={2.4} />Debit dan kredit sama, jadi pembukuannya seimbang.</p>
                  : <p className="kbi-de-foot kbi-sd-num" data-tone="red" role="alert">Debit dan kredit berbeda {ntExact(Math.abs(chart.debit - chart.credit))}. Ada jurnal yang tidak seimbang.</p>}
              </section>
            )}
            {chart && !text && hidden > 0 && <p className="kbi-ex-note">{idle ? `${hidden} akun tidak dipakai.` : `${hidden} akun yang tidak dipakai disembunyikan.`} <button type="button" onClick={() => setIdle(!idle)}>{idle ? 'Sembunyikan' : 'Tampilkan'}</button></p>}
          </div>
          {a && led && chart && <AccountPanel key={a.code} a={a} chart={chart} led={led} ym={ym} desk={desk} covered={!!win || desk.asking} onAll={() => { setAll(true); setShow(SHOW); }} onEdit={() => setWin('ubah')} onClose={() => setCode('')} />}
        </div>
      </Screen>
      {windows}
      {desk.layer(!!win || !!a)}
    </>
  );
};
