// Aturan tab Kegiatan user: bentuk catatan, saringan, jam ramai, dan rangkuman per orang. Murni, diuji di scripts/test-report.ts.
import type { ActivityAction, ActivityEntity } from '../types';
import { dayKey } from './report';

export interface Act {
  id: string;
  ms: number;
  email: string;
  name: string;
  role: string;
  action: ActivityAction;
  entity: ActivityEntity;
  entityId: string;
  code: string;
  details: string;
  before: string;
  after: string;
  sensitive: boolean;
}

export const ENTITY: Record<ActivityEntity, string> = {
  SALES_ORDER: 'Sales Order', PURCHASE_ORDER: 'Purchase Order', CATALOG: 'Katalog', STOK: 'Stok', PIUTANG: 'Piutang', BANK_KAS: 'Bank & Kas', JURNAL: 'Jurnal', BIAYA: 'Expenses', PARTNER: 'Partner', MODAL: 'Modal', UTANG: 'Utang', GAJI: 'Gaji', ASET: 'Aset & Amortisasi', PROMO: 'Promo',
};
export const ENTITIES = Object.keys(ENTITY) as ActivityEntity[];
export const ACTION: Record<ActivityAction, string> = { CREATE: 'Dibuat', UPDATE: 'Diubah', DELETE: 'Dihapus', STATUS: 'Pindah status', COMPLETE: 'Selesai' };
/** Tab tujuan tombol Buka */
export const ENTITY_TAB: Partial<Record<ActivityEntity, string>> = {
  SALES_ORDER: 'sales', PURCHASE_ORDER: 'purchases', CATALOG: 'catalog', STOK: 'inventory', PIUTANG: 'piutang', BANK_KAS: 'bank-kas', JURNAL: 'journal', PARTNER: 'partners', MODAL: 'modal', UTANG: 'utang', GAJI: 'gaji', ASET: 'fixed-assets', PROMO: 'promo',
};

const ms = (t: any): number => (t?.seconds ? t.seconds * 1000 + Math.floor((t.nanoseconds || 0) / 1e6) : t instanceof Date ? t.getTime() : 0);

export const fromLog = (id: string, d: any): Act => ({
  id,
  // Baru saja ditulis: serverTimestamp belum kembali dari server
  ms: ms(d.timestamp) || Date.now(),
  email: String(d.userEmail || '').toLowerCase(),
  name: String(d.userDisplayName || d.userEmail || 'Tanpa nama'),
  role: String(d.userRole || ''),
  action: (d.action || 'UPDATE') as ActivityAction,
  entity: (ENTITY[d.entityType as ActivityEntity] ? d.entityType : 'CATALOG') as ActivityEntity,
  entityId: String(d.entityId || ''),
  code: String(d.code || ''),
  details: String(d.details || ''),
  before: String(d.before || ''),
  after: String(d.after || ''),
  sensitive: d.sensitive === true,
});

/** Perlu dicek owner: ditandai saat dicatat, semua yang dihapus, dan semua jurnal manual */
export const needsCheck = (a: Act): boolean => a.sensitive || a.action === 'DELETE' || a.entity === 'JURNAL';

export interface ActFilter { who: string; entity: ActivityEntity | ''; text: string; check: boolean }
export const NO_ACT_FILTER: ActFilter = { who: '', entity: '', text: '', check: false };
export const passes = (a: Act, f: ActFilter): boolean => {
  if (f.who && a.email !== f.who) return false;
  if (f.entity && a.entity !== f.entity) return false;
  if (f.check && !needsCheck(a)) return false;
  const q = f.text.trim().toLowerCase();
  return !q || [a.name, a.email, a.code, a.details, a.before, a.after, ENTITY[a.entity]].some((v) => v.toLowerCase().includes(q));
};

export interface Account { email: string; name: string }
/** Akun dari Manajemen User yang masih boleh masuk. Status kosong = aktif, sama dengan aturan login. */
export const accountsOf = (docs: { id: string; data: any }[]): Account[] => docs
  .filter(({ data }) => data?.status !== 'nonaktif')
  .map(({ id, data }) => ({ email: id.toLowerCase(), name: String(data?.displayName || id) }))
  .sort((a, b) => a.name.localeCompare(b.name));
/** Pilihan "Siapa": yang punya kegiatan dulu, lalu akun lain dengan 0 kegiatan */
export const whoOf = (people: Account[], accounts: Account[]): Account[] => [
  ...people.map(({ email, name }) => ({ email, name })),
  ...accounts.filter((a) => !people.some((p) => p.email === a.email)),
];
/** Catatan lama hanya menyimpan email; ganti dengan nama akunnya */
export const withNames = (acts: Act[], accounts: Account[]): Act[] => {
  const names = new Map(accounts.map((a) => [a.email, a.name]));
  return acts.map((a) => (a.name.toLowerCase() === a.email && names.has(a.email) ? { ...a, name: names.get(a.email)! } : a));
};

/** Jumlah kegiatan per jam 0–23 */
export const hoursOf = (acts: Act[]): number[] => {
  const out = Array(24).fill(0);
  for (const a of acts) out[new Date(a.ms).getHours()]++;
  return out;
};

const clockOfDay = (t: number) => { const d = new Date(t); return d.getHours() * 60 + d.getMinutes(); };
export const clock = (minutes: number): string => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(Math.round(minutes) % 60).padStart(2, '0')}`;

export interface PersonDay { day: string; first: number; last: number; n: number }
export interface Person {
  email: string;
  name: string;
  n: number;
  /** SO dan PO berbeda yang dikerjakan */
  so: number;
  po: number;
  check: number;
  last: number;
  days: PersonDay[];
  /** Rata-rata jam mulai dan selesai, dalam menit sejak 00:00 */
  start: number;
  end: number;
  byEntity: { entity: ActivityEntity; n: number }[];
}
/** Rangkuman per orang: jam pertama dan terakhir aktif tiap hari, dan berapa SO/PO yang dikerjakan */
export const peopleOf = (acts: Act[]): Person[] => {
  const map = new Map<string, { p: Person; so: Set<string>; po: Set<string>; days: Map<string, PersonDay>; ent: Map<ActivityEntity, number> }>();
  for (const a of acts) {
    let g = map.get(a.email);
    if (!g) map.set(a.email, (g = { p: { email: a.email, name: a.name, n: 0, so: 0, po: 0, check: 0, last: 0, days: [], start: 0, end: 0, byEntity: [] }, so: new Set(), po: new Set(), days: new Map(), ent: new Map() }));
    g.p.n++;
    if (a.ms > g.p.last) { g.p.last = a.ms; g.p.name = a.name; }
    if (needsCheck(a)) g.p.check++;
    if (a.entity === 'SALES_ORDER' && a.entityId) g.so.add(a.entityId);
    if (a.entity === 'PURCHASE_ORDER' && a.entityId) g.po.add(a.entityId);
    g.ent.set(a.entity, (g.ent.get(a.entity) || 0) + 1);
    const k = dayKey(a.ms), d = g.days.get(k);
    if (!d) g.days.set(k, { day: k, first: a.ms, last: a.ms, n: 1 });
    else { d.n++; d.first = Math.min(d.first, a.ms); d.last = Math.max(d.last, a.ms); }
  }
  return [...map.values()].map(({ p, so, po, days, ent }) => {
    const list = [...days.values()].sort((a, b) => b.day.localeCompare(a.day));
    const avg = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / (xs.length || 1);
    return {
      ...p, so: so.size, po: po.size, days: list,
      start: avg(list.map((d) => clockOfDay(d.first))), end: avg(list.map((d) => clockOfDay(d.last))),
      byEntity: [...ent.entries()].map(([entity, n]) => ({ entity, n })).sort((a, b) => b.n - a.n),
    };
  }).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
};

/** Kejadian dikelompokkan per hari, terbaru dulu */
export const byDay = (acts: Act[]): { day: string; acts: Act[] }[] => {
  const map = new Map<string, Act[]>();
  for (const a of [...acts].sort((x, y) => y.ms - x.ms)) {
    const k = dayKey(a.ms);
    if (!map.has(k)) map.set(k, []);
    map.get(k)!.push(a);
  }
  return [...map.entries()].map(([day, list]) => ({ day, acts: list }));
};
