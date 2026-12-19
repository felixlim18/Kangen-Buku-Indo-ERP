// Tanggal kejadian order (dipesan, dikemas, dikirim, selesai, return, cancel) dan tanggal kirim permintaan pembeli.
// Dipindah dari SalesTab.tsx supaya aturan antrian (sales-queue.ts) bisa memakainya dan diuji tanpa React.
import type { SalesOrder } from '../types';

export const getOrderDateMs = (order: SalesOrder): number => {
  if (order.orderDate) {
    if (typeof order.orderDate.seconds === 'number') {
      return order.orderDate.seconds * 1000;
    }
    if (order.orderDate instanceof Date) {
      return order.orderDate.getTime();
    }
    if (typeof order.orderDate === 'number') {
      return order.orderDate;
    }
    if (typeof order.orderDate === 'string') {
      const parsed = new Date(order.orderDate).getTime();
      if (!isNaN(parsed)) return parsed;
    }
  }
  if (order.createdAt?.seconds) {
    return order.createdAt.seconds * 1000;
  }
  return 0;
};

export const getTimestampMs = (val: any): number | null => {
  if (!val) return null;
  if (typeof val.seconds === 'number') return val.seconds * 1000;
  if (val instanceof Date) return val.getTime();
  if (typeof val === 'number') return val;
  if (typeof val === 'string') {
    const parsed = new Date(val).getTime();
    if (!isNaN(parsed)) return parsed;
  }
  if (typeof val.toDate === 'function') return val.toDate().getTime();
  return null;
};

export const getShippedDateMs = (order: SalesOrder): number => {
  const ts = getTimestampMs(order.shippedAt) ||
    getTimestampMs(order.shipment?.arrangedAt) ||
    getTimestampMs(order.shipment?.shippingDate);
  return ts ?? getOrderDateMs(order);
};

export const getCompletedDateMs = (order: SalesOrder): number => {
  const ts = getTimestampMs(order.completedAt);
  return ts ?? getOrderDateMs(order);
};

export const parseShippingDate = (dateStr?: string | null): Date | null => {
  if (!dateStr) return null;
  const clean = dateStr.trim();
  if (!clean) return null;

  // 1. Check YYYY-MM-DD or YYYY/MM/DD
  const ymd = clean.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (ymd) {
    const y = parseInt(ymd[1], 10);
    const m = parseInt(ymd[2], 10) - 1;
    const d = parseInt(ymd[3], 10);
    return new Date(y, m, d, 0, 0, 0, 0);
  }

  // 2. Check DD-MM-YYYY or DD/MM/YYYY
  const dmy = clean.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);
  if (dmy) {
    const d = parseInt(dmy[1], 10);
    const m = parseInt(dmy[2], 10) - 1;
    const y = parseInt(dmy[3], 10);
    return new Date(y, m, d, 0, 0, 0, 0);
  }

  // 3. Fallback standard parsing
  const parsed = new Date(clean);
  if (!isNaN(parsed.getTime())) {
    parsed.setHours(0, 0, 0, 0);
    return parsed;
  }

  return null;
};

export const isShippingDateFuture = (dateStr?: string | null): boolean => {
  const shipDate = parseShippingDate(dateStr);
  if (!shipDate) return false;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return shipDate.getTime() > today.getTime();
};

export const getReturnedDateMs = (order: SalesOrder): number => {
  const ts = getTimestampMs(order.returnedAt);
  return ts ?? getOrderDateMs(order);
};

export const getPackedDateMs = (order: SalesOrder): number => {
  const ts = getTimestampMs(order.packedAt);
  return ts ?? getOrderDateMs(order);
};

export const getCancelledDateMs = (order: SalesOrder): number => {
  const ts = getTimestampMs(order.cancelledAt);
  return ts ?? getOrderDateMs(order);
};

export const isDateInRange = (dateMs: number, startDate: Date | null, endDate: Date | null): boolean => {
  if (!dateMs) return true;
  if (startDate) {
    const startMs = new Date(startDate.getTime()).setHours(0, 0, 0, 0);
    if (dateMs < startMs) return false;
  }
  if (endDate) {
    const endMs = new Date(endDate.getTime()).setHours(23, 59, 59, 999);
    if (dateMs > endMs) return false;
  }
  return true;
};

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

/** "5 Des", atau "5 Des 2025" kalau tahunnya bukan tahun ini. Kosong kalau tanggalnya tidak ada. */
export const shortDate = (ms: number | null | undefined, now: number = Date.now()): string => {
  if (!ms) return '';
  const d = new Date(ms);
  const base = `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]}`;
  return d.getFullYear() === new Date(now).getFullYear() ? base : `${base} ${d.getFullYear()}`;
};

/** Umur dalam hari kalender: order 5 Des dilihat 18 Des = 13 hari, jam berapa pun. */
export const ageDays = (ms: number, now: number = Date.now()): number => {
  if (!ms) return 0;
  const midnight = (t: number) => new Date(t).setHours(0, 0, 0, 0);
  return Math.max(0, Math.round((midnight(now) - midnight(ms)) / 86_400_000));
};
