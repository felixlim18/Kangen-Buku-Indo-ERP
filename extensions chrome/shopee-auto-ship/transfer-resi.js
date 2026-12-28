// Resi order yang bukan COD: langkah per halaman di tab kerja extension (urutannya di transfer-resi-bg.js). Di tab lain skrip ini diam.
// Dibungkus fungsi karena di ecfme dan epayment berbagi ruang nama dengan print-page.js.
(async () => {
  const send = (type, data) => chrome.runtime.sendMessage({ type, ...data }).catch(() => null);
  const job = await send('RT_READY');
  if (!job) return;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (id) => document.getElementById(id);
  const text = (el) => (el?.innerText || el?.textContent || '').replace(/\s+/g, ' ').trim();
  const visible = (el) => !!el && el.getClientRects().length > 0;
  const waitFor = async (fn, ms, step = 250) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(step)) {
      const v = fn();
      if (v) return v;
    }
    return null;
  };
  const need = (v, what) => { if (!v) throw new Error(`${what} tidak ada di halaman ${location.hostname}. Mungkin tampilan situsnya berubah`); return v; };
  const click = async (el) => {
    el.setAttribute('data-kbi-click', '1');
    if (!(await send('RT_CLICK'))) throw new Error('Tombol di halaman tidak bisa ditekan');
  };
  const set = (el, value) => {
    el.value = value;
    for (const type of ['input', 'change', 'blur']) el.dispatchEvent(new Event(type, { bubbles: true }));
  };
  const byText = (label) => [...document.querySelectorAll('a, button, input[type=button], input[type=submit], input[type=image]')]
    .find((e) => (e.value || '').trim() === label || text(e) === label || e.alt === label || e.title === label);
  const { req } = job;

  // ---------------- 7-ELEVEN 交貨便 ----------------
  const sevenAlert = () => (visible($('alertModal')) && $('modalText') ? text($('modalText')) : '');
  /** Tekan, lalu tunggu halaman berpindah; pesan di jendela situs = datanya ditolak */
  async function sevenNext(el) {
    await click(el);
    const said = await waitFor(sevenAlert, 20000);
    throw new Error(said ? `7-ELEVEN menolak: ${said}` : `Halaman 7-ELEVEN ${location.pathname} tidak berpindah`);
  }
  const sevenFill = (values) => {
    for (const [id, value] of Object.entries(values)) {
      set(need($(id), id), value);
      if ($(id).value !== value) throw new Error(`Kolom ${id} tidak bisa diisi`);
    }
  };
  const seven = {
    '/home/storelookup': async () => {
      const id = $('storeId')?.value.trim();
      if (!id) return; // halaman ini meneruskan sendiri ke peta
      const want = job.pick === 'return' ? req.sender.storeId : req.store.id;
      if (want && want !== id) throw new Error(`Peta mengembalikan toko ${id}, bukan ${want}`);
      await send('RT_STORE', { store: { id, name: need($('storeName'), 'storeName').value.trim(), address: need($('storeAddress'), 'storeAddress').value.trim() } });
    },
    '/c2c/page01': async () => {
      const agree = need($('checkB'), 'Kotak setuju');
      if (!agree.checked) agree.click();
      await sevenNext(need($('BtnB'), 'Tombol 單筆寄件'));
    },
    '/c2c/page02': async () => {
      const list = need($('shippingValue'), 'Pilihan nilai paket');
      const option = [...list.options].find((o) => {
        const [from, to] = (o.text.match(/\d+/g) || []).map(Number);
        return to && req.amount >= from && req.amount <= to;
      });
      if (!option) throw new Error(`Tidak ada pilihan nilai paket untuk NT$ ${req.amount}`);
      sevenFill({ shippingValue: option.value, orderAmount: String(req.amount) });
      await sevenNext(need($('nextStep'), 'Tombol lanjut'));
    },
    '/c2c/page03': async () => {
      await send('RT_NOTE', { text: 'Mengisi pengirim' });
      const s = job.returnStore;
      sevenFill({ senderName: req.sender.name, senderPhone: req.sender.phone, senderEmail: req.sender.email, returnStore: s.name, returnStoreId: s.id, returnStoreAddress: s.address });
      await sevenNext(need($('nextStep'), 'Tombol lanjut'));
    },
    '/c2c/page04': async () => {
      await send('RT_NOTE', { text: 'Mengisi penerima' });
      const s = job.sendStore;
      sevenFill({ receiverName: req.name, receiverPhone: req.phone, receiverEmail: req.sender.email, sendStore: s.name, sendStoreId: s.id, sendStoreAddress: s.address });
      await sevenNext(need($('nextStep'), 'Tombol lanjut'));
    },
    '/c2c/page05': async () => {
      const want = {
        receiverName: req.name, receiverPhone: req.phone, sendStoreId: job.sendStore.id, orderAmount: String(req.amount),
        senderName: req.sender.name, senderPhone: req.sender.phone,
      };
      const same = () => Object.entries(want).filter(([id, v]) => text($(id)) !== v.replace(/\s+/g, ' ')).map(([id]) => id);
      if (!(await waitFor(() => !same().length, 8000))) throw new Error(`Ringkasan 7-ELEVEN berbeda dengan SO: ${same().join(', ')}`);
      if (sessionStorage.returnStoreId !== job.returnStore.id) throw new Error('Toko retur di ringkasan 7-ELEVEN berbeda');
      const button = need($('printOrder'), 'Tombol 馬上列印');
      const notice = $('cheatWarningModalbuttonOK');
      if (await waitFor(() => visible(notice), 2000)) { await click(notice); await sleep(600); }
      if (!(await send('RT_SUBMIT'))) return;
      await sevenNext(button);
    },
  };
  async function sevenResult() {
    const resi = await waitFor(() => text(document.body).match(/交貨便代碼\s*[:：]\s*([A-Z]\d{11})(?!\d)/)?.[1], 20000);
    if (!resi) throw new Error(`Nomor resi tidak terbaca di halaman 7-ELEVEN: ${text(document.body).slice(0, 80)}`);
    await send('RT_DONE', { resi });
    const label = byText('顯示交貨便服務單');
    if (label) await click(label);
  }

  // ---------------- FamilyMart 店到店 ----------------
  const val = (id) => ($(id)?.value || '').trim();
  async function familyForm() {
    need(await waitFor(() => $('btStore') && $('drpRcvCountryCode')?.options.length && val('hidParentid') && document.readyState === 'complete', 30000), 'Form FamilyMart');
    await sleep(500);
    const sender = () => { set($('txtSendName'), req.sender.name); set($('txtSendTel'), req.sender.phone); };
    const pick = async (which, button) => {
      sender();
      if (!(await send('RT_PICK', { pick: which }))) return;
      $('error-msg')?.replaceChildren();
      await click(need($(button), button));
      const said = await waitFor(() => text($('error-msg')), 20000);
      throw new Error(said ? `FamilyMart menolak: ${said}` : 'Peta FamilyMart tidak terbuka');
    };
    if (!job.sendStore || val('StoreId') !== job.sendStore.id) {
      // 店到店, 他店寄取, 常溫寄件 tanpa 代收貨款. Menekan 常溫 mengosongkan form dan memasang tombol toko
      await send('RT_NOTE', { text: 'Mencari toko tujuan' });
      await click(need($('lblStore'), '店到店'));
      await click(need($('lblNormal'), '常溫寄件'));
      await sleep(1000);
      return pick('send', 'btStore');
    }
    if (!job.returnStore || val('RStoreId') !== job.returnStore.id) {
      await send('RT_NOTE', { text: 'Mencari toko retur' });
      return pick('return', 'btRStore');
    }
    await send('RT_NOTE', { text: 'Mengisi penerima' });
    sender();
    set($('txtRcvName'), req.name);
    set($('txtRcvTel'), req.phone);
    if (val('hidSendType') !== '1') await click(need($('lblStore'), '店到店'));
    // 理賠加值: 0元 sampai NT$ 1.000, 10元 sampai 3.000, 20元 sampai 5.000
    const extra = req.amount <= 1000 ? '0' : req.amount <= 3000 ? '10' : '20';
    const bonus = need([...document.querySelectorAll('input[name="insurance-options"]')].find((r) => r.value.trim() === extra), `理賠加值 ${extra}元`);
    await click(bonus);
    const agree = need($('agreement'), 'Kotak setuju');
    if (!agree.checked) agree.click();
    await sleep(400);
    const wrong = [
      ['jenis kiriman', val('hidSendType') === '1' && val('hidServiceType') === '1'],
      ['tanpa tagihan', val('hidRcvType') === '3' && !$('payment-option1')?.checked],
      ['ganti rugi', val('hidExSpfee') === extra || (extra === '0' && !val('hidExSpfee'))],
      ['kode layanan', !!val('hidParentid')],
      ['nama penerima', val('txtRcvName') === req.name], ['HP penerima', val('txtRcvTel') === req.phone],
      ['kode negara', val('drpRcvCountryCode') === '886' && val('drpSendCountryCode') === '886'],
      ['pengirim', val('txtSendName') === req.sender.name && val('txtSendTel') === req.sender.phone],
      ['toko tujuan', val('Store') === job.sendStore.name], ['toko retur', val('RStore') === job.returnStore.name && val('return-store') === val('RStore')],
      ['setuju', agree.checked],
    ].filter(([, ok]) => !ok).map(([what]) => what);
    if (wrong.length) throw new Error(`Isian FamilyMart tidak sesuai: ${wrong.join(', ')}`);
    const next = need(byText('下一步'), 'Tombol 下一步');
    $('error-msg')?.replaceChildren();
    if (!(await send('RT_SUBMIT'))) return;
    await click(next);
    // Form diperiksa sebelum dikirim, jadi pesan di sini berarti resi pasti belum dibuat
    const said = await waitFor(() => text($('error-msg')), 5000);
    if (said) await send('RT_FAIL', { error: `FamilyMart menolak: ${said}`, rejected: true });
  }
  async function familyMap() {
    const page = location.pathname.toLowerCase();
    const want = job.pick === 'return' ? { id: req.sender.storeId, names: [] } : req.store;
    const what = job.pick === 'return' ? 'Toko retur' : 'Toko tujuan';
    const same = (s) => (want.id ? s.id === want.id : want.names.some((n) => s.name === `全家${n}店` || s.name === `全家${n}`));
    if (/\/(default\.aspx?)?$/.test(page)) {
      // Peta membawa sesinya (cvstemp) di alamat; tanpa itu tombol 確定店舖 tidak ditampilkan
      const own = document.querySelector('a[href*="cvstemp="]');
      const session = /cvstemp=/.test(location.search) || !own ? location.search : new URL(own.href).search;
      location.href = `storeList.aspx${session ? `${session}&` : '?'}searchType=${want.id ? 2 : 1}&searchWord=${encodeURIComponent(want.id || want.names[0])}`;
      return;
    }
    if (page.endsWith('/storelist.aspx')) {
      const found = [...document.querySelectorAll('tr[onclick]')].map((row) => {
        const [, id, name] = row.getAttribute('onclick').match(/goNext\("(\d+)","([^"]+)"\)/) || [];
        return { row, id, name };
      }).filter((s) => s.id);
      const match = found.filter(same);
      if (match.length !== 1) {
        const near = found.slice(0, 3).map((s) => `${s.name} (${s.id})`).join(', ');
        throw new Error(`${what} ${want.id || `全家${want.names[0]}店`} tidak ditemukan${near ? `. Mirip: ${near}` : ''}. Betulkan toko di SO`);
      }
      await click(match[0].row);
      return;
    }
    if (page.endsWith('/store.aspx')) {
      const store = { id: text(document.querySelector('[id$="_pkeynew"]')), name: text(document.querySelector('[id$="_storeName"]')) };
      if (!same(store)) throw new Error(`Peta FamilyMart membuka toko lain: ${store.name} (${store.id})`);
      const ok = byText('確定店舖') || byText('確定店鋪');
      if (!ok) throw new Error(/無提供|暫停/.test(text(document.body)) ? `${what} ${store.name} (${store.id}) sedang tidak menerima paket` : 'Tombol 確定店舖 tidak muncul di peta FamilyMart');
      await send('RT_PICKED', { store });
      await click(ok);
    }
  }
  async function familyResult() {
    const resi = await waitFor(() => text(document.body).match(/店到店編號\s*[:：]?\s*(\d{11})(?!\d)/)?.[1], 20000);
    if (!resi) throw new Error(`Nomor resi tidak terbaca di halaman FamilyMart: ${text(document.body).slice(0, 80)}`);
    await send('RT_DONE', { resi });
    const label = byText('列印寄件單');
    if (label) await click(label);
  }

  try {
    const path = location.pathname.toLowerCase().replace(/\/+$/, '');
    if (location.hostname === 'myship2.7-11.com.tw') await seven[path]?.();
    else if (location.hostname === 'epayment.7-11.com.tw') await sevenResult();
    else if (location.hostname === 'mfme.map.com.tw') await familyMap();
    else if (location.hostname === 'ecfme.fme.com.tw') await (path.endsWith('/fp1_index.aspx') ? familyForm() : familyResult());
  } catch (err) {
    await send('RT_FAIL', { error: err.message });
  }
})();
