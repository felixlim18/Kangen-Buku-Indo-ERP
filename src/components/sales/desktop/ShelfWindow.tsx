// Jendela "Ambil & taruh di rak" desktop, di atas Proses Massal. Tab Ambil memakai centang packingProgress,
// tab Taruh memakai centang shelfPutaway (per hari). Keduanya disimpan oleh BulkProcessModal.
import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { Printer, X } from 'lucide-react';
import { Cover } from './parts';
import { putText, type ShelfPick, type ShelfPut } from '../../../lib/shelf-list';
import './BulkWindow.css';

export type ShelfItem = ShelfPick;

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
  /** Buku datang hari ini yang disimpan di rak */
  put: ShelfPut[];
  putOf: (item: ShelfPut) => boolean;
  putReady: boolean;
  onTogglePut: (item: ShelfPut, on: boolean) => void;
  putError: string;
  putSavedAt: { by: string; at: number } | null;
  onPrint: () => void;
  onClose: () => void;
}

const savedText = (s: { by: string; at: number }): string => {
  const d = new Date(s.at);
  const time = d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
  const day = d.toDateString() === new Date().toDateString() ? '' : `${d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })} `;
  return [s.by && `oleh ${s.by}`, `${day}${time}`].filter(Boolean).join(', ');
};

const Saved: React.FC<{ ready: boolean; error: string; at: { by: string; at: number } | null }> = ({ ready, error, at }) => (
  error
    ? <span data-tone="red" role="alert">{error}</span>
    : ready ? <span data-tone="green">✓ Tersimpan{at ? ` · ${savedText(at)}` : ''}</span> : null
);

/** Esc ditangani BulkProcessModal (fase capture), supaya hanya jendela ini yang tertutup. */
export const ShelfWindow: React.FC<ShelfWindowProps> = ({ items, fromToday, pickedOf, ready, onToggle, error, savedAt, put, putOf, putReady, onTogglePut, putError, putSavedAt, onPrint, onClose }) => {
  const [tab, setTab] = useState<'ambil' | 'taruh'>('ambil');
  const [byCategory, setByCategory] = useState(true);
  const [hideDone, setHideDone] = useState(false);
  const [hidePut, setHidePut] = useState(false);

  const orders = new Set(items.flatMap((it) => it.orderIds)).size;
  const done = items.filter(pickedOf).length;
  const shown = hideDone ? items.filter((it) => !pickedOf(it)) : items;
  const putDone = put.filter(putOf).length;
  const putShown = hidePut ? put.filter((p) => !putOf(p)) : put;
  const today = new Date().toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'short' });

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
            <h2 id="kbi-sd-shelf-title">Ambil &amp; taruh di rak</h2>
            <p>{today}</p>
          </div>
          <button type="button" className="kbi-sd-btn kbi-sd-shelf__noprint" onClick={onPrint}><Printer size={15} aria-hidden="true" />Cetak</button>
          <button type="button" className="kbi-sd-btn kbi-sd-btn--icon kbi-sd-bulk__x kbi-sd-shelf__noprint" aria-label="Tutup" onClick={onClose}><X size={18} /></button>
        </div>

        <div className="kbi-sd-shelf__tabs kbi-sd-shelf__noprint" role="tablist" aria-label="Daftar rak">
          <button type="button" role="tab" id="kbi-sd-shelf-tab-ambil" aria-controls="kbi-sd-shelf-ambil" aria-selected={tab === 'ambil'} className="kbi-sd-shelf__tab" onClick={() => setTab('ambil')}>
            <b>Ambil dari rak</b>
            <small title={`${done} dari ${items.length} judul · untuk ${orders} order Dikemas`}>{done} dari {items.length} judul · untuk {orders} order Dikemas</small>
          </button>
          <button type="button" role="tab" id="kbi-sd-shelf-tab-taruh" aria-controls="kbi-sd-shelf-taruh" aria-selected={tab === 'taruh'} className="kbi-sd-shelf__tab" data-tone="put" onClick={() => setTab('taruh')}>
            <b>Taruh di rak</b>
            <small title={`${putDone} dari ${put.length} judul · datang hari ini`}>{putDone} dari {put.length} judul · datang hari ini</small>
          </button>
        </div>

        <div className="kbi-sd-shelf__panel" role="tabpanel" id="kbi-sd-shelf-ambil" aria-labelledby="kbi-sd-shelf-tab-ambil" data-off={tab !== 'ambil' || undefined}>
          <h3 className="kbi-sd-shelf__printhead">Ambil dari rak</h3>
          <div className="kbi-sd-shelf__progress">
            <div className="kbi-sd-shelf__progline">
              {ready ? <span><b>{done} dari {items.length}</b> judul sudah diambil</span> : <span>Memuat centang…</span>}
              <Saved ready={ready} error={error} at={savedAt} />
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
        </div>

        <div className="kbi-sd-shelf__panel" role="tabpanel" id="kbi-sd-shelf-taruh" aria-labelledby="kbi-sd-shelf-tab-taruh" data-off={tab !== 'taruh' || undefined}>
          <h3 className="kbi-sd-shelf__printhead">Taruh di rak</h3>
          <div className="kbi-sd-shelf__progress" data-tone="put">
            <div className="kbi-sd-shelf__progline">
              {putReady ? <span><b>{putDone} dari {put.length}</b> judul sudah ditaruh</span> : <span>Memuat centang…</span>}
              <Saved ready={putReady} error={putError} at={putSavedAt} />
            </div>
            <div className="kbi-sd-shelf__bar" aria-hidden="true"><i style={{ width: `${put.length ? (putDone / put.length) * 100 : 0}%` }} /></div>
          </div>

          <div className="kbi-sd-shelf__opts kbi-sd-shelf__noprint">
            <span className="kbi-sd-shelf__sort">Urut judul A–Z</span>
            <span className="kbi-sd-bulk__gap" />
            <label className="kbi-sd-shelf__hide">
              <input type="checkbox" checked={hidePut} onChange={(e) => setHidePut(e.target.checked)} />
              Sembunyikan yang sudah ditaruh
            </label>
          </div>

          <div className="kbi-sd-shelf__list">
            {put.length === 0 ? (
              <p className="kbi-sd-shelf__empty">Tidak ada buku datang hari ini yang perlu ditaruh di rak.</p>
            ) : putShown.length === 0 ? (
              <p className="kbi-sd-shelf__empty">Semua judul sudah ditaruh.</p>
            ) : putShown.map((p) => {
              const on = putOf(p);
              const why = putText(p);
              return (
                <label key={p.bookId} className="kbi-sd-shelf__row" data-tone="put" data-on={on || undefined}>
                  <input type="checkbox" checked={on} disabled={!putReady} onChange={() => onTogglePut(p, !on)} />
                  <Cover src={p.cover} small />
                  <span className="kbi-sd-shelf__text">
                    <b title={p.name}>{p.name}</b>
                    <small title={why}>{why}</small>
                  </span>
                  <strong className="kbi-sd-shelf__qty">×{p.qty}</strong>
                </label>
              );
            })}
          </div>
        </div>

        <div className="kbi-sd-shelf__foot kbi-sd-shelf__noprint">
          <span>{tab === 'ambil' ? 'Centang tetap ada walau jendela ditutup.' : 'Centang tersimpan di ERP. Daftar taruh di rak mulai bersih lagi besok.'}</span>
          <button type="button" className="kbi-sd-btn" onClick={onClose}>Tutup</button>
        </div>
      </section>
    </div>,
    document.body,
  );
};
