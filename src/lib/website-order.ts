// Pesanan kangenbukuindo.com (WooCommerce) -> draft Sales Order, dan pembatalannya di kedua arah.
// Murni, tanpa Firebase. Tes: scripts/test-website-order.ts. Yang menulis ke database: src/server/website-order.ts.
// Pengirimnya di tema website: inc/erp.php.
import type { Book, SalesOrder, SalesOrderItem } from '../types';

export interface WebLine {
  /** Judul di website, termasuk nama variasinya */
  name: string;
  qty: number;
  /** NT$ seluruh baris, sebelum promo */
  subtotal: number;
  productId: number;
  /** 0 = tanpa variasi */
  variationId: number;
  sku: string;
}
/** Satu pesanan seperti keadaannya di website saat dikirim. Uang dalam NT$ utuh. */
export interface WebOrder {
  id: number;
  number: string;
  /** Detik Unix */
  createdAt: number;
  cancelled: boolean;
  name: string;
  phone: string;
  whatsapp: string;
  via: '711' | 'fm' | 'rumah';
  store: string;
  storeNo: string;
  address: string;
  payment: 'cod' | 'bacs';
  lines: WebLine[];
  discount: number;
  coupons: string[];
  total: number;
}

export type CancelSync = 'waiting' | 'done' | 'failed' | 'refused';
/** `websiteOrder` di SalesOrder */
export interface WebsiteOrderInfo {
  id: number;
  number: string;
  /** Dibatalkan di website, oleh pembeli atau toko */
  cancelledAt?: any;
  cancelledBy?: 'website';
  /** Pembatalan dari ERP ke website */
  cancelSync?: CancelSync;
  cancelError?: string;
  /** Diisi tombol "Batalkan di website" untuk mencoba lagi */
  cancelRetryAt?: any;
}

const text = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const int = (v: unknown) => (Number.isSafeInteger(Number(v)) && Number(v) > 0 ? Number(v) : 0);
const money = (v: unknown) => { const n = Number(v); if (!Number.isFinite(n) || n < 0 || n > 1_000_000) throw new Error('Nominal tidak sah'); return n; };
const cents = (ntd: number) => Math.round(ntd * 100);

/** Periksa kiriman dari website. Yang tidak masuk akal ditolak, bukan ditebak. */
export const readWebOrder = (raw: any): WebOrder => {
  const id = int(raw?.id);
  if (!id) throw new Error('ID pesanan tidak ada');
  if (!['711', 'fm', 'rumah'].includes(raw.via)) throw new Error('Tujuan tidak dikenal');
  if (!['cod', 'bacs'].includes(raw.payment)) throw new Error('Cara bayar tidak dikenal');
  if (!Array.isArray(raw.lines) || !raw.lines.length || raw.lines.length > 100) throw new Error('Isi pesanan kosong');
  return {
    id, number: text(raw.number, 30) || String(id), createdAt: int(raw.createdAt), cancelled: raw.cancelled === true,
    name: text(raw.name, 100), phone: text(raw.phone, 30), whatsapp: text(raw.whatsapp, 40),
    via: raw.via, store: text(raw.store, 100), storeNo: text(raw.storeNo, 12), address: text(raw.address, 300), payment: raw.payment,
    lines: raw.lines.map((l: any): WebLine => {
      const qty = int(l?.qty), name = text(l?.name, 300);
      if (!qty || qty > 999 || !name) throw new Error('Baris buku tidak sah');
      return { name, qty, subtotal: money(l.subtotal), productId: int(l.productId), variationId: int(l.variationId), sku: text(l.sku, 80) };
    }),
    discount: money(raw.discount), coupons: (Array.isArray(raw.coupons) ? raw.coupons : []).slice(0, 10).map((c: unknown) => text(c, 60)).filter(Boolean), total: money(raw.total),
  };
};

export const webOrderDocId = (id: number) => `web_${id}`;

/** ID yang menunjuk tepat ke buku ini. Produk bervariasi tidak memakai ID induknya, supaya ukuran atau warna tidak tertukar. */
export const webIds = (l: Pick<WebLine, 'productId' | 'variationId' | 'sku'>): string[] =>
  [...new Set([String(l.variationId || l.productId || ''), l.sku].filter(Boolean))];

/** Buku yang pasti sama: lewat Website ID, lalu judul yang persis sama. Lebih dari satu hasil = tidak ditebak. */
export const matchWebBook = (l: WebLine, books: Book[]): Book | null => {
  const pool = books.filter((b) => b.isActive !== false), ids = webIds(l);
  const byId = pool.filter((b) => b.websiteId && ids.includes(String(b.websiteId).trim()));
  if (byId.length) return byId.length === 1 ? byId[0] : null;
  const title = l.name.toLowerCase(), same = pool.filter((b) => String(b.bookName || '').replace(/\s+/g, ' ').trim().toLowerCase() === title);
  return same.length === 1 ? same[0] : null;
};

const COURIER = { '711': { find: /7-?\s?(11|eleven)|seven/i, name: '7-Eleven' }, fm: { find: /family|全家/i, name: 'FamilyMart' }, rumah: { find: /rumah|home|宅配/i, name: 'Rumah (宅配)' } } as const;

export const normalPhone = (v: string): string => { const d = v.replace(/\D/g, ''); return d.startsWith('886') ? `0${d.slice(3).replace(/^0/, '')}` : d; };

/** Isi dokumen SO, tanpa id, kode, dan waktu. `couriers` = nama Opsi pengiriman di Pengaturan. */
export const buildWebDraft = (o: WebOrder, books: Book[], cogsOf: (bookId: string) => number, couriers: string[]) => {
  const issues: string[] = [];
  const items: SalesOrderItem[] = o.lines.map((l) => {
    const book = matchWebBook(l, books), lineTotal = cents(l.subtotal);
    if (lineTotal % l.qty) issues.push(`Harga satuan ${l.name} dibulatkan`);
    return {
      bookId: book?.id || 'unknown', bookName: book?.bookName || l.name, bookCover: '', unitPrice: Math.round(lineTotal / l.qty), qty: l.qty, lineTotal,
      cogsSnapshot: book ? cogsOf(book.id) : 0, isFree: false, websiteProductId: webIds(l)[0] || '',
    };
  });
  const subtotal = items.reduce((n, it) => n + it.lineTotal, 0), discount = Math.min(cents(o.discount), subtotal), totalPrice = cents(o.total);
  if (subtotal - discount !== totalPrice) issues.push(`Total website NT$ ${o.total}, sedangkan isi dikurangi potongan NT$ ${(subtotal - discount) / 100}`);
  const rule = COURIER[o.via], pickupLogistics = couriers.find((c) => rule.find.test(c)) || rule.name;
  const pickupDetails = o.via === 'rumah' ? o.address : [o.store, o.storeNo && (o.store ? `(${o.storeNo})` : o.storeNo)].filter(Boolean).join(' ');
  return {
    customerName: o.name, customerPlatformName: o.name, platformChannel: 'Website', platformOrder: '', orderType: '', orderNumber: '',
    paymentMethod: (o.payment === 'cod' ? 'COD' : 'Transfer') as SalesOrder['paymentMethod'], phoneNumber: normalPhone(o.phone), pickupLogistics, pickupDetails,
    buyerType: 'langsung' as const, partnerId: '', partnerName: '', estimatedShippingDate: '', status: 'draft' as const, isDraft: true,
    items, subtotal, discount, discountNote: discount && o.coupons.length ? `Promo website: ${o.coupons.join(', ')}` : '', platformFee: 0, totalPrice,
    customerNote: [o.whatsapp && `WhatsApp: ${o.whatsapp}`, issues.length && `[Website] ${issues.join('; ')}`].filter(Boolean).join('\n'),
    websiteOrder: { id: o.id, number: o.number } as WebsiteOrderInfo, createdBy: 'website',
  };
};

/** Pesanan batal di website: draft ikut batal; yang sudah dikonfirmasi atau sudah dibayar hanya diberi peringatan. */
export const webCancelEffect = (o: Pick<SalesOrder, 'status' | 'isDraft' | 'amountPaid'>): 'cancel' | 'warn' | 'none' =>
  (o.status === 'cancelled' ? 'none' : (!o.status || o.status === 'draft') && o.isDraft && !(o.amountPaid! > 0) ? 'cancel' : 'warn');

const ms = (t: any): number => (typeof t?.toMillis === 'function' ? t.toMillis() : 0);
/** Apakah perubahan SO ini harus diteruskan ke website: baru saja dibatalkan di ERP, atau tombol coba lagi ditekan. */
export const shouldCancelWeb = (before: any, after: any): boolean => {
  const w = after?.websiteOrder as WebsiteOrderInfo | undefined;
  if (!before || !w?.id || after.status !== 'cancelled' || w.cancelledBy === 'website') return false;
  // Return yang bukunya sudah diambil juga berakhir "cancelled", tapi itu bukan pembatalan
  if (before.status !== 'cancelled') return before.status !== 'returned';
  return ms(w.cancelRetryAt) > ms(before.websiteOrder?.cancelRetryAt);
};

/** Order website yang belum diproses dibatalkan, bukan dihapus: kalau dihapus, pesanannya di website tetap jalan. */
export const cancelNotDelete = (o: Pick<SalesOrder, 'status' | 'websiteOrder'>): boolean => !!o.websiteOrder && (!o.status || o.status === 'draft');

export const webLabel = (o: Pick<SalesOrder, 'websiteOrder'>): string => (o.websiteOrder ? 'Orderan Website' : '');

/** Kabar tentang pembatalan di website; null = tidak ada yang perlu diketahui. */
export const webNotice = (o: Pick<SalesOrder, 'status' | 'websiteOrder'>): { text: string; tone: 'red' | 'soft'; retry?: boolean } | null => {
  const w = o.websiteOrder;
  if (!w) return null;
  if (o.status !== 'cancelled') {
    if (w.cancelledBy === 'website') return { text: `Pesanan #${w.number} dibatalkan di website. Periksa sebelum melanjutkan.`, tone: 'red' };
    return w.cancelSync === 'done' ? { text: `Pesanan #${w.number} di website sudah batal dan pembeli sudah diberi tahu.`, tone: 'red' } : null;
  }
  if (w.cancelledBy === 'website') return { text: 'Dibatalkan di website.', tone: 'soft' };
  switch (w.cancelSync) {
    case 'done': return { text: `Pesanan #${w.number} di website juga sudah batal.`, tone: 'soft' };
    case 'waiting': return { text: `Pesanan #${w.number} sedang dibatalkan di website.`, tone: 'soft' };
    case 'failed':
    case 'refused': return { text: `Pesanan #${w.number} belum batal di website. ${w.cancelError || ''}`.trim(), tone: 'red', retry: true };
    default: return null;
  }
};

/** Website ID yang perlu diingat sesudah buku dicocokkan manual. Yang sudah terisi tidak ditimpa. */
export const webIdsToLearn = (items: SalesOrderItem[], books: Book[]): { bookId: string; websiteId: string }[] => {
  const out: { bookId: string; websiteId: string }[] = [];
  for (const it of items) {
    const id = it.websiteProductId, book = books.find((b) => b.id === it.bookId);
    if (!id || !book || String(book.websiteId || '').trim() || books.some((b) => String(b.websiteId || '').trim() === id) || out.some((x) => x.bookId === book.id || x.websiteId === id)) continue;
    out.push({ bookId: book.id, websiteId: id });
  }
  return out;
};
