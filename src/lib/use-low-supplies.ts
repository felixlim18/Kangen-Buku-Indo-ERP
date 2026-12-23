import { useEffect, useState } from 'react';
import { collection, onSnapshot } from 'firebase/firestore';
import { db } from './firebase';
import { isLow } from './supplies';

export interface LowSupply { id: string; name: string; qty: number }
/** Perlengkapan yang stoknya sudah sampai batas minimum, untuk angka di menu dan pengingat Dashboard. */
export function useLowSupplies(allowed: boolean): LowSupply[] {
  const [list, setList] = useState<LowSupply[]>([]);
  useEffect(() => {
    if (!allowed) { setList([]); return; }
    return onSnapshot(collection(db, 'perlengkapanItems'), (s) => setList(s.docs.filter((d) => isLow(d.data())).map((d) => ({ id: d.id, name: String(d.data().name || ''), qty: Number(d.data().qty) || 0 }))),
      (err) => console.error('Stok perlengkapan tidak terbaca', err));
  }, [allowed]);
  return list;
}
