// Cek pelunasan otomatis sekali sehari. Extension KBI Auto 出貨 (auto-check-bg.js) membuka ERP di tab latar belakang
// dengan ?kbiAutoCheck=<runId>. Di sini: tunggu login, ambil semua piutang yang belum lunas, jalankan antrean Cek pelunasan
// yang sama dengan tombolnya (payment-check-context.tsx), lalu lapor ke extension. Popup gagal dan tombol Ulangi ada di extension.
import React, { useEffect, useRef } from 'react';
import { collection, getDocs } from 'firebase/firestore';
import { useAuth } from './auth-context';
import { isPaymentCheckAvailable } from './auto-ship';
import { db } from './firebase';
import { usePaymentCheck } from './payment-check-context';
import { fromManual, fromOrder, isOpen, isReceivableOrder, SITE, siteOf, type Receivable } from './receivables';

const PARAM = 'kbiAutoCheck';
const LOGIN_WAIT_MS = 60000;
const NO_LOGIN = 'ERP belum login di Chrome ini. Login dulu di tab ERP, lalu tekan Ulangi.';

// Dibaca sekali waktu halaman dimuat, lalu dihapus dari alamat supaya refresh tidak mengulang cek
const runId = (() => {
  const url = new URL(window.location.href), id = url.searchParams.get(PARAM);
  if (id) {
    url.searchParams.delete(PARAM);
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
  }
  return id;
})();

const tell = (type: 'AUTO_CHECK_STARTED' | 'AUTO_CHECK_DONE', data: Record<string, unknown> = {}) =>
  window.postMessage({ source: 'kbi-erp', type, runId, ...data }, '*');

export const AutoPaymentCheck: React.FC = () => {
  const { user, profile, loading } = useAuth();
  const { run, start } = usePaymentCheck();
  const phase = useRef<'wait' | 'load' | 'run' | 'done'>(runId ? 'wait' : 'done');
  const sawRunning = useRef(false);

  const done = (ok: boolean, text: string) => {
    if (phase.current === 'done') return;
    phase.current = 'done';
    tell('AUTO_CHECK_DONE', { ok, text });
  };

  // Belum login di Chrome ini: lapor gagal, halaman login tetap terbuka di tab itu
  useEffect(() => {
    if (phase.current !== 'wait') return;
    const timer = setTimeout(() => { if (phase.current === 'wait') done(false, NO_LOGIN); }, LOGIN_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    if (phase.current !== 'wait' || loading) return;
    if (!user) { done(false, NO_LOGIN); return; }
    if (!profile) return;
    phase.current = 'load';
    (async () => {
      // payment-check dimuat terpisah (sama dengan antreannya), supaya tidak ikut ke bundle utama
      const { SITES } = await import('./payment-check');
      const ready = SITES.filter(isPaymentCheckAvailable);
      if (!ready.length) return done(false, 'Extension KBI Auto 出貨 belum siap di tab ERP. Reload di chrome://extensions, lalu tekan Ulangi.');
      const [orders, manuals] = await Promise.all([getDocs(collection(db, 'salesOrders')), getDocs(collection(db, 'manualReceivables'))]);
      const all: Receivable[] = [
        ...orders.docs.filter((d) => isReceivableOrder(d.data())).map((d) => fromOrder(d.id, d.data())),
        ...manuals.docs.map((d) => fromManual(d.id, d.data())),
      ];
      const list = all.filter((r) => { const s = siteOf(r); return isOpen(r) && s !== null && ready.includes(s); });
      if (!list.length) return done(true, 'Tidak ada piutang yang perlu dicek');
      phase.current = 'run';
      tell('AUTO_CHECK_STARTED', { total: list.length });
      start(list, 'all');
    })().catch((err: any) => done(false, `Cek pelunasan tidak bisa dimulai: ${err?.message || err}`));
  }, [loading, user, profile]);

  // Antrean selesai: lapor hasilnya
  useEffect(() => {
    if (phase.current !== 'run' || !run) return;
    if (run.running) { sawRunning.current = true; return; }
    if (!sawRunning.current) return;
    const { results, cut } = run;
    import('./payment-check').then(({ summaryOf }) => {
      const errors = results.filter((x) => x.state === 'error');
      const summary = summaryOf(results);
      if (!errors.length && cut?.state !== 'error') return done(true, summary);
      const first = errors[0], site = first && siteOf(first.r);
      const detail = first ? `#${first.r.code}${site ? ` (${SITE[site]})` : ''}: ${first.text}` : cut?.text || '';
      done(false, [summary, detail].filter(Boolean).join('. '));
    }).catch((err: any) => done(false, `Hasil cek tidak terbaca: ${err?.message || err}`));
  }, [run]);

  return null;
};
