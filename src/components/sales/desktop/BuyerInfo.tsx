// Ikon "i" di sebelah nama pembeli: nama, telepon, total belanja, dan alamat, tanpa meninggalkan Proses Massal.
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Info, X } from 'lucide-react';
import type { SalesOrder } from '../../../types';
import { codBillOf, dpOf } from '../../../lib/dp';
import { formatNTDShort } from '../../../lib/decimal-utils';
import { isMarketplaceOrder } from '../../../lib/order-detail';
import { displayName } from '../../../lib/sales-row-view';
import { useEscFirst } from '../../../lib/use-modal-esc';

interface CardProps {
  order: SalesOrder;
  canViewAmount: boolean;
  onPhoto: (url: string) => void;
}

const Card: React.FC<CardProps & { anchor: HTMLElement; onClose: () => void }> = ({ order: o, canViewAmount, onPhoto, anchor, onClose }) => {
  const box = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState('');
  useEscFirst(true, onClose);

  // Di bawah ikon, atau di atasnya kalau di bawah tidak muat. Ditaruh di body supaya tidak terpotong daftar yang bergulir.
  useLayoutEffect(() => {
    const el = box.current!, a = anchor.getBoundingClientRect(), h = el.offsetHeight, edge = 12;
    const top = a.bottom + 6 + h <= window.innerHeight - edge ? a.bottom + 6 : a.top - 6 - h;
    el.style.top = `${Math.max(edge, top)}px`;
    el.style.left = `${Math.max(edge, Math.min(a.left - 16, window.innerWidth - el.offsetWidth - edge))}px`;
    el.focus({ preventScroll: true });
    return () => { if (el.contains(document.activeElement)) anchor.focus({ preventScroll: true }); };
  }, [anchor]);

  useEffect(() => {
    const away = (e: Event) => { const t = e.target as Node; if (!box.current?.contains(t) && !anchor.contains(t)) onClose(); };
    document.addEventListener('mousedown', away);
    window.addEventListener('scroll', away, true);
    window.addEventListener('resize', onClose);
    return () => {
      document.removeEventListener('mousedown', away);
      window.removeEventListener('scroll', away, true);
      window.removeEventListener('resize', onClose);
    };
  }, [anchor, onClose]);

  const copy = (label: string, text: string) => navigator.clipboard.writeText(text).then(() => setCopied(label), () => setCopied(`!${label}`));
  const market = isMarketplaceOrder(o);
  const none = market ? `Diurus ${o.platformChannel || o.platformOrder || 'marketplace'}` : 'Belum diisi';
  const total = o.totalPrice || 0, fee = o.platformFee || 0;
  const facts: { label: string; value: string; num?: boolean; copy?: boolean; note?: string }[] = [
    { label: 'Nama', value: displayName(o), copy: true },
    { label: 'Telepon', value: (o.phoneNumber || '').trim(), num: true, copy: true },
    ...(canViewAmount ? [{ label: 'Total belanja', value: formatNTDShort(total + fee), num: true, note: [dpOf(o) ? `COD ${formatNTDShort(codBillOf(o))}, sisanya ditransfer` : '', fee ? `Masuk ${formatNTDShort(total)} sesudah biaya platform` : ''].filter(Boolean).join('. ') }] : []),
    { label: 'Alamat', value: (o.pickupDetails || '').trim(), copy: true },
  ];

  return createPortal(
    <div ref={box} className="kbi-sd-theme kbi-sd-buyer" role="dialog" aria-label={`Data pembeli ${displayName(o)}`} tabIndex={-1}>
      <div className="kbi-sd-buyer__head">
        <h3>Data pembeli</h3>
        <button type="button" className="kbi-sd-ghost" aria-label="Tutup data pembeli" onClick={onClose}><X size={16} /></button>
      </div>
      <dl className="kbi-sd-facts">
        {facts.map((f) => (
          <div key={f.label}>
            <dt>{f.label}</dt>
            <dd className={[f.num && f.value && 'kbi-sd-num', !f.value && 'is-soft'].filter(Boolean).join(' ') || undefined}>
              {f.value || none}
              {f.note && <small>{f.note}</small>}
              {f.label === 'Alamat' && o.addressPhotoUrl && <button type="button" className="kbi-sd-link kbi-sd-buyer__photo" onClick={() => { onClose(); onPhoto(o.addressPhotoUrl!); }}>Lihat foto alamat</button>}
            </dd>
            {f.copy && f.value && (
              <button type="button" className="kbi-sd-link" aria-label={`Salin ${f.label}`} onClick={() => copy(f.label, f.value)}>
                {copied === f.label ? 'Disalin' : copied === `!${f.label}` ? 'Gagal' : 'Salin'}
              </button>
            )}
          </div>
        ))}
      </dl>
    </div>,
    document.body
  );
};

export const BuyerInfo: React.FC<CardProps> = (props) => {
  const [open, setOpen] = useState(false);
  const icon = useRef<HTMLButtonElement>(null);
  // Harus tetap sama antar render, lihat BigWindow
  const close = useCallback(() => setOpen(false), []);
  return (
    <>
      <button
        ref={icon} type="button" className="kbi-sd-buyer__i" aria-label={`Data pembeli ${displayName(props.order)}`} title="Lihat nama, telepon, total, dan alamat"
        aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((v) => !v)}
      ><Info size={16} aria-hidden="true" /></button>
      {open && <Card {...props} anchor={icon.current!} onClose={close} />}
    </>
  );
};
