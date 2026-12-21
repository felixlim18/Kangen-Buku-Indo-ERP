// Data menu Laporan. Diambil sekali lewat cache sesi (sama dengan Stok & Value), tombol Muat ulang mengambil yang terbaru.
import { useCallback, useEffect, useRef, useState } from 'react';
import { doc, onSnapshot, setDoc } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { cachedCollection } from '../../lib/collection-fetch';
import { invalidateCollections } from '../../lib/firestore-cache';
import type { SalesOrder } from '../../types';

export const SALES_COLLECTIONS = ['salesOrders', 'purchaseOrders', 'categories', 'adsPurchases', 'ongkosKirim'] as const;
export const MONEY_COLLECTIONS = ['journalEntries', 'coa'] as const;
export const STOCK_COLLECTIONS = ['catalog', 'inventory', 'inventoryLedger', 'damagedStock'] as const;
type Name = typeof SALES_COLLECTIONS[number] | typeof MONEY_COLLECTIONS[number] | typeof STOCK_COLLECTIONS[number];

export interface ReportData {
  salesOrders: SalesOrder[];
  purchaseOrders: any[];
  categories: any[];
  adsPurchases: any[];
  ongkosKirim: any[];
  journalEntries: any[];
  coa: any[];
  catalog: any[];
  inventory: any[];
  inventoryLedger: any[];
  damagedStock: any[];
}
const EMPTY: ReportData = Object.freeze({
  salesOrders: [], purchaseOrders: [], categories: [], adsPurchases: [], ongkosKirim: [], journalEntries: [], coa: [],
  catalog: [], inventory: [], inventoryLedger: [], damagedStock: [],
}) as ReportData;

export type LoadState = 'loading' | 'ready' | 'error';

/** `groups` = koleksi yang dibutuhkan tab yang terbuka; yang sudah dimuat tidak diambil lagi */
export const useReportData = (groups: readonly (readonly Name[])[]) => {
  const [data, setData] = useState<ReportData>(EMPTY);
  const [state, setState] = useState<LoadState>('loading');
  const [busy, setBusy] = useState(false);
  const [at, setAt] = useState(0);
  const have = useRef(new Set<Name>());
  const want = groups.flat();
  const key = want.join(',');

  const load = useCallback(async (names: Name[], force: boolean) => {
    if (!names.length) { setState('ready'); return true; }
    if (force) { setBusy(true); invalidateCollections(...names); } else setState((s) => (s === 'ready' && names.every((n) => have.current.has(n)) ? s : 'loading'));
    try {
      const lists = await Promise.all(names.map((n) => cachedCollection(n)));
      setData((d) => {
        const next = { ...d } as any;
        names.forEach((n, i) => { next[n] = lists[i]; have.current.add(n); });
        return next;
      });
      setAt(Date.now());
      setState('ready');
      return true;
    } catch (e) {
      console.error('Laporan: data gagal dimuat', e);
      setState((s) => (s === 'ready' && !force ? s : have.current.size ? 'ready' : 'error'));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => { void load(want.filter((n) => !have.current.has(n)), false); }, [key, load]); // eslint-disable-line react-hooks/exhaustive-deps
  const refresh = useCallback(() => load([...new Set([...have.current, ...want])], true), [key, load]); // eslint-disable-line react-hooks/exhaustive-deps
  const ready = state === 'ready' && want.every((n) => have.current.has(n));
  return { data, state: ready ? 'ready' : state === 'error' ? 'error' : 'loading' as LoadState, busy, at, refresh };
};

/** Nama channel dan sumber order dari Pengaturan (categories config_channel_ / config_type_) */
export const configNames = (categories: any[]) => {
  const pick = (prefix: string) => [...new Set(categories.filter((c) => String(c.id).startsWith(prefix) && c.name && !c.hidden).map((c) => String(c.name).trim()))];
  return { channels: pick('config_channel_'), sources: pick('config_type_') };
};

// ===== Target bulanan: settings/laporanTarget { months: { 'YYYY-MM': sen } } =====
export const useTargets = () => {
  const [targets, setTargets] = useState<Record<string, number>>({});
  useEffect(() => onSnapshot(doc(db, 'settings', 'laporanTarget'), (s) => setTargets((s.data()?.months as Record<string, number>) || {}), () => setTargets({})), []);
  const save = useCallback((month: string, cents: number) => setDoc(doc(db, 'settings', 'laporanTarget'), { months: { [month]: cents } }, { merge: true }), []);
  return { targets, save };
};
