// Label Shopee 萊爾富 (Hi-Life). Shopee memberi PDF A4 (api.sls.shopee.tw/.../hilife/shipping_label); background.js
// mengalihkan tab PDF itu ke halaman ini (hilife-label.html#<url PDF>). Isi PDF dibaca dengan pdf.js lalu disusun seperti
// 寄取貨單 yang dicetak mesin di toko Hi-Life, 1 label per kertas 4x6 in, dengan judul buku dari ERP di bawahnya.
//
// Barcode tidak ditambah: tetap 6 barcode + 1 QR dengan isi yang sama. Barcode 16 / 18 karakter ditulis ulang dengan Code 128
// mode C (2 angka per simbol) seperti di kertas mesin, jadi lebih pendek; isinya dibaca dari garis barcode di PDF dan harus
// sama dengan angka yang tertulis di bawahnya. Kalau ada yang tidak cocok, label asli PDF yang dicetak (diperbesar).
// Selesai -> data-kbi-label-layout = jumlah label; gagal -> 'fail'.
(() => {
  const NS = 'http://www.w3.org/2000/svg';
  const PAGE_W = 812; // 4 in, 203 dpi
  const PAGE_H = 1213; // 6 in dikurangi 0,5 mm (tepat setinggi kertas bisa menambah halaman kosong)
  const TOP = 14;
  const LABEL_H = 1120;
  const DOTS_PER_CSS_PX = 203 / 96;
  // Printer D520 melebarkan bagian hitam (lihat familymart-label-layout.js): sisi QR ditipiskan 1 titik, garis barcode
  // setengah titik per sisi (modul terkecilnya hanya 2 titik).
  const INK_SPREAD = 1;
  const BAR_SPREAD = 0.5;
  const KAI = '"DFKai-SB", "BiauKaiTC", "BiauKai", "標楷體", "Kaiti TC", "STKaiti", serif';
  const MONO = 'Menlo, Consolas, "Courier New", monospace';
  const SANS = '"Helvetica Neue", Arial, "PingFang TC", "Microsoft JhengHei", sans-serif';

  // ----- Code 128 -----
  const WIDTHS = ('212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 ' +
    '123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 ' +
    '131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 ' +
    '213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 ' +
    '112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 ' +
    '421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 ' +
    '2331112').split(' ');
  const START_A = 103, START_B = 104, START_C = 105, STOP = 106, TO_B = 100, TO_C = 99;

  const checksum = (codes) => codes.reduce((sum, v, i) => sum + v * Math.max(i, 1), 0) % 103;

  // Lebar garis/celah (dalam modul) -> teks. null kalau bukan Code 128 yang sah.
  function decode128(runs) {
    const codes = [];
    for (let i = 0; i < runs.length - 7; i += 6) codes.push(WIDTHS.indexOf(runs.slice(i, i + 6).join('')));
    if (runs.slice(-7).join('') !== WIDTHS[STOP] || codes.length * 6 + 7 !== runs.length || codes.includes(-1)) return null;
    const check = codes.pop();
    if (codes.length < 2 || checksum(codes) !== check) return null;
    let set = { [START_A]: 'A', [START_B]: 'B', [START_C]: 'C' }[codes[0]];
    if (!set) return null;
    let out = '';
    for (const c of codes.slice(1)) {
      if (set === 'C') {
        if (c < 100) out += String(c).padStart(2, '0');
        else if (c === TO_B) set = 'B';
        else return null;
      } else if (c < (set === 'A' ? 64 : 95)) out += String.fromCharCode(c + 32);
      else if (c === TO_C) set = 'C';
      else if (c === TO_B && set === 'A') set = 'B';
      else return null;
    }
    return out;
  }

  // Barcode panjang (16 / 18 karakter): pasangan angka di depan memakai mode C seperti kertas mesin Hi-Life, sisanya
  // (mis. huruf terakhir "...850D") mode B. Barcode pendek (9 angka, kode rute): mode A, seperti PDF Shopee.
  function encode128(value) {
    const ascii = (str) => [...str].map((ch) => ch.charCodeAt(0) - 32);
    const pairs = value.length >= 10 ? value.match(/^(\d\d)*/)[0] : '';
    const rest = value.slice(pairs.length);
    const codes = pairs.length >= 4
      ? [START_C, ...pairs.match(/../g).map(Number), ...(rest ? [TO_B, ...ascii(rest)] : [])]
      : [START_A, ...ascii(value)];
    const runs = [...codes, checksum(codes), STOP].map((c) => WIDTHS[c]).join('').split('').map(Number);
    if (decode128(runs) !== value) throw new Error(`Barcode ${value} gagal dibuat.`);
    return runs;
  }

  // ----- baca PDF -----
  // pdf.js di thread utama: modul worker diimpor sendiri lewat globalThis.pdfjsWorker (sama dengan awb-layout.js)
  async function loadPdfjs() {
    const pdfjs = await import('./vendor/pdfjs/pdf.min.mjs');
    globalThis.pdfjsWorker ??= await import('./vendor/pdfjs/pdf.worker.min.mjs');
    return pdfjs;
  }

  // Semua kotak terisi di halaman (garis barcode, modul QR, bingkai), koordinat PDF (y ke atas)
  async function filledRects(pdfjs, page) {
    const { fnArray, argsArray } = await page.getOperatorList();
    const rects = [];
    fnArray.forEach((fn, i) => {
      if (fn !== pdfjs.OPS.constructPath || ![pdfjs.OPS.fill, pdfjs.OPS.eoFill].includes(argsArray[i][0])) return;
      const data = Object.values(argsArray[i][1][0] || {});
      let xs = [], ys = [];
      for (let k = 0; k < data.length;) {
        const op = data[k++]; // 0 = moveTo, 1 = lineTo, 4 = closePath
        if (op === 4) {
          const x = Math.min(...xs), y = Math.min(...ys);
          rects.push({ x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y });
        } else if (op === 0 || op === 1) {
          if (op === 0) { xs = []; ys = []; }
          xs.push(data[k++]);
          ys.push(data[k++]);
        } else break; // lengkungan: bukan garis barcode
      }
    });
    return rects;
  }

  // Potongan teks di baris yang sama dan bersambung digabung (nama bisa terpecah beberapa potong karena beda font)
  function textLines(items) {
    const parts = items.filter((i) => i.str.trim())
      .map((i) => ({ s: i.str, x: i.transform[4], y: i.transform[5], w: i.width, size: i.transform[0] }))
      .sort((a, b) => b.y - a.y || a.x - b.x);
    const lines = [];
    for (const p of parts) {
      const prev = lines.find((l) => Math.abs(l.y - p.y) < 1 && p.x - (l.x + l.w) > -1 && p.x - (l.x + l.w) < 5);
      if (prev) {
        prev.s += p.s;
        prev.w = p.x + p.w - prev.x;
      } else lines.push({ ...p });
    }
    return lines;
  }

  // Barcode: kelompok garis dengan y & tinggi sama. Urut dari atas ke bawah.
  function readBarcodes(rects) {
    const groups = new Map();
    for (const r of rects) {
      if (r.h < 12 || r.w > 4 || r.w < 0.3) continue;
      const key = `${r.y.toFixed(1)}/${r.h.toFixed(1)}`;
      groups.set(key, [...(groups.get(key) || []), r]);
    }
    return [...groups.values()].filter((g) => g.length >= 10).sort((a, b) => b[0].y - a[0].y).map((bars) => {
      bars.sort((a, b) => a.x - b.x);
      const last = bars[bars.length - 1];
      const unit = Math.min(...bars.map((b) => b.w));
      const runs = bars.flatMap((b, i) => (i ? [b.x - bars[i - 1].x - bars[i - 1].w, b.w] : [b.w])).map((v) => Math.round(v / unit));
      return { text: decode128(runs), width: last.x + last.w - bars[0].x };
    });
  }

  // QR: kotak-kotak kecil seukuran -> matriks gelap/terang (disalin apa adanya)
  function readQr(rects) {
    const cells = rects.filter((r) => r.w > 1 && r.w < 4 && Math.abs(r.w - r.h) < 0.05);
    if (cells.length < 100) return null;
    const unit = cells[0].w;
    const left = Math.min(...cells.map((c) => c.x));
    const top = Math.max(...cells.map((c) => c.y));
    const dark = new Set(cells.map((c) => `${Math.round((c.x - left) / unit)},${Math.round((top - c.y) / unit)}`));
    const size = Math.round((Math.max(...cells.map((c) => c.x)) - left) / unit) + 1;
    const rows = Math.round((top - Math.min(...cells.map((c) => c.y))) / unit) + 1;
    return size === rows && size >= 21 && size % 4 === 1 ? { size, dark } : null;
  }

  // Isi satu label. dx / dy = jarak dari pojok kiri atas bingkai label, dalam pt PDF.
  function readLabel(lines, rects) {
    const need = (value, name) => {
      if (!value) throw new Error(`${name} tidak terbaca`);
      return value;
    };
    const field = (name) => lines.map((l) => l.s.match(new RegExp(`^\\s*${name}\\s*[:：]\\s*(.*)$`))?.[1]?.trim()).find((v) => v !== undefined);
    const region = (x0, x1, y0, y1) => lines.filter((l) => l.dx >= x0 && l.dx < x1 && l.dy >= y0 && l.dy < y1)
      .sort((a, b) => a.dy - b.dy || a.dx - b.dx).map((l) => l.s.trim()).join('');

    const codes = readBarcodes(rects).map((b) => b.text);
    if (codes.length !== 6 || codes.some((c) => !c)) throw new Error(`barcode terbaca ${codes.filter(Boolean).length} dari 6`);
    const [shipA, shipB, route, sorting, pickA, pickB] = codes;
    for (const code of [shipA, shipB, sorting, pickA, pickB]) {
      if (!lines.some((l) => l.s.trim() === code)) throw new Error(`barcode ${code} tidak sama dengan angka di bawahnya`);
    }
    const routeText = region(25, 85, 170, 205);
    if (!route.endsWith(need(routeText, 'kode rute'))) throw new Error('kode rute tidak sama dengan barcodenya');

    return {
      shipA, shipB, route, sorting, pickA, pickB, routeText,
      qr: need(readQr(rects), 'QR'),
      vendor: field('廠商') ?? '',
      orderNo: need(field('訂單編號'), '訂單編號'),
      shipCode: need(field('寄件代碼'), '寄件代碼'),
      sender: need(field('寄件人'), '寄件人'),
      delivery: need(field('配'), '配'),
      storeNo: need(field('店'), '店'),
      storeName: need(region(20, 170, 265, 293), '取件門市'),
      payment: region(20, 170, 293, 309), // mis. 請收款結帳
      receiver: need(region(172, 260, 265, 325), '取件人'),
      phone: need(region(172, 260, 368, 390).match(/\d{3}/)?.[0], '手機末三碼'),
    };
  }

  // ----- gambar label -----
  function el(name, attrs = {}, content) {
    const node = document.createElementNS(NS, name);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    if (content !== undefined) node.textContent = content;
    return node;
  }

  function newSvg() {
    const page = document.createElement('div');
    page.className = 'page';
    const svg = el('svg', { viewBox: `0 0 ${PAGE_W} ${PAGE_H}` });
    page.append(svg);
    return { page, svg };
  }

  // Posisi y di bawah ini untuk tinggi label 1120 titik; f mengecilkan tinggi & huruf kalau ada daftar buku.
  // Lebar garis barcode tidak ikut dikecilkan (selalu kelipatan titik printer).
  function drawLabel(svg, d, f) {
    const L = 20, R = 792, COL = 107;
    const Y = (y) => TOP + Math.round(y * f);
    const add = (...args) => svg.appendChild(el(...args));
    const rect = (x, y, w, h) => add('rect', { x, y, width: w, height: h });
    // y = tengah huruf; maxW: huruf dipadatkan kalau terlalu panjang
    const text = (s, x, y, size, { font = KAI, anchor = 'start', weight = 400, maxW } = {}) => {
      const t = add('text', { x, y: Y(y) + size * f * 0.36, 'font-size': size * f, 'font-family': font, 'font-weight': weight, 'text-anchor': anchor }, s);
      if (maxW && t.getComputedTextLength() > maxW) {
        t.setAttribute('textLength', maxW);
        t.setAttribute('lengthAdjust', 'spacingAndGlyphs');
      }
      return t.getComputedTextLength();
    };
    const barcode = (value, x, y0, y1, dots, captionY) => {
      let at = x, path = '';
      const runs = encode128(value);
      // Jangan pernah keluar bingkai: sisakan ruang putih 10 modul di kanan, kalau tidak muat garisnya dipersempit
      const modules = runs.reduce((sum, run) => sum + run, 0) + 10;
      while (dots > 1 && x + modules * dots > R) dots--;
      if (dots < 2) throw new Error(`barcode ${value} terlalu panjang`);
      runs.forEach((run, i) => {
        if (i % 2 === 0) path += `M${at + BAR_SPREAD} ${Y(y0)}h${run * dots - 2 * BAR_SPREAD}V${Y(y1)}h${-(run * dots - 2 * BAR_SPREAD)}z`;
        at += run * dots;
      });
      add('path', { d: path });
      if (captionY) text(value, (x + at) / 2, captionY, 25, { font: MONO, anchor: 'middle' });
    };

    // Bingkai
    const lines = [[L, 0, R], [L, 123, R], [L, 483, R], [COL, 578, R], [L, 722, R], [L, LABEL_H, R]];
    for (const [x0, y, x1] of lines) rect(x0, Y(y), x1 - x0 + 2, 2);
    rect(L, Y(0), 2, Y(LABEL_H) - Y(0));
    rect(R, Y(0), 2, Y(LABEL_H) - Y(0));
    rect(COL, Y(123), 2, Y(LABEL_H) - Y(123));
    for (const [title, from, to] of [['寄件專用', 123, 483], ['物流專用', 483, 722], ['取件專用', 722, LABEL_H]]) {
      const step = Math.min(54, (to - from) / 4.3);
      [...title].forEach((ch, i) => text(ch, (L + COL) / 2 + 1, (from + to) / 2 + (i - 1.5) * step, 40, { anchor: 'middle' }));
    }

    // Kepala: logo 蝦皮購物, judul, QR
    const bagY = Y(66);
    add('path', { d: `M28 ${bagY - 10}h34l-2 28h-30z` });
    add('path', { d: `M37 ${bagY - 10}a8 9 0 0 1 16 0`, fill: 'none', stroke: '#000', 'stroke-width': 3 });
    add('text', { x: 45, y: bagY + 14, 'font-size': 22, 'font-family': SANS, 'font-weight': 700, 'text-anchor': 'middle', fill: '#fff' }, 'S');
    text('蝦皮購物', 68, 68, 31, { font: SANS, weight: 700 });
    text('萊爾富便利商店(Hi-Life)', 430, 28, 33, { anchor: 'middle' });
    text('寄取貨單', 420, 82, 54, { anchor: 'middle' });
    drawQr(add, d.qr, 762, (Y(0) + Y(123)) / 2 + 1);

    // 寄件專用
    barcode(d.shipA, 163, 131, 194, 2, 208);
    barcode(d.shipB, 163, 227, 296, 3, 311);
    text(`廠商：${d.vendor}`, 130, 350, 33);
    text(`訂單編號：${d.orderNo}`, 130, 386, 33);
    text(`寄件代碼：${d.shipCode}`, 130, 422, 33);
    text(`寄件人：${d.sender}`, 130, 458, 33);

    // 物流專用
    const routeW = text(d.routeText, 130, 532, 68, { maxW: 150 });
    text(`配：${d.delivery}`, 130 + Math.min(routeW, 150) + 16, 535, 37, { maxW: 170 });
    barcode(d.route, 490, 493, 567, 3);
    barcode(d.sorting, 163, 594, 689, 3, 705);

    // 取件專用
    text(`取件門市：${d.storeNo} ${d.storeName}`, 130, 749, 33, { maxW: 540 });
    const nameX = 130 + text('取件人：', 130, 795, 40);
    text(d.receiver, nameX, 795, 46, { font: SANS, maxW: 665 - nameX });
    const phoneX = 130 + text('手機末3碼：', 130, 850, 34);
    text(d.phone, phoneX, 850, 76, { font: '"Times New Roman", Times, serif' });
    barcode(d.pickA, 163, 884, 959, 2, 974);
    barcode(d.pickB, 163, 994, 1079, 3, 1095);
    if (d.payment) {
      const chars = [...d.payment];
      const box = { x: 684, w: 92, y0: 752, y1: 1050 };
      add('rect', { x: box.x, y: Y(box.y0), width: box.w, height: Y(box.y1) - Y(box.y0), fill: 'none', stroke: '#000', 'stroke-width': 2 });
      const step = (box.y1 - box.y0) / chars.length;
      chars.forEach((ch, i) => text(ch, box.x + box.w / 2, box.y0 + (i + 0.5) * step, Math.min(50, step), { anchor: 'middle' }));
    }
    return Y(LABEL_H) + 2;
  }

  // QR 4 titik per modul (versi besar: 3). Sisi gelap yang bersebelahan dengan terang ditipiskan (INK_SPREAD),
  // sama dengan label 全家.
  function drawQr(add, { size, dark }, right, centerY) {
    const unit = size > 25 ? 3 : 4;
    const x0 = right - size * unit;
    const y0 = Math.round(centerY - (size * unit) / 2);
    const is = (c, r) => dark.has(`${c},${r}`);
    let path = '';
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!is(c, r)) continue;
        const l = is(c - 1, r) ? 0 : INK_SPREAD, t = is(c, r - 1) ? 0 : INK_SPREAD;
        const w = unit - l - (is(c + 1, r) ? 0 : INK_SPREAD), h = unit - t - (is(c, r + 1) ? 0 : INK_SPREAD);
        path += `M${x0 + c * unit + l} ${y0 + r * unit + t}h${w}v${h}h${-w}z`;
      }
    }
    add('path', { d: path });
  }

  // Daftar judul buku (sama dengan label lain) tepat di bawah label
  function addBooks(svg, list, y, height) {
    const s = DOTS_PER_CSS_PX;
    const box = el('foreignObject', { x: 20 / s, y: y / s, width: 774 / s, height: height / s, transform: `scale(${s})` });
    const wrap = document.createElement('div');
    wrap.style.cssText = `--kbi-books: ${height / s}px`;
    wrap.append(list);
    box.append(wrap);
    svg.append(box);
  }

  // Cadangan: potongan label asli dari PDF
  async function originalLabel(page, frame) {
    const scale = 6;
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    await page.render({ canvasContext: canvas.getContext('2d'), canvas, viewport, intent: 'print' }).promise;
    const out = document.createElement('canvas');
    out.width = 261 * scale;
    out.height = 399 * scale;
    const [x, y] = viewport.convertToViewportPoint(frame.left - 2, frame.top + 2);
    const ctx = out.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(canvas, x, y, out.width, out.height, 0, 0, out.width, out.height);
    return { href: out.toDataURL('image/png'), ratio: out.width / out.height };
  }

  async function build(url) {
    const res = await fetch(url, { credentials: 'include' });
    if (!res.ok) throw new Error(`PDF label 萊爾富 gagal diunduh (${res.status}).`);
    const [data, pdfjs, ship] = [await res.arrayBuffer(), await loadPdfjs(), await kbiLabels.shipData()];
    const task = pdfjs.getDocument({ data });
    const doc = await task.promise;
    const labels = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const lines = textLines((await page.getTextContent()).items);
      const rects = await filledRects(pdfjs, page);
      // Posisi tiap label dari judulnya; satu lembar A4 bisa memuat beberapa label
      for (const title of lines.filter((l) => /Hi-Life\s*寄取貨單/.test(l.s))) {
        const frame = { left: title.x + title.w / 2 - 128.7, top: title.y + 15.9 };
        const inside = (x, y) => x >= frame.left - 3 && x <= frame.left + 260 && y <= frame.top + 3 && y >= frame.top - 399;
        const own = lines.filter((l) => inside(l.x, l.y)).map((l) => ({ ...l, dx: l.x - frame.left, dy: frame.top - l.y }));
        const label = { text: own.map((l) => l.s).join(' ') };
        try {
          label.data = readLabel(own, rects.filter((r) => inside(r.x, r.y)));
        } catch (err) {
          console.warn('[KBI] Label 萊爾富 tidak ditata ulang, label asli dipakai:', err.message);
          label.image = await originalLabel(page, frame);
        }
        label.order = kbiLabels.orderOf(ship, { orderNo: label.data?.orderNo, text: label.text });
        labels.push(label);
      }
      page.cleanup();
    }
    await task.destroy();
    // Urutan halaman mengikuti modal ERP; label di luar modal ke belakang
    const rank = new Map(ship.order.map((orderNo, i) => [orderNo, i]));
    labels.forEach((l, i) => { l.rank = rank.get(String(l.order ?? '').toUpperCase()) ?? 1e6 + i; });
    labels.sort((a, b) => a.rank - b.rank);
    return { labels, ship };
  }

  function show({ labels, ship }) {
    const style = document.createElement('style');
    style.textContent = kbiLabels.booksCss;
    document.head.append(style);
    for (const label of labels) {
      const { page, svg } = newSvg();
      document.body.append(page); // di dokumen dulu supaya lebar huruf bisa diukur
      const books = label.order && kbiLabels.booksList(ship.books[label.order]);
      // Tinggi daftar: 7,6pt per baris + 1mm + 2px (label-books.js)
      const booksH = books ? Math.ceil(((books.list.children.length * 7.6 * 96) / 72 + 96 / 25.4 + 2) * DOTS_PER_CSS_PX) : 0;
      const room = PAGE_H - TOP * 2 - booksH;
      let bottom;
      if (label.data) bottom = drawLabel(svg, label.data, Math.min(1, room / LABEL_H));
      else {
        const h = Math.min(room, 774 / label.image.ratio);
        svg.append(el('image', { href: label.image.href, x: 20, y: TOP, width: 774, height: h }));
        bottom = TOP + h;
      }
      if (books) addBooks(svg, books.list, bottom, booksH);
    }
  }

  async function run() {
    const url = new URL(decodeURIComponent(location.hash.slice(1)));
    if (url.origin !== 'https://api.sls.shopee.tw' || url.pathname !== '/api/logistic/hilife/shipping_label') throw new Error('Alamat label tidak dikenal.');
    const result = await build(url.href);
    if (result.labels.length === 0) throw new Error('PDF Shopee tidak berisi label 萊爾富.');
    show(result);
    const original = result.labels.filter((l) => l.image).length;
    const untitled = result.labels.filter((l) => !result.ship.books[l.order]?.length).map((l) => l.data?.orderNo || '?');
    document.getElementById('status').textContent = `${result.labels.length} label 萊爾富` +
      (untitled.length ? ` · tanpa judul buku: ${untitled.join(', ')} (buka ERP di Chrome ini, pastikan ordernya ada, lalu muat ulang halaman ini)` : '') +
      (original ? ` · ${original} memakai label asli Shopee (isinya tidak terbaca lengkap)` : '');
    // Hanya order yang labelnya benar-benar ada yang dilaporkan tercetak ke ERP
    chrome.runtime.sendMessage({ type: 'STEP_PROGRESS', selectedOrders: result.labels.map((l) => l.order ?? l.data?.orderNo).filter(Boolean) }).catch(() => {});
    document.documentElement.dataset.kbiLabelLayout = String(result.labels.length);
  }

  run().catch((err) => {
    console.warn('[KBI] Label 萊爾富 gagal ditata:', err);
    document.getElementById('status').textContent = `Label 萊爾富 gagal: ${err.message}`;
    document.documentElement.dataset.kbiLabelLayout = 'fail';
  });
})();
