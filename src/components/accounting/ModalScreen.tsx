// Modal pemilik dari bulan ke bulan, beserta setoran dan prive.
import React, { useMemo, useState } from 'react';
import { equityMonths, overdrawn, type EquityItem } from '../../lib/accounting';
import { deleteEquity, saveEquity } from '../../lib/accounting-posting';
import { KAS_TEXT, MIN, nt, rpText, shortDay } from '../../lib/expense-list';
import { Field, FormWindow, KasSelect, Panel, RateLine, today, useCol, usePaid } from '../expenses/shared';
import { MoneyWindow, type MoneyStart } from './MoneyWindow';
import { Screen, type ScreenProps } from './parts';

const val = (cents: number, sign = false): string => { const v = Math.round(Math.abs(cents) / 100); return v ? `${cents < 0 ? MIN : sign ? '+' : ''}${v.toLocaleString('en-US')}` : '–'; };
const KIND = { prive: 'Prive', setoran: 'Setoran modal', lain: 'Perubahan lain' } as const;

const EditForm: React.FC<{ i: EquityItem; covered: boolean; onDelete: () => void; onClose: () => void; onSaved: () => void }> = ({ i, covered, onDelete, onClose, onSaved }) => {
  const [day, setDay] = useState(i.day), [note, setNote] = useState(i.note), paid = usePaid(day, { kas: i.kas, amount: i.kas === 'idr' ? i.idr : i.cents / 100, rate: i.rate });
  return (
    <FormWindow title={`Ubah ${KIND[i.kind].toLowerCase()}`} sub="Jurnalnya ikut diubah." yes="Simpan perubahan" ready={paid.ready && !!day} covered={covered} danger={{ label: 'Hapus', run: onDelete }} onClose={onClose}
      onSave={async () => { await saveEquity(i.kind as 'prive' | 'setoran', { date: day, note, ...paid.paid }, i.doc); onSaved(); }}>
      <div className="kbi-fi-two">
        <Field label={i.kind === 'prive' ? 'Diambil dari' : 'Masuk ke'}><KasSelect value={paid.kas} onChange={paid.setKas} /></Field>
        <Field label={paid.label}><input className="kbi-sd-in kbi-sd-num" inputMode="decimal" autoComplete="off" value={paid.text} onChange={(e) => paid.setText(e.target.value)} /></Field>
        <Field label="Tanggal"><input type="date" required max={today()} className="kbi-sd-in kbi-sd-num" value={day} onChange={(e) => setDay(e.target.value)} /></Field>
      </div>
      {paid.kas === 'idr' && <RateLine kas={paid.kas} rate={paid.rate} amount={paid.amount} />}
      <Field label="Catatan, boleh kosong"><input className="kbi-sd-in" autoComplete="off" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
    </FormWindow>
  );
};

export const ModalScreen: React.FC<ScreenProps> = ({ desk, led, tab, setTab, can }) => {
  const prives = useCol('prive', desk.say), setorans = useCol('setoranModal', desk.say), loading = !led || !prives || !setorans, now = led?.now || '';
  const months = useMemo(() => (loading ? [] : equityMonths(led.b, now, prives, setorans)), [loading, led, now, prives, setorans]);
  const [open, setOpen] = useState(''), [limit, setLimit] = useState(12), [win, setWin] = useState<MoneyStart | null>(null), [edit, setEdit] = useState<EquityItem | null>(null);
  const d = months.find((m) => m.ym === open), warn = overdrawn(months), closed = !!d && !!led?.closed.includes(d.ym), owner = useMemo(() => (led?.debts || []).filter((x) => x.owner), [led]);
  const go = (mode: 'in' | 'out') => setWin({ mode, choose: true });
  const remove = (i: EquityItem) => desk.confirm({
    title: `Hapus ${KIND[i.kind].toLowerCase()} ini?`, body: `${nt(i.cents)}, ${shortDay(i.day, now)}. Jurnalnya ikut dihapus dan saldo ${KAS_TEXT[i.kas]} kembali seperti sebelumnya. Pakai hanya kalau salah catat.`, yes: 'Hapus', no: 'Tidak jadi', danger: true,
    run: () => { void desk.track(`${KIND[i.kind]} dihapus`, async () => { await deleteEquity(i.kind as 'prive' | 'setoran', i.doc); setEdit(null); }); },
  });

  return (
    <>
      <Screen
        title="Modal" sub="Uang pemilik di usaha, dari bulan ke bulan, dihitung dalam NT$" tab={tab} setTab={setTab} can={can} desk={desk}
        actions={<><button type="button" className="kbi-sd-btn kbi-sd-btn--big" disabled={loading} onClick={() => go('in')}>Uang masuk</button><button type="button" className="kbi-sd-btn kbi-sd-btn--big kbi-sd-btn--solid" disabled={loading} onClick={() => go('out')}>Ambil uang</button></>}
      >
        {warn && <div className="kbi-ex-warn"><p className="kbi-sd-num"><b>Yang diambil lebih besar dari labanya.</b> {warn.names} diambil {nt(warn.prive)}, {warn.laba < 0 ? `sedangkan usahanya rugi ${nt(-warn.laba)}` : `labanya ${nt(warn.laba)}`}. Selisihnya, {nt(warn.prive - warn.laba)}, mengurangi modal.</p></div>}
        <div className="kbi-sd-body" data-open={(d && !desk.mobile) || undefined}>
          <div className="kbi-sd-list">
            {loading ? <section className="kbi-sd-card kbi-sd-wait" role="status">Memuat modal…</section> : (
              <section className="kbi-sd-card" aria-label="Modal per bulan">
                <table data-kbi-own className="kbi-ex-t kbi-ac-equity">
                  <thead><tr><th scope="col">Bulan</th><th scope="col" className="r x1" style={{ width: '16%' }}>Modal awal</th><th scope="col" className="r x2" style={{ width: '16%' }}>Laba</th><th scope="col" className="r x1" style={{ width: '13%' }}>Setoran</th><th scope="col" className="r" style={{ width: '19%' }}>Prive</th><th scope="col" className="r" style={{ width: '24%' }}>Modal akhir</th></tr></thead>
                  <tbody>
                    {months.slice(0, limit).map((m) => (
                      <tr key={m.ym} data-pick className={d === m ? 'is-open' : undefined} onClick={() => setOpen(d === m ? '' : m.ym)}>
                        <th scope="row"><button type="button" id={`kbi-md-${m.ym}`} className="kbi-sd-title" aria-expanded={d === m}>{m.name}</button></th>
                        <td className="r x1 kbi-sd-num">{val(m.start)}</td><td className="r x2 kbi-sd-num">{val(m.laba, true)}</td><td className="r x1 kbi-sd-num">{val(m.setoran, true)}</td><td className="r kbi-sd-num">{val(-m.prive)}</td>
                        <td className="r kbi-sd-num"><b>{val(m.end)}</b><span className="kbi-sd-sub" data-tone={m.end < m.start ? 'red' : m.end > m.start ? 'green' : undefined}>{val(m.end - m.start, true)}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {months.length > limit && <button type="button" className="kbi-sd-rest" onClick={() => setLimit(limit + 12)}>Tampilkan bulan sebelumnya</button>}
              </section>
            )}
            <p className="kbi-ex-note">Modal akhir = modal awal + laba + setoran − prive. Setoran dan prive Rupiah dihitung ke NT$ memakai kurs transaksinya. Pinjaman dari Felix ada di <button type="button" onClick={() => setTab('utang')}>Utang</button>.</p>
          </div>
          {d && (
            <Panel
              id={d.ym} title={d.name} label={`Rincian modal ${d.name}`} mobile={desk.mobile} covered={!!win || !!edit || desk.asking} rowId={`kbi-md-${d.ym}`} onClose={() => setOpen('')}
              line={d.end === d.start ? 'Modal tidak berubah' : `Modal ${d.end < d.start ? 'turun' : 'naik'} ${nt(Math.abs(d.end - d.start))}`} acts={<button type="button" className="kbi-sd-btn" onClick={() => setTab('laporan')}>Buka Laporan Keuangan</button>}
            >
              <div className="kbi-fi-total"><span>Modal akhir</span><strong className="kbi-sd-num">{nt(d.end)}</strong></div>
              <ul className="kbi-ex-rows kbi-sd-num">
                <li><span>Modal awal</span><b>{val(d.start)}</b></li><li><span>Laba bersih</span><b>{val(d.laba, true)}</b></li><li><span>Setoran</span><b>{val(d.setoran, true)}</b></li><li><span>Prive</span><b>{val(-d.prive)}</b></li>
                {d.lain !== 0 && <li><span>Perubahan lain</span><b>{val(d.lain, true)}</b></li>}
              </ul>
              <div><h3>Setoran dan prive bulan ini</h3>
                {d.items.length ? (
                  <ul className="kbi-ex-rows">
                    {d.items.map((i, k) => (
                      <li key={k}>
                        <span><b className="kbi-sd-num">{i.idr ? rpText(i.idr) : nt(i.cents)}</b><span className="kbi-sd-sub kbi-sd-num">{KIND[i.kind]}, {shortDay(i.day, now)}{i.doc ? `, ${i.kind === 'prive' ? 'dari' : 'ke'} ${KAS_TEXT[i.kas]}` : ', dari jurnal'}{i.idr ? `. Dicatat ${nt(i.cents)}` : ''}{i.note ? `. ${i.note}` : ''}</span></span>
                        {i.doc && !closed && <button type="button" className="kbi-sd-link" aria-label={`Ubah ${KIND[i.kind].toLowerCase()} ${shortDay(i.day, now)}`} onClick={() => setEdit(i)}>Ubah</button>}
                      </li>
                    ))}
                  </ul>
                ) : <p className="kbi-ex-off">Tidak ada yang disetor atau diambil.</p>}
              </div>
              {closed && <p className="kbi-ex-off">Buku bulan ini sudah ditutup, jadi tidak bisa diubah.</p>}
            </Panel>
          )}
        </div>
      </Screen>
      {win && led && <MoneyWindow start={win} debts={owner} all={led.debts} equity={months[0]?.end || 0} cash={led.cash} covered={desk.asking} onClose={() => setWin(null)} onDone={(t) => { setWin(null); desk.say(t); }} />}
      {edit && <EditForm key={edit.journalId} i={edit} covered={desk.asking} onDelete={() => remove(edit)} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); desk.say(`${KIND[edit.kind]} diubah`); }} />}
      {desk.layer(!!win || !!edit || !!d)}
    </>
  );
};
