// Jendela Scan terima (desktop): satu kolom scan untuk Freight-In, resi, kode PO, dan ISBN. Simpannya berjalan di latar belakang.
// Daftar paket, kamera (html5-qrcode di #bulk-qr-reader), dan proses simpan tetap milik PurchasesTab.
import React, { useEffect, useId, useRef, useState } from 'react';
import { Camera, RefreshCw, ScanLine, X } from 'lucide-react';
import { toLocalDateStr } from '../../lib/date-utils';
import { poCode, poItems, poResi } from '../../lib/purchase-list';
import { AskDialog, BigWindow, Cover, type Ask } from '../sales/desktop/parts';
import { Stepper, type FreightOption } from './PurchaseWindows';
import type { ReceiveBatch } from './receiveBatchQueue';

export interface ScanMessage { kind: 'ok' | 'bad'; text: string }
export interface PurchaseScanProps {
  freights: FreightOption[];
  freight: string;
  onFreight: (code: string) => void;
  date: string;
  onDate: (date: string) => void;
  query: string;
  setQuery: (v: string) => void;
  suggestions: { po: any; field: string; value: string; receivable: boolean }[];
  onPick: (po: any, value: string) => void;
  /** Kode dari scanner atau ketikan + Enter */
  onScan: (code: string) => void;
  message: ScanMessage | null;
  /** Kode yang tidak dikenal, boleh dipakai sebagai Freight-In yang belum terdaftar */
  unknown: string;
  packs: any[];
  onRemove: (id: string) => void;
  onSetQty: (id: string, bookId: string, qty: number) => void;
  platformOf: (po: any) => string;
  coverOf: (bookId: string) => string;
  cameraOn: boolean;
  setCameraOn: (on: boolean) => void;
  cameraFront: boolean;
  onFlipCamera: () => void;
  batches: ReceiveBatch[];
  onStop: (id: string) => void;
  onResume: (id: string) => void;
  onTakeBack: (id: string) => void;
  onDismiss: (id: string) => void;
  onSave: () => void;
  onClose: () => void;
}

const buzz = () => {
  try {
    const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
    const osc = ctx.createOscillator(), gain = ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(180, ctx.currentTime);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.35);
  } catch { /* audio tidak tersedia */ }
};

// Scanner "keyboard wedge" mengetik sangat cepat (< ~50 ms per huruf) lalu Enter. Ditangkap di seluruh jendela selama
// fokus tidak di kolom isian, jadi operator tidak perlu mengklik kolom scan lagi setelah menekan tombol lain.
const useHardwareScanner = (onScan: (code: string) => void) => {
  const latest = useRef(onScan);
  latest.current = onScan;
  useEffect(() => {
    let buf = '', last = 0;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) || t.isContentEditable)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const now = performance.now();
      if (e.key === 'Enter') {
        if (buf.length >= 4 && now - last < 120) { e.preventDefault(); e.stopPropagation(); latest.current(buf); }
        buf = '';
        return;
      }
      if (e.key.length !== 1) return;
      if (now - last > 120) buf = '';
      buf += e.key;
      last = now;
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
};

const waitingLines = (pack: any) => poItems(pack.po).filter((it) => !it.isCancelled && it.qty > it.qtyReceived);
const qtyOf = (pack: any, bookId: string) => Number(pack.receiveItemsState?.[bookId]?.qtyReceivedThisTime || 0) || 0;

const BatchLine: React.FC<{ batch: ReceiveBatch } & Pick<PurchaseScanProps, 'onStop' | 'onResume' | 'onTakeBack' | 'onDismiss'>> = ({ batch, onStop, onResume, onTakeBack, onDismiss }) => {
  const items = batch.items.filter((it) => it.status !== 'returned');
  const saved = items.filter((it) => it.status === 'saved').length;
  const failed = items.filter((it) => it.status === 'failed');
  const left = failed.length + items.filter((it) => it.status === 'skipped').length;
  const active = batch.status === 'running' || batch.status === 'waiting';
  if (!items.length) return null;
  return (
    <section className="kbi-po-batch" aria-label={`Simpanan ${batch.no}`}>
      <p>
        <b>{active ? (batch.stopRequested ? 'Menghentikan…' : batch.status === 'waiting' ? 'Menunggu giliran' : 'Menyimpan') : left ? `${left} paket belum tersimpan` : 'Tersimpan'}</b>
        <span className="kbi-sd-num">{saved} dari {items.length} paket</span>
      </p>
      {active && <progress max={items.length} value={saved + failed.length} />}
      {failed.length > 0 && <ul>{failed.map((it) => <li key={it.entry.id} data-tone="red"><b>{poCode(it.entry)}</b>: {it.reason}</li>)}</ul>}
      <div>
        {active ? <button type="button" className="kbi-sd-link" disabled={batch.stopRequested} onClick={() => onStop(batch.id)}>Hentikan</button>
          : left ? (
            <>
              <button type="button" className="kbi-sd-link" onClick={() => onTakeBack(batch.id)}>Kembalikan ke daftar</button>
              <button type="button" className="kbi-sd-link" onClick={() => onResume(batch.id)}>{failed.length ? 'Coba lagi' : 'Lanjutkan'}</button>
            </>
          ) : <button type="button" className="kbi-sd-link" onClick={() => onDismiss(batch.id)}>Sembunyikan</button>}
      </div>
    </section>
  );
};

export const PurchaseScan: React.FC<PurchaseScanProps> = (props) => {
  const { freight, packs, message, query, setQuery, suggestions } = props;
  const id = useId();
  const [ask, setAsk] = useState<Ask | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useHardwareScanner(props.onScan);
  useEffect(() => { if (message?.kind === 'bad') buzz(); }, [message]);
  // Setelah paket masuk atau dihapus, kolom scan siap lagi untuk paket berikutnya
  useEffect(() => { input.current?.focus(); }, [packs.length, freight]);

  const freights = freight && !props.freights.some((f) => f.code === freight) ? [{ code: freight, kg: 0 }, ...props.freights] : props.freights;
  const counts = packs.map((p) => {
    const lines = waitingLines(p);
    const got = lines.reduce((n, it) => n + qtyOf(p, it.bookId), 0);
    return { got, short: got < lines.reduce((n, it) => n + it.qty - it.qtyReceived, 0) };
  });
  const total = counts.reduce((n, c) => n + c.got, 0);
  const ready = counts.filter((c) => c.got > 0).length, short = counts.filter((c) => c.got > 0 && c.short).length;
  const close = () => {
    if (!packs.length) return props.onClose();
    setAsk({ title: 'Tutup tanpa menerima?', body: `${packs.length} paket yang sudah discan belum masuk stok dan hilang dari daftar ini.`, yes: 'Tutup', no: 'Lanjut scan', danger: true, run: props.onClose });
  };
  const submit = (e: React.FormEvent) => { e.preventDefault(); if (query.trim()) props.onScan(query); };

  return (
    <BigWindow className="kbi-sd-form kbi-po-scanner" labelledBy={`${id}-judul`} covered={!!ask} onClose={close}>
      <div className="kbi-sd-form__head">
        <h2 id={`${id}-judul`}>Terima barang</h2>
        <span className="kbi-sd-soft">Scan semua paket dulu, lalu simpan sekaligus.</span>
        <label className="kbi-sd-form__date">Tanggal terima<input type="date" className="kbi-sd-in" value={props.date} max={toLocalDateStr()} onChange={(e) => props.onDate(e.target.value || toLocalDateStr())} /></label>
        <button type="button" className="kbi-sd-ghost kbi-sd-form__x" aria-label="Tutup" onClick={close}><X size={18} /></button>
      </div>

      <div className="kbi-po-scanner__body">
        <div className="kbi-po-scanner__left">
          <form onSubmit={submit}>
            <label htmlFor={`${id}-scan`}>Scan Freight-In atau resi paket</label>
            <div className="kbi-po-scanfield">
              <ScanLine size={22} aria-hidden="true" />
              <input ref={input} id={`${id}-scan`} className="kbi-sd-in kbi-sd-num" autoComplete="off" autoFocus placeholder="Siap discan" value={query} onChange={(e) => setQuery(e.target.value)} />
              {query.trim() && suggestions.length > 0 && (
                <div className="kbi-sd-drop">
                  {suggestions.map(({ po, field, value, receivable }) => {
                    const has = packs.some((p) => p.id === po.id);
                    return (
                      <button key={po.id} type="button" disabled={!receivable || has} onClick={() => props.onPick(po, value)}>
                        <span><b className="kbi-sd-num">{poCode(po)}</b><small>{field} {value}</small></span>
                        <small>{has ? 'Sudah di daftar' : receivable ? props.platformOf(po) : 'Sudah diterima'}</small>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
            <div className="kbi-po-scanhint">
              <span className="kbi-sd-sub">Atau ketik kode PO, lalu Enter</span>
              <button type="button" className="kbi-sd-link" onClick={() => props.setCameraOn(!props.cameraOn)}>{props.cameraOn ? 'Matikan kamera' : <><Camera size={15} aria-hidden="true" />Pakai kamera</>}</button>
            </div>
          </form>
          {props.cameraOn && (
            <div className="kbi-po-camera">
              <div id="bulk-qr-reader" className={props.cameraFront ? 'video-mirror-user' : 'video-mirror-environment'} />
              <button type="button" className="kbi-sd-btn" onClick={props.onFlipCamera}><RefreshCw size={15} />Ganti kamera</button>
            </div>
          )}
          <div className="kbi-po-msg" role="status" data-kind={message?.kind}>
            {message?.text || (packs.length ? 'Siap untuk paket berikutnya.' : 'Siap. Arahkan scanner ke label.')}
            {props.unknown && <button type="button" className="kbi-sd-link" onClick={() => props.onFreight(props.unknown)}>Pakai sebagai Freight-In</button>}
          </div>
          <div role="group" aria-labelledby={`${id}-fi`}>
            <h3 id={`${id}-fi`}>Freight-In</h3>
            <div className="kbi-po-freights">
              {[...freights, { code: '', kg: 0 }].map((f) => (
                <button key={f.code} type="button" aria-pressed={freight === f.code} onClick={() => props.onFreight(f.code)}>
                  <b className="kbi-sd-num">{f.code || 'Tanpa Freight-In'}</b>{f.kg > 0 && <span className="kbi-sd-sub kbi-sd-num">{f.kg} kg</span>}
                </button>
              ))}
            </div>
          </div>
          {props.batches.map((b) => <BatchLine key={b.id} batch={b} onStop={props.onStop} onResume={props.onResume} onTakeBack={props.onTakeBack} onDismiss={props.onDismiss} />)}
        </div>

        <div className="kbi-po-scanner__right">
          <div className="kbi-po-packhead"><h3>Paket discan</h3><span className="kbi-sd-num">{packs.length}</span>{packs.length > 1 && <span className="kbi-sd-sub">Terbaru di atas</span>}</div>
          {!packs.length ? <div className="kbi-sd-none"><p>Belum ada paket</p><p>Scan resi di label paket. Isinya langsung muncul di sini.</p></div> : (
            <ul className="kbi-po-packs">
              {packs.map((p, i) => {
                const resi = poResi(p.po), name = resi || poCode(p.po);
                return (
                  <li key={p.id} aria-label={name} data-short={counts[i].short || undefined}>
                    <div>
                      <b className="kbi-sd-num">{name}</b>
                      <span className="kbi-sd-sub kbi-sd-num">{resi && poCode(p.po)}</span>
                      <span className="kbi-sd-chip" data-tone={counts[i].short ? 'pending' : 'selesai'}>{counts[i].short ? 'Kurang dari pesanan' : 'Sesuai pesanan'}</span>
                      <button type="button" className="kbi-sd-ghost" aria-label={`Hapus paket ${name}`} onClick={() => props.onRemove(p.id)}><X size={15} /></button>
                    </div>
                    <ul className="kbi-po-lines">
                      {waitingLines(p).map((it) => (
                        <li key={it.bookId}>
                          <Cover src={props.coverOf(it.bookId)} small />
                          <span><b>{it.bookName}</b><span className="kbi-sd-sub">Dipesan {it.qty}{it.qtyReceived > 0 && `, sudah datang ${it.qtyReceived}`}</span></span>
                          <Stepper value={qtyOf(p, it.bookId)} max={it.qty - it.qtyReceived} label={it.bookName} onChange={(n) => props.onSetQty(p.id, it.bookId, n)} />
                        </li>
                      ))}
                    </ul>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>

      <div className="kbi-sd-form__foot">
        <div className="kbi-sd-next" role="status"><span>{!total ? 'Belum ada buku yang akan diterima' : `${total} buku masuk stok${freight ? ` lewat ${freight}` : ' tanpa Freight-In'}.${short ? ` ${short} PO tetap menunggu sisanya.` : ''}`}</span></div>
        <button type="button" className="kbi-sd-btn" onClick={close}>{packs.length ? 'Batal' : 'Tutup'}</button>
        <button type="button" className="kbi-sd-btn kbi-sd-btn--solid" disabled={!ready} onClick={props.onSave}>{ready ? `Terima ${ready} paket` : 'Terima'}</button>
      </div>
      {ask && <AskDialog key={ask.title} ask={ask} onClose={() => setAsk(null)} />}
    </BigWindow>
  );
};
