// Hitungan stock opname yang belum dicatat, disimpan di settings/stockOpname supaya bisa dilanjutkan di perangkat lain.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { deleteField, doc, onSnapshot, setDoc, Timestamp } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import type { Count } from '../../lib/stock-list';

/** Tempat lama: hanya di peramban ini */
const OLD_KEY = 'kbi-stock-opname-draft';
const WAIT = 700;
const ref = () => doc(db, 'settings', 'stockOpname');

export type SaveState = 'loading' | 'saved' | 'saving' | 'error';

export const useCounts = (on: boolean) => {
  const [remote, setRemote] = useState<Record<string, Count> | null>(null);
  /** Yang baru diketik dan belum sampai ke database; null = dihapus */
  const [local, setLocal] = useState<Record<string, Count | null>>({});
  const [startedMs, setStartedMs] = useState(0);
  const [failed, setFailed] = useState(false);
  const pending = useRef<Record<string, Count | null>>({});
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!on) return;
    return onSnapshot(ref(), (snap) => {
      const data = snap.data();
      setRemote(data?.counts || {});
      setStartedMs(data?.startedAt?.toMillis?.() || 0);
    }, (err) => { console.error('Hitungan opname gagal dibaca:', err); setFailed(true); setRemote((r) => r || {}); });
  }, [on]);

  const flush = useCallback(async () => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    const batch = pending.current, ids = Object.keys(batch);
    if (!ids.length) return;
    pending.current = {};
    try {
      await setDoc(ref(), { counts: Object.fromEntries(ids.map((id) => [id, batch[id] ?? deleteField()])), updatedAt: Timestamp.now() }, { merge: true });
      setFailed(false);
      // Hapus salinan lokal hanya kalau belum diketik lagi sesudahnya
      setLocal((l) => Object.fromEntries(Object.entries(l).filter(([id, c]) => !ids.includes(id) || c !== batch[id])));
    } catch (err) {
      console.error('Hitungan opname gagal disimpan:', err);
      pending.current = { ...batch, ...pending.current };
      setFailed(true);
    }
  }, []);

  const put = useCallback((changes: Record<string, Count | null>) => {
    setLocal((l) => ({ ...l, ...changes }));
    pending.current = { ...pending.current, ...changes };
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { void flush(); }, WAIT);
  }, [flush]);

  useEffect(() => {
    const hide = () => { if (document.visibilityState === 'hidden') void flush(); };
    document.addEventListener('visibilitychange', hide);
    return () => { document.removeEventListener('visibilitychange', hide); void flush(); };
  }, [flush]);

  const counts = useMemo(() => {
    const out = { ...(remote || {}) };
    for (const [id, c] of Object.entries(local)) { if (c) out[id] = c; else delete out[id]; }
    return out;
  }, [remote, local]);

  // Hitungan dari versi lama (tersimpan di peramban ini) dipindahkan sekali. Yang sudah ada di database tidak ditimpa.
  const moved = useRef(false);
  const [movedCount, setMovedCount] = useState(0);
  useEffect(() => {
    if (!on || !remote || failed || moved.current) return;
    moved.current = true;
    try {
      const old = JSON.parse(localStorage.getItem(OLD_KEY) || '{}') as Record<string, string>;
      const add = Object.fromEntries(Object.entries(old).filter(([id, v]) => v !== '' && Number.isFinite(Number(v)) && !remote[id]).map(([id, v]): [string, Count] => [id, { n: Number(v) }]));
      if (Object.keys(add).length) { put(add); setMovedCount(Object.keys(add).length); }
      localStorage.removeItem(OLD_KEY);
    } catch { /* peramban memblokir penyimpanan: tidak ada yang dipindahkan */ }
  }, [on, remote, failed, put]);

  useEffect(() => {
    if (!on || !remote || startedMs || !Object.keys(counts).length) return;
    setStartedMs(Date.now());
    setDoc(ref(), { startedAt: Timestamp.now() }, { merge: true }).catch(() => { /* hanya keterangan */ });
  }, [on, remote, startedMs, counts]);

  const clear = useCallback(async (ids: string[]) => {
    put(Object.fromEntries(ids.map((id) => [id, null])));
    await flush();
    setStartedMs(0);
    setMovedCount(0);
    await setDoc(ref(), { startedAt: deleteField() }, { merge: true }).catch(() => { /* hanya keterangan */ });
  }, [put, flush]);

  const state: SaveState = failed ? 'error' : !remote ? 'loading' : Object.keys(local).length ? 'saving' : 'saved';
  return { counts, put, clear, flush, state, startedMs, movedCount };
};
