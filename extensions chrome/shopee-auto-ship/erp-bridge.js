// Jembatan antara halaman ERP (window.postMessage) dan service worker extension.
document.documentElement.dataset.kbiAutoShipExt = '6'; // versi protokol: 3 = PRINT_LABELS per bagian, 4 = AUTO_SHIP paralel (maks 3 tab per platform), 5 = PRINT_LABELS bagian famistore, 6 = bagian shopee-hilife

document.documentElement.dataset.kbiShopeePayment = '1'; // cek pelunasan Shopee (款項已完成轉帳 + 原始訂單進帳) tersedia
document.documentElement.dataset.kbiIopenPayment = '1'; // cek pelunasan iOPEN Mall (對帳單 匯款成功 + 撥款金額) tersedia
document.documentElement.dataset.kbiFamilymartPayment = '1'; // cek pelunasan FamilyMart (匯款成功 + 金額, per nomor resi) tersedia
document.documentElement.dataset.kbiFamistorePayment = '1'; // cek pelunasan FamiStore 好賣+ (撥款成功 + 付款金額) tersedia
document.documentElement.dataset.kbiFamistorePayouts = '1'; // baca ongkir dan 跨行匯費 tiap pencairan 好賣+ tersedia
document.documentElement.dataset.kbiIopenPayouts = '1'; // baca 跨行匯費 tiap pencairan iOPEN Mall tersedia

document.documentElement.dataset.kbiShopeeImport = '2'; // tarik order 待出貨 Shopee ke Sales Orders (2 = progres + Batal)

document.documentElement.dataset.kbiIopenOrder = '1'; // Auto Order iOPEN Mall untuk SO 7-Eleven COD (iopen-order-bg.js)

document.documentElement.dataset.kbiAutoCheck = '1'; // cek pelunasan otomatis sekali sehari (auto-check-bg.js)

document.documentElement.dataset.kbiTransferResi = '1'; // buat resi 7-ELEVEN / FamilyMart untuk order yang bukan COD (transfer-resi-bg.js)

const FORWARDED = ['AUTO_SHIP', 'PRINT_LABELS', 'SHOPEE_PAYMENT', 'IOPEN_PAYMENT', 'FAMILYMART_PAYMENT', 'FAMISTORE_PAYMENT', 'FAMISTORE_PAYOUTS', 'IOPEN_PAYOUTS', 'SHOPEE_IMPORT', 'SHOPEE_IMPORT_CANCEL', 'IOPEN_ORDER', 'IOPEN_ORDER_PENDING', 'IOPEN_ORDER_ACK', 'TRANSFER_RESI', 'TRANSFER_RESI_PENDING', 'TRANSFER_RESI_ACK', 'AUTO_CHECK_STARTED', 'AUTO_CHECK_DONE'];

window.addEventListener('message', (event) => {
  if (event.source !== window) return;
  const msg = event.data;
  if (!msg || msg.source !== 'kbi-erp') return;
  if (msg.type === 'SHIP_ORDER') {
    // Urutan modal ERP (dipakai saat 下載所選文件 di Shopee), judul buku per order (ditulis di bawah label),
    // dan nomor resi -> nomor order (label 7-11 / iOPEN dicocokkan lewat teksnya)
    chrome.storage.local.set({ kbiShipOrder: msg.orders || [], kbiShipBooks: msg.books || {}, kbiShipResi: msg.resi || {} });
    return;
  }
  if (msg.type === 'SHIP_BOOKS') {
    // Judul buku semua order yang belum selesai (dari Sales Orders), untuk label yang dicetak di luar modal ERP
    chrome.storage.local.set({ kbiAllBooks: msg.books || {}, kbiAllResi: msg.resi || {}, kbiAllBooksAt: Date.now() });
    return;
  }
  if (!FORWARDED.includes(msg.type)) return;
  const { source, ...payload } = msg;
  chrome.runtime.sendMessage(payload).catch((err) => {
    window.postMessage({ source: 'kbi-ext', type: 'KBI_RESULT', id: msg.id, ok: false, error: `Extension error: ${err.message}` }, '*');
  });
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'NEED_BOOKS') {
    // Halaman label butuh judul buku: ERP (LabelBooksResponder) menjawab dengan SHIP_BOOKS
    window.postMessage({ source: 'kbi-ext', type: 'KBI_NEED_BOOKS' }, '*');
    sendResponse(true);
    return;
  }
  if (msg?.type === 'PROGRESS') {
    window.postMessage({ source: 'kbi-ext', type: 'KBI_PROGRESS', id: msg.id, text: msg.text }, '*');
    return;
  }
  if (msg?.type !== 'RESULT') return;
  const { type, ...result } = msg;
  window.postMessage({ source: 'kbi-ext', type: 'KBI_RESULT', ...result }, '*');
});
