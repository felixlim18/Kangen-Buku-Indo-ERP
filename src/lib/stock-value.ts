// Nilai persediaan per bulan, kecocokannya dengan buku besar, dan daftar penyesuaian.
// Nilai per buku tetap dari perpetual-inventory.ts. Modul ini murni: scripts/test-stock-list.ts.
import type { DamagedStock, JournalEntry } from '../types';
import { parseEventDate, type PerpetualIndex, type ReportRow } from './perpetual-inventory';

const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

/** '2026-12' digeser beberapa bulan, lintas tahun */
export const shiftMonth = (month: string, by: number): string => {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + by, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};
export const monthName = (month: string, withYear = true): string => {
  const [y, m] = month.split('-').map(Number);
  return `${MONTHS[m - 1]}${withYear ? ` ${y}` : ''}`;
};
/** Awal bulan berikutnya: batas akhir bulan, tidak termasuk */
const endMs = (month: string): number => { const [y, m] = month.split('-').map(Number); return new Date(y, m, 1).getTime(); };

const onHand = (l: any): boolean => {
  const code = (l.accountCode || '').trim(), name = (l.account || '').trim().toLowerCase();
  return code === '1201' || code === '1202' || name === 'inventory on hand' || name === 'inventory in delivery';
};

/** Saldo akun 1201 + 1202 sampai akhir tiap bulan, sen NTD */
export const ledgerBalances = (journals: JournalEntry[], months: string[]): number[] => {
  const ends = months.map(endMs), out = months.map(() => 0);
  for (const j of journals) {
    const net = (j.lines || []).reduce((n, l) => n + (onHand(l) ? (l.debit || 0) - (l.credit || 0) : 0), 0);
    if (!net) continue;
    const ms = parseEventDate(j.date).getTime();
    ends.forEach((end, i) => { if (!(ms >= end)) out[i] += net; });
  }
  return out;
};

export const valueOf = (rows: ReportRow[]): number => rows.reduce((n, r) => n + r.totalNilaiStok, 0);

/** Sampai NT$ 1 dianggap pembulatan (tetap ditulis berapa), di atasnya beda. Dalam sen. */
export const TOLERANCE = 100;

export interface MonthFlow { opening: number; masuk: number; freight: number; keluar: number; rusak: number; closing: number; qty: { awal: number; masuk: number; keluar: number; rusak: number; akhir: number } }

/**
 * Perubahan nilai satu bulan. Keluar dihitung dari sisanya, supaya awal + masuk - keluar - rusak selalu sama dengan akhir
 * walaupun ada koreksi nilai.
 */
export const monthFlow = (index: PerpetualIndex, rows: ReportRow[], opening: number, month: string, damaged: DamagedStock[]): MonthFlow => {
  const from = endMs(shiftMonth(month, -1)), to = endMs(month);
  let masuk = 0, freight = 0;
  for (const r of rows) {
    for (const ev of index.eventsByBook.get(r.book.id) || []) {
      if (ev.timeMs < from || ev.timeMs >= to) continue;
      if (ev.type === 'purchase_received') masuk += ev.cost;
      else if (ev.type === 'freight_capitalized') { masuk += ev.freightAllocatedCents; freight += ev.freightAllocatedCents; }
    }
  }
  const known = new Set(rows.map((r) => r.book.id));
  const rusak = damaged.reduce((n, d) => n + (known.has(d.bookId) && !isSurplus(d) && String(d.date || '').startsWith(month) ? d.totalCost || 0 : 0), 0);
  const closing = valueOf(rows);
  const sum = (k: 'stokAwal' | 'stokMasuk' | 'stokKeluar' | 'rusak' | 'stokAkhir') => rows.reduce((n, r) => n + r[k], 0);
  return { opening, masuk, freight, rusak, closing, keluar: opening + masuk - rusak - closing, qty: { awal: sum('stokAwal'), masuk: sum('stokMasuk'), keluar: sum('stokKeluar'), rusak: sum('rusak'), akhir: sum('stokAkhir') } };
};

export interface MonthCheck { month: string; value: number; ledger: number; gap: number; ok: boolean }
export const checkOf = (month: string, value: number, ledger: number): MonthCheck => ({ month, value, ledger, gap: value - ledger, ok: Math.abs(value - ledger) <= TOLERANCE });

/** Sejak kapan bedanya, dalam satu kalimat. `checks` urut dari bulan paling lama. */
export const gapStory = (checks: MonthCheck[]): string => {
  const last = checks[checks.length - 1];
  if (!last || last.ok) return last && Math.abs(last.gap) >= 0.5 ? `Tersisa NT$ ${(Math.abs(last.gap) / 100).toFixed(2)} karena pembulatan.` : 'Tidak ada selisih.';
  let i = checks.length - 1;
  while (i > 0 && !checks[i - 1].ok) i--;
  const run = checks.slice(i), name = monthName(run[0].month, false);
  if (run.length === 1) return `Baru muncul di ${name}.`;
  const since = i > 0 ? `Muncul di ${name}` : `Sudah ada sejak ${name} atau sebelumnya`;
  return run.every((c) => Math.abs(c.gap - last.gap) <= TOLERANCE) ? `${since}, lalu tidak berubah.` : `${since}, dan besarnya berubah sesudah itu.`;
};

// ===== Penyesuaian =====
export type AdjustKind = 'Lebih' | 'Kurang' | 'Rusak';
export const isSurplus = (r: any): boolean => r.adjustmentType === 'Barang Lebih' || r.type === 'surplus';
export const adjustKind = (r: any): AdjustKind => (isSurplus(r) ? 'Lebih' : r.adjustmentType === 'Barang Kurang' ? 'Kurang' : 'Rusak');
/** Pengaruhnya ke nilai persediaan, sen NTD */
export const adjustValue = (r: any): number => (isSurplus(r) ? 1 : -1) * (r.totalCost || 0);

/** Penyesuaian yang arah jurnalnya kebalikan dari catatannya: barang lebih tapi 1201 dikurangi, atau sebaliknya. */
export const reversedIds = (records: DamagedStock[], journals: JournalEntry[]): Set<string> => {
  const byId = new Map(journals.map((j): [string, JournalEntry] => [j.id, j]));
  const out = new Set<string>();
  for (const r of records) {
    const j = r.journalId ? byId.get(r.journalId) : undefined;
    const net = (j?.lines || []).reduce((n, l) => n + ((l.accountCode || '').trim() === '1201' ? (l.debit || 0) - (l.credit || 0) : 0), 0);
    if (net && net > 0 !== isSurplus(r)) out.add(r.id);
  }
  return out;
};

export interface AdjustBundle { key: string; date: string; records: DamagedStock[] }
export interface AdjustMonth { month: string; net: number; items: (DamagedStock | AdjustBundle)[] }
export const isBundle = (x: DamagedStock | AdjustBundle): x is AdjustBundle => 'records' in x;

/** Per bulan, yang terbaru di atas. Stock opname di tanggal yang sama digabung jadi satu baris. */
export const adjustMonths = (records: DamagedStock[], bundled: boolean): AdjustMonth[] => {
  const months = new Map<string, DamagedStock[]>();
  [...records].sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(a.bookName).localeCompare(String(b.bookName)))
    .forEach((r) => { const m = String(r.date || '').slice(0, 7); months.set(m, [...(months.get(m) || []), r]); });
  return [...months].map(([month, list]) => {
    const items: (DamagedStock | AdjustBundle)[] = [], open = new Map<string, AdjustBundle>();
    for (const r of list) {
      const same = bundled && r.source === 'opname' ? list.filter((x) => x.source === 'opname' && x.date === r.date) : [];
      if (same.length < 2) { items.push(r); continue; }
      if (open.has(r.date)) continue;
      const bundle = { key: `opname-${r.date}`, date: r.date, records: same };
      open.set(r.date, bundle);
      items.push(bundle);
    }
    return { month, net: list.reduce((n, r) => n + adjustValue(r), 0), items };
  });
};
