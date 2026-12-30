// Dua jenis job:
// - ship : (action 'ship') ambil nomor resi satu order, atau (action 'payment') cek pelunasan satu order:
//          Shopee (款項已完成轉帳 + 原始訂單進帳 di halaman detail order) / iOPEN Mall (對帳單 匯款成功 + 撥款金額) /
//          FamilyMart 店到店取貨付款 (訂單／匯款查詢: 匯款成功(tanggal) + 金額, dicari lewat nomor resi) /
//          FamiStore 好賣+ (賣家訂單 → rincian order: 撥款資訊 + 付款金額).
//          (action 'payouts') potongan tiap pencairan: FamiStore 賣家帳務 (ongkir dan 跨行匯費) / iOPEN 對帳單 (跨行匯費).
//          Ambil nomor resi (Shopee 安排出貨 / iOPEN Mall 取寄件編號), maks MAX_PARALLEL_SHIP order bersamaan
//          per platform, masing-masing di tab kerja sendiri yang dipakai ulang (cek pelunasan tetap satu per satu
//          per platform). Shopee: order berikutnya dicari langsung di halaman yang sudah terbuka TANPA refresh
//          (refresh hanya kalau halaman belum siap / pencarian di tempat gagal).
//          Tab kerja ditutup setelah 1 menit tidak dipakai.
// - print: cetak label order dari modal ERP, satu job cetak dalam satu waktu. Di dalamnya Shopee 蝦皮店到店,
//          Shopee 7-ELEVEN, dan iOPEN Mall berjalan bersamaan, masing-masing di tab sendiri di jendela ERP.
//          Job cetak tidak menunggu job ship (dan sebaliknya).
const IOPEN_ADMWEB = 'https://sales.iopenmall.tw/050497/admweb/admweb.main.php';
// FamiStore (全家 好賣+): 賣家訂單 tab 全部; famistore.js mencari tiap order (訂單編號) lalu membuka halaman label 列印寄件標籤
const FAMISTORE_ORDERS_URL = 'https://famistore.famiport.com.tw/middle/order-mgmt/common-order/?sortOrder=-1';
// 帳務管理 → 賣家帳務: daftar pencairan
const FAMISTORE_PAYOUTS_URL = 'https://famistore.famiport.com.tw/middle/accounting-mgmt/seller-accounting';
const SHIP_TIMEOUT_MS = 60000; // per order, juga untuk cek pelunasan Shopee
const PRINT_STEP_TIMEOUT_MS = 90000; // sampai dialog cetak muncul
const PRINT_DIALOG_TIMEOUT_MS = 10 * 60000; // menunggu user menekan Print / Cancel

const SITES = {
  shopee: { label: 'Shopee Seller Center' },
  iopen: { label: 'iOPEN Mall 賣家中心' },
  familymart: { label: 'FamilyMart 取貨付款匯款查詢' },
  famistore: { label: 'FamiStore 好賣+ (famistore.famiport.com.tw)' },
};

// iOPEN: cek pelunasan dimulai dari 帳務管理 → 對帳單 (iopen.js membaca semua 對帳單 sekali, dipakai untuk semua order)
const IOPEN_STATEMENT_URL = `${IOPEN_ADMWEB}?action=account_statement_pic`;
// FamilyMart: halaman ini memuat iframe www.fami.life/C2C (familymart.js) dengan sesi login
const FAMILYMART_QUERY_URL = 'https://fmec.famiport.com.tw/FP_Entrance/QueryPay';
const jobUrl = (job) => {
  if (job.platform === 'familymart') return FAMILYMART_QUERY_URL;
  if (job.platform === 'famistore') return job.action === 'payouts' ? FAMISTORE_PAYOUTS_URL : FAMISTORE_ORDERS_URL;
  if (job.platform === 'iopen' && job.action !== 'ship') return IOPEN_STATEMENT_URL;
  return SHIP_URL[job.platform](job.orderNo);
};

const SHIP_URL = {
  shopee: () => 'https://seller.shopee.tw/portal/sale/order',
  // 新訂單 (待出貨, order_status=11) dengan pencarian 訂單編號
  iopen: (orderNo) =>
    `${IOPEN_ADMWEB}?action=order_control_pic&order_status=11&search_type=order_uid&s_data=${encodeURIComponent(orderNo)}#tab11`,
};

// 批次出貨 → 下載出貨文件, 訂單狀態 已處理, 訂單出貨天數 全部, per 物流方式
const shopeeMassUrl = (method) =>
  `https://seller.shopee.tw/portal/sale/mass/ship?mass_shipment_tab=301&filter.shipping_method=${method}&filter.order_process_status=2&filter.pre_order=0`;
const IOPEN_BATCH_URL = `${IOPEN_ADMWEB}?action=order_control_batch_pic&order_status=21#tab21`;

// Paralel (erp-bridge.js mengumumkan protokol 4; ERP mengirim maks AUTO_SHIP_PARALLEL - samakan angkanya).
const MAX_PARALLEL_SHIP = 3;
const WORKER_IDLE_CLOSE_MS = 60000;
const LOGIN_CHECK_MS = 6000; // halaman selesai dimuat tapi skrip tidak aktif -> kemungkinan halaman login
const workerTabs = { shopee: [], iopen: [], familymart: [], famistore: [] }; // platform -> [{ tabId, job }] tab kerja
const shipQueue = [];
const shipActive = new Set(); // job ship yang sedang berjalan
let workerIdleTimer = null;

const printQueue = [];
let current = null; // job print yang sedang berjalan

// Tarik order Shopee (SHOPEE_IMPORT): satu job dalam satu waktu, di tab latar belakang sendiri
// 待出貨 → 待處理, urutan 訂單確認時間 (最新到最舊)
const IMPORT_LIST_URL = 'https://seller.shopee.tw/portal/sale/order?type=toship&source=to_process&sort_by=confirmed_date_desc';
const IMPORT_PAGE_TIMEOUT_MS = 40000; // halaman daftar / detail sampai skrip siap
const IMPORT_JOB_TIMEOUT_MS = 20 * 60000;
const importQueue = [];
let importCurrent = null;
const importWaiters = new Map(); // tabId -> { page, resolve }

// Chrome mematikan service worker yang menganggur ~30 detik, sehingga status job hilang (mis. saat user
// lama di dialog cetak). Selama ada job, panggil API extension berkala supaya service worker tetap hidup.
let keepAlive = null;
// Tetap hidup juga selama tab kerja menunggu ditutup (timer idle hilang kalau service worker dimatikan)
const hasWorkerTab = () => Object.values(workerTabs).some((pool) => pool.length > 0);
const syncKeepAlive = () => setKeepAlive(Boolean(current) || shipActive.size > 0 || shipQueue.length > 0 || hasWorkerTab() || Boolean(importCurrent) || importQueue.length > 0);
const shipJobOfTab = (tabId) => [...shipActive].find((j) => j.tabId === tabId) || null;
function setKeepAlive(on) {
  if (on && !keepAlive) keepAlive = setInterval(() => chrome.runtime.getPlatformInfo(), 20000);
  if (!on && keepAlive) {
    clearInterval(keepAlive);
    keepAlive = null;
  }
}

const PAYMENT_PLATFORM = { SHOPEE_PAYMENT: 'shopee', IOPEN_PAYMENT: 'iopen', FAMILYMART_PAYMENT: 'familymart', FAMISTORE_PAYMENT: 'famistore' };
const PAYOUT_PLATFORM = { FAMISTORE_PAYOUTS: 'famistore', IOPEN_PAYOUTS: 'iopen' };

const stepOfTab = (tabId) => (current?.kind === 'print' ? current.steps.find((s) => s.tabId === tabId && !s.result) : null);

// Tab ERP yang terbuka (sama dengan content_scripts erp-bridge.js di manifest.json)
const ERP_URLS = chrome.runtime.getManifest().content_scripts.find((c) => c.js.includes('erp-bridge.js')).matches;

// Extension baru dipasang / di-reload: tab ERP yang sudah terbuka masih memakai jembatan lama yang sudah putus.
// Pasang lagi supaya tidak perlu refresh ERP.
chrome.runtime.onInstalled.addListener(async () => {
  for (const tab of await chrome.tabs.query({ url: ERP_URLS })) {
    chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['erp-bridge.js'] }).catch(() => {});
  }
});

// Halaman label meminta judul buku terbaru ke semua tab ERP. Jawaban = jumlah tab ERP yang tersambung.
async function askErpForBooks() {
  const tabs = await chrome.tabs.query({ url: ERP_URLS });
  const sent = await Promise.all(tabs.map((t) => chrome.tabs.sendMessage(t.id, { type: 'NEED_BOOKS' }).then(() => true, () => false)));
  return sent.filter(Boolean).length;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const tabId = sender.tab?.id;

  if (msg.type === 'NEED_BOOKS') {
    askErpForBooks().then(sendResponse, () => sendResponse(0));
    return true;
  }

  if (msg.type === 'SHOPEE_IMPORT') {
    importQueue.push({ id: msg.id, skip: new Set(msg.skip || []), erpTabId: tabId, erpWindowId: sender.tab.windowId });
    pumpImport();
    return;
  }
  if (msg.type === 'SHOPEE_IMPORT_CANCEL') {
    // Batal dari ERP: order yang sudah terbaca tetap dikirim; job yang masih mengantre dibuang
    const queued = importQueue.findIndex((j) => j.id === msg.id);
    if (queued >= 0) {
      const [job] = importQueue.splice(queued, 1);
      sendResult(job, { ok: true, cancelled: true, orders: [], errors: [], listed: 0, skipped: 0, expected: null });
    } else if (importCurrent && importCurrent.id === msg.id) {
      importCurrent.cancelled = true;
      importWaiters.get(importCurrent.tabId)?.reject(new ImportCancelled());
    }
    return;
  }
  if (msg.type === 'IMPORT_PROGRESS') {
    if (importCurrent && importCurrent.tabId === tabId) sendImportProgress(importCurrent, msg.text);
    return;
  }
  if (msg.type === 'IMPORT_READY') {
    const w = importWaiters.get(tabId);
    if (w && w.page === msg.page) w.resolve();
    return;
  }
  if (msg.type === 'IMPORT_SHOW_TAB') {
    if (importCurrent && importCurrent.tabId === tabId) {
      importCurrent.shownTab = true;
      showTab(tabId).then(() => setTimeout(() => sendResponse(true), 500), () => sendResponse(false));
      return true;
    }
    return;
  }

  // Gambar label 好賣+ (supersell-comm.fami.life, tanpa CORS): diambil di sini lalu dikirim sebagai data URL,
  // supaya familymart-label-layout.js bisa membaca pikselnya
  if (msg.type === 'FETCH_LABEL_IMAGE') {
    let url;
    try { url = new URL(msg.url); } catch { url = null; }
    if (!url || url.protocol !== 'https:' || url.hostname !== 'supersell-comm.fami.life') {
      sendResponse({ ok: false });
      return;
    }
    fetch(url.href)
      .then((r) => (r.ok ? r.arrayBuffer().then((buf) => ({ buf, type: r.headers.get('content-type') || 'image/gif' })) : Promise.reject(new Error(r.status))))
      .then(({ buf, type }) => {
        const bytes = new Uint8Array(buf);
        let bin = '';
        for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        sendResponse({ ok: true, dataUrl: `data:${type};base64,${btoa(bin)}` });
      })
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (msg.type === 'AUTO_SHIP' || PAYOUT_PLATFORM[msg.type] || PAYMENT_PLATFORM[msg.type]) {
    shipQueue.push({
      kind: 'ship',
      action: msg.type === 'AUTO_SHIP' ? 'ship' : PAYOUT_PLATFORM[msg.type] ? 'payouts' : 'payment',
      id: msg.id,
      platform: PAYOUT_PLATFORM[msg.type] || PAYMENT_PLATFORM[msg.type] || msg.platform,
      orderNo: msg.orderNo,
      known: msg.known,
      erpTabId: tabId,
      erpWindowId: sender.tab.windowId,
    });
    pumpShip();
    return;
  }
  if (msg.type === 'PRINT_LABELS') {
    printQueue.push({ kind: 'print', id: msg.id, sections: msg.sections || {}, erpTabId: tabId, erpWindowId: sender.tab.windowId, erpIndex: sender.tab.index });
    runNextPrint();
    return;
  }

  // ----- ship -----
  const shipJob = shipJobOfTab(tabId);
  if (shipJob) {
    if (msg.type === 'READY') {
      shipJob.loading = false;
      if (!shipJob.pageLoadedAt) shipJob.pageLoadedAt = Date.now();
      chrome.tabs.sendMessage(tabId, { type: 'RUN', action: shipJob.action, platform: shipJob.platform, orderNo: shipJob.orderNo, known: shipJob.known });
    } else if (msg.type === 'SHOW_TAB') {
      // Konten lazy-load (mis. 進帳資訊 Shopee) tidak dimuat di tab latar belakang: tampilkan tab kerja sebentar
      shipJob.shownTab = true;
      showTab(tabId).then(() => setTimeout(() => sendResponse(true), 500), () => sendResponse(false));
      return true;
    } else if (msg.type === 'DONE') {
      if (!msg.ok && !msg.noRetry && shipJob.inPlace && !shipJob.retried) {
        // Pencarian di halaman yang dipakai ulang gagal -> refresh sekali lalu coba lagi
        shipJob.retried = true;
        navigateWorker(shipJob);
        return;
      }
      finishShip(shipJob, { ok: msg.ok, resi: msg.resi, payment: msg.payment, payouts: msg.payouts, error: msg.error });
    }
    return;
  }

  // ----- print -----
  const step = stepOfTab(tabId);
  if (!step) return;
  if (msg.type === 'READY') {
    // Halaman di jendela langkah ini selesai dimuat -> lanjutkan (alurnya melewati beberapa halaman)
    chrome.tabs.sendMessage(tabId, { type: 'PRINT_STEP', step: { site: step.site, method: step.method, label: step.label, orders: step.orders } });
  } else if (msg.type === 'STEP_PROGRESS') {
    step.selectedOrders = msg.selectedOrders || [];
    armStepTimer(step, PRINT_STEP_TIMEOUT_MS);
  } else if (msg.type === 'NEED_VISIBLE') {
    // Cadangan: halaman perlu tampil sebentar (mis. Shopee belum memproses centang di tab latar belakang)
    showTab(step.tabId).then(() => setTimeout(() => sendResponse(true), 800), () => sendResponse(false));
    return true;
  } else if (msg.type === 'PRINT_FOCUS') {
    // Dialog cetak segera muncul: tampilkan tabnya (kecuali sedang ada dialog lain yang terbuka)
    armStepTimer(step, PRINT_DIALOG_TIMEOUT_MS);
    step.dialog = true;
    const busy = current.steps.some((s) => s !== step && s.dialog && !s.result && s.shown);
    if (!busy) step.shown = true;
    (busy ? Promise.resolve() : showTab(step.tabId)).then(() => sendResponse(true), () => sendResponse(false));
    return true;
  } else if (msg.type === 'STEP_DONE') {
    completeStep(step, { ok: msg.ok, printed: msg.printed, error: msg.error });
    // Tab label HTML ditutup; tab PDF Shopee dibiarkan (selesainya dialog PDF tidak pasti)
    if (msg.closeTab) chrome.tabs.remove(step.tabId).catch(() => {});
  }
});

// Kalau situs tetap membuka tab baru untuk halaman cetak, ikuti tab tersebut
chrome.tabs.onCreated.addListener((tab) => {
  const step = tab.openerTabId != null && stepOfTab(tab.openerTabId);
  if (step) step.tabId = tab.id;
});

// Tab ditutup user sebelum selesai
chrome.tabs.onRemoved.addListener((tabId) => {
  for (const p of Object.keys(workerTabs)) workerTabs[p] = workerTabs[p].filter((slot) => slot.tabId !== tabId);
  syncKeepAlive();
  if (importCurrent && importCurrent.tabId === tabId) {
    // Tab Shopee ditutup user = batal (order yang sudah terbaca tetap disimpan)
    importCurrent.cancelled = true;
    importWaiters.get(tabId)?.reject(new ImportCancelled());
    return;
  }
  const shipJob = shipJobOfTab(tabId);
  if (shipJob) {
    finishShip(shipJob, { ok: false, error: 'Tab ditutup sebelum resi didapat' });
    return;
  }
  const step = stepOfTab(tabId);
  if (step) completeStep(step, { ok: false, error: 'Tab cetak ditutup sebelum selesai' });
});

async function showTab(tabId) {
  const tab = await chrome.tabs.update(tabId, { active: true });
  await chrome.windows.update(tab.windowId, { focused: true });
}

// Label Shopee 萊爾富 berupa PDF, yang tidak bisa dibaca content script: alihkan tabnya ke halaman label extension
// (hilife-label-layout.js). Berlaku juga saat dibuka manual dari 下載所選文件.
const HILIFE_LABEL_URL = 'https://api.sls.shopee.tw/api/logistic/hilife/shipping_label?';
chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  const url = info.url || (info.status === 'loading' ? tab.url : '');
  if (!url?.startsWith(HILIFE_LABEL_URL)) return;
  chrome.tabs.update(tabId, { url: `${chrome.runtime.getURL('hilife-label.html')}#${encodeURIComponent(url)}` }).catch(() => {});
});

// ----- ship: maks MAX_PARALLEL_SHIP per platform, tab kerja dipakai ulang -----
// Halaman selesai dimuat tapi skrip extension tidak mengirim READY -> bukan halaman order (mis. halaman login)
chrome.tabs.onUpdated.addListener((tabId, info) => {
  const job = shipJobOfTab(tabId);
  if (!job || info.status !== 'complete' || !job.loading) return;
  setTimeout(() => {
    if (shipActive.has(job) && job.loading) {
      finishShip(job, { ok: false, error: `Halaman ${SITES[job.platform].label} tidak terbuka. Pastikan sudah login di Chrome ini.` });
    }
  }, LOGIN_CHECK_MS);
});

// Cek pelunasan bisa perlu menampilkan tab (SHOW_TAB), jadi hanya dimulai kalau platform itu sedang kosong
function pumpShip() {
  for (let i = 0; i < shipQueue.length; ) {
    const job = shipQueue[i];
    const running = [...shipActive].filter((j) => j.platform === job.platform).length;
    if (running < (job.action === 'ship' ? MAX_PARALLEL_SHIP : 1)) {
      shipQueue.splice(i, 1);
      startShip(job);
    } else {
      i++;
    }
  }
  syncKeepAlive();
}

// Ambil tab kerja yang menganggur untuk platform job (slot ditandai sebelum await, supaya tidak dipakai dua job)
async function workerTab(job) {
  const pool = workerTabs[job.platform];
  for (let slot = pool.find((s) => !s.job); slot; slot = pool.find((s) => !s.job)) {
    slot.job = job;
    try {
      await chrome.tabs.get(slot.tabId);
      job.slot = slot;
      return slot.tabId;
    } catch {
      pool.splice(pool.indexOf(slot), 1);
    }
  }
  const slot = { tabId: null, job };
  pool.push(slot);
  try {
    const tab = await chrome.tabs.create({ url: 'about:blank', active: false, windowId: job.erpWindowId });
    slot.tabId = tab.id;
  } catch (err) {
    pool.splice(pool.indexOf(slot), 1);
    throw err;
  }
  job.slot = slot;
  return slot.tabId;
}

function navigateWorker(job) {
  job.inPlace = false;
  job.loading = true;
  job.navigations = (job.navigations || 0) + 1;
  return chrome.tabs.update(job.tabId, { url: jobUrl(job) });
}

async function startShip(job) {
  shipActive.add(job);
  clearTimeout(workerIdleTimer);
  syncKeepAlive();
  if (!SITES[job.platform] || ((job.platform === 'familymart' || job.platform === 'famistore') && job.action === 'ship')) {
    finishShip(job, { ok: false, error: `Platform tidak didukung: ${job.platform}` });
    return;
  }
  job.startedAt = Date.now();
  job.timer = setTimeout(
    () => finishShip(job, { ok: false, error: `Timeout. Pastikan ${SITES[job.platform].label} sudah login di Chrome ini.` }),
    SHIP_TIMEOUT_MS
  );
  try {
    job.tabId = await workerTab(job);
    if (job.platform !== 'iopen' || job.action !== 'ship') {
      // Halaman order Shopee / daftar FamilyMart / 對帳單 iOPEN yang sudah terbuka dipakai langsung, tanpa refresh
      const ping = await chrome.tabs.sendMessage(job.tabId, { type: 'PING' }).catch(() => null);
      if (shipActive.has(job) && ping?.ready) {
        job.inPlace = true;
        chrome.tabs.sendMessage(job.tabId, { type: 'RUN', action: job.action, platform: job.platform, orderNo: job.orderNo, known: job.known });
        return;
      }
    }
    await navigateWorker(job);
  } catch (err) {
    finishShip(job, { ok: false, error: `Gagal membuka tab ${SITES[job.platform].label}: ${err.message}` });
  }
}

function finishShip(job, result) {
  if (!shipActive.has(job)) return; // sudah selesai (mis. timeout lalu DONE datang terlambat)
  clearTimeout(job.timer);
  shipActive.delete(job);
  if (job.slot) job.slot.job = null;
  if (job.shownTab && ![...shipActive].some((j) => j.shownTab)) {
    // Kembali ke tab ERP setelah tab kerja ditampilkan
    chrome.tabs
      .update(job.erpTabId, { active: true })
      .then((tab) => chrome.windows.update(tab.windowId, { focused: true }))
      .catch(() => {});
  }
  if (!result.ok && job.startedAt) {
    const secs = Math.round((Date.now() - job.startedAt) / 1000);
    const how = job.navigations ? `halaman dimuat ${job.navigations}x` : 'tanpa refresh';
    result = { ...result, error: `${result.error} [${secs} dtk, ${how}]` };
  }
  sendResult(job, result);
  // Tab kerja dibiarkan terbuka untuk order berikutnya; ditutup kalau 1 menit tidak dipakai
  clearTimeout(workerIdleTimer);
  workerIdleTimer = setTimeout(() => {
    if (shipActive.size || shipQueue.length) return;
    for (const p of Object.keys(workerTabs)) {
      for (const slot of workerTabs[p]) if (slot.tabId != null) chrome.tabs.remove(slot.tabId).catch(() => {});
      workerTabs[p] = [];
    }
    syncKeepAlive();
  }, WORKER_IDLE_CLOSE_MS);
  pumpShip();
}

function sendResult(job, result) {
  chrome.tabs.sendMessage(job.erpTabId, { type: 'RESULT', id: job.id, ...result }).catch(() => {});
}

// ----- print: satu job cetak dalam satu waktu -----
function runNextPrint() {
  if (current || printQueue.length === 0) {
    syncKeepAlive();
    return;
  }
  current = printQueue.shift();
  syncKeepAlive();
  startPrint();
}

async function startPrint() {
  const job = current;
  // ERP sudah mengelompokkan order per bagian (Shopee per 物流方式 dari nomor resi)
  const sec = job.sections;
  job.steps = [
    { site: 'shopee', method: '30015', label: 'Shopee 蝦皮店到店', orders: sec['shopee-store'] || [], url: shopeeMassUrl('30015') },
    { site: 'shopee', method: '7', label: 'Shopee 7-ELEVEN', orders: sec['shopee-711'] || [], url: shopeeMassUrl('7') },
    { site: 'shopee', method: '8', label: 'Shopee 全家', orders: sec['shopee-fami'] || [], url: shopeeMassUrl('8') },
    { site: 'shopee', method: '25', label: 'Shopee 萊爾富', orders: sec['shopee-hilife'] || [], url: shopeeMassUrl('25') },
    { site: 'iopen', label: 'iOPEN Mall', orders: sec.iopen || [], url: IOPEN_BATCH_URL },
    { site: 'famistore', label: 'FamiStore', orders: sec.famistore || [], url: FAMISTORE_ORDERS_URL },
  ].filter((s) => s.orders.length > 0);
  if (job.steps.length === 0) {
    finishPrint();
    return;
  }

  // Semua langkah jalan bersamaan, tiap langkah di tab latar belakang sendiri di sebelah tab ERP
  await Promise.all(
    job.steps.map(async (step, i) => {
      step.selectedOrders = [];
      armStepTimer(step, PRINT_STEP_TIMEOUT_MS);
      try {
        // Buka kosong dulu, catat id-nya, baru muat halaman (supaya pesan READY pertama sudah dikenali)
        const tab = await chrome.tabs.create({ url: 'about:blank', active: false, windowId: job.erpWindowId, index: job.erpIndex + 1 + i });
        step.tabId = tab.id;
        await chrome.tabs.update(step.tabId, { url: step.url });
      } catch (err) {
        completeStep(step, { ok: false, error: `Gagal membuka tab: ${err.message}` });
      }
    })
  );
}

function armStepTimer(step, ms) {
  clearTimeout(step.timer);
  step.timer = setTimeout(() => completeStep(step, { ok: false, error: 'Timeout (pastikan sudah login)' }), ms);
}

function completeStep(step, { ok, printed, error }) {
  if (step.result || current?.kind !== 'print' || !current.steps.includes(step)) return;
  clearTimeout(step.timer);
  step.result = { ok, printed: ok ? printed ?? step.selectedOrders.length : 0, error };

  // Tampilkan tab berikutnya yang dialog cetaknya sudah menunggu
  const pending = current.steps.filter((s) => !s.result);
  if (pending.length === 0) {
    finishPrint();
    return;
  }
  const waiting = pending.find((s) => s.dialog);
  if (waiting && step.shown) {
    waiting.shown = true;
    showTab(waiting.tabId).catch(() => {});
  }
}

function finishPrint() {
  const steps = current.steps || [];
  chrome.tabs
    .update(current.erpTabId, { active: true })
    .then((tab) => chrome.windows.update(tab.windowId, { focused: true }))
    .catch(() => {});
  finish({
    ok: true,
    results: steps.map((s) => ({ label: s.label, ...s.result })),
    missing: missingOrders(steps),
  });
}

// Order yang tidak ketemu di halaman cetak bagiannya (langkah yang gagal tidak dihitung)
function missingOrders(steps) {
  return steps.filter((s) => s.result?.ok).flatMap((s) => s.orders.filter((o) => !s.selectedOrders.includes(o)));
}

function finish(result) {
  const job = current;
  if (!job) return;
  clearTimeout(job.timer);
  current = null;
  sendResult(job, result);
  runNextPrint();
}


// ----- tarik order Shopee: daftar 待處理 -> detail tiap order (satu per satu, satu tab) -----
// Shopee lambat: tiap halaman dicoba ulang sekali (dimuat ulang) sebelum dianggap gagal.
// Detail yang tetap gagal dicatat dan dilewati (tidak disimpan ERP, ikut ditarik lagi lain kali);
// daftar yang gagal menghentikan job, karena tanpa daftar lengkap order bisa terlewat.
class ImportCancelled extends Error {
  constructor() {
    super('Dibatalkan');
  }
}

function pumpImport() {
  if (!importCurrent && importQueue.length > 0) runImport(importQueue.shift());
  syncKeepAlive();
}

function sendImportProgress(job, text) {
  chrome.tabs.sendMessage(job.erpTabId, { type: 'PROGRESS', id: job.id, text }).catch(() => {});
}

// Daftarkan penunggu SEBELUM halaman dimuat supaya IMPORT_READY pertama tidak terlewat
function expectImportPage(tabId, page) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      importWaiters.delete(tabId);
      reject(new Error('timeout'));
    }, IMPORT_PAGE_TIMEOUT_MS);
    importWaiters.set(tabId, {
      page,
      resolve: () => { clearTimeout(timer); importWaiters.delete(tabId); resolve(); },
      reject: (e) => { clearTimeout(timer); importWaiters.delete(tabId); reject(e); },
    });
  });
}

// Halaman tidak siap: belum login (dialihkan ke halaman masuk / domain lain) atau Shopee lambat
async function pageFailReason(tabId) {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  const url = tab?.url || '';
  if (!url.startsWith('https://seller.shopee.tw/') || /signin|login|verify|captcha/i.test(url)) {
    return 'Belum login Shopee Seller Center di Chrome ini (halaman masuk muncul). Login dulu lalu tekan Tarik Shopee lagi.';
  }
  return 'Shopee lambat merespons (halaman tidak termuat setelah dicoba ulang). Coba lagi beberapa saat lagi.';
}

// Muat `url` lalu kirim `command`; kalau halaman / perintah gagal, muat ulang sekali dan coba lagi
async function loadAndRun(job, url, page, command) {
  let lastError = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    if (job.cancelled) throw new ImportCancelled();
    try {
      const ready = expectImportPage(job.tabId, page);
      await chrome.tabs.update(job.tabId, { url });
      await ready;
    } catch (err) {
      if (err instanceof ImportCancelled || job.cancelled) throw new ImportCancelled();
      if (err.closed) throw err;
      lastError = new Error(await pageFailReason(job.tabId));
      continue;
    }
    const res = await chrome.tabs.sendMessage(job.tabId, command).catch((e) => ({ ok: false, error: e.message }));
    if (job.cancelled) throw new ImportCancelled();
    if (res?.ok) return res;
    lastError = new Error(res?.error || 'Tidak ada jawaban dari halaman Shopee');
  }
  throw lastError;
}

async function runImport(job) {
  importCurrent = job;
  syncKeepAlive();
  const orders = [];
  const errors = [];
  let listed = 0;
  let expected = null;
  let skipped = 0;
  const overall = setTimeout(() => {
    job.timedOut = true;
    job.cancelled = true;
    importWaiters.get(job.tabId)?.reject(new ImportCancelled());
  }, IMPORT_JOB_TIMEOUT_MS);
  const partial = () => ({ orders, errors, listed, expected, skipped });
  try {
    const tab = await chrome.tabs.create({ url: 'about:blank', active: false, windowId: job.erpWindowId });
    job.tabId = tab.id;

    sendImportProgress(job, 'Membuka Shopee…');
    const list = await loadAndRun(job, IMPORT_LIST_URL, 'list', { type: 'IMPORT_LIST' });
    listed = list.orders.length;
    expected = list.expected;
    const todo = list.orders.filter((o) => !job.skip.has(o.sn));
    skipped = listed - todo.length;

    for (let i = 0; i < todo.length; i++) {
      const o = todo[i];
      sendImportProgress(job, `Detail ${i + 1}/${todo.length} · ${o.sn}`);
      try {
        const d = await loadAndRun(job, o.url, 'detail', { type: 'IMPORT_DETAIL', sn: o.sn });
        orders.push({ ...o, ...d.detail });
      } catch (err) {
        if (err instanceof ImportCancelled || err.closed) throw err;
        errors.push({ sn: o.sn, error: err.message });
      }
    }
    finishImport(job, overall, { ok: true, ...partial() });
  } catch (err) {
    if (err instanceof ImportCancelled) {
      // Order yang sudah terbaca tetap disimpan ERP
      finishImport(job, overall, {
        ok: true,
        cancelled: true,
        note: job.timedOut ? 'Waktu habis (20 menit)' : 'Dibatalkan',
        ...partial(),
      });
    } else {
      finishImport(job, overall, { ok: false, error: err.message, ...partial() });
    }
  }
}

function finishImport(job, overall, result) {
  clearTimeout(overall);
  if (importCurrent !== job) return;
  importCurrent = null;
  importWaiters.delete(job.tabId);
  if (job.tabId != null) chrome.tabs.remove(job.tabId).catch(() => {});
  if (job.shownTab) {
    chrome.tabs
      .update(job.erpTabId, { active: true })
      .then((tab) => chrome.windows.update(tab.windowId, { focused: true }))
      .catch(() => {});
  }
  sendResult(job, result);
  pumpImport();
}

// Auto Order iOPEN Mall (order pembeli untuk SO 7-Eleven COD)
importScripts('iopen-order-bg.js', 'transfer-resi-bg.js', 'auto-check-bg.js');
