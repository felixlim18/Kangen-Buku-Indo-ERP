// Bank & Kas menulis ke Firestore: transfer antar kas, revaluasi kurs, cocokkan saldo, dan rekening.
// Hitungannya di bank-kas.ts.
import { doc, runTransaction, setDoc, Timestamp, writeBatch } from 'firebase/firestore';
import { db } from './firebase';
import { AUTO_ACCOUNTS, ensureAutoAccountExists } from './journalAuto';
import { getNextJournalId } from './journalUtils';
import { isPeriodClosed } from './period-closing-utils';
import { logActivity, logActivityIn } from './activity-logger';
import { dateOf, monthEnd, monthName, revalCalc, shiftYm, type CashLine, type Kas } from './bank-kas';

const NTD = AUTO_ACCOUNTS.CASH_NTD, IDR = AUTO_ACCOUNTS.CASH_RUPIAH, KURS = AUTO_ACCOUNTS.LABA_RUGI_SELISIH_KURS, FEE = AUTO_ACCOUNTS.BEBAN_LAIN_LAIN;
const at = (day: string) => { const [y, m, d] = day.split('-').map(Number); return Timestamp.fromDate(new Date(y, m - 1, d, 12)); };
const ntdLine = (acc: { code: string; name: string }, debit: number, credit: number) => ({ account: acc.name, accountCode: acc.code, debit, credit });
const idrLine = (debit: number, credit: number, idrDebit: number, idrCredit: number) => ({ ...ntdLine(IDR, debit, credit), originalCurrency: 'IDR', originalDebitIDR: idrDebit, originalCreditIDR: idrCredit });
const open = (day: string, closed: string[]) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error('Tanggal belum diisi.');
  if (isPeriodClosed(day, closed)) throw new Error(`Periode ${monthName(day.slice(0, 7))} sudah ditutup. Pilih tanggal lain.`);
};

// ===== Transfer =====
export interface TransferValues {
  date: string;
  /** Arah tukar: dari kas ini ke kas yang lain */
  from: Kas;
  /** Jumlah keluar dari kas asal: sen NT$ atau Rupiah utuh */
  out: number;
  /** Jumlah yang diterima kas tujuan */
  got: number;
  /** Biaya transfer dalam mata uang kas asal, dicatat sebagai Beban Lain-lain */
  fee: number;
  note: string;
  by: string;
}

/** Tukar NTD ke Rupiah atau sebaliknya. Satu jurnal: kas tujuan bertambah, kas asal berkurang, biaya ke 5500. */
export async function postTransfer(v: TransferValues, closed: string[]): Promise<string> {
  open(v.date, closed);
  if (!(v.out > 0) || !(v.got > 0)) throw new Error('Isi jumlah yang dikirim dan yang diterima.');
  if (v.fee < 0) throw new Error('Biaya tidak boleh minus.');
  const ntdCents = v.from === 'ntd' ? v.out : v.got, rupiah = v.from === 'ntd' ? v.got : v.out;
  const rate = rupiah / (ntdCents / 100);
  const lines: any[] = [];
  if (v.from === 'ntd') {
    lines.push(idrLine(ntdCents, 0, rupiah, 0));
    if (v.fee) lines.push(ntdLine(FEE, v.fee, 0));
    lines.push(ntdLine(NTD, 0, ntdCents + v.fee));
  } else {
    const feeCents = Math.round((v.fee / rate) * 100);
    lines.push(ntdLine(NTD, ntdCents, 0));
    if (v.fee) lines.push(ntdLine(FEE, feeCents, 0));
    lines.push(idrLine(0, ntdCents + feeCents, 0, rupiah + v.fee));
  }
  await Promise.all([ensureAutoAccountExists(NTD), ensureAutoAccountExists(IDR), v.fee ? ensureAutoAccountExists(FEE) : null]);
  const id = await getNextJournalId(v.date);
  const what = v.from === 'ntd' ? 'Tukar NTD ke Rupiah' : 'Tukar Rupiah ke NTD';
  await setDoc(doc(db, 'journalEntries', id), {
    id, date: at(v.date), description: `${v.note.trim() || what} (kurs 1 NTD = Rp ${rate.toFixed(2)})`, lines,
    refType: 'Transfer Valas', refId: `TRF-${Date.now()}`, fxRateUsed: rate, createdAt: Timestamp.now(), createdBy: v.by,
  });
  logActivity({ action: 'CREATE', entityType: 'BANK_KAS', entityId: id, code: id, details: `${what}: NT$ ${(ntdCents / 100).toFixed(2)} = Rp ${rupiah.toLocaleString('en-US')}` });
  return id;
}

// ===== Revaluasi kurs =====
/**
 * Nilai NT$ Kas Rupiah di akhir bulan `ym` disamakan dengan Rupiah / kurs. Jurnal penyesuaian tanggal akhir bulan,
 * pembaliknya tanggal 1 bulan berikutnya (jadi transaksi bulan berikutnya tetap memakai kurs historis).
 */
export async function postRevaluation(ym: string, rate: number, lines: CashLine[], journals: any[], by: string, closed: string[]): Promise<{ adjust: string; reverse: string; diff: number }> {
  const end = monthEnd(ym), next = `${shiftYm(ym, 1)}-01`;
  open(end, closed);
  open(next, closed);
  if (!(rate > 0)) throw new Error('Isi kurs akhir bulan.');
  if (journals.some((j) => j.refType === 'Revaluasi Kurs' && String(j.refId) === ym)) throw new Error(`Revaluasi ${monthName(ym)} sudah diposting.`);
  const later = journals.find((j) => j.refType === 'Revaluasi Kurs' && String(j.refId) > ym);
  if (later) throw new Error(`Revaluasi ${monthName(String(later.refId))} sudah diposting, jadi ${monthName(ym)} tidak perlu lagi.`);
  if (journals.some((j) => j.refType === 'Auto-Reversal Kurs' && String(j.refId) === ym)) throw new Error(`Jurnal pembalik ${monthName(ym)} sudah ada. Hapus dulu pembalik yang tertinggal itu.`);
  const c = revalCalc(lines, ym, rate);
  if (!c.diff) throw new Error('Tidak ada selisih kurs. Tidak ada yang perlu diposting.');
  const abs = Math.abs(c.diff);
  const adjustLines = c.diff > 0 ? [ntdLine(IDR, abs, 0), ntdLine(KURS, 0, abs)] : [ntdLine(KURS, abs, 0), ntdLine(IDR, 0, abs)];
  await Promise.all([ensureAutoAccountExists(IDR), ensureAutoAccountExists(KURS)]);
  const adjust = await getNextJournalId(end);
  const reverse = await getNextJournalId(next);
  if (adjust === reverse) throw new Error('Nomor jurnal bentrok. Coba lagi.');
  const batch = writeBatch(db);
  batch.set(doc(db, 'journalEntries', adjust), {
    id: adjust, date: at(end), description: `Revaluasi kurs ${monthName(ym)}, kurs ${rate.toFixed(2)} Rp/NTD`, lines: adjustLines,
    refType: 'Revaluasi Kurs', refId: ym, createdAt: Timestamp.now(), createdBy: by,
  });
  batch.set(doc(db, 'journalEntries', reverse), {
    id: reverse, date: at(next), description: `Pembalik revaluasi kurs ${monthName(ym)}`, lines: adjustLines.map((l) => ({ ...l, debit: l.credit, credit: l.debit })),
    refType: 'Auto-Reversal Kurs', refId: ym, createdAt: Timestamp.now(), createdBy: by,
  });
  const logId = `log-rev-${ym}-${Date.now()}`;
  batch.set(doc(db, 'revaluasiKursLogs', logId), {
    id: logId, period: ym, date: end, closingRate: rate, idrBalance: c.idr, prevNtdBookBalance: c.book, newNtdAdjustedBalance: c.target,
    selisihNtdCents: c.diff, journalId: adjust, reversalJournalId: reverse, hasAutoReversal: true, postedAt: Timestamp.now(), postedBy: by,
  });
  logActivityIn(batch, { action: 'CREATE', entityType: 'BANK_KAS', entityId: adjust, code: adjust, details: `Revaluasi kurs ${monthName(ym)}: ${c.diff > 0 ? 'laba' : 'rugi'} NT$ ${(abs / 100).toFixed(2)} (kurs ${rate.toFixed(2)})` });
  await batch.commit();
  return { adjust, reverse, diff: c.diff };
}

/** Hapus jurnal pembalik yang penyesuaiannya tidak ada (pembalik tanpa pasangan) */
export async function removeLoneReversal(journalId: string, ym: string, closed: string[]): Promise<void> {
  await runTransaction(db, async (tx) => {
    const ref = doc(db, 'journalEntries', journalId), snap = await tx.get(ref);
    if (!snap.exists()) throw new Error('Jurnal pembalik ini sudah tidak ada.');
    const j = snap.data();
    if (j.refType !== 'Auto-Reversal Kurs' || String(j.refId) !== ym) throw new Error('Ini bukan jurnal pembalik revaluasi.');
    if (isPeriodClosed(dateOf(j.date), closed)) throw new Error(`Jurnal ${journalId} ada di periode yang sudah ditutup.`);
    tx.delete(ref);
  });
  logActivity({ action: 'DELETE', entityType: 'BANK_KAS', entityId: journalId, code: journalId, details: `Pembalik revaluasi ${monthName(ym)} tanpa pasangan dihapus`, sensitive: true });
}

// ===== Cocokkan saldo =====
export interface CheckValues {
  kas: Kas;
  date: string;
  /** Saldo tiap rekening: sen NT$ atau Rupiah utuh */
  banks: { id: string; name: string; value: number }[];
  /** Saldo di buku pada tanggal itu, satuan sama */
  book: number;
  note: string;
  by: string;
  /** Buat jurnal supaya buku sama dengan rekening */
  adjust?: { code: string; name: string; rate: number };
}

/** Simpan hasil cocokkan; NT$ disimpan dalam dolar seperti data lama. Kalau `adjust`, sekalian jurnal penyesuaiannya. */
export async function saveCheck(v: CheckValues, closed: string[]): Promise<string | undefined> {
  const total = v.banks.reduce((s, b) => s + b.value, 0), diff = total - v.book;
  const unit = v.kas === 'ntd' ? 100 : 1;
  let journalId: string | undefined;
  const batch = writeBatch(db);
  if (v.adjust && diff) {
    open(v.date, closed);
    if (!v.adjust.code) throw new Error('Pilih akun lawannya dulu.');
    const cash = v.kas === 'ntd' ? NTD : IDR;
    const cents = v.kas === 'ntd' ? Math.abs(diff) : Math.round((Math.abs(diff) / v.adjust.rate) * 100);
    if (v.kas === 'idr' && !(v.adjust.rate > 0)) throw new Error('Kurs belum terbaca.');
    const cashL = v.kas === 'ntd' ? ntdLine(cash, diff > 0 ? cents : 0, diff < 0 ? cents : 0) : idrLine(diff > 0 ? cents : 0, diff < 0 ? cents : 0, diff > 0 ? diff : 0, diff < 0 ? -diff : 0);
    const other = ntdLine({ code: v.adjust.code, name: v.adjust.name }, diff < 0 ? cents : 0, diff > 0 ? cents : 0);
    await ensureAutoAccountExists(cash);
    journalId = await getNextJournalId(v.date);
    batch.set(doc(db, 'journalEntries', journalId), {
      id: journalId, date: at(v.date), description: `Penyesuaian cocokkan saldo ${v.kas === 'ntd' ? 'Kas NTD' : 'Kas Rupiah'}${v.note.trim() ? `: ${v.note.trim()}` : ''}`,
      lines: diff > 0 ? [cashL, other] : [other, cashL], refType: 'Cocokkan Saldo', refId: v.date, createdAt: Timestamp.now(), createdBy: v.by,
    });
  }
  const id = `rec-${Date.now()}`;
  batch.set(doc(db, 'bankReconciliations', id), {
    id, reconciliationDate: v.date, accountCode: v.kas === 'ntd' ? '1101' : '1102', currency: v.kas === 'ntd' ? 'NTD' : 'IDR',
    bankName: v.banks.map((b) => b.name).join(', '),
    banks: v.banks.map((b) => ({ ...b, value: b.value / unit })),
    bankStatementBalance: total / unit, bookBalance: v.book / unit, difference: diff / unit,
    status: !diff ? 'Matched' : journalId ? 'Adjusted' : 'Discrepancy', notes: v.note.trim(), performedBy: v.by, createdAt: Timestamp.now(),
    ...(journalId ? { journalId } : {}),
  });
  logActivityIn(batch, { action: 'CREATE', entityType: 'BANK_KAS', entityId: id, code: journalId, details: `Cocokkan saldo ${v.kas === 'ntd' ? 'Kas NTD' : 'Kas Rupiah'}: ${diff ? `selisih ${diff / unit}${journalId ? ', dijurnal' : ''}` : 'cocok'}`, sensitive: !!journalId });
  await batch.commit();
  return journalId;
}

// ===== Rekening =====
export interface BankValues { id?: string; name: string; number: string; holder: string; kas: Kas }
export async function saveBank(v: BankValues): Promise<void> {
  if (!v.name.trim()) throw new Error('Isi nama rekening.');
  const id = v.id || `bank-${Date.now()}`;
  await setDoc(doc(db, 'bankAccounts', id), {
    id, bankName: v.name.trim(), accountNumber: v.number.trim() || '-', accountHolder: v.holder.trim() || 'KangenBukuIndo',
    currency: v.kas === 'ntd' ? 'NTD' : 'IDR', linkedCoaCode: v.kas === 'ntd' ? '1101' : '1102', isActive: true, updatedAt: Timestamp.now(),
    ...(v.id ? {} : { createdAt: Timestamp.now() }),
  }, { merge: true });
  logActivity({ action: v.id ? 'UPDATE' : 'CREATE', entityType: 'BANK_KAS', entityId: id, details: `Rekening ${v.name.trim()} ${v.id ? 'diubah' : 'ditambahkan'}` });
}
export async function setBankActive(id: string, name: string, active: boolean): Promise<void> {
  await setDoc(doc(db, 'bankAccounts', id), { isActive: active, updatedAt: Timestamp.now() }, { merge: true });
  logActivity({ action: 'UPDATE', entityType: 'BANK_KAS', entityId: id, details: `Rekening ${name} ${active ? 'diaktifkan lagi' : 'dinonaktifkan'}` });
}
