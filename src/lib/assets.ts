// Aset & Amortisasi: aset tetap (koleksi fixedAssets) dan biaya dibayar di muka (amortizations) dibaca sebagai satu daftar.
// Tidak menyentuh Firestore; pencatatannya di asset-posting.ts, layarnya di components/assets. Semua uang dalam sen NT$.
import { dateOf, type Kas } from './bank-kas';
import { dayText, monthName, shiftMonth } from './report';

/** aset = barang yang disusutkan, muka = langganan atau sewa yang dibayar di muka */
export type AssetKind = 'aset' | 'muka';
/** Satu bulan beban yang sudah dijurnal. `day` = tanggal jurnalnya; bisa di bulan lain kalau bulannya sudah ditutup. */
export interface Posted { ym: string; cents: number; journalId: string; day: string }
export interface Ended {
  /** Ada uang masuk: dijual, atau sebagian langganan dikembalikan */
  paid: boolean;
  day: string; got: number; kas: Kas; idr: number;
  /** Nilai di buku waktu dilepas */
  value: number; journalId: string;
}
export interface Accounts { asset: string; contra: string; expense: string }
export interface AssetItem {
  id: string; kind: AssetKind; name: string; code: string; note: string;
  day: string; /** Bulan beban pertama */ start: string; startDay: string;
  price: number; salv: number; life: number;
  kas: Kas; idr: number; rate: number;
  posted: Posted[]; ended: Ended | null; journalId: string; acc: Accounts;
  /** Nilai sekarang: harga dikurangi semua beban yang sudah dicatat. Yang sudah dilepas: nilai waktu dilepas. */
  value: number;
}
/** `day` = tanggal jurnal yang akan dibuat */
export interface Due { ym: string; cents: number; day: string }

export const COL: Record<AssetKind, string> = { aset: 'fixedAssets', muka: 'amortizations' };
export const DEFAULT_ACC: Record<AssetKind, Accounts> = { aset: { asset: '1301', contra: '1311', expense: '5201' }, muka: { asset: '1400', contra: '1400', expense: '5240' } };

const int = (v: any): number => Math.round(Number(v) || 0);
const readEnded = (e: any): Ended | null => (e?.day ? { paid: !!e.paid, day: e.day, got: int(e.got), kas: e.kas === 'idr' ? 'idr' : 'ntd', idr: int(e.idr), value: int(e.value), journalId: e.journalId || '' } : null);
const finish = (i: Omit<AssetItem, 'value'>): AssetItem => ({ ...i, value: i.price - i.posted.reduce((n, p) => n + p.cents, 0) });
const rawRate = (v: any): number => { const r = Number(v) || 0; return r > 0 && r < 1 ? 1 / r : r; };

/** Dokumen fixedAssets atau amortizations, yang lama maupun yang baru */
export const readItem = (kind: AssetKind, d: any): AssetItem => {
  const A = kind === 'aset', day = dateOf(d.acquisitionDate), startDay = dateOf(A ? d.depreciationStartDate : d.startDate) || day;
  const posted = ((A ? d.postedDepreciations : d.postings) || []).map((p: any): Posted => ({ ym: p.period, cents: int(A ? p.amount : p.amountNTD), journalId: p.journalId || '', day: p.date || `${p.period}-28` })).sort((x: Posted, y: Posted) => x.ym.localeCompare(y.ym));
  const idr = d.currency === 'IDR' || d.paidViaAccountCode === '1102', def = DEFAULT_ACC[kind];
  return finish({
    id: d.id, kind, name: String(d.name || 'Tanpa nama'), code: String(d.docCode || ''), note: String(d.notes || ''), day, start: posted[0]?.ym || startDay.slice(0, 7), startDay,
    price: int(A ? d.acquisitionValue : d.nilaiPerolehanNTD), salv: A ? int(d.salvageValue) : 0, life: Math.max(1, int(d.usefulLifeMonths)),
    kas: idr ? 'idr' : 'ntd', idr: idr ? int(d.nilaiPerolehanRaw) : 0, rate: idr ? rawRate(d.fxRateUsed) : 0,
    posted, ended: readEnded(d.ended), journalId: d.acquisitionJournalId || '',
    acc: { asset: (A ? d.assetAccountCode : d.prepaidAccountCode) || def.asset, contra: (A ? d.accumulatedAccountCode : d.prepaidAccountCode) || def.contra, expense: d.expenseAccountCode || def.expense },
  });
};
export const readItems = (assets: any[], prepaid: any[]): AssetItem[] =>
  [...assets.map((d) => readItem('aset', d)), ...prepaid.map((d) => readItem('muka', d))].sort((a, b) => b.day.localeCompare(a.day) || b.code.localeCompare(a.code));

/** Barang yang belum disimpan, untuk menghitung bebannya di formulir */
export const draftItem = (kind: AssetKind, price: number, salv: number, life: number, startDay: string): AssetItem =>
  ({ id: '', kind, name: '', code: '', note: '', day: startDay, start: startDay.slice(0, 7), startDay, price, salv, life, kas: 'ntd', idr: 0, rate: 0, posted: [], ended: null, journalId: '', acc: DEFAULT_ACC[kind], value: price });

/** Barang yang sudah habis disusutkan tapi masih dipakai tetap di daftar aset; langganan yang habis selesai sendiri */
export const isDone = (i: AssetItem): boolean => !!i.ended || (i.kind === 'muka' && i.posted.length >= i.life);
export const lastMonth = (i: Pick<AssetItem, 'start' | 'life'>): string => shiftMonth(i.start, i.life - 1);
/** Beban bulan berikutnya: sisa nilainya dibagi rata, jadi pembulatan jatuh di bulan terakhir */
export const share = (value: number, salv: number, left: number): number => (left <= 0 ? 0 : left === 1 ? value - salv : Math.round((value - salv) / left));
export const nextShare = (i: Pick<AssetItem, 'value' | 'salv' | 'life' | 'posted'>): number => share(i.value, i.salv, i.life - i.posted.length);

/**
 * Tanggal jurnal untuk beban bulan `ym`: tanggal 28 bulan itu. Kalau bulannya sudah ditutup, masuk ke bulan terbuka berikutnya.
 * Kosong = belum bisa dicatat.
 */
export const bookDay = (ym: string, today: string, closed: string[]): string => {
  if (`${ym}-28` > today) return '';
  let m = ym;
  while (closed.includes(m)) m = shiftMonth(m, 1);
  if (m > today.slice(0, 7)) return '';
  return `${m}-28` > today ? today : `${m}-28`;
};
/** Bulan-bulan yang siap dicatat, terlama dulu. `before` = hanya bulan sebelum bulan ini (dipakai waktu dijual). */
export const duesOf = (i: AssetItem, today: string, closed: string[], before = ''): Due[] => {
  const out: Due[] = [];
  if (i.ended) return out;
  let value = i.value;
  for (let k = i.posted.length; k < i.life; k++) {
    const ym = shiftMonth(i.start, k), day = before && ym >= before ? '' : bookDay(ym, today, closed);
    if (!day) break;
    const cents = share(value, i.salv, i.life - k);
    if (cents <= 0) break;
    out.push({ ym, cents, day }); value -= cents;
  }
  return out;
};
export interface AllDue { count: number; cents: number; from: string; to: string }
export const allDue = (items: AssetItem[], today: string, closed: string[]): AllDue => {
  const list = items.flatMap((i) => duesOf(i, today, closed)), yms = list.map((d) => d.ym).sort();
  return { count: list.length, cents: list.reduce((n, d) => n + d.cents, 0), from: yms[0] || '', to: yms[yms.length - 1] || '' };
};
/** Keterangan kalau tidak ada yang perlu dicatat: sudah sampai mana, dan kapan yang berikutnya */
export const idleText = (items: AssetItem[], today: string): string => {
  const live = items.filter((i) => !i.ended), next = live.filter((i) => i.posted.length < i.life && i.value > i.salv).map((i) => shiftMonth(i.start, i.posted.length)).sort()[0];
  const last = live.flatMap((i) => i.posted.map((p) => p.ym)).sort().pop(), done = last ? `Sudah dicatat sampai ${monthName(last)}. ` : '';
  if (!next) return done.trim();
  const name = monthName(next);
  return next > readyMonth(today) ? `${done}${last?.slice(0, 4) === next.slice(0, 4) ? name.split(' ')[0] : name} bisa dicatat mulai ${dayText(`${next}-28`, next.slice(0, 4) !== today.slice(0, 4))}.`
    : `Beban ${name} belum bisa dicatat karena buku bulan ini sudah ditutup. Bisa dicatat bulan depan.`;
};
/** Bulan terakhir yang tanggal 28-nya sudah lewat */
export const readyMonth = (today: string): string => (today.slice(8) >= '28' ? today.slice(0, 7) : shiftMonth(today.slice(0, 7), -1));

export interface MonthRow { ym: string; cents: number; state: 'dicatat' | 'siap' | 'nanti'; posted?: Posted }
/** Semua bulan sebuah barang, yang sudah dicatat dan yang akan datang */
export const monthRows = (i: AssetItem, today: string, closed: string[]): MonthRow[] => {
  const rows: MonthRow[] = i.posted.map((p) => ({ ym: p.ym, cents: p.cents, state: 'dicatat', posted: p }));
  if (i.ended) return rows;
  const ready = new Set(duesOf(i, today, closed).map((d) => d.ym));
  let value = i.value;
  for (let k = i.posted.length; k < i.life; k++) {
    const ym = shiftMonth(i.start, k), cents = share(value, i.salv, i.life - k);
    rows.push({ ym, cents, state: ready.has(ym) ? 'siap' : 'nanti' }); value -= cents;
  }
  return rows;
};

/** Kenapa lama pakai dan harga bekas ini tidak bisa dipakai; kosong = boleh. `value` = nilai yang masih akan dibagi. */
export const planProblem = (value: number, salv: number, life: number, recorded: number): string => {
  if (!Number.isInteger(life) || life < 1) return 'Isi lamanya dulu.';
  if (life > 600) return 'Lamanya paling banyak 50 tahun.';
  if (life <= recorded) return `Sudah ${recorded} bulan dicatat, jadi lamanya harus lebih dari ${recorded} bulan.`;
  if (salv < 0 || salv >= value) return 'Harga bekasnya harus lebih kecil dari nilainya.';
  return share(value, salv, life - recorded) > 0 ? '' : 'Jumlahnya terlalu kecil untuk dibagi selama itu.';
};

export interface Release { before: Due[]; /** Nilai di buku waktu dilepas */ value: number; /** plus = laba, minus = rugi */ diff: number; problem: string }
/** Barang dilepas di tanggal `day`: bulan sebelum bulan itu dicatat dulu, bulan itu sendiri tidak dibebankan */
export const release = (i: AssetItem, day: string, got: number, closed: string[]): Release => {
  const ym = day.slice(0, 7), last = i.posted[i.posted.length - 1]?.ym || '', before = duesOf(i, day, closed, ym), value = i.value - before.reduce((n, d) => n + d.cents, 0);
  const problem = i.ended ? 'Barang ini sudah dilepas.' : day < i.day ? `Tanggalnya lebih awal dari tanggal ${i.kind === 'aset' ? 'beli' : 'bayar'}nya.`
    : last > ym ? `${monthName(last)} sudah dicatat. Batalkan dulu bulan itu, atau pakai tanggal yang lebih baru.` : '';
  return { before, value, diff: got - value, problem };
};

/** "Desember 2026", "November dan Desember 2026", "Oktober sampai Desember 2026", "November 2026 sampai Februari 2027" */
export const spanText = (from: string, to: string): string => (from === to ? monthName(from) : `${from.slice(0, 4) === to.slice(0, 4) ? monthName(from).split(' ')[0] : monthName(from)} ${to === shiftMonth(from, 1) ? 'dan' : 'sampai'} ${monthName(to)}`);
