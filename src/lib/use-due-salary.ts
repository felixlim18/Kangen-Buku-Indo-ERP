import { useEffect, useState } from 'react';
import { collection, onSnapshot } from 'firebase/firestore';
import { toLocalDateStr } from './date-utils';
import { db } from './firebase';
import { dueMonths, records, staffList } from './payroll';

/** Berapa bulan lalu yang gajinya belum dibayar, untuk angka di menu. Hanya dibaca kalau punya izin Gaji. */
export function useDueSalary(allowed: boolean): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!allowed) { setN(0); return undefined; }
    return onSnapshot(collection(db, 'payroll'), (s) => { const docs = s.docs.map((d) => ({ ...d.data(), id: d.id })); setN(new Set(dueMonths(staffList(docs), records(docs), toLocalDateStr()).map((x) => x.ym)).size); },
      (err) => console.error('Gaji tidak terbaca', err));
  }, [allowed]);
  return n;
}
