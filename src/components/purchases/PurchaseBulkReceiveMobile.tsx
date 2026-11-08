import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Truck, ChevronDown, SwitchCamera, Search, Check, Pencil, Minus, Plus, Loader2 } from 'lucide-react';

// "Terima Barang Massal" versi mobile (desain B2 · kamera penuh). Semua state, kamera
// (html5-qrcode di #bulk-qr-reader) dan proses simpan tetap milik PurchasesTab.
export interface PurchaseBulkReceiveMobileProps {
  step: number;
  freightRecords: any[];
  tempKode: string;
  setTempKode: (v: string) => void;
  activeKode: string;
  onUseFreight: () => void;
  onSkipFreight: () => void;
  onChangeFreight: () => void;
  cameraFacing: string;
  isSwitchingCamera: boolean;
  onToggleCamera: () => void;
  query: string;
  setQuery: (v: string) => void;
  suggestions: Array<{ po: any; field: string; value: string; receivable: boolean }>;
  onPickSuggestion: (po: any, value: string) => void;
  onSubmitSearch: () => void;
  scannedPos: any[];
  expandedId: string | null;
  setExpandedId: (id: string | null) => void;
  platformName: (supplierId: string, fallback?: string) => string;
  onRemove: (id: string) => void;
  onSetQty: (entryId: string, bookId: string, value: string) => void;
  onSaveOne: (entryId: string) => void;
  hasExceeded: (entry: any) => boolean;
  onAcceptAll: () => void;
  isAcceptingAll: boolean;
  acceptAllDone: boolean;
  successToast: string | null;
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
const entryPcs = (entry: any) => entryItems(entry).reduce((sum: number, it: any) => {
  const st = entry.receiveItemsState?.[it.bookId];
  return sum + (st?.isCancelled ? 0 : Number(st?.qtyReceivedThisTime || '0') || 0);
}, 0);
const entryNeed = (entry: any) => entryItems(entry).reduce((sum: number, it: any) => sum + Math.max(0, (it.qty || 0) - (it.qtyReceived || 0)), 0);

export const PurchaseBulkReceiveMobile: React.FC<PurchaseBulkReceiveMobileProps> = (props) => {
  const {
    step, freightRecords, tempKode, setTempKode, activeKode, onUseFreight, onSkipFreight, onChangeFreight,
    cameraFacing, isSwitchingCamera, onToggleCamera, query, setQuery, suggestions, onPickSuggestion, onSubmitSearch,
    scannedPos, expandedId, setExpandedId, platformName, onRemove, onSetQty, onSaveOne, hasExceeded,
    onAcceptAll, isAcceptingAll, acceptAllDone, successToast, errorToast, onDismissToast, onClose,
  } = props;
  const [isSheetBig, setIsSheetBig] = useState(false);

  const pending = scannedPos.filter(e => !e.isSaved);
  const pendingPcs = pending.reduce((sum, e) => sum + entryPcs(e), 0);
  const selectedFreight = freightRecords.find(f => f.freightCode === tempKode);
  const toast = errorToast || successToast;

  // Portal ke body: animasi masuk .kbi-main memakai transform, yang membuat `fixed` terkunci ke area halaman
  return createPortal(
    <div className="fixed inset-0 z-[10000] md:hidden bg-[#0B1714] font-['Nunito'] [&_button]:[font-family:inherit] [&_input]:[font-family:inherit] tabular-nums text-[#10261F] overflow-hidden">
      {/* Kamera */}
      <div className="absolute inset-0 bg-[radial-gradient(90%_60%_at_50%_35%,#1E3A32,#08110E_75%)]">
        {step === 2 && (
          <div
            id="bulk-qr-reader"
            className={`kbi-bulk-cam absolute inset-0 ${cameraFacing === 'user' ? 'video-mirror-user' : 'video-mirror-environment'}`}
          />
        )}
        {step === 2 && (
          <>
            <div className="pointer-events-none absolute left-1/2 top-[34%] w-[250px] h-[170px] -translate-x-1/2 -translate-y-1/2 rounded-[26px] shadow-[0_0_0_2000px_rgba(0,0,0,0.35)]">
              {(['top-0 left-0 border-t-[3px] border-l-[3px] rounded-tl-[26px]', 'top-0 right-0 border-t-[3px] border-r-[3px] rounded-tr-[26px]', 'bottom-0 left-0 border-b-[3px] border-l-[3px] rounded-bl-[26px]', 'bottom-0 right-0 border-b-[3px] border-r-[3px] rounded-br-[26px]']).map((c) => (
                <span key={c} className={`absolute w-12 h-12 border-[#6EE7B7] ${c}`} />
              ))}
              <span className="absolute left-5 right-5 top-1/2 h-0.5 bg-gradient-to-r from-transparent via-[#6EE7B7] to-transparent" />
            </div>
            <p className="pointer-events-none absolute left-0 right-0 top-[calc(34%+100px)] text-center text-[14px] font-semibold text-[#D1FAE5]">
              {isSwitchingCamera ? 'Mengganti kamera…' : 'Arahkan ke barcode resi atau PO'}
            </p>
          </>
        )}
      </div>

      {/* Bar atas */}
      <div className="absolute left-4 right-4 top-[calc(env(safe-area-inset-top,0px)+16px)] flex items-center gap-2.5 z-[2]">
        <button type="button" onClick={onClose} className="w-[46px] h-[46px] rounded-full bg-white/15 backdrop-blur-md border border-white/20 text-white flex items-center justify-center shrink-0 cursor-pointer" aria-label="Tutup">
          <X className="w-[18px] h-[18px]" strokeWidth={2.2} />
        </button>
        <button type="button" onClick={onChangeFreight} disabled={step === 1} className="flex-1 min-w-0 h-[46px] rounded-full bg-white/15 backdrop-blur-md border border-white/20 text-white flex items-center gap-2 px-4 text-[14px] font-semibold cursor-pointer disabled:cursor-default">
          <Truck className="w-[17px] h-[17px] text-[#6EE7B7] shrink-0" strokeWidth={2.2} />
          <span className="flex-1 min-w-0 text-left truncate">{step === 1 ? 'Terima Barang Massal' : activeKode ? `Freight-In ${activeKode}` : 'Tanpa Freight-In'}</span>
          {step === 2 && <ChevronDown className="w-4 h-4 shrink-0" />}
        </button>
        {step === 2 && (
          <button type="button" onClick={onToggleCamera} className="w-[46px] h-[46px] rounded-full bg-white/15 backdrop-blur-md border border-white/20 text-white flex items-center justify-center shrink-0 cursor-pointer" aria-label="Ganti kamera depan/belakang">
            <SwitchCamera className="w-[18px] h-[18px]" strokeWidth={2.2} />
          </button>
        )}
      </div>

      {toast && (
        <button type="button" onClick={onDismissToast} aria-label="Tutup pesan" role="status" className={`absolute left-4 right-4 text-left cursor-pointer top-[calc(env(safe-area-inset-top,0px)+76px)] z-[5] rounded-2xl px-4 py-3 text-[14px] font-semibold flex items-center gap-2.5 shadow-[0_10px_30px_-10px_rgba(0,0,0,0.6)] ${errorToast ? 'bg-[#FDECEA] text-[#B42318]' : 'bg-white text-[#10261F]'}`}>
          <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${errorToast ? 'bg-[#B42318]' : 'bg-[#047857]'}`} />
          <span className="flex-1">{toast}</span>
          <X className="w-4 h-4 shrink-0 opacity-60" />
        </button>
      )}

      {step === 1 ? (
        /* Langkah 1: pilih Freight-In */
        <section className="absolute left-0 right-0 bottom-0 h-[74%] z-[3] bg-white rounded-t-[30px] flex flex-col shadow-[0_-20px_40px_-20px_rgba(0,0,0,0.6)]" aria-label="Pilih Freight-In">
          <div className="mx-auto w-[42px] h-[5px] rounded-full bg-[#D3E4DD] mt-2.5 mb-0.5 shrink-0" />
          <div className="px-5 pt-1.5 pb-2 shrink-0">
            <h2 className="text-[20px] font-extrabold">Pilih Freight-In</h2>
            <p className="text-[13.5px] text-[#536861] mt-0.5">Biaya kirim dibagi proporsional ke PO yang diterima</p>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto px-5 py-2 space-y-2">
            {freightRecords.length === 0 && (
              <p className="py-4 text-center text-[14px] text-[#536861]">Tidak ada Freight-In pending</p>
            )}
            {freightRecords.map((f) => {
              const isOn = tempKode === f.freightCode;
              return (
                <button
                  key={f.id || f.freightCode}
                  type="button"
                  aria-pressed={isOn}
                  onClick={() => setTempKode(isOn ? '' : f.freightCode)}
                  className={`w-full flex items-center gap-3 px-3.5 py-3 rounded-[18px] border-[1.5px] text-left cursor-pointer ${isOn ? 'border-[#047857] bg-[#F0F8F4]' : 'border-[#DCEDE6] bg-white'}`}
                >
                  <span className={`w-[22px] h-[22px] rounded-full flex items-center justify-center shrink-0 ${isOn ? 'bg-gradient-to-br from-[#047857] to-[#0E7490] text-white' : 'border-2 border-[#BCD3C9]'}`}>
                    {isOn && <Check className="w-3 h-3" strokeWidth={4} />}
                  </span>
                  <span className="min-w-0">
                    <b className="block text-[15px] font-bold">{f.freightCode}</b>
                    <small className="text-[12.5px] text-[#536861]">
                      {f.totalKg || 0} Kg · Rp {Number(f.ratePerKg || 0).toLocaleString('id-ID')}/Kg{f.date ? ` · ${f.date}` : ''}
                    </small>
                  </span>
                </button>
              );
            })}
            <label className="flex items-center gap-2.5 h-[50px] rounded-2xl bg-[#F0F8F4] px-3.5 mt-1.5">
              <Pencil className="w-[18px] h-[18px] text-[#047857] shrink-0" strokeWidth={2.2} />
              <input
                type="text"
                value={selectedFreight ? '' : tempKode}
                onChange={(e) => setTempKode(e.target.value.toUpperCase())}
                placeholder="Atau ketik kode manual"
                aria-label="Kode Freight-In manual"
                className="flex-1 min-w-0 bg-transparent border-none outline-none text-[15px] uppercase placeholder:normal-case placeholder:text-[#8A9A93]"
              />
            </label>
            {selectedFreight && (
              <p className="pt-1 text-[13px] font-semibold text-[#047857]">
                Biaya Rp {((selectedFreight.totalKg || 0) * (selectedFreight.ratePerKg || 0)).toLocaleString('id-ID')} dibagi proporsional
              </p>
            )}
          </div>
          <div className="shrink-0 px-5 pt-3 pb-[calc(env(safe-area-inset-bottom,0px)+20px)] border-t border-[#DCEDE6] flex gap-2.5">
            {tempKode.trim() ? (
              <>
                <button type="button" onClick={onSkipFreight} className="min-h-[52px] px-4 rounded-[18px] bg-[#E0F4EC] text-[#047857] text-[14.5px] font-bold cursor-pointer">Lewati</button>
                <button type="button" onClick={onUseFreight} className="flex-1 min-h-[52px] rounded-[18px] bg-gradient-to-r from-[#047857] to-[#0E7490] text-white text-[15px] font-bold cursor-pointer">Pakai & mulai scan</button>
              </>
            ) : (
              <button type="button" onClick={onSkipFreight} className="flex-1 min-h-[52px] rounded-[18px] bg-gradient-to-r from-[#047857] to-[#0E7490] text-white text-[15px] font-bold cursor-pointer">Lewati, scan tanpa freight-in</button>
            )}
          </div>
        </section>
      ) : (
        /* Langkah 2: antrean di lembar bawah */
        <section
          className={`absolute left-0 right-0 bottom-0 z-[3] bg-white rounded-t-[30px] flex flex-col shadow-[0_-20px_40px_-20px_rgba(0,0,0,0.6)] transition-[height] duration-200 ${isSheetBig ? 'h-[78%]' : 'h-[44%]'}`}
          aria-label="Antrean penerimaan"
        >
          <button type="button" onClick={() => setIsSheetBig(!isSheetBig)} className="shrink-0 pt-2.5 pb-1 cursor-pointer" aria-label="Perbesar atau perkecil antrean">
            <span className="block mx-auto w-[42px] h-[5px] rounded-full bg-[#D3E4DD]" />
          </button>
          <div className="shrink-0 px-5 pt-1 pb-2.5 space-y-3">
            <div className="flex items-baseline justify-between">
              <h2 className="text-[20px] font-extrabold">Antrean</h2>
              <span className="text-[13.5px] text-[#536861]">{pending.length} PO · {pendingPcs} pcs</span>
            </div>
            <label className="flex items-center gap-2.5 h-[50px] rounded-2xl bg-[#F0F8F4] px-3.5">
              <Search className="w-[18px] h-[18px] text-[#536861] shrink-0" strokeWidth={2.2} />
              <input
                type="text"
                value={query}
                onChange={(e) => { setQuery(e.target.value); setIsSheetBig(true); }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') { e.preventDefault(); onSubmitSearch(); }
                  else if (e.key === 'Escape' && query) setQuery('');
                }}
                placeholder="Ketik No. PO, order, atau resi"
                aria-label="Cari PO berdasarkan kode PO, nomor pembelian, atau nomor resi"
                className="flex-1 min-w-0 bg-transparent border-none outline-none text-[15px] placeholder:text-[#8A9A93]"
              />
            </label>
            {query.trim() && (
              <div className="rounded-2xl border-[1.5px] border-[#DCEDE6] overflow-hidden max-h-48 overflow-y-auto divide-y divide-[#DCEDE6]">
                {suggestions.length === 0 ? (
                  <p className="px-3.5 py-3 text-[13.5px] text-[#536861]">Tidak ada PO yang cocok. Tekan Enter untuk mencari sebagai barcode / ISBN buku.</p>
                ) : suggestions.map(({ po, field, value, receivable }) => {
                  const inQueue = scannedPos.some(e => e.id === po.id);
                  return (
                    <button
                      key={po.id}
                      type="button"
                      disabled={!receivable || inQueue}
                      onClick={() => { onPickSuggestion(po, value); setQuery(''); }}
                      className="w-full flex items-center justify-between gap-3 px-3.5 py-3 bg-white text-left cursor-pointer disabled:cursor-default"
                    >
                      <span className="min-w-0">
                        <b className="block text-[15px] font-bold">{displayCode(po.purchaseCode, po.id)}</b>
                        <small className="block text-[12.5px] text-[#536861] truncate">{field} {value}</small>
                      </span>
                      <span className={`text-[13.5px] font-semibold shrink-0 ${receivable && !inQueue ? 'text-[#047857]' : 'text-[#8A9A93]'}`}>
                        {inQueue ? 'Di antrean' : receivable ? '+ Antrean' : 'Sudah diterima'}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto px-4">
            {scannedPos.length === 0 && (
              <p className="py-5 text-center text-[14px] text-[#536861]">Belum ada PO. Arahkan kamera ke barcode.</p>
            )}
            {scannedPos.map((entry) => {
              const items = entryItems(entry);
              const pcs = entryPcs(entry);
              const need = entryNeed(entry) || 1;
              const isOpen = expandedId === entry.id;
              const exceeded = hasExceeded(entry);
              const pill = entry.isSaved
                ? { text: 'Tersimpan', cls: 'bg-[#E0F4EC] text-[#047857]' }
                : exceeded ? { text: 'Melebihi pesanan', cls: 'bg-[#FDECEA] text-[#B42318]' }
                : pcs >= need ? { text: 'Lengkap', cls: 'bg-[#D1FAE5] text-[#065F46]' }
                : pcs === 0 ? { text: 'Belum diisi', cls: 'bg-[#F1F5F3] text-[#536861]' }
                : { text: 'Sebagian', cls: 'bg-[#FEF3C7] text-[#92400E]' };
              return (
                <div key={entry.id} className={`border-b border-[#DCEDE6] ${entry.isSaved ? 'opacity-60' : ''}`}>
                  <button
                    type="button"
                    onClick={() => { setExpandedId(isOpen ? null : entry.id); setIsSheetBig(true); }}
                    aria-expanded={isOpen}
                    className="w-full flex items-center gap-3 py-3 px-1 text-left cursor-pointer"
                  >
                    <svg className="w-[42px] h-[42px] shrink-0" viewBox="0 0 44 44" aria-hidden="true">
                      <circle cx="22" cy="22" r="18" fill="none" stroke="#E4F2EC" strokeWidth="5" />
                      <circle cx="22" cy="22" r="18" fill="none" stroke="#047857" strokeWidth="5" strokeLinecap="round" strokeDasharray={`${Math.min(1, pcs / need) * 113.1} 113.1`} transform="rotate(-90 22 22)" />
                    </svg>
                    <span className="flex-1 min-w-0">
                      <b className="block text-[15.5px] font-bold">{displayCode(entry.purchaseCode, entry.id)}</b>
                      <small className="block text-[12.5px] text-[#536861] truncate">
                        {platformName(entry.po?.supplierId || entry.supplierId, entry.supplierName)} · {pcs}/{need} pcs
                      </small>
                    </span>
                    <span className={`text-[12px] font-semibold px-2.5 py-1 rounded-full shrink-0 ${pill.cls}`}>{pill.text}</span>
                  </button>

                  {isOpen && (
                    <div className="pb-3">
                      {items.map((item: any) => {
                        const st = entry.receiveItemsState?.[item.bookId] || { qtyReceivedThisTime: '0', isCancelled: false };
                        const cur = Number(st.qtyReceivedThisTime || '0') || 0;
                        const left = Math.max(0, (item.qty || 0) - (item.qtyReceived || 0));
                        const locked = st.isCancelled || entry.isSaved;
                        return (
                          <div key={item.bookId} className="flex items-center gap-3 py-2 pl-[54px] pr-1">
                            <p className="flex-1 min-w-0">
                              <b className={`block text-[14px] font-semibold leading-snug ${st.isCancelled ? 'line-through text-[#8A9A93]' : ''}`}>{item.bookName}</b>
                              <small className="text-[12px] text-[#536861]">{st.isCancelled ? 'Dibatalkan' : `Sisa ${left} dari ${item.qty}`}</small>
                            </p>
                            <div className="flex items-center rounded-[14px] bg-[#F0F8F4] p-[3px] shrink-0">
                              <button type="button" disabled={locked || cur <= 0} onClick={() => onSetQty(entry.id, item.bookId, String(Math.max(0, cur - 1)))} className="w-9 h-9 rounded-[11px] bg-white flex items-center justify-center cursor-pointer disabled:opacity-40 disabled:cursor-default" aria-label={`Kurangi ${item.bookName}`}>
                                <Minus className="w-4 h-4" strokeWidth={2.6} />
                              </button>
                              <input
                                type="text"
                                inputMode="numeric"
                                disabled={locked}
                                value={st.qtyReceivedThisTime}
                                onChange={(e) => onSetQty(entry.id, item.bookId, e.target.value.replace(/\D/g, ''))}
                                className="w-9 h-9 bg-transparent border-none outline-none text-center text-[16px] font-semibold disabled:opacity-50"
                                aria-label={`Jumlah diterima ${item.bookName}`}
                              />
                              <button type="button" disabled={locked || cur >= item.qty} onClick={() => onSetQty(entry.id, item.bookId, String(Math.min(item.qty, cur + 1)))} className="w-9 h-9 rounded-[11px] bg-gradient-to-br from-[#047857] to-[#0E7490] text-white flex items-center justify-center cursor-pointer disabled:opacity-40 disabled:cursor-default" aria-label={`Tambah ${item.bookName}`}>
                                <Plus className="w-4 h-4" strokeWidth={2.6} />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                      <div className="flex items-center gap-2 pt-1.5 pl-[54px] pr-1">
                        <button type="button" onClick={() => onRemove(entry.id)} disabled={entry.isSaved} className="min-h-[40px] text-[14px] font-semibold text-[#B42318] cursor-pointer disabled:opacity-40">Hapus</button>
                        <button
                          type="button"
                          onClick={() => onSaveOne(entry.id)}
                          disabled={entry.isSaved || exceeded}
                          className="ml-auto min-h-[40px] px-4 rounded-[14px] bg-[#E0F4EC] text-[#047857] text-[14px] font-bold cursor-pointer disabled:opacity-50 disabled:cursor-default"
                        >
                          {entry.isSaved ? 'Tersimpan' : 'Terima PO ini'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="shrink-0 px-5 pt-3 pb-[calc(env(safe-area-inset-bottom,0px)+20px)] border-t border-[#DCEDE6] flex gap-2.5">
            {acceptAllDone ? (
              <button type="button" onClick={onClose} className="flex-1 min-h-[52px] rounded-[18px] bg-[#E0F4EC] text-[#047857] text-[15px] font-bold cursor-pointer">Selesai · Tutup</button>
            ) : (
              <button
                type="button"
                onClick={onAcceptAll}
                disabled={isAcceptingAll || pending.length === 0}
                className="flex-1 min-h-[52px] rounded-[18px] bg-gradient-to-r from-[#047857] to-[#0E7490] text-white text-[15px] font-bold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-45 disabled:cursor-default"
              >
                {isAcceptingAll ? <><Loader2 className="w-[18px] h-[18px] animate-spin" />Memproses…</> : pending.length ? `Terima semua · ${pendingPcs} pcs` : 'Antrean kosong'}
              </button>
            )}
          </div>
        </section>
      )}
    </div>,
    document.body
  );
};
