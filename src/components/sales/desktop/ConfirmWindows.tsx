// Tujuh jendela konfirmasi Sales Orders desktop: Selesai, Return, Kembalikan, Sudah diambil, Hapus, pra-kemas, Kemas.
import React from 'react';
import { Check, Loader2, MessageCircleQuestion, Package, RotateCcw, Trash2, Undo2 } from 'lucide-react';
import type { SalesOrder } from '../../../types';
import { displayCode } from '../../../lib/sales-row-view';
import { formatNTDShort } from '../../../lib/decimal-utils';
import { ActionWindow } from './ActionWindow';
import { Cover } from './parts';

/** Baris kedua kartu order: kode · judul pertama (+n judul) · cara bayar */
const lineOf = (o: SalesOrder, courier: string): string => {
  const items = o.items || [];
  const first = items[0]?.bookName || 'Tanpa judul';
  const more = items.length > 1 ? ` +${items.length - 1} judul` : '';
  return [displayCode(o), `${first}${more}`, [courier, o.paymentMethod].filter(Boolean).join(' ')].filter(Boolean).join(' · ');
};

const BtnLabel: React.FC<{ busy: boolean; children: React.ReactNode }> = ({ busy, children }) => (
  <>{busy && <Loader2 size={15} className="kbi-sd-spin" aria-hidden="true" />}{children}</>
);

const Foot: React.FC<{
  busy: boolean; onClose: () => void; onConfirm: () => void; label: string; cls: string; locked?: boolean; autoFocusCancel?: boolean;
}> = ({ busy, onClose, onConfirm, label, cls, locked, autoFocusCancel }) => (
  <>
    <button type="button" className="kbi-sd-btn" onClick={onClose} disabled={busy} autoFocus={autoFocusCancel}>Batal</button>
    <button type="button" className={`kbi-sd-btn ${cls}`} onClick={onConfirm} disabled={busy || locked}>
      <BtnLabel busy={busy}>{label}</BtnLabel>
    </button>
  </>
);

const List: React.FC<{ items: string[] }> = ({ items }) => (
  <ul className="kbi-sd-act__list">{items.map((t) => <li key={t}>{t}</li>)}</ul>
);

const dueText = (days: number): string =>
  new Date(Date.now() + days * 86400000).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });

export const CompleteWindow: React.FC<{
  order: SalesOrder; cover: string; courier: string; days: 30 | 60 | 90; setDays: (d: 30 | 60 | 90) => void;
  blockedByUnpaidTransfer: boolean; busy: boolean; showAmount?: boolean; onClose: () => void; onConfirm: () => void;
}> = ({ order, cover, courier, days, setDays, blockedByUnpaidTransfer, busy, showAmount = false, onClose, onConfirm }) => (
  <ActionWindow
    tone="green" icon={<Check size={19} />} title="Tandai order ini selesai?" sub="Pembeli sudah mengambil paket."
    order={order} line={lineOf(order, courier)} amount={showAmount ? formatNTDShort(order.totalPrice || 0) : undefined} coverOf={() => cover} busy={busy} onClose={onClose}
    foot={<Foot busy={busy} onClose={onClose} onConfirm={onConfirm} label="Tandai selesai" cls="kbi-sd-btn--green" locked={blockedByUnpaidTransfer} />}
  >
    {order.paymentMethod !== 'Transfer' && (
      <>
        <h3 className="kbi-sd-act__label">Masuk Piutang Usaha, jatuh tempo</h3>
        <div className="kbi-sd-pills">
          {([30, 60, 90] as const).map((d) => (
            <button key={d} type="button" className="kbi-sd-pill" aria-pressed={days === d} onClick={() => setDays(d)}>{d} hari</button>
          ))}
        </div>
        <p className="kbi-sd-act__hint">Jatuh tempo {dueText(days)}. Stok tidak berubah.</p>
      </>
    )}
    {blockedByUnpaidTransfer && (
      <div className="kbi-sd-note"><p>Transfer belum lunas. Catat pembayarannya dulu di Penerimaan Transfer.</p></div>
    )}
  </ActionWindow>
);

export const ReturnWindow: React.FC<{ order: SalesOrder; cover: string; courier: string; busy: boolean; onClose: () => void; onConfirm: () => void }> =
  ({ order, cover, courier, busy, onClose, onConfirm }) => (
    <ActionWindow
      tone="amber" icon={<Undo2 size={19} />} title="Paket ini kembali (return)?" sub="Pembeli tidak mengambil, atau menolak paket."
      order={order} line={lineOf(order, courier)} coverOf={() => cover} busy={busy} onClose={onClose}
      foot={<Foot busy={busy} onClose={onClose} onConfirm={onConfirm} label="Tandai return" cls="kbi-sd-btn--amber" />}
    >
      <List items={['Order pindah ke tab Return, menunggu bukunya diambil dari toko.', 'Stok baru bertambah setelah kamu menekan Sudah diambil.']} />
    </ActionWindow>
  );

/** Akibat tiap langkah kembali, ditulis sesuai revertOrder (src/lib/sales-actions.ts) dan fungsi yang dipanggilnya. */
const revertEffects = (o: SalesOrder, target: string): string[] => {
  switch (o.status) {
    case 'shipped':
    case 'confirmed':
      return ['Jurnal pengiriman dihapus, resi dan tanggal kirim dikosongkan.', 'Stok gudang tidak berubah, bukunya masih terhitung keluar.'];
    case 'packed':
      return ['Stok buku order ini kembali ke gudang.', 'Data kirim dikosongkan.'];
    case 'completed':
      return ['Jurnal Selesai dihapus, order tidak lagi masuk Piutang Usaha.', 'Tidak bisa kalau sudah dilunasi lewat Piutang Usaha atau periodenya sudah ditutup.'];
    case 'returned':
      return ['Order kembali ke Dikirim.', 'Stok tidak berubah.'];
    case 'cancelled':
      if (o.precedingStatus !== 'returned') return [`Order kembali ke ${target}, data kirim dikosongkan.`, 'Stok tidak berubah.'];
      return o.diambilAt
        ? ['Catatan Sudah diambil dibatalkan: stok dan catatan buku rusak kembali seperti sebelum diambil.', `Order kembali ke ${target}.`]
        : [`Order kembali ke ${target}.`, 'Stok tidak berubah.'];
    default:
      return [`Order kembali ke ${target}.`];
  }
};

export const RevertWindow: React.FC<{ order: SalesOrder; cover: string; courier: string; target: string; busy: boolean; onClose: () => void; onConfirm: () => void }> =
  ({ order, cover, courier, target, busy, onClose, onConfirm }) => (
    <ActionWindow
      tone="blue" icon={<RotateCcw size={19} />} title={`Kembalikan ke ${target}?`} sub="Untuk order yang statusnya salah ditekan."
      order={order} line={lineOf(order, courier)} coverOf={() => cover} busy={busy} onClose={onClose}
      foot={<Foot busy={busy} onClose={onClose} onConfirm={onConfirm} label="Kembalikan" cls="kbi-sd-btn--solid" />}
    >
      <List items={revertEffects(order, target)} />
    </ActionWindow>
  );

export const PickedUpWindow: React.FC<{
  order: SalesOrder; cover: string; courier: string; mode: 'stock' | 'writeoff'; setMode: (m: 'stock' | 'writeoff') => void;
  busy: boolean; onClose: () => void; onConfirm: () => void;
}> = ({ order, cover, courier, mode, setMode, busy, onClose, onConfirm }) => {
  const items = order.items || [];
  const total = items.reduce((a, it) => a + (it.qty || 0), 0);
  return (
    <ActionWindow
      tone="amber" icon={<Package size={19} />} title="Buku return sudah diambil" sub="Bagaimana keadaan bukunya?"
      order={order} line={lineOf(order, courier)} coverOf={() => cover} width={480} busy={busy} onClose={onClose}
      foot={<Foot busy={busy} onClose={onClose} onConfirm={onConfirm} label="Simpan" cls="kbi-sd-btn--solid" />}
    >
      <ul className="kbi-sd-act__books">
        {items.map((it, i) => (
          <li key={i}><Cover src={it.bookCover} small /><span>{it.bookName}</span><b>×{it.qty}</b></li>
        ))}
      </ul>
      <div className="kbi-sd-act__choices" role="radiogroup" aria-label="Keadaan buku">
        <label className="kbi-sd-choice" data-on={mode === 'stock' ? '' : undefined}>
          <input type="radio" name="kbi-sd-pickup" checked={mode === 'stock'} onChange={() => setMode('stock')} />
          <span><b>Bagus, masuk rak lagi</b><small>Stok bertambah {total} buku.</small></span>
        </label>
        <label className="kbi-sd-choice" data-on={mode === 'writeoff' ? '' : undefined}>
          <input type="radio" name="kbi-sd-pickup" checked={mode === 'writeoff'} onChange={() => setMode('writeoff')} />
          <span><b>Rusak atau hilang</b><small>Dicatat sebagai beban, stok tidak bertambah.</small></span>
        </label>
      </div>
    </ActionWindow>
  );
};

export const DeleteWindow: React.FC<{ order: SalesOrder; cover: string; courier: string; journals: string[] | null; busy: boolean; onClose: () => void; onConfirm: () => void }> =
  ({ order, cover, courier, journals, busy, onClose, onConfirm }) => {
    const checking = journals === null;
    const blocked = !!journals && journals.length > 0;
    return (
      <ActionWindow
        tone="red" icon={<Trash2 size={19} />} title="Hapus order ini?" sub="Order hilang dari ERP dan tidak bisa dikembalikan."
        order={order} line={lineOf(order, courier)} coverOf={() => cover} busy={busy} onClose={onClose}
        foot={<Foot busy={busy} onClose={onClose} onConfirm={onConfirm} label={checking ? 'Memeriksa…' : 'Hapus'} cls="kbi-sd-btn--danger" locked={checking || blocked} autoFocusCancel />}
      >
        <p className="kbi-sd-act__hint">Stok tidak berubah.</p>
        {blocked && (
          <div className="kbi-sd-note">
            <p>Order ini sudah punya {journals!.length} jurnal ({journals!.join(', ')}). Batalkan penerimaan pembayarannya dulu di Penerimaan Transfer.</p>
          </div>
        )}
      </ActionWindow>
    );
  };

export const PreKemasWindow: React.FC<{ order: SalesOrder; cover: string; courier: string; onClose: () => void; onConfirm: () => void }> =
  ({ order, cover, courier, onClose, onConfirm }) => (
    <ActionWindow
      tone="blue" icon={<MessageCircleQuestion size={19} />} title="Pembeli sudah setuju dikirim?" sub="Order ini ditandai perlu konfirmasi pembeli sebelum dikemas."
      order={order} line={lineOf(order, courier)} coverOf={() => cover} onClose={onClose}
      foot={<Foot busy={false} onClose={onClose} onConfirm={onConfirm} label="Sudah setuju, lanjut" cls="kbi-sd-btn--solid" />}
    />
  );

export interface KemasCheck {
  items: { bookId: string; name: string; cover: string; needed: number; stock: number }[];
  short: { name: string; needed: number; stock: number }[];
  /** Order Pending lebih lama yang memakai buku yang sama */
  older: { id: string; code: string; buyer: string; books: string[] }[];
}

export const KemasWindow: React.FC<{
  order: SalesOrder; cover: string; courier: string; check: KemasCheck; busy: boolean; onClose: () => void; onConfirm: () => void;
}> = ({ order, cover, courier, check, busy, onClose, onConfirm }) => {
  const hasOlder = check.older.length > 0;
  return (
    <ActionWindow
      tone="blue" icon={<Package size={19} />}
      title={hasOlder ? 'Kemas sekarang, mendahului antrian?' : 'Kemas order ini?'}
      sub={hasOlder ? 'Bukunya ada di rak, tapi sudah dijatah untuk order yang lebih lama.' : undefined}
      order={order} line={lineOf(order, courier)} coverOf={() => cover} width={480} busy={busy} onClose={onClose}
      foot={<Foot busy={busy} onClose={onClose} onConfirm={onConfirm} label="Kemas sekarang" cls="kbi-sd-btn--solid" locked={check.short.length > 0} />}
    >
      <ul className="kbi-sd-act__books">
        {check.items.map((it) => (
          <li key={it.bookId}>
            <Cover src={it.cover} small /><span>{it.name}</span>
            <b data-bad={it.stock < it.needed ? '' : undefined}>perlu {it.needed} · stok {it.stock}</b>
          </li>
        ))}
      </ul>
      {hasOlder && (
        <div className="kbi-sd-note">
          <p>Setelah dikemas, order ini bisa menunggu stok:</p>
          <List items={check.older.map((o) => `${o.code} ${o.buyer} (${o.books.join(', ')})`)} />
        </div>
      )}
      {check.short.length > 0 && (
        <div className="kbi-sd-note" data-tone="bad">
          <p>{check.short.map((s) => `Stok kurang: ${s.name} perlu ${s.needed}, ada ${s.stock}.`).join(' ')}</p>
        </div>
      )}
    </ActionWindow>
  );
};
