// Bersama untuk halaman label (全家, 蝦皮店到店, 7-ELEVEN, iOPEN Mall): data modal ERP dan daftar judul buku bernomor
// di bawah label. ERP mengirimnya lewat erp-bridge.js (SHIP_ORDER) ke chrome.storage:
// kbiShipOrder = urutan nomor order modal, kbiShipBooks = { nomorOrder: ['Judul', 'Judul ×2', ...] },
// kbiShipResi = { NOMORRESI: nomorOrder }. kbiAllBooks / kbiAllResi = sama, untuk semua order yang belum selesai
// (SHIP_BOOKS dari Sales Orders); dipakai untuk label di luar modal.
// kbiFamiResi = { NOMORRESI: nomorOrder } dari kartu order 好賣+ sendiri (famistore.js), mengalahkan resi dari ERP.
// Versi extension yang menata halaman ini (untuk cek apakah extension sudah di-reload): <html data-kbi-ext-version>
document.documentElement.dataset.kbiExtVersion = chrome.runtime.getManifest().version;

globalThis.kbiLabels = (() => {
  // Satu baris daftar buku (6pt x line-height 1,25) dan baris maksimal
  const BOOK_LINE = '7.6pt';
  const BOOK_MAX_LINES = 8;

  const clean = (s) => String(s || '').replace(/[^0-9A-Za-z]/g, '').toUpperCase();

  // Minta judul terbaru ke tab ERP yang terbuka, tunggu sampai tersimpan (maks 5 detik; tanpa tab ERP tidak menunggu)
  async function refreshBooks() {
    let stop;
    const stored = new Promise((resolve) => {
      const onChange = (changes, area) => { if (area === 'local' && changes.kbiAllBooksAt) resolve(); };
      chrome.storage.onChanged.addListener(onChange);
      stop = () => chrome.storage.onChanged.removeListener(onChange);
    });
    try {
      if (await chrome.runtime.sendMessage({ type: 'NEED_BOOKS' })) {
        await Promise.race([stored, new Promise((r) => setTimeout(r, 5000))]);
      }
    } catch { /* pakai judul yang sudah tersimpan */ }
    stop();
  }

  async function shipData() {
    try {
      await refreshBooks();
      const r = await chrome.storage.local.get(['kbiShipOrder', 'kbiShipBooks', 'kbiShipResi', 'kbiAllBooks', 'kbiAllResi', 'kbiFamiResi', 'kbiTransferLabels']);
      const made = r.kbiTransferLabels || []; // resi yang baru dibuat extension, mungkin belum tercatat di ERP
      return {
        order: r.kbiShipOrder || [],
        books: { ...Object.fromEntries(made.map((l) => [l.order, l.books])), ...r.kbiAllBooks, ...r.kbiShipBooks },
        resi: { ...Object.fromEntries(made.map((l) => [l.resi, l.order])), ...r.kbiAllResi, ...r.kbiShipResi, ...r.kbiFamiResi },
      };
    } catch {
      return { order: [], books: {}, resi: {} };
    }
  }

  // Nomor order modal untuk satu label, dari nomor order yang sudah diketahui atau dari teks label
  // (nomor order / nomor resi yang tertulis di label). Yang terpanjang menang supaya tidak salah cocok.
  function orderOf(ship, { orderNo, text } = {}) {
    if (orderNo && ship.books[orderNo]) return orderNo;
    const haystack = clean(text);
    if (!haystack) return null;
    let best = null;
    const consider = (key, order) => {
      if (key.length >= 8 && haystack.includes(key) && (!best || key.length > best.len)) best = { order, len: key.length };
    };
    for (const order of Object.keys(ship.books)) consider(clean(order), order);
    for (const [resi, order] of Object.entries(ship.resi)) consider(clean(resi), order);
    return best?.order ?? null;
  }

  // <ol> judul buku bernomor 1., 2., ... dengan jumlah (1x, 2x, ...) di kanan. Judul terlalu panjang dipotong "…"
  // (satu baris per buku), jumlah tetap terlihat. ERP menulis jumlah >1 sebagai akhiran " ×2" pada judul.
  // Tingginya (dipakai untuk mengecilkan label) dikembalikan sebagai panjang CSS.
  function booksList(books) {
    if (!books?.length) return null;
    const more = books.length > BOOK_MAX_LINES;
    const lines = (more ? books.slice(0, BOOK_MAX_LINES - 1) : books).map((entry, i) => {
      const m = String(entry).match(/^(.*?)\s*×\s*(\d+)$/);
      return [`${i + 1}.`, m ? m[1] : String(entry), `${m ? m[2] : 1}x`];
    });
    if (more) lines.push(['', `… +${books.length - BOOK_MAX_LINES + 1} buku lain`, '']);
    const list = document.createElement('ol');
    list.className = 'kbi-books';
    for (const parts of lines) {
      const li = document.createElement('li');
      ['no', 'title', 'qty'].forEach((cls, i) => {
        const span = document.createElement('span');
        span.className = `kbi-books-${cls}`;
        span.textContent = parts[i];
        li.append(span);
      });
      list.append(li);
    }
    return { list, height: `calc(${lines.length} * ${BOOK_LINE} + 1mm + 2px)` };
  }

  // Halaman satu label: .kbi-page > .kbi-stack > (.kbi-label + .kbi-books). Label sebesar mungkin di dalam kertas
  // (sisa tinggi setelah daftar buku), perbandingan sisinya tetap (--kbi-ratio = lebar / tinggi).
  function newPage(ratio) {
    const page = document.createElement('div');
    page.className = 'kbi-page';
    const stack = document.createElement('div');
    stack.className = 'kbi-stack';
    const label = document.createElement('div');
    label.className = 'kbi-label';
    stack.append(label);
    page.append(stack);
    setRatio(page, ratio);
    return { page, label };
  }

  function setRatio(page, ratio) {
    page.style.setProperty('--kbi-ratio', String(ratio));
    page.querySelector('.kbi-label').style.aspectRatio = String(ratio);
  }

  function addBooks(page, books) {
    const made = booksList(books);
    if (!made) return;
    page.style.setProperty('--kbi-books', made.height);
    page.querySelector('.kbi-stack').append(made.list);
  }

  // Gaya daftar buku saja (dipakai juga oleh label HTML 7-11 / iOPEN)
  const booksCss = `
    .kbi-books {
      flex: none; box-sizing: border-box; width: 0; min-width: 100%; height: var(--kbi-books);
      margin: 0; padding: 0.5mm 1.5mm; list-style: none; overflow: hidden;
      border: 1.5px solid #000; border-top: none; background: #fff; color: #000; text-align: left;
      font: 6pt/1.25 -apple-system, "Helvetica Neue", Arial, "PingFang TC", sans-serif;
    }
    .kbi-books li { display: flex; white-space: nowrap; }
    .kbi-books-no { flex: none; min-width: 2.6mm; }
    .kbi-books-title { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
    .kbi-books-qty { flex: none; padding-left: 1.2mm; font-weight: 700; }
  `;

  // Halaman label gambar (全家 / 蝦皮店到店): satu label per kertas. Saat cetak ukurannya mengikuti area kertas (vw/vh),
  // jadi setelan Scale / Margins dialog cetak tidak membuat label tumpah ke halaman berikutnya; elemen lain halaman
  // disembunyikan (tanpa halaman kosong). Tinggi dikurangi sedikit: tepat setinggi kertas bisa menambah halaman kosong.
  function addPageStyle({ width, height, pad }) {
    const style = document.createElement('style');
    const labelWidth = (w, h) =>
      `min(calc(${w} - 2 * ${pad}), calc((${h} - 2 * ${pad} - var(--kbi-books, 0px)) * var(--kbi-ratio)))`;
    style.textContent = `
      @page { size: ${width} ${height}; margin: 0; }
      .kbi-page {
        overflow: hidden;
        display: flex; align-items: center; justify-content: center;
      }
      .kbi-page + .kbi-page { break-before: page; }
      .kbi-stack { display: flex; flex-direction: column; flex: none; }
      .kbi-label { position: relative; flex: none; }
      .kbi-label canvas, .kbi-label img { display: block; width: 100% !important; height: 100% !important; }
      ${booksCss}
      @media screen {
        .kbi-page { width: ${width}; height: ${height}; background: #fff; margin: 12px auto; box-shadow: 0 1px 4px rgba(0,0,0,.3); }
        .kbi-label { width: ${labelWidth(width, height)}; }
      }
      @media print {
        html, body { margin: 0 !important; padding: 0 !important; background: #fff !important; }
        body > :not(.kbi-page) { display: none !important; }
        .kbi-page { width: 100vw; height: calc(100vh - 0.5mm); margin: 0; box-shadow: none; }
        .kbi-label { width: ${labelWidth('100vw', '100vh')}; }
      }
    `;
    document.head.append(style);
  }

  return { shipData, orderOf, booksList, newPage, setRatio, addBooks, booksCss, addPageStyle };
})();
