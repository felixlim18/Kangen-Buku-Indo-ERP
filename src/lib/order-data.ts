// Data pembeli yang wajib ada sebelum order bisa dikemas. Murni: dipakai antrian, layar, form, dan server.
// Tes: scripts/test-split-order.ts dan scripts/test-wrong-ship.ts.
import type { SalesOrder } from '../types';
import { roleOf } from './wrong-ship';

/** 0 + 9 angka, atau nomor luar negeri yang diawali + atau 886. */
export const isValidOrderPhone = (raw: string): boolean => {
  const phone = raw.trim();
  const digits = phone.replace(/\D/g, '');
  if (phone.startsWith('0')) return digits.length === 10;
  return (phone.startsWith('+') || phone.startsWith('886')) && digits.length >= 7 && digits.length <= 15;
};

export interface OrderData {
  buyerType?: SalesOrder['buyerType'];
  customerName?: string;
  customerPlatformName?: string;
  phoneNumber?: string;
  pickupLogistics?: string;
  pickupDetails?: string;
  addressPhotoUrl?: string;
}
/** Data yang masih kosong, urut seperti di form. */
export const missingData = (o: OrderData): string[] => {
  const no = (v?: string) => !(v || '').trim();
  const market = o.buyerType === 'marketplace';
  return [
    !market && no(o.customerName) && 'nama pembeli',
    no(o.customerPlatformName) && 'nama akun',
    !market && !isValidOrderPhone(o.phoneNumber || '') && 'telepon',
    !market && no(o.pickupLogistics) && 'kurir',
    // Alamatnya boleh hanya ada di foto
    !market && no(o.pickupDetails) && !o.addressPhotoUrl && 'toko tujuan',
  ].filter((v): v is string => !!v);
};

/**
 * Order Pending yang datanya harus dilengkapi dulu: tidak bisa dikemas dan tampil di "Perlu dilengkapi".
 * Sisa kirim sebagian ditandai `needsData` sampai disimpan di form. Order dari Salah Kirim (-KU dan -BL) dilihat langsung
 * dari isinya, karena yang disalin dari order Shopee tidak punya nama, telepon, kurir, dan toko.
 */
export const isIncomplete = (o: SalesOrder | null | undefined): boolean => {
  if (!o) return false;
  if (o.needsData !== undefined) return !!o.needsData;
  const role = roleOf(o);
  return (role === 'ku' || role === 'bl') && (!o.status || o.status === 'draft') && missingData(o).length > 0;
};
