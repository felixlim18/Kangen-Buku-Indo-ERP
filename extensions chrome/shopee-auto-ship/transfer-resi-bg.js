// Resi untuk order yang bukan COD (dimuat background.js lewat importScripts): isi form 7-ELEVEN 交貨便 (取貨不付款) atau
// FamilyMart 店到店 dengan data SO, buat resinya, kembalikan nomornya ke ERP, lalu buka labelnya untuk dicetak.
// Satu order dalam satu waktu, masing-masing di tab baru. transfer-resi.js menjalankan langkah halaman yang sedang tampil:
//   7-ELEVEN  : 門市查詢 (peta emap, dijalankan iopen-order.js) toko tujuan dan toko retur -> /C2C Page01..Page05 -> C2C.aspx
//   FamilyMart: ConsumerSend, iframe FP1_index.aspx -> peta mfme toko tujuan dan toko retur -> isi data -> FP2_final.aspx
// Tombol terakhir langsung membuat resi. Sejak itu (RT_SUBMIT) kegagalan apa pun dilaporkan "unknown" dan tidak pernah diulang.
// Hasil disimpan di chrome.storage.local sampai ERP mencatatnya (TRANSFER_RESI_ACK).
// Tab label dibiarkan terbuka: dialog cetaknya dibuka bergiliran setelah semua order selesai, dan labelnya bisa dicetak lagi dari situ.
const RT_RESULTS_KEY = 'transferResiResults';
const RT_INFLIGHT_KEY = 'transferResiInFlight';
const RT_LABELS_KEY = 'kbiTransferLabels'; // judul buku per resi, dibaca label-books.js
const RT_STEP_TIMEOUT_MS = 75000; // tanpa kabar dari halaman
const RT_LABEL_WAIT_MS = 45000; // halaman label belum minta giliran cetak
const RT_SILENT_MS = 25000; // halaman selesai dimuat tapi skrip tidak aktif: halaman login
const RT_SITE = { seven: '7-ELEVEN 交貨便', family: 'FamilyMart 店到店' };
const RT_FAMILY_URL = 'https://fmec.famiport.com.tw/FP_Entrance/ConsumerSend';
const RT_SEVEN = 'https://myship2.7-11.com.tw';
const rtLookupUrl = (pick) => `${RT_SEVEN}/Home/StoreLookup/?customType=${pick === 'return' ? 'Sender' : 'Receiver'}`;

const rtQueue = [];
let rtCurrent = null;
let rtKeepAlive = null;
const rtReturnStores = {}; // toko retur 7-ELEVEN yang sudah dicari, per nomor toko
const rtLabels = []; // tab label yang menunggu giliran dialog cetak: { tabId, turn, open }

const rtStore = {
  get: async (key) => (await chrome.storage.local.get(key))[key],
  set: (key, value) => chrome.storage.local.set({ [key]: value }),
};
async function rtSaveResult(soId, result) {
  await rtStore.set(RT_RESULTS_KEY, { ...(await rtStore.get(RT_RESULTS_KEY)), [soId]: result });
}

// Service worker mati setelah tombol terakhir ditekan: resinya mungkin sudah terbuat
const rtRecovered = (async () => {
  const left = await rtStore.get(RT_INFLIGHT_KEY);
  if (!left) return;
  await rtSaveResult(left.soId, { state: 'unknown', site: left.site, error: `Extension terhenti waktu resi dibuat. Cek di ${RT_SITE[left.site]} apakah resinya sudah ada` });
  await chrome.storage.local.remove(RT_INFLIGHT_KEY);
})();

function rtSyncKeepAlive() {
  const on = !!rtCurrent || rtQueue.length > 0 || rtLabels.length > 0;
  if (on && !rtKeepAlive) rtKeepAlive = setInterval(() => chrome.runtime.getPlatformInfo(), 20000);
  if (!on && rtKeepAlive) { clearInterval(rtKeepAlive); rtKeepAlive = null; }
}

const rtJobOf = (tabId) => (rtCurrent && tabId != null && rtCurrent.tabId === tabId ? rtCurrent : null);
/** Dipakai iopen-order-bg.js: peta 7-11 di tab ini milik job resi, bukan Auto Order iOPEN */
const rtOwnsTab = (tabId) => !!rtJobOf(tabId);

function rtProgress(job, text) {
  job.note = text;
  chrome.tabs.sendMessage(job.erpTabId, { type: 'PROGRESS', id: job.id, text }).catch(() => {});
}
function rtArm(job) {
  clearTimeout(job.timer);
  job.timer = setTimeout(() => rtFail(job, `${RT_SITE[job.req.site]} tidak merespons${job.note ? ` (terakhir: ${job.note})` : ''}`), RT_STEP_TIMEOUT_MS);
}
const rtFail = (job, error, rejected) => rtFinish(job, { state: job.submitted && !rejected ? 'unknown' : 'failed', error });

async function rtPump() {
  if (rtCurrent || !rtQueue.length) { rtSyncKeepAlive(); rtNextLabel(); return; }
  const job = rtCurrent = rtQueue.shift();
  rtSyncKeepAlive();
  try {
    await rtRecovered;
    const tab = await chrome.tabs.create({ url: 'about:blank', active: false, windowId: job.erpWindowId });
    job.tabId = tab.id;
    rtArm(job);
    rtProgress(job, `Membuka ${RT_SITE[job.req.site]}`);
    job.pick = 'send';
    await chrome.tabs.update(job.tabId, { url: job.req.site === 'seven' ? rtLookupUrl('send') : RT_FAMILY_URL });
  } catch (err) {
    rtFail(job, `Tab ${RT_SITE[job.req.site]} tidak bisa dibuka: ${err.message}`);
  }
}

async function rtFinish(job, result) {
  if (rtCurrent !== job || job.finishing) return;
  job.finishing = true;
  clearTimeout(job.timer);
  clearTimeout(job.silentTimer);
  const final = { site: job.req.site, ...result };
  if (final.state === 'unknown') final.error = `${final.error}. Resi mungkin sudah terbuat, cek dulu di tab ${RT_SITE[job.req.site]}`;
  await rtSaveResult(job.soId, final);
  await chrome.storage.local.remove(RT_INFLIGHT_KEY);
  chrome.tabs.sendMessage(job.erpTabId, { type: 'RESULT', id: job.id, ok: final.state === 'done', ...final }).catch(() => {});
  // Selesai: halaman ini masih harus membuka labelnya. Belum jelas: tabnya dibiarkan supaya bisa dicek.
  if (final.state === 'done') rtLabels.push({ tabId: job.tabId });
  else if (final.state === 'failed' && job.tabId != null) chrome.tabs.remove(job.tabId).catch(() => {});
  rtCurrent = null;
  rtPump();
}

// Dialog cetak bergiliran: tampilkan satu tab label, tunggu dialognya ditutup, baru tab berikutnya
function rtNextLabel() {
  if (rtCurrent || rtQueue.length || !rtLabels.length || rtLabels[0].open) return;
  const label = rtLabels[0];
  label.open = true;
  showTab(label.tabId).catch(() => rtLabelDone(label.tabId));
  if (label.turn) label.turn();
  else label.timer = setTimeout(() => rtLabelDone(label.tabId), RT_LABEL_WAIT_MS); // label tidak kunjung siap: jangan menahan yang lain
}
function rtLabelDone(tabId) {
  const i = rtLabels.findIndex((l) => l.tabId === tabId);
  if (i < 0) return;
  clearTimeout(rtLabels[i].timer);
  rtLabels.splice(i, 1);
  rtSyncKeepAlive();
  rtNextLabel();
}

const rtView = (job) => ({ req: job.req, pick: job.pick, sendStore: job.sendStore, returnStore: job.returnStore, submitted: !!job.submitted });

function rtPicked(job, store) {
  job[job.pick === 'return' ? 'returnStore' : 'sendStore'] = store;
  if (job.req.site === 'seven' && job.pick === 'return') rtReturnStores[job.req.sender.storeId] = store;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const tabId = sender.tab?.id;
  switch (msg?.type) {
    case 'TRANSFER_RESI':
      rtQueue.push({ id: msg.id, soId: msg.soId, req: msg.req, erpTabId: tabId, erpWindowId: sender.tab.windowId });
      rtProgress(rtQueue[rtQueue.length - 1], rtCurrent ? 'Menunggu giliran' : 'Mulai'); // tanda terima
      rtPump();
      return;
    case 'TRANSFER_RESI_PENDING':
      rtRecovered.then(() => rtStore.get(RT_RESULTS_KEY)).then((results) =>
        chrome.tabs.sendMessage(tabId, { type: 'RESULT', id: msg.id, ok: true, results: results || {} }).catch(() => {}));
      return;
    case 'TRANSFER_RESI_ACK':
      rtStore.get(RT_RESULTS_KEY).then((all) => {
        if (!all?.[msg.soId]) return;
        delete all[msg.soId];
        rtStore.set(RT_RESULTS_KEY, all);
      });
      return;
    // print-page.js di tab label
    case 'LABEL_TURN': {
      const label = rtLabels.find((l) => l.tabId === tabId);
      if (!label || label.open) { clearTimeout(label?.timer); sendResponse(true); return; }
      label.turn = () => setTimeout(() => sendResponse(true), 500);
      rtNextLabel();
      return true;
    }
    case 'LABEL_PRINTED':
      rtLabelDone(tabId);
      return;
  }

  const job = rtJobOf(tabId);
  if (!job) {
    if (msg?.type === 'RT_READY') sendResponse(null);
    else if (msg?.type === 'RT_CLICK') { rtClick(tabId, sender.frameId).then(() => sendResponse(true), () => sendResponse(false)); return true; }
    return;
  }
  const alive = () => { job.heard = true; clearTimeout(job.silentTimer); rtArm(job); };
  switch (msg.type) {
    case 'RT_READY':
      alive();
      sendResponse(rtView(job));
      return;
    case 'RT_NOTE':
      alive();
      rtProgress(job, msg.text);
      return;
    case 'RT_PICK': // FamilyMart: peta akan dibuka untuk toko ini
      alive();
      job.picks = (job.picks || 0) + 1;
      if (job.picks > 4) { rtFail(job, 'Toko yang dipilih di peta tidak masuk ke form FamilyMart'); sendResponse(false); return; }
      job.pick = msg.pick;
      sendResponse(true);
      return;
    case 'RT_PICKED':
      alive();
      rtPicked(job, msg.store);
      sendResponse(true);
      return;
    case 'RT_STORE': { // 7-ELEVEN: toko kembali dari peta
      alive();
      rtPicked(job, msg.store);
      const known = rtReturnStores[job.req.sender.storeId];
      if (job.pick === 'send' && !known) {
        job.pick = 'return';
        job.picked = null;
        chrome.tabs.update(tabId, { url: rtLookupUrl('return') });
      } else {
        job.returnStore = known;
        chrome.tabs.update(tabId, { url: `${RT_SEVEN}/C2C/Page01` });
      }
      return;
    }
    case 'RT_SUBMIT': // titik tanpa kembali: catat dulu, baru halaman menekan tombol terakhir
      alive();
      if (job.submitted) { sendResponse(false); return; }
      job.submitted = true;
      rtProgress(job, 'Membuat resi');
      rtStore.set(RT_INFLIGHT_KEY, { soId: job.soId, site: job.req.site }).then(() => sendResponse(true), () => sendResponse(false));
      return true;
    case 'RT_DONE':
      rtStore.get(RT_LABELS_KEY).then(async (list) => {
        await rtStore.set(RT_LABELS_KEY, [...(list || []).filter((l) => l.resi !== msg.resi), { resi: msg.resi, order: `#${job.req.soCode}`, books: job.req.books }].slice(-50));
        await rtFinish(job, { state: 'done', resi: msg.resi });
        sendResponse(true);
      }).catch(() => sendResponse(true));
      return true;
    case 'RT_FAIL':
      rtFail(job, msg.error, msg.rejected);
      return;
    case 'RT_CLICK':
      rtClick(tabId, sender.frameId).then(() => sendResponse(true), () => sendResponse(false));
      return true;

    // Peta 7-11: dijalankan runEmap di iopen-order.js, sama dengan Auto Order iOPEN
    case 'IO_READY':
      alive();
      sendResponse({ job: { phase: 'emap', store: job.pick === 'return' ? { id: job.req.sender.storeId, names: [] } : job.req.store, picked: job.picked } });
      return;
    case 'IO_STEP':
      alive();
      if (!msg.ok) { rtFail(job, `${job.pick === 'return' ? 'Toko retur' : 'Toko tujuan'}: ${msg.error}`); sendResponse({ proceed: false }); return; }
      if (msg.picked) job.picked = msg.picked;
      sendResponse({ proceed: true });
      return;
    case 'IO_PROGRESS':
      alive();
      rtProgress(job, job.pick === 'return' ? 'Mencari toko retur' : 'Mencari toko tujuan');
      return;
    case 'IO_SHOW_TAB':
      showTab(tabId).then(() => setTimeout(() => sendResponse(true), 600), () => sendResponse(false));
      return true;
  }
});

// Klik di dunia halaman: link "javascript:" tidak jalan kalau diklik dari skrip extension, dan jendela baru (label 7-ELEVEN)
// diblokir Chrome kalau bukan diklik orang, jadi dibuka di tab yang sama.
const rtClick = (tabId, frameId) => chrome.scripting.executeScript({
  target: { tabId, frameIds: [frameId] },
  world: 'MAIN',
  func: () => {
    const el = document.querySelector('[data-kbi-click]');
    if (!el) return;
    el.removeAttribute('data-kbi-click');
    window.open = (url) => { if (url) location.href = url; return window; };
    const here = (f) => { if (/^_blank$/i.test(f.target)) f.target = '_self'; };
    const submit = HTMLFormElement.prototype.submit;
    HTMLFormElement.prototype.submit = function () { here(this); return submit.call(this); };
    document.addEventListener('submit', (e) => here(e.target));
    if (el.target) el.target = '_self';
    el.click();
  },
});

chrome.tabs.onUpdated.addListener((tabId, info) => {
  const job = rtJobOf(tabId);
  if (!job || !info.status) return;
  clearTimeout(job.silentTimer);
  if (info.status === 'loading') { job.heard = false; return; }
  if (job.heard) return; // skrip halaman aktif: batasnya RT_STEP_TIMEOUT_MS
  job.silentTimer = setTimeout(() => {
    if (rtCurrent !== job) return;
    rtFail(job, job.req.site === 'family' && !job.submitted ? 'Akun FamilyMart (FamiPort) belum login di Chrome ini. Login dulu, lalu coba lagi' : `Halaman ${RT_SITE[job.req.site]} tidak dikenal`);
  }, RT_SILENT_MS);
});
chrome.tabs.onRemoved.addListener((tabId) => {
  const job = rtJobOf(tabId);
  if (job) rtFail(job, `Tab ${RT_SITE[job.req.site]} ditutup sebelum selesai`);
  rtLabelDone(tabId);
});
