// Potongan kecil menu Laporan: format angka, kartu angka, grafik batang, dan pembungkus kartu.
import React, { useLayoutEffect, useRef } from 'react';
import { change } from '../../lib/report';

/** NT$ 12,345 (sen dibulatkan ke dolar) */
export const ntd = (cents: number): string => `${cents < 0 ? '−' : ''}NT$ ${Math.round(Math.abs(cents) / 100).toLocaleString('en-US')}`;
/** 12,345 tanpa "NT$", untuk angka di grafik; kosong kalau 0 */
export const bare = (cents: number): string => (Math.round(cents / 100) ? ntd(cents).replace('NT$ ', '') : '');
/** Ringkas untuk kolom sempit: 12rb */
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

/** Pembungkus grafik: kalau lebih lebar dari layar bisa digeser ke samping, mulai dari tanggal terbaru */
export const ChartScroll: React.FC<{ label: string; minWidth: number; watch: unknown; children: React.ReactNode }> = ({ label, minWidth, watch, children }) => {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (ref.current) ref.current.scrollLeft = ref.current.scrollWidth; }, [watch]);
  return <div className="kbi-lp-plwrap" ref={ref} tabIndex={0} role="group" aria-label={label}><div style={{ minWidth }}>{children}</div></div>;
};

/** Batang sederhana dengan angka di atasnya; angka tegak kalau batangnya banyak dan angkanya panjang */
export const Bars: React.FC<{ points: { key: string; label: string; value: number; tip: string; today?: boolean }[]; show: (v: number) => string; label: string }> = ({ points, show, label }) => {
  const n = points.length;
  const max = Math.max(1, ...points.map((p) => p.value));
  const texts = points.map((p) => (p.value > 0 ? show(p.value) : ''));
  const tiny = Math.max(0, ...texts.map((t) => t.length)) <= 3;
  const step = n > 16 ? Math.ceil(n / 11) : 1;
  const gap = n > 20 ? 3 : 8;
  return (
    <ChartScroll label="Grafik batang" minWidth={n * (22 + gap)} watch={points[0]?.key}>
      <div className="kbi-lp-bars num" role="img" aria-label={label} data-flat={tiny ? 'always' : n <= 12 ? 'wide' : undefined} style={{ gap }}>
        {points.map((p, i) => (
          <div key={p.key} title={p.tip}>
            {texts[i] && <span>{texts[i]}</span>}
            <i data-today={p.today || undefined} style={{ '--h': Math.max(p.value > 0 ? 0.01 : 0, p.value / max) } as React.CSSProperties} />
          </div>
        ))}
      </div>
      <div className="kbi-lp-axis num" aria-hidden="true" style={{ gap }}>
        {points.map((p, i) => <span key={p.key}>{i % step === 0 || i === n - 1 ? p.label : ''}</span>)}
      </div>
    </ChartScroll>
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
