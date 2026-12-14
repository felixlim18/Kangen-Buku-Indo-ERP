// Halaman Shopee /awbprint (蝦皮店到店, 寄件單 熱感列印): PDF label di iframe, satu label di kiri atas tiap halaman A6.
// PDF dibaca dengan pdf.js (vendor/pdfjs): tiap halaman digambar beresolusi tinggi, label dipotong dari batas tintanya dan
// diperbesar sampai memenuhi kertas 4x6 in, judul buku dari ERP ditulis bernomor di bawahnya (nomor order Shopee dibaca dari
// teks PDF). Tombol 列印出貨文件 lalu mencetak halaman ini, bukan PDF aslinya.
// Selesai -> data-kbi-awb-layout = jumlah label; gagal -> 'fail' (PDF asli dicetak seperti biasa).
(() => {
  const PAGE_W = '4in';
  const PAGE_H = '6in';
  const PAGE_PAD = '2mm';
  const RENDER_SCALE = 5; // 1 = 72 dpi; label ±3 in di PDF -> ±1100 px, dicetak selebar ±3,9 in (±280 dpi)
  const INK = 0.6; // kecerahan di bawah ini = tinta (batas label)

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const text = (el) => (el?.textContent || '').replace(/\s+/g, ' ').trim();
  const dataset = document.documentElement.dataset;

  async function waitFor(fn, timeoutMs, intervalMs = 300) {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      const v = fn();
      if (v) return v;
      await sleep(intervalMs);
    }
    return null;
  }

  // pdf.js tanpa Web Worker (worker dari extension tidak boleh dibuat di halaman Shopee): modul worker diimpor sendiri,
  // pdf.js memakainya langsung lewat globalThis.pdfjsWorker.
  async function loadPdfjs() {
    const pdfjs = await import(chrome.runtime.getURL('vendor/pdfjs/pdf.min.mjs'));
    globalThis.pdfjsWorker ??= await import(chrome.runtime.getURL('vendor/pdfjs/pdf.worker.min.mjs'));
    return pdfjs;
  }

  // Batas tinta (bingkai label) pada halaman yang sudah digambar
  function inkBox(canvas) {
    const { width: W, height: H } = canvas;
    const d = canvas.getContext('2d').getImageData(0, 0, W, H).data;
    let l = W, t = H, r = -1, b = -1;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        if (d[i] + d[i + 1] + d[i + 2] >= INK * 765) continue;
        if (x < l) l = x;
        if (x > r) r = x;
        if (y < t) t = y;
        b = y;
      }
    }
    return r < 0 ? null : { l, t, r, b };
  }

  async function renderLabel(page) {
    const viewport = page.getViewport({ scale: RENDER_SCALE });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    // intent 'print': pdf.js tidak memakai requestAnimationFrame, yang berhenti total di tab latar belakang (cetak lewat ERP)
    await page.render({ canvasContext: ctx, canvas, viewport, intent: 'print' }).promise;
    const box = inkBox(canvas);
    if (!box) throw new Error('Halaman PDF kosong.');
    const pad = RENDER_SCALE * 2;
    const x = Math.max(0, box.l - pad);
    const y = Math.max(0, box.t - pad);
    const w = Math.min(canvas.width, box.r + pad + 1) - x;
    const h = Math.min(canvas.height, box.b + pad + 1) - y;
    const out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    const octx = out.getContext('2d');
    octx.fillStyle = '#fff';
    octx.fillRect(0, 0, w, h);
    octx.drawImage(canvas, x, y, w, h, 0, 0, w, h);
    canvas.width = canvas.height = 0; // lepas memori halaman penuh
    // Simpan sebagai gambar PNG (hemat memori untuk banyak label; tetap tajam, tanpa kompresi)
    // Kalau CSP halaman menolak gambar blob:, kanvasnya sendiri yang dipakai.
    try {
      const blob = await new Promise((res) => out.toBlob(res, 'image/png'));
      const img = new Image();
      img.src = URL.createObjectURL(blob);
      await Promise.race([img.decode(), sleep(5000).then(() => { throw new Error('timeout'); })]);
      out.width = out.height = 0;
      return { img, ratio: w / h };
    } catch {
      return { img: out, ratio: w / h };
    }
  }

  function orderInfo(pageText) {
    const t = pageText.replace(/\s+/g, ' ');
    const orderNo = (t.match(/蝦皮訂單編號\s*[:：]?\s*(\d{6}[A-Z0-9]{8})/) || t.match(/\b(\d{6}[A-Z0-9]{8})\b/))?.[1];
    return { orderNo, text: t };
  }

  async function build(iframe) {
    const data = await (await fetch(iframe.src)).arrayBuffer();
    const [pdfjs, ship] = await Promise.all([loadPdfjs(), kbiLabels.shipData()]);
    const task = pdfjs.getDocument({ data });
    const doc = await task.promise;
    const pages = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      // Hanya 熱感列印 (satu label per halaman A6, 297x419 pt). 一般列印 (A4, beberapa label) dibiarkan apa adanya.
      const size = page.getViewport({ scale: 1 });
      if (size.width > 340 || size.height > 480) throw new Error('Bukan label 熱感列印 (halaman lebih besar dari A6).');
      const content = await page.getTextContent();
      const info = orderInfo(content.items.map((i) => i.str).join(' '));
      const { img, ratio } = await renderLabel(page);
      const { page: el, label } = kbiLabels.newPage(ratio);
      label.append(img);
      const order = kbiLabels.orderOf(ship, info);
      if (order) kbiLabels.addBooks(el, ship.books[order]);
      pages.push(el);
      page.cleanup();
    }
    await task.destroy();
    return pages;
  }

  function show(pages, iframe) {
    kbiLabels.addPageStyle({ width: PAGE_W, height: PAGE_H, pad: PAGE_PAD });
    const style = document.createElement('style');
    // Layar: label tampil di bawah pesan Shopee, menggantikan PDF; latar abu-abu seperti penampil PDF
    style.textContent = '@media screen { body { background: #525659 !important; } }';
    document.head.append(style);
    iframe.style.display = 'none';
    document.body.append(...pages);
  }

  // Tombol 列印出貨文件 (juga saat dibuka manual dari 下載所選文件) mencetak halaman label ini. Diklik sebelum penataan
  // selesai: tunggu dulu; kalau penataan gagal, klik diteruskan ke Shopee (PDF asli).
  let layoutResult = null;
  const layoutDone = new Promise((resolve) => { layoutResult = resolve; });
  let passThrough = false;
  function takeOverPrintButton() {
    document.addEventListener('click', (e) => {
      const button = e.target.closest?.('button');
      if (passThrough || !button || !text(button).includes('列印出貨文件')) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      layoutDone.then((ok) => {
        if (ok) return window.print();
        passThrough = true;
        button.click();
        passThrough = false;
      });
    }, true);
  }

  async function run() {
    const iframe = await waitFor(() => {
      const done = [...document.querySelectorAll('li, p, div')].some((e) => text(e).startsWith('出貨文件已下載完成'));
      const f = document.querySelector('iframe');
      return done && f?.src.startsWith('blob:') ? f : null;
    }, 60000);
    if (!iframe) throw new Error('PDF label tidak termuat.');
    const pages = await build(iframe);
    if (pages.length === 0) throw new Error('PDF tanpa halaman.');
    show(pages, iframe);
    dataset.kbiAwbLayout = String(pages.length);
    layoutResult(true);
  }

  takeOverPrintButton();
  run().catch((err) => {
    console.warn('[KBI] Label 蝦皮店到店 tidak ditata ulang, PDF asli dipakai:', err);
    dataset.kbiAwbLayout = 'fail';
    layoutResult(false);
  });
})();
