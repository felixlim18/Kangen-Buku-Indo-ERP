// Antrean Cek pelunasan. Dipasang di App, jadi tetap berjalan waktu user membuka halaman lain. Tampilannya: receivables/CheckBubble.tsx.
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from './auth-context';
import { FALLBACK_IDR_PER_NTD } from './exchangeRateConstants';
import type { CheckResult, Scope } from './payment-check';
import { SITE, siteOf, type Receivable } from './receivables';

export interface CheckRun {
  scope: Scope;
  /** Satu order dari tombol di baris */
  only?: string;
  done: number;
  total: number;
  /** Yang sedang dicek */
  now: Receivable | null;
  running: boolean;
  stopping?: boolean;
  /** `at` = waktu selesai, untuk kabar yang muncul sebentar di samping bubble */
  results: (CheckResult & { at: number })[];
  /** Potongan per pencairan (FamiStore, iOPEN), dicatat sesudah order terakhir. Tidak ada = tidak ada potongan baru. `failed` = platform yang gagal. */
  cut?: { state: 'run' | 'posted' | 'error'; text: string; failed?: CutSite[] };
}
type CutSite = 'famistore' | 'iopen';
const CUTS: Record<CutSite, () => Promise<string>> = {
  famistore: () => import('./famistore-payout').then((m) => m.recordFamiPayouts()),
  iopen: () => import('./iopen-payout').then((m) => m.recordIopenPayouts()),
};
interface CheckApi {
  run: CheckRun | null;
  start: (list: Receivable[], scope: Scope, only?: string) => void;
  /** Cek lagi yang gagal, termasuk potongan per pencairan; hasil lainnya tetap */
  retry: () => void;
  stop: () => void;
  clear: () => void;
}
const Context = createContext<CheckApi | null>(null);
export const usePaymentCheck = (): CheckApi => {
  const api = useContext(Context);
  if (!api) throw new Error('usePaymentCheck perlu PaymentCheckProvider');
  return api;
};

export const PaymentCheckProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, profile } = useAuth();
  const [run, setRun] = useState<CheckRun | null>(null);
  const busy = useRef(false), stopped = useRef(false), gone = useRef(false), latest = useRef({ run, by: '' });
  latest.current = { run, by: profile?.name || user?.displayName || user?.email || '' };

  const go = useCallback(async (list: Receivable[], scope: Scope, only: string | undefined, kept: CheckRun['results'], cutAgain: CutSite[] = []) => {
    if (busy.current || !(list.length || cutAgain.length)) return;
    busy.current = true;
    stopped.current = gone.current = false;
    const cuts = new Set<CutSite>(cutAgain);
    const by = latest.current.by;
    setRun({ scope, only, done: kept.length, total: kept.length + list.length, now: list[0] || null, running: true, results: kept });
    try {
      const [{ checkOrder }, { fetchCurrentExchangeRate }] = await Promise.all([import('./payment-check'), import('./period-closing-utils')]);
      const fx = await fetchCurrentExchangeRate().catch(() => FALLBACK_IDR_PER_NTD);
      // Satu per satu: extension hanya punya satu tab kerja per platform
      for (const r of list) {
        if (stopped.current) break;
        setRun((v) => v && { ...v, now: r });
        const result = await checkOrder(r, by, fx);
        const site = result && result.state !== 'error' ? siteOf(result.r) : null;
        if (site === 'famistore' || site === 'iopen') cuts.add(site);
        setRun((v) => v && { ...v, done: v.done + 1, results: result ? [...v.results, { ...result, at: Date.now() }] : v.results });
      }
      // Potongannya per pencairan, bukan per order: cukup sekali di akhir, juga kalau antreannya dihentikan
      const texts: string[] = [], failed: CutSite[] = [];
      for (const site of cuts) {
        if (gone.current) break;
        setRun((v) => v && { ...v, now: null, cut: { state: 'run', text: `Mencatat potongan ${SITE[site]}` } });
        try {
          const text = await CUTS[site]();
          if (text) texts.push(text);
        } catch (err: any) {
          console.error(`Potongan ${SITE[site]}`, err);
          failed.push(site);
          texts.push(`Potongan ${SITE[site]} belum dicatat. ${err?.message || err}`);
        }
      }
      if (cuts.size) setRun((v) => v && { ...v, cut: texts.length ? { state: failed.length ? 'error' : 'posted', text: texts.join(' · '), failed } : undefined });
    } catch (err: any) {
      console.error('Cek pelunasan berhenti', err);
      setRun((v) => v && { ...v, results: [...v.results, { r: v.now || list[0], state: 'error', text: err?.message || String(err), at: Date.now() }] });
    } finally {
      busy.current = false;
      setRun((v) => v && { ...v, now: null, running: false, stopping: false });
    }
  }, []);

  const start = useCallback((list: Receivable[], scope: Scope, only?: string) => { go(list, scope, only, []); }, [go]);
  const retry = useCallback(() => {
    const v = latest.current.run;
    if (v) go(v.results.filter((x) => x.state === 'error').map((x) => x.r), v.scope, v.only, v.results.filter((x) => x.state !== 'error'), v.cut?.failed);
  }, [go]);
  const stop = useCallback(() => { stopped.current = true; setRun((v) => v && { ...v, stopping: true }); }, []);
  const clear = useCallback(() => { if (!busy.current) setRun(null); }, []);

  // Keluar akun: jangan meneruskan antrean orang sebelumnya
  const uid = user?.uid;
  useEffect(() => () => { stopped.current = gone.current = true; setRun(null); }, [uid]);

  // Memuat ulang atau menutup ERP menghentikan antrean, jadi browser bertanya dulu
  const running = !!run?.running;
  useEffect(() => {
    if (!running) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [running]);

  const api = useMemo(() => ({ run, start, retry, stop, clear }), [run, start, retry, stop, clear]);
  return <Context.Provider value={api}>{children}</Context.Provider>;
};
