// Ambil satu koleksi lewat cache sesi (firestore-cache.ts). Dipakai Stok & Value dan Laporan dengan kunci yang sama,
// jadi pindah tab tidak mengunduh ulang. Bentuknya harus tetap sama untuk semua pemakai.
import { collection, getDocs, query, Timestamp, where } from 'firebase/firestore';
import { db } from './firebase';
import { cacheKey, getCached } from './firestore-cache';
import { BOUNDS } from './query-bounds';

/**
 * Bentuk tiap koleksi: inventory/inventoryLedger/damagedStock disimpan tanpa `id` dari dokumen,
 * closedPeriods hanya id-nya, sisanya `{ id, ...data }`.
 */
export async function fetchCollection(name: string): Promise<any[]> {
  const bound = BOUNDS[name];
  const ref = collection(db, name);
  const snap = await getDocs(
    bound ? query(ref, where(bound.field, '>=', Timestamp.fromDate(bound.value))) : ref
  );
  const out: any[] = [];
  if (name === 'closedPeriods') {
    snap.forEach((d) => out.push(d.id));
  } else if (name === 'inventory' || name === 'inventoryLedger' || name === 'damagedStock') {
    snap.forEach((d) => out.push(d.data()));
  } else {
    snap.forEach((d) => out.push({ id: d.id, ...d.data() }));
  }
  return out;
}

export const cachedCollection = (name: string): Promise<any[]> => getCached(cacheKey(name, BOUNDS[name]?.describe), () => fetchCollection(name));
