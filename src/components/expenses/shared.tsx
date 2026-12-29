// Dipakai bersama oleh Iklan, Ongkir Transfer, Beban Lainnya, Perlengkapan, dan Partner: data, pesan, kartu rincian, jendela, dan isian uang.
import React, { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { collection, doc, onSnapshot } from 'firebase/firestore';
import { X } from 'lucide-react';
import type { Kas } from '../../lib/bank-kas';
import { toLocalDateStr } from '../../lib/date-utils';
import { cleanCommas, formatInputWithCommas } from '../../lib/decimal-utils';
import { KAS_TEXT, nt, ntExact, type PayFrom } from '../../lib/expense-list';
import { centsOf, rateFor, type Paid } from '../../lib/expense-posting';
import { db } from '../../lib/firebase';
import { getActiveModalCount } from '../../lib/modal-stack';
import { sidePanel } from '../../lib/side-panel';
import { AskDialog, BigWindow, Toast, type Ask, type ToastState } from '../sales/desktop/parts';
import '../sales/desktop/SalesDesktop.css';
import '../sales/desktop/OrderWindows.css';
import '../freight/Freight.css';
import './Expenses.css';

// ===================================================================== Data
/** Isi satu koleksi, langsung dari Firestore. null = masih dimuat. `ownId` = pertahankan kolom id di datanya (paymentBatches: nomor PB). */
export function useCol<T = any>(name: string, onError: (text: string) => void, ownId = false): T[] | null {
  const [rows, setRows] = useState<T[] | null>(null);
  useEffect(() => onSnapshot(collection(db, name), (snap) => setRows(snap.docs.map((d) => ({ ...d.data(), id: (ownId && d.data().id) || d.id, docId: d.id }) as T)), (err) => {
    console.error(`Gagal membaca ${name}:`, err);
    onError('Data tidak bisa dimuat. Periksa koneksi, lalu muat ulang halaman.');
  }), [name]);
  return rows;
}
/** Satu dokumen pengaturan. undefined = masih dimuat, null = belum ada. */
export function useSetting(id: string): any {
  const [data, setData] = useState<any>(undefined);
  useEffect(() => onSnapshot(doc(db, 'settings', id), (s) => setData(s.data() || null), (err) => { console.error(`Gagal membaca settings/${id}:`, err); setData(null); }), [id]);
  return data;
}
/** ID bulan yang bukunya sudah ditutup */
export const closedIds = (closings: any[] | null): string[] => (closings || []).filter((c) => c.status === 'Ditutup').map((c) => c.docId || c.id);

export interface Desk {
  mobile: boolean;
  busy: boolean;
  /** Ada dialog konfirmasi terbuka */
  asking: boolean;
  say: (t: ToastState | string | null) => void;
  confirm: (a: Ask) => void;
  /** Satu simpanan pada satu waktu: klik kedua diabaikan sampai yang pertama selesai */
  track: (text: string, work: () => Promise<unknown>, undo?: () => void) => Promise<boolean>;
  /** Dialog konfirmasi dan pesan bawah; pasang sekali di halaman */
  layer: (above: boolean) => React.ReactNode;
}
export function useDesk(): Desk {
  const [mobile, setMobile] = useState(() => window.innerWidth < 768);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  useEffect(() => {
    const onResize = () => setMobile(window.innerWidth < 768);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  useEffect(() => {
    if (!toast || toast.error) return undefined;
    const timer = setTimeout(() => setToast(null), toast.undo ? 10000 : 6000);
    return () => clearTimeout(timer);
  }, [toast]);
  const say = (t: ToastState | string | null) => setToast(typeof t === 'string' ? { text: t } : t);
  const track = async (text: string, work: () => Promise<unknown>, undo?: () => void) => {
    if (lock.current) return false;
    lock.current = true; setBusy(true);
    try { await work(); setToast({ text, undo }); return true; } catch (err: any) { setToast({ text: err?.message || String(err), error: true }); return false; } finally { lock.current = false; setBusy(false); }
  };
  const layer = (above: boolean) => (
    <>
      {ask && <AskDialog key={ask.title} ask={ask} onClose={() => setAsk(null)} />}
      {toast && <Toast toast={toast} above={above || mobile} onClose={() => setToast(null)} />}
    </>
  );
  return { mobile, busy, asking: !!ask, say, confirm: setAsk, track, layer };
}

// ===================================================================== Halaman
export type ExpenseTab = 'iklan' | 'ongkir' | 'beban-lainnya';
export const EXPENSE_TABS: [ExpenseTab, string][] = [['iklan', 'Iklan'], ['ongkir', 'Ongkir'], ['beban-lainnya', 'Beban']];
export interface ExpensePageProps { setTab?: (tab: string) => void; can?: (tab: string) => boolean }

export const Page: React.FC<{ title: string; sub: React.ReactNode; actions?: React.ReactNode; tab?: ExpenseTab; /** Tombol antar halaman punya kelompok lain, hanya di HP */ nav?: React.ReactNode; mobile: boolean; children: React.ReactNode } & ExpensePageProps> = ({ title, sub, actions, tab, nav, mobile, setTab, can, children }) => {
  const tabs = EXPENSE_TABS.filter(([k]) => k === tab || !can || can(k));
  return (
    <div className="kbi-sd kbi-sd-theme kbi-fi kbi-ex" data-mobile={mobile || undefined}>
      {mobile && nav}
      {/* Di desktop ketiganya ada di menu samping */}
      {mobile && tab && setTab && tabs.length > 1 && (
        <nav className="kbi-ex-tabs" aria-label="Expenses">
          {tabs.map(([k, label]) => <button key={k} type="button" aria-current={k === tab ? 'page' : undefined} onClick={() => setTab(k)}>{label}</button>)}
        </nav>
      )}
      <header className="kbi-sd-head">
        <div className="kbi-fi-title kbi-ex-title"><h1>{title}</h1><p>{sub}</p></div>
        {actions}
      </header>
      {children}
    </div>
  );
};

export const CardHead: React.FC<{ tone?: 'amber' | 'green' | 'blue'; title: string; count?: number; hint?: React.ReactNode; right?: React.ReactNode }> = ({ tone, title, count, hint, right }) => (
  <div className="kbi-sd-card__head">
    {tone && <i data-dot={tone} aria-hidden="true" />}<h2>{title}</h2>{count !== undefined && <span className="kbi-sd-num">{count}</span>}
    {hint ? <p>{hint}</p> : right ? <p /> : null}
    {right && <b className="kbi-sd-num">{right}</b>}
  </div>
);

/** Kartu rincian: menempel di sebelah daftar di desktop, satu layar penuh di HP. Esc menutupnya dan fokus kembali ke barisnya. */
export const Panel: React.FC<{ id: string; title: React.ReactNode; line?: React.ReactNode; tone?: string; label: string; mobile: boolean; covered: boolean; rowId?: string; acts?: React.ReactNode; onClose: () => void; children: React.ReactNode }> =
  ({ id, title, line, tone, label, mobile, covered, rowId, acts, onClose, children }) => {
    const box = useRef<HTMLElement>(null);
    useEffect(() => {
      box.current?.querySelector('.kbi-fi-detail__body')?.scrollTo(0, 0);
      if (mobile) { box.current?.focus(); return undefined; }
      return sidePanel(box.current);
    }, [id, mobile]);
    const close = () => { onClose(); if (rowId) requestAnimationFrame(() => document.getElementById(rowId)?.focus()); };
    useEffect(() => {
      const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !covered && getActiveModalCount() === 0) close(); };
      window.addEventListener('keydown', onKey, true);
      return () => window.removeEventListener('keydown', onKey, true);
    });
    const card = (
      <aside ref={box} tabIndex={-1} className={`kbi-fi-detail kbi-ex-detail ${mobile ? 'kbi-sd-theme kbi-fi-detail--full' : 'kbi-sd-panel'}`} aria-label={label}>
        <header>
          <div><h2>{title}</h2>{line && <p data-tone={tone}>{line}</p>}</div>
          <button type="button" className="kbi-sd-ghost" aria-label="Tutup rincian" onClick={close}><X size={22} /></button>
        </header>
        <div className="kbi-fi-detail__body">{children}</div>
        {acts && <div className="kbi-fi-detail__acts">{acts}</div>}
      </aside>
    );
    return mobile ? createPortal(card, document.body) : card;
  };

// ===================================================================== Jendela
/** Jendela isian. `onSave` melempar Error kalau gagal; pesannya tampil di jendela dan isiannya tidak hilang. */
export const FormWindow: React.FC<{
  title: string; sub?: React.ReactNode; yes: string; ready: boolean; wide?: boolean;
  /** Hanya untuk dilihat: tombolnya cuma satu */
  view?: boolean; covered?: boolean; danger?: { label: string; run: () => void };
  /** Tombol kedua, mis. "Simpan, catat lagi" */
  also?: { label: string; run: () => Promise<void> };
  /** Tombol tambahan di sebelah kiri, mis. Salin */
  extra?: React.ReactNode;
  onSave: () => Promise<void>; onClose: () => void; children: React.ReactNode;
}> = ({ title, sub, yes, ready, wide, view, covered, danger, also, extra, onSave, onClose, children }) => {
  const id = useId(), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const lock = useRef(false);
  const go = async (work: () => Promise<void>) => {
    if (!ready || lock.current) return;
    lock.current = true; setBusy(true); setError('');
    try { await work(); } catch (err: any) { setError(err?.message || String(err)); } finally { lock.current = false; setBusy(false); }
  };
  return (
    <BigWindow className={`kbi-fi-win kbi-ex-win ${wide ? 'kbi-ex-win--wide' : ''}`} labelledBy={id} busy={busy} covered={covered} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); void go(onSave); }}>
        <header className="kbi-fi-win__head">
          <div><h2 id={id}>{title}</h2>{sub && <p>{sub}</p>}</div>
          <button type="button" className="kbi-sd-ghost kbi-sd-form__x" aria-label="Tutup" disabled={busy} onClick={onClose}><X size={18} /></button>
        </header>
        <div className="kbi-fi-win__body">{children}{error && <p className="kbi-sd-err" role="alert">{error}</p>}</div>
        <footer className="kbi-fi-win__foot">
          {danger && <button type="button" className="kbi-sd-btn kbi-sd-btn--danger kbi-ex-left" disabled={busy} onClick={danger.run}>{danger.label}</button>}
          {extra}
          {also ? <button type="button" className="kbi-sd-btn" disabled={!ready || busy} onClick={() => void go(also.run)}>{also.label}</button> : !view && <button type="button" className="kbi-sd-btn" disabled={busy} onClick={onClose}>Batal</button>}
          <button type="submit" className="kbi-sd-btn kbi-sd-btn--solid" disabled={!ready || busy}>{busy ? 'Menyimpan…' : yes}</button>
        </footer>
      </form>
    </BigWindow>
  );
};

export const Field: React.FC<{ label: React.ReactNode; wide?: boolean; children: React.ReactNode }> = ({ label, wide, children }) => (
  <label className="kbi-sd-field" data-wide={wide ? '3' : undefined}><span className="kbi-sd-lab">{label}</span>{children}</label>
);
export const num = (text: string): number => parseFloat(cleanCommas(text)) || 0;
export const withCommas = (n: number): string => formatInputWithCommas(String(Math.round(n * 100) / 100));

export const KasSelect = <K extends PayFrom = Kas>({ value, label, disabled, card, onChange }: { value: K; label?: string; disabled?: boolean; /** Boleh dibayar dengan kartu kredit */ card?: boolean; onChange: (k: K) => void }) => (
  <select className="kbi-sd-in" aria-label={label} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as K)}>
    <option value="ntd">{KAS_TEXT.ntd}</option><option value="idr">{KAS_TEXT.idr}</option>{card && <option value="card">{KAS_TEXT.card}</option>}
  </select>
);

export interface Rate {
  /** Rp per NT$ 1; 0 = belum terbaca */
  value: number;
  text: string;
  set: (text: string) => void;
}
/** Kurs bulan `day`, hanya dicari kalau dibayar pakai Rupiah. `fixed` = kurs yang sudah tersimpan di catatan lama. */
export function useRate(day: string, kas: PayFrom, fixed = 0): Rate {
  const [auto, setAuto] = useState(0), [typed, setTyped] = useState<string | null>(fixed ? withCommas(fixed) : null);
  const month = day.slice(0, 7);
  useEffect(() => {
    if (kas !== 'idr' || !month) return undefined;
    let on = true;
    rateFor(day).then((r) => { if (on) setAuto(r); }, (err) => console.error('Kurs tidak terbaca', err));
    return () => { on = false; };
  }, [kas, month]);
  const text = typed ?? (auto ? withCommas(auto) : '');
  return { value: num(text), text, set: (t) => setTyped(formatInputWithCommas(t)) };
}
/** Baris kurs: berapa NT$ yang dicatat. Kursnya bisa diganti. */
export const RateLine: React.FC<{ kas: PayFrom; rate: Rate; amount?: number; cents?: number; note?: string }> = ({ kas, rate, amount, cents, note }) => {
  const total = cents ?? (rate.value > 0 || kas !== 'idr' ? centsOf({ kas, amount: amount || 0, rate: rate.value }) : 0);
  if (kas === 'card') return <div className="kbi-fi-calc kbi-sd-num"><span>{ntExact(total)} masuk ke utang kartu. Kas belum berkurang, dan angkanya disesuaikan saat tagihan datang{note ? `. ${note}` : ''}</span></div>;
  if (kas === 'ntd') return <div className="kbi-fi-calc kbi-sd-num"><span>{ntExact(total)} keluar dari Cash NT${note ? `. ${note}` : ''}</span></div>;
  return (
    <div className="kbi-fi-calc kbi-ex-rate">
      <span className="kbi-sd-num">{cents !== undefined ? <>Keluar <b>Rp {Math.round((cents / 100) * rate.value).toLocaleString('en-US')}</b></> : <>Dicatat <b>{total ? nt(total) : 'NT$ –'}</b></>}</span>
      <label>Kurs Rp <input className="kbi-sd-in kbi-sd-num" inputMode="decimal" aria-label="Kurs Rupiah per NT$ 1" value={rate.text} placeholder="…" onChange={(e) => rate.set(e.target.value)} /> = NT$ 1</label>
      {note && <p>{note}</p>}
    </div>
  );
};

/** Isian uang keluar: kas, jumlah, dan kursnya */
export function usePaid(day: string, start: Partial<Paid> & { kas: PayFrom }) {
  const [kas, setKasRaw] = useState<PayFrom>(start.kas), [text, setText] = useState(start.amount ? withCommas(start.amount) : '');
  const rate = useRate(day, kas, start.rate || 0), amount = num(text);
  const setKas = (k: PayFrom) => { setKasRaw(k); setText(''); };
  const paid: Paid = { kas, amount, rate: kas === 'idr' ? rate.value : 0 };
  return { kas, setKas, text, setText: (t: string) => setText(formatInputWithCommas(t)), rate, amount, paid, ready: amount > 0 && (kas !== 'idr' || rate.value > 0), label: kas === 'idr' ? 'Jumlah (Rp)' : 'Jumlah (NT$)' };
}
export const today = () => toLocalDateStr();
