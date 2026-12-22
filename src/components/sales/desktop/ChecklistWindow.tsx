// Checklist packing desktop: order Dikirim untuk satu tanggal kirim, satu kotak centang per buku.
// Centang disimpan di ERP (packingProgress) oleh PackingChecklist; komponen ini hanya menampilkan.
import React, { useState } from 'react';
import { ChevronLeft, ChevronRight, Printer, X } from 'lucide-react';
import { useSidebar } from '../../../lib/sidebar-context';
import type { PackingGroup, PackingOrder } from '../../PackingChecklist';
import { Cover } from './parts';
import './ChecklistWindow.css';

export interface ChecklistWindowProps {
  group: PackingGroup | undefined;
  canPrev: boolean;
  canNext: boolean;
  onPrev: () => void;
  onNext: () => void;
  /** Centang dari ERP sudah termuat; sebelum itu kotak centang dikunci */
  ready: boolean;
  /** Centang gagal dibaca */
  readError: boolean;
  packedOf: (orderId: string, key: string) => boolean;
  onToggleItem: (orderId: string, key: string, on: boolean) => void;
  onToggleOrder: (order: PackingOrder, on: boolean) => void;
  /** Centang terakhir di order-order tanggal ini */
  saved: { by: string; at: number } | null;
  /** Centang gagal disimpan */
  error: string;
  onClose: () => void;
}

const dayText = (date: string): string => {
  const m = date.match(/^(\d{4})\/(\d{2})\/(\d{2})$/);
  if (!m) return date;
  return new Date(+m[1], +m[2] - 1, +m[3]).toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'short' });
};

const savedText = (s: { by: string; at: number }): string => {
  const time = new Date(s.at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
  return s.by ? `${s.by}, ${time}` : time;
};

export const ChecklistWindow: React.FC<ChecklistWindowProps> = ({ group, canPrev, canNext, onPrev, onNext, ready, readError, packedOf, onToggleItem, onToggleOrder, saved, error, onClose }) => {
  const { sidebarHidden } = useSidebar();
  const [onlyOpen, setOnlyOpen] = useState(false);

  const orders = group ? group.orders : [];
  const complete = (o: PackingOrder) => o.items.every((i) => packedOf(o.id, i.id));
  const doneOrders = orders.filter(complete).length;
  const books = orders.reduce((n, o) => n + o.items.length, 0);
  const doneBooks = orders.reduce((n, o) => n + o.items.filter((i) => packedOf(o.id, i.id)).length, 0);
  const shown = onlyOpen ? orders.filter((o) => !complete(o)) : orders;

  return (
    /* kbi-fullpage tetap dipakai pembungkusnya supaya perilaku tutup dan area aman HP sama dengan halaman lama */
    <div className={`kbi-fullpage kbi-sd-theme kbi-sd-ck fixed top-0 bottom-0 right-0 ${sidebarHidden ? 'left-16' : 'left-16 sm:left-56'} transition-all duration-300 ease-in-out z-40 overflow-y-auto`}>
      <section className="kbi-sd-ck__card" aria-labelledby="kbi-sd-ck-title">
        <div className="kbi-sd-ck__head">
          <div className="kbi-sd-ck__title">
            <h1 id="kbi-sd-ck-title">Checklist packing</h1>
            <p>Order yang dikirim pada tanggal ini. Centang tiap buku saat masuk kardus.</p>
          </div>
          <div className="kbi-sd-ck__date">
            <button type="button" className="kbi-sd-btn kbi-sd-btn--icon" aria-label="Tanggal sebelumnya" disabled={!canPrev} onClick={onPrev}><ChevronLeft size={18} /></button>
            <b>{group ? dayText(group.date) : '—'}</b>
            <button type="button" className="kbi-sd-btn kbi-sd-btn--icon" aria-label="Tanggal berikutnya" disabled={!canNext} onClick={onNext}><ChevronRight size={18} /></button>
          </div>
          <button type="button" className="kbi-sd-btn kbi-sd-ck__noprint" onClick={() => window.print()}><Printer size={15} aria-hidden="true" />Cetak</button>
          <button type="button" className="kbi-sd-btn kbi-sd-btn--icon kbi-sd-ck__noprint" aria-label="Tutup" onClick={onClose}><X size={18} /></button>
        </div>

        <div className="kbi-sd-ck__progress">
          <div className="kbi-sd-ck__progline">
            {ready ? <span><b>{doneOrders} dari {orders.length}</b> order lengkap · <b>{doneBooks} dari {books}</b> buku</span> : <span>Memuat centang…</span>}
            {readError
              ? <span data-tone="red" role="alert">Centang belum bisa dibaca, periksa koneksi</span>
              : error
                ? <span data-tone="red" role="alert">{error}</span>
                : ready && <span data-tone="green">✓ Tersimpan{saved ? ` · ${savedText(saved)}` : ''}</span>}
          </div>
          <div className="kbi-sd-ck__bar" aria-hidden="true"><i style={{ width: `${books ? (doneBooks / books) * 100 : 0}%` }} /></div>
        </div>

        <div className="kbi-sd-ck__opts kbi-sd-ck__noprint">
          <button type="button" className="kbi-sd-pill" aria-pressed={!onlyOpen} onClick={() => setOnlyOpen(false)}>Semua ({orders.length})</button>
          <button type="button" className="kbi-sd-pill" aria-pressed={onlyOpen} onClick={() => setOnlyOpen(true)}>Belum lengkap ({orders.length - doneOrders})</button>
        </div>

        <div className="kbi-sd-ck__list">
          {orders.length === 0 ? (
            <p className="kbi-sd-ck__empty">Tidak ada order berstatus Dikirim untuk tanggal ini.</p>
          ) : shown.length === 0 ? (
            <p className="kbi-sd-ck__empty">Semua order sudah lengkap.</p>
          ) : shown.map((o) => {
            const ok = complete(o);
            return (
              <article key={o.id} className="kbi-sd-ck__order" data-done={ok || undefined}>
                <header className="kbi-sd-ck__ohead">
                  <input type="checkbox" aria-label={`Centang semua buku ${o.socialAccount}`} checked={ok && o.items.length > 0} disabled={!ready || o.items.length === 0} onChange={() => onToggleOrder(o, !ok)} />
                  <div className="kbi-sd-ck__who">
                    <b title={o.socialAccount}>{o.socialAccount}</b>
                    <small>{o.orderNo} · {o.sumberOrderan}</small>
                  </div>
                  <span className="kbi-sd-ck__ship">{o.platformOrder}</span>
                  <span className="kbi-sd-ck__resi kbi-sd-num">{o.resi}</span>
                  <span className="kbi-sd-ck__badge" data-tone={ok ? 'green' : 'amber'}>{ok ? 'Lengkap' : 'Belum'}</span>
                </header>
                <div className="kbi-sd-ck__books">
                  {o.items.map((it) => {
                    const on = packedOf(o.id, it.id);
                    return (
                      <label key={it.id} className="kbi-sd-ck__book" data-on={on || undefined}>
                        <input type="checkbox" checked={on} disabled={!ready} onChange={() => onToggleItem(o.id, it.id, !on)} />
                        <Cover src={it.img} small />
                        <span title={it.name}>{it.name}</span>
                        <strong className="kbi-sd-num">×{it.qty}</strong>
                      </label>
                    );
                  })}
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
};
