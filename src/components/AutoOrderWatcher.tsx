// Pemantau Auto Order iOPEN dan FamiStore: selama ERP terbuka (owner, Chrome dengan extension KBI), SO baru yang
// memenuhi syarat situsnya (iopen-order.ts / famistore-order.ts) dan belum punya Nomor Order langsung dibuatkan
// order, satu per satu. Hasil yang selesai saat ERP tertutup dicatat waktu ERP dibuka lagi, juga kalau saklarnya mati.
// Saklar & batas waktu di settings/iopenAutoOrder (diatur dari tab Sales Orders atau Pengaturan).
import React, { useEffect, useRef, useState } from 'react';
import { collection, doc, onSnapshot, query, where } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { isIopenOrderAvailable, fetchPendingIopenResults, isFamistoreOrderAvailable, fetchPendingFamistoreResults, type IopenOrderResult } from '../lib/auto-ship';
import { OrderBlocked, type AutoOrderSettings, type createAutoOrder } from '../lib/auto-order';
import { famistoreAuto } from '../lib/famistore-auto-order';
import { iopenAuto, IOPEN_AUTO_SETTINGS_DOC, type IopenAutoSettings } from '../lib/iopen-auto-order';

interface WatcherProps {
  name: string;
  settings: AutoOrderSettings | null;
  available: () => boolean;
  fetchPending: () => Promise<{ results: Record<string, IopenOrderResult> }>;
  auto: ReturnType<typeof createAutoOrder>;
}

export const AutoOrderWatchers: React.FC = () => {
  const [settings, setSettings] = useState<IopenAutoSettings | null>(null);
  useEffect(() => onSnapshot(doc(db, 'settings', IOPEN_AUTO_SETTINGS_DOC), (s) => setSettings(s.exists() ? (s.data() as IopenAutoSettings) : null)), []);
  return (
    <div className="fixed bottom-24 md:bottom-4 right-4 z-[60] flex max-w-sm flex-col items-end gap-2">
      <Watcher name="iOPEN" settings={settings} available={isIopenOrderAvailable} fetchPending={fetchPendingIopenResults} auto={iopenAuto} />
      <Watcher name="FamiStore" settings={settings?.famistore || null} available={isFamistoreOrderAvailable} fetchPending={fetchPendingFamistoreResults} auto={famistoreAuto} />
    </div>
  );
};

const Watcher: React.FC<WatcherProps> = ({ name, settings, available, fetchPending, auto }) => {
  const [orders, setOrders] = useState<any[]>([]);
  const [status, setStatus] = useState<string>('');
  const [extReady, setExtReady] = useState(false);
  const queued = useRef(new Set<string>());
  const running = useRef(false);
  const queue = useRef<any[]>([]);

  // Extension menandai <html> sedikit setelah halaman dimuat
  useEffect(() => {
    if (available()) {
      setExtReady(true);
      return;
    }
    const t = setInterval(() => {
      if (available()) {
        setExtReady(true);
        clearInterval(t);
      }
    }, 1000);
    const stop = setTimeout(() => clearInterval(t), 15000);
    return () => {
      clearInterval(t);
      clearTimeout(stop);
    };
  }, []);

  useEffect(() => {
    if (!extReady || !settings?.enabled) return;
    return onSnapshot(query(collection(db, 'salesOrders'), where('status', '==', 'draft')), (snap) =>
      setOrders(snap.docs.map((d) => ({ id: d.id, ...d.data() })))
    );
  }, [extReady, settings?.enabled]);

  // Hasil order yang selesai saat ERP tertutup / timeout: catat ke SO
  useEffect(() => {
    if (!extReady) return;
    fetchPending()
      .then(async ({ results }) => {
        for (const [soId, r] of Object.entries(results)) {
          try {
            await auto.applyResult(soId, r);
          } catch (err) {
            console.warn(`Gagal mencatat hasil Auto Order ${name}`, soId, err);
          }
        }
      })
      .catch((err) => console.warn(`Hasil Auto Order ${name} tidak terbaca:`, err));
  }, [extReady]);

  useEffect(() => {
    if (!extReady || !settings?.enabled) return;
    for (const o of orders) {
      if (queued.current.has(o.id) || !auto.isAutoTarget(o, settings)) continue;
      queued.current.add(o.id);
      queue.current.push(o);
    }
    void pump();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orders, settings, extReady]);

  const pump = async () => {
    if (running.current) return;
    running.current = true;
    try {
      while (queue.current.length) {
        const o = queue.current.shift();
        const code = o.orderCode || o.id;
        setStatus(`${code}: mulai`);
        try {
          const r = await auto.runOrder(o, { trigger: 'auto', onProgress: (t) => setStatus(t) });
          setStatus(r.state === 'done' ? `${code}: order ${name} ${r.orderNo}` : `${code}: ${r.state === 'unknown' ? 'perlu dicek' : 'gagal'} – ${r.error}`);
        } catch (err: any) {
          // Diambil tab/komputer lain atau sudah tidak memenuhi syarat: lewati
          if (!(err instanceof OrderBlocked)) setStatus(`${code}: ${err.message}`);
        }
      }
    } finally {
      running.current = false;
      setTimeout(() => setStatus((s) => (running.current ? s : '')), 15000);
    }
  };

  if (!status) return null;
  return (
    <div
      role="status"
      className="rounded-xl border border-orange-200 bg-white/95 px-3 py-2 text-xs text-neutral-700 shadow-lg dark:border-orange-900 dark:bg-neutral-900/95 dark:text-neutral-200"
    >
      <span className="font-semibold text-orange-600">Auto Order {name}</span> · {status}
    </div>
  );
};
