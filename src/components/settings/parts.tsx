// Potongan kecil yang dipakai bersama di halaman Pengaturan.
import React from 'react';
import { createPortal } from 'react-dom';
import { useModalEsc } from '../../lib/use-modal-esc';
import type { Undo } from '../../lib/settings-store';

/** Jalankan satu perubahan: pesannya baru muncul setelah benar-benar tersimpan, dengan tombol Urungkan kalau bisa. */
export type Run = (done: string | ((r: any) => string), work: () => Promise<any>, undo?: (r: any) => Undo) => Promise<boolean>;

export const Switch: React.FC<{ on: boolean; label: string; disabled?: boolean; onChange: () => void }> = ({ on, label, disabled, onChange }) => (
  <button type="button" className="kbi-set-sw" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={onChange} />
);

export const Segments = <T extends string>({ value, options, label, disabled, onPick }: {
  value: T; options: [T, string][]; label: string; disabled?: boolean; onPick: (v: T) => void;
}) => (
  <div className="kbi-set-seg" role="group" aria-label={label}>
    {options.map(([v, text]) => <button key={v} type="button" aria-pressed={value === v} disabled={disabled} onClick={() => onPick(v)}>{text}</button>)}
  </div>
);

export const Dialog: React.FC<{ title: string; about: string; onClose: () => void; children: React.ReactNode }> = ({ title, about, onClose, children }) => {
  useModalEsc(true, onClose);
  return createPortal(
    <div className="kbi-sd-theme kbi-sd-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="kbi-set-dlg" role="dialog" aria-modal="true" aria-labelledby="kbi-set-dlg-title">
        <h2 id="kbi-set-dlg-title">{title}</h2>
        <p>{about}</p>
        {children}
      </div>
    </div>,
    document.body
  );
};
