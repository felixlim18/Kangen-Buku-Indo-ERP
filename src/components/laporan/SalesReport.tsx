// Laporan > Penjualan: SO hari ini, per bulan, rentang tanggal, atau 12 bulan, dengan pembanding, channel, sumber order,
// laba per channel, iklan, target bulanan, batal/retur/diskon, dan buku terlaris.
import React, { useMemo, useState } from 'react';
import { Pencil } from 'lucide-react';
import {
  adsOf, channelOf, groupOf, lossOf, monthName, monthsOf, ongkirBySo, ordersIn, periodOf, seriesOf, sourceOf, splitEmpty, statusOf,
  targetOf, topBooks, totalsOf, NO_CHANNEL, NO_SOURCE, type Basis, type GroupRow, type PeriodPick, type Scope,
} from '../../lib/report';
import { promoReport } from '../../lib/promo';
import type { Sheet } from '../../lib/stock-export';
import { usePromos } from '../../lib/use-promos';
import { PeriodBar, todayKey } from './PeriodBar';
import { Bars, Card, Delta, Kpi, Seg, Share, bare, ntd, num, pct, short } from './pieces';
import { configNames, useTargets, type ReportData } from './use-report-data';

interface Props {
  data: ReportData;
  pick: PeriodPick;
  setPick: (p: PeriodPick) => void;
  isOwner: boolean;
  setTab?: (t: string) => void;
  exportRef: React.MutableRefObject<(() => { file: string; sheets: Omit<Sheet, 'file'>[] }) | null>;
}

const GroupTable: React.FC<{ title: string; rows: GroupRow[]; total: number; blank: string; note?: string }> = ({ title, rows, total, blank, note }) => {
  const { shown, empty } = splitEmpty(rows);
  return (
    <Card title={title} note={note}>
      {shown.length ? (
        <div className="kbi-lp-scroll">
          <table className="kbi-lp-t num">
            <thead><tr><th scope="col">Nama</th><th scope="col">SO</th><th scope="col">Nominal</th><th scope="col">Porsi</th><th scope="col">vs lalu</th></tr></thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.name}>
                  <th scope="row" className={r.name === blank ? 'kbi-lp-soft' : undefined}>{r.name}</th>
                  <td>{num(r.so)}</td>
                  <td className="b">{ntd(r.nominal)}</td>
                  <td><Share part={r.nominal} whole={total} /></td>
                  <td><Delta now={r.nominal} before={r.prevNominal} show={(v) => `NT$ ${short(v)}`} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <div className="kbi-lp-card__empty">Belum ada SO.</div>}
      {empty.length > 0 && <div className="kbi-lp-empty-line">Tanpa SO di kedua periode: {empty.join(', ')}</div>}
    </Card>
  );
};

export const SalesReport: React.FC<Props> = ({ data, pick, setPick, isOwner, setTab, exportRef }) => {
  const [basis, setBasis] = useState<Basis>('order');
  const [scope, setScope] = useState<Scope>('semua');
  const [metric, setMetric] = useState<'nominal' | 'so'>('nominal');
  const { targets, save } = useTargets();
  const promos = usePromos();
  const [editing, setEditing] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const today = todayKey();
  const sc: Scope = basis === 'selesai' ? 'selesai' : scope;

  const r = useMemo(() => {
    const orders = data.salesOrders;
    const p = periodOf(pick, today);
    const names = configNames(data.categories);
    const cur = ordersIn(orders, p.cur, basis, sc), prev = ordersIn(orders, p.prev, basis, sc);
    const ongkir = ongkirBySo(data.ongkosKirim, orders);
    const ads = data.adsPurchases.map((a) => ({ date: String(a.date || ''), platform: String(a.platform || ''), amountNTD: a.amountNTD || 0 }));
    return {
      p, cur, t: totalsOf(cur), pt: totalsOf(prev),
      status: statusOf(orders, p.cur),
      series: seriesOf(cur, p.cur, p.byMonth, basis),
      chart: seriesOf(ordersIn(orders, p.chart, basis, sc), p.chart, p.byMonth, basis),
      channels: groupOf(cur, prev, channelOf, names.channels, ongkir),
      sources: groupOf(cur, prev, sourceOf, names.sources),
      ads: adsOf(ads, cur, p.cur, names.sources),
      loss: lossOf(orders, cur, p.cur, names.channels),
      months: pick.mode === 'tahun' ? monthsOf(orders, ads, p.cur, basis, sc) : [],
      books: topBooks(cur, 10),
    };
  }, [data, pick, basis, sc, today]);

  const promoRows = useMemo(() => promoReport(r.cur, data.salesOrders, promos || [], today), [r, data.salesOrders, promos, today]);
  const perDay = (n: number) => n.toLocaleString('id-ID', { maximumFractionDigits: 1 });

  const { p, t, pt } = r;
  const target = pick.mode === 'bulan' && pick.month <= today.slice(0, 7) ? targetOf(targets[pick.month] || 0, t.nominal, pick.month, today) : null;
  const scopeText = basis === 'selesai' ? 'SO yang selesai di periode ini' : sc === 'selesai' ? 'SO yang dipesan di periode ini dan sudah selesai' : 'SO yang dipesan di periode ini, selesai dan masih berjalan';

  exportRef.current = () => ({
    file: `Laporan Penjualan ${p.cur.from} sd ${p.cur.to}`,
    sheets: [
      { title: 'Ringkasan', head: ['Angka', 'Periode ini', 'Pembanding'], rows: [
        ['Periode', `${p.cur.from} s/d ${p.cur.to}`, `${p.prev.from} s/d ${p.prev.to}`], ['Yang dihitung', scopeText, ''],
        ['Nominal penjualan (NT$)', t.nominal / 100, pt.nominal / 100], ['Jumlah SO', t.so, pt.so], ['Buku terjual', t.books, pt.books],
        ['Rata-rata per SO (NT$)', t.avg / 100, pt.avg / 100], ['Laba kotor (NT$)', t.laba / 100, pt.laba / 100],
      ] },
      { title: p.byMonth ? 'Per bulan' : 'Per hari', head: ['Tanggal', 'SO', 'Nominal (NT$)'], rows: r.series.map((s) => [s.key, s.so, s.nominal / 100]) },
      ...(r.months.length ? [{ title: '12 bulan', head: ['Bulan', 'SO', 'Buku', 'Nominal', 'Rata-rata/SO', 'Laba kotor', 'Iklan', 'Laba setelah iklan'], rows: r.months.map((m) => [m.month, m.so, m.books, m.nominal / 100, m.avg / 100, m.laba / 100, m.ads / 100, m.afterAds / 100]) }] : []),
      { title: 'Laba per channel', head: ['Channel', 'SO', 'Nominal kotor', 'Diskon', 'Biaya admin', 'Modal buku', 'Komisi', 'Ongkir', 'Laba', 'Nominal (lalu)'], rows: r.channels.filter((c) => c.so || c.prevSo).map((c) => [c.name, c.so, c.gross / 100, c.discount / 100, c.fee / 100, c.hpp / 100, c.komisi / 100, c.ongkir / 100, c.laba / 100, c.prevNominal / 100]) },
      { title: 'Per sumber order', head: ['Sumber', 'SO', 'Nominal', 'SO (lalu)', 'Nominal (lalu)'], rows: r.sources.filter((c) => c.so || c.prevSo).map((c) => [c.name, c.so, c.nominal / 100, c.prevSo, c.prevNominal / 100]) },
      { title: 'Iklan', head: ['Sumber', 'Biaya iklan', 'SO', 'Nominal', 'Biaya per SO', 'ROAS', 'Laba kotor', 'Laba setelah iklan'], rows: r.ads.rows.map((a) => [a.name, a.spend / 100, a.so, a.nominal / 100, (a.perSo || 0) / 100, a.roas === null ? '' : Number(a.roas.toFixed(2)), a.laba / 100, a.after / 100]) },
      { title: 'Batal dan retur', head: ['Channel', 'Dipesan', 'Batal', 'Retur', 'Nominal hilang'], rows: r.loss.rows.map((l) => [l.name, l.dipesan, l.batal, l.retur, l.nominal / 100]) },
      ...(promoRows.length ? [{ title: 'Hasil promo', head: ['Promo', 'SO', 'Penjualan', 'Diskon promo', 'Laba kotor', 'Buku per hari sebelum', 'Buku per hari selama'], rows: promoRows.map((x) => [x.name, x.so, x.sales / 100, x.discount / 100, x.profit / 100, x.lift ? Number(x.lift.before.toFixed(2)) : '', x.lift ? Number(x.lift.during.toFixed(2)) : '']) }] : []),
      { title: 'Buku terlaris', head: ['Judul', 'Terjual', 'Nominal', 'Laba kotor'], rows: r.books.map((b) => [b.title, b.qty, b.nominal / 100, b.laba / 100]) },
    ],
  });

  const startEdit = () => setEditing(target?.target ? String(target.target / 100) : '');
  const saveTarget = async () => {
    const cents = Math.round((parseFloat((editing || '').replace(/,/g, '')) || 0) * 100);
    setSaving(true);
    try { await save(pick.month, cents); setEditing(null); } catch (e: any) { alert(`Target gagal disimpan: ${e.message || e}`); } finally { setSaving(false); }
  };

  const maxSeries = r.chart.map((s) => ({
    key: s.key, label: s.label, value: metric === 'nominal' ? s.nominal : s.so,
    tip: `${s.key}: ${s.so} SO, ${ntd(s.nominal)}`, today: s.key === today,
  }));

  return (
    <>
      <PeriodBar pick={pick} setPick={setPick} basis={basis} setBasis={setBasis} scope={scope} setScope={setScope} />

      <div className="kbi-lp-title">
        <h2>{p.title}</h2>
        <span>{p.prevText}</span>
        <small>{scopeText}</small>
      </div>

      <div className="kbi-lp-kpis">
        <Kpi label="Nominal penjualan" value={ntd(t.nominal)} sub={<Delta now={t.nominal} before={pt.nominal} show={ntd} />} />
        <Kpi label="Jumlah SO" value={num(t.so)} sub={<Delta now={t.so} before={pt.so} show={num} />} />
        <Kpi label="Buku terjual" value={num(t.books)} sub={<Delta now={t.books} before={pt.books} show={num} />} />
        <Kpi label="Rata-rata per SO" value={ntd(t.avg)} sub={<Delta now={t.avg} before={pt.avg} show={ntd} />} />
        <Kpi label={`Laba kotor · margin ${pct(t.nominal ? t.margin : null)}`} value={ntd(t.laba)} sub={<Delta now={t.laba} before={pt.laba} show={ntd} />} />
      </div>

      {r.status.dipesan > 0 && (
        <div className="kbi-lp-status">
          <div>
            <strong>{num(r.status.dipesan)} SO dipesan di periode ini</strong>
            <span className="kbi-lp-key"><i className="kbi-lp-c-done" />{num(r.status.selesai)} selesai</span>
            <span className="kbi-lp-key"><i className="kbi-lp-c-run" />{num(r.status.berjalan)} masih berjalan</span>
            <span className="kbi-lp-key"><i className="kbi-lp-c-off" />{num(r.status.batal)} batal atau retur</span>
            {setTab && <button type="button" className="kbi-lp-link" style={{ marginLeft: 'auto' }} onClick={() => setTab('sales')}>Buka di Sales Orders</button>}
          </div>
          <div className="kbi-lp-stack" aria-hidden="true">
            <i className="kbi-lp-c-done" style={{ width: `${(r.status.selesai / r.status.dipesan) * 100}%` }} />
            <i className="kbi-lp-c-run" style={{ width: `${(r.status.berjalan / r.status.dipesan) * 100}%` }} />
            <i className="kbi-lp-c-off" style={{ width: `${(r.status.batal / r.status.dipesan) * 100}%` }} />
          </div>
        </div>
      )}

      {target && (
        <Card title={`Target ${monthName(pick.month)}`} note={target.target ? 'Proyeksi = rata-rata nominal per hari sejauh ini dikali jumlah hari sebulan.' : 'Belum ada target untuk bulan ini.'}
          aside={isOwner && editing === null ? <button type="button" className="kbi-lp-btn" onClick={startEdit}><Pencil size={14} />{target.target ? 'Ubah target' : 'Isi target'}</button> : undefined}>
          <div className="kbi-lp-card__body">
            {editing !== null && (
              <form className="kbi-lp-target-edit" style={{ marginBottom: 14 }} onSubmit={(e) => { e.preventDefault(); void saveTarget(); }}>
                <label htmlFor="lp-target">Target nominal (NT$)</label>
                <input id="lp-target" className="kbi-lp-field num" inputMode="decimal" autoFocus value={editing} onChange={(e) => setEditing(e.target.value)} />
                <button type="submit" className="kbi-lp-btn" disabled={saving} style={{ background: 'var(--sd-solid)', color: '#fff', borderColor: 'transparent' }}>{saving ? 'Menyimpan…' : 'Simpan'}</button>
                <button type="button" className="kbi-lp-btn" onClick={() => setEditing(null)}>Batal</button>
              </form>
            )}
            {target.target > 0 && (
              <>
                <div className="kbi-lp-target num">
                  <div><span>Target</span><b>{ntd(target.target)}</b></div>
                  <div><span>Sejauh ini</span><b>{ntd(target.sofar)}</b> <small className="kbi-lp-soft">{pct(target.pct)}</small></div>
                  <div><span>Proyeksi akhir bulan</span><b className={target.projPct >= 1 ? 'kbi-lp-up' : 'kbi-lp-down'}>{ntd(target.proj)}</b> <small className="kbi-lp-soft">{pct(target.projPct)}</small></div>
                  <div><span>{target.daysLeft > 0 ? `Perlu per hari (${target.daysLeft} hari lagi)` : 'Sisa hari'}</span><b>{target.daysLeft > 0 ? (target.perDay ? ntd(target.perDay) : 'Sudah tercapai') : 'Bulan sudah lewat'}</b></div>
                </div>
                <div className="kbi-lp-meter" role="img" aria-label={`Sejauh ini ${pct(target.pct)} dari target, proyeksi ${pct(target.projPct)}`}>
                  <i style={{ width: `${Math.min(100, target.projPct * 100)}%` }} />
                  <i style={{ width: `${Math.min(100, target.pct * 100)}%` }} />
                </div>
              </>
            )}
          </div>
        </Card>
      )}

      <Card title={`${metric === 'nominal' ? 'Nominal' : 'Jumlah SO'} per ${p.byMonth ? 'bulan' : 'hari'}${pick.mode === 'hari' ? ', 7 hari terakhir' : ''}`}
        aside={<Seg small label="Isi grafik" value={metric} onChange={setMetric} options={[['nominal', 'Nominal'], ['so', 'Jumlah SO']]} />}>
        <div className="kbi-lp-card__body">
          <Bars points={maxSeries} show={metric === 'nominal' ? bare : num} label={`Grafik ${metric === 'nominal' ? 'nominal' : 'jumlah SO'} ${p.title}`} />
        </div>
      </Card>

      {r.months.length > 0 && (
        <Card title="Per bulan" note="Klik bulan untuk membuka rinciannya.">
          <div className="kbi-lp-scroll">
            <table className="kbi-lp-t num">
              <thead><tr><th scope="col">Bulan</th><th scope="col">SO</th><th scope="col">Buku</th><th scope="col">Nominal</th><th scope="col">Rata-rata/SO</th><th scope="col">Laba kotor</th><th scope="col">Margin</th><th scope="col">Iklan</th><th scope="col">Laba setelah iklan</th><th scope="col">vs bulan lalu</th></tr></thead>
              <tbody>
                {r.months.map((m) => (
                  <tr key={m.month}>
                    <th scope="row"><button type="button" className="kbi-lp-link" onClick={() => setPick({ ...pick, mode: 'bulan', month: m.month })}>{monthName(m.month)}</button></th>
                    <td>{num(m.so)}</td><td>{num(m.books)}</td><td className="b">{ntd(m.nominal)}</td><td>{ntd(m.avg)}</td><td>{ntd(m.laba)}</td>
                    <td>{pct(m.nominal ? m.margin : null)}</td><td>{m.ads ? ntd(m.ads) : '–'}</td>
                    <td className={m.afterAds < 0 ? 'kbi-lp-down' : undefined}>{ntd(m.afterAds)}</td>
                    <td className={m.vsPrev === null ? 'kbi-lp-soft' : m.vsPrev >= 0 ? 'kbi-lp-up' : 'kbi-lp-down'}>{m.vsPrev === null ? '–' : `${m.vsPrev >= 0 ? '+' : '−'}${pct(Math.abs(m.vsPrev))}`}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot><tr><th scope="row">Total</th><td>{num(t.so)}</td><td>{num(t.books)}</td><td>{ntd(t.nominal)}</td><td>{ntd(t.avg)}</td><td>{ntd(t.laba)}</td><td>{pct(t.nominal ? t.margin : null)}</td>
                <td>{ntd(r.months.reduce((n, m) => n + m.ads, 0))}</td><td>{ntd(r.months.reduce((n, m) => n + m.afterAds, 0))}</td><td /></tr></tfoot>
            </table>
          </div>
        </Card>
      )}

      <div className="kbi-lp-grid2">
        <GroupTable title="Per channel" rows={r.channels} total={t.nominal} blank={NO_CHANNEL} />
        <GroupTable title="Per sumber order" rows={r.sources} total={t.nominal} blank={NO_SOURCE} />
      </div>

      <Card title="Laba per channel" note="Nominal kotor dikurangi diskon dan biaya admin platform jadi nominal. Laba = nominal − modal buku − komisi partner − ongkos kirim yang tercatat untuk SO itu.">
        <div className="kbi-lp-scroll">
          <table className="kbi-lp-t num" style={{ minWidth: 900 }}>
            <thead><tr><th scope="col">Channel</th><th scope="col">SO</th><th scope="col">Nominal kotor</th><th scope="col">Diskon</th><th scope="col">Biaya admin</th><th scope="col">Modal buku</th><th scope="col">Komisi</th><th scope="col">Ongkir</th><th scope="col">Laba</th><th scope="col">Margin</th></tr></thead>
            <tbody>
              {r.channels.filter((c) => c.so).map((c) => (
                <tr key={c.name}>
                  <th scope="row" className={c.name === NO_CHANNEL ? 'kbi-lp-soft' : undefined}>{c.name}</th>
                  <td>{num(c.so)}</td><td>{ntd(c.gross)}</td><td>{c.discount ? `−${ntd(c.discount)}` : '–'}</td><td>{c.fee ? `−${ntd(c.fee)}` : '–'}</td>
                  <td>−{ntd(c.hpp)}</td><td>{c.komisi ? `−${ntd(c.komisi)}` : '–'}</td><td>{c.ongkir ? `−${ntd(c.ongkir)}` : '–'}</td>
                  <td className={`b${c.laba < 0 ? ' kbi-lp-down' : ''}`}>{ntd(c.laba)}</td><td>{pct(c.gross ? c.laba / c.gross : null)}</td>
                </tr>
              ))}
            </tbody>
            {r.channels.some((c) => c.so) && (() => {
              const s = r.channels.reduce((a, c) => ({ so: a.so + c.so, gross: a.gross + c.gross, discount: a.discount + c.discount, fee: a.fee + c.fee, hpp: a.hpp + c.hpp, komisi: a.komisi + c.komisi, ongkir: a.ongkir + c.ongkir, laba: a.laba + c.laba }), { so: 0, gross: 0, discount: 0, fee: 0, hpp: 0, komisi: 0, ongkir: 0, laba: 0 });
              const minus = (v: number) => (v ? `−${ntd(v)}` : '–');
              return <tfoot><tr><th scope="row">Total</th><td>{num(s.so)}</td><td>{ntd(s.gross)}</td><td>{minus(s.discount)}</td><td>{minus(s.fee)}</td><td>{minus(s.hpp)}</td><td>{minus(s.komisi)}</td><td>{minus(s.ongkir)}</td><td>{ntd(s.laba)}</td><td>{pct(s.gross ? s.laba / s.gross : null)}</td></tr></tfoot>;
            })()}
          </table>
        </div>
        {!r.channels.some((c) => c.so) && <div className="kbi-lp-card__empty">Belum ada SO.</div>}
      </Card>

      <Card title="Iklan vs hasil" note="Biaya iklan di periode ini (tab Iklan) dibanding SO dari sumber order yang sama. ROAS = nominal ÷ biaya iklan."
        aside={setTab ? <button type="button" className="kbi-lp-link" onClick={() => setTab('iklan')}>Buka Iklan</button> : undefined}>
        {r.ads.rows.length ? (
          <div className="kbi-lp-scroll">
            <table className="kbi-lp-t num" style={{ minWidth: 760 }}>
              <thead><tr><th scope="col">Sumber</th><th scope="col">Biaya iklan</th><th scope="col">SO</th><th scope="col">Nominal</th><th scope="col">Biaya per SO</th><th scope="col">ROAS</th><th scope="col">Laba kotor</th><th scope="col">Laba setelah iklan</th></tr></thead>
              <tbody>
                {r.ads.rows.map((a) => (
                  <tr key={a.name}>
                    <th scope="row">{a.name}</th><td>{ntd(a.spend)}</td><td>{num(a.so)}</td><td>{ntd(a.nominal)}</td><td>{a.perSo === null ? '–' : ntd(a.perSo)}</td>
                    <td className={a.roas !== null && a.roas < 1 ? 'kbi-lp-down' : undefined}>{a.roas === null ? '–' : `${a.roas.toFixed(1)}×`}</td>
                    <td>{ntd(a.laba)}</td><td className={`b${a.after < 0 ? ' kbi-lp-down' : ' kbi-lp-up'}`}>{ntd(a.after)}</td>
                  </tr>
                ))}
              </tbody>
              {r.ads.rows.length > 1 && (
                <tfoot><tr><th scope="row">Total</th><td>{ntd(r.ads.total.spend)}</td><td>{num(r.ads.total.so)}</td><td>{ntd(r.ads.total.nominal)}</td><td>{r.ads.total.perSo === null ? '–' : ntd(r.ads.total.perSo)}</td><td>{r.ads.total.roas === null ? '–' : `${r.ads.total.roas.toFixed(1)}×`}</td><td>{ntd(r.ads.total.laba)}</td><td>{ntd(r.ads.total.after)}</td></tr></tfoot>
              )}
            </table>
          </div>
        ) : <div className="kbi-lp-card__empty">Tidak ada biaya iklan yang dicatat di periode ini.</div>}
      </Card>

      {promoRows.length > 0 && (
        <Card title="Hasil promo" note="SO di periode ini yang memakai promo. Buku per hari dihitung dari semua SO: sebelum promo (paling sedikit 14 hari) dibanding selama promo berjalan."
          aside={setTab ? <button type="button" className="kbi-lp-link" onClick={() => setTab('promo')}>Buka Promo</button> : undefined}>
          <div className="kbi-lp-scroll">
            <table className="kbi-lp-t num" style={{ minWidth: 720 }}>
              <thead><tr><th scope="col">Promo</th><th scope="col">SO</th><th scope="col">Penjualan</th><th scope="col">Diskon promo</th><th scope="col">Laba kotor</th><th scope="col">Buku per hari</th></tr></thead>
              <tbody>
                {promoRows.map((x) => (
                  <tr key={x.id}>
                    <th scope="row">{x.name}</th><td>{num(x.so)}</td><td className="b">{ntd(x.sales)}</td><td>−{ntd(x.discount)}</td><td className={x.profit < 0 ? 'kbi-lp-down' : undefined}>{ntd(x.profit)}</td>
                    <td>{!x.lift ? '–' : <><span className="kbi-lp-soft">{perDay(x.lift.before)} jadi </span><b className={x.lift.during > x.lift.before ? 'kbi-lp-up' : x.lift.during < x.lift.before ? 'kbi-lp-down' : undefined}>{perDay(x.lift.during)}</b></>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Card title="Batal, retur, dan diskon" note="Batal dan retur dari SO yang dipesan di periode ini. Potongan nominal = nominal SO yang diturunkan di Piutang Usaha.">
        <div className="kbi-lp-card__body">
          <div className="kbi-lp-tiles num">
            <div className="kbi-lp-tile" data-tone={r.loss.batal + r.loss.retur ? 'warn' : undefined}><span>Batal + retur</span><b>{num(r.loss.batal + r.loss.retur)} SO</b><small>{pct(r.loss.dipesan ? (r.loss.batal + r.loss.retur) / r.loss.dipesan : null, 1)} dari {num(r.loss.dipesan)} · {ntd(r.loss.lost)}</small></div>
            <div className="kbi-lp-tile"><span>Diskon diberikan</span><b>{ntd(r.loss.discount)}</b><small>{num(r.loss.discountSo)} SO</small></div>
            <div className="kbi-lp-tile" data-tone={r.loss.cut ? 'warn' : undefined}><span>Potongan nominal di Piutang</span><b>{ntd(r.loss.cut)}</b><small>{num(r.loss.cutSo)} SO</small></div>
            <div className="kbi-lp-tile"><span>Buku tertinggal</span><b>{num(r.loss.tertinggal)}</b><small>dipisah ke SO lain</small></div>
            <div className="kbi-lp-tile"><span>Buku refund</span><b>{num(r.loss.refund)}</b><small>{ntd(r.loss.refundValue)}</small></div>
          </div>
        </div>
        {r.loss.rows.length > 0 && (
          <div className="kbi-lp-scroll">
            <table className="kbi-lp-t num">
              <thead><tr><th scope="col">Channel</th><th scope="col">Dipesan</th><th scope="col">Batal</th><th scope="col">Retur</th><th scope="col">Rasio</th><th scope="col">Nominal hilang</th></tr></thead>
              <tbody>{r.loss.rows.map((l) => (
                <tr key={l.name}><th scope="row">{l.name}</th><td>{num(l.dipesan)}</td><td>{num(l.batal)}</td><td>{num(l.retur)}</td><td>{pct((l.batal + l.retur) / l.dipesan, 1)}</td><td>{ntd(l.nominal)}</td></tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="Buku terlaris" note="Nominal memakai harga buku sebelum diskon SO.">
        {r.books.length ? (
          <div className="kbi-lp-scroll">
            <table className="kbi-lp-t num">
              <thead><tr><th scope="col">Judul</th><th scope="col">Terjual</th><th scope="col">Porsi</th><th scope="col">Nominal</th><th scope="col">Laba kotor</th></tr></thead>
              <tbody>{r.books.map((b, i) => (
                <tr key={b.id}><th scope="row"><span className="kbi-lp-soft">{i + 1}.</span> {b.title}</th><td className="b">{num(b.qty)}</td><td><Share part={b.qty} whole={t.books} /></td><td>{ntd(b.nominal)}</td><td>{ntd(b.laba)}</td></tr>
              ))}</tbody>
            </table>
          </div>
        ) : <div className="kbi-lp-card__empty">Belum ada buku terjual.</div>}
      </Card>
    </>
  );
};
