// Baca dan tulis centang packing di Firestore (koleksi packingProgress, id dokumen = id order).
import { useEffect, useState } from 'react';
import { collection, deleteField, doc, documentId, onSnapshot, query, serverTimestamp, setDoc, where } from 'firebase/firestore';
import { db } from './firebase';
import type { PackingProgress, ProgressMap } from './packing-progress';

const COL = 'packingProgress';
const CHUNK = 30; // batas operator 'in' Firestore

const toProgress = (data: any): PackingProgress => ({
  picked: data?.picked || {},
  packed: data?.packed || {},
  updatedBy: data?.updatedBy || '',
  updatedAt: data?.updatedAt?.toMillis?.() || 0,
});

/** Centang untuk order-order ini, langsung berubah saat perangkat lain mencentang. */
export const usePackingProgress = (orderIds: string[]): { map: ProgressMap; ready: boolean } => {
  const [map, setMap] = useState<ProgressMap>({});
  const [ready, setReady] = useState(false);
  const key = [...orderIds].sort().join(',');
  useEffect(() => {
    const ids = key ? key.split(',') : [];
    setMap({});
    setReady(ids.length === 0);
    const parts: ProgressMap[] = [];
    let waiting = Math.ceil(ids.length / CHUNK);
    const unsubs = Array.from({ length: waiting }, (_, i) => {
      const chunk = ids.slice(i * CHUNK, (i + 1) * CHUNK);
      let first = true;
      return onSnapshot(query(collection(db, COL), where(documentId(), 'in', chunk)), (snap) => {
        parts[i] = Object.fromEntries(snap.docs.map((d) => [d.id, toProgress(d.data())]));
        setMap(Object.assign({}, ...parts));
        if (first) { first = false; waiting -= 1; if (waiting === 0) setReady(true); }
      }, () => setReady(true));
    });
    return () => unsubs.forEach((u) => u());
  }, [key]);
  return { map, ready };
};

const write = (orderId: string, field: 'picked' | 'packed', keys: string[], on: boolean, by: string) =>
  setDoc(doc(db, COL, orderId), {
    [field]: Object.fromEntries(keys.map((k) => [k, on ? true : deleteField()])),
    updatedBy: by,
    updatedAt: serverTimestamp(),
  }, { merge: true });

export const setPicked = async (orderIds: string[], key: string, on: boolean, by: string): Promise<void> => {
  await Promise.all(orderIds.map((id) => write(id, 'picked', [key], on, by)));
};

export const setPacked = (orderId: string, keys: string[], on: boolean, by: string): Promise<void> =>
  write(orderId, 'packed', keys, on, by);
