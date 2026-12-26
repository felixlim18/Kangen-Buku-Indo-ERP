import { useEffect, useMemo, useState } from 'react';
import { collection, onSnapshot } from 'firebase/firestore';
import { allDue, readItems } from './assets';
import { toLocalDateStr } from './date-utils';
import { db } from './firebase';

/** Berapa beban aset dan langganan yang siap dicatat, untuk angka di menu. Hanya dibaca kalau punya izinnya. */
export function useDueAssets(allowed: boolean): number {
  const [data, setData] = useState<Record<string, any[]>>({});
  useEffect(() => {
    if (!allowed) { setData({}); return undefined; }
    const stops = ['fixedAssets', 'amortizations', 'periodClosings'].map((name) => onSnapshot(collection(db, name), (s) => setData((d) => ({ ...d, [name]: s.docs.map((x) => ({ ...x.data(), id: x.id })) })), (err) => console.error(`${name} tidak terbaca`, err)));
    return () => stops.forEach((stop) => stop());
  }, [allowed]);
  const { fixedAssets, amortizations, periodClosings } = data;
  return useMemo(() => (fixedAssets && amortizations && periodClosings ? allDue(readItems(fixedAssets, amortizations), toLocalDateStr(), periodClosings.filter((c) => c.status === 'Ditutup').map((c) => c.id)).count : 0), [fixedAssets, amortizations, periodClosings]);
}
