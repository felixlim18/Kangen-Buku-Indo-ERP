// Jendela catat, ubah, dan batalkan penyesuaian stok. Menyimpan stok dan jurnal lewat stock-adjustment.ts.
import React, { useId, useMemo, useRef, useState } from 'react';
import { Loader2, Search, X } from 'lucide-react';
import { toLocalDateStr } from '../../lib/date-utils';
import { isPeriodClosed } from '../../lib/period-closing-utils';
import { buildAdjustmentJournalLines, isStockReduction, type AdjustmentType, type AdjustmentValues } from '../../lib/stock-adjustment';
import { matchesTitle, type StockRow } from '../../lib/stock-list';
import { isSurplus } from '../../lib/stock-value';
import type { DamagedStock } from '../../types';
import { AskDialog, BigWindow, Cover, type Ask } from '../sales/desktop/parts';
import { Stepper } from '../purchases/PurchaseWindows';
import { cents, neg, num } from './pieces';

const KINDS: [AdjustmentType, string, string][] = [['Barang Rusak', 'Rusak', 'Tidak bisa dijual'], ['Barang Kurang', 'Kurang', 'Hilang dari rak'], ['Barang Lebih', 'Lebih', 'Ada lebih di rak']];
const HITS = 20;

export const AdjustWindow: React.FC<{
  /** null = catat baru */
  record: DamagedStock | null;
  startBook?: string;
  rows: StockRow[];
  costOf: (bookId: string) => number;
  closedPeriods: string[];
  onSave: (values: AdjustmentValues, notesOnly: boolean) => Promise<void>;
  onDelete: () => Promise<void>;
  onClose: () => void;
}> = ({ record, startBook, rows, costOf, closedPeriods, onSave, onDelete, onClose }) => {
  const id = useId();
  const byId = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);
  const [type, setType] = useState<AdjustmentType>(record ? (isSurplus(record) ? 'Barang Lebih' : record.adjustmentType || 'Barang Rusak') : 'Barang Rusak');
  const [bookId, setBookId] = useState(record ? record.bookId : startBook || '');
  const [qty, setQty] = useState(record?.qty || 1);
  const [date, setDate] = useState(record?.date || toLocalDateStr());
  const [notes, setNotes] = useState(record?.notes || '');
  const [q, setQ] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState<Ask | null>(null);
  const first = useRef(JSON.stringify([type, bookId, qty, date, notes]));

  const locked = !!record && isPeriodClosed(record.date, closedPeriods);
  const book = byId.get(bookId);
  const reduces = isStockReduction(type);
  const signed = reduces ? -qty : qty;
  // Waktu mengubah, pengaruh catatan yang lama dikembalikan dulu
  const base = (book?.gudang || 0) + (record && record.bookId === bookId ? (isSurplus(record) ? -record.qty : record.qty) : 0);
  const after = base + signed;
  const cost = book ? costOf(book.id) : 0;
  const max = !record && reduces && book ? Math.max(1, base) : 9999;
  const short = !record && reduces && !!book && base < qty;
  const notesOnly = !!record && JSON.stringify([type, bookId, qty, date]) === JSON.stringify([isSurplus(record) ? 'Barang Lebih' : record.adjustmentType || 'Barang Rusak', record.bookId, record.qty, record.date]);
  const hits = useMemo(() => (q.trim() ? rows.filter((r) => matchesTitle(r.title, q.trim())).sort((a, b) => Number(b.gudang > 0) - Number(a.gudang > 0) || a.title.localeCompare(b.title)).slice(0, HITS) : []), [rows, q]);

  const run = async (work: () => Promise<void>) => {
    setBusy(true); setError('');
    try { await work(); onClose(); } catch (err: any) { console.error('Penyesuaian gagal:', err); setError(`Gagal menyimpan: ${err?.message || err}`); setBusy(false); }
  };
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || locked) return;
    if (notesOnly) return run(() => onSave({ type, book: { id: record!.bookId, bookName: record!.bookName }, qty, date, notes: notes.trim() }, true));
    if (!book) return setError('Pilih bukunya dari Katalog dulu.');
    if (!(qty > 0)) return setError('Jumlahnya paling sedikit 1.');
    if (!date) return setError('Pilih tanggalnya.');
    if (isPeriodClosed(date, closedPeriods)) return setError(`Periode ${date.slice(0, 7)} sudah ditutup. Pilih tanggal lain.`);
    if (short) return setError(`Di gudang hanya ${neg(base)} buku.`);
    const values: AdjustmentValues = { type, book: { id: book.id, bookName: book.title }, qty, date, notes: notes.trim() };
    if (!record) return run(() => onSave(values, false));
    setAsk({ title: 'Simpan perubahan?', body: `Stok dan jurnal yang lama dibatalkan, lalu dicatat ulang. ${book.title} di gudang menjadi ${neg(after)} buku.`, yes: 'Simpan', run: () => { void run(() => onSave(values, false)); } });
  };
  const close = () => {
    if (busy) return;
    if (locked || JSON.stringify([type, bookId, qty, date, notes]) === first.current) return onClose();
    setAsk({ title: 'Tutup tanpa menyimpan?', body: 'Isian ini hilang.', yes: 'Tutup', no: 'Lanjut mengisi', danger: true, run: onClose });
  };
  const remove = () => setAsk({
    title: 'Batalkan penyesuaian ini?', body: `${record!.bookName} kembali ${isSurplus(record) ? 'berkurang' : 'bertambah'} ${num(record!.qty)} buku, dan jurnalnya dihapus. Tidak bisa diurungkan.`,
    yes: 'Batalkan penyesuaian', no: 'Jangan', danger: true, run: () => { void run(onDelete); },
  });

  return (
    <BigWindow className="kbi-po-win kbi-st-win" labelledBy={`${id}-judul`} covered={!!ask} busy={busy} onClose={close}>
      <form onSubmit={save}>
        <header className="kbi-po-win__head">
          <div><h2 id={`${id}-judul`}>{record ? 'Ubah penyesuaian' : 'Catat penyesuaian'}</h2>{record && <p className="kbi-sd-num">{record.docNo}{locked ? ', periodenya sudah ditutup' : ''}</p>}</div>
          <button type="button" className="kbi-sd-ghost kbi-sd-form__x" aria-label="Tutup" disabled={busy} onClick={close}><X size={18} /></button>
        </header>
        <fieldset className="kbi-po-win__body" disabled={busy || locked}>
          <div className="kbi-st-kinds" role="group" aria-label="Apa yang terjadi">
            {KINDS.map(([k, t, sub]) => <button key={k} type="button" aria-pressed={type === k} onClick={() => { setType(k); setError(''); }}><b>{t}</b><span className="kbi-sd-sub">{sub}</span></button>)}
          </div>
          {bookId ? (
            <div className="kbi-st-chosen">
              <Cover src={book?.cover} small />
              <span><b>{book?.title || record?.bookName}</b><span className="kbi-sd-sub kbi-sd-num">{book ? `Di gudang ${neg(book.gudang)}, ${cost ? `modal ${cents(cost)}` : 'modal belum ada'}` : 'Tidak ada di Katalog. Catatannya bisa diubah, yang lain perlu buku dari Katalog.'}</span></span>
              <button type="button" className="kbi-sd-link" onClick={() => { setBookId(''); setQ(''); }}>Ganti buku</button>
            </div>
          ) : (
            <div className="kbi-po-seek">
              <Search size={18} aria-hidden="true" />
              <input className="kbi-sd-in" autoFocus aria-label="Cari buku di Katalog" placeholder="Cari judul buku di Katalog" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (hits[0]) { setBookId(hits[0].id); setError(''); } } }} />
              {q.trim() && (
                <div className="kbi-sd-drop">
                  {hits.map((r) => <button key={r.id} type="button" onClick={() => { setBookId(r.id); setError(''); if (reduces && !record) setQty((n) => Math.max(1, Math.min(n, r.gudang))); }}><Cover src={r.cover} small /><span><b>{r.title}</b></span><small className="kbi-sd-num">{neg(r.gudang)} di gudang</small></button>)}
                  {!hits.length && <p>Tidak ada di Katalog. Tambahkan dulu bukunya di Katalog Buku.</p>}
                </div>
              )}
            </div>
          )}
          <div className="kbi-st-three">
            <div className="kbi-sd-field"><span className="kbi-sd-lab">Jumlah</span><Stepper value={qty} min={1} max={max} label="buku" disabled={busy || locked} onChange={setQty} /></div>
            <label className="kbi-sd-field"><span className="kbi-sd-lab">Tanggal</span><input type="date" required className="kbi-sd-in" value={date} onChange={(e) => setDate(e.target.value)} /></label>
            <div className="kbi-sd-field"><span className="kbi-sd-lab">Di gudang menjadi</span><b className="kbi-st-after kbi-sd-num" data-tone={after < 0 ? 'red' : undefined}>{book ? `${neg(base)} → ${neg(after)}` : '–'}</b></div>
          </div>
          <label className="kbi-sd-field"><span className="kbi-sd-lab">Alasan, boleh kosong</span><input className="kbi-sd-in" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Misalnya sampul sobek saat pengiriman" /></label>
          {book && !notesOnly && (
            <div className="kbi-st-journal"><span className="kbi-sd-lab">Jurnal yang akan dibuat</span>
              {buildAdjustmentJournalLines(type, qty * cost).map((l, i) => <p key={l.accountCode}><span>{i ? 'Kredit' : 'Debit'} {l.accountCode} {l.account}</span><span className="kbi-sd-num">{cents(l.debit || l.credit)}</span></p>)}
              {!cost && <p className="kbi-sd-sub">Modal buku ini belum ada, jadi nilainya NT$ 0.</p>}
            </div>
          )}
          {error && <p className="kbi-st-error" role="alert">{error}</p>}
        </fieldset>
        <footer className="kbi-po-win__foot">
          {record && !locked && <button type="button" className="kbi-sd-btn kbi-sd-btn--danger kbi-st-remove" disabled={busy} onClick={remove}>Batalkan penyesuaian</button>}
          <button type="button" className="kbi-sd-btn" disabled={busy} onClick={close}>{locked ? 'Tutup' : 'Batal'}</button>
          {!locked && <button type="submit" className="kbi-sd-btn kbi-sd-btn--solid" disabled={busy}>{busy ? <Loader2 size={16} className="animate-spin" aria-label="Menyimpan" /> : record ? 'Simpan' : `Catat ${num(qty)} buku ${KINDS.find(([k]) => k === type)![1].toLowerCase()}`}</button>}
        </footer>
      </form>
      {ask && <AskDialog ask={ask} onClose={() => setAsk(null)} />}
    </BigWindow>
  );
};
