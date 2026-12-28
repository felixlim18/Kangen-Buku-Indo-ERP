// Halaman cetak label: Shopee /awbprint (蝦皮店到店), 7-11 交貨便服務單 (Shopee 7-ELEVEN),
// 全家店到店寄件單 (Shopee 全家), iOPEN st711_c2c_od_print.php, FamiStore (好賣+) 列印寄件標籤. Dijalankan di document_start supaya cetak otomatis dari halaman ikut terdeteksi.
// Tombol "Print" di dialog cetak Chrome tetap ditekan user (extension tidak bisa menekannya).
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const text = (el) => (el?.textContent || '').replace(/\s+/g, ' ').trim();

let printStarted = false;
let printEnded = false;
window.addEventListener('beforeprint', () => { printStarted = true; });
window.addEventListener('afterprint', () => { printEnded = true; });

const isFamilyMart = location.hostname === 'api.sls.shopee.tw';
const is711 = location.hostname === 'epayment.7-11.com.tw';
const isIopen = location.hostname === 'sales.iopenmall.tw';
const isFamiStore = location.hostname === 'api-dot.fami.life'; // label FamiStore (好賣+) 列印寄件標籤
// Situs kirim 全家 (order transfer): form, hasil dan label ada di alamat yang sama, di dalam iframe fmec.famiport.com.tw.
// Hanya halaman labelnya yang ditandai familymart-label-layout.js, jadi hanya itu yang dicetak.
const isFamiC2C = location.hostname === 'ecfme.fme.com.tw';
// Label 全家 / 7-11 / iOPEN ditata ulang (1 per halaman + judul buku) oleh *-label-layout.js; tunggu selesai sebelum mencetak
const isHilife = location.protocol === 'chrome-extension:'; // Shopee 萊爾富: hilife-label.html
const layoutReady = () => !(isHilife || isFamilyMart || is711 || isIopen || isFamiStore || isFamiC2C) || !!document.documentElement.dataset.kbiLabelLayout;

async function waitFor(fn, timeoutMs, intervalMs = 300) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = fn();
    if (v) return v;
    await sleep(intervalMs);
  }
  return null;
}

// Minta tab ini ditampilkan, lalu tunggu gilirannya: kalau tab lain sedang menampilkan dialog cetak,
// background baru menampilkan tab ini setelah dialog itu selesai. Dialog hanya dibuka di tab yang tampil.
async function focusTab() {
  await chrome.runtime.sendMessage({ type: 'PRINT_FOCUS' });
  await waitFor(() => document.visibilityState === 'visible', 10 * 60000, 300);
  await sleep(300);
}

// Shopee /awbprint: PDF label di iframe. awb-layout.js menatanya ulang (label penuh 4x6 + judul buku) lalu halaman ini
// dicetak seperti Ctrl+P; kalau penataan gagal, PDF asli dicetak lewat tombol 列印出貨文件.
// true = halaman HTML yang dicetak (tab boleh ditutup setelah dialog selesai).
async function printShopeeAwb() {
  const button = await waitFor(() => {
    const done = [...document.querySelectorAll('li, p, div')].some((e) => text(e).startsWith('出貨文件已下載完成'));
    const b = [...document.querySelectorAll('button')].find((x) => text(x).includes('列印出貨文件') && !x.disabled);
    return done && document.querySelector('iframe') ? b : null;
  }, 60000);
  if (!button) throw new Error('Dokumen label Shopee tidak selesai dimuat.');
  const layout = await waitFor(() => document.documentElement.dataset.kbiAwbLayout, 180000); // ±0,3 dtk per label
  await focusTab();
  if (layout && layout !== 'fail') {
    await document.fonts?.ready;
    window.print(); // menunggu sampai dialog ditutup (Print / Cancel)
    return true;
  }
  await sleep(500);
  button.click();
  // Dialog cetak (dari iframe PDF) membuat halaman kehilangan fokus; selesai saat fokus kembali
  const opened = await waitFor(() => !document.hasFocus(), 8000, 200);
  if (opened) await waitFor(() => document.hasFocus(), 10 * 60000, 500);
  return false;
}

// Halaman label HTML (7-11 / 全家 / iOPEN): cetak seperti Ctrl+P setelah label selesai dirender
async function printHtmlPage() {
  if (document.readyState !== 'complete') await new Promise((r) => window.addEventListener('load', r, { once: true }));
  await document.fonts?.ready;
  await sleep(2500); // tata letak label berubah sesaat setelah dimuat
  await waitFor(layoutReady, isHilife ? 60000 : 15000);
  if (isHilife && !(Number(document.documentElement.dataset.kbiLabelLayout) > 0)) {
    throw new Error(document.getElementById('status')?.textContent || 'Label 萊爾富 gagal ditata.');
  }
  await focusTab();
  if (printStarted) {
    // Halaman sudah membuka dialog cetak sendiri
    await waitFor(() => printEnded, 10 * 60000, 500);
    return;
  }
  window.print(); // menunggu sampai dialog ditutup (Print / Cancel)
}

let stepReceived = false;

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type !== 'PRINT_STEP') return;
  stepReceived = true;
  const run = location.pathname.startsWith('/awbprint') ? printShopeeAwb : () => printHtmlPage().then(() => true);
  run()
    // Tab label HTML ditutup setelah dialog selesai; tab PDF Shopee dibiarkan (selesainya dialog tidak pasti)
    .then((closeTab) => chrome.runtime.sendMessage({ type: 'STEP_DONE', ok: true, closeTab }))
    .catch((err) => chrome.runtime.sendMessage({ type: 'STEP_DONE', ok: false, error: err.message }));
});

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => chrome.runtime.sendMessage({ type: 'READY' }), { once: true });
} else {
  chrome.runtime.sendMessage({ type: 'READY' });
}

// 7-11 / 全家 / 萊爾富 dibuka manual dari tombol 下載所選文件, 顯示交貨便服務單 atau 列印寄件單 (bukan Print Resi ERP): tidak ada PRINT_STEP, buka dialog cetak sendiri
if (is711 || isFamilyMart || isHilife || isFamiC2C) {
  window.addEventListener('load', () => {
    setTimeout(async () => {
      await waitFor(layoutReady, isHilife ? 60000 : isFamiC2C ? 30000 : 15000);
      if (isHilife && !(Number(document.documentElement.dataset.kbiLabelLayout) > 0)) return;
      if (isFamiC2C && !document.documentElement.dataset.kbiLabelLayout) return;
      // Label resi transfer yang dibuat dari ERP: tunggu giliran, supaya dialog cetak tidak bertumpuk (transfer-resi-bg.js)
      await chrome.runtime.sendMessage({ type: 'LABEL_TURN' }).catch(() => null);
      if (!stepReceived && !printStarted) window.print();
      chrome.runtime.sendMessage({ type: 'LABEL_PRINTED' }).catch(() => {});
    }, 2500);
  }, { once: true });
}
