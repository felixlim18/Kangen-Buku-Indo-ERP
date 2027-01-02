// Jendela Proses Massal desktop: isi atau ambil resi, cetak, lalu kirim sekaligus. Semua tindakan tetap fungsi BulkProcessModal.
import React, { useEffect, useRef, useState } from 'react';
import { ArrowUpDown, Check, ChevronDown, Library, Loader2, Printer, Truck, Zap, X } from 'lucide-react';
import type { SalesOrder, SalesOrderItem } from '../../../types';
import { DP_LABEL, dpOf } from '../../../lib/dp';
import type { PrintSection } from '../../../lib/auto-ship';
import { getResiSource } from '../../../lib/sales-queue';
import { isUnpaidTransferOrder } from '../../../lib/db-helpers';
import { displayCode, displayName } from '../../../lib/sales-row-view';
import { BuyerInfo } from './BuyerInfo';
import { BigWindow, Cover, Menu } from './parts';
import { unbilledText } from '../../../lib/wrong-ship';
import './BulkWindow.css';

/** Satu baris Proses Massal, sama dengan RowData di BulkProcessModal. */
export interface BulkRow {
  orderId: string;
  orderNo: string;
  resi: string;
  customerNote: string;
  status: 'idle' | 'success' | 'error';
  deskripsi: string;
  deskripsiType: '' | 'ok' | 'warn';
  order: SalesOrder;
}

export interface BulkWindowProps {
  rows: BulkRow[];
  selectedIds: Set<string>;
  toggleSelect: (orderId: string) => void;
  toggleSelectAll: () => void;
  /** Panah atas/bawah dan Enter di kotak pilih, sama dengan jendela lama */
  onCheckboxKeyDown: (e: React.KeyboardEvent, index: number, orderId: string) => void;
  onResiChange: (index: number, value: string) => void;
  onResiKeyDown: (e: React.KeyboardEvent, index: number) => void;
  /** Tempel dari Excel: dipasang di wadah tabel, membaca data-row kotak resi */
  onPaste: (e: React.ClipboardEvent<HTMLDivElement>) => void;
  onRowProcess: (index: number) => void;
  onAutoShip: (row: BulkRow) => void;
  autoShipIds: Set<string>;
  autoShipCount: number;
  onAutoShipAll: () => void;
  autoShipAllProgress: { done: number; total: number } | null;
  printCounts: { all: number; sections: { section: PrintSection; label: string; count: number }[] };
  onPrint: (scope?: { section?: PrintSection; orderId?: string }) => void;
  printingScope: string | null;
  printMessage: { text: string; ok: boolean } | null;
  onSort: () => void;
  onOpenShelf: () => void;
  onSaveAll: () => void;
  isSavingAll: boolean;
  onProcess: () => void;
  isProcessing: boolean;
  processProgress: { current: number; total: number } | null;
  summary: { success: number; warn: number; fail: number } | null;
  onClose: () => void;
  courierOf: (row: BulkRow) => string;
  /** Saluran order, mis. "Shopee" atau "WhatsApp · iOPEN" */
  channelOf: (order: SalesOrder) => string;
  coverOf: (item: SalesOrderItem) => string;
  canViewAmount: boolean;
  /** Buka foto alamat */
  onPhoto: (url: string) => void;
}

const items = (o: SalesOrder) => (o.items || []).filter((it) => !it.markedTertinggal && !it.markedRefund);

const payText = (o: SalesOrder): string => {
  if (unbilledText(o)) return unbilledText(o);
  const method = o.paymentMethod || 'COD';
  if (dpOf(o)) return `${DP_LABEL}${isUnpaidTransferOrder(o) ? ', transfer belum lunas' : ''}`;
  if (method !== 'Transfer') return method;
  return isUnpaidTransferOrder(o) ? 'Transfer belum lunas' : 'Transfer lunas';
};

/** Warna ikon Kirim lewat, supaya paket per kurir mudah dipisah. */
const courierTone = (name: string): string | undefined =>
  /shopee|spx|蝦皮/i.test(name) ? 'shopee'
    : /7.?(eleven|11)|seven/i.test(name) ? 'seven'
    : /fami|全家/i.test(name) ? 'fami'
    : undefined;

/** Titik berwarna, teks, dan tombol di kolom Keadaan. */
const State: React.FC<{ row: BulkRow; index: number; busyAuto: boolean; locked: boolean } & Pick<BulkWindowProps, 'onRowProcess' | 'onAutoShip'>> = ({
  row, index, busyAuto, locked, onRowProcess, onAutoShip,
}) => {
  // Pesan sementara (menyimpan, gagal menyimpan, gagal ambil resi) tetap terlihat di bawahnya
  const working = row.deskripsiType === 'warn' && (busyAuto || row.deskripsi === 'Menyimpan...' || row.deskripsi === 'Memproses...');
  const note = row.status === 'error' ? null
    : working ? <small className="kbi-sd-bulk__msg"><Loader2 size={12} className="kbi-sd-spin" aria-hidden="true" />{row.deskripsi}</small>
    : row.deskripsiType === '' && row.deskripsi ? <small className="kbi-sd-bulk__msg" data-tone="red" title={row.deskripsi}>{row.deskripsi}</small>
    : row.status === 'success' && row.deskripsiType === 'warn' ? <small className="kbi-sd-bulk__msg" data-tone="amber" title={row.deskripsi}>{row.deskripsi}</small>
    : null;
  let main: React.ReactNode;
  if (row.status === 'success') {
    // Tanpa tombol balik: handleRowRevert tidak membalik stok dan jurnal; balik kirim lewat layar Sales utama
    main = <span className="kbi-sd-bulk__dot" data-tone="green"><Check size={14} aria-hidden="true" />Terkirim</span>;
  } else if (row.status === 'error') {
    main = <span className="kbi-sd-bulk__msg" data-tone="red" title={row.deskripsi}>{row.deskripsi || 'Gagal memproses'}</span>;
  } else if (row.resi.trim() && !row.orderNo.trim()) {
    // handleRowProcess diam kalau nomor order kosong, jadi jangan tawarkan Kirim
    main = <span className="kbi-sd-bulk__msg" data-tone="amber">Nomor order kosong</span>;
  } else if (row.resi.trim()) {
    main = (
      <>
        <span className="kbi-sd-bulk__dot" data-tone="green"><i aria-hidden="true" />Siap dikirim</span>
        <button type="button" className="kbi-sd-btn kbi-sd-btn--tint kbi-sd-bulk__small" onClick={() => onRowProcess(index)} disabled={locked}>Kirim</button>
      </>
    );
  } else if (getResiSource(row.order)) {
    main = (
      <button type="button" className="kbi-sd-btn kbi-sd-btn--tint kbi-sd-bulk__small" onClick={() => onAutoShip(row)} disabled={busyAuto || !row.orderNo.trim()}>
        {busyAuto ? <Loader2 size={14} className="kbi-sd-spin" aria-hidden="true" /> : <Zap size={14} aria-hidden="true" />}Ambil<span className="sr-only"> resi</span>
      </button>
    );
  } else {
    main = <span className="kbi-sd-bulk__msg">Isi manual</span>;
  }
  const noResi = row.status === 'idle' && !row.resi.trim();
  return (
    <div className="kbi-sd-bulk__state">
      {noResi && <span className="kbi-sd-bulk__dot" data-tone="amber"><i aria-hidden="true" />Belum resi</span>}
      {main}{note}
    </div>
  );
};

export const BulkWindow: React.FC<BulkWindowProps> = (p) => {
  const { rows, selectedIds, isProcessing, isSavingAll, processProgress, summary, printCounts, printingScope, printMessage, autoShipAllProgress } = p;
  const [printMenu, setPrintMenu] = useState(false);
  const printBox = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!printMenu) return;
    const away = (e: MouseEvent) => { if (!printBox.current?.contains(e.target as Node)) setPrintMenu(false); };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [printMenu]);

  const open = rows.filter((r) => r.status !== 'success');
  const selectedCount = open.filter((r) => selectedIds.has(r.orderId)).length;
  const allSelected = open.length > 0 && selectedCount === open.length;
  const filledCount = rows.filter((r) => r.resi.trim()).length;
  // Saringan sama dengan handleProcess, jadi angkanya tepat jumlah order yang dikirim
  const processableCount = rows.filter((r) => selectedIds.has(r.orderId) && r.orderNo.trim() && r.resi.trim() && r.status !== 'success').length;
  const allFilled = rows.length > 0 && filledCount === rows.length && !autoShipAllProgress;
  const printing = printingScope !== null;
  const busy = isProcessing || isSavingAll;
  // Tulisan tombol kirim selama belum ada yang bisa dikirim, menggantikan "Kirim 0 order"
  const sendIdle = isProcessing || processableCount > 0 ? ''
    : rows.length > 0 && open.length === 0 ? 'Semua sudah terkirim'
    : selectedCount > 0 ? 'Belum ada yang bisa dikirim'
    : 'Pilih order untuk dikirim';

  const printItems = [
    { key: 'all', label: `Cetak semua (${printCounts.all})`, run: () => p.onPrint() },
    ...printCounts.sections.filter((s) => s.count > 0).map((s) => ({ key: s.section, label: `Cetak ${s.label} (${s.count})`, run: () => p.onPrint({ section: s.section }) })),
  ];

  return (
    <BigWindow className="kbi-sd-bulk" labelledBy="kbi-sd-bulk-title" busy={busy} onClose={p.onClose}>
      <div className="kbi-sd-bulk__head">
        <div>
          <h2 id="kbi-sd-bulk-title">Proses Massal</h2>
          <p>{rows.length} order di Dikemas. Isi atau ambil resi, cetak, lalu kirim sekaligus.</p>
        </div>
        <button type="button" className="kbi-sd-btn kbi-sd-btn--icon kbi-sd-bulk__x" aria-label="Tutup" onClick={p.onClose} disabled={isProcessing}><X size={20} /></button>
      </div>

      <div className="kbi-sd-bulk__tools">
        <button type="button" className="kbi-sd-btn" onClick={p.onOpenShelf} disabled={rows.length === 0} title="Buku yang perlu diambil dari rak, dan buku datang hari ini yang perlu ditaruh di rak.">
          <Library size={16} aria-hidden="true" />Ambil &amp; taruh di rak
        </button>
        <button type="button" className="kbi-sd-btn" onClick={p.onSort} title="Urutkan order menurut nomor resi dan kurir">
          <ArrowUpDown size={16} aria-hidden="true" />Urutkan per kurir
        </button>
        <span className="kbi-sd-bulk__gap" />
        {allFilled && <span className="kbi-sd-bulk__dot kbi-sd-bulk__done" data-tone="green"><Check size={16} aria-hidden="true" />Semua resi sudah terisi</span>}
        <button hidden={allFilled}
          type="button" className="kbi-sd-btn kbi-sd-btn--tint" onClick={p.onAutoShipAll} disabled={!!autoShipAllProgress || p.autoShipCount === 0}
          title="Ambil resi Shopee dan iOPEN, dan buat resi 7-ELEVEN / FamilyMart yang bukan COD, untuk semua order yang resinya masih kosong"
        >
          {autoShipAllProgress ? <Loader2 size={16} className="kbi-sd-spin" aria-hidden="true" /> : <Zap size={16} aria-hidden="true" />}
          {autoShipAllProgress ? `Mengambil resi ${autoShipAllProgress.done}/${autoShipAllProgress.total}` : `Ambil resi otomatis (${p.autoShipCount})`}
        </button>
        <div className="kbi-sd-more" ref={printBox}>
          <button
            type="button" className="kbi-sd-btn kbi-sd-btn--tint" aria-haspopup="menu" aria-expanded={printMenu}
            onClick={() => setPrintMenu((o) => !o)} disabled={printing || !!autoShipAllProgress || printCounts.all === 0}
            title="Cetak label untuk order yang resinya sudah terisi. Tekan Print/Enter di setiap dialog cetak."
          >
            {printing ? <Loader2 size={16} className="kbi-sd-spin" aria-hidden="true" /> : <Printer size={16} aria-hidden="true" />}
            {printing ? 'Mencetak...' : `Cetak resi (${printCounts.all})`}
            {!printing && <ChevronDown size={15} aria-hidden="true" />}
          </button>
          {printMenu && <Menu items={printItems.map((m) => ({ ...m, run: () => { setPrintMenu(false); m.run(); } }))} />}
        </div>
      </div>

      <div className="kbi-sd-bulk__scroll" onPaste={p.onPaste}>
        <table className="kbi-sd-bulk__table">
          <colgroup>
            <col style={{ width: 46 }} />
            <col style={{ width: '18%' }} />
            <col style={{ width: '15%' }} />
            <col />
            <col className="kbi-sd-bulk__c-resi" />
            <col className="kbi-sd-bulk__c-state" />
          </colgroup>
          <thead>
            <tr>
              <th>
                <input
                  type="checkbox" aria-label="Pilih semua" checked={allSelected} onChange={p.toggleSelectAll}
                  ref={(el) => { if (el) el.indeterminate = selectedCount > 0 && !allSelected; }}
                />
              </th>
              <th>Order</th>
              <th>Kirim lewat</th>
              <th>Buku</th>
              <th>Nomor resi</th>
              <th>Keadaan</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr><td colSpan={6} className="kbi-sd-bulk__empty">Tidak ada order di Dikemas saat ini.</td></tr>
            )}
            {rows.map((row, i) => {
              const o = row.order;
              const list = items(o);
              const pcs = list.reduce((n, it) => n + (Number(it.qty) || 0), 0);
              const many = list.length > 1;
              const note = row.customerNote && row.customerNote !== '-' ? row.customerNote : '';
              const code = `${displayCode(o)} · ${payText(o)}`;
              const courier = p.courierOf(row);
              const channel = p.channelOf(o);
              return (
                <tr key={row.orderId || i} data-state={row.status !== 'idle' ? row.status : selectedIds.has(row.orderId) ? 'on' : undefined}>
                  <td>
                    <input
                      type="checkbox" aria-label={`Pilih order ${displayName(o)}`} data-checkbox-index={i}
                      checked={selectedIds.has(row.orderId)} disabled={row.status === 'success'}
                      onChange={() => p.toggleSelect(row.orderId)} onKeyDown={(e) => p.onCheckboxKeyDown(e, i, row.orderId)}
                    />
                  </td>
                  <td>
                    <div className="kbi-sd-bulk__who">
                      <b className="kbi-sd-cut" title={displayName(o)}>{displayName(o)}</b>
                      <BuyerInfo order={o} canViewAmount={p.canViewAmount} onPhoto={p.onPhoto} />
                    </div>
                    <span className="kbi-sd-cut kbi-sd-bulk__soft" title={row.orderNo ? `${code} (${row.orderNo})` : code}>{code}</span>
                  </td>
                  <td>
                    <div className="kbi-sd-bulk__via">
                      <i data-courier={courierTone(courier)} aria-hidden="true"><Truck size={17} /></i>
                      <div>
                        <span className="kbi-sd-cut" title={courier}>{courier || '-'}</span>
                        {channel && <span className="kbi-sd-cut kbi-sd-bulk__soft" title={channel}>{channel}</span>}
                      </div>
                    </div>
                  </td>
                  <td>
                    {/* Semua judul tampil, tidak diringkas jadi "+1 judul" */}
                    <div className="kbi-sd-bulk__books">
                      <div>
                        {list.map((it, k) => (
                          <div className="kbi-sd-bulk__book" key={k}>
                            <Cover src={p.coverOf(it)} small />
                            <div>
                              <b title={it.bookName}>{it.bookName || '-'}</b>
                              <span className="kbi-sd-bulk__soft" data-more={Number(it.qty) > 1 || undefined}>{Number(it.qty) || 0} buku</span>
                            </div>
                          </div>
                        ))}
                        {list.length === 0 && <span className="kbi-sd-bulk__soft">-</span>}
                        {note && <span className="kbi-sd-cut kbi-sd-bulk__note" title={note}>{note}</span>}
                      </div>
                      {many && <span className="kbi-sd-bulk__total">Total {pcs} buku</span>}
                    </div>
                  </td>
                  <td>
                    <input
                      type="text" className="kbi-sd-in kbi-sd-bulk__resi" aria-label={`Nomor resi ${displayName(o)}`} placeholder="Ketik atau scan resi" autoComplete="off"
                      value={row.resi} disabled={row.status === 'success'} data-row={i} data-resi-index={i}
                      onChange={(e) => p.onResiChange(i, e.target.value)} onKeyDown={(e) => p.onResiKeyDown(e, i)}
                    />
                  </td>
                  <td>
                    <State
                      row={row} index={i} busyAuto={p.autoShipIds.has(row.orderId)} locked={busy}
                      onRowProcess={p.onRowProcess} onAutoShip={p.onAutoShip}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="kbi-sd-bulk__foot">
        <div className="kbi-sd-bulk__info">
          <span className="kbi-sd-bulk__bar" aria-hidden="true"><i style={{ width: `${rows.length ? (filledCount / rows.length) * 100 : 0}%` }} /></span>
          <span><b>{filledCount} dari {rows.length}</b> resi terisi</span>
          <span><b>{selectedCount}</b> dipilih</span>
          {summary && (
            <span className="kbi-sd-bulk__sum">
              {summary.success > 0 && <span data-tone="green">✓ {summary.success} terkirim</span>}
              {summary.warn > 0 && <span data-tone="amber">⚠ {summary.warn} belum waktunya dikirim</span>}
              {summary.fail > 0 && <span data-tone="red">✕ {summary.fail} gagal</span>}
            </span>
          )}
          {printMessage && <span className="kbi-sd-bulk__print" data-tone={printMessage.ok ? 'green' : 'red'} title={printMessage.text}>{printMessage.text}</span>}
        </div>
        <button type="button" className="kbi-sd-btn" onClick={p.onSaveAll} disabled={busy || filledCount === 0}>
          {isSavingAll && <Loader2 size={15} className="kbi-sd-spin" aria-hidden="true" />}{isSavingAll ? 'Menyimpan...' : 'Simpan resi'}
        </button>
        <button
          type="button" className={`kbi-sd-btn ${sendIdle ? 'kbi-sd-bulk__idle' : 'kbi-sd-btn--solid'}`} onClick={p.onProcess} disabled={busy || processableCount === 0}
          title={processableCount === 0 ? 'Centang order yang resinya sudah terisi' : selectedCount > processableCount ? `${selectedCount - processableCount} order dipilih belum punya resi` : undefined}
        >
          {isProcessing && <Loader2 size={15} className="kbi-sd-spin" aria-hidden="true" />}
          {isProcessing ? `Mengirim ${processProgress?.current ?? 0}/${processProgress?.total ?? processableCount}` : sendIdle || `Kirim ${processableCount} order`}
        </button>
      </div>
    </BigWindow>
  );
};
