// Satu baris order di daftar kerja Sales Orders desktop. Isi teksnya dari sales-row-view.ts.
import React from 'react';
import { Loader2, MoreHorizontal, Pin, Printer } from 'lucide-react';
import { upfrontLeft } from '../../../lib/dp';
import { isUnpaidTransferOrder } from '../../../lib/db-helpers';

/** Order transfer yang masih bisa menerima uang dari Sales Orders */
export const canReceiveHere = (o: Row['order']) => isUnpaidTransferOrder(o) && ['draft', 'confirmed', 'packed', 'shipped'].includes(o.status || 'draft');
import { formatNTDShort } from '../../../lib/decimal-utils';
import { GROUP_STATUS, mainAction, menuActions, rowText, type ActionKey, type Row } from '../../../lib/sales-row-view';
import { WrongTag } from '../wrong-ship/WrongShipPart';
import { Cover, Menu } from './parts';

/** Yang sama untuk semua baris. Harus stabil (useMemo) supaya baris tidak digambar ulang percuma. */
export interface RowView {
  courierOf: (o: Row['order']) => string;
  channelColor: (name: string) => string;
  coverOf: (o: Row['order']) => string;
  canEdit: boolean;
  canIncome: boolean;
  canViewAmount: boolean;
  act: (key: ActionKey, row: Row) => void;
  open: (id: string) => void;
  /** Buka menu ⋯ order ini; '' = tutup */
  menu: (id: string) => void;
}

interface OrderRowProps {
  row: Row;
  view: RowView;
  searching: boolean;
  selected: boolean;
  menuOpen: boolean;
  /** Sedang diproses: tombolnya dikunci. Teksnya (mis. langkah Auto iOPEN) tampil di baris. */
  busy: boolean | string;
}

export const OrderRow: React.FC<OrderRowProps> = React.memo(({ row, view, searching, selected, menuOpen, busy }) => {
  const { order } = row;
  const t = rowText(row, { courier: view.courierOf(order), unpaidTransfer: isUnpaidTransferOrder(order), searching, canViewAmount: view.canViewAmount });
  const main = mainAction(row, { canEdit: view.canEdit, canIncome: view.canIncome, searching });
  const status = GROUP_STATUS[row.group];
  const stop = (fn: () => void) => (e: React.MouseEvent) => { e.stopPropagation(); fn(); };
  // Transfer belum lunas: tombol Terima langsung di baris, selain tombol utama order tertahan transfer
  const canTake = view.canIncome && view.canEdit && main?.key !== 'transfer' && canReceiveHere(order);

  return (
    <tr className={selected ? 'is-open' : ''} onClick={() => view.open(order.id)}>
      <th scope="row" className="c-buku">
        <div className="kbi-sd-book">
          <Cover src={view.coverOf(order)} titles={t.titles} />
          <div>
            <button type="button" className="kbi-sd-title kbi-sd-cut" onClick={stop(() => view.open(order.id))} aria-expanded={selected}>
              {t.title}<span>{t.more}</span>
            </button>
            <span className="kbi-sd-sub kbi-sd-cut" data-tone={t.qtyTone} title={t.qty}>{t.tag && <><WrongTag order={order} />{' '}</>}{t.qty}</span>
            <span className="kbi-sd-who kbi-sd-cut">{t.who}</span>
          </div>
        </div>
      </th>
      <td className="c-beli">
        <span className="kbi-sd-buyer kbi-sd-cut" title={t.buyer}>
          {order.isPinned && row.group !== 'hold' && <Pin size={12} aria-label="Di-pin" />}{t.buyer}
        </span>
        <span className="kbi-sd-sub kbi-sd-from">
          <i style={{ background: view.channelColor(order.websiteOrder ? 'Website' : t.channel) }} aria-hidden="true" />
          {/* SO turunan: akhirannya (-SK, -KU, -BL, -SISA) harus terbaca, jadi nama salurannya cukup lewat warna */}
          <span className="kbi-sd-cut" title={`${t.channel} ${t.code}`}>{!order.wrongShipOf && !order.parentOrderId && <span className={order.websiteOrder ? undefined : 'kanal'}>{t.channel} </span>}{!order.websiteOrder && <span className="kbi-sd-num">{t.code}</span>}</span>
        </span>
        {/* "Orderan Website" panjang: kodenya di baris sendiri supaya tidak terpotong */}
        {order.websiteOrder && <span className="kbi-sd-sub kbi-sd-num">{t.code}</span>}
      </td>
      <td className="c-kirim">
        <span className="kbi-sd-cut">{t.courier}</span>
        {canTake && typeof busy !== 'string' ? (
          <button type="button" className="kbi-sd-paylink kbi-sd-num" disabled={!!busy} title="Terima transfer" onClick={stop(() => view.act('transfer', row))}>
            Terima {formatNTDShort(upfrontLeft(order))}
          </button>
        ) : (
          <span className="kbi-sd-sub kbi-sd-cut" data-tone={t.payTone} title={(order as any).iopenAutoOrder?.error || t.pay}>
            {typeof busy === 'string' ? busy : t.pay}
          </span>
        )}
      </td>
      <td className="c-info">
        {searching && <span className="kbi-sd-chip" data-tone={status.tone}>{status.label}</span>}
        {t.when && (
          <span className="kbi-sd-when kbi-sd-num" title={`${t.when.what} ${t.when.date}`}>
            <b><span className="kbi-sd-when__what">{t.when.what} </span>{t.when.date}</b><i data-tone={t.when.tone}>{t.when.age}</i>
          </span>
        )}
        {t.info && <span className={`kbi-sd-info ${row.group === 'lengkapi' ? '' : 'kbi-sd-cut'} ${t.infoIsResi ? 'kbi-sd-num' : ''}`} data-tone={t.infoTone} title={t.info}>{t.info}</span>}
        {t.sub && <span className="kbi-sd-sub kbi-sd-cut" data-tone={t.subTone}>{t.sub}<span className="lebar">{t.subMore}</span></span>}
      </td>
      <td className="c-total kbi-sd-num">{view.canViewAmount && <><small>NT$</small> {formatNTDShort(order.totalPrice || 0).replace('NT$ ', '')}</>}</td>
      <td className="c-aksi">
        <div className="kbi-sd-acts">
          {row.late && view.canEdit && (
            <button type="button" className="kbi-sd-btn" disabled={!!busy} onClick={stop(() => view.act('return', row))}>Tandai return</button>
          )}
          {row.group === 'resi' && view.canEdit && (
            <button type="button" className="kbi-sd-btn kbi-sd-btn--icon" aria-label={`Cetak resi ${t.buyer}`} title="Cetak resi" disabled={!!busy} onClick={stop(() => view.act('print', row))}>
              <Printer size={16} />
            </button>
          )}
          {main && (
            <button type="button" className={`kbi-sd-btn ${main.main ? 'kbi-sd-btn--main' : ''} ${main.tone === 'pay' ? 'kbi-sd-btn--pay' : ''}`} disabled={!!busy} onClick={stop(() => view.act(main.key, row))}>
              {busy ? <Loader2 size={15} className="animate-spin" aria-label="Sedang diproses" /> : main.label}
            </button>
          )}
          <button type="button" className="kbi-sd-dots" data-kbi-sd-menu aria-label={`Tindakan lain untuk order ${t.buyer}`} aria-expanded={menuOpen} onClick={stop(() => view.menu(menuOpen ? '' : order.id))}>
            <MoreHorizontal size={17} />
          </button>
        </div>
        {menuOpen && (
          <div data-kbi-sd-menu onClick={(e) => e.stopPropagation()}>
            <Menu items={menuActions(row, view).map((a) => ({ ...a, run: () => view.act(a.key, row) }))} />
          </div>
        )}
      </td>
    </tr>
  );
});
