// Resi untuk order yang tidak ditagih di toko (transfer, kirim ulang, sisa yang sudah ditagih di SO induk): dibuat di situs kirim
// 7-ELEVEN 交貨便 (取貨不付款) atau FamilyMart 店到店 lewat extension (transfer-resi-bg.js). Nomor order tetap kosong.
// Murni, tanpa Firebase. Tes: scripts/test-transfer-resi.ts. Yang menulis ke SO: transfer-resi-run.ts.
import type { SalesOrder } from '../types';
import { getLabelBooks } from './auto-ship';
import { iopenPhone, iopenReceiverName, iopenStore } from './iopen-order';
import { billedOnParent, isKu, isSk } from './wrong-ship';

export type TransferResiSite = 'seven' | 'family';

/** settings/transferResi: pengirim yang tertulis di setiap paket */
export interface TransferSender {
  name: string;
  phone: string;
  email: string;
  /** 6 angka 門市店號 toko retur */
  sevenStore: string;
  /** 6 angka 店舖號 toko retur */
  familyStore: string;
}
export const TRANSFER_SENDER_DOC = 'transferResi';
export const EMPTY_SENDER: TransferSender = { name: '', phone: '', email: '', sevenStore: '', familyStore: '' };

export interface TransferResiRequest {
  site: TransferResiSite;
  soCode: string;
  /** Nilai paket, NT$ utuh */
  amount: number;
  name: string;
  phone: string;
  store: { id?: string; names: string[] };
  sender: { name: string; phone: string; email: string; storeId: string };
  /** Judul buku untuk label */
  books: string[];
}

/** Status di dokumen SO (field transferResi) */
export interface TransferResiInfo {
  state: 'running' | 'done' | 'failed' | 'unknown';
  site?: TransferResiSite;
  startedAt?: any;
  finishedAt?: any;
  resi?: string;
  error?: string;
}

const siteOf = (logistics: unknown): TransferResiSite | null => {
  const k = String(logistics ?? '').toLowerCase().replace(/[\s\-_.()]+/g, '');
  if (['711', '7eleven', 'seveneleven', '統一超商'].includes(k)) return 'seven';
  if (['familymart', 'famimart', '全家', '全家便利商店'].includes(k)) return 'family';
  return null;
};

/**
 * Situs untuk membuat resi order ini, atau null. Hanya paket yang tidak ditagih di toko: transfer, -KU, dan sisa kirim NT$ 0.
 * Order yang punya nomor order dibuat di situs lain, jadi resinya juga dari sana.
 */
export const getTransferResiSite = (o: SalesOrder | null | undefined): TransferResiSite | null => {
  if (!o || isSk(o) || o.buyerType === 'marketplace' || String(o.orderNumber || '').trim()) return null;
  if (!isKu(o) && !billedOnParent(o) && o.paymentMethod !== 'Transfer') return null;
  if (String(o.platformOrder || '').toLowerCase().replace(/[\s\-_.]+/g, '') === 'famistore' && !isKu(o)) return null;
  return siteOf(o.pickupLogistics);
};

const MAX_AMOUNT = 5000;
/** Yang dibayar pembeli. Kalau NT$ 0 (kirim ulang, sisa kirim): harga bukunya, karena ini nilai untuk ganti rugi paket hilang. */
export const parcelAmount = (o: SalesOrder): number => {
  const books = (o.items || []).filter((it) => !it.markedTertinggal && !it.markedRefund).reduce((n, it) => n + (it.unitPrice || 0) * (it.qty || 0), 0);
  const cents = (o.totalPrice || 0) > 0 ? o.totalPrice + (o.platformFee || 0) : books;
  const amount = Math.round(cents / 100);
  if (amount < 1) throw new Error('Nilai paket NT$ 0. Isi harga bukunya dulu');
  if (amount > MAX_AMOUNT) throw new Error(`Nilai paket NT$ ${amount} lebih dari batas NT$ ${MAX_AMOUNT}`);
  return amount;
};

const CJK = '㐀-䶿一-鿿';
/** 7-11 hanya menerima huruf Latin, huruf Mandarin, dan spasi, 2 sampai 50. */
const sevenName = (raw: unknown): string => {
  const name = String(raw ?? '').normalize('NFC').replace(new RegExp(`[^A-Za-z${CJK} ]+`, 'g'), ' ').replace(/\s+/g, ' ').trim().slice(0, 50).trim();
  if (name.length < 2) throw new Error(`Nama pembeli tidak bisa dipakai: ${String(raw ?? '').trim() || '(kosong)'}`);
  return name;
};
/** FamilyMart paling banyak 4 huruf, jadi dipakai awal nama depannya. */
const familyName = (raw: unknown): string => iopenReceiverName(raw).slice(0, 4);

/** "全家斗六新光店", "斗六新光", "019178 全家斗六新光店". Kata lain (alamat) diabaikan kalau ada yang jelas nama toko. */
export const familyStore = (raw: unknown): { id?: string; names: string[] } => {
  const s = String(raw ?? '').normalize('NFKC').trim();
  const ids = [...new Set(s.match(/(?<!\d)\d{6}(?!\d)/g) || [])];
  if (ids.length > 1) throw new Error(`Lebih dari satu nomor toko: ${s}`);
  const words = s.match(new RegExp(`[${CJK}]+`, 'g')) || [];
  const word = words.find((w) => /^全家.+/.test(w)) || words.find((w) => /.店$/.test(w)) || (words.length === 1 ? words[0] : '');
  const name = word.replace(/^全家(便利商店)?/, '').replace(/(.)店$/, '$1');
  if (!ids.length && !name) throw new Error(`Toko tujuan tidak berisi nomor atau nama toko 全家: ${s || '(kosong)'}`);
  return { ...(ids[0] ? { id: ids[0] } : {}), names: name ? [name] : [] };
};

/** Yang salah di data pengirim untuk situs ini, atau '' */
export const senderProblem = (s: TransferSender, site?: TransferResiSite): string => {
  if (!new RegExp(`^[A-Za-z${CJK}]{2,4}$`).test(s.name)) return 'Nama pengirim harus 2 sampai 4 huruf';
  if (!/^09\d{8}$/.test(s.phone)) return 'HP pengirim harus 10 angka dan diawali 09';
  if (site !== 'family' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.email)) return 'Email pengirim belum benar';
  if (site !== 'family' && !/^\d{6}$/.test(s.sevenStore)) return 'Toko retur 7-ELEVEN harus 6 angka';
  if (site !== 'seven' && !/^\d{6}$/.test(s.familyStore)) return 'Toko retur FamilyMart harus 6 angka';
  return '';
};

/** Alasan resi order ini belum jadi, atau '' */
export const transferResiError = (o: SalesOrder): string =>
  (o.transferResi?.state === 'failed' || o.transferResi?.state === 'unknown') && !o.shipment?.shippingNumber ? o.transferResi.error || 'Resi gagal dibuat' : '';

/** Data untuk extension; melempar Error dengan alasan yang bisa dibaca kalau ada yang belum benar. */
export const buildTransferResiRequest = (o: SalesOrder, sender: TransferSender | null | undefined): TransferResiRequest => {
  const site = getTransferResiSite(o);
  if (!site) throw new Error('Order ini bukan transfer 7-ELEVEN atau FamilyMart');
  const from = { ...EMPTY_SENDER, ...sender };
  const problem = senderProblem(from, site);
  if (problem) throw new Error(`${problem}. Isi di Pengaturan, Pengirim resi`);
  return {
    site,
    soCode: String(o.orderCode || '').replace(/^#+/, ''),
    amount: parcelAmount(o),
    name: site === 'seven' ? sevenName(o.customerName) : familyName(o.customerName),
    phone: iopenPhone(o.phoneNumber),
    store: site === 'seven' ? iopenStore(o.pickupDetails) : familyStore(o.pickupDetails),
    sender: { name: from.name, phone: from.phone, email: from.email, storeId: site === 'seven' ? from.sevenStore : from.familyStore },
    books: getLabelBooks(o.items),
  };
};
