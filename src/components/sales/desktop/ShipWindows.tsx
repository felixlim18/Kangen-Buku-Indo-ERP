// Jendela Kirim Sales Orders desktop: nomor resi, tanggal kirim, dan cek stok. Aturan tolak kirim lebih awal dan stok kurang tetap dari getShipBlockers.
import React, { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Copy, Loader2, ScanLine, Truck, X } from 'lucide-react';
import type { SalesOrder, SalesOrderItem } from '../../../types';
import { displayCode, displayName } from '../../../lib/sales-row-view';
import { formatNTDShort } from '../../../lib/decimal-utils';
import { useModalEsc } from '../../../lib/use-modal-esc';
import { Cover } from './parts';

export const ShipWindow: React.FC<{
  order: SalesOrder; courier: string; coverOf: (it: SalesOrderItem) => string; stockOf: (bookId: string) => number;
  resi: string; setResi: (v: string) => void; date: string; setDate: (v: string) => void;
  /** Sebab tidak bisa dikirim, dari getShipBlockers */
  early: boolean; askedDate: string; short: string[];
  busy: boolean; onScan: () => void; onCopyOrderNo: () => void; onSave: () => void; onShip: () => void; onClose: () => void;
  /** Nominal tampil hanya kalau pengguna boleh melihat jumlah uang */
  showAmount?: boolean;
  /** Tombol Salin sedang menampilkan "Tersalin" */
  copied?: boolean;
}> = ({
  order, courier, coverOf, stockOf, resi, setResi, date, setDate, early, askedDate, short, busy,
  onScan, onCopyOrderNo, onSave, onShip, onClose, showAmount = true, copied,
}) => {
  useModalEsc(true, () => { if (!busy) onClose(); });
  const [tried, setTried] = useState(false);
  const resiRef = useRef<HTMLInputElement>(null);
  const dateRef = useRef<HTMLInputElement>(null);
  const noResi = !resi.trim();
  const noDate = !date;
  const ship = () => {
    if (noResi || noDate) {
      setTried(true);
      (noResi ? resiRef : dateRef).current?.focus();
      return;
    }
    onShip();
  };
  const items = (order.items || []).filter((it) => !it.markedTertinggal && !it.markedRefund);
  const pcs = items.reduce((n, it) => n + (it.qty || 0), 0);
  const cod = order.paymentMethod === 'COD';
  const orderNo = (order.orderNumber || order.orderCode || order.id || '').replace(/^#+/, '');
  const locked = early || short.length > 0 || busy;
  return createPortal(
    <div
      className="kbi-sd-theme kbi-sd-scrim"
      onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}
    >
      <section className="kbi-sd-act kbi-sd-ship" role="dialog" aria-modal="true" aria-labelledby="kbi-sd-ship-title" style={{ width: 540 }}>
        <div className="kbi-sd-act__head">
          <span className="kbi-sd-act__icon" data-tone="blue" aria-hidden="true"><Truck size={19} /></span>
          <div className="kbi-sd-ship__title">
            <h2 id="kbi-sd-ship-title">Kirim order {displayName(order)}</h2>
            <p>{[displayCode(order), order.platformChannel].filter(Boolean).join(' · ')}</p>
          </div>
          <button type="button" className="kbi-sd-btn kbi-sd-btn--icon kbi-sd-ship__x" aria-label="Tutup" onClick={onClose} disabled={busy}><X size={18} /></button>
        </div>
        <div className="kbi-sd-act__body">
          <div className="kbi-sd-ship__cards">
            <div className="kbi-sd-ship__card">
              <small>Kirim lewat</small>
              <b>{courier || '-'}</b>
              <span>{order.pickupDetails || '-'}</span>
            </div>
            {showAmount && (
              <div className="kbi-sd-ship__card">
                <small>{cod ? 'Tagihan COD' : 'Total'}</small>
                <b>{formatNTDShort(order.totalPrice || 0)}</b>
                <span>{pcs} buku</span>
              </div>
            )}
          </div>

          <ul className="kbi-sd-act__books kbi-sd-ship__books">
            {items.map((it, i) => {
              const bad = short.includes(it.bookName);
              return (
                <li key={`${it.bookId}-${i}`}>
                  <Cover src={coverOf(it)} small />
                  <span>{it.bookName}</span>
                  <em>{it.qty} × {formatNTDShort(it.unitPrice || 0)}</em>
                  <i className="kbi-sd-ship__badge" data-tone={bad ? 'bad' : 'ok'} title={`Stok ${stockOf(it.bookId)}`}>{bad ? 'Stok kurang' : 'Stok ada'}</i>
                </li>
              );
            })}
          </ul>

          {order.customerNote && (
            <div className="kbi-sd-ship__desc"><small>Deskripsi</small><p>{order.customerNote}</p></div>
          )}

          {early && (
            <div className="kbi-sd-note">
              <p><b>Pembeli minta dikirim {askedDate}.</b> Simpan resinya dulu, lalu kirim dari antrian saat tanggalnya tiba.</p>
            </div>
          )}
          {short.length > 0 && (
            <div className="kbi-sd-note" data-tone="bad"><p>Stok kurang: {short.join(', ')}.</p></div>
          )}

          <div className="kbi-sd-field">
            <label htmlFor="kbi-sd-ship-resi">Nomor resi</label>
            <div className="kbi-sd-ship__resi">
              <input
                id="kbi-sd-ship-resi" ref={resiRef} className="kbi-sd-in" aria-invalid={tried && noResi ? 'true' : undefined} type="text" inputMode="text" autoFocus autoComplete="off"
                placeholder="Ketik atau scan resi" value={resi} onChange={(e) => setResi(e.target.value)}
              />
              <button type="button" className="kbi-sd-btn kbi-sd-btn--icon" aria-label="Scan resi" onClick={onScan}><ScanLine size={18} /></button>
            </div>
            {tried && noResi && <p className="kbi-sd-ship__err">Isi nomor resi dulu.</p>}
          </div>
          <div className="kbi-sd-ship__two">
            <div className="kbi-sd-field">
              <label htmlFor="kbi-sd-ship-date">Tanggal dikirim</label>
              <input id="kbi-sd-ship-date" ref={dateRef} className="kbi-sd-in" type="date" value={date} aria-invalid={tried && noDate ? 'true' : undefined} onChange={(e) => setDate(e.target.value)} />
              {tried && noDate && <p className="kbi-sd-ship__err">Isi tanggal dikirim dulu.</p>}
            </div>
            <div className="kbi-sd-field">
              <span className="kbi-sd-lab">Nomor order</span>
              <div className="kbi-sd-ship__resi">
                <span className="kbi-sd-in kbi-sd-ship__no">{orderNo || '-'}</span>
                <button type="button" className="kbi-sd-btn" onClick={onCopyOrderNo}>
                  {copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}{copied ? 'Tersalin' : 'Salin'}
                </button>
              </div>
            </div>
          </div>
        </div>
        <div className="kbi-sd-act__foot kbi-sd-ship__foot">
          <button type="button" className="kbi-sd-btn kbi-sd-btn--main" onClick={onSave} disabled={busy}>Simpan resi saja</button>
          <button type="button" className="kbi-sd-btn" onClick={onClose} disabled={busy}>Batal</button>
          <button type="button" className="kbi-sd-btn kbi-sd-btn--solid" onClick={ship} disabled={locked}>
            {busy && <Loader2 size={15} className="kbi-sd-spin" aria-hidden="true" />}Kirim sekarang
          </button>
        </div>
      </section>
    </div>,
    document.body,
  );
};
