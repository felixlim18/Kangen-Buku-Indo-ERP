// Tutup Periode: kunci jurnal satu bulan setelah diperiksa, berurutan dari bulan yang paling lama.
import React, { useMemo, useState } from 'react';
import { Check, TriangleAlert } from 'lucide-react';
import { checksOf, closeMonths, lastClosed, nextToClose, STATE_TEXT, type CloseMonth } from '../../lib/double-entry';
import { reopenPeriod } from '../../lib/double-entry-posting';
import { nt, ntExact } from '../../lib/expense-list';
import { monthName, shiftMonth } from '../../lib/report';
import { Stepper } from '../accounting/parts';
import { Panel } from '../expenses/shared';
import { CloseForm } from './Windows';
import { plain, Screen, type Ledger, type ScreenProps } from './parts';

const only = (ym: string) => monthName(ym).split(' ')[0];
const gainText = (n: number | null) => (n === null ? '' : `${n > 0 ? '+' : ''}${plain(n)}`);

const Detail: React.FC<{ m: CloseMonth; led: Ledger; next: string; last: string; covered: boolean; onClosePeriod: () => void; onClose: () => void } & Pick<ScreenProps, 'desk' | 'can' | 'open'>> = ({ m, led, next, last, desk, can, open, covered, onClosePeriod, onClose }) => {
  const { ym } = m, turn = m.state === 'buka' && next === ym, check = useMemo(() => (m.state === 'buka' ? checksOf(led.b, ym, led.now, led.noAds) : null), [led, ym, m.state]), rate = Number(m.closing?.rateIdrPerNtd) || 0, canOpen = ym === last && led.owner;
  const reopen = () => desk.confirm({
    title: `Buka kembali ${monthName(ym)}?`, yes: `Buka ${only(ym)}`,
    body: `Jurnal bulan ${only(ym)} bisa diubah lagi, jadi angka laporannya bisa berubah.${m.fx === null ? '' : ` Jurnal penyesuaian kurs ${nt(Math.abs(m.fx))} dihapus dan dibuat ulang saat bulan ini ditutup lagi.`}`,
    run: () => { void desk.track(`${monthName(ym)} dibuka kembali`, () => reopenPeriod(ym)); },
  });
  const see = can('journal') && <button type="button" className="kbi-sd-btn" onClick={() => open('journal', { ym })}>Lihat jurnal</button>;
  return (
    <Panel
      id={ym} title={monthName(ym)} label="Rincian bulan" mobile={desk.mobile} covered={covered} rowId={`kbi-de-${ym}`} onClose={onClose}
      line={m.state === 'tutup' ? 'Sudah ditutup' : m.state === 'jalan' ? 'Masih berjalan' : turn ? 'Bulan berikutnya yang harus ditutup' : `Menunggu ${monthName(next)} ditutup dulu`}
      acts={m.state === 'tutup' ? <>{see}{led.owner && <button type="button" className="kbi-sd-btn" disabled={!canOpen || desk.busy} onClick={reopen}>Buka kembali</button>}</> : turn ? <button type="button" className="kbi-sd-btn kbi-sd-btn--solid" disabled={!!check?.broken.length || desk.busy} onClick={onClosePeriod}>Tutup {only(ym)}</button> : see || undefined}
    >
      {check && (
        <div><h3>Sebelum ditutup</h3>
          <ul className="kbi-ex-rows">
            {check.list.map((c) => (
              <li key={c.title} className="kbi-de-check">
                <span data-ok={c.ok || undefined}>{c.ok ? <Check size={18} strokeWidth={2.4} aria-label="Beres" /> : <TriangleAlert size={18} aria-label="Perlu dilihat" />}<span>{c.title}{c.sub && <span className="kbi-sd-sub kbi-sd-num">{c.sub}</span>}</span></span>
                {c.go && can(c.go.tab) && <button type="button" className="kbi-sd-btn" aria-label={`${c.go.label}: ${c.title}`} onClick={() => open(c.go!.tab, { ym, code: c.go!.code, q: c.go!.q })}>{c.go.label}</button>}
              </li>
            ))}
          </ul>
          {check.broken.length > 0 && <p className="kbi-de-note">Bulan ini baru bisa ditutup setelah semua jurnalnya seimbang.</p>}
        </div>
      )}
      {m.state === 'tutup' && (
        <>
          <ul className="kbi-ex-rows kbi-sd-num">
            <li><span>Jurnal terkunci</span><b>{m.count}</b></li><li><span>Kurs akhir bulan</span><b>{rate ? `Rp ${rate.toLocaleString('en-US', { maximumFractionDigits: 2 })}` : 'Tidak tercatat'}</b></li>
            <li><span>{(m.fx || 0) < 0 ? 'Rugi selisih kurs' : 'Laba selisih kurs'}</span><b>{m.fx === null ? 'Tidak ada' : ntExact(Math.abs(m.fx))}</b></li>
          </ul>
          <p className="kbi-de-note">{ym !== last ? `Untuk membuka bulan ini, buka dulu bulan-bulan setelahnya, mulai dari ${only(last)}.` : led.owner ? `${only(ym)} masih bisa dibuka kembali karena ${only(shiftMonth(ym, 1))} belum ditutup.` : 'Hanya Owner yang bisa membuka kembali bulan yang sudah ditutup.'}</p>
        </>
      )}
      {m.state === 'jalan' && <p>{only(ym)} bisa ditutup mulai 1 {monthName(shiftMonth(ym, 1))}{next ? `, setelah ${only(next)} ditutup` : ''}.</p>}
    </Panel>
  );
};

export const ClosingScreen: React.FC<ScreenProps> = ({ desk, led, can, open }) => {
  const months = useMemo(() => (led ? closeMonths(led.b, led.closings, led.now) : []), [led]), next = nextToClose(months), last = lastClosed(months);
  const [picked, setYear] = useState(''), [chosen, setOpen] = useState<string | null>(null), [win, setWin] = useState(false);
  const year = picked || (next || led?.now || '').slice(0, 4), years = Array.from(new Set<string>(months.map((m) => m.ym.slice(0, 4)))).map((y): [string, string] => [y, y]);
  // Bulan yang harus ditutup langsung terbuka kalau muat di sebelah daftarnya; di HP dan tablet tegak menunggu ditekan
  const id = chosen ?? (window.innerWidth <= 940 ? '' : next), m = months.find((x) => x.ym === id && x.ym.startsWith(year));
  return (
    <>
      <Screen tab="closing" title="Tutup Periode" sub="Jurnal di bulan yang ditutup terkunci, jadi laporannya tetap." desk={desk} can={can} open={open} actions={<Stepper label="Tahun" unit="Tahun" value={year} options={years} onChange={(y) => { setYear(y); setOpen(''); }} />}>
        <div className="kbi-sd-body" data-open={(m && !desk.mobile) || undefined}>
          <div className="kbi-sd-list">
            {!led ? <section className="kbi-sd-card kbi-sd-wait" role="status">Memuat bulan…</section> : (
              <section className="kbi-sd-card" aria-label={`Bulan di ${year}`}>
                <table data-kbi-own className="kbi-ex-t kbi-ac-t kbi-de-t kbi-de-months">
                  <thead><tr><th scope="col">Bulan</th><th scope="col" style={{ width: '32%' }}>Status</th><th scope="col" className="r x2" style={{ width: '16%' }}>Jurnal</th><th scope="col" className="r x2" style={{ width: '24%' }}>Penyesuaian kurs</th></tr></thead>
                  <tbody>
                    {months.filter((x) => x.ym.startsWith(year)).map((x) => (
                      <tr key={x.ym} data-pick className={m?.ym === x.ym ? 'is-open' : undefined} onClick={() => setOpen(m?.ym === x.ym ? '' : x.ym)}>
                        <th scope="row"><button type="button" id={`kbi-de-${x.ym}`} className="kbi-ac-name" aria-expanded={m?.ym === x.ym}>{only(x.ym)}</button></th>
                        <td><span className="kbi-de-tag" data-state={x.state}>{STATE_TEXT[x.state]}</span></td><td className="r x2 kbi-sd-num">{x.count}</td><td className="r x2 kbi-sd-num">{gainText(x.fx)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            )}
          </div>
          {m && led && <Detail key={m.ym} m={m} led={led} next={next} last={last} desk={desk} can={can} open={open} covered={win || desk.asking} onClosePeriod={() => setWin(true)} onClose={() => setOpen('')} />}
        </div>
      </Screen>
      {win && led && m && <CloseForm led={led} ym={m.ym} count={m.count} covered={desk.asking} onClose={() => setWin(false)} onDone={(text) => { setWin(false); setOpen(m.ym); desk.say(text); }} />}
      {desk.layer(win || !!m)}
    </>
  );
};
