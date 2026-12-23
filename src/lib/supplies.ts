// Perlengkapan: stok, isi paket per order, dan perkiraan habis. Tidak menyentuh Firestore (pencatatannya di supplies-posting.ts).
import type { SalesOrder } from '../types';
import { sentItems } from './report';

/** Batas pengingat kalau belum pernah diatur */
export const DEFAULT_MIN = 30;
export interface Supply {
  id: string; name: string; categoryId: string; category: string;
  qty: number;
  /** NT$ per buah (bukan sen, sama dengan data lama) */
  avg: number;
  min: number;
  low: boolean;
}
export const minOf = (d: any): number => (typeof d?.minQty === 'number' && d.minQty >= 0 ? d.minQty : DEFAULT_MIN);
/** Hampir habis: stok sampai di batasnya. Batas 0 = tidak perlu diingatkan. */
export const isLow = (d: any): boolean => { const min = minOf(d); return min > 0 && (Number(d?.qty) || 0) <= min; };
export const supplies = (items: any[], categories: any[]): Supply[] => {
  const cat = new Map(categories.map((c) => [c.id, c.name]));
  return items.map((d) => ({ id: d.id, name: d.name || 'Tanpa nama', categoryId: d.categoryId || '', category: cat.get(d.categoryId) || '', qty: Number(d.qty) || 0, avg: Number(d.avgPrice) || 0, min: minOf(d), low: isLow(d) }))
    .sort((a, b) => a.name.localeCompare(b.name));
};

/** Dua jenis bawaan: barang untuk mengepak, dan yang diberikan ke pembeli */
export const KINDS = [{ name: 'Packing', account: '5220' }, { name: 'Hadiah pelanggan', account: '5310' }];

// ===================================================================== Isi paket
export interface PackRule {
  /** ID barang ke jumlah per order */
  always: Record<string, number>;
  /** Menurut jumlah buku, dari yang paling sedikit. `max` kosong = selebihnya. */
  wraps: { max: number | null; itemId: string }[];
  on: boolean;
  /** Order yang dikirim sebelum ini tidak dipotong, ms */
  since: number;
}
export const WRAP_STEPS: (number | null)[] = [2, 4, null];
export const stepText = (k: number): string => {
  const from = k ? (WRAP_STEPS[k - 1] || 0) + 1 : 1, to = WRAP_STEPS[k];
  return to === null ? `${from} buku atau lebih` : `${from}–${to} buku`;
};
export const isWrap = (name: string): boolean => /bubble|wrap|warp/i.test(name);
/** Usulan sebelum pernah disimpan: hadiah satu-satu, bubble wrap dari yang paling kecil. Belum memotong apa pun. */
export const suggestRule = (items: Supply[]): PackRule => {
  const size = (n: string) => { const m = n.match(/(\d+)\s*[x×*]\s*(\d+)/i); return m ? Number(m[1]) * Number(m[2]) : 0; };
  const wraps = items.filter((i) => isWrap(i.name)).sort((a, b) => size(a.name) - size(b.name));
  return {
    always: Object.fromEntries(items.filter((i) => !isWrap(i.name) && /^(buku|penghapus|pensil)/i.test(i.name)).map((i) => [i.id, 1])),
    wraps: WRAP_STEPS.map((max, k) => ({ max, itemId: wraps[Math.min(k, wraps.length - 1)]?.id || '' })), on: false, since: 0,
  };
};
export const readRule = (d: any): PackRule | null => (d ? {
  always: d.always || {}, wraps: Array.isArray(d.wraps) ? d.wraps : [], on: d.on !== false, since: typeof d.since === 'number' ? d.since : d.since?.seconds ? d.since.seconds * 1000 : 0,
} : null);

/** Buku yang ikut dalam paket, termasuk yang gratis */
export const booksInPack = (o: SalesOrder): number => sentItems(o).reduce((n, it) => n + (Number(it.qty) || 0), 0);
export interface PackUse { itemId: string; qty: number }
export const packUse = (rule: PackRule, books: number): PackUse[] => {
  if (books <= 0) return [];
  const out = new Map<string, number>();
  const add = (id: string, n: number) => { if (id && n > 0) out.set(id, (out.get(id) || 0) + n); };
  Object.entries(rule.always).forEach(([id, n]) => add(id, Number(n) || 0));
  add(rule.wraps.find((w) => w.max === null || books <= w.max)?.itemId || '', 1);
  return [...out].map(([itemId, qty]) => ({ itemId, qty }));
};
/** Biaya satu paket dalam sen */
export const packCents = (rule: PackRule, books: number, items: Supply[]): number =>
  Math.round(packUse(rule, books).reduce((n, u) => n + u.qty * (items.find((i) => i.id === u.itemId)?.avg || 0), 0) * 100);

export interface UsedLine { itemId: string; name: string; qty: number; cents: number; account: string }
/** Yang benar-benar dipotong: tidak pernah lebih dari stok, supaya stok dan nilainya tidak minus. */
export const takeFromStock = (use: PackUse[], stock: Map<string, { name: string; qty: number; avg: number; account: string }>): UsedLine[] =>
  use.flatMap((u) => {
    const s = stock.get(u.itemId), qty = Math.min(u.qty, Math.max(0, s?.qty || 0));
    return s && qty > 0 ? [{ itemId: u.itemId, name: s.name, qty, cents: Math.round(qty * s.avg * 100), account: s.account }] : [];
  });

/** Harga rata-rata sesudah stok bertambah `qty` buah seharga total `value` NT$ */
export const avgAfter = (qty: number, avg: number, addQty: number, addValue: number): number => {
  const total = qty + addQty;
  return total > 0 ? Math.max(0, (Math.max(0, qty) * avg + addValue) / total) : avg;
};

// ===================================================================== Perkiraan habis
/** Pemakaian 30 hari dari order yang dikirim, menurut isi paket */
export const monthlyUse = (rule: PackRule | null, shipped: SalesOrder[], days: number): Map<string, number> => {
  const out = new Map<string, number>();
  if (!rule || days <= 0) return out;
  for (const o of shipped) for (const u of packUse(rule, booksInPack(o))) out.set(u.itemId, (out.get(u.itemId) || 0) + u.qty);
  for (const [k, n] of out) out.set(k, (n * 30) / days);
  return out;
};
export const enoughText = (qty: number, perMonth: number | undefined): string => {
  if (!perMonth) return '';
  if (qty <= 0) return 'Habis';
  const months = qty / perMonth, weeks = Math.round(months * 4.3);
  if (weeks < 1) return 'Kurang dari seminggu';
  return months < 1 ? `Sekitar ${weeks} minggu` : months > 12 ? 'Lebih dari setahun' : `Sekitar ${months.toFixed(1).replace('.', ',').replace(',0', '')} bulan`;
};

// ===================================================================== Pembelian dan riwayat
export interface SupplyOrder { id: string; docNo: string; name: string; qty: number; left: number; cents: number; day: string; raw: any }
const secs = (v: any): number => (v?.seconds ? v.seconds * 1000 : v ? new Date(v).getTime() || 0 : 0);
export const waitingPurchases = (purchases: any[]): SupplyOrder[] => purchases
  .filter((p) => p.status === 'Pending' || p.status === 'Diterima Sebagian')
  .map((p) => { const left = (p.qty || 0) - (p.qtyReceived || 0); return { id: p.id, docNo: p.docNo || '', name: p.itemName || '', qty: p.qty || 0, left, cents: Math.round(left * (p.pricePerUnitNTD || 0) * 100), day: dayOf(p.date), raw: p }; })
  .sort((a, b) => a.day.localeCompare(b.day));
export const dayOf = (v: any): string => { const ms = secs(v); if (!ms) return ''; const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export const isFor = (p: any, item: { id: string; name: string; categoryId: string }): boolean => p.itemId === item.id || (p.itemName === item.name && p.categoryId === item.categoryId);

export interface HistoryRow { key: string; text: string; day: string; note: string; delta: number; purchase?: any }
/** Riwayat satu barang, terbaru di atas. Pemakaian digabung per hari. */
export const historyOf = (item: Supply, purchases: any[], journals: any[]): HistoryRow[] => {
  const rows: HistoryRow[] = [], used = new Map<string, { qty: number; codes: string[] }>();
  for (const p of purchases) {
    if (!isFor(p, item)) continue;
    const got = Array.isArray(p.receipts) ? p.receipts : [];
    if (!got.length) rows.push({ key: p.id, text: p.status === 'Pending' ? 'Dipesan, belum datang' : 'Beli', day: dayOf(p.date), note: p.docNo || '', delta: p.status === 'Pending' ? 0 : p.qtyReceived || p.qty || 0, purchase: p });
    got.forEach((r: any, k: number) => rows.push({ key: `${p.id}-${k}`, text: 'Beli', day: dayOf(r.date), note: p.docNo || '', delta: r.qty || 0, ...(k === got.length - 1 ? { purchase: p } : {}) }));
  }
  for (const j of journals) {
    const day = dayOf(j.date), line = (j.supplyLines || []).filter((l: any) => l.itemId === item.id);
    if (j.refType === 'supplies_used') {
      const qty = line.reduce((n: number, l: any) => n + l.qty, 0);
      if (!qty) continue;
      const u = used.get(day) || { qty: 0, codes: [] };
      u.qty += qty; if (j.orderCode) u.codes.push(j.orderCode); used.set(day, u);
    } else if (j.refType === 'supplies_count') {
      line.forEach((l: any) => rows.push({ key: `${j.id}-${l.itemId}`, text: 'Hitung stok', day, note: l.qty < 0 ? 'yang ada lebih sedikit' : 'yang ada lebih banyak', delta: l.qty }));
    } else if (j.refId === item.id && /^Penyesuaian/.test(j.description || '')) {
      const m = String(j.description).match(/Sebanyak\s+(-?[\d.]+)/);
      rows.push({ key: j.id, text: 'Hitung stok', day, note: 'dicatat sebelum halaman baru', delta: m ? -Number(m[1]) : 0 });
    }
  }
  for (const [day, u] of used) rows.push({ key: `pakai-${day}`, text: `Dipakai ${u.codes.length} order`, day, note: u.codes.length <= 3 ? u.codes.join(', ') : `${u.codes.slice(0, 2).join(', ')}, dan ${u.codes.length - 2} lagi`, delta: -u.qty });
  return rows.sort((a, b) => b.day.localeCompare(a.day) || b.key.localeCompare(a.key));
};

/** Selisih hitung stok, dikelompokkan per akun beban. Kurang = beban bertambah (plus), lebih = beban berkurang (minus). */
export const countEffect = (lines: { itemId: string; qty: number; cents: number; account: string }[]): Map<string, number> => {
  const out = new Map<string, number>();
  for (const l of lines) out.set(l.account, (out.get(l.account) || 0) - l.cents);
  return out;
};
