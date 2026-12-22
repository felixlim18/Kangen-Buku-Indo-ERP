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
export const usePackingProgress = (orderIds: string[]): { map: ProgressMap; ready: boolean; error: boolean } => {
  const [map, setMap] = useState<ProgressMap>({});
  const [ready, setReady] = useState(false);
  const [error, setError] = useState(false);
  const key = [...orderIds].sort().join(',');
  useEffect(() => {
    const ids = key ? key.split(',') : [];
    setMap({});
    setError(false);
    setReady(ids.length === 0);
    const parts: ProgressMap[] = [];
    const chunks = Math.ceil(ids.length / CHUNK);
    let waiting = chunks;
    const settle = () => { waiting -= 1; if (waiting === 0) setReady(true); };
    const unsubs = Array.from({ length: chunks }, (_, i) => {
      const chunk = ids.slice(i * CHUNK, (i + 1) * CHUNK);
      let counted = false;
      return onSnapshot(query(collection(db, COL), where(documentId(), 'in', chunk)), (snap) => {
        parts[i] = Object.fromEntries(snap.docs.map((d) => [d.id, toProgress(d.data())]));
        setMap(Object.assign({}, ...parts));
        if (!counted) { counted = true; settle(); }
      }, (err) => {
        console.error('packingProgress gagal dibaca', err);
        setError(true);
        if (!counted) { counted = true; settle(); }
      });
    });
    return () => unsubs.forEach((u) => u());
  }, [key]);
  return { map, ready, error };
};

const write = (orderId: string, field: 'picked' | 'packed', keys: string[], on: boolean, by: string): Promise<void> =>
  keys.length === 0 ? Promise.resolve() : setDoc(doc(db, COL, orderId), {
    [field]: Object.fromEntries(keys.map((k) => [k, on ? true : deleteField()])),
    updatedBy: by,
    updatedAt: serverTimestamp(),
  }, { merge: true });

export const setPicked = async (orderIds: string[], key: string, on: boolean, by: string): Promise<void> => {
  await Promise.all(orderIds.map((id) => write(id, 'picked', [key], on, by)));
};

export const setPacked = (orderId: string, keys: string[], on: boolean, by: string): Promise<void> =>
  write(orderId, 'packed', keys, on, by);
