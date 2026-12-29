// Aturan form PO Baru dan Edit PO: harga, diskon dari total dibayar, modal NT$, dan kelengkapan.
// Modul ini murni (tanpa Firebase dan React): scripts/test-purchase-form.ts.
import { cleanCommas } from './decimal-utils';
import { isOpenPo, poCurrency, poDiscount, poPaid, poRate, type Currency } from './purchase-list';

export interface PoLine {
  bookId: string;
  bookName: string;
  qty: number;
  /** Harga total di mata uang platform, seperti diketik */
  price: string;
  qtyReceived: number;
  review: 'abaikan' | 'perbaikan' | null;
  /** Nilai yang sudah tersimpan: dipakai lagi selama jumlah, harga, dan kursnya tidak diubah */
  saved?: { qty: number; price: string; rate: number; ntd: number; unit: number };
}

export interface PoDraft {
  platformId: string;
  date: string;
  orderNo: string;
  resi: string;
  /** 'settled' = dulu belum dibayar, lalu dibayar lewat halaman Utang: tidak bisa diganti dari form */
  payment: 'paid' | 'unpaid' | 'card' | 'settled';
  /** Total dibayar seperti diketik; '' = sama dengan harga buku */
  paid: string;
  lines: PoLine[];
}

export const toNum = (v: string): number => parseFloat(cleanCommas(v || '')) || 0;
export const fmtNum = (n: number): string => n.toLocaleString('en-US', { maximumFractionDigits: 2 });
const cents = (n: number) => Math.round(n * 100) / 100;

/** PO tersimpan jadi isian form. Buku yang sudah dibatalkan tidak ikut diedit (lihat `keptItems`). */
export const draftOf = (po: any, date: string, currency: Currency): PoDraft => {
  const items: any[] = Array.isArray(po.items) && po.items.length ? po.items : [{
    bookId: po.bookId, bookName: po.bookName, qty: po.qty, qtyReceived: po.qtyReceived || 0, pricePlatformTotal: poPaid(po), priceNTDTotal: po.purchasePriceNTD, pricePerItem: po.pricePerUnitNTD,
  }];
  const closed = !!po.isClosedPartially;
  const rate = poRate(po);
  const lines = items.filter((it) => !it.isCancelled).map((it): PoLine => {
    // Sisa yang tidak datang sudah dikeluarkan: PO yang ditutup dihitung dari yang datang saja
    const qty = closed ? it.qtyReceived || 0 : it.qty || 0;
    const unit = it.pricePerItem || it.pricePerUnitNTD || (it.priceNTDTotal || 0) / (it.qty || 1) || 0;
    const full = it.pricePlatformTotal ?? (currency === 'NTD' ? (it.priceNTDTotal || 0) / 100 : 0);
    // Saat PO ditutup, `qty` sudah jadi jumlah yang datang tetapi harganya masih harga semua buku yang dipesan
    const ordered = closed ? qty + (it.cancelledQty || 0) : it.qty || 0;
    const stillFull = closed && it.cancelledQty && Math.abs((it.priceNTDTotal || 0) - unit * ordered) < Math.abs((it.priceNTDTotal || 0) - unit * qty);
    const plat = stillFull ? full * qty / (ordered || 1) : full;
    const price = fmtNum(currency === 'IDR' ? Math.round(plat) : plat);
    return {
      bookId: it.bookId, bookName: it.bookName, qty, price, qtyReceived: it.qtyReceived || 0, review: it.priceReviewStatus || null,
      saved: { qty, price, rate, ntd: stillFull ? cents(unit * qty / 100) : (it.priceNTDTotal || 0) / 100, unit: unit / 100 },
    };
  }).filter((l) => l.qty > 0);
  const gross = lines.reduce((n, l) => n + toNum(l.price), 0), disc = poDiscount(po);
  return {
    platformId: po.supplierId || '', date, orderNo: po.supplierOrderNumber || '', resi: po.supplierTrackingNumber || '',
    payment: po.paymentStatus === 'unpaid' || po.paymentStatus === 'card' ? po.paymentStatus : po.paymentStatus === 'partial' || (po.wasCredit && po.amountPaid > 0) ? 'settled' : 'paid', paid: disc > 0 ? fmtNum(Math.max(0, gross - disc)) : '', lines,
  };
};
/** Buku batal di PO yang ditutup: tetap dicatat, tapi tidak dihitung lagi */
export const keptItems = (po: any): any[] => (Array.isArray(po?.items) ? po.items.filter((it: any) => it.isCancelled) : []);

/** Kurs PO yang diedit tidak ikut berubah selama mata uangnya sama: mengubah resi tidak boleh mengubah nilai. */
export const keepsRate = (po: any, currency: string): boolean => !!po && !!po.exchangeRate && currency !== 'NTD' && poCurrency(po) === currency;

export interface LineCost { ntd: number; unit: number }
/** Modal satu baris dalam NT$ sebelum diskon, dibulatkan 2 angka seperti yang tersimpan sejak dulu */
export const lineCost = (l: PoLine, rate: number): LineCost => {
  if (l.saved && l.saved.qty === l.qty && l.saved.price === l.price && l.saved.rate === rate) return { ntd: l.saved.ntd, unit: l.saved.unit };
  const ntd = toNum(l.price) * rate;
  return { ntd: cents(ntd), unit: cents(ntd / (l.qty || 1)) };
};

export interface PoSums { gross: number; paid: number; discount: number; pcs: number; ntd: number; ratio: number; over: boolean }
export const sumsOf = (d: PoDraft, rate: number): PoSums => {
  const gross = cents(d.lines.reduce((n, l) => n + toNum(l.price), 0));
  const paid = d.paid.trim() === '' ? gross : toNum(d.paid);
  const discount = Math.max(0, cents(gross - paid));
  const ntd = d.lines.reduce((n, l) => n + lineCost(l, rate).ntd, 0) - cents(discount * rate);
  return { gross, paid, discount, pcs: d.lines.reduce((n, l) => n + l.qty, 0), ntd: Math.max(0, ntd), ratio: gross ? Math.min(1, paid / gross) : 1, over: paid > gross + 0.001 };
};

export type PoField = 'platform' | 'book' | 'price' | 'orderNo' | 'paid' | 'date';
export const poProblems = (d: PoDraft): { field: PoField; text: string }[] => {
  const out: { field: PoField; text: string }[] = [];
  const gross = d.lines.reduce((n, l) => n + toNum(l.price), 0);
  if (!d.platformId) out.push({ field: 'platform', text: 'Pilih platformnya' });
  if (!d.date) out.push({ field: 'date', text: 'Isi tanggal beli' });
  if (!d.lines.length) out.push({ field: 'book', text: 'Tambahkan bukunya dulu' });
  else if (d.lines.some((l) => !(toNum(l.price) > 0))) out.push({ field: 'price', text: 'Isi harga bukunya' });
  if (!d.orderNo.trim()) out.push({ field: 'orderNo', text: 'Isi nomor order' });
  if (d.lines.length && d.paid.trim() && (toNum(d.paid) > gross + 0.001 || toNum(d.paid) < 0)) out.push({ field: 'paid', text: 'Cek total yang dibayar' });
  return out;
};

const key = (v: any) => String(v || '').trim().toUpperCase();
/** PO lain yang memakai nomor order ini. Nomor yang tidak diubah saat mengedit tidak diperingatkan. */
export const sameOrderNo = (purchaseOrders: any[], orderNo: string, editing?: any): any | undefined => {
  if (!key(orderNo) || key(editing?.supplierOrderNumber) === key(orderNo)) return undefined;
  return purchaseOrders.find((po) => po.id !== editing?.id && po.status !== 'cancelled' && key(po.supplierOrderNumber) === key(orderNo));
};

/** PO yang baru diberi resi langsung ditandai dikirim. Yang tandanya sengaja dibatalkan tidak ditandai lagi. */
export const marksShipped = (resi: string, editing?: any): boolean =>
  !!resi.trim() && (!editing || (isOpenPo(editing) && !editing.isShipped && !String(editing.supplierTrackingNumber || '').trim()));

export interface PriceTier { from: number; to: number; mkt: number; umum: number }
export interface PriceGap { now: { mkt: number; umum: number }; want: { mkt: number; umum: number } }
/** Harga jual di katalog yang berbeda dari patokan margin untuk harga beli ini (sen NTD), atau null. */
export const priceGap = (l: PoLine, currency: string, rate: number, tiers: PriceTier[], book?: { shopeePrice?: number; generalPrice?: number }): PriceGap | null => {
  if (!l.qty || !toNum(l.price) || (currency !== 'IDR' && currency !== 'NTD')) return null;
  const idr = currency === 'IDR' ? toNum(l.price) / l.qty : rate > 0 ? toNum(l.price) / l.qty / rate : 0;
  const tier = tiers.find((t) => idr >= t.from && idr <= t.to);
  if (!tier) return null;
  const now = { mkt: book?.shopeePrice || 0, umum: book?.generalPrice || 0 }, want = { mkt: tier.mkt * 100, umum: tier.umum * 100 };
  return now.mkt === want.mkt && now.umum === want.umum ? null : { now, want };
};

/** Isi dokumen yang dihitung dari form: sama dengan yang disimpan form lama. */
export const amountsOf = (d: PoDraft, rate: number, currency: Currency) => {
  const { discount } = sumsOf(d, rate);
  const items = d.lines.map((l) => {
    const c = lineCost(l, rate);
    return {
      bookId: l.bookId, bookName: l.bookName, qty: l.qty, pricePlatformTotal: toNum(l.price), priceNTDTotal: Math.round(c.ntd * 100), pricePerItem: Math.round(c.unit * 100),
      qtyReceived: l.qtyReceived, isCancelled: false, priceReviewStatus: l.review,
    };
  });
  const qty = items.reduce((n, it) => n + it.qty, 0);
  const discountCents = Math.round(discount * (currency === 'NTD' ? 1 : rate) * 100);
  const netCents = Math.max(0, items.reduce((n, it) => n + it.priceNTDTotal, 0) - discountCents);
  return { items, qty, discountCents, netCents, netPlat: cents(Math.max(0, items.reduce((n, it) => n + it.pricePlatformTotal, 0) - discount)) };
};
