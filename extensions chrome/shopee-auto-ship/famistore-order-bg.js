// Order FamiStore 全家 好賣+ (dimuat background.js lewat importScripts). Semua dikerjakan di tab latar belakang,
// satu permintaan dalam satu waktu, dengan akun seller 好賣+ yang sudah login di Chrome ini:
//   FAMI_STORE : cari toko di peta resmi 全家 (www.family.com.tw/Marketing/StoreMap) -> 店舖號 6 digit + nama toko
//   FAMI_ORDER : 賣家訂單 → 大量匯入訂單 (fitur resmi seller) dengan file .xls satu baris yang disiapkan ERP -> 訂單編號.
//                Bukan membeli di toko sendiri: tidak lewat keranjang, stok, atau kombinasi harga produk.
//                `dryRun` (Latihan) berhenti sebelum file dikirim.
//   AUTO_SHIP  : (platform famistore) 取寄件編號 satu order -> 寄件編號
// Kolom 商品 selalu diawali nomor SO, jadi order bisa dikenali lagi: sebelum mengirim, order aktif dengan nomor SO
// yang sama dicari dulu (sama persis -> dipakai, tidak dibuat dobel), dan jawaban kirim yang tidak jelas juga
// dicek lewat nomor SO, tidak pernah dikirim ulang. Hasil order sungguhan disimpan di chrome.storage.local
// sampai ERP mengonfirmasi (FAMI_ORDER_ACK).
//
// Fungsi famiPage* dijalankan di dunia halaman (MAIN) lewat chrome.scripting: masing-masing harus berdiri sendiri.
const FS_ORDERS_URL = 'https://famistore.famiport.com.tw/middle/order-mgmt/common-order/?sortOrder=-1';
const FS_MAP_URL = 'https://www.family.com.tw/Marketing/StoreMap/?v=1';
const FS_LOAD_TIMEOUT_MS = 45000;
const FS_STEP_TIMEOUT_MS = 60000;
const FS_IDLE_CLOSE_MS = 60000;
const FS_RESULTS_KEY = 'famiOrderResults';
const FS_INFLIGHT_KEY = 'famiOrderInFlight';
const FS_CHECK_HINT = 'Tekan "Buat order FamiStore" lagi untuk mengecek: order SO ini yang sudah ada akan dipakai, tidak dibuat dobel';

let fsChain = Promise.resolve();
let fsPending = 0;
let fsBusySoId = null;
let fsTabId = null; // tab 好賣+ yang dipakai ulang
let fsIdleTimer = null;
let fsKeepAlive = null;

// ----- Dijalankan di halaman -----

/**
 * Peta 全家: isi satu kotak, tekan tombolnya, baca hasilnya. by: 'no' (店舖號) | 'service' (服務編號) | 'name' (店名).
 * Hasil tampil 4 toko per halaman: dibaca sampai halaman terakhir, atau sampai toko bernama persis `want` ketemu.
 */
async function famiPageSearchStore(by, value, want) {
  const [inputId, buttonId] = { no: ['shopNo', 'shopNoSearch'], service: ['shopService', 'shopServiceSearch'], name: ['shopName', 'shopNameSearch'] }[by];
  const until = async (fn, ms) => {
    for (const end = Date.now() + ms; Date.now() < end; ) {
      const v = fn();
      if (v) return v;
      await new Promise((r) => setTimeout(r, 300));
    }
    return null;
  };
  const read = () => {
    const seen = new Map();
    for (const tr of document.querySelectorAll('#showShopList tr')) {
      const t = (tr.textContent || '').replace(/\s+/g, ' ').trim();
      // Baris tabel bersarang memuat beberapa toko sekaligus: hanya yang berisi tepat satu toko
      if ((t.match(/店舖號：/g) || []).length !== 1) continue;
      const m = t.match(/(全家\S+?店)\s*店舖號：\s*(\d{6}).*?服務編號：\s*(\d+)(?:\s*地址：\s*(.*?))?(?:\s*電話：.*)?$/);
      if (m) seen.set(m[2], { name: m[1], id: m[2], service: m[3], address: m[4] || '' });
    }
    return [...seen.values()];
  };
  const input = await until(() => document.getElementById(inputId), 20000);
  const button = document.getElementById(buttonId);
  if (!input || !button) return { error: 'Halaman peta toko 全家 tidak termuat' };
  let message = null;
  window.alert = (m) => {
    message = String(m ?? '');
  };
  // Tanpa event input/change: halaman peta membaca value langsung (dan menimpa window.Event dengan kelasnya sendiri)
  input.value = value;
  button.click();
  const stores = await until(() => (message != null ? [] : read().length && read()), 20000);
  if (!stores) return { error: 'Peta toko 全家 tidak menjawab' };
  for (let page = stores, n = 0; page && page.length && n < 60 && !stores.some((s) => s.name === want); n++) {
    const first = page[0].id;
    if (typeof window.nextPage !== 'function') break;
    window.nextPage();
    page = await until(() => {
      const list = read();
      return list.length && list[0].id !== first && list;
    }, 1500);
    if (page) stores.push(...page);
  }
  return { stores };
}

/** 好賣+: order seller terbaru yang cocok dengan `params` (dipersempit ke field yang dipakai) */
async function famiPageOrders(params) {
  // Login 好賣+ dipulihkan sedikit setelah halaman tampil: tunggu profilnya, jangan langsung dianggap belum login
  const ready = () => window.$nuxt?.$axios && window.$nuxt.$store?.state?.auth?.profile;
  for (const end = Date.now() + 25000; Date.now() < end && !ready(); ) await new Promise((r) => setTimeout(r, 300));
  const nuxt = window.$nuxt;
  if (!nuxt?.$axios) return { error: 'Halaman 好賣+ tidak termuat' };
  if (!ready()) return { error: 'Belum login di 好賣+ (famistore.famiport.com.tw)' };
  try {
    const res = await nuxt.$axios({
      url: `${nuxt.context.env.backendUrl}/orders/mine/received`,
      method: 'GET',
      params: { pageSize: 50, pageNumber: 1, sortOrder: -1, ...params },
      _auth: true,
    });
    if (!Array.isArray(res?.data?.paginatedResults)) return { error: 'Daftar order 好賣+ tidak terbaca' };
    return {
      total: res.data.matchedCount || 0,
      orders: res.data.paginatedResults.map((o) => ({
        id: o._id,
        orderNo: o.orderSerial,
        state: o.orderState,
        shippingWay: o.shippingWay,
        amount: Number(o.amount || 0) + Number(o.freightFee || 0),
        product: o.orderPackageItems?.[0]?.merchandiseInfo?.name || '',
        name: o.toStoreShippingInfo?.recipientInfo?.name || '',
        phone: o.toStoreShippingInfo?.recipientInfo?.phone || '',
        storeId: o.toStoreShippingInfo?.recipientInfo?.famiStore?.storeId || o.toStoreShippingInfo?.recipientInfo?.storeId || '',
        storeName: o.toStoreShippingInfo?.recipientInfo?.famiStore?.storeName || '',
        resi: o.orderPackages?.[0]?.shippingSerial || '',
        serialCount: o.shippingSerialApplicationCount || 0,
        serialExpires: o.shippingSerialExpirationDate || null,
      })),
    };
  } catch (e) {
    const status = e?.response?.status || 0;
    return { error: status === 401 ? 'Belum login di 好賣+ (famistore.famiport.com.tw)' : `Daftar order 好賣+ gagal dibaca (${status || e?.message || 'tanpa jawaban'})` };
  }
}

/** 好賣+ 大量匯入訂單: kirim file .xls yang disiapkan ERP */
async function famiPageImport(b64Content) {
  const nuxt = window.$nuxt;
  try {
    const { data } = await nuxt.$axios({ url: `${nuxt.context.env.backendUrl}/orders/import-from-xls`, method: 'POST', data: { b64Content }, _auth: true });
    return {
      answered: true,
      failedLineNo: data?.failedLineNo ?? null,
      reason: data?.reason || '',
      orders: (data?.orders || []).map((o) => ({ orderNo: o.orderSerial, amount: Number(o.amount || 0) + Number(o.freightFee || 0) })),
    };
  } catch (e) {
    return { answered: false, status: e?.response?.status || 0, error: e?.message || '' };
  }
}

/** 好賣+ 取寄件編號 (店到店) untuk satu order */
async function famiPageGetSerial(orderId) {
  const nuxt = window.$nuxt;
  try {
    await nuxt.$axios({ url: `${nuxt.context.env.backendUrl}/orders/${orderId}/tostore-serial`, method: 'GET', _auth: true });
    return { ok: true };
  } catch (e) {
    const d = e?.response?.data;
    return { ok: false, status: e?.response?.status || 0, message: d?.remoteServerResponse?.errorMessage || d?.message || '' };
  }
}

// ----- Tab -----
const fsSleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fsTimeout = (promise, ms, message) => {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => (timer = setTimeout(() => reject(new Error(message)), ms)))]).finally(() => clearTimeout(timer));
};

async function fsWaitLoaded(tabId, prefix, label) {
  let hidden = 0;
  for (const end = Date.now() + FS_LOAD_TIMEOUT_MS; Date.now() < end; ) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab) throw new Error(`Tab ${label} ditutup sebelum selesai`);
    if (tab.status === 'complete' && tab.url && tab.url !== 'about:blank') {
      if (tab.url.startsWith(prefix)) return;
      throw new Error(`Halaman ${label} tidak terbuka (${tab.url.split('?')[0]}). Pastikan sudah login di Chrome ini.`);
    }
    // Alamatnya tidak terlihat = dialihkan ke situs lain (mis. halaman login)
    if (tab.status === 'complete' && !tab.url && ++hidden > 15) throw new Error(`Halaman ${label} dialihkan ke situs lain. Pastikan sudah login di Chrome ini.`);
    await fsSleep(300);
  }
  throw new Error(`Halaman ${label} terlalu lama dimuat`);
}

async function fsRun(tabId, func, args) {
  const [res] = await fsTimeout(chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', func, args }), FS_STEP_TIMEOUT_MS, 'Halaman tidak menjawab');
  if (!res?.result) throw new Error('Halaman berpindah sebelum menjawab');
  return res.result;
}

/** Tab 賣家訂單 好賣+ yang siap dipakai; dibuka sekali, ditutup kalau 1 menit tidak dipakai */
async function fsOrdersTab(windowId) {
  const open = fsTabId != null && (await chrome.tabs.get(fsTabId).catch(() => null));
  if (!open || !open.url?.startsWith('https://famistore.famiport.com.tw/middle/')) {
    if (open) chrome.tabs.remove(open.id).catch(() => {});
    const tab = await chrome.tabs.create({ url: FS_ORDERS_URL, active: false, windowId });
    fsTabId = tab.id;
  }
  await fsWaitLoaded(fsTabId, 'https://famistore.famiport.com.tw/middle/', '好賣+');
  return fsTabId;
}

async function fsOrders(tabId, params) {
  const r = await fsRun(tabId, famiPageOrders, [params]);
  if (r.error) throw new Error(r.error);
  return r.orders;
}

// ----- Cari toko -----
async function fsSearchStores(windowId, by, value, want = '') {
  const tab = await chrome.tabs.create({ url: FS_MAP_URL, active: false, windowId });
  try {
    await fsWaitLoaded(tab.id, 'https://www.family.com.tw/Marketing/StoreMap', 'peta toko 全家');
    const r = await fsRun(tab.id, famiPageSearchStore, [by, value, want]);
    if (r.error) throw new Error(r.error);
    return r.stores;
  } finally {
    chrome.tabs.remove(tab.id).catch(() => {});
  }
}

// ERP mengirim { id?, service?, names[] }; yang dipilih hanya kecocokan persis
async function fsFindStore(job) {
  const { id, service, names } = job.store;
  const fullNames = names.map((n) => `全家${n}店`);
  if (id || service) {
    const found = (await fsSearchStores(job.windowId, id ? 'no' : 'service', id || service)).filter((s) => (id ? s.id === id : Number(s.service) === Number(service)));
    if (found.length !== 1) throw new Error(`Toko 全家 nomor ${id || service} tidak ditemukan di peta 全家`);
    if (fullNames.length && !fullNames.includes(found[0].name)) throw new Error(`Nomor ${id || service} adalah ${found[0].name}, beda dengan nama toko di SO (${names[0]})`);
    return found[0];
  }
  let stores = [];
  for (const [i, name] of names.entries()) {
    const list = await fsSearchStores(job.windowId, 'name', name, fullNames[i]);
    const hit = list.find((s) => s.name === fullNames[i]);
    if (hit) return hit;
    stores = stores.concat(list);
  }
  const near = stores.slice(0, 5).map((s) => `${s.name} ${s.id}`).join(', ');
  throw new Error(`Toko "${names[0]}" tidak ditemukan persis di peta 全家${near ? `. Yang mirip: ${near}` : ''}`);
}

// ----- Buat order -----
const FS_REASONS = {
  'invalid store': 'nomor toko ditolak (店號錯誤)',
  'amount error normal temp': 'total harus NT$ 60–20.000',
  'amount error freeze': 'total untuk 冷凍 di luar batas',
  'invalid temp level': '溫層 salah',
};
const FS_DEAD_STATES = ['canceled', 'returned unpick', 'error'];
const fsDigits = (s) => String(s || '').replace(/\D/g, '');

/** Order aktif milik SO ini: kata pertama 商品 persis nomor SO (S1 tidak cocok dengan S1-KU) */
async function fsOrderOfSo(tabId, soCode) {
  const list = await fsOrders(tabId, { merchandiseQueryMode: 'name', merchandiseQuery: soCode });
  return list.filter((o) => o.product.trim().split(/\s+/)[0] === soCode && !FS_DEAD_STATES.includes(o.state));
}

function fsDifference(order, req) {
  const diff = [];
  if (fsDigits(order.phone) !== req.phone) diff.push('nomor HP');
  if (order.amount !== req.amount) diff.push(`total NT$ ${order.amount}`);
  if (order.name && order.name.trim() !== req.name) diff.push(`nama ${order.name}`);
  // 好賣+ kadang memakai nomor toko lain untuk toko yang sama: beda hanya kalau nama tokonya juga beda
  const bare = (s) => String(s || '').replace(/^全家(便利商店)?/, '').replace(/店$/, '');
  if (order.storeId !== req.storeId && bare(order.storeName) !== bare(req.storeName)) diff.push(`toko ${order.storeName || order.storeId}`);
  return diff.join(', ');
}

/** null = belum ada order untuk SO ini; { orderNo } = sudah ada dan datanya sama */
async function fsExisting(tabId, req) {
  const found = await fsOrderOfSo(tabId, req.soCode);
  if (!found.length) return null;
  const same = found.find((o) => !fsDifference(o, req));
  if (same) return { orderNo: same.orderNo };
  throw new Error(`Sudah ada order ${found[0].orderNo} untuk SO ini di 好賣+ dengan data berbeda (${fsDifference(found[0], req)}). Batalkan dulu di 好賣+, lalu coba lagi.`);
}

async function fsCreateOrder(job) {
  const { req } = job;
  fsProgress(job, 'membuka 賣家訂單 好賣+');
  const tabId = await fsOrdersTab(job.windowId);
  fsProgress(job, 'mengecek order yang sudah ada');
  const existing = await fsExisting(tabId, req);
  if (existing) return { ok: true, orderNo: existing.orderNo, reused: true, dryRun: job.dryRun };
  if (job.dryRun) return { ok: true, dryRun: true };

  // Titik tanpa kembali: catat dulu, baru file dikirim
  await chrome.storage.local.set({ [FS_INFLIGHT_KEY]: { soId: job.soId, soCode: req.soCode, at: Date.now() } });
  job.submitted = true;
  fsProgress(job, 'mengirim 大量匯入訂單');
  const res = await fsRun(tabId, famiPageImport, [job.b64]).catch((err) => ({ answered: false, status: 0, error: err.message }));
  if (res.answered && res.orders.length === 1 && res.orders[0].orderNo && res.failedLineNo == null) {
    return { ok: true, orderNo: res.orders[0].orderNo };
  }
  if (res.answered && res.failedLineNo != null && !res.orders.length) {
    return { ok: false, rejected: true, error: `好賣+ menolak data order: ${FS_REASONS[res.reason] || res.reason || 'format salah (格式錯誤)'}` };
  }
  // Jawaban tidak jelas: jangan dikirim ulang, cari lewat nomor SO
  fsProgress(job, 'jawaban 好賣+ tidak jelas; mencari order lewat nomor SO');
  for (let i = 0; i < 4; i++) {
    await fsSleep(3000);
    const found = await fsExisting(tabId, req).catch(() => null);
    if (found) return { ok: true, orderNo: found.orderNo };
  }
  return { ok: false, error: `Jawaban 好賣+ tidak jelas (${res.status || res.error || 'kosong'}), ordernya belum terlihat` };
}

// ----- Ambil 寄件編號 -----
async function fsGetResi(job) {
  const tabId = await fsOrdersTab(job.windowId);
  const read = async () => (await fsOrders(tabId, { orderSerial: job.orderNo })).find((o) => o.orderNo === job.orderNo);
  let order = await read();
  if (!order) throw new Error(`Order ${job.orderNo} tidak ditemukan di 好賣+`);
  if (!order.resi) {
    if (order.shippingWay && order.shippingWay !== 'to store') throw new Error('Order ini bukan 店到店');
    if (order.state !== 'handling') throw new Error(`Order ${job.orderNo} bukan 待出貨 (status: ${order.state})`);
    const got = await fsRun(tabId, famiPageGetSerial, [order.id]);
    // 403 = nomor sudah pernah diambil: cukup dibaca lagi
    if (!got.ok && got.status !== 403) throw new Error(`取寄件編號 gagal: ${got.message || got.status || 'tanpa jawaban'}`);
    for (let i = 0; i < 6 && !order?.resi; i++) {
      await fsSleep(1500);
      order = await read();
    }
  }
  if (!order?.resi) throw new Error('寄件編號 sudah diminta tapi belum muncul di 好賣+. Coba lagi sebentar lagi.');
  if (order.serialExpires && new Date(order.serialExpires).getTime() < Date.now() && order.state === 'handling') {
    throw new Error(`寄件編號 ${order.resi} sudah kedaluwarsa. Ambil nomor baru (重新取號) di 好賣+.`);
  }
  return { ok: true, resi: order.resi };
}

// ----- Antrean & hasil -----
function fsProgress(job, text) {
  chrome.tabs.sendMessage(job.erpTabId, { type: 'PROGRESS', id: job.id, text: job.req ? `${job.req.soCode}: ${text}` : text }).catch(() => {});
}
const fsReply = (job, result) => chrome.tabs.sendMessage(job.erpTabId, { type: 'RESULT', id: job.id, ...result }).catch(() => {});

async function fsSaveResult(soId, result) {
  const all = (await chrome.storage.local.get(FS_RESULTS_KEY))[FS_RESULTS_KEY] || {};
  all[soId] = { ...result, at: Date.now() };
  await chrome.storage.local.set({ [FS_RESULTS_KEY]: all });
}

function fsEnqueue(job, work) {
  if (fsPending) fsProgress(job, 'menunggu pekerjaan FamiStore lain selesai');
  else fsProgress(job, 'mulai');
  fsPending++;
  clearTimeout(fsIdleTimer);
  if (!fsKeepAlive) fsKeepAlive = setInterval(() => chrome.runtime.getPlatformInfo(), 20000);
  fsChain = fsChain.then(async () => {
    try {
      await work(job);
    } catch (err) {
      fsReply(job, { ok: false, error: err.message });
    }
    if (--fsPending) return;
    fsIdleTimer = setTimeout(() => {
      if (fsTabId != null) chrome.tabs.remove(fsTabId).catch(() => {});
      fsTabId = null;
      clearInterval(fsKeepAlive);
      fsKeepAlive = null;
    }, FS_IDLE_CLOSE_MS);
  });
}

async function fsOrderWork(job) {
  fsBusySoId = job.dryRun ? null : job.soId;
  let r;
  try {
    r = await fsCreateOrder(job);
  } catch (err) {
    r = { ok: false, error: err.message };
  }
  const { rejected, ...result } = r;
  const state = r.ok ? 'done' : job.submitted && !rejected ? 'unknown' : 'failed';
  const final = { ...result, state, submitted: !!job.submitted, soCode: job.req.soCode };
  if (state === 'unknown') final.error = `${final.error}. ${FS_CHECK_HINT}`;
  if (!job.dryRun) {
    await fsSaveResult(job.soId, final);
    await chrome.storage.local.remove(FS_INFLIGHT_KEY);
  }
  fsBusySoId = null;
  fsReply(job, { soId: job.soId, ...final });
}

// Service worker sempat mati setelah file dikirim: order mungkin sudah terbuat
(async () => {
  const inFlight = (await chrome.storage.local.get(FS_INFLIGHT_KEY))[FS_INFLIGHT_KEY];
  if (!inFlight || fsBusySoId) return;
  await fsSaveResult(inFlight.soId, { ok: false, state: 'unknown', submitted: true, soCode: inFlight.soCode, error: `Extension terhenti setelah file dikirim. ${FS_CHECK_HINT}` });
  await chrome.storage.local.remove(FS_INFLIGHT_KEY);
})();

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!sender.tab) return;
  const job = { id: msg?.id, erpTabId: sender.tab.id, windowId: sender.tab.windowId };
  switch (msg?.type) {
    case 'FAMI_STORE':
      fsEnqueue({ ...job, store: msg.store }, async (j) => {
        fsProgress(j, 'mencari toko di peta 全家');
        fsReply(j, { ok: true, store: await fsFindStore(j) });
      });
      return;
    case 'FAMI_ORDER':
      fsEnqueue({ ...job, soId: msg.soId, req: msg.req, b64: msg.b64, dryRun: !!msg.dryRun }, fsOrderWork);
      return;
    case 'AUTO_SHIP':
      if (msg.platform !== 'famistore') return;
      fsEnqueue({ ...job, orderNo: String(msg.orderNo || '').trim().toUpperCase() }, async (j) => fsReply(j, await fsGetResi(j)));
      return;
    case 'FAMI_ORDER_PENDING':
      chrome.storage.local.get(FS_RESULTS_KEY).then((s) => fsReply(job, { ok: true, results: s[FS_RESULTS_KEY] || {}, busy: fsBusySoId }));
      return;
    case 'FAMI_ORDER_ACK':
      chrome.storage.local.get(FS_RESULTS_KEY).then((s) => {
        const all = s[FS_RESULTS_KEY];
        if (!all?.[msg.soId]) return;
        delete all[msg.soId];
        return chrome.storage.local.set({ [FS_RESULTS_KEY]: all });
      });
  }
});
