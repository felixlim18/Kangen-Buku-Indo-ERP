import { useEffect } from 'react';
import { isTransferResiAvailable } from '../lib/auto-ship';
import { collectTransferResi } from '../lib/transfer-resi-run';

/** Resi yang selesai dibuat extension waktu tab ERP tertutup, dicatat ke SO begitu ERP dibuka lagi. */
export const TransferResiCollector = () => {
  useEffect(() => {
    let tries = 0;
    // Extension menandai halaman sedikit setelah dimuat
    const timer = setInterval(() => {
      if (!isTransferResiAvailable() && ++tries < 15) return;
      clearInterval(timer);
      if (isTransferResiAvailable()) collectTransferResi().catch((err) => console.warn('Hasil resi tidak terbaca:', err));
    }, 1000);
    return () => clearInterval(timer);
  }, []);
  return null;
};
