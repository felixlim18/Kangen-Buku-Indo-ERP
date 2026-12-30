// Potongan iOPEN: 跨行匯費 dipotong sekali per 對帳單 sebelum uangnya masuk ke bank, sedangkan pelunasan tiap order dicatat tanpa potongan itu.
// Dicatat sekali per 對帳單 ke Beban Lainnya. Biaya per order (物流處理費, 金流手續費) tidak lewat sini, sudah ada di SO dan di Cek pelunasan.
// Penandanya settings/iopenPayouts, jadi biaya yang dibatalkan Felix tidak dicatat lagi.
import { doc, getDoc, runTransaction, Timestamp } from 'firebase/firestore';
import { logActivity } from './activity-logger';
import { requestIopenPayouts, type IopenPayout } from './auto-ship';
import { ntExact } from './expense-list';
import { assertOpen, KAS_ACC, putTransferFee } from './expense-posting';
import { db } from './firebase';
import { AUTO_ACCOUNTS, ensureAutoAccountExists } from './journalAuto';
import { getNextJournalId } from './journalUtils';
import { dayText } from './report';

/** Yang cair sebelum ini sudah ikut di penyesuaian Kas NTD 30 Desember 2026 (pencairan terakhirnya 28 Desember), jadi tidak dicatat lagi. */
export const IOPEN_FEE_SINCE = '2026-12-29';
const markRef = () => doc(db, 'settings', 'iopenPayouts');

/** Catat satu pencairan, hasilnya dalam sen. 0 = tidak ada biayanya, terlalu lama, atau sudah pernah dicatat (misalnya dari perangkat lain). */
export async function postIopenPayout(p: IopenPayout): Promise<number> {
  const cents = Math.round(p.fee * 100);
  if (!(cents > 0) || p.date < IOPEN_FEE_SINCE) return 0;
  await assertOpen(p.date);
  await Promise.all([ensureAutoAccountExists(KAS_ACC.ntd), ensureAutoAccountExists(AUTO_ACCOUNTS.BEBAN_LAIN_LAIN)]);
  const journalId = await getNextJournalId(p.date), id = `iopen_${p.no}`, what = `Biaya transfer iOPEN, cair ${dayText(p.date, true)}`;
  const done = await runTransaction(db, async (tx) => {
    if ((await tx.get(markRef())).data()?.payouts?.[p.no]) return false;
    putTransferFee(tx, { id, journalId, date: p.date, what, cents });
    tx.set(markRef(), { payouts: { [p.no]: { date: p.date, payable: p.payable, net: p.net, fee: p.fee, feeJournal: journalId, at: Timestamp.now() } } }, { merge: true });
    return true;
  });
  if (!done) return 0;
  logActivity({ action: 'CREATE', entityType: 'BIAYA', entityId: id, details: `${what}, ${ntExact(cents)}` });
  return cents;
}

/** Catat semua pencairan yang belum tercatat. '' = tidak ada yang baru. */
export async function recordIopenPayouts(): Promise<string> {
  const known = Object.keys((await getDoc(markRef())).data()?.payouts || {});
  let sum = 0;
  // Yang paling lama dulu, supaya nomor jurnalnya urut
  for (const p of (await requestIopenPayouts(known)).sort((a, b) => a.date.localeCompare(b.date))) sum += await postIopenPayout(p);
  return sum ? `Biaya transfer iOPEN ${ntExact(sum)} dicatat` : '';
}
