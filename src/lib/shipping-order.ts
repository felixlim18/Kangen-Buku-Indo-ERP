// Urutan pengiriman: per kurir (dari nomor resi), lalu per platform. Dipindah dari BulkProcessModal.tsx supaya
// daftar Dikemas di Sales Orders memakai urutan yang sama dengan jendela Proses Massal.
import type { SalesOrder } from '../types';
import { sanitizeResiNumber } from './sales-logistics-utils';

/**
 * Resolve display and sorting platform cleanly:
 * Handles orders where platformOrder is '-' or missing but platformChannel has the marketplace name (e.g. Shopee).
 */
export const getResolvedPlatform = (order?: Partial<SalesOrder> | null): string => {
  if (!order) return '-';
  const p = (order.platformOrder || '').trim();
  const c = (order.platformChannel || '').trim();
  if (p && p !== '-' && p.toLowerCase() !== 'null' && p.toLowerCase() !== 'undefined') return p;
  if (c && c !== '-' && c.toLowerCase() !== 'null' && c.toLowerCase() !== 'undefined') return c;
  return '-';
};

/**
 * Default platform order score:
 * 1. '-'
 * 2. Shopee
 * 3. IopenMall
 * 3.5 FamiStore
 * 4. 7-Eleven
 * 5. Family Mart
 * 6. Post Office
 * 999. Others
 */
export const getDefaultPlatformScore = (platform?: string): number => {
  const p = (platform || '').trim().toLowerCase();
  if (!p || p === '-') return 1;
  if (p.includes('shopee')) return 2;
  if (p.includes('iopenmall')) return 3;
  if (p.replace(/[\s\-_.]+/g, '') === 'famistore') return 3.5;
  if (p.includes('7-eleven') || p.includes('7-11') || p === 'seven') return 4;
  if (p.includes('family')) return 5;
  if (p.includes('post') || p.includes('pos')) return 6;
  return 999;
};

/**
 * Detect courier type from tracking number and fallback logistics
 */
export const detectCourierType = (resiRaw?: string | null, order?: SalesOrder): 'spx' | '7-11' | 'familymart' | 'hilife' | 'post' | 'unknown' => {
  const clean = sanitizeResiNumber(resiRaw);
  if (!clean) return 'unknown';

  // 1. Shopee Express: Diawali "TW" atau "SPX"
  if (/^TW/i.test(clean) || /^SPX/i.test(clean)) {
    return 'spx';
  }

  // 2. Post Office: 14 digit angka murni atau diawali "PO" / "POST"
  if (/^\d{14}$/.test(clean) || /^POST?/i.test(clean)) {
    return 'post';
  }

  // 3. 7-Eleven: 1 huruf diikuti 11 digit angka (contoh: E85208963980, E0606...)
  if (/^[A-Z]\d{11}$/i.test(clean)) {
    return '7-11';
  }

  // 4. Hi-Life: diawali "6MSC" atau digit diikuti huruf kapital
  if (/^6MSC/i.test(clean) || (/^\d/.test(clean) && /[A-Z]/i.test(clean))) {
    return 'hilife';
  }

  // 5. FamilyMart: 11 digit angka murni, diawali FM, atau murni digit angka
  if (/^\d{11}$/.test(clean) || /^\d+$/.test(clean) || /^FM/i.test(clean)) {
    return 'familymart';
  }

  // Fallback to order logistics if available
  const logistics = (order?.pickupLogistics || '').toLowerCase();
  if (logistics.includes('shopee') || logistics.includes('spx')) return 'spx';
  if (logistics.includes('7-11') || logistics.includes('7-eleven') || logistics.includes('seven')) return '7-11';
  if (logistics.includes('family')) return 'familymart';
  if (logistics.includes('hi-life') || logistics.includes('hilife')) return 'hilife';
  if (logistics.includes('post') || logistics.includes('pos')) return 'post';

  return 'unknown';
};

/**
 * Score calculation for "Urutkan Pengiriman":
 * 1) Nomor Resi Shopee Xpress (Platform: Shopee) -> 100
 * 2) Nomor Resi 7-Eleven:
 *    - Platform: Shopee -> 200
 *    - Platform: IopenMall -> 210
 *    - Platform: Lainnya -> 220
 * 3) Nomor Resi Family Mart:
 *    - Platform: Shopee -> 300
 *    - Platform: Family Mart -> 310
 *    - Platform: Lainnya -> 320
 * 4) Nomor Resi Hi-Life:
 *    - Platform: Shopee -> 400
 *    - Platform: Lainnya -> 410
 * 5) Nomor Resi Post Office:
 *    - Platform: Post Office -> 500
 *    - Platform: Lainnya -> 510
 * 6) Resi Lainnya / Unknown -> 600
 * 7) Tanpa Nomor Resi (Kosong) -> 1000 + default platform score
 */
export const getShippingPriorityScore = (resi: string, order?: SalesOrder): number => {
  const cleanResi = sanitizeResiNumber(resi);
  const resolvedPlatform = getResolvedPlatform(order);
  const p = resolvedPlatform.trim().toLowerCase();

  if (!cleanResi) {
    return 1000 + getDefaultPlatformScore(resolvedPlatform);
  }

  const courier = detectCourierType(cleanResi, order);

  // 1) Shopee Xpress (Shopee)
  if (courier === 'spx' && p.includes('shopee')) {
    return 100;
  }

  // 2) 7-Eleven
  if (courier === '7-11') {
    if (p.includes('shopee')) return 200;
    if (p.includes('iopenmall')) return 210;
    return 220;
  }

  // 3) Family Mart
  if (courier === 'familymart') {
    if (p.includes('shopee')) return 300;
    if (p.includes('family')) return 310;
    return 320;
  }

  // 4) Hi-Life
  if (courier === 'hilife') {
    if (p.includes('shopee')) return 400;
    return 410;
  }

  // 5) Post Office
  if (courier === 'post') {
    if (p.includes('post') || p.includes('pos')) return 500;
    return 510;
  }

  // 6) Resi Lainnya yang memiliki resi tetapi tidak cocok kriteria spesifik
  return 600;
};
