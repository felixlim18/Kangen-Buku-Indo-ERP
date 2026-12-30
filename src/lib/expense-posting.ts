// Iklan, Ongkir Transfer, dan Beban Lainnya menulis ke Firestore beserta jurnalnya. Hitungannya di expense-list.ts.
// Semua melempar Error berbahasa Indonesia; layar yang menampilkannya.
import { arrayRemove, arrayUnion, collection, deleteField, doc, getDoc, getDocs, query, runTransaction, setDoc, Timestamp, where, writeBatch, type Transaction } from 'firebase/firestore';
import { db } from './firebase';
import { logActivity } from './activity-logger';
import { billName } from './card';
import { adBuy, beban, BEBAN_KIND, isDay, ntExact, rpText, type Monthly, type OngkirLine, type OngkirPayment, type OngkirRow, type PayFrom } from './expense-list';
import { AUTO_ACCOUNTS, ensureAutoAccountExists, type AutoAccount } from './journalAuto';
import { getNextJournalId, resolveLinkedJournalId } from './journalUtils';
import { fetchCurrentExchangeRate, formatPeriodName, getMonthlyRateIdrPerNtd, getYearMonth, isPeriodClosed } from './period-closing-utils';

/** Jumlah yang dibayar: dolar NT$ kalau dari Cash NT$ atau kartu kredit, Rupiah utuh kalau dari Cash Rupiah. `rate` = Rp per NT$ 1. */
export interface Paid { kas: PayFrom; amount: number; rate: number }
export const KAS_ACC: Record<PayFrom, AutoAccount> = { ntd: AUTO_ACCOUNTS.CASH_NTD, idr: AUTO_ACCOUNTS.CASH_RUPIAH, card: AUTO_ACCOUNTS.UTANG_KARTU };
export const at = (day: string) => Timestamp.fromDate(new Date(`${day}T12:00:00`));

export const centsOf = (p: Paid): number => Math.round((p.kas === 'idr' ? p.amount / p.rate : p.amount) * 100);
export const checkPaid = (day: string, p: Paid): number => {
  if (!isDay(day)) throw new Error('Tanggal belum diisi.');
  if (!(p.amount > 0)) throw new Error('Isi jumlahnya dulu.');
  if (p.kas === 'idr' && !(p.rate > 0)) throw new Error('Kurs belum terbaca. Isi kursnya dulu.');
  const cents = centsOf(p);
  if (!(cents > 0)) throw new Error('Jumlahnya terlalu kecil.');
  return cents;
};
/** Baris jurnal pembayaran: beban di debit, kas (atau utang kartu) di kredit. Kas Rupiah membawa jumlah Rupiahnya. */
export const payLines = (debits: { acc: { code: string; name: string }; cents: number }[], p: Paid) => {
  const total = debits.reduce((n, d) => n + d.cents, 0), cash = KAS_ACC[p.kas];
  return [
    ...debits.map((d) => ({ account: d.acc.name, accountCode: d.acc.code, debit: d.cents, credit: 0 })),
    { account: cash.name, accountCode: cash.code, debit: 0, credit: total, ...(p.kas === 'idr' ? { originalCurrency: 'IDR', originalDebitIDR: 0, originalCreditIDR: Math.round(p.amount) } : {}) },
  ];
};

export const closedPeriods = async (): Promise<string[]> =>
  (await getDocs(query(collection(db, 'periodClosings'), where('status', '==', 'Ditutup')))).docs.map((d) => d.id);
/** Jurnal di bulan yang sudah ditutup tidak boleh dibuat, diubah, atau dihapus */
export const assertOpen = async (...dates: any[]): Promise<void> => {
  const closed = await closedPeriods(), hit = dates.find((d) => d && isPeriodClosed(d, closed));
  if (hit) throw new Error(`Buku ${formatPeriodName(getYearMonth(hit))} sudah ditutup, jadi tidak bisa diubah.`);
};
/** Rp per NT$ 1 di bulan transaksi; bulan yang belum punya kurs memakai kurs sekarang */
export const rateFor = async (day: string): Promise<number> => (await getMonthlyRateIdrPerNtd(day)) || fetchCurrentExchangeRate();
export const paidText = (p: Paid) => (p.kas === 'idr' ? rpText(p.amount) : ntExact(p.amount * 100));

/** Nomor dokumen berurutan per hari, mis. AD26122301 */
export const nextCode = async (prefix: string, day: string, width: number): Promise<string> => {
  const ymd = day.slice(2).replace(/-/g, ''), ref = doc(db, 'counters', `${prefix}_${ymd}`);
  const n = await runTransaction(db, async (tx) => { const snap = await tx.get(ref), next = (snap.data()?.value || 0) + 1; tx.set(ref, { value: next }); return next; });
  return `${prefix}${ymd}${String(n).padStart(width, '0')}`;
};
const journalRef = (id: string) => doc(db, 'journalEntries', id);
/** Belanja kartu yang sudah masuk tagihan tidak boleh berubah: utang kartunya sudah disamakan dengan tagihan bank */
export const assertNotBilled = (journal: any): void => {
  if (journal?.cardBill) throw new Error(`Ini sudah masuk tagihan kartu ${billName(journal.cardBill)}. Batalkan tagihan itu, atau pembayarannya, dulu di Accounting, bagian Utang.`);
};
/** Tanggal jurnal yang akan diubah atau dihapus; ditolak kalau sudah masuk tagihan kartu */
const journalDate = async (id: string | null) => { const j = id ? (await getDoc(journalRef(id))).data() : undefined; assertNotBilled(j); return j?.date; };

// ===================================================================== Iklan
export interface AdValues extends Paid { date: string; platform: string; note: string }
export async function saveAd(v: AdValues, old?: { id: string; docNo: string; date: string; journalId: string }): Promise<string> {
  const cents = checkPaid(v.date, v);
  if (!v.platform) throw new Error('Pilih sumber iklannya dulu.');
  await assertOpen(v.date, old?.date);
  await Promise.all([ensureAutoAccountExists(AUTO_ACCOUNTS.BEBAN_IKLAN), ensureAutoAccountExists(KAS_ACC[v.kas])]);
  const linked = old ? await resolveLinkedJournalId(old.journalId, old.id) : null;
  await journalDate(linked);
  const journalId = linked || await getNextJournalId(v.date), docNo = old?.docNo || await nextCode('AD', v.date, 2);
  const id = old?.id || `ad_${Date.now()}`, now = Timestamp.now(), batch = writeBatch(db);
  const data = {
    date: v.date, platform: v.platform, currency: v.kas === 'idr' ? 'IDR' : 'NTD', amount: v.amount, amountNTD: cents, exchangeRate: v.kas === 'idr' ? 1 / v.rate : 1, paidFrom: v.kas, note: v.note.trim(), journalId,
  };
  if (old) batch.update(doc(db, 'adsPurchases', id), { ...data, updatedAt: now });
  else batch.set(doc(db, 'adsPurchases', id), { id, docNo, ...data, createdAt: now });
  batch.set(journalRef(journalId), {
    id: journalId, date: at(v.date), description: `${docNo} - ${v.platform}`, refType: 'Expenses', refId: id, isAuto: true,
    lines: payLines([{ acc: AUTO_ACCOUNTS.BEBAN_IKLAN, cents }], v), ...(linked ? { updatedAt: now } : { createdAt: now }),
  }, { merge: true });
  await batch.commit();
  logActivity({ action: old ? 'UPDATE' : 'CREATE', entityType: 'BIAYA', entityId: id, code: docNo, details: `Iklan ${v.platform} ${paidText(v)}` });
  return id;
}
export async function deleteAd(raw: any): Promise<void> {
  const b = adBuy(raw), journalId = await resolveLinkedJournalId(b.journalId, b.id);
  await assertOpen(b.date, await journalDate(journalId));
  const batch = writeBatch(db);
  batch.delete(doc(db, 'adsPurchases', b.id));
  if (journalId) batch.delete(journalRef(journalId));
  await batch.commit();
  logActivity({ action: 'DELETE', entityType: 'BIAYA', entityId: b.id, code: b.docNo, details: `Belanja iklan ${b.platform} ${ntExact(b.cents)} dihapus`, sensitive: true });
}

// ===================================================================== Ongkir Transfer
export interface OngkirPayValues { date: string; kas: PayFrom; rate: number }
/** Isi transaksi satu pembayaran ongkir: catatan tiap order dan satu jurnal. Membaca dulu baru menulis. */
export async function putOngkir(tx: Transaction, rows: OngkirLine[], paid: Paid & { date: string }, d: { payId: string; journalId: string; title: string }): Promise<void> {
  const cents = rows.reduce((n, r) => n + r.cents, 0), now = Timestamp.now(), acc = KAS_ACC[paid.kas], ymd = paid.date.slice(2).replace(/-/g, '');
  const refs = rows.map((r) => doc(db, 'ongkosKirim', r.row.id)), snaps = [];
  for (const ref of refs) snaps.push(await tx.get(ref));
  const done = snaps.findIndex((s) => s.exists() && s.data().status === 'Dibayar');
  if (done >= 0) throw new Error(`Ongkir ${rows[done].row.code} sudah dibayar. Muat ulang daftarnya.`);
  rows.forEach(({ row, cents: c }, i) => {
    const data = {
      nominal: c / 100, nominalNTDCents: c, status: 'Dibayar', tanggalBayar: paid.date, akun: `${acc.code} - ${acc.name}`, accountCode: acc.code, journalId: d.journalId, payId: d.payId, isUserEdited: true, updatedAt: now,
    };
    if (snaps[i].exists()) tx.update(refs[i], data);
    else tx.set(refs[i], {
      id: row.id, docNo: row.docNo || `OK${ymd}${(row.soId || d.payId).slice(-3).toUpperCase()}`, tanggal: paid.date, kurir: row.kurir, createdAt: now,
      ...(row.soId ? { ket: `Order ${row.code}`, sourceOrderNo: row.code.replace(/^#/, ''), soId: row.soId, isAuto: true } : { ket: row.who }), ...data,
    });
  });
  if (cents) tx.set(journalRef(d.journalId), {
    id: d.journalId, date: at(paid.date), refType: 'Expenses', refId: d.payId, isAuto: true, createdAt: now,
    description: `${d.payId} - ${d.title}: ${rows.filter((r) => r.cents).map((r) => r.row.code).join(', ')}`.slice(0, 900),
    lines: payLines([{ acc: AUTO_ACCOUNTS.BEBAN_ONGKIR, cents }], paid),
  });
}
/** Bayar banyak ongkir sekaligus: satu jurnal untuk semuanya. Nilai 0 = tanpa ongkir, hanya ditandai selesai. */
export async function payOngkir(rows: OngkirLine[], v: OngkirPayValues): Promise<{ payId: string; journalId: string; cents: number }> {
  if (!rows.length) throw new Error('Belum ada ongkir yang dipilih.');
  if (rows.length > 200) throw new Error('Paling banyak 200 order sekali bayar.');
  if (rows.some((r) => !Number.isInteger(r.cents) || r.cents < 0)) throw new Error('Ada ongkir yang angkanya tidak benar.');
  if (!isDay(v.date)) throw new Error('Tanggal belum diisi.');
  const cents = rows.reduce((n, r) => n + r.cents, 0);
  if (v.kas === 'idr' && !(v.rate > 0)) throw new Error('Kurs belum terbaca. Isi kursnya dulu.');
  await assertOpen(v.date);
  const paid: Paid = { kas: v.kas, rate: v.rate, amount: v.kas === 'idr' ? Math.round((cents / 100) * v.rate) : cents / 100 };
  if (cents) await Promise.all([ensureAutoAccountExists(AUTO_ACCOUNTS.BEBAN_ONGKIR), ensureAutoAccountExists(KAS_ACC[v.kas])]);
  const journalId = cents ? await getNextJournalId(v.date) : '';
  const payId = await nextCode('OKB', v.date, 2);
  await runTransaction(db, (tx) => putOngkir(tx, rows, { ...paid, date: v.date }, { payId, journalId, title: `Ongkos Kirim ${rows.length} order` }));
  logActivity({ action: 'CREATE', entityType: 'BIAYA', entityId: payId, code: payId, details: `Ongkir ${rows.length} order, ${ntExact(cents)}` });
  return { payId, journalId, cents };
}
/** Ongkir yang bukan dari Sales Order, langsung dibayar */
export async function payManualOngkir(v: Paid & { date: string; kurir: string; note: string }): Promise<string> {
  const cents = checkPaid(v.date, v);
  if (!v.note.trim()) throw new Error('Tulis untuk kiriman apa.');
  await assertOpen(v.date);
  await Promise.all([ensureAutoAccountExists(AUTO_ACCOUNTS.BEBAN_ONGKIR), ensureAutoAccountExists(KAS_ACC[v.kas])]);
  const docNo = await nextCode('OK', v.date, 3), payId = await nextCode('OKB', v.date, 2), journalId = await getNextJournalId(v.date);
  const id = `ok_${Date.now()}`, acc = KAS_ACC[v.kas], now = Timestamp.now(), batch = writeBatch(db);
  batch.set(doc(db, 'ongkosKirim', id), {
    id, docNo, tanggal: v.date, tanggalBayar: v.date, kurir: v.kurir.trim(), ket: v.note.trim(), nominal: cents / 100, nominalNTDCents: cents, status: 'Dibayar',
    akun: `${acc.code} - ${acc.name}`, accountCode: acc.code, journalId, payId, isUserEdited: true, createdAt: now,
  });
  batch.set(journalRef(journalId), {
    id: journalId, date: at(v.date), description: `${docNo} - Ongkos Kirim${v.kurir.trim() ? ` (${v.kurir.trim()})` : ''} - ${v.note.trim()}`, refType: 'Expenses', refId: payId, isAuto: true, createdAt: now,
    lines: payLines([{ acc: AUTO_ACCOUNTS.BEBAN_ONGKIR, cents }], v),
  });
  await batch.commit();
  logActivity({ action: 'CREATE', entityType: 'BIAYA', entityId: id, code: docNo, details: `Ongkir ${v.note.trim()}, ${paidText(v)}` });
  return id;
}
/** Batalkan satu pembayaran: jurnalnya dihapus, ordernya kembali ke Belum dibayar dengan nominal yang sama. Catatan manual ikut dihapus. */
export async function cancelOngkir(p: OngkirPayment): Promise<void> {
  const ids = new Set<string>();
  for (const e of p.entries) if (e.journalId) { const id = await resolveLinkedJournalId(e.journalId, e.payId || e.id); if (id) ids.add(id); }
  await assertOpen(p.date, ...(await Promise.all([...ids].map(journalDate))));
  const batch = writeBatch(db);
  for (const e of p.entries) {
    const ref = doc(db, 'ongkosKirim', e.id);
    if (!e.soId && !e.sourceOrderNo) batch.delete(ref);
    else batch.update(ref, { status: 'Belum Dibayar', journalId: '', tanggalBayar: deleteField(), payId: deleteField(), updatedAt: Timestamp.now() });
  }
  ids.forEach((id) => batch.delete(journalRef(id)));
  await batch.commit();
  logActivity({ action: 'DELETE', entityType: 'BIAYA', entityId: p.key, code: p.key, details: `Pembayaran ongkir ${p.entries.length} order dibatalkan, ${ntExact(p.cents)}`, sensitive: true });
}
/** Hapus catatan manual yang belum dibayar */
export async function deleteOngkirNote(row: OngkirRow): Promise<void> {
  await runTransaction(db, async (tx) => {
    const ref = doc(db, 'ongkosKirim', row.id), snap = await tx.get(ref);
    if (snap.data()?.status === 'Dibayar') throw new Error('Ongkir ini sudah dibayar.');
    tx.delete(ref);
  });
}

// ===================================================================== Beban Lainnya
export interface BebanValues extends Paid { date: string; what: string; kind: string; monthlyId?: string }
export async function saveBeban(v: BebanValues, old?: { id: string; date: string; journalId: string }): Promise<string> {
  const cents = checkPaid(v.date, v), what = v.what.trim(), acc = KAS_ACC[v.kas];
  if (!what) throw new Error('Tulis untuk apa pengeluarannya.');
  await assertOpen(v.date, old?.date);
  await Promise.all([ensureAutoAccountExists(AUTO_ACCOUNTS.BEBAN_LAIN_LAIN), ensureAutoAccountExists(acc)]);
  const linked = old ? await resolveLinkedJournalId(old.journalId, old.id) : null;
  await journalDate(linked);
  const journalId = linked || await getNextJournalId(v.date);
  const ref = old ? doc(db, 'bebanLainnya', old.id) : doc(collection(db, 'bebanLainnya')), now = Timestamp.now(), batch = writeBatch(db);
  const data = {
    tanggal: v.date, kategori: v.kind, keterangan: what, dibayarViaCode: acc.code, dibayarViaName: acc.name, currency: v.kas === 'idr' ? 'IDR' : 'NTD',
    amount: v.amount, amountNTD: cents, exchangeRate: v.kas === 'idr' ? 1 / v.rate : 1, journalId, ...(v.monthlyId ? { monthlyId: v.monthlyId } : {}),
  };
  if (old) batch.update(ref, { ...data, updatedAt: now }); else batch.set(ref, { ...data, createdAt: now });
  batch.set(journalRef(journalId), {
    id: journalId, date: at(v.date), description: `Beban Lain-lain (${BEBAN_KIND[v.kind] || 'Lain-lain'}): ${what}`, refType: 'beban_lainnya', refId: ref.id, updatedAt: now,
    lines: payLines([{ acc: AUTO_ACCOUNTS.BEBAN_LAIN_LAIN, cents }], v), ...(linked ? {} : { createdAt: now }),
  }, { merge: true });
  await batch.commit();
  logActivity({ action: old ? 'UPDATE' : 'CREATE', entityType: 'BIAYA', entityId: ref.id, details: `${what}, ${paidText(v)}` });
  return ref.id;
}
/** Biaya transfer yang dipotong platform dari satu pencairan: Beban Lainnya (Administrasi) dari Kas NTD, di dalam transaksi pemanggil. */
export function putTransferFee(tx: Transaction, v: { id: string; journalId: string; date: string; what: string; cents: number }): void {
  const acc = KAS_ACC.ntd, now = Timestamp.now(), amount = v.cents / 100;
  tx.set(doc(db, 'bebanLainnya', v.id), {
    tanggal: v.date, kategori: 'admin', keterangan: v.what, dibayarViaCode: acc.code, dibayarViaName: acc.name, currency: 'NTD', amount, amountNTD: v.cents, exchangeRate: 1, journalId: v.journalId, createdAt: now,
  });
  tx.set(journalRef(v.journalId), {
    id: v.journalId, date: at(v.date), description: `Beban Lain-lain (${BEBAN_KIND.admin}): ${v.what}`, refType: 'beban_lainnya', refId: v.id, createdAt: now, updatedAt: now,
    lines: payLines([{ acc: AUTO_ACCOUNTS.BEBAN_LAIN_LAIN, cents: v.cents }], { kas: 'ntd', amount, rate: 0 }),
  });
}
export async function deleteBeban(raw: any): Promise<void> {
  const b = beban(raw), journalId = await resolveLinkedJournalId(b.journalId, b.id);
  await assertOpen(b.date, await journalDate(journalId));
  const batch = writeBatch(db);
  batch.delete(doc(db, 'bebanLainnya', b.id));
  if (journalId) batch.delete(journalRef(journalId));
  await batch.commit();
  logActivity({ action: 'DELETE', entityType: 'BIAYA', entityId: b.id, details: `${b.what} dihapus, ${ntExact(b.cents)}`, sensitive: true });
}

// ===================================================================== settings/expenses
const settingsRef = () => doc(db, 'settings', 'expenses');
export const addMonthly = (m: Monthly) => setDoc(settingsRef(), { monthly: arrayUnion(m) }, { merge: true });
export const removeMonthly = (m: Monthly) => setDoc(settingsRef(), { monthly: arrayRemove(m) }, { merge: true });
/** Tandai bulan yang memang tidak beriklan, supaya tidak diperingatkan */
export const setNoAds = (ym: string, none: boolean) => setDoc(settingsRef(), { noAds: none ? arrayUnion(ym) : arrayRemove(ym) }, { merge: true });
