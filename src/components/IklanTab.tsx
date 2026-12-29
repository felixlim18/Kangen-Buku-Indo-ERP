// Iklan: belanja iklan dan hasilnya per bulan. Hitungannya di lib/expense-list, pencatatannya di lib/expense-posting.
import React, { useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import type { SalesOrder } from '../types';
import { adMonths, joinWords, nt, roasText, rpText, shortDay, KAS_TEXT, type AdBuy, type AdMonth } from '../lib/expense-list';
import { deleteAd, saveAd, setNoAds } from '../lib/expense-posting';
import { lastDayOf, MONTHS } from '../lib/report';
import { settingsNav, visibleItems } from '../lib/settings-lists';
import { useLists } from '../lib/settings-store';
import { closedIds, Field, FormWindow, KasSelect, Page, Panel, RateLine, today, useCol, useDesk, usePaid, useSetting, type ExpensePageProps } from './expenses/shared';

const monthOnly = (m: AdMonth) => MONTHS[Number(m.ym.slice(5)) - 1];

const AdForm: React.FC<{
  buy?: AdBuy; day: string; sources: string[]; last?: AdBuy;
  onSave: (v: Parameters<typeof saveAd>[0]) => Promise<void>; onDelete?: () => void; covered: boolean; onClose: () => void; onSaved: (more: boolean) => void;
}> = ({ buy, day: start, sources, last, covered, onSave, onDelete, onClose, onSaved }) => {
  const [day, setDay] = useState(buy?.date || start), [note, setNote] = useState(buy?.note || '');
  const [source, setSource] = useState(buy?.platform || (last && sources.includes(last.platform) ? last.platform : sources[0] || ''));
  const paid = usePaid(day, buy || { kas: last?.kas || 'idr' });
  const save = async (more: boolean) => {
    await onSave({ date: day, platform: source, note, ...paid.paid });
    if (more) { paid.setText(''); setNote(''); }
    onSaved(more);
  };
  const names = buy && !sources.includes(buy.platform) ? [buy.platform, ...sources] : sources;
  return (
    <FormWindow
      title={buy ? 'Ubah belanja iklan' : 'Catat belanja iklan'} sub={buy ? `${buy.docNo}. Jurnalnya ikut diubah.` : 'Langsung memotong kas dan masuk beban iklan. Kalau pakai kartu kredit, masuk ke utang kartu.'} yes={buy ? 'Simpan perubahan' : 'Simpan'}
      ready={paid.ready && !!day && !!source} covered={covered} danger={onDelete && { label: 'Hapus', run: onDelete }} also={buy ? undefined : { label: 'Simpan, catat lagi', run: () => save(true) }} onSave={() => save(false)} onClose={onClose}
    >
      <div className="kbi-fi-two">
        <Field label="Tanggal"><input type="date" required className="kbi-sd-in kbi-sd-num" value={day} onChange={(e) => setDay(e.target.value)} /></Field>
        <Field label="Sumber iklan">
          <select className="kbi-sd-in" value={source} onChange={(e) => setSource(e.target.value)}>{!source && <option value="">Pilih</option>}{names.map((n) => <option key={n}>{n}</option>)}</select>
        </Field>
        <Field label="Dibayar dari"><KasSelect card value={paid.kas} onChange={paid.setKas} /></Field>
        <Field label={paid.label}><input className="kbi-sd-in kbi-sd-num" inputMode="decimal" autoComplete="off" autoFocus={!buy} placeholder="0" value={paid.text} onChange={(e) => paid.setText(e.target.value)} /></Field>
      </div>
      <RateLine kas={paid.kas} rate={paid.rate} amount={paid.amount} />
      <Field label="Catatan, boleh kosong" wide><input className="kbi-sd-in" autoComplete="off" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
    </FormWindow>
  );
};

type Win = { day: string } | { buy: AdBuy; raw: any } | null;

export function IklanTab({ setTab, can }: ExpensePageProps) {
  const desk = useDesk(), { mobile, say } = desk;
  const ads = useCol('adsPurchases', say), orders = useCol<SalesOrder>('salesOrders', say), closings = useCol('periodClosings', say), settings = useSetting('expenses');
  const { lists, ready } = useLists();
  const loading = !ads || !orders || !closings || !ready || settings === undefined, now = today();
  const sources = useMemo(() => visibleItems(lists.campaign).map((i) => i.name), [lists.campaign]);
  const months = useMemo(() => (loading ? [] : adMonths(ads, orders, lists.campaign.map((i) => i.name), settings?.noAds || [], now)), [loading, ads, orders, lists.campaign, settings, now]);
  const closed = closedIds(closings);
  const missing = months.filter((m) => m.missing && !closed.includes(m.ym)).reverse();

  const [open, setOpen] = useState(''), [win, setWin] = useState<Win>(null), [limit, setLimit] = useState(12);
  const d = months.find((m) => m.ym === open);
  /** Bulan ini dicatat hari ini, bulan lalu di hari terakhirnya */
  const newFor = (ym: string) => setWin({ day: ym === now.slice(0, 7) ? now : `${ym}-${lastDayOf(ym)}` });
  const last = months.flatMap((m) => m.buys)[0];
  const editing = win && 'buy' in win ? win : null;

  const sub = (m: AdMonth) => {
    if (m.orders) return `${m.sources.filter((s) => s.orders).map((s) => s.name).join(', ')}, ${m.orders} order`;
    return m.spend ? 'Belum ada order dari iklan' : 'Tidak ada iklan';
  };
  const netOf = (m: AdMonth): { text: string; sub: string; tone?: string } => {
    const net = m.laba - m.spend, wait = m.waiting ? `${m.waiting} order belum dikirim` : '';
    // Di HP kolom Belanja tidak tampil dan tempatnya sempit; warnanya sudah menunjukkan balik modal atau belum
    if (mobile) return !m.missing && (m.spend || m.orders) ? { text: nt(net), sub: '', tone: !m.spend ? undefined : net < 0 ? 'red' : 'green' } : { text: '–', sub: '' };
    if (m.missing) return { text: 'Belum bisa dihitung', sub: 'Catat belanjanya dulu' };
    if (!m.spend) return m.orders ? { text: nt(net), sub: m.none ? 'Tidak beriklan' : wait } : { text: '–', sub: '' };
    return { text: nt(net), tone: net < 0 ? 'red' : 'green', sub: wait || (net < 0 ? 'Belum balik modal' : 'Sudah balik modal') };
  };
  const remove = () => editing && desk.confirm({
    title: 'Hapus belanja ini?', body: `${editing.buy.docNo}, ${editing.buy.kas === 'idr' ? rpText(editing.buy.amount) : nt(editing.buy.cents)}. Jurnalnya ikut dihapus dan ${editing.buy.kas === 'card' ? 'utang kartunya berkurang' : `uangnya kembali ke ${KAS_TEXT[editing.buy.kas]}`}. Pakai hanya kalau salah catat.`, yes: 'Hapus', no: 'Tidak jadi', danger: true,
    run: () => { void desk.track('Belanja iklan dihapus', async () => { await deleteAd(editing.raw); setWin(null); }); },
  });

  return (
    <>
      <Page
        title="Iklan" sub="Belanja iklan dan hasilnya, per bulan" tab="iklan" mobile={mobile} setTab={setTab} can={can}
        actions={<button type="button" className="kbi-sd-btn kbi-sd-btn--big kbi-sd-btn--solid" disabled={loading} onClick={() => setWin({ day: now })}><Plus size={16} />Catat belanja</button>}
      >
        {missing.length > 0 && (
          <div className="kbi-ex-warn">
            <p><b>Belanja {joinWords(missing.map(monthOnly))} belum dicatat.</b> Ada {missing.reduce((n, m) => n + m.orders, 0)} order dari iklan di {missing.length > 1 ? `${missing.length} bulan itu` : 'bulan itu'}, jadi labanya terlihat lebih besar dari sebenarnya.</p>
            <button type="button" className="kbi-sd-btn" onClick={() => newFor(missing[0].ym)}>Catat sekarang</button>
          </div>
        )}
        <div className="kbi-sd-body" data-open={(d && !mobile) || undefined}>
          <div className="kbi-sd-list">
            {loading ? <section className="kbi-sd-card kbi-sd-wait" role="status">Memuat iklan…</section> : (
              <section className="kbi-sd-card" aria-label="Hasil per bulan">
                <table data-kbi-own className="kbi-ex-t kbi-ex-ads">
                  <thead><tr>
                    <th scope="col">Bulan</th><th scope="col" className="r x3" style={{ width: 126 }}>Belanja</th><th scope="col" className="r x1" style={{ width: 64 }}>Order</th>
                    <th scope="col" className="r x1" style={{ width: 108 }}>Omset</th><th scope="col" className="r x2" style={{ width: 108 }}>Laba kotor</th><th scope="col" className="r roas">ROAS</th><th scope="col" className="r sisa">{mobile ? 'Sisa' : 'Sisa sesudah iklan'}</th>
                  </tr></thead>
                  <tbody>
                    {months.slice(0, limit).map((m) => {
                      const net = netOf(m);
                      return (
                        <tr key={m.ym} data-pick className={d === m ? 'is-open' : undefined} onClick={() => setOpen(d === m ? '' : m.ym)}>
                          <th scope="row"><button type="button" id={`kbi-ad-${m.ym}`} className="kbi-sd-title kbi-sd-cut" aria-expanded={d === m}>{m.title}</button><span className="kbi-sd-sub kbi-sd-num kbi-sd-cut">{sub(m)}</span></th>
                          <td className="r x3 kbi-sd-num"><b data-tone={m.missing ? 'amber' : undefined}>{m.spend ? nt(m.spend) : m.missing ? 'Belum dicatat' : '–'}</b>{m.idr > 0 && <span className="kbi-sd-sub">{rpText(m.idr)}</span>}</td>
                          <td className="r x1 kbi-sd-num">{m.orders || '–'}</td>
                          <td className="r x1 kbi-sd-num">{m.orders ? nt(m.omset) : '–'}</td>
                          <td className="r x2 kbi-sd-num">{m.orders ? nt(m.laba) : '–'}</td>
                          <td className="r roas kbi-sd-num"><b>{roasText(m.laba, m.spend)}</b>{m.spend > 0 && <span className="kbi-sd-sub">omset {roasText(m.omset, m.spend)}</span>}</td>
                          <td className="r sisa kbi-sd-num"><b data-tone={net.tone} className={m.missing ? 'kbi-ex-off' : undefined}>{net.text}</b><span className="kbi-sd-sub">{net.sub}</span></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {months.length > limit && <button type="button" className="kbi-sd-rest" onClick={() => setLimit(limit + 12)}>Tampilkan bulan sebelumnya</button>}
              </section>
            )}
            <p className="kbi-ex-note">
              ROAS = laba kotor dibagi belanja iklan. Angka kecil di bawahnya memakai omset. Di bawah 1x laba kotor berarti belum balik modal.<br />
              {mobile ? 'Sisa' : 'Sisa sesudah iklan'} = laba kotor order dari iklan yang sudah dikirim, dikurangi belanja iklan bulan itu.{' '}
              {setTab && (!can || can('settings')) ? <>Sumber iklan diatur di <button type="button" onClick={() => { settingsNav.open = 'campaign'; setTab('settings'); }}>Pengaturan</button>.</> : 'Sumber iklan diatur di Pengaturan.'}
            </p>
          </div>
          {d && (
            <Panel
              id={d.ym} title={d.title} label={`Rincian iklan ${d.title}`} mobile={mobile} covered={!!win || desk.asking} rowId={`kbi-ad-${d.ym}`} onClose={() => setOpen('')} tone={d.missing ? 'amber' : undefined}
              line={d.missing ? 'Ada order dari iklan, belanjanya belum dicatat' : !d.spend ? (d.none ? 'Ditandai tidak beriklan bulan ini' : 'Belum ada belanja') : !d.orders ? 'Belum ada order dari iklan bulan ini' : d.laba >= d.spend ? 'Laba dari iklan sudah menutup belanjanya' : 'Laba dari iklan belum menutup belanjanya'}
              acts={closed.includes(d.ym) ? undefined : <button type="button" className="kbi-sd-btn kbi-sd-btn--solid" onClick={() => newFor(d.ym)}>Catat belanja {monthOnly(d)}</button>}
            >
              <div className="kbi-fi-total"><span>Belanja iklan</span><strong className="kbi-sd-num">{d.spend ? nt(d.spend) : d.missing ? 'Belum dicatat' : 'NT$ 0'}</strong>{d.idr > 0 && <span className="kbi-sd-num">{rpText(d.idr)}, kurs waktu dicatat</span>}</div>
              <dl className="kbi-fi-pair">
                <div><dt>ROAS laba kotor</dt><dd className="kbi-sd-num">{roasText(d.laba, d.spend)}</dd><dd className="kbi-sd-num">{nt(d.laba)}{d.waiting ? `, ${d.waiting} order belum dikirim` : ''}</dd></div>
                <div><dt>ROAS omset</dt><dd className="kbi-sd-num">{roasText(d.omset, d.spend)}</dd><dd className="kbi-sd-num">{nt(d.omset)}, {d.orders} order</dd></div>
              </dl>
              {d.sources.length > 1 && (
                <div><h3>ROAS per sumber</h3>
                  <ul className="kbi-ex-rows">{d.sources.map((s) => <li key={s.name}><span><b>{s.name}</b><span className="kbi-sd-sub kbi-sd-num">{s.orders} order, laba kotor {nt(s.laba)}, belanja {nt(s.spend)}</span></span><span className="kbi-ex-roas kbi-sd-num"><b>{roasText(s.laba, s.spend)}</b>{s.spend > 0 && <span className="kbi-sd-sub">omset {roasText(s.omset, s.spend)}</span>}</span></li>)}</ul>
                </div>
              )}
              <div><h3>Belanja</h3>
                {d.buys.length ? (
                  <ul className="kbi-ex-rows">
                    {d.buys.map((b) => (
                      <li key={b.id}>
                        <span><b className="kbi-sd-num">{b.kas === 'idr' ? rpText(b.amount) : nt(b.cents)}</b><span className="kbi-sd-sub kbi-sd-num">{shortDay(b.date, now)}, {b.platform}, dari {KAS_TEXT[b.kas]}{b.note ? `. ${b.note}` : ''}</span></span>
                        {!closed.includes(d.ym) && <button type="button" className="kbi-sd-link" aria-label={`Ubah belanja ${b.docNo}`} onClick={() => setWin({ buy: b, raw: ads!.find((a) => a.id === b.id) })}>Ubah</button>}
                      </li>
                    ))}
                  </ul>
                ) : <p className="kbi-ex-off">Belum ada belanja yang dicatat.</p>}
              </div>
              {closed.includes(d.ym) && <p className="kbi-ex-off">Buku bulan ini sudah ditutup, jadi belanjanya tidak bisa diubah.</p>}
              {(d.missing || d.none) && !d.spend && !closed.includes(d.ym) && (
                <button type="button" className="kbi-sd-btn kbi-sd-btn--big" disabled={desk.busy} onClick={() => void desk.track(d.none ? 'Bulan ini diperiksa lagi' : `${d.title} ditandai tidak beriklan`, () => setNoAds(d.ym, !d.none))}>
                  {d.none ? 'Batalkan tanda tidak beriklan' : 'Memang tidak beriklan bulan ini'}
                </button>
              )}
            </Panel>
          )}
        </div>
      </Page>
      {win && (
        <AdForm
          key={editing?.buy.id || 'baru'} buy={editing?.buy} day={'day' in win ? win.day : now} sources={sources} last={last} covered={desk.asking} onClose={() => setWin(null)} onDelete={editing ? remove : undefined}
          onSave={async (v) => { await saveAd(v, editing?.buy); setOpen(v.date.slice(0, 7)); }}
          onSaved={(more) => { say(editing ? 'Belanja iklan diubah' : 'Belanja iklan tercatat'); if (!more) setWin(null); }}
        />
      )}
      {desk.layer(!!win || !!d)}
    </>
  );
}
