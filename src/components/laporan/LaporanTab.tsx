// Menu Laporan: Ringkasan usaha (daily-report), Penjualan (report-sales-detail), Kegiatan user (report-user-activity).
// Id izin lama dipakai lagi sehingga pengaturan akses di Manajemen User tetap berlaku.
import React, { useRef, useState } from 'react';
import { Download, RotateCw } from 'lucide-react';
import { useAuth } from '../../lib/auth-context';
import type { PeriodPick } from '../../lib/report';
import { saveBook, type Sheet } from '../../lib/stock-export';
import '../sales/desktop/SalesDesktop.css';
import './Laporan.css';
import { ActivityReport } from './ActivityReport';
import { BusinessReport } from './BusinessReport';
import { startPick } from './PeriodBar';
import { SalesReport } from './SalesReport';
import { MONEY_COLLECTIONS, SALES_COLLECTIONS, STOCK_COLLECTIONS, useReportData } from './use-report-data';

export const LAPORAN_TABS = [
  ['daily-report', 'Ringkasan usaha'],
  ['report-sales-detail', 'Penjualan'],
  ['report-user-activity', 'Kegiatan user'],
] as const;
export type LaporanTabId = typeof LAPORAN_TABS[number][0];
export const isLaporanTab = (id: string): id is LaporanTabId => LAPORAN_TABS.some(([k]) => k === id);

const NEEDS = {
  'daily-report': [SALES_COLLECTIONS, MONEY_COLLECTIONS, STOCK_COLLECTIONS],
  'report-sales-detail': [SALES_COLLECTIONS],
  'report-user-activity': [],
} as const;

type Exporter = () => { file: string; sheets: Omit<Sheet, 'file'>[] };

export const LaporanTab: React.FC<{ tab: LaporanTabId; setTab: (t: string) => void; hasPerm: (k: string) => boolean }> = ({ tab, setTab, hasPerm }) => {
  const { profile } = useAuth();
  const [pick, setPick] = useState<PeriodPick>(startPick);
  const exportRef = useRef<Exporter | null>(null);
  const [saving, setSaving] = useState(false);
  const { data, state, busy, refresh } = useReportData(NEEDS[tab]);
  const tabs = LAPORAN_TABS.filter(([k]) => hasPerm(k));
  const usesData = tab !== 'report-user-activity';

  const download = async () => {
    const make = exportRef.current;
    if (!make) return;
    setSaving(true);
    try { const { file, sheets } = make(); await saveBook(file, sheets); } catch (e: any) { alert(`Excel gagal dibuat: ${e.message || e}`); } finally { setSaving(false); }
  };

  return (
    <div className="kbi-sd-theme kbi-lp">
      <header className="kbi-lp-head">
        <h1>Laporan</h1>
        {tabs.length > 1 && (
          <nav className="kbi-lp-seg" aria-label="Jenis laporan">
            {tabs.map(([k, t]) => <button key={k} type="button" aria-pressed={k === tab} onClick={() => setTab(k)}>{t}</button>)}
          </nav>
        )}
        <div className="kbi-lp-head__end">
          {usesData && <button type="button" className="kbi-lp-btn kbi-lp-btn--icon" aria-label="Muat ulang data" title="Muat ulang data" disabled={busy || state !== 'ready'} onClick={() => void refresh()}><RotateCw size={16} className={busy ? 'animate-spin' : undefined} /></button>}
          <button type="button" className="kbi-lp-btn" disabled={saving || (usesData && state !== 'ready')} onClick={() => void download()}><Download size={16} />{saving ? 'Membuat…' : 'Unduh Excel'}</button>
        </div>
      </header>

      {tab === 'report-user-activity' ? <ActivityReport setTab={setTab} exportRef={exportRef} />
        : state === 'error' ? (
          <div className="kbi-lp-loading"><div style={{ textAlign: 'center' }}><p>Data laporan gagal dimuat.</p><button type="button" className="kbi-lp-btn" onClick={() => void refresh()}>Coba lagi</button></div></div>
        ) : state !== 'ready' ? <div className="kbi-lp-loading">Memuat data laporan…</div>
        : tab === 'daily-report' ? <BusinessReport data={data} pick={pick} setPick={setPick} setTab={setTab} exportRef={exportRef} />
        : <SalesReport data={data} pick={pick} setPick={setPick} isOwner={profile?.role === 'owner'} setTab={setTab} exportRef={exportRef} />}
    </div>
  );
};

export default LaporanTab;
