// Jendela "Ambil dari rak" desktop, di atas Proses Massal. Centangnya disimpan di ERP (packingProgress) oleh BulkProcessModal.
import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { Printer, X } from 'lucide-react';
import { Cover } from './parts';
import './BulkWindow.css';

export interface ShelfItem {
  bookId: string;
  name: string;
  cover?: string;
  qty: number;
  fromToday: number;
  orderIds: string[];
  buyers: string[];
  category: string;
}

export interface ShelfWindowProps {
  items: ShelfItem[];
  fromToday: { bookId: string; name: string; fromToday: number }[];
  pickedOf: (item: ShelfItem) => boolean;
  /** Centang dari ERP sudah termuat; sebelum itu kotak centang dikunci */
  ready: boolean;
  onToggle: (item: ShelfItem, on: boolean) => void;
  /** Centang gagal disimpan atau dibaca */
  error: string;
  /** Centang terakhir di order-order ini */
  savedAt: { by: string; at: number } | null;
  onPrint: () => void;
  onClose: () => void;
}

const savedText = (s: { by: string; at: number }): string => {
  const d = new Date(s.at);
  const time = d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
  const day = d.toDateString() === new Date().toDateString() ? '' : `${d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })} `;
  return [s.by && `oleh ${s.by}`, `${day}${time}`].filter(Boolean).join(', ');
};

/** Esc ditangani BulkProcessModal (fase capture), supaya hanya jendela ini yang tertutup. */
export const ShelfWindow: React.FC<ShelfWindowProps> = ({ items, fromToday, pickedOf, ready, onToggle, error, savedAt, onPrint, onClose }) => {
  const [byCategory, setByCategory] = useState(true);
  const [hideDone, setHideDone] = useState(false);

  const books = items.reduce((n, it) => n + it.qty, 0);
  const orders = new Set(items.flatMap((it) => it.orderIds)).size;
  const done = items.filter(pickedOf).length;
  const shown = hideDone ? items.filter((it) => !pickedOf(it)) : items;

  // Per kategori: nama kategori urut abjad, "Lainnya" paling bawah; isi tiap kelompok tetap urut judul
  const map = new Map<string, ShelfItem[]>();
  shown.forEach((it) => map.set(it.category, [...(map.get(it.category) || []), it]));
  const groups = !byCategory ? [{ name: '', items: shown }] : Array.from(map, ([name, list]) => ({ name, items: list }))
    .sort((a, b) => (a.name === 'Lainnya' ? 1 : b.name === 'Lainnya' ? -1 : a.name.localeCompare(b.name, 'id')));

  return createPortal(
    <div className="kbi-sd-theme kbi-sd-scrim kbi-sd-shelfwrap" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <section className="kbi-sd-shelf" role="dialog" aria-modal="true" aria-labelledby="kbi-sd-shelf-title">
        <div className="kbi-sd-shelf__head">
          <div>
            <h2 id="kbi-sd-shelf-title">Ambil dari rak</h2>
            <p>{books} buku, {items.length} judul, untuk {orders} order di Dikemas</p>
          </div>
          <button type="button" className="kbi-sd-btn kbi-sd-shelf__noprint" onClick={onPrint}><Printer size={15} aria-hidden="true" />Cetak</button>
          <button type="button" className="kbi-sd-btn kbi-sd-btn--icon kbi-sd-bulk__x kbi-sd-shelf__noprint" aria-label="Tutup" onClick={onClose}><X size={18} /></button>
        </div>

        <div className="kbi-sd-shelf__progress">
          <div className="kbi-sd-shelf__progline">
            {ready ? <span><b>{done} dari {items.length}</b> judul sudah diambil</span> : <span>Memuat centang…</span>}
            {error
              ? <span data-tone="red" role="alert">{error}</span>
              : ready && <span data-tone="green">✓ Tersimpan{savedAt ? ` · ${savedText(savedAt)}` : ''}</span>}
          </div>
          <div className="kbi-sd-shelf__bar" aria-hidden="true"><i style={{ width: `${items.length ? (done / items.length) * 100 : 0}%` }} /></div>
        </div>

        <div className="kbi-sd-shelf__opts kbi-sd-shelf__noprint">
          <button type="button" className="kbi-sd-pill" aria-pressed={byCategory} onClick={() => setByCategory(true)}>Per kategori</button>
          <button type="button" className="kbi-sd-pill" aria-pressed={!byCategory} onClick={() => setByCategory(false)}>A–Z</button>
          <span className="kbi-sd-bulk__gap" />
          <label className="kbi-sd-shelf__hide">
            <input type="checkbox" checked={hideDone} onChange={(e) => setHideDone(e.target.checked)} />
            Sembunyikan yang sudah diambil
          </label>
        </div>

        <div className="kbi-sd-shelf__list">
          {items.length === 0 ? (
            <p className="kbi-sd-shelf__empty">Tidak ada buku yang perlu diambil dari rak.</p>
          ) : shown.length === 0 ? (
            <p className="kbi-sd-shelf__empty">Semua judul sudah diambil.</p>
          ) : groups.map((g) => (
            <div key={g.name || 'semua'}>
              {g.name && <h3 className="kbi-sd-shelf__cat">{g.name}</h3>}
              {g.items.map((it) => {
                const picked = pickedOf(it);
                return (
                  <label key={it.bookId} className="kbi-sd-shelf__row" data-on={picked || undefined}>
                    <input type="checkbox" checked={picked} disabled={!ready} onChange={() => onToggle(it, !picked)} />
                    <Cover src={it.cover} small />
                    <span className="kbi-sd-shelf__text">
                      <b title={it.name}>{it.name}</b>
                      <small title={it.buyers.join(', ')}>{it.buyers.join(', ') || '-'}{it.fromToday > 0 ? ` · ${it.fromToday} datang hari ini` : ''}</small>
                    </span>
                    <strong className="kbi-sd-shelf__qty">×{it.qty}</strong>
                  </label>
                );
              })}
            </div>
          ))}

          {fromToday.length > 0 && (
            <div className="kbi-sd-shelf__today">
              <b>Tidak perlu ke rak, datang hari ini dari PO</b>
              <ul>
                {fromToday.map((it) => (
                  <li key={it.bookId}><span title={it.name}>{it.name}</span><b>×{it.fromToday}</b></li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <div className="kbi-sd-shelf__foot kbi-sd-shelf__noprint">
          <span>Centang tetap ada walau jendela ditutup.</span>
          <button type="button" className="kbi-sd-btn" onClick={onClose}>Tutup</button>
        </div>
      </section>
    </div>,
    document.body,
  );
};
