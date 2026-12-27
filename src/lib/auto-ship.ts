// Komunikasi dengan Chrome extension "KBI Auto 出貨" (folder "extensions chrome/shopee-auto-ship").
// Extension menandai <html data-kbi-auto-ship-ext="<versi protokol>"> dan menjawab lewat window.postMessage.

import type { SalesOrder } from '../types';

const SHIP_TIMEOUT_MS = 90000;
// Cetak menunggu user menekan Print di beberapa dialog cetak
const PRINT_TIMEOUT_MS = 30 * 60000;
const PROTOCOL_VERSION = 3;

export type AutoShipPlatform = 'shopee' | 'iopen' | 'famistore';

export const AUTO_SHIP_LABELS: Record<AutoShipPlatform, { site: string; action: string }> = {
  shopee: { site: 'Shopee', action: '安排出貨' },
  iopen: { site: 'iOPEN Mall', action: '取寄件編號' },
  famistore: { site: 'FamiStore', action: '取寄件編號' },
};

export const isAutoShipExtensionInstalled = (): boolean =>
  Number(document.documentElement.dataset.kbiAutoShipExt) >= PROTOCOL_VERSION;

/**
 * Jumlah order yang boleh diproses bersamaan oleh "Action Semua". Extension protokol 4 menjalankan maks 3
 * order bersamaan per platform, tiap order di tab kerja sendiri (MAX_PARALLEL_SHIP di background.js - samakan angkanya); versi lama memproses
 * satu per satu, jadi permintaan yang dikirim sekaligus akan kena timeout saat mengantre.
 */
export const AUTO_SHIP_PARALLEL = 3;
export const autoShipConcurrency = (): number =>
  Number(document.documentElement.dataset.kbiAutoShipExt) >= 4 ? AUTO_SHIP_PARALLEL : 1;

export interface PrintStepResult {
  label: string;
  ok: boolean;
  printed: number;
  error?: string;
}

/** Bagian cetak label: Shopee 蝦皮店到店, Shopee 7-ELEVEN, Shopee 全家, Shopee 萊爾富, iOPEN Mall, FamiStore (全家 好賣+) */
export type PrintSection = 'shopee-store' | 'shopee-711' | 'shopee-fami' | 'shopee-hilife' | 'iopen' | 'famistore';

export const PRINT_SECTION_LABELS: Record<PrintSection, string> = {
  'shopee-store': 'Shopee 蝦皮店到店',
  'shopee-711': 'Shopee 7-ELEVEN',
  'shopee-fami': 'Shopee 全家',
  'shopee-hilife': 'Shopee 萊爾富',
  iopen: 'iOPEN Mall',
  famistore: 'FamiStore',
};

/** Extension protokol 5 ke atas bisa mencetak label FamiStore (好賣+) */
const FAMISTORE_PROTOCOL_VERSION = 5;
/** Extension protokol 6 ke atas bisa mencetak label Shopee 萊爾富 (Hi-Life) */
const HILIFE_PROTOCOL_VERSION = 6;

/**
 * Order FamiStore (全家 好賣+, famistore.famiport.com.tw): hanya yang Platform Order-nya "FamiStore"
 * (order FamilyMart biasa tidak, walau nomor ordernya mirip).
 */
export const isFamiStoreOrder = (_orderNo: string, platform?: string): boolean =>
  (platform || '').toLowerCase().replace(/[\s\-_.]+/g, '') === 'famistore';

export interface PrintLabelsResult {
  steps: PrintStepResult[];
  /** Order modal yang tidak ditemukan di halaman cetak situsnya */
  missing: string[];
}

// Kirim permintaan ke extension dan tunggu balasan KBI_RESULT dengan id yang sama
/** Permintaan tidak pernah diterima extension: aman diulang, tidak ada yang dikerjakan. */
export class ExtensionNoResponse extends Error {}

const callExtension = (
  type: string,
  payload: Record<string, unknown>,
  timeoutMs: number,
  timeoutMessage: string,
  opts: { id?: string; onProgress?: (text: string) => void; ackTimeoutMs?: number } = {}
): Promise<any> => {
  if (!isAutoShipExtensionInstalled()) {
    return Promise.reject(new Error('Extension KBI Auto 出貨 belum terpasang / perlu di-reload di Chrome'));
  }

  const id = opts.id || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      window.removeEventListener('message', onMessage);
      clearTimeout(timer);
      clearTimeout(ackTimer);
    };
    const onMessage = (event: MessageEvent) => {
      const msg = event.data;
      if (event.source !== window || msg?.source !== 'kbi-ext' || msg.id !== id) return;
      clearTimeout(ackTimer);
      if (msg.type === 'KBI_PROGRESS') {
        opts.onProgress?.(msg.text);
        return;
      }
      if (msg.type !== 'KBI_RESULT') return;
      cleanup();
      resolve(msg);
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(timeoutMessage));
    }, timeoutMs);
    // Tanpa kabar sama sekali: permintaan tidak sampai ke extension (belum di-reload / sedang di-reload)
    const ackTimer = opts.ackTimeoutMs
      ? setTimeout(() => {
          cleanup();
          reject(new ExtensionNoResponse('Extension tidak merespons. Reload extension KBI Auto 出貨 di chrome://extensions, refresh ERP, lalu coba lagi.'));
        }, opts.ackTimeoutMs)
      : undefined;

    window.addEventListener('message', onMessage);
    window.postMessage({ source: 'kbi-erp', type, id, ...payload }, '*');
  });
};

/**
 * Tentukan situs dari format nomor order (bukan dari kolom platform, yang bisa tercatat 7-Eleven dll.):
 * - Shopee: 14 karakter, diawali tanggal YYMMDD, mis. 260922PH3B4R6P
 * - iOPEN Mall: 9 angka, mis. 503397944
 * - FamiStore: diawali L, mis. L26C2709N6, dan hanya kalau Platform Order-nya FamiStore
 */
export const getAutoShipPlatform = (orderNo: string, platformOrder?: string): AutoShipPlatform | null => {
  const no = orderNo.trim().toUpperCase();
  if (isFamiStoreOrder(no, platformOrder) && /^L[A-Z0-9]{1,9}$/.test(no)) return 'famistore';
  if (/^\d{6}[A-Z0-9]{8}$/.test(no)) return 'shopee';
  if (/^\d{9}$/.test(no)) return 'iopen';
  return null;
};

/** Ambil nomor resi lewat extension (Shopee: 安排出貨, iOPEN Mall dan FamiStore: 取寄件編號). */
export const requestTrackingNumber = async (platform: AutoShipPlatform, orderNo: string): Promise<string> => {
  const site = AUTO_SHIP_LABELS[platform].site;
  // Extension lama tidak mengenal FamiStore
  if (platform === 'famistore' && !isFamistoreOrderAvailable()) throw new Error(FAMISTORE_EXTENSION_NEEDED);
  const msg = await callExtension('AUTO_SHIP', { platform, orderNo }, SHIP_TIMEOUT_MS, `Timeout menunggu ${site}`);
  if (msg.ok && msg.resi) return msg.resi;
  throw new Error(msg.error || `Gagal mengambil nomor resi dari ${site}`);
};

/**
 * Bagian cetak untuk satu order, atau null kalau labelnya tidak dicetak lewat extension.
 * iOPEN dari nomor order; FamiStore dari Platform Order; Shopee dari nomor resi:
 * TW…/SPX… = 蝦皮店到店, 1 huruf + 11 angka = 7-ELEVEN, 11 angka = 全家,
 * 1 angka + 3 huruf/angka + 8 angka = 萊爾富 (mis. 6SWK24101238).
 */
export const getPrintSection = (orderNo: string, resi: string, platformOrder?: string): PrintSection | null => {
  const cleanResi = resi.replace(/[\s\-_.]+/g, '').toUpperCase();
  if (!cleanResi) return null;
  if (isFamiStoreOrder(orderNo, platformOrder)) return 'famistore';
  const platform = getAutoShipPlatform(orderNo);
  if (platform === 'iopen') return 'iopen';
  if (platform !== 'shopee') return null;
  if (/^(TW|SPX)/.test(cleanResi)) return 'shopee-store';
  if (/^[A-Z]\d{11}$/.test(cleanResi)) return 'shopee-711';
  if (/^\d{11}$/.test(cleanResi)) return 'shopee-fami';
  if (/^\d(?=\d*[A-Z])[A-Z0-9]{3}\d{8}$/.test(cleanResi)) return 'shopee-hilife';
  return null;
};

/**
 * Beri tahu extension urutan order di modal, supaya label dari 下載所選文件 Shopee tersusun sama,
 * beserta judul buku per order (ditulis bernomor di bawah label) dan nomor resinya (label yang tidak
 * memuat nomor order dicocokkan lewat resi).
 */
export const publishShipOrder = (orders: { orderNo: string; resi: string; books: string[] }[]): void => {
  const list = orders.map(o => ({ ...o, orderNo: o.orderNo.trim().toUpperCase() })).filter(o => o.orderNo);
  window.postMessage({
    source: 'kbi-erp',
    type: 'SHIP_ORDER',
    orders: list.map(o => o.orderNo),
    books: Object.fromEntries(list.map(o => [o.orderNo, o.books])),
    resi: Object.fromEntries(list.map(o => [o.resi.replace(/[^0-9A-Za-z]/g, '').toUpperCase(), o.orderNo]).filter(([r]) => r)),
  }, '*');
};

/** Judul buku yang ikut dikemas (tanpa barang tertinggal / refund) untuk ditulis di bawah label. */
export const getLabelBooks = (items?: { bookName?: string; qty: number; markedTertinggal?: boolean; markedRefund?: boolean }[]): string[] =>
  (items || [])
    .filter(it => !it.markedTertinggal && !it.markedRefund)
    .map(it => `${(it.bookName || '-').trim()}${it.qty > 1 ? ` ×${it.qty}` : ''}`);

/** Status order yang labelnya masih mungkin dicetak */
export const LABEL_BOOK_STATUSES: SalesOrder['status'][] = ['draft', 'confirmed', 'packed', 'shipped'];

/**
 * Judul buku semua order yang belum selesai, supaya label yang dicetak di luar modal Proses Massal (tombol resi per order,
 * atau 下載所選文件 langsung di Shopee) juga berjudul. Data dari modal tetap diutamakan extension.
 */
export const publishLabelBooks = (orders: SalesOrder[]): void => {
  const list = orders
    .filter(o => o.orderNumber?.trim() && (LABEL_BOOK_STATUSES as string[]).includes(o.status))
    // Nomor order bisa dobel (SO susulan): yang belum dikirim menang
    .sort((a, b) => Number(b.status === 'shipped') - Number(a.status === 'shipped'))
    .map(o => ({
      orderNo: (o.orderNumber || '').trim().toUpperCase(),
      resi: String(o.shipment?.shippingNumber || (o as any).shippingNumber || ''),
      books: getLabelBooks(o.items),
    }))
    .filter(o => o.books.length > 0);
  window.postMessage({
    source: 'kbi-erp',
    type: 'SHIP_BOOKS',
    books: Object.fromEntries(list.map(o => [o.orderNo, o.books])),
    resi: Object.fromEntries(list.map(o => [o.resi.replace(/[^0-9A-Za-z]/g, '').toUpperCase(), o.orderNo]).filter(([r]) => r)),
  }, '*');
};

/** Cetak label untuk order-order ini; tiap bagian berjalan bersamaan di tab sendiri. */
export const requestPrintLabels = async (orders: { orderNo: string; section: PrintSection }[]): Promise<PrintLabelsResult> => {
  const sections: Record<PrintSection, string[]> = { 'shopee-store': [], 'shopee-711': [], 'shopee-fami': [], 'shopee-hilife': [], iopen: [], famistore: [] };
  for (const o of orders) sections[o.section].push(o.orderNo.trim().toUpperCase());
  if (sections.famistore.length > 0 && Number(document.documentElement.dataset.kbiAutoShipExt) < FAMISTORE_PROTOCOL_VERSION) {
    throw new Error('Print FamiStore perlu extension KBI Auto 出貨 versi terbaru: reload extension di chrome://extensions, refresh ERP, lalu coba lagi.');
  }
  if (sections['shopee-hilife'].length > 0 && Number(document.documentElement.dataset.kbiAutoShipExt) < HILIFE_PROTOCOL_VERSION) {
    throw new Error('Print 萊爾富 perlu extension KBI Auto 出貨 versi terbaru: reload extension di chrome://extensions, refresh ERP, lalu coba lagi.');
  }
  const msg = await callExtension('PRINT_LABELS', { sections }, PRINT_TIMEOUT_MS, 'Timeout menunggu proses cetak');
  if (!msg.ok) throw new Error(msg.error || 'Gagal mencetak label');
  return { steps: msg.results || [], missing: msg.missing || [] };
};

/** Ringkasan hasil cetak untuk ditampilkan ke user. */
export const formatPrintResult = ({ steps, missing }: PrintLabelsResult): { text: string; ok: boolean } => {
  const parts = steps.map(r => (r.ok ? `${r.label}: ${r.printed}` : `${r.label}: gagal (${r.error})`));
  return {
    text: (parts.length ? parts.join(' · ') : 'Tidak ada label untuk dicetak') + (missing.length ? ` · tidak ditemukan: ${missing.join(', ')}` : ''),
    ok: steps.every(r => r.ok) && missing.length === 0,
  };
};

/** Platform yang pelunasannya bisa dicek lewat extension (dataset diset erp-bridge.js) */
export type PaymentPlatform = Exclude<AutoShipPlatform, 'famistore'> | 'familymart';

export const PAYMENT_PLATFORM_LABELS: Record<PaymentPlatform, string> = {
  shopee: 'Shopee',
  iopen: 'iOPEN Mall',
  familymart: 'FamilyMart',
};
const PAYMENT_DATASET: Record<PaymentPlatform, string> = { shopee: 'kbiShopeePayment', iopen: 'kbiIopenPayment', familymart: 'kbiFamilymartPayment' };
const PAYMENT_MESSAGE: Record<PaymentPlatform, string> = { shopee: 'SHOPEE_PAYMENT', iopen: 'IOPEN_PAYMENT', familymart: 'FAMILYMART_PAYMENT' };

export const isPaymentCheckAvailable = (platform: PaymentPlatform): boolean =>
  isAutoShipExtensionInstalled() && document.documentElement.dataset[PAYMENT_DATASET[platform]] === '1';

export interface PlatformPaymentInfo {
  /** Shopee: 訂單歷史 berisi 款項已完成轉帳 · iOPEN: 對帳單 berstatus 匯款成功 · FamilyMart: 匯款狀態 匯款成功 */
  transferred: boolean;
  /** Tanggal 款項已完成轉帳 / 匯款時間 / 匯款成功(…), YYYY-MM-DD */
  paidDate?: string;
  /** Shopee 原始訂單進帳 / iOPEN 撥款金額 / FamilyMart 金額 (NT$, bukan sen) */
  amount?: number;
  /** iOPEN 訂單金額: yang dibayar pembeli (NT$). Extension v1.22.0 ke atas */
  orderAmount?: number | null;
  /** iOPEN: total 物流處理費 + 金流手續費 + 行銷… di 對帳單詳情 (NT$) */
  platformFee?: number | null;
  /** Status di situs kalau belum lunas (mis. 匯款中) */
  status?: string;
}

/**
 * Cek pelunasan order lewat extension. Shopee: detail order (訂單歷史 + 原始訂單進帳).
 * iOPEN Mall: 對帳單 yang memuat order, berstatus 匯款成功 → 對帳單詳情 → 撥款金額.
 * FamilyMart: `orderNo` = nomor resi (寄件編號) → 訂單／匯款查詢 → 匯款狀態 + 金額.
 */
export const requestPlatformPayment = async (platform: PaymentPlatform, orderNo: string): Promise<PlatformPaymentInfo> => {
  const site = PAYMENT_PLATFORM_LABELS[platform];
  const msg = await callExtension(PAYMENT_MESSAGE[platform], { orderNo: orderNo.trim().toUpperCase() }, SHIP_TIMEOUT_MS, `Timeout menunggu ${site}`);
  if (msg.ok && msg.payment) return msg.payment;
  throw new Error(msg.error || `Gagal membaca pelunasan ${site}`);
};

/**
 * Biaya platform (sen) yang dipotong situs tapi belum tercatat di SO, mis. 金流手續費 2,5% iOPEN.
 * 0 kalau selisihnya tidak bisa dijelaskan sepenuhnya oleh biaya: yang dibayar pembeli harus sama dengan ERP,
 * dan 訂單金額 - biaya harus persis sama dengan 撥款金額 (tanpa refund, kupon, dsb).
 */
export const unrecordedPlatformFeeCents = (
  order: { totalPrice?: number; platformFee?: number; amountPaid?: number; writtenOff?: number },
  info: PlatformPaymentInfo
): number => {
  if (info.orderAmount == null || info.platformFee == null || !info.amount || info.amount <= 0) return 0;
  if (order.amountPaid || order.writtenOff) return 0;
  const cents = (ntd: number) => Math.round(ntd * 100);
  const buyerPaid = (order.totalPrice || 0) + (order.platformFee || 0);
  if (cents(info.orderAmount) !== buyerPaid) return 0;
  if (cents(info.orderAmount) - cents(info.platformFee) !== cents(info.amount)) return 0;
  return Math.max(0, (order.totalPrice || 0) - cents(info.amount));
};

export const isShopeeImportAvailable = (): boolean =>
  isAutoShipExtensionInstalled() && Number(document.documentElement.dataset.kbiShopeeImport) >= 2; // 2 = progres + Batal

export interface ShopeeImportResult {
  /** Order 待處理 yang detailnya terbaca (order di `skip` tidak dibuka) */
  orders: import('./shopee-import').ShopeeImportOrder[];
  /** Order yang detailnya gagal dibaca (tidak disimpan; ikut ditarik lagi lain kali) */
  errors: { sn: string; error: string }[];
  /** Jumlah order di daftar Shopee, dan jumlah yang dilewati karena sudah ada di ERP */
  listed: number;
  skipped: number;
  /** Jumlah 待處理 menurut Shopee (untuk memastikan semua halaman terbaca) */
  expected: number | null;
  /** Dihentikan sebelum selesai (Batal / tab Shopee ditutup / waktu habis); `orders` berisi yang sudah terbaca */
  cancelled?: string;
}

const IMPORT_TIMEOUT_MS = 25 * 60000;
let currentImportId: string | null = null;

/**
 * Buka Seller Center di tab latar belakang dan baca semua order 待出貨 (待處理).
 * `skip` = nomor order yang sudah ada di ERP (detailnya tidak dibuka). `onProgress` menerima teks progres.
 */
export const requestShopeeOrders = async (skip: string[], onProgress?: (text: string) => void): Promise<ShopeeImportResult> => {
  const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  currentImportId = id;
  try {
    const msg = await callExtension('SHOPEE_IMPORT', { skip }, IMPORT_TIMEOUT_MS, 'Timeout menarik order Shopee', { id, onProgress });
    if (!msg.ok) throw new Error(msg.error || 'Gagal menarik order Shopee');
    return {
      orders: msg.orders || [],
      errors: msg.errors || [],
      listed: msg.listed || 0,
      skipped: msg.skipped || 0,
      expected: msg.expected ?? null,
      cancelled: msg.cancelled ? msg.note || 'Dibatalkan' : undefined,
    };
  } finally {
    if (currentImportId === id) currentImportId = null;
  }
};

/** Hentikan penarikan yang sedang berjalan; order yang sudah terbaca tetap dikembalikan ke requestShopeeOrders. */
export const cancelShopeeImport = (): void => {
  if (currentImportId) window.postMessage({ source: 'kbi-erp', type: 'SHOPEE_IMPORT_CANCEL', id: currentImportId }, '*');
};

export const isIopenOrderAvailable = (): boolean =>
  isAutoShipExtensionInstalled() && document.documentElement.dataset.kbiIopenOrder === '1';

/** Hasil membuat order dari extension (iopen-order-bg.js, famistore-order-bg.js) */
export interface IopenOrderResult {
  ok: boolean;
  state: 'done' | 'failed' | 'unknown';
  orderNo?: string;
  error?: string;
  items?: string[];
  /** Tombol 前往結帳 terakhir sudah ditekan */
  submitted?: boolean;
  dryRun?: boolean;
  /** Isian checkout yang terbaca ulang (nama, HP, toko, 備註, total) */
  preview?: Record<string, string | number>;
  soCode?: string;
  /** FamiStore: order SO ini ternyata sudah ada, jadi tidak dibuat lagi */
  reused?: boolean;
}

const IOPEN_ORDER_TIMEOUT_MS = 12 * 60000; // termasuk antre di belakang order lain

/**
 * Buat order di toko iOPEN Mall lewat extension. `dryRun` berhenti sebelum 前往結帳 terakhir
 * (keranjang dikosongkan lagi) dan mengembalikan isian checkout di `preview`.
 */
export const requestIopenOrder = async (
  soId: string,
  req: import('./iopen-order').IopenOrderRequest,
  opts: { dryRun?: boolean; onProgress?: (text: string) => void } = {}
): Promise<IopenOrderResult> => {
  const msg = await callExtension('IOPEN_ORDER', { soId, req, dryRun: !!opts.dryRun }, IOPEN_ORDER_TIMEOUT_MS, 'Timeout menunggu iOPEN Mall', {
    onProgress: opts.onProgress,
    ackTimeoutMs: 20000,
  });
  return {
    ok: !!msg.ok,
    state: msg.state || (msg.ok ? 'done' : 'failed'),
    orderNo: msg.orderNo,
    error: msg.error,
    items: msg.items,
    submitted: msg.submitted,
    dryRun: msg.dryRun,
    preview: msg.preview,
    soCode: msg.soCode,
  };
};

/** Hasil order sungguhan yang disimpan extension tapi belum dikonfirmasi tercatat di SO (per id SO). */
export const fetchPendingIopenResults = async (): Promise<{ results: Record<string, IopenOrderResult>; busySoId: string | null }> => {
  const msg = await callExtension('IOPEN_ORDER_PENDING', {}, 15000, 'Timeout membaca hasil Auto Order iOPEN');
  return { results: msg.results || {}, busySoId: msg.busy || null };
};

/** Hasil sudah tercatat di SO: extension boleh melupakannya. */
export const ackIopenResult = (soId: string): void => {
  window.postMessage({ source: 'kbi-erp', type: 'IOPEN_ORDER_ACK', soId }, '*');
};

export const isFamistoreOrderAvailable = (): boolean =>
  isAutoShipExtensionInstalled() && document.documentElement.dataset.kbiFamistoreOrder === '1';
export const FAMISTORE_EXTENSION_NEEDED = 'FamiStore perlu extension KBI Auto 出貨 versi 1.24.0: reload extension di chrome://extensions, refresh ERP, lalu coba lagi.';

const FAMISTORE_TIMEOUT_MS = 5 * 60000; // termasuk antre di belakang pekerjaan FamiStore lain

/** Cari toko di peta resmi 全家 lewat extension; gagal kalau tidak ada yang cocok persis. */
export const requestFamiStore = async (
  store: import('./famistore-order').FamiStoreQuery,
  onProgress?: (text: string) => void
): Promise<import('./famistore-order').FamiStoreFound> => {
  const msg = await callExtension('FAMI_STORE', { store }, FAMISTORE_TIMEOUT_MS, 'Timeout mencari toko di peta 全家', { onProgress, ackTimeoutMs: 20000 });
  if (msg.ok && msg.store) return msg.store;
  throw new Error(msg.error || 'Toko 全家 tidak ditemukan');
};

/** Buat order di 好賣+ lewat 大量匯入訂單. `dryRun` berhenti sebelum file dikirim. */
export const requestFamistoreOrder = async (
  soId: string,
  req: import('./famistore-order').FamiOrderRequest,
  b64: string,
  opts: { dryRun?: boolean; onProgress?: (text: string) => void } = {}
): Promise<IopenOrderResult> => {
  const msg = await callExtension('FAMI_ORDER', { soId, req, b64, dryRun: !!opts.dryRun }, FAMISTORE_TIMEOUT_MS, 'Timeout menunggu FamiStore', {
    onProgress: opts.onProgress,
    ackTimeoutMs: 20000,
  });
  return { ok: !!msg.ok, state: msg.state || 'failed', orderNo: msg.orderNo, error: msg.error, submitted: msg.submitted, dryRun: msg.dryRun, soCode: msg.soCode, reused: msg.reused };
};

/** Hasil order FamiStore yang disimpan extension tapi belum tercatat di SO (per id SO). */
export const fetchPendingFamistoreResults = async (): Promise<{ results: Record<string, IopenOrderResult> }> => {
  const msg = await callExtension('FAMI_ORDER_PENDING', {}, 15000, 'Timeout membaca hasil order FamiStore');
  return { results: msg.results || {} };
};

export const ackFamistoreResult = (soId: string): void => {
  window.postMessage({ source: 'kbi-erp', type: 'FAMI_ORDER_ACK', soId }, '*');
};
