// Aset & Amortisasi menulis ke Firestore beserta jurnalnya. Hitungannya di assets.ts.
// Semua melempar Error berbahasa Indonesia; layar yang menampilkannya. Tiap simpanan membaca ulang dokumennya di dalam
// transaksi, jadi dua orang yang menekan tombol yang sama tidak membuat jurnal dobel.
import { collection, deleteField, doc, getDoc, getDocs, query, runTransaction, Timestamp, where, type DocumentReference, type Transaction } from 'firebase/firestore';
import { db } from './firebase';
import { logActivity } from './activity-logger';
import { COL, DEFAULT_ACC, duesOf, planProblem, readItem, release, spanText, type AssetItem, type AssetKind, type Due, type Posted } from './assets';
import { dateOf } from './bank-kas';
import { isDay, ntExact } from './expense-list';
import { assertOpen, at, checkPaid, closedPeriods, KAS_ACC, paidText, payLines, type Paid } from './expense-posting';
import { AUTO_ACCOUNTS, ensureAutoAccountExists, type AutoAccount } from './journalAuto';
import { getNextJournalId, getNextJournalIds } from './journalUtils';
import { monthName } from './report';

const TETAP = 'Aset Tidak Lancar';
export const PELEPASAN: AutoAccount = { code: '4220', name: 'Laba (Rugi) Pelepasan Aset Tetap', type: 'Revenue', subType: 'Pendapatan Lain-lain', systemKey: 'laba_rugi_pelepasan_aset' };
const LAIN: AutoAccount = { code: '4104', name: 'Pendapatan Lain-lain', type: 'Revenue', subType: 'Pendapatan Lain-lain' };
/** Akun yang dibuat kalau belum ada di COA. Tanpa systemKey: dicari menurut kodenya saja. */
const NEED: Record<string, AutoAccount> = {
  1301: { code: '1301', name: 'Peralatan', type: 'Assets', subType: TETAP }, 1311: { code: '1311', name: 'Akumulasi Penyusutan - Peralatan', type: 'Assets', subType: TETAP },
  5201: { code: '5201', name: 'Beban Penyusutan - Peralatan', type: 'Expenses', subType: 'Biaya Umum dan Administrasi' }, 1400: AUTO_ACCOUNTS.BIAYA_DIBAYAR_DIMUKA, 5240: AUTO_ACCOUNTS.BEBAN_AMORTISASI, 4104: LAIN, 4220: PELEPASAN,
};
interface Acc { code: string; name: string }
/** Nama akun menurut COA; akunnya dipastikan ada */
const accounts = async (...codes: string[]): Promise<Record<string, Acc>> => {
  const list = [...new Set(codes)];
  await Promise.all(list.map((c) => (NEED[c] ? ensureAutoAccountExists(NEED[c]) : undefined)));
  const names = new Map((await getDocs(collection(db, 'coa'))).docs.map((d) => [String(d.data().code || '').trim(), String(d.data().name || '')]));
  return Object.fromEntries(list.map((c) => [c, { code: c, name: names.get(c) || NEED[c]?.name || c }]));
};
const journalRef = (id: string) => doc(db, 'journalEntries', id);
const itemRef = (i: Pick<AssetItem, 'kind' | 'id'>) => doc(db, COL[i.kind], i.id);
const line = (acc: Acc, side: 'debit' | 'credit', cents: number, idr = 0) => ({
  account: acc.name, accountCode: acc.code, debit: side === 'debit' ? cents : 0, credit: side === 'credit' ? cents : 0,
  ...(idr ? { originalCurrency: 'IDR', originalDebitIDR: side === 'debit' ? idr : 0, originalCreditIDR: side === 'credit' ? idr : 0 } : {}),
});
const TYPE: Record<AssetKind, string> = { aset: 'asset', muka: 'amortization' };
const reread = async (tx: Transaction, i: Pick<AssetItem, 'kind' | 'id' | 'name'>): Promise<AssetItem> => {
  const snap = await tx.get(itemRef(i));
  if (!snap.exists()) throw new Error(`${i.name} sudah tidak ada. Muat ulang halamannya.`);
  return readItem(i.kind, { ...snap.data(), id: i.id });
};
const CHANGED = 'Datanya baru saja berubah. Coba sekali lagi.';

/** Kolom bulan yang sudah dicatat, dalam bentuk yang dipakai koleksinya sejak dulu */
const postedField = (kind: AssetKind, raw: any[], add: Posted[], now: Timestamp) => (kind === 'aset'
  ? { postedDepreciations: [...raw, ...add.map((p) => ({ period: p.ym, amount: p.cents, journalId: p.journalId, date: p.day, postedAt: now }))] }
  : { postings: [...raw, ...add.map((p, n) => ({ period: p.ym, monthNumber: raw.length + n + 1, amountNTD: p.cents, journalId: p.journalId, date: p.day, postedAt: now }))] });
const rawPosted = (kind: AssetKind, d: any): any[] => (kind === 'aset' ? d.postedDepreciations : d.postings) || [];
const statusOf = (done: number, life: number) => (done >= life ? 'Selesai' : 'Berjalan');
const monthJournal = (i: AssetItem, d: Due, id: string, acc: Record<string, Acc>, now: Timestamp) => ({
  id, date: at(d.day), description: `${i.code} - ${i.kind === 'aset' ? 'Penyusutan' : 'Amortisasi'} ${i.name}, ${monthName(d.ym)}`, refType: `${TYPE[i.kind]}_monthly`, refId: `${i.code}_${d.ym}`, isAuto: true, createdAt: now,
  lines: [line(acc[i.acc.expense], 'debit', d.cents), line(acc[i.acc.contra], 'credit', d.cents)],
});
/** Nomor jurnal untuk tiap beban, urut menurut tanggal jurnalnya */
const idsFor = async (days: string[]): Promise<string[]> => {
  const per = new Map<string, number>(), out: string[] = [];
  for (const d of days) per.set(d, (per.get(d) || 0) + 1);
  const pool = new Map<string, string[]>();
  for (const [d, n] of [...per].sort()) pool.set(d, await getNextJournalIds(d, n));
  for (const d of days) out.push(pool.get(d)!.shift()!);
  return out;
};
const same = (a: Due[], b: Due[]) => a.length === b.length && a.every((x, n) => x.ym === b[n].ym && x.cents === b[n].cents);

// ===================================================================== Tambah dan ubah
export interface AssetValues extends Paid {
  kind: AssetKind; name: string; note: string;
  date: string; /** Mulai berlaku, hanya untuk langganan atau sewa. Barang selalu mulai di bulan belinya. */ start: string;
  life: number; /** Perkiraan harga bekas, sen NT$ */ salv: number;
}
const check = (v: AssetValues) => {
  const name = v.name.trim(), cents = checkPaid(v.date, v), start = v.kind === 'aset' ? v.date : v.start, salv = v.kind === 'aset' ? Math.round(v.salv) : 0;
  if (!name) throw new Error('Isi namanya dulu.');
  if (!isDay(start)) throw new Error('Isi tanggal mulai berlakunya dulu.');
  const problem = planProblem(cents, salv, v.life, 0);
  if (problem) throw new Error(problem);
  return { name, cents, start, salv, idr: v.kas === 'idr' ? Math.round(v.amount) : 0, rate: v.kas === 'idr' ? v.rate : 1 };
};
/** Kolom yang berubah kalau harganya, tanggalnya, atau kasnya berubah */
const buyFields = (v: AssetValues, c: ReturnType<typeof check>) => {
  const both = { acquisitionDate: v.date, currency: v.kas === 'idr' ? 'IDR' : 'NTD', nilaiPerolehanRaw: v.kas === 'idr' ? c.idr : v.amount, fxRateUsed: c.rate, paidViaAccountCode: KAS_ACC[v.kas].code };
  return v.kind === 'aset' ? { ...both, acquisitionValue: c.cents, depreciationStartDate: c.start } : { ...both, nilaiPerolehanNTD: c.cents, startDate: c.start };
};
const buyJournal = (v: AssetValues, c: ReturnType<typeof check>, code: string, asset: Acc) => ({
  date: at(v.date), description: `${code} - ${v.kind === 'aset' ? 'Perolehan aset tetap' : 'Biaya dibayar di muka'}: ${c.name}`, refType: `${TYPE[v.kind]}_acquisition`, refId: code, isAuto: true,
  lines: payLines([{ acc: asset, cents: c.cents }], v),
});
export async function addAsset(v: AssetValues): Promise<{ id: string; code: string }> {
  const c = check(v), def = DEFAULT_ACC[v.kind], A = v.kind === 'aset', col = COL[v.kind];
  await assertOpen(v.date);
  const [acc] = await Promise.all([accounts(def.asset, def.contra, def.expense), ensureAutoAccountExists(KAS_ACC[v.kas])]);
  // AT + tanggal + 2 angka, AM + tahun bulan + 4 angka: sama dengan yang sudah ada. Nomor lama tidak memakai counter, jadi yang terbesar ikut dilihat.
  const ymd = v.date.slice(2).replace(/-/g, ''), prefix = A ? `AT${ymd}` : `AM${ymd.slice(0, 4)}`, counter = doc(db, 'counters', `ASET_${prefix}`);
  const used = Math.max(0, ...(await getDocs(query(collection(db, col), where('docCode', '>=', prefix), where('docCode', '<=', `${prefix}\uf8ff`)))).docs.map((d) => parseInt(String(d.data().docCode).slice(prefix.length), 10) || 0));
  const journalId = await getNextJournalId(v.date), ref = doc(collection(db, col)), now = Timestamp.now();
  const code = await runTransaction(db, async (tx) => {
    const n = Math.max(used, (await tx.get(counter)).data()?.value || 0) + 1, docCode = `${prefix}${String(n).padStart(A ? 2 : 4, '0')}`;
    tx.set(counter, { value: n });
    tx.set(ref, {
      id: ref.id, docCode, name: c.name, notes: v.note.trim(), usefulLifeMonths: v.life, status: 'Berjalan', acquisitionJournalId: journalId, createdAt: now, ...buyFields(v, c),
      ...(A ? { salvageValue: c.salv, method: 'Garis Lurus', assetAccountCode: def.asset, accumulatedAccountCode: def.contra, expenseAccountCode: def.expense, postedDepreciations: [] }
        : { prepaidAccountCode: def.asset, expenseAccountCode: def.expense, postings: [] }),
    });
    tx.set(journalRef(journalId), { id: journalId, createdAt: now, ...buyJournal(v, c, docCode, acc[def.asset]) });
    return docCode;
  });
  logActivity({ action: 'CREATE', entityType: 'ASET', entityId: ref.id, code, details: `${c.name} ${paidText(v)}, ${v.life} bulan` });
  return { id: ref.id, code };
}

export interface PlanValues { name: string; note: string; life: number; salv: number }
/** Ubah nama, catatan, lama pakai, dan harga bekas. Bulan yang sudah dicatat tidak berubah; sisanya dibagi ulang. */
export async function editPlan(item: AssetItem, v: PlanValues): Promise<void> {
  const name = v.name.trim();
  if (!name) throw new Error('Isi namanya dulu.');
  await runTransaction(db, async (tx) => {
    const i = await reread(tx, item), salv = i.kind === 'aset' ? Math.round(v.salv) : 0, replan = v.life !== i.life || salv !== i.salv;
    if (replan && i.ended) throw new Error('Barang ini sudah dilepas.');
    const problem = replan ? planProblem(i.value, salv, v.life, i.posted.length) : '';
    if (problem) throw new Error(problem);
    tx.update(itemRef(i), {
      name, notes: v.note.trim(), updatedAt: Timestamp.now(),
      ...(replan ? { usefulLifeMonths: v.life, status: statusOf(i.posted.length, v.life), ...(i.kind === 'aset' ? { salvageValue: salv } : {}) } : {}),
    });
  });
  logActivity({ action: 'UPDATE', entityType: 'ASET', entityId: item.id, code: item.code, details: name, ...(v.life !== item.life ? { before: `${item.life} bulan`, after: `${v.life} bulan` } : {}) });
}
/** Ubah semuanya termasuk harga, tanggal, dan kas. Hanya sebelum ada bulan yang dicatat. */
export async function editAsset(item: AssetItem, v: AssetValues): Promise<void> {
  const c = check(v);
  await assertOpen(v.date, item.day);
  const [acc] = await Promise.all([accounts(item.acc.asset), ensureAutoAccountExists(KAS_ACC[v.kas])]);
  const journalId = item.journalId || await getNextJournalId(v.date);
  await runTransaction(db, async (tx) => {
    const i = await reread(tx, item), now = Timestamp.now();
    if (i.posted.length || i.ended) throw new Error('Sudah ada bulan yang dicatat, jadi harga, tanggal, dan kasnya tidak bisa diubah.');
    tx.update(itemRef(i), { name: c.name, notes: v.note.trim(), usefulLifeMonths: v.life, acquisitionJournalId: journalId, updatedAt: now, ...buyFields(v, c), ...(i.kind === 'aset' ? { salvageValue: c.salv } : {}) });
    tx.set(journalRef(journalId), { id: journalId, updatedAt: now, ...buyJournal(v, c, i.code, acc[i.acc.asset]) }, { merge: true });
  });
  logActivity({ action: 'UPDATE', entityType: 'ASET', entityId: item.id, code: item.code, details: c.name, before: `${item.day}, ${ntExact(item.price)}`, after: `${v.date}, ${ntExact(c.cents)}`, sensitive: item.price !== c.cents });
}

// ===================================================================== Beban bulanan
export interface Recorded { items: { item: AssetItem; yms: string[] }[]; count: number; cents: number; from: string; to: string }
/** Catat semua beban yang sudah waktunya: satu jurnal per barang per bulan, semuanya tersimpan bersama atau tidak sama sekali. */
export async function recordDues(items: AssetItem[], today: string): Promise<Recorded> {
  const closed = await closedPeriods(), plan = items.map((item) => ({ item, dues: duesOf(item, today, closed) })).filter((p) => p.dues.length);
  if (!plan.length) throw new Error('Tidak ada beban yang perlu dicatat.');
  const all = plan.flatMap((p) => p.dues), acc = await accounts(...plan.flatMap((p) => [p.item.acc.contra, p.item.acc.expense])), ids = await idsFor(all.map((d) => d.day));
  await runTransaction(db, async (tx) => {
    const snaps = [];
    for (const p of plan) snaps.push(await tx.get(itemRef(p.item)));
    const now = Timestamp.now(), left = [...ids];
    plan.forEach((p, n) => {
      const data = snaps[n].data();
      if (!data) throw new Error(CHANGED);
      const i = readItem(p.item.kind, { ...data, id: p.item.id }), dues = duesOf(i, today, closed);
      if (!same(dues, p.dues)) throw new Error(CHANGED);
      const add = dues.map((d): Posted => ({ ym: d.ym, cents: d.cents, day: d.day, journalId: left.shift()! }));
      dues.forEach((d, k) => tx.set(journalRef(add[k].journalId), monthJournal(i, d, add[k].journalId, acc, now)));
      tx.update(itemRef(i), { ...postedField(i.kind, rawPosted(i.kind, data), add, now), status: statusOf(i.posted.length + add.length, i.life) });
    });
  });
  const yms = all.map((d) => d.ym).sort(), cents = all.reduce((n, d) => n + d.cents, 0), from = yms[0], to = yms[yms.length - 1];
  logActivity({ action: 'CREATE', entityType: 'ASET', entityId: plan[0].item.id, details: `Beban bulanan ${spanText(from, to)}, ${all.length} beban, ${ntExact(cents)}` });
  return { items: plan.map((p) => ({ item: p.item, yms: p.dues.map((d) => d.ym) })), count: all.length, cents, from, to };
}
/** Batalkan bulan-bulan terakhir. Hanya yang paling akhir, supaya tidak ada bulan yang bolong di tengah. */
export async function undoMonths(list: { item: AssetItem; yms: string[] }[]): Promise<void> {
  const closed = await closedPeriods();
  const undone = await runTransaction(db, async (tx) => {
    const rows = [];
    for (const { item, yms } of list) {
      const snap = await tx.get(itemRef(item));
      if (!snap.exists()) throw new Error(CHANGED);
      const i = readItem(item.kind, { ...snap.data(), id: item.id }), tail = i.posted.slice(-yms.length);
      if (i.ended) throw new Error(`${i.name} sudah dilepas. Batalkan pelepasannya dulu.`);
      if (!yms.length || tail.map((p) => p.ym).join() !== [...yms].sort().join()) throw new Error('Sudah ada bulan yang lebih baru, atau bulan ini sudah dibatalkan.');
      const shut = tail.find((p) => closed.includes(p.day.slice(0, 7)));
      if (shut) throw new Error(`Buku ${monthName(shut.day.slice(0, 7))} sudah ditutup, jadi tidak bisa diubah.`);
      rows.push({ i, tail, raw: rawPosted(i.kind, snap.data()) });
    }
    for (const { i, tail, raw } of rows) {
      const gone = new Set(tail.map((p) => p.ym)), keep = raw.filter((p) => !gone.has(p.period));
      tail.forEach((p) => { if (p.journalId) tx.delete(journalRef(p.journalId)); });
      tx.update(itemRef(i), { [i.kind === 'aset' ? 'postedDepreciations' : 'postings']: keep, status: 'Berjalan' });
    }
    return rows.flatMap((r) => r.tail);
  });
  const yms = undone.map((p) => p.ym).sort(), one = list.length === 1 ? list[0].item : null;
  logActivity({ action: 'DELETE', entityType: 'ASET', entityId: list[0].item.id, code: one?.code, details: `Beban ${spanText(yms[0], yms[yms.length - 1])}${one ? ` ${one.name}` : ''} dibatalkan, ${ntExact(undone.reduce((n, p) => n + p.cents, 0))}`, sensitive: true });
}

// ===================================================================== Jual, berhenti, hapus
export interface ReleaseValues extends Paid { /** Ada uang masuk */ paid: boolean; date: string; note: string }
/** Barang dijual atau dibuang, langganan dihentikan. Selisih nilainya masuk Laba Rugi. */
export async function releaseAsset(item: AssetItem, v: ReleaseValues): Promise<void> {
  const A = item.kind === 'aset', got = v.paid ? checkPaid(v.date, v) : 0, cash = KAS_ACC[v.kas], idr = v.paid && v.kas === 'idr' ? Math.round(v.amount) : 0;
  if (!isDay(v.date)) throw new Error('Tanggal belum diisi.');
  await assertOpen(v.date);
  const closed = await closedPeriods(), plan = release(item, v.date, got, closed);
  if (plan.problem) throw new Error(plan.problem);
  const gainCode = A ? PELEPASAN.code : LAIN.code;
  const [acc] = await Promise.all([accounts(item.acc.asset, item.acc.contra, item.acc.expense, ...(plan.diff > 0 || (A && plan.diff) ? [gainCode] : [])), ensureAutoAccountExists(cash)]);
  const ids = await idsFor([...plan.before.map((d) => d.day), v.date]);
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(itemRef(item));
    if (!snap.exists()) throw new Error(CHANGED);
    const i = readItem(item.kind, { ...snap.data(), id: item.id }), r = release(i, v.date, got, closed), now = Timestamp.now(), left = [...ids];
    if (r.problem) throw new Error(r.problem);
    if (!same(r.before, plan.before) || r.value !== plan.value || i.price !== item.price) throw new Error(CHANGED);
    const add = r.before.map((d): Posted => ({ ym: d.ym, cents: d.cents, day: d.day, journalId: left.shift()! }));
    r.before.forEach((d, k) => tx.set(journalRef(add[k].journalId), monthJournal(i, d, add[k].journalId, acc, now)));
    const id = left.shift()!, lines = [
      ...(got ? [line(cash, 'debit', got, idr)] : []),
      ...(A && i.price - r.value ? [line(acc[i.acc.contra], 'debit', i.price - r.value)] : []),
      ...(r.diff < 0 ? [line(acc[A ? gainCode : i.acc.expense], 'debit', -r.diff)] : []),
      line(acc[i.acc.asset], 'credit', A ? i.price : r.value),
      ...(r.diff > 0 ? [line(acc[gainCode], 'credit', r.diff)] : []),
    ];
    tx.set(journalRef(id), {
      id, date: at(v.date), description: `${i.code} - ${A ? (v.paid ? 'Penjualan aset tetap' : 'Pelepasan aset tetap') : 'Berhenti lebih awal'}: ${i.name}`, refType: `${TYPE[i.kind]}_${A ? 'disposal' : 'end'}`, refId: `${i.code}_selesai`, isAuto: true, createdAt: now, lines,
    });
    tx.update(itemRef(i), {
      ...postedField(i.kind, rawPosted(i.kind, snap.data()), add, now), status: A ? 'Dinonaktifkan' : 'Selesai', updatedAt: now, notes: v.note.trim(),
      ended: { paid: v.paid, day: v.date, got, kas: v.kas, idr, rate: idr ? v.rate : 1, value: r.value, journalId: id, at: now },
    });
  });
  logActivity({ action: 'STATUS', entityType: 'ASET', entityId: item.id, code: item.code, details: `${item.name} ${A ? (v.paid ? `dijual ${paidText(v)}` : 'dibuang') : `dihentikan${v.paid ? `, kembali ${paidText(v)}` : ''}`}`, sensitive: true });
}
/** Barang dipakai lagi: jurnal pelepasannya dihapus. Bulan yang ikut dicatat waktu itu tetap. */
export async function undoRelease(item: AssetItem): Promise<void> {
  if (!item.ended) throw new Error('Barang ini masih dipakai.');
  await assertOpen(item.ended.day);
  await runTransaction(db, async (tx) => {
    const i = await reread(tx, item);
    if (!i.ended) throw new Error(CHANGED);
    if (i.ended.journalId) tx.delete(journalRef(i.ended.journalId));
    tx.update(itemRef(i), { ended: deleteField(), status: statusOf(i.posted.length, i.life), updatedAt: Timestamp.now() });
  });
  logActivity({ action: 'UPDATE', entityType: 'ASET', entityId: item.id, code: item.code, details: `${item.name} dipakai lagi, pelepasannya dibatalkan`, sensitive: true });
}
/** Hapus barang yang salah catat beserta semua jurnalnya. Ditolak kalau salah satu jurnalnya di bulan yang sudah ditutup. */
export async function deleteAsset(item: AssetItem): Promise<void> {
  const ids = (i: AssetItem) => [i.journalId, ...i.posted.map((p) => p.journalId), i.ended?.journalId || ''].filter(Boolean);
  const days = await Promise.all(ids(item).map(async (id) => dateOf((await getDoc(journalRef(id))).data()?.date)));
  await assertOpen(item.day, ...item.posted.map((p) => p.day), item.ended?.day, ...days);
  await runTransaction(db, async (tx) => {
    const i = await reread(tx, item);
    if (ids(i).join() !== ids(item).join()) throw new Error(CHANGED);
    const gone: DocumentReference[] = ids(i).map(journalRef);
    gone.forEach((ref) => tx.delete(ref));
    tx.delete(itemRef(i));
  });
  logActivity({ action: 'DELETE', entityType: 'ASET', entityId: item.id, code: item.code, details: `${item.name} ${ntExact(item.price)} dihapus beserta ${item.posted.length} beban bulanannya`, sensitive: true });
}
