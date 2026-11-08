import React, { useState } from 'react';
import { Drawer } from 'vaul';
import { X, Check, BookOpen } from 'lucide-react';
import { formatNTD, formatIDR } from '../../lib/decimal-utils';
import { formatDate } from '../../lib/date-utils';
import { getPoShippingAlert, type PoShippingMark } from './SellerShippedChecklist';
import { PO_STATUS_PILL } from './PurchaseOrderMobileCard';

export interface PurchaseDetailDrawerProps {
  po: any | null;
  isOpen: boolean;
  onClose: () => void;
  books?: any[];
  platform?: { id: string; name: string; currency?: string };
  isStaffValue: boolean;
  canViewAmount: boolean;
  onEditPO?: (po: any) => void;
  onReceivePO?: (po: any) => void;
  onRevertStatus?: (po: any) => void;
  onClosePO?: (po: any) => void;
  onSellerShippedChange?: (po: any, mark: PoShippingMark, checked: boolean) => void;
}

export const PurchaseDetailDrawer: React.FC<PurchaseDetailDrawerProps> = React.memo(({
  po,
  isOpen,
  onClose,
  books = [],
  platform,
  isStaffValue,
  canViewAmount,
  onEditPO,
  onReceivePO,
  onSellerShippedChange,
}) => {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [imageErrors, setImageErrors] = useState<Record<string, boolean>>({});
  // Batal centang perlu ketukan kedua (window.confirm diblokir di iframe/pratinjau)
  const [askUncheck, setAskUncheck] = useState<PoShippingMark | null>(null);

  if (!isOpen || !po) return null;

  const platformName = platform?.name || po.supplierName || 'Platform Belanja';
  const currency = platform?.currency || (po.purchasePriceIDR > 0 ? 'IDR' : (po.purchasePriceUSD > 0 ? 'USD' : 'NTD'));

  const itemsToRender = po.items && po.items.length > 0 ? po.items : [{
    bookId: po.bookId,
    bookName: po.bookName,
    qty: po.qty,
    pricePlatformTotal: po.purchasePriceIDR || po.purchasePriceNTD / 100,
    priceNTDTotal: po.purchasePriceNTD,
    pricePerItem: po.pricePerUnitNTD,
  }];

  const orderQty = itemsToRender.reduce((acc: number, it: any) => acc + (it.qty || 1), 0);

  let totalReceivedQty = 0;
  itemsToRender.forEach((it: any) => {
    if (it.isCancelled) return;
    if (po.status === 'received') {
      totalReceivedQty += (it.qtyReceived !== undefined ? it.qtyReceived : (it.qty || 1));
    } else {
      totalReceivedQty += (it.qtyReceived || 0);
    }
  });

  const handleCopy = async (text: string, key: string) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text.trim());
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1300);
    } catch (err) {
      console.error('Gagal menyalin text:', err);
    }
  };

  const poDisplayCode = po.purchaseCode?.replace(/^#?P(?!O)/, 'PO').replace(/^#/, '') || po.id;

  const totalIDR = itemsToRender.reduce((sum: number, item: any) => sum + (item.pricePlatformTotal || 0), 0);
  const totalNTD = itemsToRender.reduce((sum: number, item: any) => sum + (item.priceNTDTotal || 0), 0);
  const totalUSD = totalIDR;

  const discountAmount = po.discount || 0;
  const grandTotalIDR = Math.max(0, totalIDR - discountAmount);
  const grandTotalNTD = Math.max(0, totalNTD - discountAmount);
  const grandTotalUSD = Math.max(0, totalUSD - discountAmount);
  const money = (idr: number, ntd: number, usd: number) =>
    currency === 'IDR' ? formatIDR(idr) : currency === 'NTD' ? formatNTD(ntd) : `US$ ${usd.toFixed(2)}`;

  const pill = PO_STATUS_PILL[po.status] || PO_STATUS_PILL.pending;
  const isOpenPo = po.status === 'pending' || po.status === 'partial';
  const alert = getPoShippingAlert(po);

  const tapMark = (mark: PoShippingMark) => {
    if (!onSellerShippedChange || !isOpenPo) return;
    const checked = mark === 'shipped' ? !!po.isShipped : !!po.isArrivedAtForwarder;
    if (mark === 'arrived' && !po.isShipped) return;
    if (!checked) {
      setAskUncheck(null);
      onSellerShippedChange(po, mark, true);
    } else if (askUncheck === mark) {
      setAskUncheck(null);
      onSellerShippedChange(po, mark, false);
    } else {
      setAskUncheck(mark);
    }
  };

  const renderMark = (mark: PoShippingMark) => {
    const checked = mark === 'shipped' ? !!po.isShipped : !!po.isArrivedAtForwarder;
    const locked = mark === 'arrived' && !po.isShipped;
    const asking = askUncheck === mark;
    const date = mark === 'shipped' ? po.shippedAt : po.arrivedAtForwarderAt;
    const sub = asking ? '' : checked ? formatDate(date, 'Sudah') : locked && isOpenPo ? 'Tunggu dikirim' : 'Belum';
    const title = asking
      ? (mark === 'shipped' && po.isArrivedAtForwarder ? 'Ketuk lagi · ekspedisi ikut terhapus' : 'Ketuk lagi untuk batal')
      : mark === 'shipped' ? 'Dikirim penjual' : 'Sampai ekspedisi';
    const editable = !!onSellerShippedChange && isOpenPo && !locked;
    return (
      <button
        type="button"
        onClick={() => tapMark(mark)}
        disabled={!editable}
        aria-pressed={checked}
        className={`w-full flex items-center gap-3 min-h-[48px] text-left text-[14.5px] font-extrabold ${asking ? 'text-[#B45309]' : ''} ${locked && isOpenPo ? 'opacity-45' : ''} ${editable ? 'cursor-pointer' : 'cursor-default'}`}
      >
        <span className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 ${
          checked && !asking ? 'bg-gradient-to-br from-[#047857] to-[#0E7490] text-white' : asking ? 'border-2 border-[#D97706]' : 'border-2 border-[#BCD3C9] dark:border-neutral-600'
        }`}>
          {checked && !asking && <Check className="w-3.5 h-3.5" strokeWidth={3.5} />}
        </span>
        <span className="flex-1 min-w-0">{title}</span>
        <small className="text-[13px] font-semibold text-[#536861] dark:text-neutral-400 shrink-0">{sub}</small>
      </button>
    );
  };

  const tile = (key: string, label: string, value?: string) => (
    <button
      type="button"
      onClick={() => value && handleCopy(value, key)}
      disabled={!value}
      className={`flex flex-col items-start gap-0.5 px-3.5 py-3 rounded-[18px] text-left min-w-0 min-h-[62px] ${
        copiedKey === key ? 'bg-gradient-to-r from-[#047857] to-[#0E7490] text-white' : 'bg-[#F0F8F4] dark:bg-neutral-800'
      } ${value ? 'cursor-pointer' : 'cursor-default'}`}
    >
      <small className={`text-[12px] font-bold ${copiedKey === key ? 'text-white' : 'text-[#536861] dark:text-neutral-400'}`}>{copiedKey === key ? 'Tersalin ✓' : label}</small>
      <span className={`text-[14.5px] font-extrabold max-w-full truncate ${value ? '' : 'text-[#536861]'}`}>{value || 'Belum ada'}</span>
    </button>
  );

  return (
    <Drawer.Root open={isOpen} onOpenChange={(open) => { if (!open) onClose(); }}>
      <Drawer.Portal>
        <Drawer.Overlay
          className="fixed inset-0 bg-[#10261F]/40 z-[9999]"
          onClick={(e) => e.stopPropagation()}
        />
        <Drawer.Content
          className="fixed bottom-0 left-0 right-0 z-[10000] bg-white dark:bg-neutral-900 rounded-t-[30px] max-h-[92dvh] flex flex-col outline-none font-['Nunito'] [&_button]:[font-family:inherit] tabular-nums text-[#10261F] dark:text-white"
          data-vaul-no-drag
        >
          <div className="mx-auto w-[42px] h-[5px] flex-shrink-0 rounded-full bg-[#D3E4DD] dark:bg-neutral-700 mt-2.5 mb-1" />

          <div className="flex-1 overflow-y-auto px-5 pt-2 pb-4 space-y-[18px]" data-vaul-no-drag>
            {/* Kepala: platform · tanggal, No. PO, status */}
            <div className="flex items-start justify-between gap-2.5">
              <div className="flex flex-col gap-1 min-w-0">
                <span className="text-[13px] font-bold text-[#536861] dark:text-neutral-400">{platformName} · {formatDate(po.purchaseDate, '—')}</span>
                <button
                  type="button"
                  onClick={() => handleCopy(poDisplayCode, 'code')}
                  className={`self-start -mx-1.5 px-1.5 rounded-lg text-[26px] font-black text-left cursor-pointer ${copiedKey === 'code' ? 'bg-gradient-to-r from-[#047857] to-[#0E7490] text-white' : ''}`}
                  aria-label="Salin nomor PO"
                >
                  {copiedKey === 'code' ? 'Tersalin ✓' : poDisplayCode}
                </button>
                <div className="flex items-center gap-2">
                  <span className={`inline-flex items-center gap-1.5 px-2.5 py-[5px] rounded-full text-[12px] font-extrabold ${pill.className}`}>
                    <span className="w-1.5 h-1.5 rounded-full bg-current" />
                    {pill.label}
                  </span>
                  <span className="text-[13px] font-bold text-[#536861] dark:text-neutral-400">{totalReceivedQty}/{orderQty} pcs diterima</span>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="w-[52px] h-[52px] rounded-[18px] bg-[#EEF6F2] dark:bg-neutral-800 flex items-center justify-center shrink-0 cursor-pointer"
                aria-label="Tutup rincian"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              {tile('order', 'No. Order', po.supplierOrderNumber)}
              {tile('resi', 'Nomor Resi', po.supplierTrackingNumber)}
            </div>

            {/* Pengiriman (checklist) */}
            <div className="space-y-2">
              <h4 className="text-[15px] font-black">Pengiriman</h4>
              <div className="bg-[#F0F8F4] dark:bg-neutral-800 rounded-[18px] px-3.5 divide-y divide-[#DCEDE6] dark:divide-neutral-700">
                {renderMark('shipped')}
                {renderMark('arrived')}
              </div>
              {alert && (
                <div className={`px-3 py-2 rounded-xl text-[13px] font-extrabold ${
                  alert.level === 'blue' ? 'bg-[#EAF0FF] text-[#1E40AF] dark:bg-blue-950/40 dark:text-blue-300' : 'bg-[#FDECEA] text-[#B42318] dark:bg-red-950/40 dark:text-red-300'
                }`}>
                  {alert.level === 'blue' ? `${alert.days} hari belum dikirim penjual` : `${alert.days} hari sejak dikirim, belum sampai ekspedisi`}
                </div>
              )}
            </div>

            {/* Buku */}
            <div>
              <h4 className="text-[15px] font-black mb-0.5">Buku</h4>
              {itemsToRender.map((it: any, idx: number) => {
                const matchedBook = books.find(b => b.id === it.bookId || b.bookName === it.bookName || b.title === it.bookName);
                const bookCoverUrl = matchedBook?.cover || it.cover;
                const itemOrderedQty = it.qty || 1;
                const itemReceivedQty = po.status === 'received'
                  ? (it.qtyReceived !== undefined ? it.qtyReceived : itemOrderedQty)
                  : (it.qtyReceived || 0);
                const hasImage = Boolean(bookCoverUrl && !imageErrors[`${idx}-${it.bookId}`]);

                return (
                  <div key={idx} className="flex items-center gap-3 py-2.5">
                    <div className="w-[46px] h-16 rounded-lg overflow-hidden shrink-0 bg-gradient-to-br from-[#047857] to-[#0E7490] text-white flex items-center justify-center shadow-[0_6px_12px_-6px_rgba(16,38,31,0.4)]">
                      {hasImage ? (
                        <img
                          src={bookCoverUrl}
                          alt={it.bookName}
                          className="w-full h-full object-cover"
                          onError={() => setImageErrors(prev => ({ ...prev, [`${idx}-${it.bookId}`]: true }))}
                          loading="lazy"
                        />
                      ) : (
                        <BookOpen className="w-5 h-5" />
                      )}
                    </div>
                    <div className="flex-1 min-w-0 flex flex-col gap-0.5">
                      <b className="text-[15px] font-extrabold leading-snug line-clamp-2">{it.bookName}</b>
                      <span className="text-[12.5px] font-semibold text-[#536861] dark:text-neutral-400">
                        Qty {itemOrderedQty} · diterima {itemReceivedQty}
                      </span>
                    </div>
                    {canViewAmount && (
                      <b className="text-[14px] font-extrabold shrink-0">{money(it.pricePlatformTotal || 0, it.priceNTDTotal || 0, it.pricePlatformTotal || 0)}</b>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Riwayat penerimaan */}
            {po.receipts && po.receipts.length > 0 && (
              <div className="space-y-2">
                <h4 className="text-[15px] font-black">Riwayat Penerimaan</h4>
                {po.receipts.map((rc: any, idx: number) => (
                  <div key={idx} className="px-3.5 py-3 rounded-[18px] bg-[#F0F8F4] dark:bg-neutral-800 text-[13px] space-y-0.5">
                    <div className="flex justify-between font-extrabold">
                      <span>Penerimaan #{idx + 1}</span>
                      <span className="font-semibold text-[#536861] dark:text-neutral-400">{formatDate(rc.receivedDate, '—')}</span>
                    </div>
                    {rc.kodeEkspedisi && <div className="text-[#536861] dark:text-neutral-400">Ekspedisi: <b className="text-[#10261F] dark:text-white">{rc.kodeEkspedisi}</b></div>}
                    {rc.receivedBy && <div className="text-[#536861] dark:text-neutral-400">Diterima oleh: <b className="text-[#10261F] dark:text-white">{rc.receivedBy}</b></div>}
                    {rc.note && <div className="text-[#536861] dark:text-neutral-400 italic">{rc.note}</div>}
                  </div>
                ))}
              </div>
            )}

            {/* Ringkasan */}
            {canViewAmount && (
              <div className="bg-[#F0F8F4] dark:bg-neutral-800 rounded-[20px] p-4 space-y-2">
                <div className="flex justify-between text-[14px] font-bold text-[#536861] dark:text-neutral-400">
                  <span>Subtotal</span><span>{money(totalIDR, totalNTD, totalUSD)}</span>
                </div>
                <div className="flex justify-between text-[14px] font-bold text-[#536861] dark:text-neutral-400">
                  <span>Diskon</span><span>{discountAmount > 0 ? `-${money(discountAmount, discountAmount, discountAmount)}` : money(0, 0, 0)}</span>
                </div>
                <div className="flex items-end justify-between border-t border-[#DCEDE6] dark:border-neutral-700 pt-2.5">
                  <span className="font-black">Grand Total</span>
                  <span className="flex flex-col items-end">
                    <b className="text-[22px] font-black">{money(grandTotalIDR, grandTotalNTD, grandTotalUSD)}</b>
                    {currency !== 'NTD' && grandTotalNTD > 0 && (
                      <small className="text-[12.5px] font-bold text-[#536861] dark:text-neutral-400">≈ {formatNTD(grandTotalNTD)}</small>
                    )}
                  </span>
                </div>
              </div>
            )}

            {po.notes && (
              <div className="space-y-1">
                <span className="text-[12.5px] font-extrabold text-[#536861] dark:text-neutral-400">Catatan</span>
                <p className="text-[14px] font-semibold">{po.notes}</p>
              </div>
            )}
          </div>

          {/* Aksi bawah */}
          {isStaffValue && ((onReceivePO && isOpenPo) || (onEditPO && po.status === 'pending')) && (
            <div className="px-5 pt-3 pb-[calc(env(safe-area-inset-bottom,0px)+16px)] border-t border-[#DCEDE6] dark:border-neutral-800 flex gap-2 shrink-0">
              {onReceivePO && isOpenPo && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onReceivePO(po);
                  }}
                  className="flex-1 min-h-[52px] rounded-[18px] bg-gradient-to-r from-[#047857] to-[#0E7490] text-white text-[15.5px] font-extrabold cursor-pointer active:scale-[0.98]"
                >
                  {po.status === 'partial' ? 'Lanjut terima' : 'Terima barang'}
                </button>
              )}
              {onEditPO && po.status === 'pending' && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onEditPO(po);
                  }}
                  className="basis-[110px] min-h-[52px] rounded-[18px] bg-[#E0F4EC] dark:bg-emerald-950/40 text-[#047857] dark:text-emerald-300 text-[15.5px] font-extrabold cursor-pointer active:scale-[0.98]"
                >
                  Edit
                </button>
              )}
            </div>
          )}
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
});

PurchaseDetailDrawer.displayName = 'PurchaseDetailDrawer';
