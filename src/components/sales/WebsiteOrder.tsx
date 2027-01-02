// Yang khusus untuk pesanan kangenbukuindo.com: kabar pembatalan dan jendela Batalkan order. Aturannya di lib/website-order.ts.
import React, { useState } from 'react';
import { CircleX, Loader2 } from 'lucide-react';
import { Timestamp, updateDoc, doc } from 'firebase/firestore';
import type { SalesOrder } from '../../types';
import { db } from '../../lib/firebase';
import { reverseSalesOrderTransaction } from '../../lib/db-helpers';
import { displayCode } from '../../lib/sales-row-view';
import { webNotice } from '../../lib/website-order';
import { ActionWindow } from './desktop/ActionWindow';

export const WebNotice: React.FC<{ order: SalesOrder; canEdit: boolean }> = ({ order, canEdit }) => {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const n = webNotice(order);
  if (!n) return null;
  const retry = async (e: React.MouseEvent) => {
    e.stopPropagation();
    setBusy(true); setError('');
    try { await updateDoc(doc(db, 'salesOrders', order.id), { 'websiteOrder.cancelRetryAt': Timestamp.now(), 'websiteOrder.cancelSync': 'waiting' }); } catch (err: any) { setError(err?.message || String(err)); } finally { setBusy(false); }
  };
  return (
    <div className="kbi-sd-theme">
      <div className={n.tone === 'red' ? 'kbi-sd-note' : 'kbi-sd-sub'} role={n.tone === 'red' ? 'alert' : undefined}>
        <p>{n.text}{error && ` ${error}`}</p>
        {n.retry && canEdit && <button type="button" className="kbi-sd-btn" disabled={busy} onClick={retry}>Batalkan di website</button>}
      </div>
    </div>
  );
};

export const WebCancelWindow: React.FC<{ order: SalesOrder; cover: string; uid: string; onClose: () => void }> = ({ order, cover, uid, onClose }) => {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const w = order.websiteOrder!, already = w.cancelledBy === 'website' || w.cancelSync === 'done';
  const run = async () => {
    setBusy(true); setError('');
    try { await reverseSalesOrderTransaction(order.id, uid, 'cancelled', 'stock'); onClose(); } catch (err: any) { setError(err?.message || String(err)); setBusy(false); }
  };
  return (
    <ActionWindow
      tone="red" icon={<CircleX size={19} />} title="Batalkan order ini?" sub={`Pesanan website #${w.number}`} order={order} line={displayCode(order)} coverOf={() => cover} busy={busy} onClose={onClose}
      foot={<>
        <button type="button" className="kbi-sd-btn" disabled={busy} autoFocus onClick={onClose}>Kembali</button>
        <button type="button" className="kbi-sd-btn kbi-sd-btn--danger" disabled={busy} onClick={run}>{busy ? <><Loader2 size={16} className="animate-spin" />Membatalkan…</> : 'Batalkan order'}</button>
      </>}
    >
      <p className="kbi-sd-act__hint">{already ? 'Pesanan di website sudah batal. Order ini pindah ke Dibatalkan.' : 'Pesanan di website ikut batal dan pembeli menerima email. Ini tidak bisa dibalik di website.'}</p>
      {error && <div className="kbi-sd-note" role="alert"><p>{error}</p></div>}
    </ActionWindow>
  );
};
