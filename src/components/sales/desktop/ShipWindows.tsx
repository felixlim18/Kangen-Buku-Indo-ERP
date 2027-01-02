// Jendela Kirim Sales Orders desktop: nomor resi, tanggal kirim, dan cek stok. Aturan tolak kirim lebih awal dan stok kurang tetap dari getShipBlockers.
import React, { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ArrowRight, Check, Copy, GitFork, Loader2, ScanLine, Truck, X } from 'lucide-react';
import type { SalesOrder, SalesOrderItem } from '../../../types';
import { codBillOf, dpOf } from '../../../lib/dp';
import { getKemasItems } from '../../../lib/sales-queue';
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
  const cod = order.paymentMethod === 'COD', dp = dpOf(order);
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
                <b>{formatNTDShort(dp ? codBillOf(order) : order.totalPrice || 0)}</b>
                <span>{dp ? `${formatNTDShort(dp)} sudah ditransfer, ` : ''}{pcs} buku</span>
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
                  <em>{showAmount ? `${it.qty} × ${formatNTDShort(it.unitPrice || 0)}` : `${it.qty} buku`}</em>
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

export const SplitWindow: React.FC<{
  order: SalesOrder; coverOf: (it: SalesOrderItem) => string;
  /** Per buku: stok yang bisa dipakai order ini */
  availOf: (it: SalesOrderItem) => number;
  moved: string[]; setMoved: (bookIds: string[]) => void;
  pricing: 'separate' | 'zero' | null; setPricing: (m: 'separate' | 'zero') => void;
  /** Pilihan harga yang tidak boleh dipilih, mis. 'separate' kalau order sudah dibayar */
  disabledPricing: ('separate' | 'zero')[];
  keptTotal: number; movedTotal: number;
  /** Kode SO baru nanti */
  newCode: string;
  busy: boolean; onClose: () => void; onConfirm: () => void;
}> = ({ order, coverOf, availOf, moved, setMoved, pricing, setPricing, disabledPricing, keptTotal, movedTotal, newCode, busy, onClose, onConfirm }) => {
  useModalEsc(true, () => { if (!busy) onClose(); });
  const items = getKemasItems(order);
  const kept = items.filter((it) => !moved.includes(it.bookId));
  const out = items.filter((it) => moved.includes(it.bookId));
  // Syarat sama dengan tombol jendela lama
  const locked = busy || !pricing || moved.length === 0 || moved.length === items.length;
  const hint = moved.length === 0
    ? 'Pindahkan minimal 1 buku ke order baru.'
    : moved.length === items.length ? 'Minimal 1 buku tetap dikirim di order ini.'
    : !pricing ? 'Pilih dulu cara menentukan harga order baru.' : '';
  const options: { key: 'separate' | 'zero'; title: string; desc: string }[] = [
    { key: 'separate', title: 'Dipisah per buku', desc: `Order ini ${formatNTDShort(keptTotal)}, order baru ${formatNTDShort(movedTotal)}.` },
    { key: 'zero', title: 'Order baru NT$ 0', desc: 'Semua tetap dibayar di order ini. Order baru tidak ditagih, ongkirnya masuk Ongkir Transfer setelah dikirim.' },
  ];
  return createPortal(
    <div className="kbi-sd-theme kbi-sd-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <section className="kbi-sd-act kbi-sd-split" role="dialog" aria-modal="true" aria-labelledby="kbi-sd-split-title" style={{ width: 900 }}>
        <div className="kbi-sd-act__head">
          <span className="kbi-sd-act__icon" data-tone="blue" aria-hidden="true"><GitFork size={19} /></span>
          <div className="kbi-sd-ship__title">
            <h2 id="kbi-sd-split-title">Kirim sebagian · {displayName(order)}</h2>
            <p>{displayCode(order)} · {items.length} buku. Buku yang belum siap pindah ke order baru.</p>
          </div>
          <button type="button" className="kbi-sd-btn kbi-sd-btn--icon kbi-sd-ship__x" aria-label="Tutup" onClick={onClose} disabled={busy}><X size={18} /></button>
        </div>
        <div className="kbi-sd-act__body">
          <div className="kbi-sd-split__cols">
            <div className="kbi-sd-split__col">
              <h3>Dikirim sekarang <small>{kept.length} buku · {formatNTDShort(pricing === 'zero' ? (order.totalPrice || 0) : keptTotal)}</small></h3>
              <ul className="kbi-sd-act__books">
                {kept.map((it) => (
                  <li key={it.bookId}>
                    <Cover src={coverOf(it)} small />
                    <span>{it.bookName}<small className="kbi-sd-split__sub">{it.qty} × {formatNTDShort(it.unitPrice || 0)} · stok {availOf(it)}</small></span>
                    <button type="button" className="kbi-sd-btn" disabled={busy} onClick={() => setMoved([...moved, it.bookId])}>Pindah <ArrowRight size={14} aria-hidden="true" /></button>
                  </li>
                ))}
              </ul>
            </div>
            <div className="kbi-sd-split__col kbi-sd-split__col--new">
              <h3>Pindah ke {newCode} <small>{out.length} buku · {formatNTDShort(pricing === 'zero' ? 0 : movedTotal)}</small></h3>
              <ul className="kbi-sd-act__books">
                {out.map((it) => (
                  <li key={it.bookId}>
                    <button type="button" className="kbi-sd-btn" disabled={busy} onClick={() => setMoved(moved.filter((id) => id !== it.bookId))}><ArrowLeft size={14} aria-hidden="true" /> Kirim</button>
                    <Cover src={coverOf(it)} small />
                    <span>{it.bookName}{availOf(it) < it.qty && <small className="kbi-sd-split__bad">Stok habis</small>}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
          <div className="kbi-sd-act__label">Harga order baru</div>
          <div className="kbi-sd-act__choices kbi-sd-split__prices">
            {options.map((o) => {
              const off = disabledPricing.includes(o.key);
              return (
                <label key={o.key} className="kbi-sd-choice" data-on={pricing === o.key ? '' : undefined} aria-disabled={off || undefined} style={off ? { opacity: .55, cursor: 'not-allowed' } : undefined}>
                  <input type="radio" name="kbi-sd-split-price" checked={pricing === o.key} disabled={off || busy} onChange={() => setPricing(o.key)} />
                  <span><b>{o.title}</b><small>{off ? 'Tidak bisa: SO ini sudah ada pembayaran.' : o.desc}</small></span>
                </label>
              );
            })}
          </div>
          {hint && <p className="kbi-sd-act__hint">{hint}</p>}
        </div>
        <div className="kbi-sd-act__foot kbi-sd-split__foot">
          <span className="kbi-sd-act__hint">{newCode} masuk Pending, di grup Perlu dilengkapi</span>
          <button type="button" className="kbi-sd-btn" onClick={onClose} disabled={busy}>Batal</button>
          <button type="button" className="kbi-sd-btn kbi-sd-btn--solid" onClick={onConfirm} disabled={locked}>
            {busy && <Loader2 size={15} className="kbi-sd-spin" aria-hidden="true" />}Pisahkan order
          </button>
        </div>
      </section>
    </div>,
    document.body,
  );
};
