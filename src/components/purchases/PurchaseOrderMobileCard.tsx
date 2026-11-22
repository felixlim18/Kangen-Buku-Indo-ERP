import React, { useState } from 'react';
import { Drawer } from 'vaul';
import {
  Pencil,
  RotateCcw,
  Trash2,
  MoreHorizontal,
  X,
  Ban,
  AlertTriangle,
} from 'lucide-react';
import { formatNTD, formatIDR } from '../../lib/decimal-utils';
import { type PoShippingMark, isPoStale, STALE_PO_DAYS } from './SellerShippedChecklist';

export interface PurchaseOrderMobileCardProps {
  po: any;
  platform?: { id: string; name: string; currency?: string };
  isStaffValue: boolean;
  canViewAmount: boolean;
  onOpenDetail: (po: any) => void;
  onSellerShippedChange?: (po: any, mark: PoShippingMark, checked: boolean) => void;
  onEditPO?: (po: any) => void;
  onReceivePO?: (po: any) => void;
  onRevertStatus?: (po: any) => void;
  onDeletePO?: (po: any) => void;
  onClosePO?: (po: any) => void;
}

export const PO_STATUS_PILL: Record<string, { label: string; className: string }> = {
  pending: { label: 'Menunggu', className: 'bg-[#FEF3C7] text-[#92400E] dark:bg-amber-950/40 dark:text-amber-300' },
  partial: { label: 'Sebagian', className: 'bg-[#DBEAFE] text-[#1E40AF] dark:bg-blue-950/40 dark:text-blue-300' },
  received: { label: 'Diterima', className: 'bg-[#D1FAE5] text-[#065F46] dark:bg-emerald-950/40 dark:text-emerald-300' },
  cancelled: { label: 'Cancel', className: 'bg-[#ECF1EF] text-[#4B5563] dark:bg-neutral-800 dark:text-neutral-300' },
};

export const PurchaseOrderMobileCard: React.FC<PurchaseOrderMobileCardProps> = React.memo(({
  po,
  platform,
  isStaffValue,
  canViewAmount,
  onOpenDetail,
  onEditPO,
  onReceivePO,
  onRevertStatus,
  onDeletePO,
  onClosePO,
}) => {
  const [isActionsOpen, setIsActionsOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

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

  const progressPercent = Math.min(100, Math.max(0, (totalReceivedQty / (orderQty || 1)) * 100));

  const totalIDR = itemsToRender.reduce((sum: number, item: any) => sum + (item.pricePlatformTotal || 0), 0);
  const totalNTD = itemsToRender.reduce((sum: number, item: any) => sum + (item.priceNTDTotal || 0), 0);
  const totalUSD = totalIDR;

  const pill = PO_STATUS_PILL[po.status] || PO_STATUS_PILL.pending;
  const isOpenPo = po.status === 'pending' || po.status === 'partial';
  const stale = isPoStale(po);
  const canReceive = isStaffValue && !!onReceivePO && isOpenPo;
  const hasReceived = (po.qtyReceived || 0) > 0 || po.status === 'received' || po.status === 'partial';

  const menu = {
    edit: isStaffValue && !!onEditPO && po.status === 'pending',
    revert: isStaffValue && !!onRevertStatus && !!po.status && po.status !== 'pending',
    close: isStaffValue && !!onClosePO && isOpenPo,
    remove: isStaffValue && !!onDeletePO && !hasReceived,
  };
  const hasMenu = menu.edit || menu.revert || menu.close || menu.remove;

  const handleCopy = async (text: string, key: string, e: React.MouseEvent) => {
    e.stopPropagation();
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

  const closeMenu = (open: boolean) => {
    setIsActionsOpen(open);
    if (!open) setConfirmDelete(false);
  };
  const runAction = (fn?: (po: any) => void) => {
    closeMenu(false);
    fn?.(po);
  };

  const menuItemClass = 'w-full flex items-center gap-3.5 min-h-[58px] px-2.5 py-1.5 rounded-[18px] text-left active:bg-[#EEF6F2] dark:active:bg-neutral-800 cursor-pointer';

  return (
    <>
      <article
        onClick={() => onOpenDetail(po)}
        className={`${stale ? 'bg-yellow-100 dark:bg-yellow-900/30 border-2 border-yellow-400 dark:border-yellow-700' : 'bg-white dark:bg-neutral-900'} rounded-[26px] p-[18px] flex flex-col gap-3.5 shadow-[0_1px_2px_rgba(16,38,31,0.04),0_14px_30px_-20px_rgba(4,120,87,0.4)] active:scale-[0.99] transition cursor-pointer font-['Nunito'] [&_button]:[font-family:inherit] tabular-nums text-[#10261F] dark:text-white`}
      >
        {/* No. PO + status, platform, No. Order */}
        <div className="flex flex-col gap-[3px]">
          <div className="flex items-center justify-between gap-1.5">
            <button
              type="button"
              onClick={(e) => handleCopy(poDisplayCode, 'code', e)}
              className={`-mx-1.5 px-1.5 py-0.5 rounded-lg text-[18px] font-black text-left truncate cursor-pointer ${copiedKey === 'code' ? 'bg-gradient-to-r from-[#047857] to-[#0E7490] text-white' : ''}`}
              aria-label={`Salin nomor PO ${poDisplayCode}`}
            >
              {copiedKey === 'code' ? 'Tersalin ✓' : poDisplayCode}
            </button>
            <span className={`inline-flex items-center gap-1.5 px-2.5 py-[5px] rounded-full text-[12px] font-extrabold shrink-0 ${pill.className}`}>
              <span className="w-1.5 h-1.5 rounded-full bg-current" />
              {pill.label}
            </span>
          </div>
          <span className="text-[12.5px] font-bold text-[#536861] dark:text-neutral-400">{platformName}</span>
          {po.supplierOrderNumber && (
            <button
              type="button"
              onClick={(e) => handleCopy(po.supplierOrderNumber, 'order', e)}
              className={`self-start max-w-full -mx-1.5 px-1.5 py-0.5 rounded-lg text-[14px] font-bold text-left truncate cursor-pointer ${copiedKey === 'order' ? 'bg-gradient-to-r from-[#047857] to-[#0E7490] text-white' : ''}`}
              aria-label="Salin nomor order"
            >
              {copiedKey === 'order' ? 'Tersalin ✓' : po.supplierOrderNumber}
            </button>
          )}
        </div>

        {/* Peringatan PO >= 10 hari belum diterima: tidak bisa ditutup */}
        {stale && (
          <div role="alert" className="flex items-start gap-2 px-3 py-2.5 rounded-[16px] bg-yellow-400 dark:bg-yellow-500 text-yellow-950 text-[13.5px] font-extrabold">
            <AlertTriangle className="w-[18px] h-[18px] shrink-0 mt-px" strokeWidth={2.5} />
            <span>Sudah {STALE_PO_DAYS} hari belum sampai Di taiwan , Tolong check Pengiriman nya</span>
          </div>
        )}

        {/* Progres diterima + total */}
        <div className="flex flex-col gap-1.5">
          <div className="h-2.5 rounded-full bg-[#E4F2EC] dark:bg-neutral-800 overflow-hidden">
            <div className="h-full rounded-full bg-gradient-to-r from-[#047857] to-[#0E7490] transition-all duration-300" style={{ width: `${progressPercent}%` }} />
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-[12.5px] font-bold text-[#536861] dark:text-neutral-400">
              {totalReceivedQty}/{orderQty} pcs diterima
            </span>
            {canViewAmount ? (
              <span className="text-right">
                <b className="text-[18px] font-black">
                  {currency === 'IDR' ? formatIDR(totalIDR) : currency === 'NTD' ? formatNTD(totalNTD) : `US$ ${totalUSD.toFixed(2)}`}
                </b>
                {currency !== 'NTD' && totalNTD > 0 && (
                  <small className="block text-[12px] font-bold text-[#536861] dark:text-neutral-400">≈ {formatNTD(totalNTD)}</small>
                )}
              </span>
            ) : (
              <span className="font-bold text-[#536861]">Rp ***</span>
            )}
          </div>
        </div>

        {/* Aksi */}
        <div className="flex gap-2">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (canReceive) onReceivePO!(po);
              else onOpenDetail(po);
            }}
            className={`flex-1 min-h-[52px] rounded-[18px] text-[15.5px] font-extrabold active:scale-[0.98] transition cursor-pointer ${
              canReceive
                ? 'bg-gradient-to-r from-[#047857] to-[#0E7490] text-white'
                : 'bg-[#E0F4EC] dark:bg-emerald-950/40 text-[#047857] dark:text-emerald-300'
            }`}
          >
            {canReceive ? (po.status === 'partial' ? 'Lanjut terima' : 'Terima barang') : 'Lihat detail'}
          </button>
          {hasMenu && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setIsActionsOpen(true);
              }}
              className="w-[52px] min-h-[52px] rounded-[18px] bg-[#EEF6F2] dark:bg-neutral-800 flex items-center justify-center cursor-pointer active:scale-95"
              aria-label={`Aksi lainnya ${poDisplayCode}`}
            >
              <MoreHorizontal className="w-5 h-5" />
            </button>
          )}
        </div>
      </article>

      {/* Menu aksi (vaul) */}
      <Drawer.Root open={isActionsOpen} onOpenChange={closeMenu}>
        <Drawer.Portal>
          <Drawer.Overlay className="fixed inset-0 bg-[#10261F]/40 z-[9999]" onClick={(e) => e.stopPropagation()} />
          <Drawer.Content
            className="fixed bottom-0 left-0 right-0 z-[10000] bg-white dark:bg-neutral-900 rounded-t-[30px] max-h-[85dvh] flex flex-col outline-none font-['Nunito'] [&_button]:[font-family:inherit] text-[#10261F] dark:text-white pb-[calc(env(safe-area-inset-bottom,0px)+16px)]"
            data-vaul-no-drag
          >
            <div className="mx-auto w-[42px] h-[5px] flex-shrink-0 rounded-full bg-[#D3E4DD] dark:bg-neutral-700 mt-2.5 mb-1" />
            <div className="flex items-start justify-between px-5 pt-2 pb-3 shrink-0">
              <div>
                <h3 className="font-black text-[18px]">Aksi Pembelian</h3>
                <p className="text-[13px] font-semibold text-[#536861] dark:text-neutral-400 mt-0.5">{poDisplayCode} · {platformName}</p>
              </div>
              <button
                type="button"
                onClick={() => closeMenu(false)}
                className="w-11 h-11 rounded-2xl flex items-center justify-center bg-[#EEF6F2] dark:bg-neutral-800 cursor-pointer"
                aria-label="Tutup aksi"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="px-3 space-y-1 overflow-y-auto flex-1" data-vaul-no-drag>
              {confirmDelete ? (
                <div className="mx-2 rounded-[20px] bg-[#FDECEA] dark:bg-red-950/40 p-4 space-y-3">
                  <b className="block text-[15px] text-[#B42318] dark:text-red-300">Hapus {poDisplayCode} secara permanen?</b>
                  <div className="flex gap-2">
                    <button type="button" onClick={() => setConfirmDelete(false)} className="flex-1 min-h-[48px] rounded-2xl bg-white dark:bg-neutral-900 font-extrabold text-[15px] cursor-pointer">
                      Batal
                    </button>
                    <button type="button" onClick={() => runAction(onDeletePO)} className="flex-1 min-h-[48px] rounded-2xl bg-[#B42318] text-white font-extrabold text-[15px] cursor-pointer">
                      Ya, hapus
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {menu.edit && (
                    <button type="button" onClick={() => runAction(onEditPO)} className={menuItemClass}>
                      <span className="w-[42px] h-[42px] rounded-[14px] bg-[#E0F4EC] dark:bg-emerald-950/40 text-[#047857] dark:text-emerald-300 flex items-center justify-center shrink-0"><Pencil className="w-5 h-5" /></span>
                      <span><b className="block text-[15px] font-extrabold">Edit Pembelian</b><small className="text-[12.5px] font-semibold text-[#536861] dark:text-neutral-400">Ubah buku, platform, atau nomor resi</small></span>
                    </button>
                  )}
                  {menu.revert && (
                    <button type="button" onClick={() => runAction(onRevertStatus)} className={menuItemClass}>
                      <span className="w-[42px] h-[42px] rounded-[14px] bg-[#E0F4EC] dark:bg-emerald-950/40 text-[#047857] dark:text-emerald-300 flex items-center justify-center shrink-0"><RotateCcw className="w-5 h-5" /></span>
                      <span><b className="block text-[15px] font-extrabold">Kembalikan ke PENDING</b><small className="text-[12.5px] font-semibold text-[#536861] dark:text-neutral-400">Batalkan penerimaan dan atur ulang stok</small></span>
                    </button>
                  )}
                  {menu.close && (
                    <button type="button" onClick={() => runAction(onClosePO)} className={menuItemClass}>
                      <span className="w-[42px] h-[42px] rounded-[14px] bg-[#E0F4EC] dark:bg-emerald-950/40 text-[#047857] dark:text-emerald-300 flex items-center justify-center shrink-0"><Ban className="w-5 h-5" /></span>
                      <span><b className="block text-[15px] font-extrabold">Tutup PO / Refund</b><small className="text-[12.5px] font-semibold text-[#536861] dark:text-neutral-400">Selesaikan sisa item atau catat refund</small></span>
                    </button>
                  )}
                  {menu.remove && (
                    <button type="button" onClick={() => setConfirmDelete(true)} className={`${menuItemClass} text-[#B42318] dark:text-red-300`}>
                      <span className="w-[42px] h-[42px] rounded-[14px] bg-[#FDECEA] dark:bg-red-950/40 flex items-center justify-center shrink-0"><Trash2 className="w-5 h-5" /></span>
                      <span><b className="block text-[15px] font-extrabold">Hapus Pembelian</b><small className="text-[12.5px] font-semibold opacity-80">Hapus permanen PO ini</small></span>
                    </button>
                  )}
                </>
              )}
            </div>
          </Drawer.Content>
        </Drawer.Portal>
      </Drawer.Root>
    </>
  );
});

PurchaseOrderMobileCard.displayName = 'PurchaseOrderMobileCard';
