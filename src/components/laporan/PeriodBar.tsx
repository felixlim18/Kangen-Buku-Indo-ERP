// Pilihan periode bersama untuk Penjualan dan Ringkasan usaha: hari ini, per bulan, rentang tanggal, atau 12 bulan.
import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { addDays, dayKey, monthName, shiftMonth, type Basis, type Mode, type PeriodPick, type Scope } from '../../lib/report';
import { Seg, Toggle } from './pieces';

export const FIRST_MONTH = '2025-01';
export const todayKey = () => dayKey(Date.now());
export const startPick = (): PeriodPick => {
  const t = todayKey();
  return { mode: 'bulan', month: t.slice(0, 7), from: `${t.slice(0, 7)}-01`, to: t, year: Number(t.slice(0, 4)) };
};

/** Pilihan cepat rentang tanggal */
const presets = (today: string): [string, string, string][] => {
  const m = today.slice(0, 7), pm = shiftMonth(m, -1);
  return [
    ['7 hari', addDays(today, -6), today],
    ['30 hari', addDays(today, -29), today],
    ['Bulan lalu', `${pm}-01`, addDays(`${m}-01`, -1)],
    ['3 bulan', addDays(today, -89), today],
    ['Tahun ini', `${today.slice(0, 4)}-01-01`, today],
  ];
};

interface Props {
  pick: PeriodPick;
  setPick: (p: PeriodPick) => void;
  basis?: Basis;
  setBasis?: (b: Basis) => void;
  scope?: Scope;
  setScope?: (s: Scope) => void;
}

export const PeriodBar: React.FC<Props> = ({ pick, setPick, basis, setBasis, scope, setScope }) => {
  const today = todayKey(), thisMonth = today.slice(0, 7);
  const months: string[] = [];
  for (let m = thisMonth; m >= FIRST_MONTH; m = shiftMonth(m, -1)) months.push(m);
  const years = [...new Set(months.map((m) => Number(m.slice(0, 4))))];
  const set = (x: Partial<PeriodPick>) => setPick({ ...pick, ...x });

  return (
    <section className="kbi-lp-period" aria-label="Periode">
      <Seg<Mode> label="Cara memilih periode" value={pick.mode} onChange={(mode) => set({ mode })}
        options={[['hari', 'Hari ini'], ['bulan', 'Per bulan'], ['rentang', 'Rentang tanggal'], ['tahun', '12 bulan']]} />

      {pick.mode === 'bulan' && (
        <div className="kbi-lp-period__pick">
          <button type="button" className="kbi-lp-btn kbi-lp-btn--icon" aria-label="Bulan sebelumnya" disabled={pick.month <= FIRST_MONTH} onClick={() => set({ month: shiftMonth(pick.month, -1) })}><ChevronLeft size={16} /></button>
          <label htmlFor="lp-bulan" className="vh">Bulan</label>
          <select id="lp-bulan" className="kbi-lp-field" value={pick.month} onChange={(e) => set({ month: e.target.value })}>
            {months.map((m) => <option key={m} value={m}>{monthName(m)}</option>)}
          </select>
          <button type="button" className="kbi-lp-btn kbi-lp-btn--icon" aria-label="Bulan berikutnya" disabled={pick.month >= thisMonth} onClick={() => set({ month: shiftMonth(pick.month, 1) })}><ChevronRight size={16} /></button>
          {pick.month !== thisMonth && <button type="button" className="kbi-lp-link" style={{ padding: '0 8px' }} onClick={() => set({ month: thisMonth })}>Bulan ini</button>}
        </div>
      )}

      {pick.mode === 'rentang' && (
        <div className="kbi-lp-period__pick">
          <label htmlFor="lp-dari">Dari</label>
          <input id="lp-dari" type="date" className="kbi-lp-field" min={`${FIRST_MONTH}-01`} max={today} value={pick.from} onChange={(e) => e.target.value && set({ from: e.target.value })} />
          <label htmlFor="lp-sampai">sampai</label>
          <input id="lp-sampai" type="date" className="kbi-lp-field" min={`${FIRST_MONTH}-01`} max={today} value={pick.to} onChange={(e) => e.target.value && set({ to: e.target.value })} />
          <div role="group" aria-label="Pilihan cepat" style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {presets(today).map(([t, from, to]) => (
              <button key={t} type="button" className="kbi-lp-chip" aria-pressed={pick.from === from && pick.to === to} onClick={() => set({ from, to })}>{t}</button>
            ))}
          </div>
        </div>
      )}

      {pick.mode === 'tahun' && (
        <div className="kbi-lp-period__pick">
          <label htmlFor="lp-tahun" className="vh">Tahun</label>
          <select id="lp-tahun" className="kbi-lp-field" value={pick.year} onChange={(e) => set({ year: Number(e.target.value) })}>
            {years.map((y) => <option key={y} value={y}>Januari – Desember {y}</option>)}
          </select>
        </div>
      )}

      {(setBasis || setScope) && (
        <div className="kbi-lp-period__opts">
          {setBasis && basis && <Toggle<Basis> label="Dasar tanggal" value={basis} onChange={setBasis} options={[['order', 'Tanggal order'], ['selesai', 'Tanggal selesai']]} />}
          {setScope && scope && (
            <Toggle<Scope> label="Yang dihitung" value={basis === 'selesai' ? 'selesai' : scope} onChange={setScope} disabled={basis === 'selesai'}
              options={[['selesai', 'Selesai'], ['semua', 'Selesai + berjalan']]} />
          )}
        </div>
      )}
    </section>
  );
};
