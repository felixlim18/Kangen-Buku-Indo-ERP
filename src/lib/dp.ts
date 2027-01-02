// Transfer + COD: sebagian harga ditransfer di muka (DP), sisanya dibayar pembeli waktu mengambil paket.
// Ordernya tetap paymentMethod 'COD' dengan dpCents > 0, jadi semua alur COD (platform, ongkir, cek pelunasan) berlaku juga.
// Modul ini murni (tanpa Firebase dan React): scripts/test-dp.ts.

/** Selisih di bawah ini hanya pembulatan (5 sen) */
const ROUNDING = 5;

export interface DpOrder {
  paymentMethod?: string;
  paymentStatus?: string;
  amountPaid?: number;
  totalPrice?: number;
  platformFee?: number;
  dpCents?: number;
  dpRp?: number;
  dpApplied?: number | null;
}

/** DP yang disepakati (sen), atau 0 kalau bukan Transfer + COD */
export const dpOf = (o: DpOrder | null | undefined): number => (o?.paymentMethod === 'COD' && (o.dpCents || 0) > 0 ? o.dpCents! : 0);
/** Yang harus ditransfer sebelum order dikemas: seluruh total untuk Transfer, DP untuk Transfer + COD, 0 untuk COD */
export const upfrontOf = (o: DpOrder): number => (o.paymentMethod === 'Transfer' ? o.totalPrice || 0 : dpOf(o));
/** Transfer yang sudah diterima. Sesudah Selesai, amountPaid juga memuat pelunasan COD, jadi DP-nya dibaca dari dpApplied. */
export const upfrontPaid = (o: DpOrder): number => o.dpApplied ?? (o.amountPaid || 0);
export const upfrontLeft = (o: DpOrder): number => Math.max(0, upfrontOf(o) - upfrontPaid(o));

/** Transfer di mukanya belum cukup, jadi order belum boleh dikemas */
export const isUpfrontUnpaid = (o: DpOrder): boolean => {
  if (o.paymentMethod === 'Transfer') return o.paymentStatus !== 'paid' && (o.amountPaid || 0) < (o.totalPrice || 0) - ROUNDING;
  const dp = dpOf(o);
  return dp > 0 && upfrontPaid(o) < dp - ROUNDING;
};

/** Yang ditagih ke pembeli waktu mengambil paket (biaya platform ditanggung toko, jadi tidak mengurangi tagihannya) */
export const codBillOf = (o: DpOrder): number => Math.max(0, (o.totalPrice || 0) + (o.platformFee || 0) - dpOf(o));

export const DP_LABEL = 'Transfer + COD';
/** Nama cara bayar untuk ditampilkan */
export const payMethodText = (o: DpOrder): string => (dpOf(o) ? DP_LABEL : (o.paymentMethod || '').trim());

const nt = (cents: number): string => `NT$ ${((cents || 0) / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;

/** Kenapa cara bayar ini belum bisa disimpan, atau ''. `paid` = transfer yang sudah diterima untuk order yang belum Selesai. */
export const dpProblem = ({ method, on, dp, total, paid = 0 }: { method: string; on: boolean; dp: number; total: number; paid?: number }): string => {
  if (method !== 'COD') return '';
  if (on) {
    if (!(dp > 0)) return 'Isi jumlah yang ditransfer dulu';
    if (!(total > 0)) return 'Pilih bukunya dulu, lalu sisa COD dihitung sendiri';
    if (dp >= total) return `Harus lebih kecil dari total ${nt(total)}. Kalau dibayar penuh, pilih Transfer`;
  }
  // Transfer yang sudah masuk bisa punya sen (dari rupiah), sedangkan DP selalu NT$ bulat
  if (paid > ROUNDING && (on ? dp : 0) <= paid - 100) {
    return on ? `Sudah diterima ${nt(paid)}, jadi tidak bisa lebih kecil` : `Sudah menerima transfer ${nt(paid)}. Pilih ${DP_LABEL}, atau kembalikan uangnya dulu`;
  }
  return '';
};

/** Isian jumlah DP di form: hanya angka, jadi "250.000" dan "250,000" sama-sama dua ratus lima puluh ribu */
export const dpDigits = (text: string): string => text.replace(/\D/g, '').replace(/^0+/, '').slice(0, 10);
/**
 * Isian form -> DP dalam sen (NT$ bulat) dan rupiahnya. Rupiah yang tidak diubah dari `saved` tetap memakai NT$ yang dulu
 * disepakati, walau kurs hari ini sudah lain.
 */
export const readDp = (text: string, cur: 'ntd' | 'rp', rate: number, saved?: DpOrder | null): { cents: number; rp: number } => {
  const n = Number(dpDigits(text)) || 0;
  if (cur === 'ntd') return { cents: n * 100, rp: 0 };
  if (n && n === saved?.dpRp && dpOf(saved)) return { cents: dpOf(saved), rp: n };
  return { cents: rate > 0 ? Math.round(n / rate) * 100 : 0, rp: n };
};

/**
 * Pembagian uang waktu order COD Selesai: `dp` keluar dari 2110 (Pendapatan Diterima di Muka), `rest` masuk Piutang Usaha.
 * Melempar kalau DP-nya belum masuk atau lebih besar dari total.
 */
export const splitOnComplete = (o: DpOrder & { orderCode?: string }): { dp: number; rest: number } => {
  const total = o.totalPrice || 0, paid = dpOf(o) ? o.amountPaid || 0 : 0;
  if (isUpfrontUnpaid(o)) throw new Error(`Order ${o.orderCode || ''}: transfer di muka belum lunas, baru ${nt(paid)} dari ${nt(upfrontOf(o))}. Catat dulu di Penerimaan Transfer sebelum diselesaikan.`);
  if (paid > total + 10) throw new Error(`Order ${o.orderCode || ''}: transfer yang diterima (${nt(paid)}) lebih besar dari total (${nt(total)}). Betulkan total ordernya dulu.`);
  const rest = total - paid;
  return rest <= ROUNDING ? { dp: total, rest: 0 } : { dp: paid, rest };
};
