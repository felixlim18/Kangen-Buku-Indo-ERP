// Dipakai bersama oleh keempat halaman Accounting Suite: data, tombol antar halaman, dan langkah bulan.
import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { AccountingTab, Books } from '../../lib/accounting';
import type { CardBook } from '../../lib/card';
import type { Debt } from '../../lib/debts';
import { Page, type Desk } from '../expenses/shared';
import './Accounting.css';

export interface Ledger {
  b: Books; loans: any[]; debts: Debt[]; card: CardBook; now: string;
  /** Saldo kas menurut pembukuan: sen NT$ dan Rupiah utuh */
  cash: { ntd: number; idr: number };
  closed: string[];
}
export interface ScreenProps {
  desk: Desk;
  /** null = masih dimuat */
  led: Ledger | null;
  tab: AccountingTab;
  setTab: (tab: string) => void;
  can: (tab: string) => boolean;
}
export const TABS: [AccountingTab, string, string][] = [['laporan', 'Laporan Keuangan', 'Laporan'], ['modal', 'Modal', 'Modal'], ['utang', 'Utang', 'Utang'], ['gaji', 'Gaji', 'Gaji']];

export const Screen: React.FC<{ title: string; sub: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode } & Pick<ScreenProps, 'tab' | 'setTab' | 'can' | 'desk'>> = ({ title, sub, actions, tab, setTab, can, desk, children }) => (
  <Page
    title={title} sub={sub} actions={actions} mobile={desk.mobile}
    nav={(
      <nav className="kbi-ex-tabs" aria-label="Accounting Suite">
        {TABS.filter(([k]) => can(k)).map(([k, , short]) => <button key={k} type="button" aria-current={k === tab ? 'page' : undefined} onClick={() => setTab(k)}>{short}</button>)}
      </nav>
    )}
  >{children}</Page>
);

export const Stepper: React.FC<{ label: string; unit: string; value: string; options: [string, string][]; onChange: (v: string) => void }> = ({ label, unit, value, options, onChange }) => {
  const i = options.findIndex(([v]) => v === value);
  return (
    <div className="kbi-ac-step">
      <button type="button" aria-label={`${unit} sebelumnya`} disabled={i >= options.length - 1} onClick={() => onChange(options[i + 1][0])}><ChevronLeft size={18} /></button>
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>{options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
      <button type="button" aria-label={`${unit} berikutnya`} disabled={i <= 0} onClick={() => onChange(options[i - 1][0])}><ChevronRight size={18} /></button>
    </div>
  );
};
