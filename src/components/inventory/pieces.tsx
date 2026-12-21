// Potongan kecil yang dipakai bersama di empat bagian Stok & Value.
import React from 'react';

export const num = (n: number): string => n.toLocaleString('en-US');
/** Tanda minus yang lebar, sejajar dengan angka */
export const neg = (n: number): string => (n < 0 ? `−${num(-n)}` : num(n));
/** Sen NTD jadi NT$ dua desimal */
export const cents = (v: number): string => `NT$ ${(v / 100 || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const plain = (v: number): string => (Math.round(v) / 100 || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace('-', '−');

export interface Cell { key: string; op: string; label: string; value: string; sub: string; on?: boolean; go?: () => void }

/** Baris persamaan: a + b - c = d. Yang terakhir hasilnya. */
export const Equation: React.FC<{ label: string; cells: Cell[]; small?: boolean; mobile: boolean }> = ({ label, cells, small, mobile }) => (
  <div className="kbi-st-eq" role="group" aria-label={label} data-small={small || undefined} style={{ '--n': cells.length } as React.CSSProperties}>
    {cells.map((c) => {
      const inner = (
        <>
          {c.op && <i className="kbi-sd-num" aria-hidden={mobile || undefined}>{c.op}</i>}
          <span><span>{c.label}</span><b className="kbi-sd-num">{c.value}</b><span className="kbi-sd-sub kbi-sd-num" title={c.sub}>{c.sub}</span></span>
        </>
      );
      return c.go ? <button key={c.key} type="button" aria-pressed={!!c.on} onClick={c.go}>{inner}</button> : <div key={c.key}>{inner}</div>;
    })}
  </div>
);
