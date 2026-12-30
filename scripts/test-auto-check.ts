// Uji jadwal Cek pelunasan harian (auto-check-bg.js dijalankan apa adanya dengan chrome dan jam tiruan): npx tsx scripts/test-auto-check.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const code = readFileSync(new URL('../extensions chrome/shopee-auto-ship/auto-check-bg.js', import.meta.url), 'utf8');
const MIN = 60000;
const tick = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); await new Promise((r) => setImmediate(r)); };

const world = (startIso: string, opts: { windows?: number } = {}) => {
  let now = Date.parse(startIso), nextId = 10;
  const store: any = {}, alarms = new Map<string, { at: number; every?: number }>(), notes = new Map<string, any>();
  const tabs = new Map<number, any>(), windows = new Map<number, any>();
  if (opts.windows !== 0) windows.set(1, { id: 1, focused: true });
  let on: Record<string, any[]> = {};
  const ev = (name: string) => ({ addListener: (f: any) => (on[name] ||= []).push(f) });
  const fire = async (name: string, ...a: any[]) => { for (const f of on[name] || []) f(...a); await tick(); };
  const copy = (x: any) => JSON.parse(JSON.stringify(x));
  const addTab = (url: string, windowId: number) => { const t = { id: nextId++, url, windowId }; tabs.set(t.id, t); return t; };
  const chrome = {
    storage: { local: { get: async (k: string) => (store[k] ? { [k]: copy(store[k]) } : {}), set: async (o: any) => { Object.assign(store, copy(o)); } } },
    alarms: { create: (n: string, o: any) => alarms.set(n, { at: now + o.delayInMinutes * MIN, every: o.periodInMinutes }), clear: (n: string) => alarms.delete(n), onAlarm: ev('alarm') },
    runtime: { onStartup: ev('startup'), onInstalled: ev('installed'), onMessage: ev('message') },
    tabs: {
      create: async (o: any) => addTab(o.url, o.windowId), get: async (id: number) => { if (!tabs.has(id)) throw new Error('tidak ada tab'); return tabs.get(id); },
      update: async (id: number) => tabs.get(id), remove: async (id: number) => { if (!tabs.delete(id)) throw new Error('tidak ada tab'); for (const f of on.removed || []) f(id); }, onRemoved: ev('removed'),
    },
    windows: { getAll: async () => [...windows.values()], create: async (o: any) => { const id = nextId++; windows.set(id, { id }); return { id, tabs: [addTab(o.url, id)] }; }, remove: async (id: number) => { windows.delete(id); for (const t of [...tabs.values()]) if (t.windowId === id) { tabs.delete(t.id); for (const f of on.removed || []) f(t.id); } }, update: async () => {} },
    notifications: { create: (id: string, o: any) => notes.set(id, o), clear: (id: string) => notes.delete(id), onButtonClicked: ev('button'), onClicked: ev('note') },
  };
  class FakeDate extends Date { constructor(...a: any[]) { if (a.length) super(...(a as [any])); else super(now); } static now() { return now; } }
  const load = () => { on = {}; vm.runInNewContext(code, { chrome, Date: FakeDate, console }); };
  load();
  const pass = async (minutes: number) => {
    const end = now + minutes * MIN;
    for (;;) {
      const due = [...alarms].filter(([, a]) => a.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      const [name, a] = due;
      now = a.at;
      if (a.every) a.at += a.every * MIN; else alarms.delete(name);
      await fire('alarm', { name });
    }
    now = end;
  };
  const erp = () => [...tabs.values()].filter((t) => t.url.includes('kbiAutoCheck='));
  const say = (type: string, extra: any = {}, tab = erp().at(-1)) => fire('message', { type, runId: new URL(tab.url).searchParams.get('kbiAutoCheck'), ...extra }, { tab: { id: tab.id } });
  return { store, notes, tabs, windows, alarms, fire, pass, erp, say, load, state: () => store.kbiAutoCheck || {} };
};
const test = async (name: string, fn: () => Promise<void>) => { await fn(); console.log(`✓ ${name}`); };

await test('berhasil: sekali sehari, tab ditutup, tanpa popup, besok dicek lagi', async () => {
  const w = world('2026-12-31T01:00:00Z');
  await w.fire('startup'); await w.pass(1); assert.equal(w.erp().length, 0);
  await w.pass(1); assert.equal(w.erp().length, 1);
  await w.say('AUTO_CHECK_STARTED'); await w.pass(12); await w.say('AUTO_CHECK_DONE', { ok: true, text: '2 diterima' });
  assert.deepEqual([w.erp().length, w.notes.size, w.state().day, w.state().last.ok, w.state().running], [0, 0, '2026-12-31', true, null]);
  await w.pass(14 * 60); assert.equal(w.erp().length, 0, 'hari yang sama tidak diulang');
  await w.pass(60); assert.equal(w.erp().length, 1, 'lewat tengah malam waktu Taiwan');
});

await test('gagal: tab dibiarkan, popup Ulangi, tidak mencoba sendiri lagi; Ulangi menutup tab lama', async () => {
  const w = world('2026-12-31T01:00:00Z');
  await w.fire('installed'); await w.pass(2); const first = w.erp()[0].id;
  await w.say('AUTO_CHECK_STARTED'); await w.say('AUTO_CHECK_DONE', { ok: false, text: '1 gagal' });
  assert.deepEqual([w.erp().length, w.notes.get('kbi-auto-check').message, w.notes.get('kbi-auto-check').buttons[0].title], [1, '1 gagal', 'Ulangi']);
  await w.pass(120); assert.equal(w.erp().length, 1);
  await w.fire('button', 'kbi-auto-check', 0);
  assert.deepEqual([w.erp().length, w.erp()[0].id !== first, w.notes.size], [1, true, 0]);
  await w.say('AUTO_CHECK_STARTED'); await w.say('AUTO_CHECK_DONE', { ok: true });
  assert.deepEqual([w.erp().length, w.notes.size], [0, 0]);
});

await test('ERP tidak mulai 5 menit, tidak selesai 45 menit, atau tabnya ditutup: gagal', async () => {
  let w = world('2026-12-31T01:00:00Z'); await w.fire('startup'); await w.pass(8);
  assert.match(w.notes.get('kbi-auto-check').message, /tidak memulai cek dalam 5 menit/);
  w = world('2026-12-31T01:00:00Z'); await w.fire('startup'); await w.pass(2); await w.say('AUTO_CHECK_STARTED'); await w.pass(35); assert.equal(w.notes.size, 0);
  await w.pass(20); assert.match(w.notes.get('kbi-auto-check').message, /45 menit/);
  w = world('2026-12-31T01:00:00Z'); await w.fire('startup'); await w.pass(2); const id = w.erp()[0].id; w.tabs.delete(id); await w.fire('removed', id);
  assert.match(w.notes.get('kbi-auto-check').message, /ditutup/);
});

await test('pesan dari tab lain diabaikan; tanpa jendela dibuka di jendela sendiri lalu ditutup', async () => {
  const w = world('2026-12-31T01:00:00Z', { windows: 0 }); await w.fire('startup'); await w.pass(2);
  await w.say('AUTO_CHECK_DONE', { ok: true }, { ...w.erp()[0], id: 999 }); assert.equal(w.windows.size, 1);
  await w.say('AUTO_CHECK_DONE', { ok: true }); assert.deepEqual([w.windows.size, w.state().last.ok, w.notes.size], [0, true, 0]);
});

await test('Chrome ditutup di tengah cek: dicoba lagi waktu menyala', async () => {
  const w = world('2026-12-31T01:00:00Z'); await w.fire('startup'); await w.pass(2); await w.say('AUTO_CHECK_STARTED');
  w.tabs.clear(); w.alarms.clear(); w.load(); await w.fire('startup'); await w.pass(2); assert.equal(w.erp().length, 1);
});

await test('extension dimuat ulang di tengah cek: tidak macet', async () => {
  const w = world('2026-12-31T01:00:00Z'); await w.fire('startup'); await w.pass(2); await w.say('AUTO_CHECK_STARTED');
  w.alarms.clear(); w.load(); await w.fire('installed'); await w.pass(60);
  assert.match(w.notes.get('kbi-auto-check')?.message || 'macet, tidak ada kabar', /45 menit/);
  await w.pass(24 * 60); assert.equal(w.state().running === null || w.erp().length > 0, true);
});
