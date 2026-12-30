// Cek pelunasan otomatis, sekali sehari (dimuat background.js lewat importScripts).
// Chrome menyala -> 2 menit kemudian, lalu tiap 30 menit: kalau hari ini (waktu Taiwan) belum dicek, buka ERP di tab
// latar belakang dengan ?kbiAutoCheck=<runId>. ERP (src/lib/auto-payment-check.tsx) menjalankan Cek pelunasan semua
// platform, lalu melapor AUTO_CHECK_STARTED dan AUTO_CHECK_DONE lewat erp-bridge.js.
// Berhasil: tab ERP ditutup tanpa kabar. Gagal: tab ERP dibiarkan terbuka (bubble hasilnya ada di sana) dan muncul popup
// dengan tombol Ulangi. Sesudah gagal tidak dicoba sendiri lagi hari itu: ulangnya lewat tombol Ulangi.
const AC_KEY = 'kbiAutoCheck'; // { day, last: { ok, text, at, tabId }, running: { runId, tabId, windowId, ownWindow, startedAt, started } }
const AC_ALARM = 'kbi-auto-check';
const AC_WATCH = 'kbi-auto-check-watch';
const AC_NOTE = 'kbi-auto-check';
const AC_ERP = 'https://gen-lang-client-0501656267.web.app/';
const AC_START_MS = 5 * 60000; // ERP belum mulai mengecek (belum login, halaman error, versi lama)
const AC_TIMEOUT_MS = 45 * 60000; // cek belum selesai juga

const acToday = () => new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10); // Asia/Taipei, tanpa jam musim panas
const acLoad = async () => (await chrome.storage.local.get(AC_KEY))[AC_KEY] || {};
const acSave = (state) => chrome.storage.local.set({ [AC_KEY]: state });
const acSchedule = () => chrome.alarms.create(AC_ALARM, { delayInMinutes: 2, periodInMinutes: 30 });

chrome.runtime.onStartup.addListener(async () => {
  // Tab dari sesi Chrome sebelumnya sudah tidak ada
  const state = await acLoad();
  if (state.running) await acSave({ ...state, running: null });
  acSchedule();
});
chrome.runtime.onInstalled.addListener(acSchedule);

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === AC_ALARM) acMaybeRun();
  if (alarm.name === AC_WATCH) acWatch();
});

async function acMaybeRun() {
  const state = await acLoad();
  // Extension dimuat ulang di tengah cek: alarm pengawasnya bisa hilang, jadi diawasi dari sini juga supaya tidak macet
  if (state.running) return acWatch();
  if (state.day === acToday()) return;
  acRun();
}

/** Buka ERP untuk satu kali cek. Dipanggil alarm harian atau tombol Ulangi. */
async function acRun() {
  const state = await acLoad();
  // Kosongkan dulu, supaya tab lama yang ditutup di sini tidak dilaporkan gagal
  await acSave({ ...state, running: null });
  if (state.running) await acCloseTab(state.running);
  // Tab ERP dari cek yang gagal (Ulangi), kalau masih di ERP
  const old = state.last?.ok === false && state.last.tabId ? await chrome.tabs.get(state.last.tabId).catch(() => null) : null;
  if (old?.url?.startsWith(AC_ERP)) await chrome.tabs.remove(old.id).catch(() => {});
  chrome.notifications.clear(AC_NOTE);
  const runId = String(Date.now());
  const url = `${AC_ERP}?kbiAutoCheck=${runId}`;
  const windows = await chrome.windows.getAll({ windowTypes: ['normal'] });
  let tabId, windowId, ownWindow = false;
  if (windows.length) {
    const win = windows.find((w) => w.focused) || windows[0];
    const tab = await chrome.tabs.create({ url, active: false, windowId: win.id });
    tabId = tab.id; windowId = win.id;
  } else {
    // Semua jendela Chrome tertutup: jendela sendiri yang diperkecil, ditutup lagi sesudahnya
    const win = await chrome.windows.create({ url, focused: false, state: 'minimized' });
    tabId = win.tabs[0].id; windowId = win.id; ownWindow = true;
  }
  await acSave({ ...state, running: { runId, tabId, windowId, ownWindow, startedAt: Date.now(), started: false } });
  chrome.alarms.create(AC_WATCH, { delayInMinutes: AC_START_MS / 60000 });
}

async function acWatch() {
  const { running } = await acLoad();
  if (!running) return;
  const age = Date.now() - running.startedAt;
  if (!running.started && age >= AC_START_MS - 1000) return acFail(running, 'ERP tidak memulai cek dalam 5 menit. Lihat tab ERP-nya, mungkin perlu login atau refresh.');
  if (age >= AC_TIMEOUT_MS - 1000) return acFail(running, 'Cek pelunasan belum selesai sesudah 45 menit.');
  chrome.alarms.create(AC_WATCH, { delayInMinutes: 5 });
}

async function acFinish(running, ok, text) {
  const state = await acLoad();
  if (state.running?.runId !== running.runId) return;
  chrome.alarms.clear(AC_WATCH);
  await acSave({ ...state, day: acToday(), last: { ok, text, at: Date.now(), tabId: running.tabId }, running: null });
}

// Tab ERP dibiarkan terbuka: hasil lengkapnya ada di bubble Cek pelunasan, atau halaman login-nya
async function acFail(running, text) {
  await acFinish(running, false, text);
  chrome.notifications.create(AC_NOTE, {
    type: 'basic',
    iconUrl: 'icons/kbi-128.png',
    title: 'Cek pelunasan harian gagal',
    message: text.slice(0, 250),
    buttons: [{ title: 'Ulangi' }],
    requireInteraction: true,
    priority: 2,
  });
}

async function acCloseTab(running) {
  if (running.ownWindow) await chrome.windows.remove(running.windowId).catch(() => {});
  else await chrome.tabs.remove(running.tabId).catch(() => {});
}

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg?.type !== 'AUTO_CHECK_STARTED' && msg?.type !== 'AUTO_CHECK_DONE') return;
  (async () => {
    const { running } = await acLoad();
    // Hanya tab yang dibuka extension ini (bukan cek yang ditekan sendiri di ERP)
    if (!running || running.runId !== String(msg.runId) || running.tabId !== sender.tab?.id) return;
    if (msg.type === 'AUTO_CHECK_STARTED') {
      const state = await acLoad();
      await acSave({ ...state, running: { ...running, started: true } });
      chrome.alarms.create(AC_WATCH, { delayInMinutes: 5 });
      return;
    }
    if (msg.ok) {
      await acFinish(running, true, msg.text || '');
      await acCloseTab(running);
    } else {
      await acFail(running, msg.text || 'Cek pelunasan gagal.');
    }
  })();
});

// Tab ERP ditutup sebelum cek selesai
chrome.tabs.onRemoved.addListener(async (tabId) => {
  const { running } = await acLoad();
  if (running?.tabId === tabId) acFail(running, 'Tab ERP ditutup sebelum cek pelunasan selesai.');
});

chrome.notifications.onButtonClicked.addListener((id, index) => {
  if (id === AC_NOTE && index === 0) acRun();
});
// Popup ditekan: tampilkan tab ERP yang gagal, atau buka ERP kalau tab-nya sudah ditutup
chrome.notifications.onClicked.addListener(async (id) => {
  if (id !== AC_NOTE) return;
  chrome.notifications.clear(AC_NOTE);
  const { last } = await acLoad();
  const tab = last?.tabId ? await chrome.tabs.get(last.tabId).catch(() => null) : null;
  if (tab) {
    await chrome.tabs.update(tab.id, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true, state: 'normal' });
  } else {
    chrome.tabs.create({ url: AC_ERP });
  }
});
