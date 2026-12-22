// Baca dan tulis centang "Taruh di rak" di Firestore (koleksi shelfPutaway, id dokumen = YYYY-MM-DD).
import { useEffect, useState } from 'react';
import { deleteField, doc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from './firebase';
import type { PutawayDay } from './shelf-putaway';

const COL = 'shelfPutaway';

/** Centang hari ini, langsung berubah saat perangkat lain mencentang. Hanya dibaca kalau enabled. */
export const useShelfPutaway = (day: string, enabled: boolean): { data: PutawayDay | null; ready: boolean; error: boolean } => {
  const [data, setData] = useState<PutawayDay | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    setData(null);
    setError(false);
    setReady(!enabled);
    if (!enabled) return;
    return onSnapshot(doc(db, COL, day), (snap) => {
      const d: any = snap.data();
      setData(d ? { put: d.put || {}, updatedBy: d.updatedBy || '', updatedAt: d.updatedAt?.toMillis?.() || 0 } : null);
      setReady(true);
    }, (err) => {
      console.error('shelfPutaway gagal dibaca', err);
      setError(true);
      setReady(true);
    });
  }, [day, enabled]);
  return { data, ready, error };
};

export const setPut = (day: string, key: string, on: boolean, by: string): Promise<void> =>
  setDoc(doc(db, COL, day), {
    put: { [key]: on ? true : deleteField() },
    updatedBy: by,
    updatedAt: serverTimestamp(),
  }, { merge: true });
