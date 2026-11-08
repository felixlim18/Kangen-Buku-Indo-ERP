import React, { useState } from 'react';
import { Drawer } from 'vaul';
import { X, Minus, Plus, CalendarDays, Truck, ChevronDown, BookOpen, Check } from 'lucide-react';

// Lembar "Terima Barang" versi mobile. State & proses simpan tetap milik PurchasesTab;
// komponen ini hanya tampilan.
export interface PurchaseReceiveSheetProps {
  po: any;
  platformName: string;
  books: any[];
  receiveDate: string;
  setReceiveDate: (v: string) => void;
  kodeEkspedisi: string;
  setKodeEkspedisi: (v: string) => void;
  freightRecords: any[];
  itemsState: Record<string, { qtyReceivedThisTime: string; isCancelled: boolean }>;
  onStep: (bookId: string, delta: number, remainingQty: number) => void;
  onDirectInput: (bookId: string, remainingQty: number, value: string) => void;
  parseQty: (val: string) => number;
  note: string;
  setNote: (v: string) => void;
  isProcessing: boolean;
  onSubmit: (e: React.FormEvent) => void;
  onClose: () => void;
}

export const PurchaseReceiveSheet: React.FC<PurchaseReceiveSheetProps> = ({
  po,
  platformName,
  books,
  receiveDate,
  setReceiveDate,
  kodeEkspedisi,
  setKodeEkspedisi,
  freightRecords,
  itemsState,
  onStep,
  onDirectInput,
  parseQty,
  note,
  setNote,
  isProcessing,
  onSubmit,
  onClose,
}) => {
  const [isFreightOpen, setIsFreightOpen] = useState(false);
  const [imageErrors, setImageErrors] = useState<Record<string, boolean>>({});

  const items = po.items && po.items.length > 0 ? po.items : [{
    bookId: po.bookId,
    bookName: po.bookName,
    qty: po.qty,
    qtyReceived: 0,
  }];
  const poDisplayCode = po.purchaseCode?.replace(/^#?P(?!O)/, 'PO').replace(/^#/, '') || po.id;
  const totalThisTime = items.reduce((sum: number, it: any) => sum + parseQty(itemsState[it.bookId]?.qtyReceivedThisTime || '0'), 0);
  const matchingFreight = freightRecords.filter(f => !kodeEkspedisi || (f.freightCode || '').toLowerCase().includes(kodeEkspedisi.toLowerCase()));

  const label = 'block text-[13px] font-medium text-[#536861] dark:text-neutral-400 mb-2';
  const field = 'w-full h-[52px] rounded-[18px] bg-[#F0F8F4] dark:bg-neutral-800 border-2 border-transparent focus-within:border-[#047857] flex items-center gap-3 px-4 transition';

  return (
    <Drawer.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 bg-[#10261F]/40 z-[9999]" />
        <Drawer.Content
          className="fixed bottom-0 left-0 right-0 z-[10000] bg-white dark:bg-neutral-900 rounded-t-[30px] h-[92dvh] flex flex-col outline-none font-['Nunito'] [&_button]:[font-family:inherit] [&_input]:[font-family:inherit] [&_textarea]:[font-family:inherit] tabular-nums text-[#10261F] dark:text-white"
          data-vaul-no-drag
        >
          <div className="mx-auto w-[42px] h-[5px] flex-shrink-0 rounded-full bg-[#D3E4DD] dark:bg-neutral-700 mt-2.5 mb-0.5" />

          <form onSubmit={onSubmit} className="flex-1 min-h-0 flex flex-col">
            {/* Kepala */}
            <div className="flex items-start justify-between gap-3 px-5 pt-2 pb-3 shrink-0">
              <div className="min-w-0">
                <h3 className="font-black text-[22px] tracking-[-0.01em]">Terima Barang</h3>
                <p className="text-[13.5px] font-medium text-[#536861] dark:text-neutral-400 mt-0.5 truncate">
                  {poDisplayCode} · {platformName}
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="w-11 h-11 rounded-[15px] flex items-center justify-center bg-[#EEF6F2] dark:bg-neutral-800 shrink-0 cursor-pointer"
                aria-label="Tutup"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto px-5 pb-5 space-y-5" data-vaul-no-drag>
              {/* Tanggal & Freight-In */}
              <div className="space-y-4">
                <div>
                  <label htmlFor="rcv-date" className={label}>Tanggal terima</label>
                  <div className={field}>
                    <CalendarDays className="w-[18px] h-[18px] text-[#047857] shrink-0" strokeWidth={2.2} />
                    <input
                      id="rcv-date"
                      type="text"
                      required
                      value={receiveDate}
                      onChange={(e) => setReceiveDate(e.target.value)}
                      className="flex-1 min-w-0 bg-transparent border-none outline-none text-[15.5px] font-medium"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="rcv-freight" className={label}>Freight-In</label>
                  <div className={field}>
                    <Truck className="w-[18px] h-[18px] text-[#047857] shrink-0" strokeWidth={2.2} />
                    <input
                      id="rcv-freight"
                      type="text"
                      value={kodeEkspedisi}
                      onChange={(e) => {
                        setKodeEkspedisi(e.target.value.toUpperCase());
                        setIsFreightOpen(true);
                      }}
                      onFocus={() => setIsFreightOpen(true)}
                      placeholder="Pilih nomor Freight-In"
                      className="flex-1 min-w-0 bg-transparent border-none outline-none text-[15.5px] font-medium uppercase placeholder:normal-case placeholder:text-[#8A9A93]"
                    />
                    <button
                      type="button"
                      onClick={() => setIsFreightOpen(!isFreightOpen)}
                      className="w-9 h-9 -mr-2 rounded-xl flex items-center justify-center text-[#536861] cursor-pointer"
                      aria-label="Tampilkan daftar Freight-In"
                    >
                      <ChevronDown className={`w-[18px] h-[18px] transition-transform ${isFreightOpen ? 'rotate-180' : ''}`} />
                    </button>
                  </div>
                  {isFreightOpen && (
                    <div className="mt-2 rounded-[18px] border border-[#DCEDE6] dark:border-neutral-700 overflow-hidden divide-y divide-[#DCEDE6] dark:divide-neutral-700 max-h-56 overflow-y-auto">
                      {matchingFreight.length === 0 ? (
                        <p className="px-4 py-3.5 text-[14px] text-[#536861] dark:text-neutral-400 text-center">Tidak ada Freight-In pending</p>
                      ) : matchingFreight.map((f) => {
                        const isSelected = kodeEkspedisi === f.freightCode;
                        return (
                          <button
                            key={f.id}
                            type="button"
                            onClick={() => {
                              setKodeEkspedisi(f.freightCode);
                              setIsFreightOpen(false);
                            }}
                            className={`w-full flex items-center gap-3 px-4 py-3 text-left cursor-pointer ${isSelected ? 'bg-[#F0F8F4] dark:bg-emerald-950/40' : 'bg-white dark:bg-neutral-900'}`}
                          >
                            <span className="flex-1 min-w-0">
                              <span className="block text-[15px] font-semibold text-[#047857] dark:text-emerald-300">{f.freightCode}</span>
                              <span className="block text-[12.5px] text-[#536861] dark:text-neutral-400">{f.totalKg} Kg · tarif per Kg {f.ratePerKg?.toLocaleString?.('id-ID') ?? f.ratePerKg}</span>
                            </span>
                            {isSelected && <Check className="w-[18px] h-[18px] text-[#047857]" strokeWidth={3} />}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Barang */}
              <div>
                <p className={label}>Barang ({items.length})</p>
                <div className="space-y-2.5">
                  {items.map((item: any, idx: number) => {
                    const state = itemsState[item.bookId] || { qtyReceivedThisTime: '0', isCancelled: false };
                    const ordered = item.qty || 1;
                    const already = item.qtyReceived || 0;
                    const remaining = Math.max(0, ordered - already);
                    const current = parseQty(state.qtyReceivedThisTime);
                    const pct = ordered > 0 ? Math.min(100, ((already + current) / ordered) * 100) : 0;
                    const cover = books.find(b => b.id === item.bookId)?.cover;
                    const hasImage = Boolean(cover && !imageErrors[`${idx}-${item.bookId}`]);

                    return (
                      <div key={item.bookId} className="rounded-[22px] bg-white dark:bg-neutral-900 border border-[#DCEDE6] dark:border-neutral-700 p-3.5 space-y-3">
                        <div className="flex items-start gap-3">
                          <div className="w-[46px] h-16 rounded-lg overflow-hidden shrink-0 bg-gradient-to-br from-[#047857] to-[#0E7490] text-white flex items-center justify-center">
                            {hasImage ? (
                              <img
                                src={cover}
                                alt={item.bookName}
                                className="w-full h-full object-cover"
                                referrerPolicy="no-referrer"
                                onError={() => setImageErrors(prev => ({ ...prev, [`${idx}-${item.bookId}`]: true }))}
                              />
                            ) : (
                              <BookOpen className="w-5 h-5" />
                            )}
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="text-[15px] font-semibold leading-snug line-clamp-2">{item.bookName}</p>
                            <p className="text-[12.5px] text-[#536861] dark:text-neutral-400 mt-1">
                              Dipesan {ordered}{already > 0 ? ` · sudah ${already}` : ''} · sisa {remaining}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-3">
                          <div className="flex-1 h-2 rounded-full bg-[#E4F2EC] dark:bg-neutral-800 overflow-hidden">
                            <div className="h-full rounded-full bg-gradient-to-r from-[#047857] to-[#0E7490] transition-all duration-200" style={{ width: `${pct}%` }} />
                          </div>
                          <div className="flex items-center rounded-2xl bg-[#F0F8F4] dark:bg-neutral-800 p-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => onStep(item.bookId, -1, remaining)}
                              disabled={current <= 0}
                              className="w-11 h-11 rounded-xl bg-white dark:bg-neutral-900 flex items-center justify-center cursor-pointer disabled:opacity-40 disabled:cursor-default"
                              aria-label={`Kurangi ${item.bookName}`}
                            >
                              <Minus className="w-4 h-4" strokeWidth={2.6} />
                            </button>
                            <input
                              type="text"
                              inputMode="numeric"
                              value={state.qtyReceivedThisTime}
                              onChange={(e) => onDirectInput(item.bookId, remaining, e.target.value)}
                              className="w-12 h-11 bg-transparent border-none outline-none text-center text-[17px] font-semibold"
                              aria-label={`Jumlah diterima ${item.bookName}`}
                            />
                            <button
                              type="button"
                              onClick={() => onStep(item.bookId, 1, remaining)}
                              disabled={current >= remaining}
                              className="w-11 h-11 rounded-xl bg-gradient-to-br from-[#047857] to-[#0E7490] text-white flex items-center justify-center cursor-pointer disabled:opacity-40 disabled:cursor-default"
                              aria-label={`Tambah ${item.bookName}`}
                            >
                              <Plus className="w-4 h-4" strokeWidth={2.6} />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Catatan */}
              <div>
                <label htmlFor="rcv-note" className={label}>Catatan</label>
                <textarea
                  id="rcv-note"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Koli basah, ada bonus pembatas, dll"
                  rows={2}
                  className="w-full rounded-[18px] bg-[#F0F8F4] dark:bg-neutral-800 border-2 border-transparent focus:border-[#047857] outline-none px-4 py-3 text-[15px] placeholder:text-[#8A9A93] transition"
                />
              </div>

              {/* Log audit */}
              {po.receiptLogs && po.receiptLogs.length > 0 && (
                <details className="rounded-[18px] bg-[#F0F8F4] dark:bg-neutral-800 px-4 py-3">
                  <summary className="text-[13.5px] font-medium text-[#536861] dark:text-neutral-400 cursor-pointer">
                    Riwayat penerimaan ({po.receiptLogs.length})
                  </summary>
                  <div className="mt-2 space-y-1.5 text-[12.5px] text-[#536861] dark:text-neutral-400">
                    {po.receiptLogs.map((log: string, idx: number) => (
                      <p key={idx} className="flex gap-2"><span className="w-1.5 h-1.5 rounded-full bg-[#047857] mt-1.5 shrink-0" />{log}</p>
                    ))}
                  </div>
                </details>
              )}
            </div>

            {/* Aksi bawah */}
            <div className="px-5 pt-3 pb-[calc(env(safe-area-inset-bottom,0px)+16px)] border-t border-[#DCEDE6] dark:border-neutral-800 flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[54px] px-5 rounded-[18px] bg-[#E0F4EC] dark:bg-emerald-950/40 text-[#047857] dark:text-emerald-300 text-[15.5px] font-bold cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={isProcessing}
                className="flex-1 min-h-[54px] rounded-[18px] bg-gradient-to-r from-[#047857] to-[#0E7490] text-white text-[15.5px] font-bold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed active:scale-[0.98]"
              >
                <Check className="w-[18px] h-[18px]" strokeWidth={3} />
                {isProcessing ? 'Memproses…' : `Terima ${totalThisTime} pcs`}
              </button>
            </div>
          </form>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
};
