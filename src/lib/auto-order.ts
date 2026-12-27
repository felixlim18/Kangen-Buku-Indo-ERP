// Membuat order di situs lain (iOPEN Mall, FamiStore) dari sisi ERP: kunci SO, jalankan extension, catat hasil di SO.
// Aturan tiap situs ada di iopen-auto-order.ts dan famistore-auto-order.ts.
import { doc, runTransaction, Timestamp } from 'firebase/firestore';
import { db } from './firebase';
import type { IopenAutoOrderInfo } from './iopen-order';
import { ExtensionNoResponse, type IopenOrderResult } from './auto-ship';

export type OrderTrigger = 'auto' | 'manual';
export interface RunOptions {
  trigger: OrderTrigger;
  dryRun?: boolean;
  onProgress?: (t: string) => void;
}
export interface AutoOrderSettings {
  enabled?: boolean;
  activeFrom?: any;
}

export interface OrderSite<Req> {
  /** Untuk pesan, mis. "iOPEN" */
  name: string;
  /** Field status di dokumen SO */
  field: 'iopenAutoOrder' | 'famiAutoOrder';
  /** Syarat SO, untuk pesan */
  needs: string;
  isCandidate: (o: any) => boolean;
  /** Sama, tapi Nomor Order boleh sudah terisi */
  isManualCandidate: (o: any) => boolean;
  /** Data order dari SO; melempar Error kalau ada yang tidak valid */
  build: (o: any) => Req;
  request: (soId: string, req: Req, opts: { dryRun?: boolean; onProgress?: (t: string) => void }) => Promise<IopenOrderResult>;
  ack: (soId: string) => void;
}

const tsMs = (v: any): number | null => {
  if (!v) return null;
  if (typeof v.toMillis === 'function') return v.toMillis();
  if (typeof v.seconds === 'number') return v.seconds * 1000;
  const t = new Date(v).getTime();
  return isNaN(t) ? null : t;
};

export class OrderBlocked extends Error {}

export const createAutoOrder = <Req>(site: OrderSite<Req>) => {
  /** SO yang boleh diproses pemantau otomatis: syarat data + dibuat setelah fitur aktif + belum pernah diproses. */
  const isAutoTarget = (o: any, settings: AutoOrderSettings | null | undefined): boolean => {
    if (!settings?.enabled || !site.isCandidate(o) || o[site.field]?.state) return false;
    const from = tsMs(settings.activeFrom);
    const created = tsMs(o.createdAt);
    return from != null && created != null && created >= from;
  };

  /**
   * Kunci SO (transaksi) supaya pemantau otomatis hanya memproses satu SO sekali walaupun ERP terbuka di beberapa
   * tab/komputer. manual (tombol, sudah dikonfirmasi user): selalu dijalankan, juga kalau Nomor Order sudah terisi
   * atau SO pernah diproses - order baru dibuat dan Nomor Order diganti.
   */
  const claim = (soId: string, trigger: OrderTrigger): Promise<any> =>
    runTransaction(db, async (tx) => {
      const ref = doc(db, 'salesOrders', soId);
      const snap = await tx.get(ref);
      if (!snap.exists()) throw new OrderBlocked('SO tidak ditemukan');
      const o: any = { id: snap.id, ...snap.data() };
      if (trigger === 'manual') {
        if (!site.isManualCandidate(o)) throw new OrderBlocked(`SO tidak memenuhi syarat (${site.needs}, Pending)`);
      } else {
        if (!site.isCandidate(o)) throw new OrderBlocked(`SO tidak memenuhi syarat (${site.needs}, Nomor Order kosong, Pending)`);
        if (o[site.field]?.state) throw new OrderBlocked(`SO sudah diproses Auto Order ${site.name} (status: ${o[site.field].state})`);
      }
      const info: IopenAutoOrderInfo = { state: 'running', startedAt: Timestamp.now(), trigger };
      tx.update(ref, { [site.field]: info });
      return o;
    });

  /** Catat hasil extension di SO. Otomatis: Nomor Order diisi hanya kalau masih kosong. Manual: Nomor Order diganti nomor baru. */
  const applyResult = async (soId: string, result: IopenOrderResult, trigger?: OrderTrigger): Promise<void> => {
    await runTransaction(db, async (tx) => {
      const ref = doc(db, 'salesOrders', soId);
      const snap = await tx.get(ref);
      if (!snap.exists()) return;
      const o: any = snap.data();
      const before: Partial<IopenAutoOrderInfo> = o[site.field] || {};
      const info: IopenAutoOrderInfo = {
        ...before,
        state: result.state,
        finishedAt: Timestamp.now(),
        items: result.items || [],
        ...(trigger ? { trigger } : {}),
      };
      const update: Record<string, any> = {};
      if (result.state === 'done' && result.orderNo) {
        info.orderNo = result.orderNo;
        delete info.error;
        delete info.replacedOrderNo;
        const current = String(o.orderNumber || '').trim();
        const manual = (trigger || before.trigger) === 'manual';
        if (!current) update.orderNumber = result.orderNo;
        else if (current === result.orderNo) {
          // sudah tercatat
        } else if (manual) {
          update.orderNumber = result.orderNo;
          info.replacedOrderNo = current;
        } else info.error = `Nomor Order SO sudah terisi ${current} saat order ${site.name} ${result.orderNo} selesai dibuat`;
      } else {
        info.error = result.error || 'Gagal tanpa keterangan';
      }
      update[site.field] = info;
      tx.update(ref, update);
    });
    site.ack(soId);
  };

  /**
   * Jalankan untuk satu SO. Data SO yang tidak valid (nama, HP, toko, total) langsung dicatat gagal tanpa membuka
   * situsnya. `dryRun` tidak mengunci / menulis apa pun ke SO.
   */
  const runOrder = async (so: any, opts: RunOptions): Promise<IopenOrderResult> => {
    if (opts.dryRun) return site.request(so.id, site.build(so), { dryRun: true, onProgress: opts.onProgress });
    const fresh = await claim(so.id, opts.trigger);
    let result: IopenOrderResult;
    try {
      const req = site.build(fresh);
      try {
        result = await site.request(so.id, req, { onProgress: opts.onProgress });
      } catch (err: any) {
        result = err instanceof ExtensionNoResponse
          ? { ok: false, state: 'failed', error: err.message }
          // Timeout di sisi ERP: extension mungkin masih berjalan dan menyimpan hasilnya (diambil saat ERP dibuka lagi)
          : { ok: false, state: 'unknown', error: `${err.message}. Hasil akan diambil otomatis kalau extension sempat menyelesaikannya; cek ${site.name}.` };
      }
    } catch (err: any) {
      result = { ok: false, state: 'failed', error: `Data SO: ${err.message}` };
    }
    await applyResult(so.id, result, opts.trigger);
    return result;
  };

  return { isAutoTarget, applyResult, runOrder };
};
