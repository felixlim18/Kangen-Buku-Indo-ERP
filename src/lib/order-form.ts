// Aturan form Orderan Baru di desktop: apa yang belum lengkap dan ke mana order masuk setelah disimpan.
// Modul ini murni (tanpa Firebase dan React): scripts/test-order-form.ts.
import type { BusinessPartner, SalesOrder } from '../types';
import { isIopenOrderCandidate } from './iopen-order';
import { parseShippingDate, shortDate } from './order-dates';
import { commission, shareBasis } from './partner-commission';
import { buildPendingQueue, isPendingOrder, type GroupKey, type MissingBook, type QueueDeps, type QueueEntry } from './sales-queue';

export type BuyerType = 'langsung' | 'reseller' | 'marketplace';
export type FieldKey = 'customerName' | 'customerPlatformName' | 'phoneNumber' | 'courier' | 'store' | 'books' | 'match';

export interface Problem {
  field: FieldKey;
  /** Di baris bawah: "Lengkapi dulu: nama pembeli" */
  short: string;
  /** Di bawah kolomnya */
  text: string;
  /** Tidak menghalangi Simpan draft */
  draftOk?: boolean;
}

/** 0 + 9 angka, atau nomor luar negeri yang diawali + atau 886. */
export const isValidOrderPhone = (raw: string): boolean => {
  const phone = raw.trim();
  const digits = phone.replace(/\D/g, '');
  if (phone.startsWith('0')) return digits.length === 10;
  return (phone.startsWith('+') || phone.startsWith('886')) && digits.length >= 7 && digits.length <= 15;
};

export interface FormValues {
  buyerType: BuyerType;
  customerName: string;
  customerPlatformName: string;
  phoneNumber: string;
  items: { bookId: string }[];
  /** SO baru dari kirim sebagian: kurir dan tujuannya juga wajib, supaya keluar dari Perlu dilengkapi */
  needsData?: boolean;
  courier?: string;
  store?: string;
  photo?: string;
}

/** Yang harus dibereskan sebelum disimpan, urut seperti di form. Aturannya sama dengan submitOrder di SalesTab. */
export const formProblems = (f: FormValues): Problem[] => {
  const list: Problem[] = [];
  const text = (field: FieldKey, value: string, short: string, empty: string) => {
    if (!value.trim()) list.push({ field, short, text: empty });
    else if (value.trim().length > 100) list.push({ field, short, text: 'Maksimal 100 huruf' });
  };
  const personal = f.buyerType !== 'marketplace';
  if (personal) text('customerName', f.customerName, 'nama pembeli', 'Isi nama penerima paket');
  text('customerPlatformName', f.customerPlatformName, 'nama akun', 'Isi nama akunnya');
  if (personal && !isValidOrderPhone(f.phoneNumber)) {
    list.push({ field: 'phoneNumber', short: 'telepon', text: f.phoneNumber.trim() ? 'Harus 10 angka dan mulai dari 0' : 'Isi nomor teleponnya' });
  }
  if (personal && f.needsData) {
    if (!(f.courier || '').trim()) list.push({ field: 'courier', short: 'kurir', text: 'Pilih kurirnya' });
    if (!(f.store || '').trim() && !f.photo) list.push({ field: 'store', short: 'toko tujuan', text: 'Isi toko atau alamatnya, atau pilih foto alamat' });
  }
  if (!f.items.length) list.push({ field: 'books', short: 'buku', text: 'Tambahkan minimal satu buku' });
  const unmatched = f.items.filter((it) => it.bookId === 'unknown').length;
  if (unmatched) list.push({ field: 'match', short: `${unmatched} buku belum cocok`, text: 'Cocokkan dengan katalog dulu', draftOk: true });
  return list;
};

const orderNo = (v?: string) => String(v || '').replace(/\s+/g, '').toUpperCase();

/** Order lain yang sudah memakai nomor ini (order yang dibatalkan tidak dihitung). */
export const findSameOrderNumber = (orders: SalesOrder[], value: string, editingId?: string): SalesOrder | undefined => {
  const no = orderNo(value);
  return no ? orders.find((o) => o.id !== editingId && o.status !== 'cancelled' && orderNo(o.orderNumber) === no) : undefined;
};

/** Stok yang sudah dijatah untuk order Pending lain (yang siap dikemas dan yang tertahan). */
export const reservedStock = (queue: QueueEntry[], exceptId?: string): Map<string, number> => {
  const taken = new Map<string, number>();
  for (const { order, group } of queue) {
    if (group === 'wait' || order.id === exceptId) continue;
    for (const it of order.items || []) {
      if (it.bookId === 'unknown' || it.markedTertinggal || it.markedRefund) continue;
      taken.set(it.bookId, (taken.get(it.bookId) || 0) + (it.qty || 0));
    }
  }
  return taken;
};

/** "Stok 5, 3 sudah dijatah". `control` = Kontrol Stok (termasuk PO yang belum datang, dikurangi semua order). */
export const stockLabel = (physical: number, reserved: number, control: number): { text: string; low: boolean } => {
  const free = physical - reserved;
  const po = control > 0 ? 'sudah ada PO' : 'perlu PO';
  if (physical <= 0) return { text: `Stok kosong, ${po}`, low: true };
  if (free <= 0) return { text: `Stok ${physical}, semua sudah dijatah, ${po}`, low: true };
  return { text: reserved > 0 ? `Stok ${physical}, ${reserved} sudah dijatah` : `Stok ${physical}`, low: false };
};

export interface Outcome {
  group: GroupKey;
  /** "Siap dikemas" */
  place: string;
  why: string;
  missing: MissingBook[];
  tone: 'green' | 'amber';
}

const names = (list: MissingBook[]) => list.map((m) => m.bookName).join(', ');

const waitText = (missing: MissingBook[]): string => {
  const short = missing.filter((m) => m.physical < m.need);
  const taken = missing.filter((m) => m.physical >= m.need);
  return [
    short.length ? `${names(short)} belum cukup stoknya.` : '',
    taken.length ? `Stok ${names(taken)} sudah dijatah untuk order yang lebih lama.` : '',
  ].filter(Boolean).join(' ');
};

/**
 * Ke mana order ini masuk setelah disimpan: dihitung dengan antrian yang sama seperti daftar Pending, jadi jatah stok
 * untuk order yang lebih lama ikut diperhitungkan. `order.id` yang sudah ada di `orders` menggantikan order lamanya.
 */
export const orderOutcome = (order: SalesOrder, orders: SalesOrder[], deps: QueueDeps, now?: number): Outcome => {
  const others = orders.filter((o) => o.id !== order.id && isPendingOrder(o));
  const entry = buildPendingQueue([...others, order], deps).find((e) => e.order.id === order.id);
  if (!entry || entry.group === 'ready') return { group: 'ready', place: 'Siap dikemas', why: 'Semua stok ada.', missing: [], tone: 'green' };
  if (entry.unpaid) {
    const why = ['Lanjut setelah transfernya diterima.', entry.missing.length ? waitText(entry.missing) : ''].filter(Boolean).join(' ');
    return { group: 'transfer', place: 'Menunggu transfer', why, missing: entry.missing, tone: 'amber' };
  }
  if (entry.group === 'wait') return { group: 'wait', place: 'Menunggu stok', why: waitText(entry.missing), missing: entry.missing, tone: 'amber' };
  const why = {
    pin: 'Order ini di-pin.',
    date: `Siap dikemas mulai ${shortDate(parseShippingDate(order.estimatedShippingDate)?.getTime(), now)}.`,
    confirm: 'Lanjut setelah pembeli setuju dikirim.',
    match: 'Cocokkan bukunya dengan katalog dulu.',
    empty: 'Belum ada buku.',
  }[entry.hold || 'empty'];
  return { group: 'hold', place: 'Tertahan', why, missing: [], tone: 'amber' };
};

/** Order baru ini akan langsung dibuatkan order iOPEN oleh pemantau otomatis. */
export const willOrderIopen = (order: SalesOrder, autoOn: boolean): boolean => autoOn && isIopenOrderCandidate(order);

/** Perkiraan komisi (sen) menurut aturan partner. `percent` hanya kalau seluruhnya satu persen dari penjualan. */
export const partnerCommission = (partner: BusinessPartner | undefined, items: { bookId: string; lineTotal: number; qty?: number }[]): { cents: number; percent?: number } => {
  if (!partner) return { cents: 0 };
  // Bagi hasil dari laba belum bisa dihitung: modal bukunya baru tercatat waktu dikirim
  const later = new Set((partner.coProducedBooks || []).filter((b) => shareBasis(b) !== 'jual').map((b) => b.bookId));
  const cents = commission(partner, items.filter((it) => !later.has(it.bookId)).map((it) => ({ ...it, qty: it.qty || 0 })), '');
  const flat = partner.komisiMode !== 'nominal' && !partner.coProducedBooks?.length;
  return flat && cents ? { cents, percent: partner.komisiValue ?? partner.profitSharePercent ?? 0 } : { cents };
};
