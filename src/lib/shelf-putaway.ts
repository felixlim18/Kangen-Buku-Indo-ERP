// Centang "Taruh di rak": satu catatan per hari di koleksi shelfPutaway (id dokumen YYYY-MM-DD).
// Modul ini murni (tanpa Firebase): scripts/test-shelf-putaway.ts.

export interface PutawayDay {
  /** Buku yang sudah ditaruh di rak hari itu, per kunci buku (bookKey) */
  put: Record<string, true>;
  updatedBy?: string;
  /** Milidetik */
  updatedAt?: number;
}

/** Id dokumen per hari menurut tanggal lokal perangkat, contoh "2026-12-22". */
export const dayKey = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export const isPut = (day: PutawayDay | null, key: string): boolean => !!day?.put[key];

export const putCount = (day: PutawayDay | null, keys: string[]): number => keys.filter((k) => isPut(day, k)).length;

/** Siapa dan kapan terakhir mencentang hari itu. */
export const putLastTouch = (day: PutawayDay | null): { by: string; at: number } | null =>
  day?.updatedAt ? { by: day.updatedBy || '', at: day.updatedAt } : null;
