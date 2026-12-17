import React, { useEffect, useRef, useState } from 'react';
import type { ReceiveBatch, ReceiveBatchItem } from './receiveBatchQueue';
import {
  X, Check, Camera, ArrowRight, ArrowLeft, Loader2, AlertCircle, Trash2, RefreshCw,
  PackageCheck, Pencil, ScanLine, Square, ChevronDown, ChevronUp,
} from 'lucide-react';

// "Terima Barang Massal" versi desktop: 2 langkah (1. Freight-In, 2. Scan Paket), dirancang
// untuk scanner barcode USB/Bluetooth yang bekerja seperti keyboard (mengetik kode + Enter).
// Semua state, kamera (html5-qrcode di #bulk-qr-reader) dan proses simpan tetap milik PurchasesTab.
export interface PurchaseBulkReceiveDesktopProps {
  overlayClassName: string;
  step: number;
  freightRecords: any[];
  tempKode: string;
  setTempKode: (v: string) => void;
  activeKode: string;
  freightInfo: (code: string) => { totalKg?: number; ratePerKg?: number } | null;
  formatMoney: (n: number) => string;
  /** Langkah 1: kode dari scanner, input manual, atau daftar pending. */
  onStep1Submit: (code: string) => void;
  onSkipFreight: () => void;
  onChangeFreight: () => void;
  /** Langkah 2: kode dari scanner (resi / kode PO / ISBN). */
  onScanCode: (code: string) => void;
  cameraOn: boolean;
  setCameraOn: (v: boolean) => void;
  cameraFacing: string;
  isSwitchingCamera: boolean;
  onToggleCamera: () => void;
  query: string;
  setQuery: (v: string) => void;
  suggestions: Array<{ po: any; field: string; value: string; receivable: boolean }>;
  onPickSuggestion: (po: any, value: string) => void;
  onSubmitSearch: () => void;
  scannedPos: any[];
  highlightId: string | null;
  platformName: (supplierId: string, fallback?: string) => string;
  onRemove: (id: string) => void;
  onSetQty: (entryId: string, bookId: string, value: string) => void;
  onSaveOne: (entryId: string) => void;
  hasExceeded: (entry: any) => boolean;
  /** Antrean Terima di latar belakang. */
  batches: ReceiveBatch[];
  onQueueBatch: () => void;
  onStopBatch: (id: string) => void;
  onResumeBatch: (id: string) => void;
  onTakeBackBatch: (id: string) => void;
  onDismissBatch: (id: string) => void;
  successToast: string | null;
  warnToast: string | null;
  errorToast: string | null;
  onDismissToast: () => void;
  onClose: () => void;
}

const displayCode = (code?: string, id?: string) => code?.replace(/^#?P(?!O)/, 'PO').replace(/^#/, '') || id || '';
const entryItems = (entry: any) => (entry.po?.items && entry.po.items.length > 0 ? entry.po.items : [{
  bookId: entry.po?.bookId,
  bookName: entry.po?.bookName,
  qty: entry.po?.qty,
  qtyReceived: entry.po?.qtyReceived || 0,
}]);
const itemQty = (entry: any, bookId: string) => {
  const st = entry.receiveItemsState?.[bookId];
  return st?.isCancelled ? 0 : Number(st?.qtyReceivedThisTime || '0') || 0;
};
const entryPcs = (entry: any) => entryItems(entry).reduce((s: number, it: any) => s + itemQty(entry, it.bookId), 0);
const entryNeed = (entry: any) => entryItems(entry).reduce((s: number, it: any) => s + Math.max(0, (it.qty || 0) - (it.qtyReceived || 0)), 0);
const entryResi = (entry: any) => entry.po?.supplierTrackingNumber || entry.scannedBarcodes?.[0] || '—';

const playErrorBuzz = () => {
  try {
    const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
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

// Scanner barcode "keyboard wedge" mengetik karakter sangat cepat (< ~50 ms per huruf) lalu Enter.
// Tangkap ketikan itu di seluruh jendela selama fokus TIDAK berada di kolom isian, supaya operator
// tidak perlu mengklik kotak scan lebih dulu. Ketikan manusia (lebih lambat) tidak terpicu.
function useHardwareScanner(enabled: boolean, onScan: (code: string) => void) {
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;
  useEffect(() => {
    if (!enabled) return;
    let buf = '';
    let last = 0;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const now = performance.now();
      if (e.key === 'Enter') {
        if (buf.length >= 4 && now - last < 120) {
          e.preventDefault();
          e.stopPropagation();
          onScanRef.current(buf);
        }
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
  }, [enabled]);
}

const sr = 'absolute w-px h-px overflow-hidden [clip:rect(0_0_0_0)]';
const card = 'bg-white dark:bg-[#1B1922] border border-[#E8E2D3] dark:border-[#37343F]';
const muted = 'text-[#6E6B78] dark:text-[#AEA9B7]';
const strong = 'text-[#211F29] dark:text-[#F4F2ED]';
const pill = 'inline-flex items-center text-[12.5px] font-semibold px-2.5 py-1 rounded-full whitespace-nowrap';

const timeOf = (ms: number) => new Date(ms).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });

const BatchItemRow: React.FC<{ item: ReceiveBatchItem; platformName: (id: string, f?: string) => string }> = ({ item, platformName }) => {
  const e = item.entry;
  const icon = item.status === 'saved'
    ? <Check className="w-[18px] h-[18px] stroke-[2.8] text-[#2F7D5A] dark:text-[#75C49D]" />
    : item.status === 'saving'
      ? <Loader2 className="w-[18px] h-[18px] animate-spin text-[#B8763A]" />
      : item.status === 'failed'
        ? <AlertCircle className="w-[18px] h-[18px] text-[#B42318] dark:text-[#F19A90]" />
        : <span className={`w-[18px] h-[18px] rounded-full border-2 box-border ${item.status === 'skipped' ? 'border-[#B9707F]' : 'border-[#C9BCAE] dark:border-[#48454F]'}`} />;
  const label: Record<string, string> = {
    saved: 'Tersimpan', saving: 'Menyimpan…', waiting: 'Menunggu', failed: 'Gagal', skipped: 'Tidak diproses', returned: 'Dikembalikan',
  };
  const tone = item.status === 'saved' ? 'text-[#1F6B48] dark:text-[#75C49D]'
    : item.status === 'saving' ? 'text-[#9A5F2A] dark:text-[#D89963]'
      : item.status === 'failed' ? 'text-[#B42318] dark:text-[#F19A90]'
        : item.status === 'skipped' ? 'text-[#6E2A3A] dark:text-[#E29AA8]' : muted;
  const bg = item.status === 'saving' ? 'bg-[#B8763A]/10' : item.status === 'failed' ? 'bg-[#B42318]/8' : item.status === 'skipped' ? 'bg-[#6E2A3A]/8' : '';
  return (
    <li className={`px-2 py-1.5 -mx-2 rounded-[8px] ${bg}`}>
      <div className="flex items-center gap-2.5 text-[14px]">
        {icon}
        <b className="font-['Inter'] text-[13.5px]">{displayCode(e.purchaseCode, e.id)}</b>
        <span className={`flex-1 min-w-0 truncate ${muted}`}>{entryPcs(e)} pcs · {platformName(e.supplierId, e.supplierName)}</span>
        <span className={`font-semibold whitespace-nowrap ${tone}`}>{label[item.status]}</span>
      </div>
      {item.status === 'failed' && item.reason && (
        <div className="pl-[28px] text-[12.5px] text-[#B42318] dark:text-[#F19A90]">{item.reason}</div>
      )}
    </li>
  );
};

const BatchCard: React.FC<{
  batch: ReceiveBatch;
  platformName: (id: string, f?: string) => string;
  onStop: (id: string) => void;
  onResume: (id: string) => void;
  onTakeBack: (id: string) => void;
  onDismiss: (id: string) => void;
}> = ({ batch, platformName, onStop, onResume, onTakeBack, onDismiss }) => {
  const isActive = batch.status === 'running' || batch.status === 'waiting';
  const counted = batch.items.filter(it => it.status !== 'returned');
  const saved = counted.filter(it => it.status === 'saved').length;
  const failed = counted.filter(it => it.status === 'failed').length;
  const skipped = counted.filter(it => it.status === 'skipped').length;
  const savingItem = batch.items.find(it => it.status === 'saving');
  const waitingCount = batch.items.filter(it => it.status === 'waiting').length;
  const [open, setOpen] = useState(isActive);
  const [confirmStop, setConfirmStop] = useState(false);
  useEffect(() => { if (!isActive) setConfirmStop(false); }, [isActive]);
  useEffect(() => { if (batch.status === 'running' || failed > 0 || batch.status === 'stopped') setOpen(true); }, [batch.status, failed]);

  const headIcon = batch.status === 'running'
    ? <Loader2 className="w-5 h-5 animate-spin text-[#B8763A]" />
    : batch.status === 'waiting'
      ? <span className="w-5 h-5 rounded-full border-2 border-dashed border-[#B8763A] box-border" />
      : batch.status === 'stopped'
        ? <span className="w-5 h-5 rounded-[6px] bg-[#6E2A3A] flex items-center justify-center"><Square className="w-2.5 h-2.5 fill-white text-white" /></span>
        : failed > 0
          ? <span className="w-5 h-5 rounded-full bg-[#B42318] text-white flex items-center justify-center text-[12px] font-bold">!</span>
          : <span className="w-5 h-5 rounded-full bg-[#2F7D5A] text-white flex items-center justify-center"><Check className="w-3 h-3 stroke-[3.5]" /></span>;
  const subtitle = counted.length === 0
    ? 'Semua paket dikembalikan ke daftar scan'
    : batch.status === 'running'
    ? (batch.stopRequested ? `Menghentikan… menunggu ${savingItem ? displayCode(savingItem.entry.purchaseCode, savingItem.entry.id) : 'PO ini'} selesai` : 'Sedang disimpan')
    : batch.status === 'waiting'
      ? 'Menunggu batch sebelumnya selesai'
      : batch.status === 'stopped'
        ? `Dihentikan · ${saved} / ${counted.length} tersimpan`
        : failed > 0 ? `Selesai · ${failed} gagal` : `Selesai · ${saved} / ${counted.length} tersimpan`;
  const subtitleTone = batch.status === 'done' && failed === 0 ? 'text-[#1F6B48] dark:text-[#75C49D] font-semibold'
    : batch.status === 'stopped' ? 'text-[#6E2A3A] dark:text-[#E29AA8] font-semibold'
      : failed > 0 ? 'text-[#B42318] dark:text-[#F19A90] font-semibold' : muted;
  const pct = counted.length ? Math.round(((saved + failed) / counted.length) * 100) : 0;

  return (
    <section className={`px-[18px] py-4 border-b border-[#F0E9DF] dark:border-[#2C2A38] ${batch.status === 'running' ? 'bg-[#FBF8F3] dark:bg-[#242230]' : ''}`}>
      <div className="flex items-center gap-2.5">
        {headIcon}
        <div className="flex-1 min-w-0">
          <b className="text-[15.5px]">Batch #{batch.no}</b>
          <span className={`text-[13.5px] ${muted}`}> · {timeOf(batch.createdAt)} · {counted.length} paket</span>
          <div className={`text-[13px] ${subtitleTone}`}>{subtitle}</div>
        </div>
        <span className="text-[14px] font-bold font-['Inter']">{saved} / {counted.length}</span>
        <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open} aria-label={open ? `Tutup detail Batch ${batch.no}` : `Lihat detail Batch ${batch.no}`} className={`w-9 h-9 rounded-[8px] border border-[#E8E2D3] dark:border-[#37343F] bg-white dark:bg-[#1B1922] flex items-center justify-center cursor-pointer ${strong}`}>
          {open ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </button>
      </div>
      {isActive && (
        <div className="mt-2.5 h-2 rounded-full bg-[#EDE4D8] dark:bg-[#37343F] overflow-hidden">
          <div className="h-full bg-[#B8763A] transition-all duration-300" style={{ width: `${pct}%` }} />
        </div>
      )}

      {open && (
        <ul className="list-none m-0 mt-3 p-0 flex flex-col gap-0.5">
          {batch.items.map((it, i) => <BatchItemRow key={`${it.entry.id}-${i}`} item={it} platformName={platformName} />)}
        </ul>
      )}

      {confirmStop && isActive && !batch.stopRequested ? (
        <div role="alertdialog" aria-label={`Hentikan Batch ${batch.no}`} className="mt-3 p-3.5 rounded-[12px] border border-[#D49AA6] bg-[#6E2A3A]/6 flex flex-col gap-2.5">
          <b className="text-[15px]">Hentikan Batch #{batch.no}?</b>
          <p className={`m-0 text-[13.5px] leading-snug ${muted}`}>
            {savingItem
              ? <><b className={`font-['Inter'] ${strong}`}>{displayCode(savingItem.entry.purchaseCode, savingItem.entry.id)}</b> sedang disimpan dan akan diselesaikan dulu supaya data tidak setengah tersimpan. </>
              : null}
            <b className={strong}>{waitingCount} PO</b> berikutnya tidak akan diproses.
          </p>
          <div className="flex gap-2">
            <button type="button" onClick={() => { onStop(batch.id); setConfirmStop(false); }} className="flex-1 h-11 rounded-[10px] bg-[#6E2A3A] hover:bg-[#5E2231] text-white text-[14px] font-bold cursor-pointer">Ya, hentikan</button>
            <button type="button" onClick={() => setConfirmStop(false)} className={`flex-1 h-11 rounded-[10px] border border-[#E8E2D3] dark:border-[#37343F] bg-white dark:bg-[#1B1922] text-[14px] font-semibold cursor-pointer ${strong}`}>Lanjutkan proses</button>
          </div>
        </div>
      ) : isActive ? (
        <div className="flex gap-2 mt-3">
          <button type="button" disabled={batch.stopRequested} onClick={() => setConfirmStop(true)} className="h-10 px-4 rounded-[10px] border border-[#D49AA6] bg-white dark:bg-[#1B1922] text-[#6E2A3A] dark:text-[#E29AA8] text-[14px] font-bold flex items-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-default">
            <Square className="w-3.5 h-3.5 fill-current" />{batch.stopRequested ? 'Menghentikan…' : 'Stop'}
          </button>
        </div>
      ) : (skipped > 0 || failed > 0) ? (
        <div className="flex flex-wrap gap-2 mt-3">
          <button type="button" onClick={() => onTakeBack(batch.id)} className="flex-1 h-10 px-3 rounded-[10px] bg-[#211F29] dark:bg-[#F4F2ED] text-white dark:text-[#211F29] text-[13.5px] font-bold cursor-pointer whitespace-nowrap">
            Kembalikan {skipped + failed} paket ke daftar scan
          </button>
          <button type="button" onClick={() => onResume(batch.id)} className={`flex-1 h-10 px-3 rounded-[10px] border border-[#E8E2D3] dark:border-[#37343F] bg-white dark:bg-[#1B1922] text-[13.5px] font-semibold cursor-pointer whitespace-nowrap ${strong}`}>
            {failed > 0 && skipped === 0 ? 'Coba lagi' : 'Lanjutkan proses'}
          </button>
        </div>
      ) : (
        <div className="flex justify-end mt-2">
          <button type="button" onClick={() => onDismiss(batch.id)} className={`h-9 px-3 rounded-[8px] text-[13px] font-semibold hover:bg-[#F5F1E7] dark:hover:bg-[#242230] cursor-pointer ${muted}`}>Hapus dari panel</button>
        </div>
      )}
    </section>
  );
};

export const PurchaseBulkReceiveDesktop: React.FC<PurchaseBulkReceiveDesktopProps> = (props) => {
  const {
    overlayClassName, step, freightRecords, tempKode, setTempKode, activeKode, freightInfo, formatMoney,
    onStep1Submit, onSkipFreight, onChangeFreight, onScanCode,
    cameraOn, setCameraOn, cameraFacing, isSwitchingCamera, onToggleCamera,
    query, setQuery, suggestions, onPickSuggestion, onSubmitSearch,
    scannedPos, highlightId, platformName, onRemove, onSetQty, onSaveOne, hasExceeded,
    batches, onQueueBatch, onStopBatch, onResumeBatch, onTakeBackBatch, onDismissBatch,
    successToast, warnToast, errorToast, onDismissToast, onClose,
  } = props;

  const [editingId, setEditingId] = useState<string | null>(null);
  const freightInputRef = useRef<HTMLInputElement>(null);

  useHardwareScanner(true, (code) => (step === 1 ? onStep1Submit(code) : onScanCode(code)));

  // Langkah 1: kolom kode Freight-In langsung fokus (scanner pun mengetik ke sana).
  // Langkah 2: lepaskan fokus supaya scan tertangkap oleh penangkap scanner global.
  useEffect(() => {
    if (step === 1) {
      setTimeout(() => freightInputRef.current?.focus(), 50);
    } else {
      (document.activeElement as HTMLElement | null)?.blur?.();
    }
  }, [step]);

  useEffect(() => { if (errorToast) playErrorBuzz(); }, [errorToast]);
  useEffect(() => { if (warnToast) playErrorBuzz(); }, [warnToast]);

  const pending = scannedPos.filter(e => !e.isSaved);
  const pendingPcs = pending.reduce((s, e) => s + entryPcs(e), 0);
  const totalPcs = scannedPos.reduce((s, e) => s + entryPcs(e), 0);
  const highlight = scannedPos.find(e => e.id === highlightId) || null;
  const activeFreight = activeKode ? freightInfo(activeKode) : null;
  const activeBatches = batches.filter(b => b.status === 'waiting' || b.status === 'running').length;

  const stepper = (
    <ol aria-label="Langkah" className="list-none m-0 p-0 flex items-center gap-3">
      <li className="flex items-center gap-2.5" aria-current={step === 1 ? 'step' : undefined}>
        {step === 1 ? (
          <span className="w-8 h-8 rounded-full bg-[#B8763A] text-white flex items-center justify-center font-bold font-['Inter']">1</span>
        ) : (
          <span className="w-8 h-8 rounded-full bg-[#2F7D5A] text-white flex items-center justify-center"><Check className="w-4 h-4 stroke-[3]" /></span>
        )}
        <span className="leading-tight">
          <span className={`block text-[14.5px] ${step === 1 ? 'font-bold' : 'font-semibold'} ${strong}`}>Freight-In</span>
          {step === 2 && (
            <span className={`block text-[12.5px] font-['Inter'] font-semibold ${muted}`}>{activeKode || 'Tanpa Freight-In'}</span>
          )}
        </span>
        {step === 2 && (
          <button type="button" onClick={onChangeFreight} className="ml-1 h-8 px-2.5 rounded-[8px] border border-[#E8E2D3] dark:border-[#37343F] text-[12.5px] font-semibold text-[#9A5F2A] dark:text-[#D89963] hover:bg-[#F5F1E7] dark:hover:bg-[#242230] cursor-pointer">
            Ganti
          </button>
        )}
      </li>
      <li aria-hidden="true" className={`w-14 h-[2px] ${step === 2 ? 'bg-[#2F7D5A]' : 'bg-[#E8E2D3] dark:bg-[#37343F]'}`} />
      <li className="flex items-center gap-2.5" aria-current={step === 2 ? 'step' : undefined}>
        <span className={`w-8 h-8 rounded-full flex items-center justify-center font-bold font-['Inter'] ${step === 2 ? 'bg-[#B8763A] text-white' : `border-2 border-[#D9D0BC] dark:border-[#48454F] ${muted}`}`}>2</span>
        <span className={`text-[14.5px] ${step === 2 ? `font-bold ${strong}` : `font-medium ${muted}`}`}>Scan Paket</span>
      </li>
    </ol>
  );

  const scanBanner = errorToast ? (
    <section aria-live="assertive" className="flex items-center gap-3.5 px-4 py-3.5 rounded-[14px] bg-[#6E2A3A] text-white">
      <AlertCircle className="w-6 h-6 shrink-0" />
      <div className="flex-1 min-w-0 text-[15px] font-medium">{errorToast}</div>
      <button type="button" onClick={onDismissToast} className="h-10 px-3.5 rounded-[10px] border border-white/50 text-[13.5px] font-semibold hover:bg-white/10 cursor-pointer">Tutup</button>
    </section>
  ) : warnToast ? (
    <section aria-live="polite" className="flex items-center gap-3.5 px-4 py-3.5 rounded-[14px] bg-[#FDF3DC] border border-[#EBCB85] text-[#5C3D00] dark:bg-[#3A2F17] dark:border-[#6B5320] dark:text-[#F1D79A]">
      <AlertCircle className="w-6 h-6 shrink-0" />
      <div className="flex-1 min-w-0 text-[15px] font-medium">{warnToast}</div>
      <button type="button" onClick={onDismissToast} className="h-10 px-3.5 rounded-[10px] border border-current/40 text-[13.5px] font-semibold cursor-pointer">Tutup</button>
    </section>
  ) : highlight ? (
    <section aria-live="polite" className="px-4 py-3.5 rounded-[14px] bg-[#2F7D5A] text-white flex flex-col gap-3">
      <div className="flex items-center gap-3.5">
        <Check className="w-6 h-6 shrink-0 stroke-[2.8]" />
        <div className="flex-1 min-w-0 text-[15.5px]">
          <b className="font-['Inter']">{entryResi(highlight)}</b> → <b className="font-['Inter']">{displayCode(highlight.purchaseCode, highlight.id)}</b>
          {' · '}{platformName(highlight.supplierId, highlight.supplierName)}{' · '}<b>{entryPcs(highlight)} pcs</b>
          {successToast && <div className="text-[13px] text-white/85 mt-0.5">{successToast}</div>}
        </div>
        {!highlight.isSaved && (
          <button type="button" onClick={() => onRemove(highlight.id)} className="h-10 px-3.5 rounded-[10px] border border-white/50 text-[13.5px] font-semibold hover:bg-white/10 cursor-pointer shrink-0">
            Hapus paket ini
          </button>
        )}
      </div>
      <ul aria-label="Buku dalam paket" className="list-none m-0 p-0 pl-[38px] flex flex-wrap gap-2">
        {entryItems(highlight).map((it: any) => {
          const q = itemQty(highlight, it.bookId);
          return (
            <li key={it.bookId} className={`flex items-center gap-2.5 pl-3 pr-1.5 py-1.5 rounded-[10px] ${q > 0 ? 'bg-white/15' : 'bg-white/5 opacity-70'}`}>
              <span className="text-[14.5px] font-semibold">{it.bookName}</span>
              <b className="text-[13px] font-['Inter'] bg-white text-[#1F6B48] rounded-[6px] px-2 py-0.5">×{q}</b>
            </li>
          );
        })}
      </ul>
    </section>
  ) : successToast ? (
    <section aria-live="polite" className="flex items-center gap-3 px-4 py-3 rounded-[14px] bg-[#2F7D5A]/10 border border-[#2F7D5A]/30 text-[#1F6B48] dark:text-[#75C49D] text-[14px] font-semibold">
      <Check className="w-5 h-5 shrink-0" />{successToast}
    </section>
  ) : null;

  const manualForm = (id: string, placeholder: string) => (
    <div className="relative flex-1 min-w-[260px]">
      <form
        className="flex gap-2"
        onSubmit={(e) => { e.preventDefault(); onSubmitSearch(); }}
      >
        <label htmlFor={id} className={sr}>Resi atau kode PO</label>
        <input
          id={id}
          type="text"
          autoComplete="off"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={placeholder}
          className={`flex-1 min-w-0 h-[50px] px-3.5 rounded-[12px] border border-[#D9D0BC] dark:border-[#48454F] bg-white dark:bg-[#1B1922] text-[15px] ${strong} placeholder:text-[#A19DAA] focus:outline-none focus:border-[#B8763A] focus:ring-2 focus:ring-[#B8763A]/20`}
        />
        <button type="submit" disabled={!query.trim()} className="h-[50px] px-5 rounded-[12px] bg-[#211F29] dark:bg-[#F4F2ED] text-white dark:text-[#211F29] text-[15px] font-bold cursor-pointer disabled:opacity-40 disabled:cursor-default">
          Tambah
        </button>
      </form>
      {query.trim() && suggestions.length > 0 && (
        <ul className={`absolute z-20 left-0 right-0 top-[56px] list-none m-0 p-1.5 rounded-[12px] shadow-[0_18px_40px_-18px_rgba(33,31,41,0.45)] max-h-72 overflow-y-auto ${card}`}>
          {suggestions.map(({ po, field, value, receivable }) => {
            const inQueue = scannedPos.some(e => e.id === po.id);
            return (
              <li key={po.id}>
                <button
                  type="button"
                  disabled={!receivable || inQueue}
                  onClick={() => { onPickSuggestion(po, value); setQuery(''); }}
                  className="w-full text-left flex items-center gap-3 px-3 py-2.5 rounded-[9px] hover:bg-[#F5F1E7] dark:hover:bg-[#242230] cursor-pointer disabled:cursor-default disabled:opacity-50"
                >
                  <b className={`font-['Inter'] text-[14px] ${strong}`}>{displayCode(po.purchaseCode, po.id)}</b>
                  <span className={`text-[13px] ${muted} truncate`}>{field}: {value} · {platformName(po.supplierId, po.supplierName)}</span>
                  <span className={`ml-auto text-[12px] font-semibold ${muted}`}>{inQueue ? 'Sudah di daftar' : receivable ? '' : 'Sudah diterima'}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );

  return (
    <div
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      className={overlayClassName}
    >
      <div className={`bg-[#F6F1EA] dark:bg-[#15131B] border border-[#E8E2D3] dark:border-[#37343F] rounded-[22px] shadow-[0_40px_80px_-30px_rgba(33,31,41,0.4)] w-full max-w-[1440px] h-[94vh] flex flex-col overflow-hidden relative my-auto font-['Lexend'] ${strong}`}>

        <header className="px-6 py-3.5 bg-white dark:bg-[#1B1922] border-b border-[#E8E2D3] dark:border-[#37343F] flex flex-wrap items-center gap-5 shrink-0">
          <h3 className="m-0 text-[19px] font-bold flex-1 basis-[180px]">Terima Barang</h3>
          {stepper}
          <div className="flex-1 basis-[180px] flex justify-end">
            <button type="button" onClick={onClose} aria-label="Tutup" className="w-11 h-11 rounded-[12px] border border-[#E8E2D3] dark:border-[#37343F] bg-white dark:bg-[#1B1922] flex items-center justify-center hover:bg-[#6E2A3A]/10 hover:text-[#6E2A3A] cursor-pointer">
              <X className="w-[18px] h-[18px] stroke-[2.2]" />
            </button>
          </div>
        </header>

        {step === 1 ? (
          <div className="flex-1 min-h-0 overflow-y-auto">
            <div className="w-full max-w-[740px] mx-auto px-6 py-8 flex flex-col gap-5">
              {errorToast && (
                <div role="alert" className="flex items-center gap-2.5 px-4 py-3 rounded-[12px] bg-[#6E2A3A]/10 border border-[#6E2A3A]/30 text-[#6E2A3A] dark:text-[#E29AA8] text-[14px] font-semibold">
                  <AlertCircle className="w-5 h-5 shrink-0" />{errorToast}
                </div>
              )}

              <section className="bg-white dark:bg-[#1B1922] border-2 border-[#2F7D5A] rounded-[20px] px-8 pt-8 pb-7 flex flex-col items-center text-center gap-2.5 shadow-[0_0_0_5px_rgba(47,125,90,0.12)]">
                <div className="w-20 h-20 rounded-full bg-[#2F7D5A]/12 text-[#2F7D5A] dark:text-[#75C49D] flex items-center justify-center motion-safe:animate-pulse">
                  <ScanLine className="w-10 h-10 stroke-[1.8]" />
                </div>
                <h2 className="m-0 mt-1.5 text-[26px] font-bold">Scan barcode Freight-In</h2>
                <p className={`m-0 text-[15.5px] max-w-[480px] ${muted}`}>
                  Arahkan scanner ke label Freight-In. Begitu terbaca, langsung pindah ke <b className={strong}>Langkah 2 · Scan Paket</b>.
                </p>
                <p className={`m-0 text-[13.5px] ${muted}`}>Yang terscan ternyata resi paket? Freight-In otomatis dilewati dan paketnya langsung masuk.</p>

                <div className={`w-full flex items-center gap-3 mt-4 mb-1 text-[12.5px] font-semibold tracking-[0.08em] ${muted}`}>
                  <span className="flex-1 h-px bg-[#E8E2D3] dark:bg-[#37343F]" />ATAU KETIK MANUAL<span className="flex-1 h-px bg-[#E8E2D3] dark:bg-[#37343F]" />
                </div>
                <form
                  className="w-full flex gap-2.5"
                  onSubmit={(e) => { e.preventDefault(); if (tempKode.trim()) onStep1Submit(tempKode); }}
                >
                  <label htmlFor="kode-freight-in" className={sr}>Kode Freight-In</label>
                  <input
                    id="kode-freight-in"
                    ref={freightInputRef}
                    type="text"
                    autoComplete="off"
                    value={tempKode}
                    onChange={(e) => setTempKode(e.target.value.toUpperCase())}
                    placeholder="Contoh: AX2612A004J"
                    className={`flex-1 min-w-0 h-[52px] px-4 rounded-[12px] border border-[#D9D0BC] dark:border-[#48454F] bg-white dark:bg-[#1B1922] font-['Inter'] font-semibold text-[16.5px] tracking-[0.02em] ${strong} placeholder:font-normal placeholder:text-[#A19DAA] focus:outline-none focus:border-[#B8763A] focus:ring-2 focus:ring-[#B8763A]/20`}
                  />
                  <button type="submit" disabled={!tempKode.trim()} className="h-[52px] px-6 rounded-[12px] bg-[#B8763A] hover:bg-[#A5672F] text-white text-[16px] font-bold flex items-center gap-2 cursor-pointer disabled:opacity-40 disabled:cursor-default">
                    Lanjut <ArrowRight className="w-[18px] h-[18px] stroke-[2.4]" />
                  </button>
                </form>
                <p className={`m-0 self-start text-[13px] ${muted}`}>Tekan Enter untuk lanjut.</p>
              </section>

              {freightRecords.length > 0 && (
                <section className={`${card} rounded-[16px] px-4 py-4`}>
                  <h4 className={`m-0 mb-2.5 text-[13px] font-bold tracking-[0.06em] ${muted}`}>ATAU PILIH YANG MASIH PENDING</h4>
                  <div className="grid grid-cols-2 gap-2 max-h-[232px] overflow-y-auto pr-0.5">
                    {freightRecords.map((f) => (
                      <button
                        key={f.id || f.freightCode}
                        type="button"
                        onClick={() => onStep1Submit(f.freightCode)}
                        className="text-left min-h-[52px] px-3.5 py-2 rounded-[12px] border border-[#E8E2D3] dark:border-[#37343F] bg-white dark:bg-[#1B1922] hover:bg-[#B8763A]/8 hover:border-[#B8763A]/40 flex items-center gap-2.5 cursor-pointer"
                      >
                        <b className="font-['Inter'] text-[14.5px] text-[#9A5F2A] dark:text-[#D89963]">{f.freightCode}</b>
                        <span className={`ml-auto text-[13.5px] ${muted}`}>{f.totalKg ?? '-'} Kg · {formatMoney(f.ratePerKg || 0)}</span>
                      </button>
                    ))}
                  </div>
                </section>
              )}

              <button
                type="button"
                onClick={onSkipFreight}
                className={`min-h-[56px] rounded-[14px] border border-dashed border-[#C9BCAE] dark:border-[#48454F] bg-transparent hover:bg-white/60 dark:hover:bg-[#1B1922] text-[15.5px] font-semibold flex items-center justify-center gap-2.5 cursor-pointer ${strong}`}
              >
                Tidak ada Freight-In? <b className="text-[#9A5F2A] dark:text-[#D89963]">Lewati, langsung scan paket</b>
                <ArrowRight className="w-[18px] h-[18px] stroke-[2.4] text-[#9A5F2A] dark:text-[#D89963]" />
              </button>

              {batches.length > 0 && (
                <section aria-label="Proses terima barang" className={`${card} rounded-[16px] overflow-hidden`}>
                  <div className="px-[18px] py-3.5 border-b border-[#E8E2D3] dark:border-[#37343F]">
                    <h4 className="m-0 text-[15px] font-bold">Proses terima barang sebelumnya</h4>
                    <p className={`m-0 mt-0.5 text-[13px] ${muted}`}>Masih bisa dilihat dan di-Stop. Panel ini juga ada di Langkah 2.</p>
                  </div>
                  {batches.map(b => (
                    <BatchCard key={b.id} batch={b} platformName={platformName}
                      onStop={onStopBatch} onResume={onResumeBatch} onTakeBack={onTakeBackBatch} onDismiss={onDismissBatch} />
                  ))}
                </section>
              )}
            </div>
          </div>
        ) : (
          <>
            <div className="flex-1 min-h-0 overflow-y-auto">
              <div className="w-full max-w-[1400px] mx-auto px-6 py-6 flex flex-wrap items-start gap-5">
                <div className="flex-[999_1_620px] min-w-0 flex flex-col gap-4">
                  {cameraOn ? (
                    <section className="bg-white dark:bg-[#1B1922] border-2 border-[#34568B] rounded-[18px] p-5 shadow-[0_0_0_5px_rgba(52,86,139,0.12)] flex flex-wrap gap-5">
                      <div className="relative flex-[1_1_320px] min-h-[240px] rounded-[14px] overflow-hidden bg-[#1E1B19]">
                        {isSwitchingCamera && (
                          <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-2 bg-black/55 text-white text-[13px] font-medium">
                            <Loader2 className="w-5 h-5 animate-spin" />Mengganti kamera…
                          </div>
                        )}
                        <div aria-hidden="true" className="absolute inset-x-[14%] top-[27%] bottom-[27%] border-[3px] border-white/85 rounded-[12px] z-20 pointer-events-none">
                          <div className="absolute left-[6%] right-[6%] top-1/2 h-[2px] bg-[#F04438] shadow-[0_0_10px_#F04438]" />
                        </div>
                        <div id="bulk-qr-reader" className={`w-full h-full min-h-[240px] ${cameraFacing === 'user' ? 'video-mirror-user' : 'video-mirror-environment'}`} />
                      </div>
                      <div className="flex-[1_1_240px] flex flex-col gap-3">
                        <span className="self-start inline-flex items-center gap-2 px-3 h-8 rounded-full bg-[#34568B]/12 text-[#34568B] dark:text-[#9DB6E3] text-[13.5px] font-semibold">
                          <span className="w-2 h-2 rounded-full bg-[#34568B]" />Kamera laptop aktif
                        </span>
                        <h2 className="m-0 text-[21px] font-bold">Arahkan label resi ke kamera</h2>
                        <p className={`m-0 text-[14.5px] ${muted}`}>Pegang paket ±15 cm dari layar, barcode di dalam kotak. Terbaca = bunyi bip dan masuk daftar.</p>
                        <div className="flex flex-wrap gap-2">
                          <button type="button" onClick={onToggleCamera} className={`h-11 px-3.5 rounded-[10px] border border-[#D9D0BC] dark:border-[#48454F] bg-white dark:bg-[#1B1922] text-[14px] font-semibold flex items-center gap-2 cursor-pointer ${strong}`}>
                            <RefreshCw className="w-4 h-4" />Ganti kamera
                          </button>
                          <button type="button" onClick={() => setCameraOn(false)} className={`h-11 px-3.5 rounded-[10px] border border-[#D9D0BC] dark:border-[#48454F] bg-white dark:bg-[#1B1922] text-[14px] font-semibold flex items-center gap-2 cursor-pointer ${strong}`}>
                            <ScanLine className="w-4 h-4" />Kembali ke scanner
                          </button>
                        </div>
                        <div className="mt-auto flex">{manualForm('resi-manual-cam', 'Atau ketik resi / kode PO')}</div>
                      </div>
                    </section>
                  ) : (
                    <section className="bg-white dark:bg-[#1B1922] border-2 border-[#2F7D5A] rounded-[18px] px-6 py-5 shadow-[0_0_0_5px_rgba(47,125,90,0.12)] flex flex-col gap-4">
                      <div className="flex items-center gap-4">
                        <div className="w-[60px] h-[60px] shrink-0 rounded-[16px] bg-[#2F7D5A]/12 text-[#2F7D5A] dark:text-[#75C49D] flex items-center justify-center">
                          <ScanLine className="w-[30px] h-[30px] stroke-[1.8]" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <h2 className="m-0 text-[23px] font-bold">Scan resi di label paket</h2>
                          <p className={`m-0 mt-0.5 text-[14.5px] ${muted}`}>Setiap paket yang terbaca langsung masuk daftar di bawah. Tidak perlu klik apa pun.</p>
                        </div>
                        <span className="inline-flex items-center gap-2 px-3 h-[34px] rounded-full bg-[#2F7D5A]/12 text-[#1F6B48] dark:text-[#75C49D] text-[13.5px] font-semibold whitespace-nowrap">
                          <span className="w-2 h-2 rounded-full bg-[#2F7D5A] motion-safe:animate-pulse" />Siap scan
                        </span>
                      </div>
                      <div className={`flex items-center gap-3 text-[12.5px] font-semibold tracking-[0.08em] ${muted}`}>
                        <span className="flex-1 h-px bg-[#E8E2D3] dark:bg-[#37343F]" />SCANNER BERMASALAH?<span className="flex-1 h-px bg-[#E8E2D3] dark:bg-[#37343F]" />
                      </div>
                      <div className="flex flex-wrap gap-2.5">
                        <button type="button" onClick={() => setCameraOn(true)} className={`h-[50px] px-4 rounded-[12px] border border-[#D9D0BC] dark:border-[#48454F] bg-[#FBF8F3] dark:bg-[#242230] text-[15px] font-semibold flex items-center gap-2.5 cursor-pointer hover:border-[#B8763A]/50 ${strong}`}>
                          <Camera className="w-5 h-5" />Scan pakai kamera laptop
                        </button>
                        {manualForm('resi-manual', 'Ketik resi / kode PO lalu Enter')}
                      </div>
                    </section>
                  )}

                {scanBanner}

                <section className={`${card} rounded-[18px] overflow-hidden`}>
                  <div className="flex items-center gap-2.5 px-5 py-3.5 border-b border-[#E8E2D3] dark:border-[#37343F]">
                    <h2 className="m-0 text-[16.5px] font-bold flex-1">Paket yang sudah discan <span className={`font-medium ${muted}`}>({scannedPos.length})</span></h2>
                    {scannedPos.length > 0 && <span className={`text-[13.5px] ${muted}`}>Terbaru di atas</span>}
                  </div>
                  {scannedPos.length === 0 ? (
                    <div className="px-6 py-12 flex flex-col items-center gap-2 text-center">
                      <PackageCheck className={`w-9 h-9 ${muted}`} />
                      <p className="m-0 text-[15.5px] font-semibold">Belum ada paket</p>
                      <p className={`m-0 text-[14px] ${muted}`}>Scan resi paket pertama untuk mulai.</p>
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[700px] border-separate border-spacing-0 text-[14.5px]">
                        <thead>
                          <tr className={`text-left text-[12px] font-semibold uppercase tracking-[0.06em] ${muted}`}>
                            {['#', 'Resi', 'PO · Supplier', 'Buku dalam paket', 'Status', ''].map((h, i) => (
                              <th key={i} scope="col" className="px-3.5 py-2.5 bg-[#FBF8F3] dark:bg-[#242230] border-b border-[#E8E2D3] dark:border-[#37343F] font-semibold whitespace-nowrap">{h}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {scannedPos.map((entry, idx) => {
                            const items = entryItems(entry);
                            const pcs = entryPcs(entry);
                            const need = entryNeed(entry);
                            const exceeded = hasExceeded(entry);
                            const prevReceived = items.reduce((s: number, it: any) => s + (it.qtyReceived || 0), 0);
                            const isHi = entry.id === highlightId;
                            const isEditing = editingId === entry.id;
                            const td = `px-3.5 py-3 align-top border-b border-[#F0E9DF] dark:border-[#2C2A38] ${isHi ? 'bg-[#2F7D5A]/[0.07]' : ''}`;
                            const status = entry.isSaved
                              ? <span className={`${pill} bg-[#2F7D5A]/13 text-[#1F6B48] dark:text-[#75C49D]`}>Tersimpan</span>
                              : exceeded
                                ? <span className={`${pill} bg-[#6E2A3A]/12 text-[#6E2A3A] dark:text-[#E29AA8]`}>Melebihi pesanan</span>
                                : pcs === 0
                                  ? <span className={`${pill} bg-[#EFEADC] dark:bg-[#2C2A38] ${muted}`}>Belum ada jumlah</span>
                                  : pcs < need
                                    ? <span className={`${pill} bg-[#B8763A]/14 text-[#8A5A00] dark:text-[#D89963]`}>Kurang {need - pcs}</span>
                                    : <span className={`${pill} bg-[#2F7D5A]/13 text-[#1F6B48] dark:text-[#75C49D]`}>Sesuai pesanan</span>;
                            return (
                              <React.Fragment key={entry.id}>
                                <tr>
                                  <td className={`${td} ${muted} font-['Inter']`}>{scannedPos.length - idx}</td>
                                  <td className={`${td} font-['Inter'] font-medium text-[13.5px] whitespace-nowrap`}>{entryResi(entry)}</td>
                                  <td className={td}>
                                    <div className="font-['Inter'] font-bold whitespace-nowrap">{displayCode(entry.purchaseCode, entry.id)}</div>
                                    <div className={`text-[13px] ${muted}`}>{platformName(entry.supplierId, entry.supplierName)}</div>
                                  </td>
                                  <td className={td}>
                                    <ul className="list-none m-0 p-0 flex flex-col gap-1 text-[14px] max-w-[380px]">
                                      {items.map((it: any) => {
                                        const q = itemQty(entry, it.bookId);
                                        return (
                                          <li key={it.bookId} className={`flex justify-between gap-3 ${q === 0 ? muted : ''}`}>
                                            <span>{it.bookName}</span><b className="font-['Inter'] whitespace-nowrap">×{q}</b>
                                          </li>
                                        );
                                      })}
                                    </ul>
                                    {prevReceived > 0 && (
                                      <div className="mt-1 text-[12.5px] text-[#8A5A00] dark:text-[#D89963]">{prevReceived} pcs sudah diterima sebelumnya</div>
                                    )}
                                  </td>
                                  <td className={td}>{status}</td>
                                  <td className={`${td} text-right whitespace-nowrap`}>
                                    {!entry.isSaved && (
                                      <div className="inline-flex gap-1.5">
                                        <button type="button" onClick={() => setEditingId(isEditing ? null : entry.id)} aria-expanded={isEditing} className={`h-9 px-2.5 rounded-[8px] border text-[13.5px] font-semibold flex items-center gap-1.5 cursor-pointer ${isEditing ? 'border-[#B8763A] bg-[#B8763A]/10 text-[#9A5F2A] dark:text-[#D89963]' : `border-[#E8E2D3] dark:border-[#37343F] bg-white dark:bg-[#1B1922] ${strong}`}`}>
                                          <Pencil className="w-3.5 h-3.5" />Ubah
                                        </button>
                                        <button type="button" onClick={() => onRemove(entry.id)} aria-label={`Hapus ${displayCode(entry.purchaseCode, entry.id)} dari daftar`} className={`w-9 h-9 rounded-[8px] border border-[#E8E2D3] dark:border-[#37343F] bg-white dark:bg-[#1B1922] flex items-center justify-center hover:text-[#6E2A3A] hover:border-[#6E2A3A]/40 cursor-pointer ${muted}`}>
                                          <Trash2 className="w-4 h-4" />
                                        </button>
                                      </div>
                                    )}
                                  </td>
                                </tr>
                                {isEditing && !entry.isSaved && (
                                  <tr>
                                    <td colSpan={6} className="px-4 py-4 bg-[#FBF8F3] dark:bg-[#242230] border-b border-[#E8E2D3] dark:border-[#37343F]">
                                      <div className="flex flex-col gap-2.5 max-w-[760px] ml-auto mr-auto">
                                        {items.map((it: any) => {
                                          const q = itemQty(entry, it.bookId);
                                          const left = Math.max(0, (it.qty || 0) - (it.qtyReceived || 0));
                                          return (
                                            <div key={it.bookId} className={`flex items-center gap-3 px-3.5 py-2.5 rounded-[12px] ${card}`}>
                                              <div className="flex-1 min-w-0">
                                                <div className="text-[14.5px] font-semibold">{it.bookName}</div>
                                                <div className={`text-[12.5px] ${muted}`}>Pesan {it.qty} · belum diterima {left}</div>
                                              </div>
                                              <button type="button" disabled={q <= 0} onClick={() => onSetQty(entry.id, it.bookId, String(Math.max(0, q - 1)))} aria-label={`Kurangi ${it.bookName}`} className="w-10 h-10 rounded-[10px] border border-[#D9D0BC] dark:border-[#48454F] bg-white dark:bg-[#1B1922] text-[18px] font-bold cursor-pointer disabled:opacity-40 disabled:cursor-default">−</button>
                                              <label className="sr-only" htmlFor={`qty-${entry.id}-${it.bookId}`}>Jumlah diterima {it.bookName}</label>
                                              <input
                                                id={`qty-${entry.id}-${it.bookId}`}
                                                type="text"
                                                inputMode="numeric"
                                                value={entry.receiveItemsState?.[it.bookId]?.qtyReceivedThisTime ?? '0'}
                                                onChange={(e) => onSetQty(entry.id, it.bookId, e.target.value.replace(/\D/g, ''))}
                                                className={`w-14 h-10 text-center rounded-[10px] border border-[#D9D0BC] dark:border-[#48454F] bg-white dark:bg-[#1B1922] font-['Inter'] font-bold text-[15px] ${strong} focus:outline-none focus:border-[#B8763A]`}
                                              />
                                              <button type="button" disabled={q >= (it.qty || 0)} onClick={() => onSetQty(entry.id, it.bookId, String(Math.min(it.qty || 0, q + 1)))} aria-label={`Tambah ${it.bookName}`} className="w-10 h-10 rounded-[10px] border border-[#D9D0BC] dark:border-[#48454F] bg-white dark:bg-[#1B1922] text-[18px] font-bold cursor-pointer disabled:opacity-40 disabled:cursor-default">+</button>
                                            </div>
                                          );
                                        })}
                                        <div className="flex justify-end gap-2 pt-1">
                                          <button type="button" onClick={() => setEditingId(null)} className={`h-10 px-4 rounded-[10px] border border-[#E8E2D3] dark:border-[#37343F] bg-white dark:bg-[#1B1922] text-[14px] font-semibold cursor-pointer ${strong}`}>Selesai</button>
                                          <button type="button" disabled={exceeded || pcs === 0} onClick={() => { onSaveOne(entry.id); setEditingId(null); }} className="h-10 px-4 rounded-[10px] bg-[#211F29] dark:bg-[#F4F2ED] text-white dark:text-[#211F29] text-[14px] font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-default">Simpan PO ini saja</button>
                                        </div>
                                      </div>
                                    </td>
                                  </tr>
                                )}
                              </React.Fragment>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                  {scannedPos.length > 0 && (
                    <p className={`m-0 px-5 py-3 border-t border-[#E8E2D3] dark:border-[#37343F] bg-[#FBF8F3] dark:bg-[#242230] text-[13.5px] ${muted}`}>
                      Isi paket beda dari pesanan? Klik <b className={strong}>Ubah</b> untuk mengatur jumlah per judul. Selain itu, semua dianggap diterima lengkap.
                    </p>
                  )}
                </section>
                </div>

                <aside aria-label="Proses terima barang" className={`flex-[1_1_320px] max-w-[380px] min-w-0 ${card} rounded-[18px] overflow-hidden`}>
                  <div className="px-[18px] py-4 border-b border-[#E8E2D3] dark:border-[#37343F]">
                    <h2 className="m-0 text-[16.5px] font-bold">Proses terima barang</h2>
                    <p className={`m-0 mt-0.5 text-[13.5px] ${muted}`}>Berjalan sendiri. Tetap jalan saat Anda scan paket lain, menutup jendela ini, atau pindah menu.</p>
                  </div>
                  <div className={`px-[18px] py-3 border-b border-[#F0E9DF] dark:border-[#2C2A38] text-[13.5px] ${muted}`}>
                    {activeKode ? (
                      <>Ongkir <b className={`font-['Inter'] ${strong}`}>{activeKode}</b>
                        {activeFreight && <> ({formatMoney(activeFreight.ratePerKg || 0)} × {activeFreight.totalKg ?? 0} Kg)</>} dibagi ke PO yang diterima.</>
                    ) : 'Tanpa Freight-In: tidak ada ongkir yang dialokasikan.'}
                  </div>
                  {batches.length === 0 ? (
                    <p className={`m-0 px-[18px] py-6 text-[14px] text-center ${muted}`}>Belum ada proses. Setelah Anda menekan <b className={strong}>Terima</b>, prosesnya tampil di sini dan Anda bisa langsung lanjut scan.</p>
                  ) : (
                    <div className="max-h-[calc(94vh-260px)] overflow-y-auto">
                      {batches.map(b => (
                        <BatchCard key={b.id} batch={b} platformName={platformName}
                          onStop={onStopBatch} onResume={onResumeBatch} onTakeBack={onTakeBackBatch} onDismiss={onDismissBatch} />
                      ))}
                    </div>
                  )}
                </aside>
              </div>
            </div>

            <footer className="shrink-0 bg-white dark:bg-[#1B1922] border-t border-[#E8E2D3] dark:border-[#37343F] px-6 py-3.5 flex flex-wrap items-center gap-3.5">
              <button type="button" onClick={onChangeFreight} className={`h-[52px] px-4 rounded-[12px] border border-[#E8E2D3] dark:border-[#37343F] bg-white dark:bg-[#1B1922] text-[15px] font-semibold flex items-center gap-2 cursor-pointer ${strong}`}>
                <ArrowLeft className="w-[18px] h-[18px]" />Langkah 1
              </button>
              <span className={`flex-1 basis-[220px] text-[14.5px] ${muted}`}>
                <b className={strong}>{pending.length} paket baru · {pendingPcs} pcs</b>
                {activeBatches > 0 && <> · {activeBatches} batch sedang diproses</>}
              </span>
              <button type="button" disabled={pending.length === 0} onClick={onQueueBatch} className="min-h-[56px] px-6 py-1.5 rounded-[14px] bg-[#B8763A] hover:bg-[#A5672F] text-white flex items-center gap-3 text-left cursor-pointer disabled:opacity-40 disabled:cursor-default">
                <Check className="w-5 h-5 stroke-[2.6] shrink-0" />
                <span>
                  <span className="block text-[16.5px] font-bold">Terima {pending.length} paket</span>
                  <span className="block text-[12.5px] text-white/90">diproses di latar belakang · scan bisa lanjut</span>
                </span>
              </button>
            </footer>
          </>
        )}
      </div>
    </div>
  );
};

export default PurchaseBulkReceiveDesktop;
