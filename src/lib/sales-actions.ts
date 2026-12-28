// Operasi order dari layar Sales Orders. Semua melempar error kalau gagal; layar yang menampilkan pesannya.
// Yang menyentuh stok dan jurnal tetap lewat transaksi di db-helpers.ts.
import { Timestamp, doc, getDoc, updateDoc } from 'firebase/firestore';
import type { SalesOrder } from '../types';
import { autoShipConcurrency, requestTrackingNumber } from './auto-ship';
import {
  confirmSalesOrderTransaction, packSalesOrderTransaction, reverseSalesOrderTransaction, revertCompletedSalesOrderToShipped,
  revertDiambilToReturned,
} from './db-helpers';
import { db } from './firebase';
import { sanitizeResiNumber } from './sales-logistics-utils';
import { getKemasItems, getOrderResi, getResiSource } from './sales-queue';
import { createTransferResi } from './transfer-resi-run';
import { logSoWith } from './so-activity';
import { returnBlock, revertBlock } from './wrong-ship';
import { markReturned } from './wrong-ship-posting';

const patchOrder = (id: string, data: Record<string, unknown>) =>
  updateDoc(doc(db, 'salesOrders', id), { ...data, updatedAt: Timestamp.now() });

export const setDraft = (o: SalesOrder, isDraft: boolean) => patchOrder(o.id, { isDraft });
export const setPinned = (o: SalesOrder, isPinned: boolean) =>
  patchOrder(o.id, { isPinned, pinnedAt: isPinned ? Timestamp.now() : null });
export const setNeedsConfirmation = (o: SalesOrder, needed: boolean) => patchOrder(o.id, { perluKonfirmasiSebelumKirim: needed });
/** date: YYYY-MM-DD, atau '' kalau pembeli tidak minta tanggal tertentu */
export const setAskedDate = (o: SalesOrder, date: string) => patchOrder(o.id, { estimatedShippingDate: date });
export const saveResi = (o: SalesOrder, resi: string) => patchOrder(o.id, { 'shipment.shippingNumber': sanitizeResiNumber(resi) });
/** Nomor order juga tersimpan di dalam `shipment`, jadi keduanya diganti bersama */
export const saveOrderNumber = (o: SalesOrder, orderNumber: string) =>
  patchOrder(o.id, { orderNumber, ...(o.shipment ? { 'shipment.orderNumber': orderNumber } : {}) });

/** Potong stok dan catat jurnal Dikirim, lalu simpan resinya. */
export const shipOrder = async (o: SalesOrder, resi: string, shippingDate: Date, uid: string, confirmedResi?: string): Promise<void> => {
  // Tanggal kosong harus ditolak sebelum stok dan jurnal disentuh, supaya order tidak setengah terkirim.
  if (Number.isNaN(shippingDate.getTime())) throw new Error('Tanggal kirim belum diisi');
  // Baca status terbaru: order yang dikembalikan ke Pending di perangkat lain tidak boleh ikut terkirim.
  const live = await getDoc(doc(db, 'salesOrders', o.id));
  if (live.data()?.status !== 'packed') throw new Error('Statusnya sudah berubah, jadi tidak dikirim');
  // Pengiriman massal: resi yang dikonfirmasi pengguna harus masih sama dengan yang tersimpan.
  if (confirmedResi !== undefined && getOrderResi(live.data() as SalesOrder) !== confirmedResi) {
    throw new Error('Resinya sudah berubah, jadi tidak dikirim. Cek lagi');
  }
  await confirmSalesOrderTransaction(o.id, uid);
  const orderNumber = o.orderNumber || '';
  await patchOrder(o.id, {
    status: 'shipped',
    shippedAt: Timestamp.now(),
    orderNumber,
    shipment: {
      orderNumber,
      shippingNumber: sanitizeResiNumber(resi),
      shippingDate: Timestamp.fromDate(shippingDate),
      arrangedAt: Timestamp.now(),
    },
  });
  logSoWith(o, 'STATUS', 'Dikirim');
};

/** Kembalikan order satu langkah: Dikemas ke Pending, Dikirim ke Dikemas, Selesai/Return ke Dikirim, Cancel ke asalnya. */
export const revertOrder = async (o: SalesOrder, uid: string): Promise<void> => {
  // Baca status terbaru: konfirmasi ganda atau perangkat lain bisa sudah memindahkan order, dan membaliknya lagi
  // akan menambah stok dua kali. Order lama tanpa status tidak punya langkah kembali, jadi tidak terpengaruh.
  const live = await getDoc(doc(db, 'salesOrders', o.id));
  if (live.data()?.status !== o.status) throw new Error('Statusnya sudah berubah, jadi tidak dikembalikan');
  const no = revertBlock(live.data() as SalesOrder);
  if (no) throw new Error(no);
  switch (o.status) {
    case 'packed': return reverseSalesOrderTransaction(o.id, uid, 'draft', 'stock');
    case 'shipped': return reverseSalesOrderTransaction(o.id, uid, 'packed', 'stock');
    case 'completed': return revertCompletedSalesOrderToShipped(o.id, uid);
    case 'returned': return patchOrder(o.id, { status: 'shipped', returnedAt: null });
    case 'cancelled':
      if (o.precedingStatus !== 'returned') return patchOrder(o.id, { status: 'draft', shipment: null });
      if (!o.diambilAt) return patchOrder(o.id, { status: 'returned' });
      await revertDiambilToReturned(o.id, uid);
      return markReturned(o, false);
  }
};

/** Paket tidak diambil. Order dengan salah kirim bisa punya buku atau uang yang harus dibereskan dulu. */
export const markOrderReturned = async (o: SalesOrder): Promise<void> => {
  const live = (await getDoc(doc(db, 'salesOrders', o.id))).data() as SalesOrder, no = returnBlock(live);
  if (no) throw new Error(no);
  await patchOrder(o.id, { status: 'returned', returnedAt: Timestamp.now(), precedingStatus: 'shipped' });
};

export interface BatchResult {
  done: SalesOrder[];
  failed: { order: SalesOrder; reason: string }[];
}

/** Jalankan `work` untuk tiap order; yang gagal dicatat dan sisanya tetap jalan. `lanes` = jumlah yang jalan bersamaan. */
const runBatch = async (
  orders: SalesOrder[],
  work: (o: SalesOrder) => Promise<unknown>,
  onProgress?: (r: BatchResult) => void,
  lanes = 1,
): Promise<BatchResult> => {
  const done: BatchResult['done'] = [];
  const failed: BatchResult['failed'] = [];
  let next = 0;
  const lane = async () => {
    while (next < orders.length) {
      const order = orders[next++];
      try {
        await work(order);
        done.push(order);
      } catch (err: any) {
        failed.push({ order, reason: String(err?.message || err) });
      }
      onProgress?.({ done: [...done], failed: [...failed] });
    }
  };
  await Promise.all(Array.from({ length: Math.min(lanes, orders.length) }, lane));
  return { done, failed };
};

/**
 * Kemas order-order ini berurutan. `stockOf` = stok di gudang sebelum yang pertama dikemas; sesudahnya dikurangi sendiri
 * di sini, karena data order di layar belum memuat yang baru dikemas. Kalau satu order gagal, order sesudahnya yang
 * memesan buku yang sama ikut dilewati, supaya pembeli yang pesan duluan tidak didahului.
 */
export const packOrders = (
  orders: SalesOrder[],
  uid: string,
  stockOf: (bookId: string) => number,
  onProgress?: (r: BatchResult) => void,
): Promise<BatchResult> => {
  const physical: Record<string, number> = {};
  const failedBooks = new Set<string>();
  return runBatch(orders, async (o) => {
    const items = getKemasItems(o);
    if (items.some((it) => failedBooks.has(it.bookId))) throw new Error('SO lebih lama untuk buku yang sama gagal dikemas');
    for (const it of o.items || []) if (!(it.bookId in physical)) physical[it.bookId] = stockOf(it.bookId);
    try {
      await packSalesOrderTransaction(o.id, uid, physical);
    } catch (err) {
      items.forEach((it) => failedBooks.add(it.bookId));
      throw err;
    }
    items.forEach((it) => { physical[it.bookId] -= it.qty; });
  }, onProgress);
};

/** Batalkan kemas. Membalik status mengosongkan `shipment`, jadi resi yang sudah terisi sebelum dikemas dipulihkan. */
export const undoPack = (orders: SalesOrder[], uid: string): Promise<BatchResult> =>
  runBatch(orders, async (o) => {
    // Baca status terbaru: kalau perangkat lain sudah mengirim order ini, jangan hapus jurnal kirimnya.
    const live = await getDoc(doc(db, 'salesOrders', o.id));
    if (live.data()?.status !== 'packed') throw new Error('Statusnya sudah berubah, jadi tidak diurungkan');
    await reverseSalesOrderTransaction(o.id, uid, 'draft', 'stock');
    if (o.shipment) await patchOrder(o.id, { shipment: o.shipment });
  });

/** Kirim satu per satu: tiap order membaca jurnal dan stok terakhir, jadi tidak boleh bersamaan. */
export const shipOrders = (orders: SalesOrder[], uid: string, onProgress?: (r: BatchResult) => void): Promise<BatchResult> =>
  runBatch(orders, (o) => shipOrder(o, getOrderResi(o), new Date(), uid, getOrderResi(o)), onProgress);

/** Ambil resi dari Shopee / iOPEN, atau buat resi 7-ELEVEN / FamilyMart untuk order yang bukan COD, lewat extension lalu simpan. */
export const fetchResi = (orders: SalesOrder[], onProgress?: (r: BatchResult) => void): Promise<BatchResult> =>
  runBatch(orders, async (o) => {
    const source = getResiSource(o);
    if (!source) throw new Error('resinya harus diisi sendiri');
    if (source === 'seven' || source === 'family') { await createTransferResi(o, { single: orders.length === 1 }); return; }
    await saveResi(o, await requestTrackingNumber(source, (o.orderNumber || '').trim()));
  }, onProgress, autoShipConcurrency());
