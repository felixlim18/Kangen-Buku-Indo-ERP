// Potongan kecil yang dipakai bersama di daftar kerja Sales Orders desktop: cover, menu, dialog, dan pesan bawah.
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BookOpen, X } from 'lucide-react';
import { menuGoesUp } from '../../../lib/side-panel';
import { useModalEsc } from '../../../lib/use-modal-esc';

/** Cover buku; `titles` lebih dari satu digambar sebagai tumpukan. */
export const Cover: React.FC<{ src?: string; titles?: number; small?: boolean }> = ({ src, titles = 1, small }) => (
  <span className={`kbi-sd-cover ${small ? 'kbi-sd-cover--small' : ''}`} data-stack={Math.min(titles, 3)} aria-hidden="true">
    {src ? <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <BookOpen size={15} />}
  </span>
);

export interface MenuItem {
  key: string;
  label: string;
  /** Saklar: ditulis Nyala atau Mati di kanan */
  on?: boolean;
  danger?: boolean;
  run: () => void;
}

/** Dibuka ke bawah tombolnya, atau ke atas kalau di bawah tidak muat. */
export const Menu: React.FC<{ items: MenuItem[] }> = ({ items }) => {
  const box = useRef<HTMLDivElement>(null);
  const [up, setUp] = useState(false);
  useLayoutEffect(() => setUp(menuGoesUp(box.current!)), []);
  return (
    <div ref={box} className="kbi-sd-menu" data-up={up || undefined} role="menu">
      {items.map((m) => (
        <button key={m.key} type="button" role="menuitem" className={m.danger ? 'kbi-sd-menu__danger' : undefined} onClick={m.run}>
          <span>{m.label}</span>
          {m.on !== undefined && <b data-tone={m.on ? 'green' : undefined}>{m.on ? 'Nyala' : 'Mati'}</b>}
        </button>
      ))}
    </div>
  );
};

export interface Ask {
  title: string;
  body: string;
  yes: string;
  /** Tulisan tombol batal */
  no?: string;
  /** Yang dibuang tidak bisa kembali: tombol utamanya jadi yang membatalkan */
  danger?: boolean;
  field?: { label: string; type: 'text' | 'date'; value: string; required?: boolean };
  run: (value: string) => void;
}

/** Konfirmasi singkat, dengan satu isian kalau perlu. Enter = tombol utama, Esc = batal. */
export const AskDialog: React.FC<{ ask: Ask; onClose: () => void }> = ({ ask, onClose }) => {
  const [value, setValue] = useState(ask.field?.value || '');
  useModalEsc(true, onClose);
  return createPortal(
    <div className="kbi-sd-theme kbi-sd-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <form
        className="kbi-sd-ask"
        role="dialog"
        aria-modal="true"
        aria-labelledby="kbi-sd-ask-title"
        onSubmit={(e) => { e.preventDefault(); onClose(); ask.run(value.trim()); }}
      >
        <h2 id="kbi-sd-ask-title">{ask.title}</h2>
        <p>{ask.body}</p>
        {ask.field && (
          <label>
            {ask.field.label}
            <input type={ask.field.type} value={value} required={ask.field.required} autoFocus onChange={(e) => setValue(e.target.value)} />
          </label>
        )}
        <div className="kbi-sd-ask__foot">
          {ask.danger ? (
            <>
              <button type="submit" className="kbi-sd-btn kbi-sd-btn--danger">{ask.yes}</button>
              <button type="button" className="kbi-sd-btn kbi-sd-btn--solid" autoFocus onClick={onClose}>{ask.no || 'Batal'}</button>
            </>
          ) : (
            <>
              <button type="button" className="kbi-sd-btn" onClick={onClose}>{ask.no || 'Batal'}</button>
              <button type="submit" className="kbi-sd-btn kbi-sd-btn--solid" autoFocus={!ask.field}>{ask.yes}</button>
            </>
          )}
        </div>
      </form>
    </div>,
    document.body
  );
};

/**
 * Jendela besar di tengah layar (form order, rincian lengkap). Esc dan klik di luar memanggil `onClose`; selama
 * `covered` jendela lama sedang di depannya, jadi Esc itu bukan miliknya.
 */
export const BigWindow: React.FC<{
  className: string;
  labelledBy: string;
  covered?: boolean;
  busy?: boolean;
  onClose: () => void;
  onPaste?: (e: React.ClipboardEvent) => void;
  onKeyDown?: (e: React.KeyboardEvent) => void;
  children: React.ReactNode;
}> = ({ className, labelledBy, covered, busy, onClose, onPaste, onKeyDown, children }) => {
  const latest = useRef({ covered, busy, onClose });
  latest.current = { covered, busy, onClose };
  // Harus tetap sama antar render: useModalEsc mendaftar ulang ke urutan paling depan kalau fungsinya berganti
  const close = useCallback(() => { if (!latest.current.covered && !latest.current.busy) latest.current.onClose(); }, []);
  useModalEsc(true, close);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    if (!box.current!.contains(before)) box.current!.focus();
    return () => before?.focus?.();
  }, []);
  return createPortal(
    <div className="kbi-sd-theme kbi-sd-big" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div ref={box} className={className} role="dialog" aria-modal="true" aria-labelledby={labelledBy} tabIndex={-1} onPaste={onPaste} onKeyDown={onKeyDown}>
        {children}
      </div>
    </div>,
    document.body
  );
};

export interface ToastState {
  text: string;
  /** Satu baris per order yang gagal */
  details?: string[];
  error?: boolean;
  undo?: () => void;
}

/** `above` = tampil di atas layar dan di depan jendela yang sedang terbuka. */
export const Toast: React.FC<{ toast: ToastState; above?: boolean; onClose: () => void }> = ({ toast, above, onClose }) => createPortal(
  <div className="kbi-sd-theme kbi-sd-toast" data-above={above || undefined} role={toast.error ? 'alert' : 'status'}>
    <div className="kbi-sd-toast__text">
      {toast.text}
      {!!toast.details?.length && <ul>{toast.details.map((d) => <li key={d}>{d}</li>)}</ul>}
    </div>
    {toast.undo && <button type="button" className="kbi-sd-toast__undo" onClick={() => { onClose(); toast.undo!(); }}>Urungkan</button>}
    <button type="button" className="kbi-sd-toast__close" aria-label="Tutup pesan" onClick={onClose}><X size={16} /></button>
  </div>,
  document.body
);
