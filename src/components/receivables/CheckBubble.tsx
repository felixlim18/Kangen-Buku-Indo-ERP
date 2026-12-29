// Bubble Cek pelunasan di sisi kanan: tampil di semua halaman selama antrean berjalan, dan tetap ada sampai ditutup.
// Tiap order yang selesai dikabarkan sebentar di sampingnya. Ditekan = daftar lengkapnya.
import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Check, Clock, Equal, X } from 'lucide-react';
import { lineOf, needsLook, summaryOf, type CheckResult } from '../../lib/payment-check';
import { usePaymentCheck } from '../../lib/payment-check-context';
import { amt, compare, SITE, siteOf } from '../../lib/receivables';
import { useEscFirst } from '../../lib/use-modal-esc';
import '../sales/desktop/SalesDesktop.css';
import './CheckBubble.css';

/** Lama kabar satu order terlihat. Yang gagal atau beda lebih lama. Sama dengan animasi di CheckBubble.css. */
const LIFE = { posted: 6000, wait: 4000, seen: 9000, error: 9000 };
const FLASH = 1100;
const SHOWN = 3;
const RING = 2 * Math.PI * 29;
const ICON = { posted: Check, wait: Clock, seen: Equal, error: X };

const Mark: React.FC<{ state: CheckResult['state'] }> = ({ state }) => {
  const Icon = ICON[state];
  return <i className="kbi-cb-mark" data-state={state} aria-hidden="true"><Icon size={13} strokeWidth={3} /></i>;
};
const detailOf = ({ r, state, text }: CheckResult): string => {
  const p = r.platformPayment;
  if (state !== 'seen' || !p) return text;
  return compare(r, p.amount) === 'settled' ? `Sudah masuk ${amt(r.paid)}, di ERP masih ada sisa` : `Di ERP ${amt(r.total - r.off)}, ${SITE[p.platform]} ${amt(p.amount)}`;
};

export const CheckBubble: React.FC<{ onResults: () => void }> = ({ onResults }) => {
  const { run, stop, retry, clear } = usePaymentCheck();
  const [open, setOpen] = useState(false);
  const [, tick] = useState(0);
  const id = useId(), box = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useEscFirst(open, close);

  const results = run?.results || [], last = results[results.length - 1];
  const now = Date.now();
  const lines = results.filter((x) => now - x.at < LIFE[x.state]).slice(-SHOWN);
  const flash = last && now - last.at < FLASH ? last.state : null;
  // Gambar ulang tepat waktu kabar berikutnya habis
  const next = Math.min(...lines.map((x) => x.at + LIFE[x.state]), flash ? last.at + FLASH : Infinity);
  useEffect(() => {
    if (next === Infinity) return;
    const timer = setTimeout(() => tick((n) => n + 1), Math.max(0, next - Date.now()) + 20);
    return () => clearTimeout(timer);
  }, [next]);

  useEffect(() => {
    if (!open) return;
    const outside = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', outside);
    return () => document.removeEventListener('mousedown', outside);
  }, [open]);

  if (!run) return null;
  const { running, done, total } = run, cut = run.cut?.state === 'run' ? undefined : run.cut, cutError = cut?.state === 'error';
  const look = needsLook(results) + (cutError ? 1 : 0), errors = results.filter((x) => x.state === 'error').length;
  const look1 = running ? 'run' : look ? 'look' : 'done';
  const site = run.now && siteOf(run.now);
  const status = run.cut?.state === 'run' ? run.cut.text : run.stopping ? 'Berhenti setelah order ini' : running ? (run.now ? `${site ? `${SITE[site]}, ` : ''}${run.now.name}` : 'Menyiapkan') : done < total ? `Dihentikan di ${done} dari ${total} order` : `${done} order selesai dicek`;
  const single = !running && !!run.only && results.length === 1;

  return (
    <div ref={box} className="kbi-sd-theme kbi-cb" data-state={look1}>
      {open && (
        <section className="kbi-cb-panel" role="dialog" aria-labelledby={id}>
          <header>
            <div>
              <h2 id={id}>Cek pelunasan</h2>
              <p>{status}</p>
            </div>
            <button type="button" className="kbi-sd-ghost" aria-label="Tutup daftar" onClick={close}><X size={18} /></button>
          </header>
          <p className="kbi-cb-sum kbi-sd-num">{results.length ? summaryOf(results) : running ? 'Menunggu hasil order pertama' : 'Tidak ada yang perlu dicek'}</p>
          {(results.length > 0 || cut) && (
            <ul>
              {cut && <li><Mark state={cut.state as 'posted' | 'error'} /><span className="kbi-sd-num">{cut.text}</span></li>}
              {[...results].reverse().map((x) => (
                <li key={x.r.id}>
                  <Mark state={x.state} />
                  <span><b className="kbi-sd-num">{lineOf(x)}</b><span className="kbi-sd-sub">{x.r.name}{x.state !== 'posted' && detailOf(x) ? `. ${detailOf(x)}` : ''}</span></span>
                </li>
              ))}
            </ul>
          )}
          <footer>
            {running ? (
              <button type="button" className="kbi-sd-btn" disabled={run.stopping} onClick={stop}>{run.stopping ? 'Menghentikan…' : 'Hentikan'}</button>
            ) : (
              <>
                <button type="button" className="kbi-sd-btn" onClick={clear}>Selesai</button>
                {(errors > 0 || cutError) && <button type="button" className="kbi-sd-btn" onClick={retry}>{errors ? `Cek lagi ${errors} yang gagal` : 'Catat potongan lagi'}</button>}
              </>
            )}
            <button type="button" className="kbi-sd-btn kbi-sd-btn--solid" onClick={() => { close(); onResults(); }}>Lihat hasil</button>
          </footer>
        </section>
      )}
      {!open && (
        <div className="kbi-cb-lines" role="log" aria-label="Hasil cek pelunasan">
          {!single && lines.map((x) => <p key={`${x.r.id}${x.at}`} className="kbi-cb-line kbi-sd-num" data-state={x.state}><Mark state={x.state} />{lineOf(x)}</p>)}
          {run.cut?.state === 'run' && <p className="kbi-cb-line kbi-cb-line--stay" data-state="wait"><Mark state="wait" />{run.cut.text}</p>}
          {!running && (
            <div className="kbi-cb-line kbi-cb-line--end kbi-sd-num" data-state={single ? last.state : undefined}>
              <button type="button" onClick={() => setOpen(true)}>
                {single ? <><Mark state={last.state} /><span>{lineOf(last)}{last.state !== 'posted' && detailOf(last) && <span className="kbi-sd-sub">{detailOf(last)}</span>}{cut && <span className="kbi-sd-sub">{cut.text}</span>}</span></> : <span><b>{done < total ? `Dihentikan di ${done} dari ${total}` : 'Cek pelunasan selesai'}</b><span className="kbi-sd-sub">{summaryOf(results)}</span>{cut && <span className="kbi-sd-sub">{cut.text}</span>}</span>}
              </button>
              <button type="button" className="kbi-sd-ghost" aria-label="Tutup bubble" onClick={clear}><X size={16} /></button>
            </div>
          )}
        </div>
      )}
      <button type="button" className="kbi-cb-ball" data-flash={flash || undefined} aria-expanded={open} aria-label={running ? `Cek pelunasan berjalan, ${done} dari ${total}` : `Cek pelunasan selesai, ${summaryOf(results)}`} onClick={() => setOpen(!open)}>
        <svg viewBox="0 0 64 64" aria-hidden="true">
          <circle cx="32" cy="32" r="29" />
          <circle cx="32" cy="32" r="29" strokeDasharray={RING} strokeDashoffset={RING * (1 - (running ? done / total : 1))} />
        </svg>
        {running && <span className="kbi-cb-fizz" aria-hidden="true"><i /><i /><i /><i /></span>}
        <span className="kbi-cb-face" key={flash ? `${last.r.id}${last.at}` : look1} aria-hidden="true">
          {flash ? React.createElement(ICON[flash], { size: 28, strokeWidth: 3 }) : running ? <><b>{done}</b><small>dari {total}</small></> : look ? <><b>{look}</b><small>periksa</small></> : <Check size={30} strokeWidth={3} />}
        </span>
      </button>
    </div>
  );
};
