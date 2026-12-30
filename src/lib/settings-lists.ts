// Daftar pilihan di Pengaturan (sumber orderan, platform, pengiriman, ...) dan aturan mengubahnya.
// Modul ini murni (tanpa Firebase dan React): scripts/test-settings-lists.ts.
import type { SalesOrder } from '../types';
import { isMarketplaceOrder, isResellerOrder } from './order-detail';

export type ListId = 'channel' | 'marketplace' | 'platform' | 'logistik' | 'campaign' | 'belanja';
export type OrderKind = 'Direct Order' | 'Marketplace' | 'Reseller';
export type Currency = 'IDR' | 'NTD' | 'USD';

export interface ListItem {
  id: string;
  name: string;
  color?: string;
  position?: number;
  /** Tidak bisa dipilih lagi di form, tapi order lama dan laporannya tetap memakai nama ini */
  hidden?: boolean;
  createdAt?: any;
  orderCategory?: OrderKind;
  isCod?: boolean;
  isTransfer?: boolean;
  /** Platform order: biaya per order (NT$), dipakai kalau `feeOn` */
  adminFee?: number;
  /** Saklar Biaya platform. Baca lewat feeIsOn: data lama belum punya kolom ini */
  feeOn?: boolean;
  /** Opsi pengiriman: nama platform yang boleh memakainya; kosong = semua */
  platforms?: string[];
  currency?: Currency;
}

export interface ListDef {
  title: string;
  about: string;
  addLabel: string;
  one: string;
  unit: 'order' | 'PO';
  /** Awalan ID dokumen di `categories`; platform belanja punya koleksi sendiri */
  prefix: string;
  /** Kolom di salesOrders yang menyimpan nama item ini */
  field?: 'platformChannel' | 'platformOrder' | 'pickupLogistics' | 'orderType';
}

export const LISTS: Record<ListId, ListDef> = {
  channel: { title: 'Sumber orderan', about: 'Dari mana pembeli memesan. Dipakai di form order dan Laporan.', addLabel: 'Tambah sumber', one: 'sumber orderan', unit: 'order', prefix: 'config_channel_', field: 'platformChannel' },
  marketplace: { title: 'Marketplace', about: 'Pilihan platform di form order saat jenisnya Marketplace.', addLabel: 'Tambah marketplace', one: 'marketplace', unit: 'order', prefix: 'config_marketplace_', field: 'platformOrder' },
  platform: { title: 'Platform order', about: 'Tempat order dibuat, dengan cara bayar yang boleh dipilih.', addLabel: 'Tambah platform', one: 'platform order', unit: 'order', prefix: 'config_platform_', field: 'platformOrder' },
  logistik: { title: 'Opsi pengiriman', about: 'Kurir dan toko ambil, dengan platform yang boleh memakainya.', addLabel: 'Tambah pengiriman', one: 'opsi pengiriman', unit: 'order', prefix: 'config_logistik_', field: 'pickupLogistics' },
  campaign: { title: 'Sumber campaign', about: 'Dipakai bersama oleh form order dan Iklan.', addLabel: 'Tambah campaign', one: 'sumber campaign', unit: 'order', prefix: 'config_type_', field: 'orderType' },
  belanja: { title: 'Platform belanja', about: 'Tempat membeli stok di Purchase Order, dengan mata uangnya.', addLabel: 'Tambah platform belanja', one: 'platform belanja', unit: 'PO', prefix: '' },
};
export const LIST_IDS = Object.keys(LISTS) as ListId[];

export const COLORS: [string, string][] = [
  ['Biru', '#3B82F6'], ['Hijau', '#22C55E'], ['Zamrud', '#10B981'], ['Kuning', '#F59E0B'], ['Jingga', '#F97316'], ['Merah', '#EF4444'],
  ['Merah muda', '#EC4899'], ['Ungu', '#8B5CF6'], ['Nila', '#6366F1'], ['Biru muda', '#06B6D4'], ['Toska', '#14B8A6'], ['Abu-abu', '#64748B'], ['Gelap', '#1E293B'],
];

const key = (s?: string) => (s || '').trim().toLowerCase();
export const sameName = (a?: string, b?: string) => key(a) === key(b);

export const byPosition = (a: ListItem, b: ListItem) =>
  (a.position ?? 999999) - (b.position ?? 999999) || (a.createdAt?.seconds || 0) - (b.createdAt?.seconds || 0);

/** Yang boleh dipilih di form. */
export const visibleItems = <T = any>(items: T[]): T[] => items.filter((x) => !(x as { hidden?: boolean }).hidden);

/** Jenis order sebuah sumber; data lama tanpa jenis ditebak dari namanya, sama seperti form order. */
export const channelKind = (item: ListItem): OrderKind => {
  if (item.orderCategory) return item.orderCategory;
  if (/shopee|tokopedia|tiktok|lazada|bukalapak|blibli/i.test(item.name)) return 'Marketplace';
  return /reseller/i.test(item.name) ? 'Reseller' : 'Direct Order';
};

export const orderKind = (o: SalesOrder): OrderKind =>
  isMarketplaceOrder(o) ? 'Marketplace' : isResellerOrder(o) ? 'Reseller' : 'Direct Order';

export type Lists = Record<ListId, ListItem[]>;

/**
 * Sumber orderan dengan nama sama (Shopee untuk Marketplace dan untuk Direct Order) dibedakan dari jenis ordernya.
 * Jenis yang tidak punya item sendiri ikut item pertama, supaya tiap order punya tepat satu pemilik.
 */
export const twinsOf = (list: ListId, item: ListItem, lists: Lists): ListItem[] =>
  list === 'channel' ? lists.channel.filter((x) => sameName(x.name, item.name)) : [item];

/** Nama yang sama dipakai di Platform order dan Marketplace; keduanya tersimpan di platformOrder. */
export const sharesPlatformName = (list: ListId, item: ListItem, lists: Lists): boolean =>
  list === 'platform' ? lists.marketplace.some((x) => sameName(x.name, item.name))
    : list === 'marketplace' ? lists.platform.some((x) => sameName(x.name, item.name)) : false;

/** Apakah order ini memakai `item`. `order` sudah pasti bernama sama di kolomnya. */
export const ownsOrder = (list: ListId, item: ListItem, lists: Lists, order: SalesOrder): boolean => {
  if (sharesPlatformName(list, item, lists)) return isMarketplaceOrder(order) === (list === 'marketplace');
  const twins = twinsOf(list, item, lists);
  if (twins.length < 2) return true;
  const kind = orderKind(order);
  return (twins.find((t) => channelKind(t) === kind) || twins[0]).id === item.id;
};

/** Nama baku sebuah platform. */
export const normalizePlatform = (name: string): string => {
  if (!name) return '7-Eleven';
  const lower = name.toLowerCase();
  if (lower.includes('7-eleven') || lower.includes('711')) return '7-Eleven';
  if (lower.includes('family')) return 'FamilyMart';
  if (lower.includes('post') || lower.includes('pos') || lower.includes('郵局')) return 'Post Office';
  if (lower.includes('iopen')) return 'IopenMall';
  if (lower.includes('shopee')) return 'Shopee';
  return name;
};

/** Biaya platform terisi otomatis di SO baru? Data lama tanpa saklar: hanya iOPEN yang dulu memakai biayanya. */
export const feeIsOn = (x: Pick<ListItem, 'name' | 'adminFee' | 'feeOn'>): boolean => x.feeOn ?? (normalizePlatform(x.name) === 'IopenMall' && !!x.adminFee);

/** Nama yang dikenali bagian lain dari ERP. Kalau diganti, bagian itu tidak lagi mengenali ordernya. */
const KNOWN: Partial<Record<ListId, Record<string, string>>> = {
  channel: { shopee: 'Tarik Shopee', line: 'CS AI' },
  marketplace: { shopee: 'riwayat order marketplace', tokopedia: 'riwayat order marketplace', 'tiktok shop': 'riwayat order marketplace', lazada: 'riwayat order marketplace' },
  platform: { iopenmall: 'biaya iOPEN dan cetak resi', '7-eleven': 'cetak resi', familymart: 'cetak resi', 'post office': 'cetak resi', shopee: 'cetak resi', famistore: 'cetak resi' },
  logistik: { '7-eleven': 'Auto Order iOPEN dan cek resi', familymart: 'cek resi', 'post office': 'rekening dan cek resi', 'shopee xpress': 'cek resi', 'hi-life': 'cek resi' },
};
export const knownBy = (list: ListId, name: string): string | null => KNOWN[list]?.[key(name)] || null;

/** Cloud Function mengirim pembelian ke Meta untuk order yang campaign-nya BARU menjadi nama ini. */
const META_ADS = 'Meta Ads';
export const isNameLocked = (list: ListId, name: string) => list === 'campaign' && name.trim() === META_ADS;

/** Alasan item tidak bisa disimpan; null = boleh. `before` kosong untuk item baru, `used` kosong kalau belum diketahui. */
export const itemProblem = (list: ListId, before: ListItem | null, after: ListItem, siblings: ListItem[], used?: number): string | null => {
  const name = after.name.trim();
  if (!name) return 'Isi namanya dulu.';
  const renamed = !before || before.name.trim() !== name;
  // Nama dobel yang sudah ada dari dulu tetap bisa diubah warnanya atau jenisnya
  if (renamed && !(before && sameName(before.name, name)) && siblings.some((x) => x.id !== after.id && sameName(x.name, name))) return 'Nama ini sudah ada di daftar.';
  if (before && renamed && isNameLocked(list, before.name)) return 'Nama Meta Ads dipakai untuk melaporkan pembelian ke Meta, jadi tidak bisa diganti.';
  if (before && renamed && isNameLocked(list, name)) return 'Order lama akan ikut terkirim ke Meta. Tambahkan Meta Ads sebagai campaign baru.';
  if (before && list === 'belanja' && before.currency !== after.currency && used !== 0) return 'Mata uang tidak bisa diubah setelah dipakai di PO.';
  return null;
};

/** Isi dokumen yang ditulis untuk satu item: hanya kolom yang berlaku di daftarnya. */
export const itemFields = (list: ListId, x: ListItem): Record<string, unknown> => ({
  name: x.name.trim(),
  color: x.color || COLORS[0][1],
  ...(list === 'channel' ? { orderCategory: channelKind(x) } : {}),
  ...(list === 'platform' ? { isCod: x.isCod !== false, isTransfer: x.isTransfer !== false, adminFee: x.adminFee || 0, feeOn: feeIsOn(x) } : {}),
  ...(list === 'logistik' ? { platforms: x.platforms || [] } : {}),
  ...(list === 'belanja' ? { currency: x.currency || 'IDR' } : {}),
});

/** Bagian Pengaturan yang langsung dibuka saat datang dari tab lain (tombol Manage di Sales Orders). Dipakai sekali. */
export const settingsNav: { open?: ListId } = {};
