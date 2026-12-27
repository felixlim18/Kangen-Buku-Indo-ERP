// Order FamiStore (全家 好賣+): SO Direct Order + Platform Order FamiStore + FamilyMart + COD dibuatkan order di toko
// 好賣+ sendiri lewat 大量匯入訂單 (impor resmi seller), lalu 訂單編號 diisi ke SO. Alur di situs ada di extension
// (famistore-order-bg.js). Modul ini murni (tanpa Firebase): scripts/test-famistore-order.ts.

import { isFamiStoreOrder } from './auto-ship';
import { iopenAmount, iopenPhone, iopenReceiverName } from './iopen-order';
import { isIncomplete } from './order-data';
import { billedOnParent, isUnbilled } from './wrong-ship';

export interface FamiStoreQuery {
  /** 店舖號 6 digit */
  id?: string;
  /** 服務編號 5 digit */
  service?: string;
  /** Nama toko tanpa 全家 dan tanpa akhiran 店, urut dari yang paling mungkin */
  names: string[];
}

/** Toko yang ditemukan di peta resmi 全家 */
export interface FamiStoreFound {
  id: string;
  /** Nama lengkap, mis. 全家新莊八德店 */
  name: string;
  service?: string;
  address?: string;
}

/** Data order dari SO, sebelum tokonya dicek di peta */
export interface FamiOrderData {
  soCode: string;
  /** NT$ utuh = subtotal - diskon; ongkir 0 karena sudah termasuk */
  amount: number;
  name: string;
  phone: string;
  /** Isi kolom 商品, diawali nomor SO */
  product: string;
  store: FamiStoreQuery;
}

/** Yang dikirim ke extension bersama file impornya */
export interface FamiOrderRequest extends Omit<FamiOrderData, 'store'> {
  storeId: string;
  storeName: string;
}

const logisticsKey = (v: unknown) => String(v ?? '').toLowerCase().replace(/[\s\-_.()]+/g, '');
const isFamilyMart = (v: unknown) => ['familymart', 'famimart', 'famistore', '全家', '全家便利商店'].includes(logisticsKey(v));

/** Alasan SO tidak bisa dibuatkan order FamiStore lewat tombol (null = bisa). */
export const famistoreOrderBlockReason = (o: any): string | null => {
  if (!o || !isFamiStoreOrder('', o.platformOrder)) return 'Platform Order bukan FamiStore';
  if (isUnbilled(o)) return 'Kirim ulang tidak ditagih';
  if (o.buyerType !== 'langsung') return 'Bukan Direct Order';
  if (!isFamilyMart(o.pickupLogistics)) return 'Pengiriman bukan FamilyMart';
  if (billedOnParent(o)) return 'Nilainya NT$ 0, ditagih di SO induk';
  if (o.paymentMethod !== 'COD') return 'Pembayaran bukan COD';
  if (o.status && o.status !== 'draft') return 'Status SO bukan Pending';
  if (o.isDraft) return 'SO masih Draft, simpan dulu jadi Pending';
  if (isIncomplete(o)) return 'Lengkapi datanya dulu';
  return null;
};

/** Tombol manual: Nomor Order boleh sudah terisi (diganti nomor baru). */
export const isFamistoreManualCandidate = (o: any): boolean => famistoreOrderBlockReason(o) === null;
/** Pemantau otomatis: Nomor Order harus masih kosong. */
export const isFamistoreOrderCandidate = (o: any): boolean => isFamistoreManualCandidate(o) && !String(o.orderNumber ?? '').trim();

/**
 * Nama penerima untuk label 全家: aturan sama dengan iOPEN (nama depan, huruf besar, minimal 4 huruf), tapi boleh
 * sampai 10 huruf. Nama Mandarin dipakai utuh.
 */
export const famistoreReceiverName = (raw: unknown): string => iopenReceiverName(raw, 10);

/** 6 angka di Kode Toko dianggap 店舖號 dan 5 angka 服務編號; selain itu nama toko, mis. "全家新莊八德店", "新莊八德". */
export const famistoreStore = (raw: unknown): FamiStoreQuery => {
  const s = String(raw ?? '').normalize('NFKC').trim();
  const numbers = (digits: number) => [...new Set(s.match(new RegExp(`(?<!\\d)\\d{${digits}}(?!\\d)`, 'g')) || [])];
  const ids = numbers(6), services = ids.length ? [] : numbers(5);
  if (ids.length > 1 || services.length > 1) throw new Error(`Lebih dari satu nomor toko: ${s}`);
  const words = s.match(/[㐀-鿿豈-﫿]+/g) || [];
  // Alamat ikut tertulis: ambil kata yang memang nama toko (全家… atau …店)
  const word = words.find((w) => /^全家.+/.test(w)) || words.find((w) => /.店$/.test(w)) || (words.length === 1 ? words[0] : '');
  const full = word.replace(/^全家(便利商店)?/, '').replace(/門市$/, '');
  const names = full.length > 1 && full.endsWith('店') ? [full.slice(0, -1), full] : [full];
  const store = { ...(ids[0] ? { id: ids[0] } : {}), ...(services[0] ? { service: services[0] } : {}), names: names.filter(Boolean) };
  if (!store.id && !store.service && !store.names.length) throw new Error(`Kode Toko / Alamat tidak berisi nomor atau nama toko 全家: ${s || '(kosong)'}`);
  return store;
};

/** Batas 常溫 di 好賣+ (商品金額 + 運費金額) */
const MIN_AMOUNT = 60;
const MAX_AMOUNT = 20000;
export const famistoreAmount = (o: any): number => {
  const amount = iopenAmount(o);
  if (amount < MIN_AMOUNT || amount > MAX_AMOUNT) throw new Error(`Total NT$ ${amount} di luar batas FamiStore (NT$ ${MIN_AMOUNT}–${MAX_AMOUNT})`);
  return amount;
};

const PRODUCT_LENGTH = 50;
/** "S261227001 Bumi Manusia, Laskar Pelangi x2": kata pertama selalu nomor SO, extension mengenali order dari situ. */
export const famistoreProduct = (o: any): string => {
  const books = (o.items || [])
    .filter((it: any) => !it.markedTertinggal && !it.markedRefund)
    .map((it: any) => `${String(it.bookName || 'Buku').trim()}${it.qty > 1 ? ` x${it.qty}` : ''}`);
  const text = `${soCodeOf(o)} ${books.join(', ')}`.replace(/\s+/g, ' ').trim();
  const chars = [...text];
  return chars.length > PRODUCT_LENGTH ? chars.slice(0, PRODUCT_LENGTH).join('').trim() : text;
};

const soCodeOf = (o: any): string => String(o.orderCode || '').replace(/^#/, '').trim();

/** Semua data order dari SO; melempar Error dengan alasan yang bisa dibaca kalau ada yang tidak valid. */
export const buildFamiOrderData = (o: any): FamiOrderData => {
  const soCode = soCodeOf(o);
  if (!soCode || /\s/.test(soCode)) throw new Error('Nomor SO kosong atau berisi spasi');
  return {
    soCode,
    amount: famistoreAmount(o),
    name: famistoreReceiverName(o.customerName),
    phone: iopenPhone(o.phoneNumber),
    product: famistoreProduct(o),
    store: famistoreStore(o.pickupDetails),
  };
};

export const withFamiStore = ({ store: _, ...data }: FamiOrderData, found: FamiStoreFound): FamiOrderRequest => ({ ...data, storeId: found.id, storeName: found.name });

// Isi file contoh resmi (bulk-order-sample.xls) sampai baris judul: data mulai di baris 21, jadi urutannya dijaga sama
const SHEET = '大量匯單';
const NOTES: string[][] = [
  ['好賣+大量匯單'],
  ['匯入欄位說明'],
  ['1. 取件人姓名：(必填欄位) 取件時所看到名稱，請確實填寫'],
  ['2. 取件人手機：(必填欄位) 10 碼數字，勿使用「-」符號，請代入純數字值。例如：0987654321'],
  ['3. 取件門市：(必填欄位) 請填寫門市服務代號 6 碼數字，門市服務代號請從 https://www.family.com.tw/marketing/inquiry.aspx 查詢'],
  ['4. 商品金額：(必填欄位) 請填數字', '', '', '*常溫訂單總金額  60 ≦ (商品金額+運費金額) ≦20000'],
  ['5. 運費金額：(必填欄位) 請填寫數字', '', '', '*冷凍訂單總金額  180 ≦ (商品金額+運費金額) ≦5000'],
  ['6. 商品：(必填欄位)請賣家自行填入商品名稱。'],
  ['7. 溫層：(必填欄位)請填寫常溫或冷凍'],
  [],
  ['匯入檢核'],
  ['請在檔案填入訂單資料，一次最多可以上傳 500 筆訂單資料'],
  ['按下 「驗證」 後，本巨集會協助您檢查資料格式。'],
  ['注意事項：'],
  ['1. 必填欄位請務必帶值'],
  ['2. 請將每個欄位的儲存格格式設為 文字 ※重要'],
  ['3. 常溫訂單金額區間：60 ≦ (商品金額  + 運費金額) ≦ 20000.   冷凍訂單總金額  180 ≦ (商品金額+運費金額) ≦5000'],
  ['資料驗證成功，請存檔案並回賣場匯入'],
  ['', '', '', '', '', '', ''],
  ['取件人姓名', '取件人手機', '取件門市', '商品金額', '運費金額', '商品', '溫層'],
];

/** File .xls 大量匯入訂單 berisi satu order, sebagai base64. Semua sel berupa teks, seperti yang diminta 好賣+. */
export const buildFamiImportFile = (XLSX: typeof import('xlsx'), req: FamiOrderRequest): string => {
  const row = [req.name, req.phone, req.storeId, String(req.amount), '0', req.product, '常溫'];
  const sheet = XLSX.utils.aoa_to_sheet([...NOTES, row].map((cells) => cells.map((v) => ({ t: 's', v, z: '@' }))));
  return XLSX.write({ SheetNames: [SHEET], Sheets: { [SHEET]: sheet } }, { type: 'base64', bookType: 'biff8' });
};
