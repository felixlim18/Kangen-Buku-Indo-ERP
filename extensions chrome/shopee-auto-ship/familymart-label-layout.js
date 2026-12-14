// Halaman Shopee 全家店到店寄件單: tiap lembar A4 berupa satu gambar (<img>; versi lama <canvas>) berisi sampai 4 label
// dengan garis potong. Tiap label dipotong dari bingkainya ke halaman sendiri (kertas 4x6 in, tanpa atur scale), QR digambar
// ulang sebagai vektor, dan halaman diurutkan mengikuti modal ERP (nomor order Shopee dibaca dari isi QR). Judul buku order itu
// dari ERP ditulis bernomor di bawah label (label mengecil secukupnya).
// Disusun begitu gambar selesai dimuat, jadi tampilan layar sama dengan hasil cetak; selesai -> data-kbi-label-layout.
// Juga untuk 好賣+ (api-dot.fami.life 列印寄件標籤): gambar 寄件單 yang sama, tapi dipasang sebagai background-image
// .div-img-print (seperempat gambar per div) dari domain tanpa CORS, jadi diambil lewat background.js dulu.
(() => {
  const PAGE_W = '4in';
  const PAGE_H = '6in';
  const PAGE_PAD = '2mm';
  const QR_MAX_SCALE = 1.6; // batas pembesaran QR (1 = seukuran QR asli); dikurangi otomatis kalau menabrak teks
  // Garis potong di tepi paling luar gambar kadang tampak utuh: abaikan beberapa piksel terakhir. Jangan lebih dari itu:
  // bingkai label baris bawah di lembar A4 berakhir sekitar 1% dari tepi bawah.
  const EDGE_PX = 4;

  // Kelompok indeks yang lolos test, dipisah jarak kosong minimal `gap`
  function runs(from, to, test, gap) {
    const out = [];
    for (let i = from; i < to; i++) {
      if (!test(i)) continue;
      const last = out[out.length - 1];
      if (last && i - last[1] <= gap) last[1] = i;
      else out.push([i, i]);
    }
    return out;
  }

  function reader(canvas) {
    const { width: W, height: H } = canvas;
    const d = canvas.getContext('2d').getImageData(0, 0, W, H).data;
    const lum = (x, y) => {
      const i = (y * W + x) * 4;
      return (d[i] + d[i + 1] + d[i + 2]) / 765;
    };
    const dark = (x, y) => lum(x, y) < 0.5;
    const rowCount = (y, x0 = 0, x1 = W) => {
      let n = 0;
      for (let x = x0; x < x1; x++) if (dark(x, y)) n++;
      return n;
    };
    const colCount = (x, y0 = 0, y1 = H) => {
      let n = 0;
      for (let y = y0; y < y1; y++) if (dark(x, y)) n++;
      return n;
    };
    return { W, H, lum, dark, rowCount, colCount };
  }

  // Bingkai label: garis mendatar utuh yang ujung kirinya disambung garis tegak utuh sampai garis mendatar berikutnya.
  // Label hanya menempati sebagian canvas (sisanya area garis potong), dan satu canvas bisa berisi beberapa label.
  // Hasil diurutkan seperti membaca: baris atas dulu, kiri ke kanan.
  function findFrames(px) {
    const minLen = Math.round(px.W * 0.3);
    const tol = Math.max(3, Math.round(px.W * 0.01));
    const lines = []; // { y0, y1, x0, x1 }: garis mendatar (tebal beberapa piksel digabung)
    for (let y = 0; y < px.H - EDGE_PX; y++) {
      for (const [x0, x1] of runs(0, px.W - EDGE_PX, (x) => px.dark(x, y), 1)) {
        if (x1 - x0 + 1 < minLen) continue;
        const prev = lines.find((l) => l.y1 === y - 1 && Math.abs(l.x0 - x0) <= tol && Math.abs(l.x1 - x1) <= tol);
        if (prev) prev.y1 = y;
        else lines.push({ y0: y, y1: y, x0, x1 });
      }
    }
    const solidDown = (x, y0, y1) => {
      let n = 0;
      for (let y = y0; y <= y1; y++) if (px.dark(x, y) || px.dark(x + 1, y)) n++;
      return n >= (y1 - y0 + 1) * 0.98;
    };
    const frames = [];
    for (const line of lines) {
      const open = frames.find((f) => Math.abs(f.l - line.x0) <= tol && Math.abs(f.r - line.x1) <= tol && solidDown(f.l, f.b, line.y0));
      if (open) open.b = line.y1;
      else frames.push({ l: line.x0, t: line.y0, r: line.x1, b: line.y1 });
    }
    return frames
      .filter((f) => f.b - f.t > (f.r - f.l) * 0.5)
      .sort((a, b) => (Math.abs(a.t - b.t) <= tol ? a.l - b.l : a.t - b.t));
  }

  // QR ada di kanan atas: blok paling tinggi di area itu, kolom paling kanan
  function findQr(px, f) {
    const w = f.r - f.l;
    const h = f.b - f.t;
    const x0 = f.l + Math.round(w * 0.55);
    const x1 = f.r - 8;
    const y0 = f.t + 20;
    const y1 = f.t + Math.round(h * 0.35);
    const tallest = runs(y0, y1, (y) => px.rowCount(y, x0, x1) > 0, 11).sort((a, b) => b[1] - b[0] - (a[1] - a[0]))[0];
    if (!tallest) return null;
    const col = runs(x0, x1, (x) => px.colCount(x, tallest[0], tallest[1] + 1) > 0, 11).pop();
    if (!col) return null;
    const row = runs(tallest[0], tallest[1] + 1, (y) => px.rowCount(y, col[0], col[1] + 1) > 0, 11)[0];
    const size = col[1] - col[0] + 1;
    if (size < 100 || Math.abs(row[1] - row[0] + 1 - size) > 6) return null;
    return { x: col[0], y: row[0], size };
  }

  // Baca QR per modul dengan jumlah modul n. Sampel 1 piksel tepat di tengah modul (kecerahan, bukan hitam/putih):
  // label di lembar A4 bisa bergeser setengah piksel sehingga tepi modul abu-abu, dan sampel yang lebih lebar
  // menyentuh tepi itu. null kalau ketiga finder pattern tidak cocok.
  function sampleGrid(px, qr, n) {
    const m = qr.size / n;
    const modules = [];
    let unclear = 0;
    for (let r = 0; r < n; r++) {
      const line = [];
      for (let c = 0; c < n; c++) {
        const v = px.lum(Math.round(qr.x + (c + 0.5) * m - 0.5), Math.round(qr.y + (r + 0.5) * m - 0.5));
        if (v > 0.25 && v < 0.75) unclear++;
        line.push(v < 0.5);
      }
      modules.push(line);
    }
    const finderOk = (r0, c0) => {
      for (let r = 0; r < 7; r++) for (let c = 0; c < 7; c++) {
        const ring = r === 0 || r === 6 || c === 0 || c === 6;
        const core = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        if (modules[r0 + r][c0 + c] !== (ring || core)) return false;
      }
      return true;
    };
    if (!finderOk(0, 0) || !finderOk(0, n - 7) || !finderOk(n - 7, 0)) return null;
    return { n, m, modules, unclear };
  }

  // Baca QR per modul. Hanya dipakai kalau polanya jelas; selain itu QR asli dibiarkan (kode salah lebih parah dari buram).
  // Lebar finder pattern hanya perkiraan kasar jumlah modul (bisa meleset 1), jadi semua ukuran QR sah di sekitarnya dicoba.
  // Tepi QR yang terukur bisa meleset setengah piksel (tepi abu-abu), jadi posisi & ukurannya juga digeser sedikit.
  // Dengan BarcodeDetector hasilnya dicek ulang di checkQr, jadi batas modul tidak jelas boleh lebih longgar.
  function readModules(px, qr) {
    // Kolom paling kiri bisa abu-abu muda (tepi setengah piksel): lewati dulu sebelum mengukur lebar finder pattern
    let start = qr.x;
    while (start < qr.x + 3 && !px.dark(start, qr.y + 2)) start++;
    let run = 0;
    while (run < qr.size && px.dark(start + run, qr.y + 2)) run++;
    if (run < 7) return null;
    const estimate = qr.size / (run / 7);
    let best = null;
    for (let n = 21; n <= 177; n += 4) {
      if (Math.abs(n - estimate) > 6) continue;
      for (const ds of [0, 1, -1]) for (const dx of [0, -0.5, 0.5]) for (const dy of [0, -0.5, 0.5]) {
        const grid = sampleGrid(px, { x: qr.x + dx, y: qr.y + dy, size: qr.size + ds }, n);
        if (grid && (!best || grid.unclear < best.unclear)) best = grid;
        if (best?.unclear === 0) return best;
      }
    }
    if (!best || best.unclear > best.n * best.n * (detector ? 0.1 : 0.02)) return null;
    return best;
  }

  // Kotak terbesar untuk QR baru (plus quiet zone) yang tidak menutupi teks, garis atau barcode lain. QR boleh bergeser
  // ke kanan sampai dekat bingkai dan boleh menutup garis pemisah titik-titik tepat di bawahnya (bukan yang lain).
  // Pengecekan memakai summed-area table supaya banyak posisi bisa dicoba dengan cepat.
  function growQr(px, qr, grid, frame) {
    const quiet = Math.ceil(grid.m * 2);
    const midY = qr.y + Math.round(qr.size / 2);
    let right = qr.x + qr.size;
    while (right < frame.r && !px.dark(right, midY)) right++; // bingkai kanan label
    right -= quiet;
    const maxSide = Math.round(qr.size * QR_MAX_SCALE);
    if (maxSide <= qr.size || right <= qr.x + qr.size) return { x: qr.x, y: qr.y, side: qr.size };
    const x0 = Math.max(frame.l, right - maxSide - quiet);
    const x1 = right + quiet;
    const y0 = Math.max(frame.t, qr.y - maxSide);
    const y1 = Math.min(frame.b, qr.y + qr.size + maxSide);

    // Garis titik-titik di bawah QR: baris gelap pertama di bawahnya, hanya berisi titik pendek, paling tebal 6 baris
    const ignore = new Set();
    let y = qr.y + qr.size + 2;
    while (y < y1 && runs(x0, x1, (x) => px.dark(x, y), 0).length === 0) y++;
    for (let k = 0; k < 6 && y < y1; k++, y++) {
      const r = runs(x0, x1, (x) => px.dark(x, y), 0);
      if (r.length === 0) break;
      if (r.length < 10 || r.some(([a, b]) => b - a >= 8)) { ignore.clear(); break; }
      ignore.add(y);
    }

    const w = x1 - x0;
    const h = y1 - y0;
    const sat = new Int32Array((w + 1) * (h + 1));
    for (let yy = 0; yy < h; yy++) {
      let row = 0;
      const Y = y0 + yy;
      for (let xx = 0; xx < w; xx++) {
        const X = x0 + xx;
        const inOld = X >= qr.x - 2 && X < qr.x + qr.size + 2 && Y >= qr.y - 2 && Y < qr.y + qr.size + 2;
        if (!inOld && !ignore.has(Y) && px.dark(X, Y)) row++;
        sat[(yy + 1) * (w + 1) + xx + 1] = sat[yy * (w + 1) + xx + 1] + row;
      }
    }
    const blocked = (ax, ay, bx, by) => {
      ax -= x0; bx -= x0; ay -= y0; by -= y0;
      if (ax < 0 || ay < 0 || bx > w || by > h) return true;
      return sat[by * (w + 1) + bx] - sat[ay * (w + 1) + bx] - sat[by * (w + 1) + ax] + sat[ay * (w + 1) + ax] > 0;
    };
    for (let side = maxSide; side > qr.size; side -= 2) {
      const X = right - side;
      const center = midY - side / 2;
      for (let d = 0; d <= side; d += 2) {
        for (const Y of [Math.round(center + d), Math.round(center - d)]) {
          if (!blocked(X - quiet, Y - quiet, X + side + quiet, Y + side + quiet)) return { x: X, y: Y, side, quiet };
        }
      }
    }
    return { x: qr.x, y: qr.y, side: qr.size };
  }

  function qrSvg(grid, box, frame, frameW, frameH) {
    const path = grid.modules.flatMap((line, r) => {
      const parts = [];
      line.forEach((on, c) => { if (on) parts.push(`M${c} ${r}h1v1h-1z`); });
      return parts;
    }).join('');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', `0 0 ${grid.n} ${grid.n}`);
    svg.setAttribute('shape-rendering', 'crispEdges');
    svg.style.cssText = `position:absolute;left:${((box.x - frame.l) / frameW) * 100}%;top:${((box.y - frame.t) / frameH) * 100}%;width:${(box.side / frameW) * 100}%;height:${(box.side / frameH) * 100}%`;
    const shape = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    shape.setAttribute('d', path);
    shape.setAttribute('fill', '#000');
    svg.append(shape);
    return svg;
  }

  function toCanvas(el) {
    if (el instanceof HTMLCanvasElement) return el;
    const c = document.createElement('canvas');
    c.width = el.naturalWidth;
    c.height = el.naturalHeight;
    c.getContext('2d').drawImage(el, 0, 0);
    return c;
  }

  function crop(source, x, y, w, h) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(source, x, y, w, h, 0, 0, w, h);
    return c;
  }

  // Satu halaman per label; kalau bingkai tidak ketemu, gambar dipakai apa adanya
  function buildPages(el) {
    let source = null;
    let px = null;
    try {
      source = toCanvas(el);
      px = reader(source);
    } catch { /* gambar tidak bisa dibaca: pakai apa adanya */ }
    const frames = px ? findFrames(px) : [];
    if (frames.length === 0) {
      const { page, label } = kbiLabels.newPage((el.naturalWidth || el.width) / (el.naturalHeight || el.height));
      label.append(el);
      return [{ page }];
    }
    return frames.map((frame) => buildPage(source, px, frame));
  }

  function buildPage(source, px, frame) {
    const { page, label } = kbiLabels.newPage(1);
    const pad = 2;
    const f = {
      l: Math.max(0, frame.l - pad),
      t: Math.max(0, frame.t - pad),
      r: Math.min(px.W - 1, frame.r + pad),
      b: Math.min(px.H - 1, frame.b + pad),
    };
    const w = f.r - f.l + 1;
    const h = f.b - f.t + 1;
    const out = crop(source, f.l, f.t, w, h);
    kbiLabels.setRatio(page, w / h);
    label.append(out);

    const item = { page };
    const qr = findQr(px, frame);
    if (!qr) return item;
    const margin = Math.round(qr.size * 0.15);
    item.qrImage = crop(source, qr.x - margin, qr.y - margin, qr.size + 2 * margin, qr.size + 2 * margin);
    const grid = readModules(px, qr);
    if (grid) {
      const ctx = out.getContext('2d');
      const original = crop(out, 0, 0, w, h);
      ctx.fillStyle = '#fff';
      ctx.fillRect(qr.x - f.l, qr.y - f.t, qr.size, qr.size + 2);
      const box = growQr(px, qr, grid, frame);
      if (box.quiet) ctx.fillRect(box.x - box.quiet - f.l, box.y - box.quiet - f.t, box.side + 2 * box.quiet, box.side + 2 * box.quiet);
      const svg = qrSvg(grid, box, f, w, h);
      label.append(svg);
      item.grid = grid;
      item.restore = () => {
        svg.remove();
        ctx.drawImage(original, 0, 0);
      };
    }
    return item;
  }

  const detector = 'BarcodeDetector' in window ? new BarcodeDetector({ formats: ['qr_code'] }) : null;
  const decode = async (canvas) => {
    try { return (await detector.detect(canvas))[0]?.rawValue ?? null; } catch { return null; }
  };

  function gridCanvas(grid) {
    const s = 6;
    const c = document.createElement('canvas');
    c.width = c.height = (grid.n + 8) * s;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.fillStyle = '#000';
    grid.modules.forEach((line, r) => line.forEach((on, col) => { if (on) ctx.fillRect((col + 4) * s, (r + 4) * s, s, s); }));
    return c;
  }

  // Isi QR asli: nomor order Shopee untuk urutan halaman. QR gambar ulang harus terbaca sama persis, kalau tidak QR asli dipakai.
  async function checkQr(item) {
    if (!detector || !item.qrImage) return;
    const value = await decode(item.qrImage);
    if (value === null) return;
    item.qrValue = value;
    if (item.grid && (await decode(gridCanvas(item.grid))) !== value) item.restore();
    item.orderNo = value.split('||').map((x) => x.trim()).find((x) => /^\d{6}[A-Z0-9]{8}$/.test(x));
  }

  // Layar: latar abu-abu di sekitar halaman (cetak: lihat kbiLabels.addPageStyle)
  function addStyle() {
    kbiLabels.addPageStyle({ width: PAGE_W, height: PAGE_H, pad: PAGE_PAD });
    const style = document.createElement('style');
    style.textContent = '@media screen { body { margin: 0; background: #eee; padding: 1px 0; } }';
    document.head.append(style);
  }

  let started = false;

  // Saat dimuat hanya <img> (sudah lengkap); <canvas> versi lama baru lengkap saat halaman membuka dialog cetak
  async function apply(selector) {
    if (started) return;
    const sources = [...document.querySelectorAll(selector)].filter((e) => (e.naturalWidth || e.width) >= 500);
    if (sources.length === 0) return;
    started = true;
    await layout(sources);
  }

  async function layout(sources) {
    const items = sources.flatMap(buildPages);
    sources.filter((e) => !e.closest('.kbi-page')).forEach((e) => e.remove());
    addStyle();
    document.body.append(...items.map((i) => i.page));

    await Promise.all(items.map(checkQr));
    const ship = await kbiLabels.shipData();
    // Shopee: nomor order dari QR; 好賣+ (dan cadangan): nomor order / resi modal ERP yang ada di isi QR
    items.forEach((item) => { item.orderNo = kbiLabels.orderOf(ship, { orderNo: item.orderNo, text: item.qrValue }) ?? item.orderNo; });
    items.forEach((item) => kbiLabels.addBooks(item.page, ship.books[item.orderNo]));
    const rank = new Map(ship.order.map((no, i) => [no, i]));
    const rankOf = (item) => rank.get(item.orderNo) ?? Number.MAX_SAFE_INTEGER;
    const sorted = items.map((item, i) => ({ item, i })).sort((a, b) => rankOf(a.item) - rankOf(b.item) || a.i - b.i);
    document.body.append(...sorted.map((x) => x.item.page));
    document.documentElement.dataset.kbiLabelLayout = String(items.length);
  }

  // 好賣+: satu gambar bisa dipakai beberapa div (part-0..3 = seperempat gambar); tiap gambar diambil sekali, labelnya
  // dicari dari bingkai seperti Shopee. Gaya cetak asli halaman (@page 10x15 cm, margin) dibuang supaya tidak bentrok.
  async function applyFamiLife() {
    const divs = [...document.querySelectorAll('.div-img-print')];
    // 列印標籤與出貨單 / 列印出貨單 (ada lembar 出貨單) tidak ditata ulang
    if (divs.some((d) => !d.classList.contains('div-img-print--label'))) return;
    const urls = [...new Set(divs.map((d) => getComputedStyle(d).backgroundImage.match(/url\("?(.*?)"?\)/)?.[1]).filter(Boolean))];
    if (urls.length === 0) return;
    const images = [];
    for (const url of urls) {
      const res = await chrome.runtime.sendMessage({ type: 'FETCH_LABEL_IMAGE', url }).catch(() => null);
      if (!res?.ok) return; // gambar tidak bisa diambil: halaman asli dibiarkan
      const img = new Image();
      img.src = res.dataUrl;
      await img.decode();
      images.push(img);
    }
    started = true;
    divs.forEach((d) => d.remove());
    document.querySelectorAll('head style').forEach((s) => s.remove());
    await layout(images);
  }

  if (location.hostname === 'api-dot.fami.life') {
    const run = () => applyFamiLife().catch(() => {});
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run, { once: true });
    else run();
  } else {
    window.addEventListener('load', () => apply('img'), { once: true });
    window.addEventListener('beforeprint', () => apply('img, canvas'));
  }
})();
