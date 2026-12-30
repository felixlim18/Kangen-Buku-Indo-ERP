// Daftar promo, langsung dari Firestore. Dipakai tab Promo, form order, Laporan, dan angka di menu.
import { collection, onSnapshot } from 'firebase/firestore';
import { useEffect, useState } from 'react';
import { db } from './firebase';
import { readPromo, stateOf, todayKey, type Promo } from './promo';

/** null = masih dimuat. `allowed` false = tidak dibaca sama sekali. */
export function usePromos(allowed = true, onError?: (text: string) => void): Promo[] | null {
  const [list, setList] = useState<Promo[] | null>(null);
  useEffect(() => {
    if (!allowed) { setList([]); return undefined; }
    return onSnapshot(collection(db, 'promos'), (s) => setList(s.docs.map((d) => readPromo({ ...d.data(), id: d.id }))), (err) => {
      console.error('Promo tidak terbaca:', err);
      setList([]);
      onError?.('Promo tidak bisa dimuat. Periksa koneksi, lalu muat ulang halaman.');
    });
  }, [allowed]);
  return list;
}
/** Jumlah promo yang berjalan hari ini, untuk angka di menu */
export const useRunningPromos = (allowed: boolean): number => (usePromos(allowed) || []).filter((p) => stateOf(p, todayKey()) === 'now').length;
