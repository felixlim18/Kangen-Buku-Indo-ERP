// Centang Ambil dari rak (picked) dan Checklist packing (packed), satu catatan per order di koleksi packingProgress.
// Modul ini murni (tanpa Firebase): scripts/test-packing-progress.ts.

export interface PackingProgress {
  /** Buku yang sudah diambil dari rak untuk order ini, per kunci buku */
  picked: Record<string, true>;
  /** Buku yang sudah masuk kardus order ini, per kunci buku */
  packed: Record<string, true>;
  updatedBy?: string;
  /** Milidetik */
  updatedAt?: number;
}
export type ProgressMap = Record<string, PackingProgress>; // per id order

/** Kunci buku yang sama dengan daftar rak: bookId, atau nama buku kalau order belum cocok dengan katalog. */
export const bookKey = (it: { bookId?: string; bookName?: string }): string => it.bookId || it.bookName || '';

/** Satu judul di daftar rak dianggap sudah diambil kalau semua order yang membutuhkannya sudah mencentangnya. */
export const isPicked = (map: ProgressMap, key: string, orderIds: string[]): boolean =>
  orderIds.length > 0 && orderIds.every((id) => !!map[id]?.picked[key]);

export const isPacked = (map: ProgressMap, orderId: string, key: string): boolean => !!map[orderId]?.packed[key];

/** Siapa dan kapan terakhir mencentang salah satu order ini. */
export const lastTouch = (map: ProgressMap, orderIds: string[]): { by: string; at: number } | null =>
  orderIds.reduce<{ by: string; at: number } | null>((best, id) => {
    const p = map[id];
    if (!p?.updatedAt || (best && best.at >= p.updatedAt)) return best;
    return { by: p.updatedBy || '', at: p.updatedAt };
  }, null);
