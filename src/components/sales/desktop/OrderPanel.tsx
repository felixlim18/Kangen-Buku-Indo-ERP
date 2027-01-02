// Panel rincian order di samping daftar kerja. Rincian lengkap (jendela lama) tetap satu klik dari sini.
import React, { useEffect, useState } from 'react';
import { payMethodText, upfrontOf } from '../../../lib/dp';
import { sidePanel } from '../../../lib/side-panel';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { db } from '../../../lib/firebase';
import { canRefund, dayText, fromJournal, fromSalesOrder, leftOf, ntd, paymentLine, type Payment } from '../../../lib/transfer-income';
import type { SalesOrder } from '../../../types';
import { Copy, Loader2, MoreHorizontal, X } from 'lucide-react';
import { formatDiscount, formatNTD, formatNTDShort } from '../../../lib/decimal-utils';
import { discountLines } from '../../../lib/promo';
import { nominalNote } from '../../../lib/receivables';
import { accountName, displayCode, editableFacts, mainAction, menuActions, missingText, orderFacts, orderSteps, rowText, type Fact, type FactField, type Row } from '../../../lib/sales-row-view';
import { isUnpaidTransferOrder } from '../../../lib/db-helpers';
import type { RowView } from './OrderRow';
import { Cover, Menu } from './parts';
import { canReceiveHere } from './OrderRow';
import { leftOutText } from '../../../lib/split-order';
import { itemNote, unbilledText } from '../../../lib/wrong-ship';
import { WebNotice } from '../WebsiteOrder';
import { WrongShipPart, WrongTag, type WrongShipPartProps } from '../wrong-ship/WrongShipPart';

/** Uang masuk dan keluar order transfer ini, langsung dari jurnalnya */
const usePayments = (id: string, on: boolean) => {
  const [list, setList] = useState<Payment[] | null>(null);
  useEffect(() => {
    if (!on) return;
    return onSnapshot(query(collection(db, 'journalEntries'), where('refId', '==', id)), (s) => setList(s.docs.map((d) => fromJournal(d.id, d.data())).filter((p): p is Payment => !!p && !p.extra).sort((a, b) => b.date.localeCompare(a.date))), () => setList([]));
  }, [id, on]);
  return list;
};

/** Satu baris data. Nomor yang boleh diubah: klik dua kali, Enter menyimpan, Esc batal. */
const FactRow: React.FC<{ fact: Fact; onCopy: OrderPanelProps['onCopy']; onSave: (field: FactField, value: string) => boolean }> = ({ fact: f, onCopy, onSave }) => {
  const [text, setText] = useState<string | null>(null); // null = tidak sedang diubah
  useEffect(() => setText(null), [f.value]); // sudah tersimpan, juga lewat dialog nomor ganda
  if (f.edit && text !== null) {
    return (
      <div>
        <dt>{f.label}</dt>
        <dd>
          <form className="kbi-sd-factedit" data-kbi-sd-edit onSubmit={(e) => { e.preventDefault(); if (onSave(f.edit!, text)) setText(null); }}>
            <input
              value={text} aria-label={f.label} autoFocus autoComplete="off" spellCheck={false} onFocus={(e) => e.target.select()}
              onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setText(null); }}
            />
            <button type="submit" className="kbi-sd-link">Simpan</button>
            <button type="button" className="kbi-sd-ghost" aria-label={`Batal mengubah ${f.label}`} onClick={() => setText(null)}><X size={15} /></button>
          </form>
        </dd>
      </div>
    );
  }
  const start = (e: React.MouseEvent) => { if (f.edit && !(e.target as Element).closest('button')) setText(f.value); };
  return (
    <div data-edit={f.edit} title={f.edit && 'Klik dua kali untuk mengubah'} onDoubleClick={start}>
      <dt>{f.label}</dt>
      <dd className={!f.value ? 'is-soft' : f.strong ? 'kbi-sd-num is-strong' : 'kbi-sd-num'}>{f.value || 'Belum diisi'}</dd>
      {f.copy && <button type="button" className="kbi-sd-link" aria-label={`Salin ${f.label}`} onClick={() => onCopy(f.copy!, f.label)}>Salin</button>}
    </div>
  );
};

interface OrderPanelProps {
  row: Row;
  view: RowView;
  coverOfBook: (bookId: string) => string;
  busy: boolean | string;
  menuOpen: boolean;
  orders: SalesOrder[];
  onWrong: WrongShipPartProps['onAct'];
  onOpenOrder: WrongShipPartProps['onOpenOrder'];
  isOwner: boolean;
  onCopy: (text: string, label: string) => void;
  /** Simpan nomor yang diubah di panel. False = belum bisa disimpan, isiannya tetap terbuka */
  onSaveFact: (field: FactField, value: string) => boolean;
  onDetail: () => void;
  onClose: () => void;
}

export const OrderPanel: React.FC<OrderPanelProps> = ({ row, view, coverOfBook, busy, menuOpen, orders, isOwner, onWrong, onOpenOrder, onCopy, onSaveFact, onDetail, onClose }) => {
  const { order, entry } = row;
  const courier = view.courierOf(order);
  const t = rowText(row, { courier, unpaidTransfer: isUnpaidTransferOrder(order), canViewAmount: view.canViewAmount });
  const main = mainAction(row, { canEdit: view.canEdit, canIncome: view.canIncome });
  // Ganti pilihan dan Batalkan salah kirim punya tempat sendiri di bagian Salah Kirim
  const actions = menuActions(row, view).filter((a) => a.key !== 'wrongChange' && a.key !== 'wrongCancel');
  const transfer = upfrontOf(order) > 0 && !unbilledText(order);
  const pays = usePayments(order.id, transfer && view.canViewAmount && (order.amountPaid || 0) > 0);
  const tr = transfer ? fromSalesOrder(order) : null;

  return (
    <aside ref={sidePanel} className="kbi-sd-panel" aria-label="Rincian order">
      <div>
        <div className="kbi-sd-panel__top">
          <span className="kbi-sd-num">{displayCode(order)}</span>
          <button type="button" className="kbi-sd-ghost" aria-label="Salin kode order" onClick={() => onCopy(displayCode(order), 'Kode order')}><Copy size={15} /></button>
          <WrongTag order={order} />
          <button type="button" className="kbi-sd-ghost kbi-sd-panel__close" aria-label="Tutup rincian" onClick={onClose}><X size={18} /></button>
        </div>
        <h2>{accountName(order)}</h2>
        <p>{[t.channel, typeof busy === 'string' ? busy : t.pay].filter(Boolean).join(', ')}</p>
      </div>

      <WebNotice order={order} canEdit={view.canEdit} />

      <ol className="kbi-sd-steps">
        {orderSteps(order).map((s) => (
          <li key={s.label} data-state={s.state} aria-current={s.state === 'now' ? 'step' : undefined}>
            <b>{s.label}</b>
            <span>{s.date}</span>
          </li>
        ))}
      </ol>

      <dl className="kbi-sd-facts">
        {orderFacts(row, courier, undefined, editableFacts(row, { canEdit: view.canEdit, isOwner })).map((f) => (
          <FactRow key={f.label} fact={f} onCopy={onCopy} onSave={onSaveFact} />
        ))}
      </dl>

      <ul className="kbi-sd-books">
        {(order.items || []).map((it, i) => {
          const note = itemNote(it, order);
          const out = note ? '' : leftOutText(it, order);
          const short = out || note ? undefined : entry?.missing.find((m) => m.bookId === it.bookId);
          const price = view.canViewAmount ? `${it.qty} × ${formatNTDShort(it.unitPrice || 0)}` : `${it.qty} buku`;
          return (
            <li key={`${it.bookId}-${i}`} className={out ? 'is-out' : ''}>
              <Cover src={it.bookCover || coverOfBook(it.bookId)} small />
              <span>
                <b>{it.bookName}</b>
                <span className="kbi-sd-sub" data-tone={short ? 'red' : it.isFree && note ? 'green' : undefined} data-link={!!it.sentVia || undefined}>{note || out || (short ? missingText(short) : price)}</span>
              </span>
              {view.canViewAmount && <span className="kbi-sd-num">{formatNTDShort(it.lineTotal || 0).replace('NT$ ', '')}</span>}
            </li>
          );
        })}
      </ul>

      {view.canViewAmount && (
        <div className="kbi-sd-totals kbi-sd-num">
          {!!order.separateCents && <div><span>Dibayar terpisah</span><span>−{formatNTD(order.separateCents)}</span></div>}
          {discountLines(order).map((l) => <div key={l.label}><span>{l.label}</span><span>{formatDiscount(l.cents)}</span></div>)}
          {!!order.discountNote && <p className="kbi-sd-sub">{order.discountNote}</p>}
          {!!order.platformFee && (
            <>
              <div><span>Dibayar pembeli</span><span>{formatNTD((order.totalPrice || 0) + order.platformFee)}</span></div>
              <div><span>Biaya platform</span><span>−{formatNTD(order.platformFee)}</span></div>
            </>
          )}
          <div className="is-total"><span>Total</span><span>{formatNTDShort(order.totalPrice || 0)}</span></div>
          {nominalNote(order) && <p className="kbi-sd-sub">{nominalNote(order)}</p>}
        </div>
      )}

      {tr && view.canViewAmount && (
        <section className="kbi-sd-pay kbi-sd-num" aria-label="Pembayaran transfer">
          <h3>Pembayaran · {payMethodText(order)} <span data-tone={leftOf(tr) > 0 ? 'amber' : 'green'}>{leftOf(tr) > 0 ? (tr.paid ? 'Sebagian' : tr.dp ? 'Belum ditransfer' : 'Belum dibayar') : tr.dp ? 'Sudah ditransfer' : 'Lunas'}</span></h3>
          {tr.dp > 0 && <div><span>Transfer di muka</span><span>{ntd(tr.dp)}</span></div>}
          {tr.dp > 0 && <div><span>Dibayar COD</span><span>{ntd(tr.cod)}</span></div>}
          <div><span>{tr.dp ? 'Transfer diterima' : 'Sudah diterima'}</span><span>{ntd(tr.paid)}</span></div>
          {leftOf(tr) > 0 && <div><span>{tr.dp ? 'Kurang transfer' : 'Sisa'}</span><span>{ntd(leftOf(tr))}</span></div>}
          {!!pays?.length && <ul>{pays.map((p) => { const l = paymentLine(p); return <li key={p.journalId}><span>{dayText(p.date)}</span><span data-tone={l.out ? 'red' : undefined}>{l.text}</span></li>; })}</ul>}
          {view.canIncome && view.canEdit && (
            <div className="kbi-sd-pay__acts">
              {canReceiveHere(order) && main?.key !== 'transfer' && <button type="button" className="kbi-sd-btn kbi-sd-btn--main" onClick={() => view.act('transfer', row)}>Terima transfer {ntd(leftOf(tr))}</button>}
              {canRefund(tr) && <button type="button" className="kbi-sd-link" data-tone="red" onClick={() => view.act(tr.status === 'returned' ? 'refundPaid' : 'cancelPaid', row)}>{tr.status === 'returned' ? 'Kembalikan uang' : 'Batalkan dan kembalikan uang'}</button>}
            </div>
          )}
        </section>
      )}

      <WrongShipPart order={order} orders={orders} canEdit={view.canEdit} canIncome={view.canIncome} canViewAmount={view.canViewAmount} onAct={onWrong} onOpenOrder={onOpenOrder} />

      <div className="kbi-sd-panel__acts">
        {main && (
          <button type="button" className="kbi-sd-btn kbi-sd-btn--solid" disabled={!!busy} onClick={() => view.act(main.key, row)}>
            {busy ? <Loader2 size={16} className="animate-spin" aria-label="Sedang diproses" /> : main.key === 'complete' ? 'Tandai selesai' : main.label}
          </button>
        )}
        <div>
          {actions.slice(0, 3).map((a) => <button key={a.key} type="button" className="kbi-sd-btn" onClick={() => view.act(a.key, row)}>{a.label}</button>)}
          <button type="button" className="kbi-sd-btn" onClick={onDetail}>Rincian lengkap</button>
          {actions.length > 3 && (
            <span className="kbi-sd-more" data-kbi-sd-menu>
              <button type="button" className="kbi-sd-btn kbi-sd-btn--icon" aria-label="Tindakan lain" aria-expanded={menuOpen} onClick={() => view.menu(menuOpen ? '' : 'panel')}><MoreHorizontal size={17} /></button>
              {menuOpen && <Menu items={actions.slice(3).map((a) => ({ ...a, run: () => view.act(a.key, row) }))} />}
            </span>
          )}
        </div>
      </div>
    </aside>
  );
};
