// Uji pembacaan 跨行匯費 iOPEN di extension (iopen.js dan background.js dijalankan apa adanya dengan chrome dan fetch tiruan): npx tsx scripts/test-iopen-payout.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const EXT = new URL('../extensions chrome/shopee-auto-ship/', import.meta.url);
const src = (f: string) => readFileSync(new URL(f, EXT), 'utf8');
const tick = () => new Promise((r) => setTimeout(r, 20));

// Bentuk dan angka dari daftar 對帳單 asli, 2026-12-30
const row = (no: string, status: string, date: string, payable: any, fee: any, net: any) => ({ wbilm_no: no, r_status_desc: status, remittance_date: date, wbil_payable_amt: payable, remittance_fee_amt: fee, actual_payable_amt: net });
const LIST = [row('BN26122100504971', '匯款中', '', '3904', '10', '3894'), row('BN26121400504971', '匯款成功', '2026/12/28', '4179', '10', '4169'), row('BN26120700504971', '匯款成功', '2026/12/18', '5767', '10', '5757')];

const page = (list: any[], search = '?action=account_statement_pic', status = 200) => {
  const listeners: any[] = [], sent: any[] = [], calls: string[] = [];
  const ctx: any = {
    console, setTimeout, clearTimeout, URLSearchParams, Date,
    location: { origin: 'https://sales.iopenmall.tw', pathname: '/050497/admweb/admweb.main.php', search },
    document: { querySelector: () => null, querySelectorAll: () => [], body: { textContent: '' } },
    chrome: { runtime: { onMessage: { addListener: (f: any) => listeners.push(f) }, sendMessage: (m: any) => { sent.push(m); return Promise.resolve(); } }, storage: { local: { get: async () => ({}), set: async () => {} } } },
    fetch: async (url: string) => { calls.push(url); return { ok: status === 200, status, text: async () => JSON.stringify({ billing_list: list, total_page: 1 }) }; },
  };
  vm.runInNewContext(src('iopen.js'), ctx);
  sent.length = 0;
  return { calls, run: async (msg: any) => { sent.length = 0; listeners.forEach((f) => f({ type: 'RUN', platform: 'iopen', ...msg }, {}, () => {})); await tick(); return JSON.parse(JSON.stringify(sent)); } };
};

let p = page(LIST);
assert.deepEqual(await p.run({ action: 'payouts', known: ['BN26120700504971'] }), [{ type: 'DONE', ok: true, payouts: [{ no: 'BN26121400504971', date: '2026-12-28', payable: 4179, fee: 10, net: 4169 }] }], 'hanya yang sudah cair dan belum dikenal');
assert.equal((await p.run({ action: 'payouts' }))[0].payouts.length, 2);
assert.equal(p.calls.length, 1, 'daftar yang sama dipakai lagi, tidak menambah permintaan (429)');
for (const bad of [row('B', '匯款成功', '', '100', '10', '90'), row('B', '匯款成功', '2026/12/28', '100', undefined, '90'), row('B', '匯款成功', '2026/12/28', '100', '10', '95')]) {
  const [r] = await page([bad]).run({ action: 'payouts' });
  assert.deepEqual([r.ok, r.noRetry, /跨行匯費 對帳單 B iOPEN tidak terbaca/.test(r.error)], [false, true, true], 'angka yang tidak cocok tidak dicatat');
}
assert.match((await page(LIST, undefined, 429).run({ action: 'payouts' }))[0].error, /429/);
assert.match((await page(LIST, '?action=login').run({ action: 'payouts' }))[0].error, /sudah login/);
console.log('✓ iopen.js: 跨行匯費 per 對帳單');

// background.js: IOPEN_PAYOUTS membuka 對帳單, bukan halaman ambil resi, dan meneruskan `known`
const urls: string[] = [], toTab: any[] = [];
let onMessage: any;
const noop = { addListener: () => {} };
const area: any = new Proxy({}, { get: (_t, k) => (k === 'onMessage' ? { addListener: (f: any) => { onMessage ||= f; } } : String(k).startsWith('on') ? noop : undefined) });
const tabs = { create: async () => ({ id: 9 }), get: async () => ({ id: 9 }), update: async (_id: number, x: any) => { if (x.url) urls.push(x.url); return { windowId: 1 }; }, remove: async () => {}, query: async () => [], sendMessage: async (id: number, m: any) => { toTab.push([id, m]); if (m.type === 'PING') throw new Error('belum ada halaman'); } };
const withEvents = (o: any) => new Proxy(o, { get: (t, k) => t[k] ?? (String(k).startsWith('on') ? noop : undefined) });
const timers: any[] = [];
const bg: any = {
  console, URL, URLSearchParams, Date, fetch: async () => { throw new Error('tidak dipakai'); }, importScripts: () => {}, clearTimeout, clearInterval,
  setTimeout: (f: any, ms: number) => { const t = setTimeout(f, ms); timers.push(t); return t; }, setInterval: (f: any, ms: number) => { const t = setInterval(f, ms); timers.push(t); return t; },
  chrome: withEvents({ runtime: new Proxy({ getManifest: () => JSON.parse(src('manifest.json')), getPlatformInfo: () => {} } as any, { get: (t, k) => t[k] ?? area[k] }), tabs: withEvents(tabs), windows: withEvents({ update: async () => {} }), scripting: { executeScript: async () => {} }, storage: withEvents({ local: { get: async () => ({}), set: async () => {} }, session: { get: async () => ({}), set: async () => {} } }), downloads: withEvents({}), webNavigation: withEvents({}), debugger: withEvents({}), alarms: withEvents({ create: () => {} }) }),
};
bg.self = bg;
vm.runInNewContext(src('background.js'), bg);
const erp = { tab: { id: 1, windowId: 1, index: 0 } }, work = { tab: { id: 9 } };
onMessage({ type: 'IOPEN_PAYOUTS', id: 'x', known: ['A'] }, erp, () => {}); await tick();
assert.deepEqual(urls, ['https://sales.iopenmall.tw/050497/admweb/admweb.main.php?action=account_statement_pic']);
onMessage({ type: 'READY' }, work, () => {}); await tick();
const sentRun = toTab.map((x) => x[1]).find((m) => m.type === 'RUN');
assert.deepEqual([sentRun.action, sentRun.platform, [...sentRun.known]], ['payouts', 'iopen', ['A']]);
onMessage({ type: 'DONE', ok: true, payouts: [] }, work, () => {}); await tick();
assert.deepEqual([toTab.at(-1)[0], toTab.at(-1)[1].type, toTab.at(-1)[1].id, toTab.at(-1)[1].ok], [1, 'RESULT', 'x', true]);
timers.forEach((t) => { clearTimeout(t); clearInterval(t); });
assert.match(src('erp-bridge.js'), /'IOPEN_PAYOUTS'/);
console.log('✓ background.js: job pencairan iOPEN');
