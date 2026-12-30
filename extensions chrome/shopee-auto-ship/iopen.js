// Otomatisasi iOPEN Mall 賣家中心: 新訂單 (待出貨) -> cari 訂單編號 -> 取寄件編號 -> baca nomor resi.
// Background membuka daftar 待出貨 yang sudah difilter 訂單編號. Setiap kali halaman di tab kerja
// selesai dimuat, background mengirim RUN lagi, jadi skrip ini menangani halaman mana pun yang sedang tampil.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const text = (el) => (el?.textContent || '').replace(/\s+/g, ' ').trim();
const RESI_RE = /^[A-Z0-9]{8,20}$/;

async function waitFor(fn, timeoutMs, intervalMs = 300) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = fn();
    if (v) return v;
    await sleep(intervalMs);
  }
  return null;
}

// Halaman hasil setelah 取寄件編號: "已成功產生寄件編號" + nomor resi
async function readCreatedCaseNo(orderNo) {
  const label = await waitFor(
    () => [...document.querySelectorAll('body *')].find((e) => e.children.length === 0 && text(e) === '已成功產生寄件編號'),
    10000
  );
  if (!label) {
    const main = text(document.querySelector('#pic-content') || document.body).slice(0, 120);
    throw new Error(`iOPEN tidak menampilkan nomor resi. Pesan halaman: ${main || '-'}`);
  }
  if (!text(document.body).includes(orderNo)) {
    throw new Error(`Halaman hasil iOPEN bukan untuk order ${orderNo}.`);
  }
  // Nomor resi ada di elemen setelah label, cukup cari teks berbentuk resi di blok yang sama
  let box = label.parentElement;
  for (let i = 0; i < 3 && box; i++, box = box.parentElement) {
    const resi = [...box.querySelectorAll('*')].map(text).find((t) => RESI_RE.test(t) && t !== orderNo);
    if (resi) return resi;
  }
  throw new Error('Nomor resi di halaman hasil iOPEN tidak terbaca.');
}

// Daftar order (待出貨 / 出貨中) hasil pencarian 訂單編號
async function handleOrderList(orderNo, status) {
  const card = await waitFor(() => {
    const found = [...document.querySelectorAll('li.admweb-v2-orderlist__card')].find((c) =>
      [...c.querySelectorAll('.admweb-v2-orderlist--order_no')].some((a) => text(a) === orderNo)
    );
    if (found) return found;
    // Kartu & placeholder "目前無訂單資料" sama-sama baru dirender setelah data AJAX diterima
    return document.querySelector('#pic-content .admweb-v2-NoData') ? 'EMPTY' : null;
  }, 15000);
  if (!card) throw new Error('Daftar order iOPEN tidak termuat.');

  if (card === 'EMPTY') {
    if (status === '11') {
      // Tidak ada di 待出貨: mungkin nomor resinya sudah pernah diambil -> cek tab 出貨中
      const url = new URL(location.href);
      url.searchParams.set('order_status', '21');
      url.hash = 'tab21';
      location.href = url.toString();
      return null;
    }
    throw new Error(`Order ${orderNo} tidak ditemukan di 待出貨 maupun 出貨中 iOPEN Mall.`);
  }

  // Sudah punya nomor resi (kolom 配送方式)
  const existing = text(card.querySelector('.admweb-v2-orderlist-delivery_no'));
  if (RESI_RE.test(existing)) return existing;

  const btn = [...card.querySelectorAll('button.admweb-v2-orderlist__card-actions--btn')].find(
    (b) => b.dataset.order_uid === orderNo && text(b).includes('取寄件編號')
  );
  if (!btn) {
    const labels = [...card.querySelectorAll('button')].map(text).join(', ');
    throw new Error(`Tombol 取寄件編號 tidak ada di order ini (aksi tersedia: ${labels || '-'}).`);
  }
  btn.click();

  // Normalnya halaman langsung pindah ke hasil 產生寄件編號. Kalau masih di sini, iOPEN menampilkan pesan error.
  await sleep(20000);
  const alertBox = [...document.querySelectorAll('.modal, [class*="alert"], [class*="Alert"]')].map(text).find(Boolean);
  throw new Error(`取寄件編號 gagal${alertBox ? `: ${alertBox.slice(0, 120)}` : ''}.`);
}

async function run(orderNo) {
  const params = new URLSearchParams(location.search);
  const action = params.get('action');
  if (action === 'create_delivery_case_no_pic') return readCreatedCaseNo(orderNo);
  if (action === 'order_control_pic') return handleOrderList(orderNo, params.get('order_status'));
  throw new Error('Halaman iOPEN Mall tidak dikenali. Pastikan sudah login 賣家中心.');
}

// ===== Cetak label: 訂單批次作業 (出貨中) → centang order → 列印超商標籤 → 列印寄件標籤(單排) =====
async function printLabels(step) {
  const action = new URLSearchParams(location.search).get('action');
  document.documentElement.dataset.kbiSameTab = '1'; // halaman cetak dibuka di tab ini (lihat kbi-main.js)

  if (action === 'order_delivery_print_pic') {
    const single = await waitFor(() => [...document.querySelectorAll('button')].find((b) => text(b) === '列印寄件標籤(單排)'), 10000);
    if (!single) throw new Error('Tombol 列印寄件標籤(單排) tidak ditemukan.');
    single.click();
    return null; // pindah ke halaman label
  }

  if (action !== 'order_control_batch_pic') throw new Error('Halaman iOPEN Mall tidak dikenali. Pastikan sudah login 賣家中心.');

  const loaded = await waitFor(
    () => document.querySelector('li.admweb-v2-orderlist__card') || document.querySelector('#pic-content .admweb-v2-NoData'),
    15000
  );
  if (!loaded) throw new Error('Daftar 訂單批次作業 tidak termuat.');

  const found = [];
  for (const orderNo of step.orders) {
    const cb = document.getElementById(orderNo);
    if (cb?.classList.contains('js-admweb-v2--order-checkbox')) {
      cb.checked = true;
      found.push(orderNo);
    }
  }
  if (found.length === 0) return 0;
  chrome.runtime.sendMessage({ type: 'STEP_PROGRESS', selectedOrders: found });

  const button = [...document.querySelectorAll('button')].find((b) => text(b) === '列印超商標籤');
  if (!button) throw new Error('Tombol 列印超商標籤 tidak ditemukan.');
  button.click();
  return null; // pindah ke 多筆列印超商標籤
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type !== 'PRINT_STEP' || msg.step?.site !== 'iopen') return;
  printLabels(msg.step)
    .then(async (count) => {
      if (count === 0) {
        chrome.runtime.sendMessage({ type: 'STEP_DONE', ok: true, printed: 0 });
        return;
      }
      // Normalnya halaman pindah. Kalau masih di sini, iOPEN menampilkan pesan error (mis. 溫層 berbeda).
      await sleep(20000);
      const alertText = [...document.querySelectorAll('.modal, [class*="alert"], [class*="Alert"]')].map(text).find(Boolean);
      chrome.runtime.sendMessage({ type: 'STEP_DONE', ok: false, error: `iOPEN tidak membuka halaman cetak${alertText ? `: ${alertText.slice(0, 120)}` : ''}.` });
    })
    .catch((err) => chrome.runtime.sendMessage({ type: 'STEP_DONE', ok: false, error: err.message }));
});

// ===== Cek pelunasan: 帳務管理 → 對帳單 → 對帳單詳情 → baris order → 撥款金額 =====
// iOPEN membatasi jumlah permintaan (HTTP 429: halaman tampil tanpa CSS/JS). Jadi halaman TIDAK dibuka ulang per order:
// daftar 對帳單 diambil sekali, tiap 對帳單詳情 dibaca sekali (HTML saja, dengan jeda), lalu semua order dicocokkan dari situ.
// 對帳單 yang sudah 匯款成功 tidak berubah lagi, jadi disimpan di chrome.storage.local.
const PAY_STORE = 'kbiIopenStatements';
const PAY_MONTHS = 6;
const PAY_LIST_REUSE_MS = 10 * 60000;
const PAY_GAP_MS = 400; // jeda antar 對帳單詳情
const PAY_LIMIT_WAIT_MS = 5 * 60000; // setelah 429: jangan kirim permintaan apa pun selama ini
const PAID = '匯款成功';
// Kolom biaya iOPEN di 對帳單詳情 (ditulis negatif: "- $ 38")
const PAY_FEE_COLS = ['物流處理費', '金流手續費', '行銷服務費', '行銷推廣費', '行銷活動費'];
const isoDate = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const slashDate = (s) => {
  const m = (s || '').match(/(\d{4})\/(\d{1,2})\/(\d{1,2})/);
  return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : null;
};
const money = (s) => {
  const m = (s || '').match(/^(-?)\s*\$\s*(\d[\d,]*(?:\.\d+)?)$/);
  return m ? Number(m[2].replace(/,/g, '')) * (m[1] ? -1 : 1) : null;
};

let payLimitedUntil = 0;
let payLoading = null;
let payIndex = null; // { at, statements: [{ no, status, paidDate, rows }] }
let payList = null; // { at, list }: daftar 對帳單 terakhir, dipakai lagi untuk membaca 跨行匯費 tanpa permintaan baru

async function payFetch(query, body) {
  const res = await fetch(`${location.origin}${location.pathname}?${query}`, body ? { method: 'POST', body, headers: { 'X-Requested-With': 'XMLHttpRequest' } } : {});
  if (res.status === 429) payLimitedUntil = Date.now() + PAY_LIMIT_WAIT_MS;
  checkPayLimit();
  if (!res.ok) throw new Error(`iOPEN Mall menjawab error ${res.status}. Coba lagi nanti.`);
  return res.text();
}

function checkPayLimit() {
  const left = payLimitedUntil - Date.now();
  if (left > 0) throw new Error(`iOPEN Mall sedang membatasi permintaan (429). Coba lagi ${Math.ceil(left / 60000)} menit lagi.`);
}

async function payStatementList() {
  const from = new Date();
  from.setMonth(from.getMonth() - PAY_MONTHS);
  const list = [];
  for (let page = 1, pages = 1; page <= pages; page++) {
    const raw = await payFetch('action=account_statement_pic', new URLSearchParams({
      myAct: 'GET_LIST', r_status: '', billing_org: '', s_date_start: isoDate(from), s_date_end: isoDate(new Date()),
      s_no_type: '', s_no: '', PageIdx: String(page), is_search: '',
    }));
    let data = null;
    try {
      data = JSON.parse(raw);
    } catch {}
    if (!Array.isArray(data?.billing_list)) throw new Error('Daftar 對帳單 iOPEN tidak terbaca. Pastikan sudah login 賣家中心.');
    pages = Number(data.total_page) || 1;
    for (const b of data.billing_list) {
      list.push({ no: b.wbilm_no, status: b.r_status_desc, paidDate: slashDate(b.remittance_date), payable: b.wbil_payable_amt, fee: b.remittance_fee_amt, net: b.actual_payable_amt });
    }
  }
  payList = { at: Date.now(), list };
  return list;
}

// ===== Pencairan: 跨行匯費 dipotong sekali per 對帳單 (應撥款金額 − 跨行匯費 = 實際撥款金額), bukan per order =====
const listAmount = (v) => (/^\d+(\.\d+)?$/.test(String(v ?? '').replace(/,/g, '').trim()) ? Number(String(v).replace(/,/g, '')) : null);

async function readPayouts(known) {
  if (!isPaymentPage()) throw new Error('Halaman iOPEN Mall tidak dikenali. Pastikan sudah login 賣家中心.');
  let list = payList && Date.now() - payList.at < PAY_LIST_REUSE_MS ? payList.list : null;
  if (!list) {
    checkPayLimit();
    list = await payStatementList();
  }
  return list.filter((b) => b.status === PAID && !known.includes(b.no)).map((b) => {
    const payable = listAmount(b.payable), fee = listAmount(b.fee), net = listAmount(b.net);
    // Lebih baik gagal daripada mencatat angka yang salah kalau iOPEN mengubah datanya
    if (!b.no || !b.paidDate || payable == null || fee == null || net == null || Math.abs(payable - fee - net) > 0.001) {
      throw new Error(`跨行匯費 對帳單 ${b.no || '?'} iOPEN tidak terbaca.`);
    }
    return { no: b.no, date: b.paidDate, payable, fee, net };
  });
}

function parseStatement(html, no) {
  const page = new DOMParser().parseFromString(html, 'text/html');
  const info = {};
  for (const dt of page.querySelectorAll('dl.admweb-v2-account__info dt')) info[text(dt)] = text(dt.nextElementSibling);
  if (info['對帳單編號'] !== no) throw new Error(`對帳單詳情 ${no} iOPEN tidak terbaca. Pastikan sudah login 賣家中心.`);

  const rows = [];
  for (const table of page.querySelectorAll('table.admweb-v2-account__order-basic')) {
    const head = [...table.rows[0].cells].map(text);
    for (const row of [...table.rows].slice(1)) {
      const cell = (name) => {
        const i = head.findIndex((h) => h.startsWith(name));
        return i < 0 ? '' : text(row.cells[i]);
      };
      const fees = PAY_FEE_COLS.map((name) => money(cell(name)));
      rows.push({
        ids: cell('訂單編號').split(' '), // nomor order + nomor resi
        amount: money(cell('撥款金額')),
        // Rincian potongan, supaya ERP bisa mencatat biaya yang belum ada di SO (mis. 金流手續費 2,5% sejak Okt 2026)
        orderAmount: money(cell('訂單金額')),
        platformFee: fees.includes(null) ? null : -fees.reduce((a, b) => a + b, 0),
      });
    }
  }
  return { no, status: info['匯款狀態'] || '?', paidDate: slashDate(info['匯款時間']), rows };
}

// Satu pembacaan untuk semua order: kalau order sebelumnya timeout, order berikutnya menunggu pembacaan yang sama
function loadPayIndex() {
  if (payIndex && Date.now() - payIndex.at < PAY_LIST_REUSE_MS) return payIndex.statements;
  payLoading ||= readPayIndex().finally(() => { payLoading = null; });
  return payLoading;
}

async function readPayIndex() {
  const list = await payStatementList();
  const stored = (await chrome.storage.local.get(PAY_STORE))[PAY_STORE] || {};
  const paid = {}; // hanya yang masih ada di daftar, supaya simpanan tidak terus membesar
  for (const { no } of list) if (stored[no]) paid[no] = stored[no];
  const statements = [];
  for (const { no } of list) {
    let st = paid[no];
    if (!st) {
      await sleep(PAY_GAP_MS);
      st = parseStatement(await payFetch(`action=account_statement_detail_pic&wbilm_no=${encodeURIComponent(no)}`), no);
      if (st.status === PAID && st.paidDate && st.rows.length) {
        // Disimpan satu per satu: kalau terputus di tengah, percobaan berikutnya melanjutkan
        paid[no] = st;
        await chrome.storage.local.set({ [PAY_STORE]: paid });
      }
    }
    statements.push(st);
  }
  payIndex = { at: Date.now(), statements };
  return statements;
}

async function runPayment(orderNo) {
  if (!isPaymentPage()) throw new Error('Halaman iOPEN Mall tidak dikenali. Pastikan sudah login 賣家中心.');
  checkPayLimit();
  const found = (await loadPayIndex()).flatMap((st) => st.rows.filter((r) => r.ids.includes(orderNo)).map((row) => ({ st, row })));
  if (found.length === 0) return { transferred: false, status: `Belum masuk 對帳單 (${PAY_MONTHS} bulan terakhir)` };
  const paid = found.filter((f) => f.st.status === PAID);
  if (paid.length === 0) return { transferred: false, status: `對帳單 ${found.map((f) => f.st.status).join(', ')}` };
  if (paid.length > 1) throw new Error(`Order ada di ${paid.length} baris 對帳單 匯款成功, cek manual.`);
  const { st, row } = paid[0];
  if (!st.paidDate) throw new Error('匯款時間 di 對帳單詳情 tidak terbaca.');
  if (row.amount == null) throw new Error('撥款金額 order ini tidak terbaca.');
  return { transferred: true, paidDate: st.paidDate, amount: row.amount, orderAmount: row.orderAmount, platformFee: row.platformFee, statementNo: st.no };
}

const isPaymentPage = () => new URLSearchParams(location.search).get('action') === 'account_statement_pic';

// Halaman 對帳單 yang sudah terbuka dipakai langsung untuk order berikutnya, tanpa refresh
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'PING') sendResponse({ ready: isPaymentPage() });
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type !== 'RUN' || msg.platform !== 'iopen' || msg.action !== 'payment') return;
  runPayment(msg.orderNo)
    .then((payment) => chrome.runtime.sendMessage({ type: 'DONE', ok: true, payment }))
    .catch((err) => chrome.runtime.sendMessage({ type: 'DONE', ok: false, noRetry: true, error: err.message }));
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type !== 'RUN' || msg.platform !== 'iopen' || msg.action !== 'payouts') return;
  readPayouts(msg.known || [])
    .then((payouts) => chrome.runtime.sendMessage({ type: 'DONE', ok: true, payouts }))
    .catch((err) => chrome.runtime.sendMessage({ type: 'DONE', ok: false, noRetry: true, error: err.message }));
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type !== 'RUN' || msg.platform !== 'iopen' || msg.action !== 'ship') return;
  run(msg.orderNo)
    .then((resi) => {
      // null = halaman sedang pindah, RUN berikutnya datang dari halaman baru
      if (resi) chrome.runtime.sendMessage({ type: 'DONE', ok: true, resi: resi.toUpperCase() });
    })
    .catch((err) => chrome.runtime.sendMessage({ type: 'DONE', ok: false, error: err.message }));
});

chrome.runtime.sendMessage({ type: 'READY' });
