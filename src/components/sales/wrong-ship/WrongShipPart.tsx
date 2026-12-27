// Bagian Salah Kirim dan Kirim sebagian di rincian order: SO terkait, uang selisih, riwayat, dan tombolnya.
// Dipakai panel samping, rincian lengkap, dan rincian HP. Tidak tampil kalau ordernya tidak punya SO terkait.
import React from 'react';
import type { ExtraBill, SalesOrder } from '../../../types';
import { formatNTDShort } from '../../../lib/decimal-utils';
import { getTimestampMs, shortDate } from '../../../lib/order-dates';
import { isPendingOrder } from '../../../lib/sales-queue';
import { displayCode } from '../../../lib/sales-row-view';
import { eventsOf, eventText, relatedOrders, wrongShipTag } from '../../../lib/wrong-ship';
import { isIncomplete } from '../../../lib/order-data';
import { namesOf, statusWord } from '../../../lib/wrong-ship-view';
import type { WrongOpen } from './WrongShipSmall';
import './WrongShip.css';

export const WrongTag: React.FC<{ order: SalesOrder }> = ({ order }) => {
  const tag = wrongShipTag(order);
  return tag && <span className="kbi-ws-tag" data-tag={tag.tone}>{tag.text}</span>;
};

export interface WrongShipPartProps {
  order: SalesOrder;
  orders: SalesOrder[];
  canEdit: boolean;
  canIncome: boolean;
  canViewAmount: boolean;
  onAct: (open: WrongOpen) => void;
  onOpenOrder: (order: SalesOrder) => void;
}

export const Bill: React.FC<Pick<WrongShipPartProps, 'order' | 'canEdit' | 'canIncome' | 'onAct'> & { bill: ExtraBill }> = ({ order: o, bill: b, canEdit, canIncome, onAct }) => {
  const extra = b.kind === 'extra', amount = formatNTDShort(b.cents), money = canIncome && canEdit && (o.status === 'shipped' || o.status === 'completed');
  return (
    <div className="kbi-ws-bill" data-paid={b.status === 'paid' || undefined}>
      <div><h3>{extra ? 'Tambahan bayar' : 'Kelebihan bayar'}</h3><span className="kbi-ws-tag" data-tag={b.status === 'paid' ? 'green' : 'amber'}>{b.status === 'paid' ? `${extra ? 'Diterima' : 'Dikembalikan'} ${shortDate(b.date ? new Date(`${b.date}T12:00`).getTime() : 0)}` : 'Menunggu'}</span></div>
      <div><span>{b.label}{b.status === 'paid' ? `, ${b.cash === '1102' ? 'Cash Rupiah' : 'Cash NTD'}` : ''}</span><b className="kbi-sd-num">{amount}</b></div>
      {money && (
        <div>
          {b.status === 'open' ? (
            <>
              <button type="button" className="kbi-sd-btn kbi-sd-btn--pay" onClick={() => onAct({ kind: 'pay', id: o.id, billId: b.id })}>{extra ? `Terima tambahan ${amount}` : `Kembalikan ${amount}`}</button>
              <button type="button" className="kbi-sd-link" onClick={() => onAct({ kind: 'drop', id: o.id, billId: b.id })}>{extra ? 'Jadikan diskon' : 'Tidak jadi'}</button>
            </>
          ) : <button type="button" className="kbi-sd-link" onClick={() => onAct({ kind: 'undo', id: o.id, billId: b.id })}>{extra ? 'Batalkan penerimaan' : 'Batalkan pengembalian'}</button>}
        </div>
      )}
    </div>
  );
};

export const WrongShipPart: React.FC<WrongShipPartProps> = (props) => {
  const { order: o, orders, canEdit, canViewAmount, onAct, onOpenOrder } = props;
  const events = eventsOf(o), ws = o.wrongShip;
  const related = relatedOrders(o, (id) => orders.find((x) => x.id === id));
  if (!events.length && !o.wrongShipOf && !o.extraBills?.length && !related.length) return null;
  const live = o.status === 'shipped' || o.status === 'completed';
  const noBl = ws?.choice === 'buy' && !related.some((x) => x.id === ws.bl?.id && x.status !== 'cancelled');
  return (
    <section className="kbi-ws-panel" aria-label={events.length || o.wrongShipOf ? 'Salah kirim' : 'Kirim sebagian'}>
      {related.length > 0 && (
        <div className="kbi-ws-links">
          <h3>SO terkait</h3>
          {related.map((x) => (
            <button key={x.id} type="button" onClick={() => onOpenOrder(x)}><b className="kbi-sd-num">{displayCode(x)}</b><span>{[x.id === o.parentOrderId ? 'SO induk' : x.parentOrderId === o.id ? 'Sisa kirim' : '', isIncomplete(x) && isPendingOrder(x) ? 'Perlu dilengkapi' : statusWord(x)].filter(Boolean).join(', ')}</span></button>
          ))}
        </div>
      )}
      {canViewAmount && (o.extraBills || []).map((b) => <Bill key={b.id} {...props} bill={b} />)}
      {events.map((e) => <p key={e.id} className="kbi-sd-sub">{shortDate(getTimestampMs(e.at))}. {eventText(e)}.</p>)}
      {canEdit && live && ws && (
        <div className="kbi-ws-acts">
          {noBl && <button type="button" className="kbi-sd-btn" onClick={() => onAct({ kind: 'again', id: o.id })}>Buat SO {namesOf(ws.wanted)}</button>}
          <button type="button" className="kbi-sd-btn" onClick={() => onAct({ kind: 'change', id: o.id })}>Ganti pilihan</button>
          <button type="button" className="kbi-sd-btn kbi-sd-btn--danger" onClick={() => onAct({ kind: 'cancel', id: o.id })}>Batalkan salah kirim</button>
        </div>
      )}
    </section>
  );
};
