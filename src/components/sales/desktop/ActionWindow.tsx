// Bingkai jendela tindakan Sales Orders desktop: judul dengan ikon, kartu order, isi, dan deretan tombol.
import React from 'react';
import { createPortal } from 'react-dom';
import type { SalesOrder } from '../../../types';
import { displayName } from '../../../lib/sales-row-view';
import { useModalEsc } from '../../../lib/use-modal-esc';
import { Cover } from './parts';

export type WindowTone = 'green' | 'amber' | 'blue' | 'red';

export interface ActionWindowProps {
  tone: WindowTone;
  icon: React.ReactNode;
  title: string;
  sub?: React.ReactNode;
  className?: string;
  /** Kartu order di bawah judul */
  order?: SalesOrder;
  /** Teks kanan kartu order, mis. NT$ 320 */
  amount?: string;
  /** Teks baris kedua kartu order (kode, judul buku, cara bayar) */
  line?: string;
  coverOf?: (o: SalesOrder) => string;
  /** Lebar jendela; bawaan 440 */
  width?: number;
  busy?: boolean;
  onClose: () => void;
  foot: React.ReactNode;
  children?: React.ReactNode;
}

export const OrderCard: React.FC<{ order: SalesOrder; line: string; amount?: string; cover?: string }> = ({ order, line, amount, cover }) => (
  <div className="kbi-sd-ordercard">
    <Cover src={cover} titles={(order.items || []).length || 1} small />
    <div className="kbi-sd-ordercard__text">
      <b>{displayName(order)}</b>
      <span>{line}</span>
    </div>
    {amount && <strong className="kbi-sd-ordercard__amount">{amount}</strong>}
  </div>
);

export const ActionWindow: React.FC<ActionWindowProps> = ({
  tone, icon, title, sub, className = '', order, amount, line, coverOf, width = 440, busy, onClose, foot, children,
}) => {
  useModalEsc(true, () => { if (!busy) onClose(); });
  return createPortal(
    <div
      className="kbi-sd-theme kbi-sd-scrim"
      onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}
    >
      <section className={`kbi-sd-act ${className}`} role="dialog" aria-modal="true" aria-labelledby="kbi-sd-act-title" style={{ width }}>
        <div className="kbi-sd-act__head">
          <span className="kbi-sd-act__icon" data-tone={tone} aria-hidden="true">{icon}</span>
          <div>
            <h2 id="kbi-sd-act-title">{title}</h2>
            {sub && <p>{sub}</p>}
          </div>
        </div>
        {order && <OrderCard order={order} line={line || ''} amount={amount} cover={coverOf?.(order)} />}
        <div className="kbi-sd-act__body">{children}</div>
        <div className="kbi-sd-act__foot">{foot}</div>
      </section>
    </div>,
    document.body,
  );
};
