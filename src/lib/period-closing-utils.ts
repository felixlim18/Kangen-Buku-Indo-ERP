import { collection, getDocs, doc, getDoc, setDoc, query, orderBy, limit, Timestamp } from 'firebase/firestore';
import { db } from './firebase';
import { FALLBACK_IDR_PER_NTD } from './exchangeRateConstants';

import { formatDate } from './date-utils';

export interface PeriodClosing {
  id: string; // YYYY-MM
  period: string; // e.g. "Juni 2026"
  status: 'Terbuka' | 'Ditutup';
  totalEntries: number;
  closedAt?: any;
  closedBy?: string;
  fxJournalId?: string;
}

/**
 * Parses any date format (Timestamp, Date, String) into Date object
 */
export function parseToDate(dateInput: any): Date {
  if (!dateInput) return new Date();
  if (dateInput.seconds !== undefined) {
    return new Date(dateInput.seconds * 1000);
  }
  if (dateInput instanceof Date) {
    return dateInput;
  }
  return new Date(dateInput);
}

/**
 * Formats a month and year to Indonesian string (e.g. "Juni 2026")
 */
export function formatPeriodName(yyyyMm: string): string {
  const [year, month] = yyyyMm.split('-');
  const date = new Date(parseInt(year), parseInt(month) - 1, 1);
  return date.toLocaleDateString('id-ID', { year: 'numeric', month: 'long' });
}

/**
 * Returns YYYY-MM string for a given date
 */
export function getYearMonth(dateInput: any): string {
  const dateObj = parseToDate(dateInput);
  if (isNaN(dateObj.getTime())) return '';
  const yyyy = dateObj.getFullYear();
  const mm = String(dateObj.getMonth() + 1).padStart(2, '0');
  return `${yyyy}-${mm}`;
}

/**
 * Checks if a given transaction date falls in a closed period
 */
export function isPeriodClosed(dateInput: any, closedPeriods: string[]): boolean {
  if (!dateInput) return false;
  const periodId = getYearMonth(dateInput);
  return closedPeriods.includes(periodId);
}

/**
 * Adjusts an auto-generated journal entry payload if the target period is closed
 */
export function adjustJournalPayloadIfPeriodClosed(payload: any, closedPeriods: string[]): any {
  if (!payload || !payload.date) return payload;
  const periodId = getYearMonth(payload.date);
  
  if (closedPeriods.includes(periodId)) {
    const originalDate = parseToDate(payload.date);
    const dateStr = formatDate(originalDate);
    
    // Modify description and post today (current open period)
    const adjustedDescription = `${payload.description || ''} (tertunda dari periode tertutup ${dateStr})`;
    return {
      ...payload,
      date: Timestamp.now(),
      description: adjustedDescription
    };
  }
  
  return payload;
}

/**
 * Kurs resmi bulan tertentu (Rp per 1 NT$) dari koleksi `fxRates` (doc id "YYYY-MM").
 * Mengembalikan null kalau dokumen bulan itu belum ada / tidak valid - pemanggil yang
 * menentukan fallback-nya. Tidak fetch API: transaksi bertanggal lampau harus memakai
 * kurs bulannya sendiri, bukan kurs hari ini.
 */
export async function getMonthlyRateIdrPerNtd(dateInput: any): Promise<number | null> {
  try {
    // String "YYYY-MM-DD" diambil apa adanya supaya tidak bergeser bulan karena zona waktu.
    const monthKey = typeof dateInput === 'string' && /^\d{4}-\d{2}/.test(dateInput)
      ? dateInput.slice(0, 7)
      : getYearMonth(dateInput);
    const snap = await getDoc(doc(db, 'fxRates', monthKey));
    const rate = snap.exists() ? snap.data().rateIdrPerNtd : null;
    return typeof rate === 'number' && rate > 0 ? rate : null;
  } catch (err) {
    console.error('Failed to read monthly exchange rate:', err);
    return null;
  }
}

/**
 * Kurs resmi bulanan (IDR per 1 NTD), disimpan di koleksi `fxRates` dengan doc id
 * "YYYY-MM". Kalau dokumen bulan berjalan sudah ada, dipakai langsung (tidak fetch API
 * lagi - rate konsisten sepanjang bulan, sesuai kebutuhan "auto-update bulanan").
 * Kalau belum ada, fetch live API lalu simpan sebagai kurs resmi bulan ini.
 * Kalau fetch gagal, pakai dokumen bulan terakhir yang tersedia (stale) sebagai
 * fallback, dan sebagai upaya terakhir pakai FALLBACK_IDR_PER_NTD.
 */
export async function fetchCurrentExchangeRate(): Promise<number> {
  const monthKey = getYearMonth(new Date());
  const monthDocRef = doc(db, 'fxRates', monthKey);

  try {
    const monthSnap = await getDoc(monthDocRef);
    if (monthSnap.exists()) {
      const rate = monthSnap.data().rateIdrPerNtd;
      if (typeof rate === 'number' && rate > 0) return rate;
    }
  } catch (err) {
    console.error('Failed to read cached monthly exchange rate:', err);
  }

  try {
    const res = await fetch('https://api.exchangerate-api.com/v4/latest/TWD');
    if (res.ok) {
      const data = await res.json();
      if (data && data.rates && typeof data.rates.IDR === 'number') {
        const rate = data.rates.IDR;
        setDoc(monthDocRef, { rateIdrPerNtd: rate, updatedAt: Timestamp.now(), source: 'live' }).catch(err =>
          console.error('Failed to cache monthly exchange rate:', err)
        );
        return rate;
      }
    }
  } catch (err) {
    console.error('Failed to fetch exchange rate in period closing:', err);
  }

  try {
    const staleSnap = await getDocs(query(collection(db, 'fxRates'), orderBy('__name__', 'desc'), limit(1)));
    if (!staleSnap.empty) {
      const rate = staleSnap.docs[0].data().rateIdrPerNtd;
      if (typeof rate === 'number' && rate > 0) return rate;
    }
  } catch (err) {
    console.error('Failed to read stale fallback exchange rate:', err);
  }

  return FALLBACK_IDR_PER_NTD;
}
