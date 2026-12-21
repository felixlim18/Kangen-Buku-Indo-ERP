// Laporan > Ringkasan usaha: laba dari jurnal (sama dengan Laba Rugi), uang masuk vs laba, beban terbesar,
// kegiatan barang, kecepatan proses SO dan PO, dan buku yang tidak laku.
import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { getAllBooksStockData } from '../../lib/inventory-utils';
import {
  cashOf, goodsOf, periodOf, plOf, poSpeedOf, slowOf, soSpeedOf, STUCK, stuckOf, type PeriodPick, type StuckKind,
} from '../../lib/report';
import { soldCounts, stockRows } from '../../lib/stock-list';
import type { Sheet } from '../../lib/stock-export';
import { PeriodBar, todayKey } from './PeriodBar';
import { Card, Delta, Kpi, daysText, ntd, num, pct } from './pieces';
import type { ReportData } from './use-report-data';

interface Props {
  data: ReportData;
  pick: PeriodPick;
  setPick: (p: PeriodPick) => void;
  setTab?: (t: string) => void;
  exportRef: React.MutableRefObject<(() => { file: string; sheets: Omit<Sheet, 'file'>[] }) | null>;
}

export const BusinessReport: React.FC<Props> = ({ data, pick, setPick, setTab, exportRef }) => {
  const [openTable, setOpenTable] = useState(false);
  const today = todayKey();

  const r = useMemo(() => {
    const p = periodOf(pick, today);
    const pl = plOf(data.journalEntries, data.coa, p.cur, p.byMonth);
    const prevPl = plOf(data.journalEntries, data.coa, p.prev, true);
    const now = Date.now();
    const rows = stockRows(
      getAllBooksStockData(data.catalog, data.inventory, data.inventoryLedger, data.purchaseOrders, data.salesOrders, data.damagedStock),
      data.inventory, soldCounts(data.salesOrders),
    );
    return {
      p, pl, prev: prevPl.total,
      cash: cashOf(data.salesOrders, p.cur),
      goods: goodsOf(data.purchaseOrders, data.salesOrders, p.cur),
      soSpeed: soSpeedOf(data.salesOrders, p.cur),
      stuck: stuckOf(data.salesOrders, now),
      poSpeed: poSpeedOf(data.purchaseOrders, p.cur),
      slow: slowOf(rows, data.salesOrders, data.inventoryLedger, now),
    };
  }, [data, pick, today]);

  const { p, pl, prev } = r;
  const T = pl.total;
  const income = T.pendapatan + T.lain, prevIncome = prev.pendapatan + prev.lain;
  const costTotal = pl.costs.reduce((n, c) => n + c.cents, 0);
  const top = pl.costs.slice(0, 7), rest = pl.costs.slice(7).reduce((n, c) => n + c.cents, 0);
  const stuckBy = (k: StuckKind) => r.stuck.filter((s) => s.kind === k);

  exportRef.current = () => ({
    file: `Laporan Ringkasan Usaha ${p.cur.from} sd ${p.cur.to}`,
    sheets: [
      { title: 'Laba', head: ['Tanggal', 'Pendapatan', 'Pendapatan lain', 'Modal buku terjual', 'Beban operasional', 'Laba bersih'],
        rows: [...pl.points.map((x) => [x.key, x.pendapatan / 100, x.lain / 100, x.hpp / 100, x.beban / 100, x.laba / 100]), ['Total', T.pendapatan / 100, T.lain / 100, T.hpp / 100, T.beban / 100, T.laba / 100]] },
      { title: 'Beban', head: ['Akun', 'Nama', 'NT$'], rows: pl.costs.map((c) => [c.code, c.name, c.cents / 100]) },
      { title: 'Uang masuk', head: ['Angka', 'NT$'], rows: [['Penjualan selesai', r.cash.nominal / 100], ['Sudah masuk', r.cash.masuk / 100], ['Masih di piutang', r.cash.piutang / 100], ['Dihapus (tidak dibayar)', r.cash.off / 100]] },
      { title: 'Lama PO', head: ['Penjual', 'PO', 'Beli sampai dikirim (hari)', 'Dikirim sampai gudang', 'Gudang sampai Taiwan', 'Total'],
        rows: r.poSpeed.rows.map((x) => [x.name, x.n, x.toShip ?? '', x.toWarehouse ?? '', x.toTaiwan ?? '', x.total ?? '']) },
      { title: 'SO tertahan', head: ['SO', 'Pembeli', 'Keadaan', 'Hari'], rows: r.stuck.map((s) => [s.code, s.name, STUCK[s.kind].label, s.days]) },
      { title: 'Buku tidak laku', head: ['Judul', 'Di gudang', 'Modal per buku', 'Modal tertahan', 'Hari tidak laku'], rows: r.slow.top.map((s) => [s.title, s.gudang, s.modal / 100, s.value / 100, Number.isFinite(s.idle) ? s.idle : 'lama']) },
    ],
  });

  const max = Math.max(1, ...pl.points.map((x) => Math.max(x.pendapatan + x.lain, x.hpp + x.beban)));
  const minLoss = Math.max(0, ...pl.points.map((x) => -x.laba));
  const upShare = minLoss ? 0.82 : 1;
  const lossOk = T.laba >= 0;

  return (
    <>
      <PeriodBar pick={pick} setPick={setPick} />

      <div className="kbi-lp-title">
        <h2>{p.title}</h2>
        <span>{p.prevText}</span>
        <small>Dari jurnal, sama dengan Laba Rugi. Pendapatan masuk saat order selesai.</small>
      </div>

      <div className="kbi-lp-kpis">
        <Kpi label="Pendapatan" value={ntd(income)} sub={<Delta now={income} before={prevIncome} show={ntd} />} />
        <Kpi label="Modal buku terjual" value={ntd(T.hpp)} sub={<Delta now={T.hpp} before={prev.hpp} show={ntd} invert />} />
        <Kpi label="Beban operasional" value={ntd(T.beban)} sub={<Delta now={T.beban} before={prev.beban} show={ntd} invert />} />
        <Kpi main loss={!lossOk} label={`Laba bersih · margin ${pct(income ? T.laba / income : null)}`} value={ntd(T.laba)} sub={<Delta now={T.laba} before={prev.laba} show={ntd} />} />
      </div>

      <Card title={`Pendapatan dan biaya per ${p.byMonth ? 'bulan' : 'hari'}`}
        note="Biaya bulanan seperti gaji atau penyusutan biasanya dicatat di satu tanggal, jadi hari itu terlihat rugi."
        aside={<span className="kbi-lp-soft" style={{ display: 'flex', gap: 14, fontSize: 12.5 }}>
          <span className="kbi-lp-key"><i style={{ background: 'var(--sd-solid)' }} />Pendapatan</span>
          <span className="kbi-lp-key"><i style={{ background: '#e9a23b' }} />Modal + beban</span>
          <span className="kbi-lp-key"><i style={{ background: 'var(--sd-red)' }} />Rugi</span>
        </span>}>
        <div className="kbi-lp-card__body">
          <div className="kbi-lp-pl" role="img" aria-label={`Pendapatan ${ntd(income)}, modal dan beban ${ntd(T.hpp + T.beban)}, laba ${ntd(T.laba)}`} style={{ gap: pl.points.length > 20 ? 2 : 8 }}>
            {pl.points.map((x) => (
              <div key={x.key} title={`${x.key}\nPendapatan ${ntd(x.pendapatan + x.lain)}\nModal buku ${ntd(x.hpp)}\nBeban ${ntd(x.beban)}\nLaba ${ntd(x.laba)}`}>
                <div className="kbi-lp-pl__up" style={{ height: `${upShare * 100}%` }}>
                  <i data-k="in" style={{ height: `${(Math.max(0, x.pendapatan + x.lain) / max) * 100}%` }} />
                  <i data-k="out" style={{ height: `${(Math.max(0, x.hpp + x.beban) / max) * 100}%` }} />
                </div>
                {minLoss > 0 && (
                  <div className="kbi-lp-pl__down" style={{ height: `${(1 - upShare) * 100}%` }}>
                    {x.laba < 0 && <i style={{ height: `${(-x.laba / minLoss) * 100}%` }} />}
                  </div>
                )}
              </div>
            ))}
          </div>
          <div className="kbi-lp-axis num" aria-hidden="true" style={{ gap: pl.points.length > 20 ? 2 : 8 }}>
            {pl.points.map((x, i) => <span key={x.key}>{pl.points.length <= 16 || i % Math.ceil(pl.points.length / 11) === 0 ? x.label : ''}</span>)}
          </div>
        </div>
        <div className="kbi-lp-card__note">
          <button type="button" className="kbi-lp-link" aria-expanded={openTable} onClick={() => setOpenTable(!openTable)}>
            {openTable ? <ChevronUp size={14} style={{ verticalAlign: -2 }} /> : <ChevronDown size={14} style={{ verticalAlign: -2 }} />} {openTable ? 'Tutup tabel' : `Lihat tabel per ${p.byMonth ? 'bulan' : 'hari'}`}
          </button>
        </div>
        {openTable && (
          <div className="kbi-lp-scroll">
            <table className="kbi-lp-t num">
              <thead><tr><th scope="col">{p.byMonth ? 'Bulan' : 'Tanggal'}</th><th scope="col">Pendapatan</th><th scope="col">Modal buku</th><th scope="col">Beban operasional</th><th scope="col">Laba bersih</th><th scope="col">Margin</th></tr></thead>
              <tbody>{pl.points.filter((x) => x.pendapatan || x.lain || x.hpp || x.beban).map((x) => (
                <tr key={x.key}><th scope="row">{x.key}</th><td>{ntd(x.pendapatan + x.lain)}</td><td>{ntd(x.hpp)}</td><td>{ntd(x.beban)}</td>
                  <td className={`b${x.laba < 0 ? ' kbi-lp-down' : ''}`}>{ntd(x.laba)}</td><td>{pct(x.pendapatan + x.lain ? x.laba / (x.pendapatan + x.lain) : null)}</td></tr>
              ))}</tbody>
              <tfoot><tr><th scope="row">Total</th><td>{ntd(income)}</td><td>{ntd(T.hpp)}</td><td>{ntd(T.beban)}</td><td>{ntd(T.laba)}</td><td>{pct(income ? T.laba / income : null)}</td></tr></tfoot>
            </table>
          </div>
        )}
      </Card>

      <Card title="Laba vs uang masuk" note="SO yang selesai di periode ini: berapa yang sudah jadi uang dan berapa yang masih ditunggu di Piutang Usaha."
        aside={setTab ? <button type="button" className="kbi-lp-link" onClick={() => setTab('piutang')}>Buka Piutang</button> : undefined}>
        <div className="kbi-lp-card__body">
          {r.cash.nominal > 0 && (
            <div className="kbi-lp-flow" role="img" aria-label={`Sudah masuk ${pct(r.cash.masuk / r.cash.nominal)}, masih di piutang ${pct(r.cash.piutang / r.cash.nominal)}`}>
              <i style={{ width: `${(r.cash.masuk / r.cash.nominal) * 100}%` }} />
              <i style={{ width: `${(r.cash.piutang / r.cash.nominal) * 100}%` }} />
              <i style={{ width: `${(r.cash.off / r.cash.nominal) * 100}%` }} />
            </div>
          )}
          <div className="kbi-lp-tiles num">
            <div className="kbi-lp-tile"><span>Laba bersih (jurnal)</span><b className={T.laba < 0 ? 'kbi-lp-down' : undefined}>{ntd(T.laba)}</b><small>{p.title}</small></div>
            <div className="kbi-lp-tile"><span>Penjualan selesai</span><b>{ntd(r.cash.nominal)}</b><small>{num(r.cash.so)} SO</small></div>
            <div className="kbi-lp-tile"><span>Sudah masuk</span><b className="kbi-lp-up">{ntd(r.cash.masuk)}</b><small>{pct(r.cash.nominal ? r.cash.masuk / r.cash.nominal : null)}</small></div>
            <div className="kbi-lp-tile" data-tone={r.cash.piutang ? 'warn' : undefined}><span>Masih di piutang</span><b>{ntd(r.cash.piutang)}</b><small>{num(r.cash.piutangSo)} SO belum lunas</small></div>
            {r.cash.off > 0 && <div className="kbi-lp-tile"><span>Dihapus, tidak dibayar</span><b className="kbi-lp-down">{ntd(r.cash.off)}</b></div>}
          </div>
        </div>
      </Card>

      <div className="kbi-lp-grid2">
        <Card title="Beban terbesar" note="Termasuk modal buku terjual.">
          {top.length ? (
            <table className="kbi-lp-t num">
              <thead><tr><th scope="col">Akun</th><th scope="col">NT$</th><th scope="col">Porsi</th></tr></thead>
              <tbody>
                {top.map((c) => <tr key={c.code}><th scope="row">{c.name} <span className="kbi-lp-soft">{c.code}</span></th><td className="b">{ntd(c.cents)}</td><td>{pct(costTotal ? c.cents / costTotal : null)}</td></tr>)}
                {rest !== 0 && <tr><th scope="row" className="kbi-lp-soft">Beban lainnya ({pl.costs.length - 7} akun)</th><td>{ntd(rest)}</td><td>{pct(costTotal ? rest / costTotal : null)}</td></tr>}
              </tbody>
              <tfoot><tr><th scope="row">Total</th><td>{ntd(costTotal)}</td><td /></tr></tfoot>
            </table>
          ) : <div className="kbi-lp-card__empty">Belum ada beban di periode ini.</div>}
        </Card>

        <Card title="Kegiatan barang" note="Pembelian PO masuk ke persediaan, bukan beban. Baru jadi modal buku saat bukunya terjual.">
          <div className="kbi-lp-card__body">
            <div className="kbi-lp-tiles num">
              <div className="kbi-lp-tile"><span>PO dibuat</span><b>{num(r.goods.poMade)}</b></div>
              <div className="kbi-lp-tile"><span>Nilai pembelian</span><b>{ntd(r.goods.poValue)}</b></div>
              <div className="kbi-lp-tile"><span>Buku diterima</span><b>{num(r.goods.received)}</b></div>
              <div className="kbi-lp-tile"><span>SO selesai</span><b>{num(r.goods.soDone)}</b></div>
            </div>
          </div>
        </Card>
      </div>

      <Card title="Kecepatan proses" note="Median: separuh order lebih cepat dari angka ini. SO dari yang selesai di periode ini; PO dari yang pertama kali diterima di Taiwan di periode ini.">
        <div className="kbi-lp-card__body">
          <div className="kbi-lp-tiles num">
            <div className="kbi-lp-tile"><span>SO: dipesan → dikirim</span><b>{daysText(r.soSpeed.toShip)}</b><small>{num(r.soSpeed.n)} SO selesai</small></div>
            <div className="kbi-lp-tile"><span>SO: dikirim → selesai</span><b>{daysText(r.soSpeed.toDone)}</b></div>
            <div className="kbi-lp-tile"><span>SO: dipesan → selesai</span><b>{daysText(r.soSpeed.total)}</b></div>
            <div className="kbi-lp-tile"><span>PO: dibeli → diterima di Taiwan</span><b>{daysText(r.poSpeed.total.total)}</b><small>{num(r.poSpeed.total.n)} PO</small></div>
          </div>
        </div>
        {r.poSpeed.rows.length > 0 && (
          <div className="kbi-lp-scroll">
            <table className="kbi-lp-t num" style={{ minWidth: 680 }}>
              <thead><tr><th scope="col">Penjual / platform</th><th scope="col">PO</th><th scope="col">Dibeli → dikirim</th><th scope="col">Dikirim → gudang</th><th scope="col">Gudang → Taiwan</th><th scope="col">Total</th></tr></thead>
              <tbody>{r.poSpeed.rows.map((x) => (
                <tr key={x.name}><th scope="row">{x.name}</th><td>{num(x.n)}</td><td>{daysText(x.toShip)}</td><td>{daysText(x.toWarehouse)}</td><td>{daysText(x.toTaiwan)}</td><td className="b">{daysText(x.total)}</td></tr>
              ))}</tbody>
            </table>
          </div>
        )}
        <div className="kbi-lp-card__head" style={{ borderTop: '1px solid var(--sd-rule)' }}>
          <h3>SO tertahan sekarang</h3>
          <p>Belum dikemas lebih dari {STUCK.belum.days} hari, dikemas tapi belum dikirim lebih dari {STUCK.kemas.days} hari, atau dikirim tapi belum selesai lebih dari {STUCK.jalan.days} hari.</p>
          {setTab && r.stuck.length > 0 && <button type="button" className="kbi-lp-link" onClick={() => setTab('sales')}>Buka Sales Orders</button>}
        </div>
        {r.stuck.length ? (
          <div className="kbi-lp-card__body">
            <div className="kbi-lp-tiles num" style={{ marginBottom: 12 }}>
              {(Object.keys(STUCK) as StuckKind[]).map((k) => (
                <div key={k} className="kbi-lp-tile" data-tone={stuckBy(k).length ? 'warn' : undefined}><span>{STUCK[k].label}</span><b>{num(stuckBy(k).length)} SO</b>
                  <small>{stuckBy(k).length ? `paling lama ${stuckBy(k)[0].days} hari` : 'tidak ada'}</small></div>
              ))}
            </div>
            <table className="kbi-lp-t num">
              <thead><tr><th scope="col">SO</th><th scope="col" className="l">Pembeli</th><th scope="col" className="l">Keadaan</th><th scope="col">Sudah</th></tr></thead>
              <tbody>{r.stuck.slice(0, 10).map((s) => (
                <tr key={s.id}><th scope="row" className="b">{s.code}</th><td className="l">{s.name}</td><td className="l">{STUCK[s.kind].label}</td><td className="b">{s.days} hari</td></tr>
              ))}</tbody>
            </table>
            {r.stuck.length > 10 && <div className="kbi-lp-card__note" style={{ paddingLeft: 0 }}>dan {r.stuck.length - 10} SO lagi (lengkapnya ada di Unduh Excel).</div>}
          </div>
        ) : <div className="kbi-lp-card__empty">Tidak ada SO yang tertahan. Bagus.</div>}
      </Card>

      <Card title="Buku tidak laku" note="Buku yang masih ada di gudang tapi tidak terjual 60 hari atau lebih. Dihitung dari penjualan terakhir, atau dari pertama kali masuk kalau belum pernah laku."
        aside={setTab ? <button type="button" className="kbi-lp-link" onClick={() => setTab('inventory')}>Buka Stok & Value</button> : undefined}>
        <div className="kbi-lp-card__body">
          <div className="kbi-lp-tiles num">
            <div className="kbi-lp-tile" data-tone={r.slow.b60.n ? 'warn' : undefined}><span>60–89 hari</span><b>{num(r.slow.b60.n)} judul</b><small>{num(r.slow.b60.pcs)} buku · modal {ntd(r.slow.b60.value)}</small></div>
            <div className="kbi-lp-tile" data-tone={r.slow.b90.n ? 'warn' : undefined}><span>90 hari atau lebih</span><b>{num(r.slow.b90.n)} judul</b><small>{num(r.slow.b90.pcs)} buku · modal {ntd(r.slow.b90.value)}</small></div>
            <div className="kbi-lp-tile"><span>Modal tertahan</span><b>{ntd(r.slow.b60.value + r.slow.b90.value)}</b><small>harga modal rata-rata</small></div>
          </div>
        </div>
        {r.slow.top.length > 0 && (
          <div className="kbi-lp-scroll">
            <table className="kbi-lp-t num">
              <thead><tr><th scope="col">Judul (modal tertahan terbesar)</th><th scope="col">Di gudang</th><th scope="col">Modal tertahan</th><th scope="col">Tidak laku</th></tr></thead>
              <tbody>{r.slow.top.map((s) => (
                <tr key={s.id}><th scope="row">{s.title}</th><td>{num(s.gudang)}</td><td className="b">{ntd(s.value)}</td>
                  <td>{Number.isFinite(s.idle) ? `${s.idle} hari` : 'lebih dari setahun'}{s.never ? <span className="kbi-lp-soft"> · belum pernah laku</span> : ''}</td></tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
};
