// Grafik laba rugi: pendapatan dan biaya berdampingan dengan angkanya, rugi di bawah garis nol.
import React, { useLayoutEffect, useRef } from 'react';
import type { Pl } from '../../lib/report';
import { ntd } from './pieces';

/** 12,345 tanpa "NT$"; kosong kalau 0 */
const bare = (cents: number): string => (Math.round(cents / 100) ? ntd(cents).replace('NT$ ', '') : '');

const Bar: React.FC<{ kind?: 'in' | 'out'; share: number; text: string; below?: boolean }> = ({ kind, share, text, below }) => {
  const bar = <i data-k={kind} style={{ '--h': Math.max(0, share) } as React.CSSProperties} />;
  const label = text && <span>{text}</span>;
  return <div className="kbi-lp-pl__bar">{below ? <>{bar}{label}</> : <>{label}{bar}</>}</div>;
};

export const PlChart: React.FC<{ points: Pl['points']; label: string; today?: string }> = ({ points, label, today }) => {
  const wrap = useRef<HTMLDivElement>(null);
  const n = points.length;
  const max = Math.max(1, ...points.map((x) => Math.max(x.pendapatan + x.lain, x.hpp + x.beban)));
  const minLoss = Math.max(0, ...points.map((x) => -x.laba));
  const gap = n > 20 ? 2 : 8;
  const step = n <= 16 ? 1 : Math.ceil(n / 11);
  // Kalau grafiknya lebih lebar dari layar, mulai dari tanggal terbaru
  useLayoutEffect(() => { if (wrap.current) wrap.current.scrollLeft = wrap.current.scrollWidth; }, [points]);

  return (
    <div className="kbi-lp-plwrap" ref={wrap} tabIndex={0} role="group" aria-label="Grafik laba rugi">
      <div style={{ minWidth: n * (28 + gap) }}>
        <div className="kbi-lp-pl num" role="img" aria-label={label} data-few={n <= 7 || undefined} style={{ gap }}>
          {points.map((x) => (
            <div key={x.key} title={`${x.key}\nPendapatan ${ntd(x.pendapatan + x.lain)}\nModal buku ${ntd(x.hpp)}\nBeban ${ntd(x.beban)}\nLaba ${ntd(x.laba)}`}>
              <div className="kbi-lp-pl__up">
                <Bar kind="in" share={(x.pendapatan + x.lain) / max} text={bare(x.pendapatan + x.lain)} />
                <Bar kind="out" share={(x.hpp + x.beban) / max} text={bare(x.hpp + x.beban)} />
              </div>
              {minLoss > 0 && <div className="kbi-lp-pl__down">{x.laba < 0 && <Bar below share={-x.laba / minLoss} text={bare(x.laba)} />}</div>}
            </div>
          ))}
        </div>
        <div className="kbi-lp-axis num" aria-hidden="true" style={{ gap }}>
          {points.map((x, i) => <span key={x.key} data-today={x.key === today || undefined}>{x.key === today ? 'Hari ini' : i % step === 0 ? x.label : ''}</span>)}
        </div>
      </div>
    </div>
  );
};
