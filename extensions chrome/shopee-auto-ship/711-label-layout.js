// Halaman 7-11 交貨便服務單 (dari Shopee, dan iOPEN st711_c2c_od_print.php yang memakai template sama): susun ulang
// label menjadi 1 label per halaman (kertas thermal 100x150 mm), dengan judul buku dari ERP bernomor di bawah label. Label dicocokkan ke order modal lewat teksnya (交貨便服務代碼 = nomor resi,
// 寄貨訂單編號 = nomor order Shopee). Label mengecil secukupnya supaya daftar buku muat. Selesai -> data-kbi-label-layout.
(() => {
  const PAGE_W = '100mm';
  const PAGE_H_MM = 149.5; // 149.5mm: tinggi tepat 150mm bisa menghasilkan halaman kosong karena pembulatan
  const LABEL_ZOOM = 1.2; // label asli 306x454 px, diperbesar supaya memenuhi kertas
  const PX_PER_MM = 96 / 25.4;

  // Label tunggal (顯示交貨便服務單 di situs 交貨便, PrintC2CPinCode.aspx): tanpa #Panel1, dan bingkai label = induk #pnlQrcode
  const single = document.getElementById('Panel1') ? null : document.querySelector('.father > div > #pnlQrcode');
  const panel = single ? document.body.appendChild(document.createElement('div')) : document.getElementById('Panel1');
  const labels = single ? [single.parentElement]
    : [...document.querySelectorAll('.div_frame')].map((frame) => frame.parentElement);
  if (!panel || labels.length === 0) return; // struktur halaman berubah: biarkan apa adanya

  const pages = labels.map((label) => {
    const page = document.createElement('div');
    page.className = 'kbi-page';
    const stack = document.createElement('div');
    stack.className = 'kbi-stack';
    stack.append(label);
    page.append(stack);
    return page;
  });
  panel.replaceChildren(...pages);
  // Sisa halaman (judul, pembungkus label lain di iOPEN) disembunyikan; pembungkus #Panel1 diratakan supaya tidak
  // menambah halaman kosong.
  for (let el = panel; el.parentElement && el !== document.body; el = el.parentElement) {
    el.classList.add('kbi-chain');
    for (const sibling of el.parentElement.children) {
      if (sibling !== el && !['STYLE', 'LINK', 'SCRIPT'].includes(sibling.tagName)) sibling.classList.add('kbi-hide');
    }
  }

  const style = document.createElement('style');
  style.textContent = `
    @page { size: ${PAGE_W} 150mm; margin: 0; }
    html, body { margin: 0 !important; padding: 0 !important; }
    .kbi-hide { display: none !important; }
    .kbi-chain { display: block !important; width: auto !important; height: auto !important; margin: 0 !important;
      padding: 0 !important; border: 0 !important; }
    /* Microsoft JhengHei di Mac bisa tampil sebagai karakter acak */
    .kbi-page .FontBold { font-family: "PingFang TC", "Heiti TC", sans-serif !important; }
    .kbi-page {
      width: ${PAGE_W}; height: ${PAGE_H_MM}mm; overflow: hidden;
      display: flex; align-items: center; justify-content: center;
      break-after: page;
    }
    .kbi-page:last-child { break-after: auto; }
    .kbi-stack { display: flex; flex-direction: column; flex: none; }
    .kbi-stack > div:first-child { zoom: ${LABEL_ZOOM}; margin: 0 !important; height: auto !important; flex: none; }
    ${kbiLabels.booksCss}
    @media screen {
      body { background: #eee; }
      .kbi-page { background: #fff; margin: 12px auto; }
    }
  `;
  document.head.append(style);

  // Judul buku di bawah label; zoom label dikurangi kalau daftar buku tidak muat di kertas
  function addBooks(page, order, ship) {
    const stack = page.querySelector('.kbi-stack');
    const label = stack.firstElementChild;
    const made = order && kbiLabels.booksList(ship.books[order]);
    if (!made) return;
    stack.append(made.list);
    label.style.zoom = '1';
    const labelHeight = label.getBoundingClientRect().height;
    const listHeight = made.list.getBoundingClientRect().height;
    const room = PAGE_H_MM * PX_PER_MM - listHeight - 4;
    label.style.zoom = String(Math.min(LABEL_ZOOM, room / labelHeight));
  }

  // Halaman diurutkan mengikuti modal ERP (iOPEN membuat label dengan urutannya sendiri); label di luar modal ke belakang
  function apply(ship) {
    const rank = new Map(ship.order.map((orderNo, i) => [orderNo, i]));
    const items = pages.map((page, i) => {
      const order = kbiLabels.orderOf(ship, { text: page.querySelector('.kbi-stack').firstElementChild.innerText });
      return { page, order, i, rank: rank.get(String(order ?? '').toUpperCase()) ?? Infinity };
    });
    items.sort((a, b) => a.rank - b.rank || a.i - b.i);
    panel.replaceChildren(...items.map((item) => item.page));
    items.forEach((item) => addBooks(item.page, item.order, ship));
  }

  kbiLabels.shipData()
    .then(apply)
    .catch((err) => console.warn('[KBI] Judul buku 7-11 tidak ditambahkan:', err))
    .finally(() => { document.documentElement.dataset.kbiLabelLayout = String(pages.length); });
})();
