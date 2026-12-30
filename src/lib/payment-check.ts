// Cek pelunasan satu order: baca order terbaru, tanya situsnya lewat extension, lalu catat lunas kalau jumlahnya cocok.
// Yang menjalankan antreannya: payment-check-context.tsx.
import { collection, doc, getDoc, getDocs } from 'firebase/firestore';
import { PAYMENT_PLATFORM_LABELS, requestPlatformPayment, unrecordedPlatformFeeCents, type PaymentPlatform } from './auto-ship';
import { db } from './firebase';
import { postEntries, savePlatformPayment } from './receivable-posting';
import { amt, compare, dayText, fromOrder, isOpen, isReceivableOrder, leftOf, ntd, SITE, siteOf, type Receivable } from './receivables';

export type Scope = 'all' | PaymentPlatform;
export const SITES: PaymentPlatform[] = ['shopee', 'iopen', 'familymart', 'famistore'];
/** posted = dicatat lunas, seen = sudah cair tetapi jumlahnya beda, wait = belum cair, error = tidak bisa dicek */
export interface CheckResult { r: Receivable; state: 'posted' | 'seen' | 'wait' | 'error'; text: string; /** Yang dicatat masuk (sen) */ amount?: number }

/** null = tidak perlu dicek lagi, misalnya sudah lunas sewaktu menunggu giliran */
export async function checkOrder(old: Receivable, by: string, fx: number): Promise<CheckResult | null> {
  let r = old;
  try {
    // Antreannya bisa beberapa menit dan halaman Piutang Usaha mungkin sudah ditutup: selalu baca yang terbaru
    const snap = await getDoc(doc(db, 'salesOrders', old.id)), data = snap.data();
    if (!data || !isReceivableOrder(data)) return null;
    r = fromOrder(old.id, data);
    const site = siteOf(r);
    if (!site || !isOpen(r)) return null;
    const info = await requestPlatformPayment(site, site === 'familymart' ? r.fmResi : r.orderNo);
    if (!info.transferred || !info.paidDate) return { r, state: 'wait', text: info.status || 'Belum cair' };
    // FamiStore dan FamilyMart menyebut yang dibayar pembeli; yang masuk ke rekening = dikurangi biaya platform di SO
    const cents = Math.round((info.amount || 0) * 100) - (site === 'famistore' || site === 'familymart' ? r.fee : 0), paidDate = info.paidDate;
    if (cents <= 0) return { r, state: 'error', text: `Jumlah uangnya tidak terbaca di ${PAYMENT_PLATFORM_LABELS[site]}.` };
    const fee = site === 'iopen' ? unrecordedPlatformFeeCents({ totalPrice: r.total, platformFee: r.fee, amountPaid: r.paid, writtenOff: r.off }, info) : 0;
    const state = fee ? 'match' : compare(r, cents);
    if (state !== 'match') {
      if (site === 'iopen' && info.platformFee === undefined) return { r, state: 'error', text: 'Extension KBI Auto 出貨 perlu versi 1.22.0. Reload di chrome://extensions, refresh ERP, lalu cek lagi.' };
      await savePlatformPayment(r, { platform: site, amount: cents, paidDate });
      return { r: { ...r, platformPayment: { platform: site, amount: cents, paidDate } }, state: 'seen', text: '' };
    }
    const pay = fee ? cents : leftOf(r);
    const closedPeriods = (await getDocs(collection(db, 'periodClosings'))).docs.filter((d) => d.data().status === 'Ditutup').map((d) => d.id);
    await postEntries([{ r, entry: { pay, fee, expectTotal: r.total } }], { date: paidDate, cash: '1101', fx, by, closedPeriods });
    return { r, state: 'posted', amount: pay, text: `${ntd(pay)}, cair ${dayText(paidDate)}${fee ? `, biaya ${SITE[site]} ${amt(fee)} dicatat` : ''}` };
  } catch (err: any) {
    return { r, state: 'error', text: err?.message || String(err) };
  }
}

const count = (results: CheckResult[], state: CheckResult['state']) => results.filter((x) => x.state === state).length;
/** "2 diterima NT$ 995, 1 belum cair" */
export const summaryOf = (results: CheckResult[]): string => {
  const money = results.reduce((n, x) => n + (x.amount || 0), 0), n = (s: CheckResult['state']) => count(results, s);
  return [n('posted') && `${n('posted')} diterima ${ntd(money)}`, n('seen') && `${n('seen')} jumlahnya beda`, n('wait') && `${n('wait')} belum cair`, n('error') && `${n('error')} gagal`].filter(Boolean).join(', ') || 'Tidak ada yang perlu dicek';
};
/** Kabar satu order di samping bubble */
export const lineOf = (x: CheckResult): string => `#${x.r.code} ${x.state === 'posted' ? `sudah diterima ${ntd(x.amount || 0)}` : x.state === 'seen' ? 'jumlahnya beda' : x.state === 'wait' ? 'belum cair' : 'gagal'}`;
/** Yang perlu dilihat Felix: gagal dicek atau jumlahnya beda */
export const needsLook = (results: CheckResult[]): number => count(results, 'error') + count(results, 'seen');
