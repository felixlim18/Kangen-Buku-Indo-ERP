// Dipakai bersama oleh Bagan Akun, Jurnal Umum, dan Tutup Periode.
import React from 'react';
import { Search, X } from 'lucide-react';
import { accountName, type Books, type Entry } from '../../lib/accounting';
import type { DoubleEntryTab, Source } from '../../lib/double-entry';
import type { Who } from '../../lib/double-entry-posting';
import { MIN } from '../../lib/expense-list';
import { Page, type Desk } from '../expenses/shared';
import '../accounting/Accounting.css';
import './DoubleEntry.css';

export interface Ledger { b: Books; journals: any[]; closings: any[]; closed: string[]; noAds: string[]; now: string; who: Who; owner: boolean }
/** Titipan dari halaman lain di menu ini: bulan, akun, atau pencarian yang langsung dibuka */
export interface Jump { ym?: string; code?: string; q?: string }
export interface ScreenProps {
  desk: Desk;
  /** null = masih dimuat */
  led: Ledger | null;
  jump: Jump;
  can: (tab: string) => boolean;
  open: (tab: string, jump?: Jump) => void;
}
export const TABS: [DoubleEntryTab, string][] = [['coa', 'Bagan Akun'], ['journal', 'Jurnal'], ['closing', 'Tutup Periode']];

export const Screen: React.FC<{ tab: DoubleEntryTab; title: string; sub: React.ReactNode; actions?: React.ReactNode; back?: React.ReactNode; children: React.ReactNode } & Pick<ScreenProps, 'can' | 'open' | 'desk'>> = ({ tab, title, sub, actions, back, can, open, desk, children }) => (
  <Page
    title={title} sub={sub} actions={actions} mobile={desk.mobile}
    nav={back || (
      <nav className="kbi-ex-tabs" aria-label="Double Entry">
        {TABS.filter(([k]) => can(k)).map(([k, t]) => <button key={k} type="button" aria-current={k === tab ? 'page' : undefined} onClick={() => open(k)}>{t}</button>)}
      </nav>
    )}
  >{children}</Page>
);

/** Bulat, tanpa NT$: untuk daftar saldo */
export const plain = (cents: number): string => { const v = Math.round(Math.abs(cents) / 100); return `${cents < 0 && v ? MIN : ''}${v.toLocaleString('en-US')}`; };
/** Sen hanya ditulis kalau ada */
export const money = (cents: number): string => `${Math.round(cents) < 0 ? MIN : ''}${(Math.abs(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: Math.round(cents) % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
/** Selalu dua angka sen, supaya kolom debit dan kredit lurus */
export const exact = (cents: number): string => (Math.abs(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const signed = (cents: number): string => (cents < 0 ? money(cents) : `+${money(cents)}`);

export const Find: React.FC<{ alone?: boolean; label: string; hint: string; value: string; onChange: (v: string) => void }> = ({ alone, label, hint, value, onChange }) => (
  <div className={`kbi-sd-search ${alone ? 'kbi-de-find' : ''}`} data-on={!!value || undefined}>
    <Search size={17} aria-hidden="true" />
    <input type="text" aria-label={label} placeholder={hint} value={value} onChange={(e) => onChange(e.target.value)} />
    {value && <button type="button" className="kbi-sd-ghost" aria-label="Hapus pencarian" onClick={() => onChange('')}><X size={16} /></button>}
  </div>
);
export function Pills<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return <div className="kbi-de-pills" role="group" aria-label={label}>{options.map(([k, t]) => <button key={k} type="button" aria-pressed={value === k} onClick={() => onChange(k)}>{t}</button>)}</div>;
}

/** Debit dulu, lalu kredit menjorok ke dalam */
export const linesOf = (b: Books, e: Entry) => e.lines.map((l) => ({ code: l.code, name: accountName(b, l.code), debit: Math.max(0, l.net), credit: Math.max(0, -l.net) })).sort((x, y) => Number(!!x.credit) - Number(!!y.credit));
/** Pindah ke menu asal jurnal; kode order atau PO-nya langsung dicari di sana */
export const leave = (s: Source, open: ScreenProps['open']): void => { if (!s.go) return; if (s.go.hint) localStorage.setItem(...s.go.hint); open(s.go.tab); };
