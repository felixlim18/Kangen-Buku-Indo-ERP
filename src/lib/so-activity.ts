// Catat kegiatan Sales Order (dibuat, diubah, pindah status, selesai, dihapus) ke userActivities.
// Dipanggil setelah pekerjaannya berhasil; tidak pernah melempar error.
import { doc, getDoc } from 'firebase/firestore';
import { db } from './firebase';
import { logActivity, type ActivityInput } from './activity-logger';
import { displayCode, displayName } from './sales-row-view';
import type { SalesOrder } from '../types';

type Extra = Pick<ActivityInput, 'before' | 'after' | 'sensitive'>;

/** Dengan data order di tangan */
export const logSoWith = (o: Pick<SalesOrder, 'id'> & Partial<SalesOrder>, action: ActivityInput['action'], text: string, extra: Extra = {}): void => {
  const order = o as SalesOrder;
  logActivity({
    action, entityType: 'SALES_ORDER', entityId: o.id, code: o.orderCode ? displayCode(order) : undefined,
    details: o.customerName || o.customerPlatformName ? `${text} · ${displayName(order)}` : text, ...extra,
  });
};

/** Hanya id: kode dan nama dibaca dulu dari dokumennya */
export const logSo = (orderId: string, action: ActivityInput['action'], text: string, extra: Extra = {}): void => {
  getDoc(doc(db, 'salesOrders', orderId))
    .then((snap) => logSoWith({ id: orderId, ...(snap.data() as SalesOrder | undefined) }, action, text, extra))
    .catch(() => logSoWith({ id: orderId }, action, text, extra));
};

const NTD = (cents: number) => `NT$ ${((cents || 0) / 100).toLocaleString('en-US')}`;
/** Ringkasan isi order untuk sebelum-sesudah: total dan jumlah buku */
export const soSummary = (o: Partial<SalesOrder>): string => {
  const pcs = (o.items || []).reduce((n, it) => n + (it.qty || 0), 0);
  return `${NTD(o.totalPrice || 0)} · ${pcs} buku`;
};
