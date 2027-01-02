// Rincian lengkap satu order di layar 1024px ke atas. Tindakannya dijalankan SalesDesktop, sama seperti di daftar.
import React, { useMemo } from 'react';
import { Loader2, X } from 'lucide-react';
import type { SalesOrder } from '../../../types';
import { codBillOf, dpOf } from '../../../lib/dp';
import { isUnpaidTransferOrder } from '../../../lib/db-helpers';
import { formatDiscount, formatNTDShort } from '../../../lib/decimal-utils';
import { discountLines } from '../../../lib/promo';
import { nominalNote } from '../../../lib/receivables';
import { buyerHistory } from '../../../lib/order-buyers';
import { getOrderDateMs, getTimestampMs, shortDate } from '../../../lib/order-dates';
import { detailActions, detailFacts, detailSteps, isMarketplaceOrder, orderReason } from '../../../lib/order-detail';
import { isPendingOrder } from '../../../lib/sales-queue';
import { leftOutText } from '../../../lib/split-order';
import { displayCode, displayName, GROUP_STATUS, missingText, type ActionKey, type Row, type RowAction } from '../../../lib/sales-row-view';
import type { RowView } from './OrderRow';
import { itemNote } from '../../../lib/wrong-ship';
import { webLabel } from '../../../lib/website-order';
import { WebNotice } from '../WebsiteOrder';
import { WrongShipPart, WrongTag, type WrongShipPartProps } from '../wrong-ship/WrongShipPart';
import { BigWindow, Cover, Menu } from './parts';
import './OrderWindows.css';

interface OrderDetailProps {
  row: Row;
  view: RowView;
  orders: SalesOrder[];
  purchaseOrders: any[];
  stockReady: boolean;
  canShip: boolean;
  isOwner: boolean;
  /** Nama pembuat order, atau kosong kalau tidak diketahui */
  author: string;
  bankAccount: string;
  coverOfBook: (bookId: string) => string;
  busy: boolean | string;
  menuOpen: boolean;
  /** Jendela lain sedang di depannya */
  covered: boolean;
  onWrong: WrongShipPartProps['onAct'];
  onOpenOrder: WrongShipPartProps['onOpenOrder'];
  onCopy: (text: string, label: string) => void;
  onPreview: (image: { url: string; title: string }) => void;
  onClose: () => void;
}

const plain = (cents: number) => formatNTDShort(cents).replace('NT$ ', '');

const lastChange = (o: SalesOrder): string => {
  const ms = getTimestampMs(o.updatedAt);
  if (!ms) return '';
  const d = new Date(ms);
  return `Terakhir diubah ${shortDate(ms)}, ${String(d.getHours()).padStart(2, '0')}.${String(d.getMinutes()).padStart(2, '0')}`;
};

export const OrderDetail: React.FC<OrderDetailProps> = (props) => {
  const { row, view, orders, purchaseOrders, stockReady, canShip, busy, onCopy } = props;
  const { order: o, group, entry } = row;
  const { canEdit, canIncome, canViewAmount } = view;
  const name = displayName(o);
  const market = isMarketplaceOrder(o);
  const channel = webLabel(o) || o.platformChannel || o.platformOrder || '';
  const unpaidTransfer = isUnpaidTransferOrder(o);
  const status = GROUP_STATUS[group];
  const reason = orderReason(row, { purchaseOrders, stockReady, canShip, canViewAmount });
  const groups = detailFacts(o, { courier: view.courierOf(o), unpaidTransfer, bankAccount: props.bankAccount, name });
  const all = detailActions(row, { canEdit, canIncome, isOwner: props.isOwner });
  const actions = { ...all, more: all.more.filter((a) => a.key !== 'wrongChange' && a.key !== 'wrongCancel') };
  const past = useMemo(() => buyerHistory(orders, o), [orders, o]);

  const items = o.items || [];
  const pcs = items.reduce((n, it) => n + (it.qty || 0), 0);
  const subtotal = o.subtotal ?? items.reduce((n, it) => n + (it.lineTotal || 0), 0);
  const run = (key: ActionKey) => view.act(key, row);
  const button = (a: RowAction) => <button key={a.key} type="button" className="kbi-sd-btn kbi-sd-btn--big" disabled={!!busy} onClick={() => run(a.key)}>{a.label}</button>;

  return (
    <BigWindow className="kbi-sd-detail" labelledBy="kbi-sd-detail-title" covered={props.covered} onClose={() => (props.menuOpen ? view.menu('') : props.onClose())}>
      <div className="kbi-sd-detail__head">
        <div>
          <div className="kbi-sd-detail__code">
            <span className="kbi-sd-num">{displayCode(o)}</span>
            <button type="button" className="kbi-sd-link" aria-label="Salin kode order" onClick={() => onCopy(displayCode(o), 'Kode order')}>Salin</button>
            <span className="kbi-sd-chip" data-tone={status.tone}>{status.label}</span>
            <WrongTag order={o} />
            {o.isMarketplaceRefunded && <span className="kbi-sd-chip" data-tone="return">Sudah di-refund</span>}
          </div>
          <h2 id="kbi-sd-detail-title">{name}</h2>
          <p>{[channel, `dipesan ${shortDate(getOrderDateMs(o))}`].filter(Boolean).join(', ')}</p>
        </div>
        <button type="button" className="kbi-sd-ghost kbi-sd-form__x" aria-label="Tutup rincian" onClick={props.onClose}><X size={18} /></button>
      </div>

      <ol className="kbi-sd-steps" aria-label="Perjalanan order">
        {detailSteps(o, props.author).map((s) => (
          <li key={s.label} data-state={s.state} aria-current={s.state === 'now' ? 'step' : undefined}><b>{s.label}</b><span>{s.date}</span></li>
        ))}
      </ol>

      <div className="kbi-sd-detail__scroll">
        <WebNotice order={o} canEdit={canEdit} />
        <div className="kbi-sd-why" data-kind={reason.tone}>
          <p><b>{reason.head}</b> {reason.text}</p>
          {actions.split && <button type="button" className="kbi-sd-btn" disabled={!!busy} onClick={() => run('split')}>{actions.split.label}</button>}
        </div>

        <div className="kbi-sd-detail__body">
          <section aria-label="Daftar buku">
            <div className="kbi-sd-detail__title"><h3>{items.length > 1 && items.length !== pcs ? `${items.length} judul, ` : ''}{pcs} buku</h3></div>
            <ul className="kbi-sd-detail__books">
              {items.map((it, i) => {
                const cover = it.bookCover || props.coverOfBook(it.bookId);
                const from = itemNote(it, o);
                const out = from ? '' : leftOutText(it, o);
                const short = out || from ? undefined : entry?.missing.find((m) => m.bookId === it.bookId);
                const unknown = it.bookId === 'unknown';
                const note = from || out || (unknown ? 'Belum cocok dengan katalog' : short ? missingText(short) : isPendingOrder(o) && stockReady && !o.isDraft ? 'Stok ada' : '');
                return (
                  <li key={`${it.bookId}-${i}`} className={out ? 'is-out' : undefined}>
                    {cover
                      ? <button type="button" aria-label={`Lihat cover ${it.bookName}`} onClick={() => props.onPreview({ url: cover, title: it.bookName })}><Cover src={cover} /></button>
                      : <Cover />}
                    <span>
                      <b>{it.bookName}</b>
                      {note && <span className="kbi-sd-sub" data-tone={short || (unknown && !out) ? 'red' : undefined}>{note}</span>}
                    </span>
                    <span className="kbi-sd-num">
                      {canViewAmount && <b>{it.isFree ? 'Gratis' : plain(it.lineTotal || 0)}</b>}
                      <span className="kbi-sd-sub">{canViewAmount && !it.isFree ? `${it.qty} × ${plain(it.unitPrice || 0)}` : `${it.qty} buku`}</span>
                    </span>
                  </li>
                );
              })}
            </ul>
            {canViewAmount && (
              <div className="kbi-sd-totals kbi-sd-num">
                {(!!o.discount || !!o.platformFee || !!o.separateCents) && <div><span>Subtotal</span><span>{formatNTDShort(subtotal)}</span></div>}
                {!!o.separateCents && <div><span>Dibayar terpisah</span><span>−{formatNTDShort(o.separateCents)}</span></div>}
                {discountLines(o).map((l) => <div key={l.label}><span>{l.label}</span><span>{formatDiscount(l.cents).replace(/\.00$/, '')}</span></div>)}
                {!!o.discountNote && <p className="kbi-sd-sub">{o.discountNote}</p>}
                {!!o.platformFee && (
                  <>
                    <div><span>Dibayar pembeli</span><span>{formatNTDShort((o.totalPrice || 0) + o.platformFee)}</span></div>
                    <div><span>Biaya platform</span><span>−{formatNTDShort(o.platformFee)}</span></div>
                  </>
                )}
                <div className="is-total"><span>{o.platformFee ? 'Masuk ke rekening' : !market && o.paymentMethod === 'COD' && !dpOf(o) ? 'Total COD' : 'Total'}</span><span>{formatNTDShort(o.totalPrice || 0)}</span></div>
                {dpOf(o) > 0 && <div><span>Transfer di muka</span><span>{formatNTDShort(dpOf(o))}</span></div>}
                {dpOf(o) > 0 && <div><span>Dibayar COD</span><span>{formatNTDShort(codBillOf(o))}</span></div>}
                {nominalNote(o) && <p className="kbi-sd-sub">{nominalNote(o)}</p>}
              </div>
            )}
            <WrongShipPart order={o} orders={orders} canEdit={canEdit} canIncome={canIncome} canViewAmount={canViewAmount} onAct={props.onWrong} onOpenOrder={props.onOpenOrder} />
            {past && <div className="kbi-sd-detail__past"><h3>Riwayat pembeli</h3><p>{past}</p></div>}
          </section>

          <div>
            {groups.map((g) => (
              <section key={g.title} aria-label={g.title}>
                <div className="kbi-sd-detail__title">
                  <h3>{g.title}</h3>
                  {g.sendText && <button type="button" className="kbi-sd-link" onClick={() => onCopy(g.sendText!, 'Nama, telepon, dan toko')}>Salin data kirim</button>}
                </div>
                <dl className="kbi-sd-facts">
                  {g.facts.map((f) => (
                    <div key={f.label + f.value}>
                      <dt>{f.label}</dt>
                      <dd className={[f.num && 'kbi-sd-num', f.soft && 'is-soft'].filter(Boolean).join(' ') || undefined} data-tone={f.tone}>{f.value}</dd>
                      {f.copy && <button type="button" className="kbi-sd-link" aria-label={`Salin ${f.label}`} onClick={() => onCopy(f.copy!, f.label)}>Salin</button>}
                      {f.open && (
                        <button
                          type="button" className="kbi-sd-link" aria-label={`${f.open.label} ${f.label}`}
                          onClick={() => props.onPreview({ url: f.open!.photo, title: 'Foto alamat' })}
                        >{f.open.label}</button>
                      )}
                    </div>
                  ))}
                </dl>
              </section>
            ))}
            {market && <p className="kbi-sd-soft">Telepon, alamat, kurir, dan pembayaran diurus {channel || 'marketplace'}.</p>}
          </div>
        </div>
      </div>

      <div className="kbi-sd-form__foot">
        <span className="kbi-sd-soft">{typeof busy === 'string' ? busy : lastChange(o)}</span>
        {actions.more.length > 0 && (
          <span className="kbi-sd-more" data-kbi-sd-menu>
            <button type="button" className="kbi-sd-btn kbi-sd-btn--big" aria-expanded={props.menuOpen} disabled={!!busy} onClick={() => view.menu(props.menuOpen ? '' : 'detail')}>Lainnya</button>
            {props.menuOpen && <Menu items={actions.more.map((a) => ({ ...a, run: () => run(a.key) }))} />}
          </span>
        )}
        {actions.side.map(button)}
        {actions.main && (
          <button type="button" className="kbi-sd-btn kbi-sd-btn--big kbi-sd-btn--solid" disabled={!!busy} onClick={() => run(actions.main!.key)}>
            {busy ? <Loader2 size={16} className="animate-spin" aria-label="Sedang diproses" /> : actions.main.key === 'complete' ? 'Tandai selesai' : actions.main.label}
          </button>
        )}
      </div>
    </BigWindow>
  );
};
