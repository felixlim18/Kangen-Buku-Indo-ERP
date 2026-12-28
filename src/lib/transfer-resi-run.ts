// Membuat resi order yang bukan COD lewat extension dan mencatatnya di SO. Aturannya di transfer-resi.ts.
// SO dikunci lewat transaksi supaya dua tab atau dua komputer tidak membuat dua resi untuk paket yang sama. Setelah tombol terakhir
// di situs ditekan, kegagalan apa pun dicatat "unknown": resinya mungkin sudah terbuat, jadi tidak pernah diulang sendiri.
import { doc, getDoc, runTransaction, setDoc, Timestamp } from 'firebase/firestore';
import { ackTransferResi, assertTransferResiReady, ExtensionNoResponse, fetchPendingTransferResi, requestTransferResi, type TransferResiResult } from './auto-ship';
import { db } from './firebase';
import { getOrderResi } from './sales-queue';
import { buildTransferResiRequest, TRANSFER_SENDER_DOC, type TransferResiInfo, type TransferSender } from './transfer-resi';
import type { SalesOrder } from '../types';

export const saveSender = (sender: TransferSender, uid: string): Promise<void> =>
  setDoc(doc(db, 'settings', TRANSFER_SENDER_DOC), { ...sender, updatedAt: Timestamp.now(), updatedBy: uid }, { merge: true });

/** Lebih lama dari batas tunggu extension: tab yang memulainya sudah tidak ada */
const STALE_MS = 20 * 60000;
/** SO "perlu dicek" yang pesannya sudah dibaca di halaman ini: tekan Ambil sekali lagi = buat resi baru */
const warned = new Set<string>();

const claim = (id: string, single: boolean): Promise<SalesOrder> => runTransaction(db, async (tx) => {
  const ref = doc(db, 'salesOrders', id);
  const snap = await tx.get(ref);
  if (!snap.exists()) throw new Error('SO tidak ditemukan');
  const o = { id, ...snap.data() } as SalesOrder;
  if (getOrderResi(o)) throw new Error(`SO ini sudah punya resi ${getOrderResi(o)}`);
  if (o.status !== 'packed') throw new Error('SO ini tidak lagi di Dikemas');
  const before = o.transferResi;
  if (before?.state === 'running' && Date.now() - (before.startedAt?.toMillis?.() || 0) < STALE_MS) throw new Error('Resinya sedang dibuat. Tunggu sebentar');
  if ((before?.state === 'unknown' || before?.state === 'running') && !(single && warned.has(id))) {
    if (single) warned.add(id);
    throw new Error('Resi mungkin sudah terbuat. Cek dulu di situs kirimnya. Kalau belum ada, tekan Ambil sekali lagi');
  }
  tx.update(ref, { transferResi: { state: 'running', startedAt: Timestamp.now() } satisfies TransferResiInfo });
  return o;
});

/** Resi hanya ditulis kalau kolomnya masih kosong. Mengembalikan resi lain yang ternyata sudah terisi, atau ''. */
const apply = async (id: string, r: TransferResiResult): Promise<string> => {
  const kept = await runTransaction(db, async (tx) => {
    const ref = doc(db, 'salesOrders', id);
    const snap = await tx.get(ref);
    if (!snap.exists()) return '';
    const o = { id, ...snap.data() } as SalesOrder;
    const current = getOrderResi(o);
    const info: TransferResiInfo = { ...o.transferResi, state: r.state, finishedAt: Timestamp.now() };
    delete info.error;
    if (r.site) info.site = r.site;
    if (r.resi) info.resi = r.resi;
    if (r.state !== 'done') info.error = r.error || 'Gagal tanpa keterangan';
    else if (current && current !== r.resi) info.error = `Kolom resi sudah berisi ${current} waktu ${r.resi} selesai dibuat`;
    tx.update(ref, { transferResi: info, ...(r.state === 'done' && r.resi && !current ? { 'shipment.shippingNumber': r.resi, updatedAt: Timestamp.now() } : {}) });
    return r.state === 'done' && current !== r.resi ? current : '';
  });
  ackTransferResi(id);
  return kept;
};

/** Buat resi untuk satu SO dan simpan. Mengembalikan nomor resinya. `single`: ditekan untuk order ini saja, bukan sekaligus banyak. */
export const createTransferResi = async (order: SalesOrder, { single = false, onProgress }: { single?: boolean; onProgress?: (text: string) => void } = {}): Promise<string> => {
  assertTransferResiReady();
  const sender = (await getDoc(doc(db, 'settings', TRANSFER_SENDER_DOC))).data() as TransferSender | undefined;
  buildTransferResiRequest(order, sender); // data yang belum benar ketahuan sebelum SO dikunci
  const fresh = await claim(order.id, single);
  let result: TransferResiResult;
  try {
    result = await requestTransferResi(order.id, buildTransferResiRequest(fresh, sender), onProgress);
  } catch (err: any) {
    // Tidak ada tanda terima = extension tidak mengerjakan apa pun. Timeout = mungkin masih berjalan; hasilnya diambil waktu ERP dibuka lagi
    result = { state: err instanceof ExtensionNoResponse ? 'failed' : 'unknown', error: err?.message || String(err) };
  }
  const kept = await apply(order.id, result);
  warned.delete(order.id);
  if (kept) throw new Error(`Resi ${result.resi} sudah dibuat, tapi SO ini sudah berisi ${kept}. Pilih salah satu`);
  if (result.state === 'done' && result.resi) return result.resi;
  throw new Error(result.error || 'Resi gagal dibuat');
};

/** Resi yang selesai waktu tab ERP tertutup dicatat ke SO. */
export const collectTransferResi = async (): Promise<void> => {
  for (const [id, r] of Object.entries(await fetchPendingTransferResi())) {
    await apply(id, r).catch((err) => console.warn('Hasil resi belum tercatat:', id, err));
  }
};
