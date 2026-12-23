// Gaji tetap: karyawan dan kalender 12 bulannya. Tidak menyentuh Firestore.
import type { Kas } from './bank-kas';
import { dateOf } from './bank-kas';
import { monthEnd } from './accounting';

/** Disimpan di koleksi payroll (izinnya khusus), bukan settings yang bisa dibaca semua staf */
export const STAFF_DOC = 'config_karyawan';
export interface Staff { name: string; cur: Kas; /** Dolar NT$ atau Rupiah per bulan */ amount: number; /** YYYY-MM */ from: string; /** Bulan terakhir bekerja; kosong = masih bekerja */ until: string }
export interface PayRecord { id: string; name: string; ym: string; day: string; kas: Kas; /** Uang yang keluar */ amount: number; cents: number; note: string; journalId: string }
export type MonthState = 'paid' | 'due' | 'now' | 'off';
export interface PayMonth { ym: string; state: MonthState; record?: PayRecord }

export const records = (docs: any[]): PayRecord[] => docs.filter((d) => !String(d.id).startsWith('config_') && d.payee).map((d) => ({
  id: d.id, name: String(d.payee).trim(), ym: String(d.period || ''), day: dateOf(d.paidAt), kas: d.currency === 'IDR' ? 'idr' as const : 'ntd' as const, amount: Number(d.amount) || 0, cents: Number(d.amountNTD) || 0, note: d.notes || '', journalId: d.journalId || '',
})).sort((a, b) => a.ym.localeCompare(b.ym));

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
/** Daftar yang disimpan; selama belum ada, diambil dari gaji terakhir tiap orang */
export const staffList = (docs: any[]): Staff[] => {
  const saved = docs.find((d) => d.id === STAFF_DOC)?.karyawan;
  if (Array.isArray(saved)) return saved.map((s: any) => ({ name: String(s.name), cur: s.cur === 'ntd' ? 'ntd' : 'idr', amount: Number(s.amount) || 0, from: s.from || '', until: s.until || '' }));
  const out: Staff[] = [];
  for (const r of records(docs)) {
    const old = out.find((s) => same(s.name, r.name));
    // Nominal yang paling sering, supaya pembulatan di satu bulan tidak jadi patokan
    if (!old) { const mine = records(docs).filter((x) => same(x.name, r.name)), n = (v: PayRecord) => mine.filter((x) => x.amount === v.amount && x.kas === v.kas).length, top = [...mine].sort((a, b) => n(b) - n(a) || b.ym.localeCompare(a.ym))[0]; out.push({ name: r.name, cur: top.kas, amount: top.amount, from: r.ym, until: '' }); }
  }
  return out;
};
export const yearMonths = (s: Staff, recs: PayRecord[], year: number, today: string): PayMonth[] => {
  const now = today.slice(0, 7);
  return Array.from({ length: 12 }, (_, i) => {
    const ym = `${year}-${String(i + 1).padStart(2, '0')}`, record = recs.find((r) => r.ym === ym && same(r.name, s.name));
    const state: MonthState = record ? 'paid' : ym > now || ym < s.from || (!!s.until && ym > s.until) ? 'off' : ym === now ? 'now' : 'due';
    return { ym, state, record };
  });
};
/** Bulan lalu yang belum dibayar, terlama di atas */
export const dueMonths = (staff: Staff[], recs: PayRecord[], today: string): { staff: Staff; ym: string }[] => {
  const first = Math.min(...staff.map((s) => Number(s.from.slice(0, 4)) || 9999)), last = Number(today.slice(0, 4)), out: { staff: Staff; ym: string }[] = [];
  for (let y = first; y <= last; y++) for (const s of staff) for (const m of yearMonths(s, recs, y, today)) if (m.state === 'due') out.push({ staff: s, ym: m.ym });
  return out.sort((a, b) => a.ym.localeCompare(b.ym));
};
/** Beban dicatat di bulannya sendiri: hari terakhir bulan itu, atau hari ini untuk bulan berjalan */
export const bookDay = (ym: string, today: string): string => (ym === today.slice(0, 7) ? today : monthEnd(ym));
export const sameName = same;
