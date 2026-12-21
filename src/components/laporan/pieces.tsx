// Potongan kecil menu Laporan: format angka, kartu angka, grafik batang, dan pembungkus kartu.
import React from 'react';
import { change } from '../../lib/report';

/** NT$ 12,345 (sen dibulatkan ke dolar) */
export const ntd = (cents: number): string => `${cents < 0 ? '−' : ''}NT$ ${Math.round(Math.abs(cents) / 100).toLocaleString('en-US')}`;
/** Ringkas untuk label grafik: 12.3k */
export const short = (cents: number): string => {
  const v = cents / 100, a = Math.abs(v);
  if (a >= 1_000_000) return `${(v / 1_000_000).toFixed(1).replace(/\.0$/, '')}jt`;
  if (a >= 1000) return `${(v / 1000).toFixed(a >= 10_000 ? 0 : 1).replace(/\.0$/, '')}rb`;
  return String(Math.round(v));
};
export const num = (n: number): string => n.toLocaleString('en-US');
export const pct = (x: number | null, digits = 0): string => (x === null || !Number.isFinite(x) ? '–' : `${(x * 100).toFixed(digits)}%`);
export const daysText = (d: number | null): string => (d === null ? '–' : d < 1 ? `${Math.round(d * 24)} jam` : `${d.toFixed(d < 10 ? 1 : 0).replace(/\.0$/, '')} hari`);
export const initials = (name: string): string => name.split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?';

/** "naik 12% (lalu NT$ 9,000)" */
export const Delta: React.FC<{ now: number; before: number; show: (v: number) => string; invert?: boolean }> = ({ now, before, show, invert }) => {
  const c = change(now, before);
  if (c === null) return <small className="kbi-lp-soft">{before === 0 && now === 0 ? 'Sama-sama kosong' : `Sebelumnya ${show(before)}`}</small>;
  const good = invert ? c <= 0 : c >= 0;
  return (
    <small className={Math.abs(c) < 0.005 ? 'kbi-lp-soft' : good ? 'kbi-lp-up' : 'kbi-lp-down'}>
      {Math.abs(c) < 0.005 ? 'Sama' : `${c > 0 ? 'Naik' : 'Turun'} ${pct(Math.abs(c))}`} <span className="kbi-lp-soft">(lalu {show(before)})</span>
    </small>
  );
};

export const Kpi: React.FC<{ label: string; value: string; sub?: React.ReactNode; main?: boolean; loss?: boolean }> = ({ label, value, sub, main, loss }) => (
  <div className="kbi-lp-kpi" data-main={main || undefined} data-loss={loss || undefined}>
    <span>{label}</span>
    <b className="num">{value}</b>
    {sub}
  </div>
);

export const Card: React.FC<{ title: string; note?: React.ReactNode; aside?: React.ReactNode; children: React.ReactNode; label?: string }> = ({ title, note, aside, children, label }) => (
  <section className="kbi-lp-card" aria-label={label || title}>
    <div className="kbi-lp-card__head">
      <h3>{title}</h3>
      {note && <p>{note}</p>}
      {aside}
    </div>
    {children}
  </section>
);

/** Batang sederhana; label angka hanya kalau kotaknya tidak terlalu banyak */
export const Bars: React.FC<{ points: { key: string; label: string; value: number; tip: string; today?: boolean }[]; show: (v: number) => string; label: string }> = ({ points, show, label }) => {
  const max = Math.max(1, ...points.map((p) => p.value));
  const labels = points.length <= 16;
  const step = points.length > 16 ? Math.ceil(points.length / 11) : 1;
  return (
    <>
      <div className="kbi-lp-bars" role="img" aria-label={label} style={{ gap: points.length > 20 ? 3 : 8 }}>
        {points.map((p) => (
          <div key={p.key} title={p.tip}>
            {labels && p.value > 0 && <span className="num">{show(p.value)}</span>}
            <i data-today={p.today || undefined} style={{ height: `${Math.max(p.value > 0 ? 2 : 0, (p.value / max) * 100 * 0.86)}%` }} />
          </div>
        ))}
      </div>
      <div className="kbi-lp-axis num" aria-hidden="true" style={{ gap: points.length > 20 ? 3 : 8 }}>
        {points.map((p, i) => <span key={p.key}>{i % step === 0 || i === points.length - 1 ? p.label : ''}</span>)}
      </div>
    </>
  );
};

/** Pilihan berupa deretan tombol */
export function Seg<T extends string>({ value, options, onChange, label, small }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string; small?: boolean }) {
  return (
    <div className={`kbi-lp-seg${small ? ' kbi-lp-seg--small' : ''}`} role="group" aria-label={label}>
      {options.map(([v, t]) => <button key={v} type="button" aria-pressed={v === value} onClick={() => onChange(v)}>{t}</button>)}
    </div>
  );
}

export function Toggle<T extends string>({ value, options, onChange, label, disabled }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string; disabled?: boolean }) {
  return (
    <div className="kbi-lp-toggle" role="group" aria-label={label}>
      <span>{label}</span>
      <div>{options.map(([v, t]) => <button key={v} type="button" aria-pressed={v === value} disabled={disabled} onClick={() => onChange(v)}>{t}</button>)}</div>
    </div>
  );
}

export const Share: React.FC<{ part: number; whole: number }> = ({ part, whole }) => (
  <span className="kbi-lp-share"><span aria-hidden="true"><i style={{ width: `${whole ? Math.max(0, Math.min(100, (part / whole) * 100)) : 0}%` }} /></span><span className="num">{pct(whole ? part / whole : null)}</span></span>
);
