// Print Resi FamiStore (全家 好賣+, famistore.famiport.com.tw): background membuka 賣家訂單 (全部), skrip ini mencari
// tiap order modal ERP lewat kolom pencarian 訂單編號 dan membaca ID internalnya dari checkbox kartu order
// (value = ID 24 heksa), lalu membuka halaman label 列印寄件標籤 untuk semua order itu sekaligus di tab yang sama.
// Halaman label ditata ulang oleh familymart-label-layout.js dan dicetak oleh print-page.js.
// Cek pelunasan (RUN famistore): cari order di daftar yang sama, buka rinciannya, lalu baca 撥款資訊 (匯款狀態 + 執行日期) dan 付款金額.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const text = (el) => (el?.textContent || '').replace(/\s+/g, ' ').trim();
const LABEL_URL = 'https://api-dot.fami.life/orders/selected-tostore-labels';

async function waitFor(fn, timeoutMs, intervalMs = 300) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = fn();
    if (v) return v;
    await sleep(intervalMs);
  }
  return null;
}

// Checkbox order: value = ID internal 24 heksa
const orderBoxes = (root) => [...root.querySelectorAll('input[type=checkbox]')].filter((cb) => /^[0-9a-f]{24}$/.test(cb.value));

// Nomor resi (寄件編號) di kartu order: naik dari kepala kartu selama masih di kartu yang sama (satu checkbox order)
function resiOf(head) {
  for (let el = head; el && orderBoxes(el).length === 1; el = el.parentElement) {
    const resi = (text(el).match(/寄件編號\s*([A-Z0-9]+)/) || [])[1];
    if (resi) return resi;
  }
  return null;
}

// Kartu order di halaman ini: [{ orderNo, id, resi }]. Nomor order dibaca dari baris kepala kartu (elemen terdekat
// di atas checkbox yang memuat "訂單編號").
function cards() {
  return orderBoxes(document)
    .map((cb) => {
      let el = cb.parentElement;
      while (el && !/訂單編號/.test(el.textContent || '')) el = el.parentElement;
      const orderNo = (text(el).match(/訂單編號\s*([A-Z0-9]+)/) || [])[1];
      return orderNo ? { orderNo, id: cb.value, resi: resiOf(el) } : null;
    })
    .filter(Boolean);
}

// Kolom pencarian di atas daftar: jenis pencarian (訂單編號 / 寄件編號 / ...) dan isian 請輸入 (maks 10 karakter)
const searchInput = () => [...document.querySelectorAll('input')].find((i) => i.placeholder === '請輸入');
const searchType = () => document.querySelector('.family-searchbar.leftmost-item');

// Tab status 全部 (bukan 待出貨 dll.) supaya order dengan status apa pun ketemu
async function chooseAllTab() {
  const tab = await waitFor(() => [...document.querySelectorAll('.fami-chip')].find((c) => text(c) === '全部'), 10000);
  if (!tab) throw new Error('Tab 全部 di 好賣+ tidak ditemukan.');
  if (tab.classList.contains('fami-chip-active')) return;
  tab.click();
  await waitFor(() => tab.isConnected && tab.classList.contains('fami-chip-active'), 5000);
  await sleep(1000);
}

async function chooseOrderNoSearch() {
  const select = searchType();
  if (!select || text(select).includes('訂單編號')) return;
  (select.querySelector('.v-select__slot') || select).click();
  const option = await waitFor(
    () => [...document.querySelectorAll('.v-menu__content .v-list-item')].find((o) => text(o) === '訂單編號' && o.offsetParent),
    5000
  );
  if (!option) throw new Error('Pilihan pencarian 訂單編號 di 好賣+ tidak ditemukan.');
  option.click();
  await waitFor(() => text(searchType()).includes('訂單編號'), 3000);
}

// Cari satu order lewat 訂單編號 (isi kolom + Enter), tunggu kartunya muncul. Daftar awal sempat tampil kosong
// ("沒有符合條件的訂單") sebelum data dimuat, jadi yang ditunggu kartu order itu sendiri; dicoba 2x.
async function findOrder(orderNo) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const input = searchInput();
    input.focus();
    input.value = orderNo;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    for (const type of ['keydown', 'keyup']) {
      input.dispatchEvent(new KeyboardEvent(type, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
    }
    const card = await waitFor(() => cards().find((c) => c.orderNo === orderNo), 12000);
    if (card) return card;
  }
  return null;
}

async function openSearch() {
  // Belum login: 好賣+ mengalihkan ke /login tanpa memuat ulang halaman
  if (!(await waitFor(() => searchInput() || location.pathname.startsWith('/login'), 20000)) || !searchInput()) {
    throw new Error('Halaman 賣家訂單 好賣+ tidak termuat. Pastikan sudah login famistore.famiport.com.tw.');
  }
  await sleep(1000); // biarkan daftar awal selesai dimuat dulu
  await chooseAllTab();
  await chooseOrderNoSearch();
}

async function printLabels(step) {
  await openSearch();
  const ids = new Map(); // nomor order -> ID internal
  const resi = {}; // nomor resi -> nomor order
  for (const orderNo of step.orders) {
    const card = await findOrder(orderNo);
    if (card) ids.set(orderNo, card.id);
    if (card?.resi) resi[card.resi] = orderNo;
    // Kabari background tiap order (timer langkah diperpanjang, banyak order bisa makan waktu)
    chrome.runtime.sendMessage({ type: 'STEP_PROGRESS', selectedOrders: [...ids.keys()] });
  }

  const found = step.orders.filter((o) => ids.has(o));
  if (found.length === 0) return 0;
  chrome.runtime.sendMessage({ type: 'STEP_PROGRESS', selectedOrders: found });
  // QR label 好賣+ hanya memuat nomor resi, dan resi di ERP bisa salah ketik: judul buku dicocokkan lewat pasangan
  // resi -> order dari 好賣+ sendiri (label-books.js)
  await chrome.storage.local.set({ kbiFamiResi: resi });
  // URL yang sama dengan 更多 → 列印寄件標籤, tapi semua order sekaligus (orderIds berulang)
  const params = new URLSearchParams();
  for (const o of found) params.append('orderIds', ids.get(o));
  params.set('printMode', 'label');
  params.set('tempLevel', 'normal temperature');
  params.set('shippingWay', 'to store');
  location.assign(`${LABEL_URL}?${params.toString().replace(/\+/g, '%20')}`);
  return null; // pindah ke halaman label
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type !== 'PRINT_STEP' || msg.step?.site !== 'famistore') return;
  printLabels(msg.step)
    .then((count) => {
      if (count === 0) chrome.runtime.sendMessage({ type: 'STEP_DONE', ok: true, printed: 0 });
    })
    .catch((err) => chrome.runtime.sendMessage({ type: 'STEP_DONE', ok: false, error: err.message }));
});

// ----- Cek pelunasan -----
const DETAIL_PATH = /\/order-mgmt\/common-order\/[0-9a-f]{24}/;

// Isi satu baris "label：nilai" di rincian order (label ditebalkan di <span>, nilainya di <div> yang sama)
function fieldOf(label) {
  const span = [...document.querySelectorAll('span')].find((s) => text(s).replace(/[：:]$/, '').trim() === label);
  return span ? text(span.parentElement).slice(text(span).length).trim() : null;
}

function readDetail(orderNo) {
  if (!document.body.textContent.includes(orderNo)) throw new Error(`Rincian order ${orderNo} di 好賣+ tidak cocok.`);
  const status = fieldOf('匯款狀態');
  if (status !== '撥款成功') {
    const plan = fieldOf('預計撥款日') || '';
    return { transferred: false, status: `匯款狀態 ${status || '?'}${/^\d{4}\//.test(plan) ? `, 預計撥款日 ${plan}` : ''}` };
  }
  const day = (fieldOf('執行日期') || fieldOf('預計撥款日') || '').match(/(\d{4})\/(\d{1,2})\/(\d{1,2})/);
  if (!day) throw new Error('執行日期 di 撥款資訊 好賣+ tidak terbaca.');
  // 付款金額 = yang dibayar pembeli di toko = 匯款金額 per order. Ongkir seller dan 跨行匯費 dipotong per pencairan, bukan per order.
  const paid = (fieldOf('付款金額') || '').replace(/[^\d.]/g, '');
  if (!paid) throw new Error('付款金額 di rincian order 好賣+ tidak terbaca.');
  return { transferred: true, paidDate: `${day[1]}-${day[2].padStart(2, '0')}-${day[3].padStart(2, '0')}`, amount: Number(paid) };
}

async function readPayment(orderNo) {
  if (DETAIL_PATH.test(location.pathname)) {
    if (!(await waitFor(() => fieldOf('匯款狀態'), 20000))) throw new Error('撥款資訊 di rincian order 好賣+ tidak termuat.');
    await sleep(500);
    return readDetail(orderNo);
  }
  await openSearch();
  const card = await findOrder(orderNo);
  if (!card) throw new Error(`Order ${orderNo} tidak ditemukan di 好賣+.`);
  // RUN berikutnya datang dari halaman rincian
  location.assign(`/middle/order-mgmt/common-order/${card.id}`);
  return null;
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type !== 'RUN' || msg.platform !== 'famistore' || msg.action !== 'payment') return;
  readPayment(msg.orderNo)
    .then((payment) => {
      if (payment) chrome.runtime.sendMessage({ type: 'DONE', ok: true, payment });
    })
    .catch((err) => chrome.runtime.sendMessage({ type: 'DONE', ok: false, error: err.message }));
});

chrome.runtime.sendMessage({ type: 'READY' });
