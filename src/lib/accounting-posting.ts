// Modal, Utang, dan Gaji menulis ke Firestore beserta jurnalnya. Hitungannya di accounting.ts, debts.ts, dan payroll.ts.
// Semua melempar Error berbahasa Indonesia; layar yang menampilkannya.
import { collection, doc, getDoc, getDocs, query, runTransaction, setDoc, Timestamp, where, writeBatch } from 'firebase/firestore';
import { db } from './firebase';
import { logActivity } from './activity-logger';
import type { Kas } from './bank-kas';
import { dateOf } from './bank-kas';
import { allocate, loanDebt, poDebt, type Debt, type DebtPay } from './debts';
import { findAccountByRole } from './decimal-utils';
import { ntExact, rpText } from './expense-list';
import { assertNotBilled, assertOpen, at, checkPaid, KAS_ACC, paidText, payLines, rateFor, type Paid } from './expense-posting';
import { AUTO_ACCOUNTS, ensureAutoAccountExists, type AutoAccount } from './journalAuto';
import { getNextJournalId, getNextJournalIds, resolveLinkedJournalId } from './journalUtils';
import { bookDay, records, sameName, STAFF_DOC, type PayRecord, type Staff } from './payroll';
import { monthName } from './report';

const UTANG: AutoAccount = { code: '2100', name: 'Utang Usaha', type: 'Liabilities', subType: 'Kewajiban Lancar', systemKey: 'utang_usaha' };
const journalRef = (id: string) => doc(db, 'journalEntries', id);
/** Tanggal jurnal yang akan diubah atau dihapus. Prive dari pembayaran tagihan kartu hanya bisa dibatalkan bersama pembayarannya. */
const journalDay = async (id: string | null): Promise<string> => { const j = id ? (await getDoc(journalRef(id))).data() : undefined; assertNotBilled(j); return dateOf(j?.date); };
type Line = { account: string; accountCode: string; debit: number; credit: number; originalCurrency?: string; originalDebitIDR?: number; originalCreditIDR?: number };
/** `idr` diisi hanya kalau nilainya memang Rupiah; angka itu yang dipakai revaluasi tutup buku */
export const line = (acc: { code: string; name: string }, side: 'debit' | 'credit', cents: number, idr = 0): Line => ({
  account: acc.name, accountCode: acc.code, debit: side === 'debit' ? cents : 0, credit: side === 'credit' ? cents : 0,
  ...(idr ? { originalCurrency: 'IDR', originalDebitIDR: side === 'debit' ? idr : 0, originalCreditIDR: side === 'credit' ? idr : 0 } : {}),
});
/** Akun dengan peran ini di COA; dibuat kalau belum ada */
export const roleAccount = async (role: 'prive' | 'setoran_modal' | 'beban_gaji', auto: AutoAccount): Promise<{ code: string; name: string }> => {
  await ensureAutoAccountExists(auto);
  const found = findAccountByRole((await getDocs(collection(db, 'coa'))).docs.map((d) => ({ id: d.id, ...d.data() }) as any), role);
  return found ? { code: found.code, name: found.name } : auto;
};

// ===================================================================== Prive dan setoran modal
export type EquityKind = 'prive' | 'setoran';
export interface EquityValues extends Paid { date: string; note: string }
export const EQUITY = {
  prive: { col: 'prive', role: 'prive', auto: AUTO_ACCOUNTS.PRIVE, refType: 'prive', text: 'Prive Pemilik', short: 'Prive' },
  setoran: { col: 'setoranModal', role: 'setoran_modal', auto: AUTO_ACCOUNTS.SETORAN_MODAL, refType: 'setoran_modal', text: 'Setoran Modal Tambahan', short: 'Setoran modal' },
} as const;
export async function saveEquity(kind: EquityKind, v: EquityValues, old?: any): Promise<string> {
  const cents = checkPaid(v.date, v), k = EQUITY[kind], cash = KAS_ACC[v.kas], idr = v.kas === 'idr' ? Math.round(v.amount) : 0;
  const linked = old ? await resolveLinkedJournalId(old.journalId, old.id) : null;
  await assertOpen(v.date, old && dateOf(old.date), await journalDay(linked));
  const [acc] = await Promise.all([roleAccount(k.role, k.auto), ensureAutoAccountExists(cash)]);
  const ref = old ? doc(db, k.col, old.id) : doc(collection(db, k.col)), journalId = linked || await getNextJournalId(v.date), now = Timestamp.now(), note = v.note.trim(), batch = writeBatch(db);
  batch.set(ref, {
    id: ref.id, date: at(v.date), amount: v.kas === 'idr' ? idr : v.amount, amountNTD: cents, currency: v.kas === 'idr' ? 'IDR' : 'NTD', cashAccountCode: cash.code, fxRateUsed: v.kas === 'idr' ? v.rate : 1, description: note, journalId,
    ...(old ? { updatedAt: now } : { createdAt: now }),
  }, { merge: true });
  batch.set(journalRef(journalId), {
    id: journalId, date: at(v.date), description: `${k.text}${note ? ` — ${note}` : ''}`, refType: k.refType, refId: ref.id,
    lines: kind === 'prive' ? [line(acc, 'debit', cents, idr), line(cash, 'credit', cents, idr)] : [line(cash, 'debit', cents, idr), line(acc, 'credit', cents, idr)],
    ...(linked ? { updatedAt: now } : { createdAt: now }),
  }, { merge: true });
  await batch.commit();
  logActivity({
    action: old ? 'UPDATE' : 'CREATE', entityType: 'MODAL', entityId: ref.id, details: `${k.short} ${paidText(v)}${note ? `, ${note}` : ''}`, sensitive: !!old,
    ...(old ? { before: `${dateOf(old.date)}, ${ntExact(Number(old.amountNTD) || 0)}`, after: `${v.date}, ${ntExact(cents)}` } : {}),
  });
  return ref.id;
}
export async function deleteEquity(kind: EquityKind, raw: any): Promise<void> {
  const k = EQUITY[kind], journalId = await resolveLinkedJournalId(raw.journalId, raw.id);
  await assertOpen(dateOf(raw.date), await journalDay(journalId));
  const batch = writeBatch(db);
  batch.delete(doc(db, k.col, raw.id));
  if (journalId) batch.delete(journalRef(journalId));
  await batch.commit();
  logActivity({ action: 'DELETE', entityType: 'MODAL', entityId: raw.id, details: `${k.short} ${ntExact(Number(raw.amountNTD) || 0)} dihapus`, sensitive: true });
}

// ===================================================================== Pinjaman
export interface LoanValues extends Paid { date: string; who: string; note: string }
/** Mata uang pinjaman mengikuti kas yang menerimanya */
export async function addLoan(v: LoanValues): Promise<{ id: string; code: string }> {
  const cents = checkPaid(v.date, v), who = v.who.trim(), cash = KAS_ACC[v.kas], idr = v.kas === 'idr' ? Math.round(v.amount) : 0;
  if (!who) throw new Error('Tulis pinjaman dari siapa.');
  await assertOpen(v.date);
  await Promise.all([ensureAutoAccountExists(UTANG), ensureAutoAccountExists(cash)]);
  const ymd = v.date.slice(2).replace(/-/g, ''), prefix = `PY${ymd}`, journalId = await getNextJournalId(v.date), ref = doc(collection(db, 'loans')), counter = doc(db, 'counters', `PINJAMAN_${ymd}`), now = Timestamp.now();
  // Pinjaman lama bernomor tanpa counter, jadi nomor terbesar yang sudah ada ikut dilihat
  const used = Math.max(0, ...(await getDocs(query(collection(db, 'loans'), where('loanCode', '>=', prefix), where('loanCode', '<=', `${prefix}\uf8ff`)))).docs.map((d) => parseInt(String(d.data().loanCode).slice(prefix.length), 10) || 0));
  const code = await runTransaction(db, async (tx) => {
    const n = Math.max(used, (await tx.get(counter)).data()?.value || 0) + 1, loanCode = `${prefix}${String(n).padStart(3, '0')}`;
    tx.set(counter, { value: n });
    tx.set(ref, {
      id: ref.id, loanCode, creditorName: who, amountNTD: cents, amountIDR: idr, currency: v.kas === 'idr' ? 'IDR' : 'NTD', exchangeRate: v.kas === 'idr' ? v.rate : 1, cashAccount: cash.code, amountPaid: 0, amountPaidIDR: 0, paymentStatus: 'unpaid',
      loanDate: v.date, dueDate: '', notes: v.note.trim(), journalId, isLoan: true, createdAt: now,
    });
    tx.set(journalRef(journalId), {
      id: journalId, date: at(v.date), description: `Penerimaan Pinjaman ${loanCode} dari ${who}`, refType: 'loan_disbursement', refId: ref.id, isAuto: true, createdAt: now,
      lines: [line(cash, 'debit', cents, idr), line(UTANG, 'credit', cents, idr)],
    });
    return loanCode;
  });
  logActivity({ action: 'CREATE', entityType: 'UTANG', entityId: ref.id, code, details: `Pinjaman dari ${who} ${paidText(v)}` });
  return { id: ref.id, code };
}
/** Hanya untuk pinjaman yang salah catat dan belum pernah dibayar */
export async function deleteLoan(d: Debt): Promise<void> {
  const journalId = await resolveLinkedJournalId(d.journalId, d.id);
  await assertOpen(d.day, await journalDay(journalId));
  const pays = await getDocs(query(collection(db, 'journalEntries'), where('refId', '==', d.id), where('refType', '==', 'loan_payment')));
  await runTransaction(db, async (tx) => {
    const ref = doc(db, 'loans', d.id), snap = await tx.get(ref);
    if (!snap.exists()) throw new Error('Pinjaman ini sudah tidak ada.');
    if ((snap.data().amountPaid || 0) > 0 || !pays.empty) throw new Error('Pinjaman ini sudah pernah dibayar. Batalkan pembayarannya dulu.');
    tx.delete(ref);
    if (journalId) tx.delete(journalRef(journalId));
    if (snap.data().cfId) tx.delete(doc(db, 'cashFlow', snap.data().cfId));
  });
  logActivity({ action: 'DELETE', entityType: 'UTANG', entityId: d.id, code: d.code, details: `Pinjaman dari ${d.who} ${d.cur === 'idr' ? rpText(d.totalIdr) : ntExact(d.total)} dihapus`, sensitive: true });
}

// ===================================================================== Pembayaran utang
const debtRef = (d: Pick<Debt, 'id' | 'kind'>) => doc(db, d.kind === 'loan' ? 'loans' : 'purchaseOrders', d.id);
const readDebt = (d: Pick<Debt, 'id' | 'kind'>, data: any): Debt => (d.kind === 'loan' ? loanDebt : poDebt)({ ...data, id: d.id });
export interface DebtPayValues { date: string; kas: Kas; amount: number; /** Rp per NT$ 1; perlu kalau Rupiah terlibat */ rate: number; note: string }
/** Bayar satu atau beberapa utang, terlama dulu: satu jurnal per utang. Pembagiannya dihitung ulang dari data terbaru. */
export async function payDebts(debts: Debt[], v: DebtPayValues): Promise<{ journalIds: string[]; cut: number }> {
  const text = checkPaid(v.date, v) && paidText(v), open = debts.filter((d) => d.open);
  if (!open.length) throw new Error('Tidak ada utang yang perlu dibayar.');
  if ((v.kas === 'idr' || open.some((d) => d.cur === 'idr')) && !(v.rate > 0)) throw new Error('Isi kursnya dulu.');
  const planned = allocate(open, v).parts, early = planned.find((p) => p.debt.day > v.date);
  if (!planned.length) throw new Error('Jumlahnya terlalu kecil.');
  if (early) throw new Error(`Tanggal bayar lebih awal dari tanggal utangnya (${early.debt.code || early.debt.who}).`);
  await assertOpen(v.date);
  await Promise.all([UTANG, KAS_ACC[v.kas], AUTO_ACCOUNTS.LABA_RUGI_SELISIH_KURS].map(ensureAutoAccountExists));
  const ids = await getNextJournalIds(v.date, planned.length), refs = planned.map((p) => debtRef(p.debt)), now = Timestamp.now(), cash = KAS_ACC[v.kas], fxAcc = AUTO_ACCOUNTS.LABA_RUGI_SELISIH_KURS;
  const plan = await runTransaction(db, async (tx) => {
    const fresh: Debt[] = [];
    for (let i = 0; i < refs.length; i++) { const snap = await tx.get(refs[i]); if (!snap.exists()) throw new Error('Utangnya sudah tidak ada. Muat ulang halaman.'); fresh.push(readDebt(planned[i].debt, snap.data())); }
    if (fresh.some((d, i) => d.left !== planned[i].debt.left || d.leftIdr !== planned[i].debt.leftIdr)) throw new Error('Sisa utangnya baru saja berubah. Periksa lagi, lalu simpan ulang.');
    const p = allocate(fresh, v);
    if (p.over > 0) throw new Error('Jumlahnya lebih besar dari sisa utang.');
    p.parts.forEach((x, i) => {
      const d = x.debt, fx = x.cut - x.cashCents, paid = d.paid + x.cut;
      tx.update(refs[i], { amountPaid: paid, ...(d.cur === 'idr' ? { amountPaidIDR: d.paidIdr + x.cutIdr } : {}), paymentStatus: x.done ? 'paid' : 'partial', ...(d.kind === 'po' ? { isUnpaid: !x.done } : {}), updatedAt: now });
      tx.set(journalRef(ids[i]), {
        id: ids[i], date: at(v.date), refType: d.kind === 'loan' ? 'loan_payment' : 'purchase_order_payment', refId: d.id, isAuto: true, createdAt: now,
        description: `${d.kind === 'loan' ? 'Pelunasan Pinjaman' : 'Pelunasan Utang PO'} ${d.code} - ${d.who}${v.note.trim() ? ` — ${v.note.trim()}` : ''}`,
        lines: [
          line(UTANG, 'debit', x.cut, x.cutIdr), line(cash, 'credit', x.cashCents, v.kas === 'idr' ? x.cash : 0),
          ...(fx ? [line(fxAcc, fx > 0 ? 'credit' : 'debit', Math.abs(fx))] : []),
        ],
      });
    });
    return p;
  });
  logActivity({ action: 'CREATE', entityType: 'UTANG', entityId: plan.parts[0].debt.id, code: plan.parts.length === 1 ? plan.parts[0].debt.code : '', details: `Bayar ${plan.parts.length === 1 ? 'utang' : `${plan.parts.length} utang`} ke ${plan.parts[0].debt.who} ${text}` });
  return { journalIds: ids, cut: plan.cut };
}
/** Batalkan satu pembayaran; pembayaran lain pada utang yang sama tidak berubah */
export async function cancelDebtPay(d: Debt, p: DebtPay): Promise<void> {
  await assertOpen(p.day);
  await runTransaction(db, async (tx) => {
    const ref = debtRef(d), jr = journalRef(p.journalId), snap = await tx.get(ref), js = await tx.get(jr);
    if (!snap.exists()) throw new Error('Utangnya sudah tidak ada.');
    if (!js.exists()) throw new Error('Pembayaran ini sudah dibatalkan.');
    const now = readDebt(d, snap.data()), paid = Math.max(0, now.paid - p.cents);
    tx.update(ref, { amountPaid: paid, ...(now.cur === 'idr' ? { amountPaidIDR: paid ? Math.max(0, now.paidIdr - p.idr) : 0 } : {}), paymentStatus: paid ? 'partial' : 'unpaid', ...(d.kind === 'po' ? { isUnpaid: true } : {}), updatedAt: Timestamp.now() });
    tx.delete(jr);
  });
  logActivity({ action: 'DELETE', entityType: 'UTANG', entityId: d.id, code: d.code, details: `Pembayaran ${p.kas === 'idr' ? rpText(p.cash) : ntExact(p.cash)} ke ${d.who} dibatalkan`, sensitive: true });
}

// ===================================================================== Gaji
const slug = (name: string) => name.trim().toLowerCase().replace(/[/\s.]+/g, '-');
export interface SalaryItem { staff: Staff; ym: string }
/** Uang yang keluar untuk satu bulan gaji, dengan kurs bulan itu */
export const salaryPaid = (s: Staff, kas: Kas, rate: number): Paid => ({ kas, rate: s.cur === 'idr' || kas === 'idr' ? rate : 0, amount: s.cur === kas ? s.amount : kas === 'ntd' ? Math.round((s.amount / rate) * 100) / 100 : Math.round(s.amount * rate) });
export async function paySalary(items: SalaryItem[], kas: Kas, today: string): Promise<void> {
  if (!items.length) throw new Error('Pilih bulan yang mau dibayar.');
  const rows = await Promise.all(items.map(async (i) => { const day = bookDay(i.ym, today), rate = i.staff.cur === 'idr' || kas === 'idr' ? await rateFor(day) : 0; return { ...i, day, paid: salaryPaid(i.staff, kas, rate) }; }));
  const cents = rows.map((r) => checkPaid(r.day, r.paid));
  await assertOpen(...rows.map((r) => r.day));
  const [acc] = await Promise.all([roleAccount('beban_gaji', AUTO_ACCOUNTS.BEBAN_GAJI), ensureAutoAccountExists(KAS_ACC[kas])]);
  const had = records((await getDocs(collection(db, 'payroll'))).docs.map((d) => ({ ...d.data(), id: d.id }))), twice = rows.find((r) => had.some((h) => h.ym === r.ym && sameName(h.name, r.staff.name)));
  if (twice) throw new Error(`Gaji ${twice.staff.name} ${monthName(twice.ym)} sudah dicatat.`);
  const ids: string[] = [];
  for (const r of rows) ids.push(await getNextJournalId(r.day));
  const refs = rows.map((r) => doc(db, 'payroll', `gaji_${r.ym}_${slug(r.staff.name)}`)), now = Timestamp.now();
  await runTransaction(db, async (tx) => {
    for (let i = 0; i < refs.length; i++) if ((await tx.get(refs[i])).exists()) throw new Error(`Gaji ${rows[i].staff.name} ${monthName(rows[i].ym)} sudah dicatat.`);
    rows.forEach((r, i) => {
      tx.set(refs[i], { id: refs[i].id, payee: r.staff.name, period: r.ym, currency: kas === 'idr' ? 'IDR' : 'NTD', amount: r.paid.amount, amountNTD: cents[i], fxRateUsed: kas === 'idr' ? 1 / r.paid.rate : 1, paidAt: at(r.day), notes: '', journalId: ids[i], createdAt: now });
      tx.set(journalRef(ids[i]), { id: ids[i], date: at(r.day), description: `Gaji ${r.staff.name} ${monthName(r.ym)}`, refType: 'payroll', refId: refs[i].id, isAuto: true, createdAt: now, lines: payLines([{ acc, cents: cents[i] }], r.paid) });
    });
  });
  // Nominal gaji tidak ditulis di Kegiatan user, karena izin melihatnya berbeda
  logActivity({ action: 'CREATE', entityType: 'GAJI', entityId: refs[0].id, details: `Gaji ${[...new Set(rows.map((r) => r.staff.name))].join(', ')} dibayar: ${rows.map((r) => monthName(r.ym)).join(', ')}` });
}
export async function cancelSalary(r: PayRecord): Promise<void> {
  const journalId = await resolveLinkedJournalId(r.journalId, r.id), ref = doc(db, 'payroll', r.id);
  await assertOpen(r.day, await journalDay(journalId));
  const old = (await getDoc(ref)).data(), batch = writeBatch(db);
  batch.delete(ref);
  if (journalId) batch.delete(journalRef(journalId));
  if (old?.cashflowId) batch.delete(doc(db, 'cashFlow', old.cashflowId));
  await batch.commit();
  logActivity({ action: 'DELETE', entityType: 'GAJI', entityId: r.id, details: `Pembayaran gaji ${r.name} ${monthName(r.ym)} dibatalkan`, sensitive: true });
}
export async function saveStaff(list: Staff[], details: string): Promise<void> {
  await setDoc(doc(db, 'payroll', STAFF_DOC), { karyawan: list.map((s) => ({ ...s, name: s.name.trim() })), updatedAt: Timestamp.now() });
  logActivity({ action: 'UPDATE', entityType: 'GAJI', entityId: STAFF_DOC, details });
}
