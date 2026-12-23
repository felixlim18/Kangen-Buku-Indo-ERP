// Kirim sebagian: buku yang belum bisa dikirim pindah ke SO baru, dan pembagiannya bisa dibatalkan.
// Modul ini murni (tanpa Firebase dan React): scripts/test-split-order.ts. Yang menulis ke database ada di db-helpers.ts.
import type { SalesOrder, SalesOrderItem } from '../types';
import { isValidOrderPhone } from './order-form';
import { getKemasItems, isMarketplaceOrder, isResellerOrder } from './sales-queue';

export type SplitPricing = 'separate' | 'zero';

const code = (raw?: string): string => `#${String(raw || '').replace(/^#+/, '')}`;
const isPending = (o: SalesOrder): boolean => !o.status || o.status === 'draft';
const sum = (items: SalesOrderItem[]): number => items.reduce((n, it) => n + (it.lineTotal || 0), 0);
export const listText = (words: string[]): string => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} dan ${words[words.length - 1]}`);

// ===================================================================== Perlu dilengkapi
export interface OrderData {
  buyerType?: SalesOrder['buyerType'];
  customerName?: string;
  customerPlatformName?: string;
  phoneNumber?: string;
  pickupLogistics?: string;
  pickupDetails?: string;
  addressPhotoUrl?: string;
}
/** Data yang masih kosong di SO hasil kirim sebagian, urut seperti di form. */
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

/** Buku yang tidak ikut dikirim dari order ini, atau '' */
export const leftOutText = (it: SalesOrderItem, o: SalesOrder): string =>
  it.tertinggalCancelled ? 'Tidak jadi dikirim'
    : it.markedTertinggal && o.childOrderIds?.length ? 'Pindah ke order baru'
    : it.markedRefund ? 'Di-refund' : it.markedTertinggal ? 'Tidak ikut dikirim' : '';

/** Kode SO barunya mengikuti SO induk: #S261222011-SISA, lalu -SISA2 */
export const splitBase = (raw?: string): string => `${code(raw).slice(1).replace(/-SISA\d*$/, '')}-SISA`;
export const splitCode = (raw: string | undefined, taken: Iterable<string>): string => {
  const used = new Set([...taken].map(code)), base = code(splitBase(raw));
  let n = 1;
  while (used.has(n > 1 ? `${base}${n}` : base)) n++;
  return n > 1 ? `${base}${n}` : base;
};

// ===================================================================== Membagi
export interface SplitPlan {
  /** Isi baru SO awal */
  parent: Partial<SalesOrder>;
  /** SO baru, tanpa id, kode, dan tanggal */
  child: Partial<SalesOrder>;
}

/** Membagi SO. Melempar kalau tidak boleh. Dihitung dari isi SO yang baru dibaca di dalam transaksi. */
export const planSplit = (o: SalesOrder, bookIds: string[], pricing: SplitPricing, childId: string): SplitPlan => {
  if (!isPending(o) && o.status !== 'confirmed') throw new Error('Hanya order Pending yang bisa dikirim sebagian.');
  if (pricing === 'separate' && ((o.amountPaid || 0) > 0 || o.paymentStatus === 'paid' || o.paymentStatus === 'partial')) {
    throw new Error('Order ini sudah ada pembayaran. Harga tidak bisa dipisah, pilih "Order baru NT$ 0".');
  }
  const here = getKemasItems(o);
  const moved = here.filter((it) => bookIds.includes(it.bookId));
  if (!moved.length) throw new Error('Pilih minimal 1 buku yang pindah ke order baru.');
  if (moved.length === here.length) throw new Error('Minimal 1 buku tetap dikirim di order ini.');

  const separate = pricing === 'separate', cents = separate ? sum(moved) : 0, market = isMarketplaceOrder(o);
  return {
    parent: {
      items: o.items.map((it) => (moved.includes(it) ? { ...it, markedTertinggal: true, markedRefund: true, splitTo: childId, ...(separate ? { tertinggalPriceMoved: true } : {}) } : it)),
      ...(separate ? { subtotal: Math.max(0, (o.subtotal || sum(o.items)) - cents), totalPrice: Math.max(0, (o.totalPrice || 0) - cents) } : {}),
    },
    child: {
      orderDate: o.orderDate, customerName: o.customerName || '', customerPlatformName: o.customerPlatformName || '', phoneNumber: o.phoneNumber || '',
      pickupLogistics: o.pickupLogistics || '', pickupDetails: o.pickupDetails || '', addressPhotoUrl: o.addressPhotoUrl || '',
      platformChannel: o.platformChannel || '',
      // Sisa order Shopee tidak dikirim lewat Shopee: jadi Direct Order, dan data kirimnya diisi di form
      platformOrder: market ? '' : o.platformOrder || '', orderType: market ? '' : o.orderType || '',
      buyerType: isResellerOrder(o) ? 'reseller' : 'langsung',
      // NT$ 0 tidak ditagih. Disimpan sebagai Transfer seperti kirim ulang, jadi ongkirnya masuk Ongkir Transfer
      paymentMethod: !separate ? 'Transfer' : market ? 'COD' : o.paymentMethod || 'Transfer',
      partnerId: o.partnerId, partnerName: o.partnerName, komisiMode: o.komisiMode, komisiValue: o.komisiValue,
      items: moved.map((it) => (separate ? { ...it } : { ...it, unitPrice: 0, lineTotal: 0 })),
      subtotal: cents, discount: 0, totalPrice: cents, splitPricingMode: pricing,
      status: 'draft', isDraft: false, needsData: true, orderNumber: '',
      customerNote: ['[Order Tertinggal]', o.customerNote].filter(Boolean).join(' '),
      // Pembeliannya sudah dikirim ke Meta lewat SO awal
      sudahDikirimKeMeta: true,
    },
  };
};

// ===================================================================== Membatalkan
/** Tombolnya tampil di SO baru dan di SO awal selama belum dikirim. Boleh tidaknya dilihat undoSplitBlock. */
export const canUndoSplit = (o: SalesOrder): boolean =>
  (isPending(o) || o.status === 'packed') && !o.tertinggalCancelApplied
  && (!!o.parentOrderId || (!!o.childOrderIds?.length && (o.items || []).some((it) => it.markedTertinggal && !it.tertinggalCancelled && !it.sentVia && !it.chargeOnly)));

export interface SplitPair { child?: SalesOrder; parent?: SalesOrder }
/** SO baru dan SO awalnya. Dari SO awal yang dibagi beberapa kali: pembagian terakhir yang masih berjalan. */
export const splitPair = (o: SalesOrder, orders: SalesOrder[]): SplitPair => {
  if (o.parentOrderId) return { child: o, parent: orders.find((x) => x.id === o.parentOrderId) };
  const children = [...(o.childOrderIds || [])].reverse().map((id) => orders.find((x) => x.id === id)).filter((x): x is SalesOrder => !!x && x.status !== 'cancelled');
  return { parent: o, child: children.find(isPending) || children[0] };
};

const STATUS: Record<string, string> = { packed: 'Dikemas', confirmed: 'Dikirim', shipped: 'Dikirim', completed: 'Selesai', returned: 'Return', cancelled: 'dibatalkan' };
const movedBack = (parent: SalesOrder, child: SalesOrder): SalesOrderItem[] => {
  const waiting = (parent.items || []).filter((it) => it.markedTertinggal && !it.tertinggalCancelled);
  const mine = waiting.filter((it) => it.splitTo === child.id);
  // Pembagian lama belum mencatat SO tujuannya: dicocokkan dari bukunya
  return mine.length ? mine : waiting.filter((it) => !it.splitTo && (child.items || []).some((c) => c.bookId === it.bookId));
};

/** Kenapa kirim sebagian belum bisa dibatalkan, atau '' */
export const undoSplitBlock = ({ child, parent }: SplitPair): string => {
  if (!parent) return `Order awalnya ${child?.parentOrderCode ? `${code(child.parentOrderCode)} ` : ''}sudah tidak ada.`;
  if (!child) return 'Order barunya sudah tidak ada.';
  if (child.tertinggalCancelApplied || child.status === 'cancelled') return `${code(child.orderCode)} sudah dibatalkan.`;
  if (child.isMarketplaceRefunded) return `${code(child.orderCode)} sudah di-refund.`;
  if (parent.status === 'packed') return `${code(parent.orderCode)} sudah Dikemas. Kembalikan ke Pending dulu.`;
  if (!isPending(parent)) return `${code(parent.orderCode)} sudah ${STATUS[parent.status] || parent.status}, jadi bukunya tidak bisa kembali ke sana. Kalau buku ini batal, pakai Tidak jadi dikirim di ${code(child.orderCode)}.`;
  if (child.status === 'packed') return `${code(child.orderCode)} sudah Dikemas. Kembalikan ke Pending dulu.`;
  if (!isPending(child)) return `${code(child.orderCode)} sudah ${STATUS[child.status] || child.status}.`;
  if (child.childOrderIds?.length) return `${code(child.orderCode)} juga sudah dibagi. Batalkan kirim sebagian di order itu dulu.`;
  if ((child.amountPaid || 0) > 0) return `${code(child.orderCode)} sudah menerima pembayaran.`;
  if ((child.orderNumber || '').trim()) return `${code(child.orderCode)} sudah punya nomor order ${child.orderNumber!.trim()}. Batalkan order itu, lalu kosongkan nomornya di sini.`;
  if (['running', 'unknown'].includes((child as any).iopenAutoOrder?.state)) return `Order iOPEN untuk ${code(child.orderCode)} masih diproses atau perlu dicek.`;
  if (!movedBack(parent, child).length) return `Bukunya sudah tidak tercatat di ${code(parent.orderCode)}.`;
  return '';
};

/** SO awal seperti sebelum dibagi. Perubahan di SO baru tidak ikut: buku dan harga diambil dari catatan SO awal. */
export const planUndoSplit = (parent: SalesOrder, child: SalesOrder): { fields: Partial<SalesOrder>; books: SalesOrderItem[] } => {
  const back = movedBack(parent, child), cents = sum(back.filter((it) => it.tertinggalPriceMoved));
  const subtotal = (parent.subtotal || 0) + cents;
  // Total yang sempat mentok di 0 (diskonnya lebih besar dari sisa buku) dihitung ulang dari subtotal
  const total = parent.totalPrice ? parent.totalPrice + cents : Math.max(0, subtotal - (parent.discount || 0) - (parent.platformFee || 0));
  const paid = parent.amountPaid || 0;
  return {
    books: back,
    fields: {
      items: parent.items.map((it) => {
        if (!back.includes(it)) return it;
        const { markedTertinggal, markedRefund, tertinggalPriceMoved, splitTo, ...rest } = it;
        return rest;
      }),
      childOrderIds: (parent.childOrderIds || []).filter((id) => id !== child.id),
      childOrderCodes: (parent.childOrderCodes || []).filter((c) => code(c) !== code(child.orderCode)),
      ...(cents ? { subtotal, totalPrice: total, ...(paid > 0 ? { paymentStatus: paid >= total - 5 ? 'paid' as const : 'partial' as const } : {}) } : {}),
    },
  };
};

/** Pertanyaan sebelum dibatalkan */
export const undoSplitText = (parent: SalesOrder, child: SalesOrder, money?: (cents: number) => string): string => {
  const { books, fields } = planUndoSplit(parent, child), total = fields.totalPrice;
  return `${listText(books.map((b) => b.bookName))} kembali ke ${code(parent.orderCode)}${money && total !== undefined ? `, totalnya jadi ${money(total)}` : ''}. Order ${code(child.orderCode)} dihapus, termasuk data yang sudah diisi di sana.`;
};

/** Kenapa SO hasil kirim sebagian tidak boleh dihapus begitu saja, atau '' */
export const splitRemoveBlock = (o: SalesOrder, orders: SalesOrder[]): string => {
  const { child, parent } = splitPair(o, orders);
  if (!child || !parent || child.status === 'cancelled' || !canUndoSplit(o)) return '';
  return o.id === child.id
    ? `Bukunya masih tercatat di ${code(parent.orderCode)}. Pakai Batalkan kirim sebagian, atau Tidak jadi dikirim kalau pembeli tidak jadi membelinya.`
    : `Sebagian bukunya ada di ${code(child.orderCode)}. Batalkan kirim sebagian dulu.`;
};
