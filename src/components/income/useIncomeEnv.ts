// Kurs hari ini dan bulan yang sudah ditutup, untuk jendela Penerimaan Transfer (di tab itu dan di Sales Orders).
import { useEffect, useMemo, useState } from 'react';
import { collection, onSnapshot } from 'firebase/firestore';
import { useAuth } from '../../lib/auth-context';
import { FALLBACK_IDR_PER_NTD } from '../../lib/exchangeRateConstants';
import { db } from '../../lib/firebase';
import { fetchCurrentExchangeRate } from '../../lib/period-closing-utils';
import type { IncomeEnv } from './IncomeWindows';

/** `ready` = kurs sudah dimuat (kalau gagal, kurs cadangan dipakai) */
export const useIncomeEnv = (): IncomeEnv & { ready: boolean } => {
  const { user } = useAuth();
  const [rate, setRate] = useState(FALLBACK_IDR_PER_NTD);
  const [ready, setReady] = useState(false);
  const [closed, setClosed] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    fetchCurrentExchangeRate().then((r) => live && r > 0 && setRate(r)).catch(console.error).finally(() => live && setReady(true));
    const unsub = onSnapshot(collection(db, 'periodClosings'), (s) => setClosed(s.docs.filter((d) => d.data().status === 'Ditutup').map((d) => d.id)), console.error);
    return () => { live = false; unsub(); };
  }, []);
  return useMemo(() => ({ rate, closed, uid: user?.uid || 'anonymous', ready }), [rate, closed, user?.uid, ready]);
};
