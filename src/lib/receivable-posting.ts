// Menulis Piutang Usaha ke Firestore: uang masuk, nominal baru, tidak akan dibayar, piutang manual, dan pembatalannya.
// Order, jurnal, dan arus kas selalu ditulis dalam satu transaksi. Hitungannya di receivables.ts.
import { arrayUnion, collection, doc, getDocs, query, runTransaction, Timestamp, updateDoc, where } from 'firebase/firestore';
import { toLocalDateStr } from './date-utils';
import { db } from './firebase';
import { AUTO_ACCOUNTS, ensureAutoAccountExists } from './journalAuto';
import { getNextJournalId, getNextJournalIds } from './journalUtils';
import { isPeriodClosed } from './period-closing-utils';
import { logActivity } from './activity-logger';
import { afterUndo, amt, applyEntry, credit1110, fromManual, fromOrder, NOMINAL_REF, ntd, ROUNDING, type Entry, type PlatformPayment, type Receivable } from './receivables';

const PIUTANG = AUTO_ACCOUNTS.PIUTANG_USAHA;
const TAK_TERTAGIH = { code: '5510', name: 'Beban Piutang Tak Tertagih', type: 'Expenses', subType: 'Biaya Umum dan Administrasi' } as any;

export type Cash = '1101' | '1102';
export interface PostOptions {
  /** Tanggal koreksi nominal dan penghapusan */
  date: string;
  /** Tanggal uang masuk, kalau lain dari `date` */
  payDate?: string;
  cash: Cash;
  /** Rupiah per NT$ */
  fx: number;
  note?: string;
  by: string;
  closedPeriods: string[];
}
export interface Posted { r: Receivable; journals: string[] }

const refOf = (r: Pick<Receivable, 'id' | 'source'>) => doc(db, r.source === 'manual' ? 'manualReceivables' : 'salesOrders', r.id);
const read = (r: Receivable, data: any): Receivable => (r.source === 'manual' ? fromManual(r.id, data) : fromOrder(r.id, data));
const at = (day: string) => Timestamp.fromDate(new Date(day));
const line = (acc: { name: string; code: string }, debit: number, credit: number, idr?: number) => ({
  account: acc.name, accountCode: acc.code, debit, credit, ...(idr === undefined ? {} : { originalCurrency: 'IDR', originalDebitIDR: debit ? idr : 0, originalCreditIDR: credit ? idr : 0 }),
});
const assertOpenPeriod = (day: string, closed: string[]) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error('Tanggal belum diisi.');
  if (isPeriodClosed(day, closed)) throw new Error(`Periode ${day.slice(0, 7)} sudah ditutup. Pilih tanggal lain.`);
};

/** Catat satu atau banyak piutang sekaligus. Satu gagal berarti semuanya tidak jadi. */
export async function postEntries(list: { r: Receivable; entry: Entry }[], o: PostOptions): Promise<Posted[]> {
  const payDate = o.payDate || o.date;
  const pays = list.filter(({ entry }) => (entry.pay || 0) > 0), changes = list.filter(({ entry }) => entry.nominal !== undefined);
  const offs = list.filter(({ entry }) => (entry.off || 0) > 0), fees = list.filter(({ entry }) => (entry.fee || 0) > 0);
  if (pays.length || fees.length) assertOpenPeriod(payDate, o.closedPeriods);
  if (changes.length || offs.length) assertOpenPeriod(o.date, o.closedPeriods);

  const cashAcc = o.cash === '1101' ? AUTO_ACCOUNTS.CASH_NTD : AUTO_ACCOUNTS.CASH_RUPIAH, rupiah = o.cash === '1102';
  if (pays.length && rupiah && !(o.fx > 0)) throw new Error('Isi kurs rupiah dulu.');
  await ensureAutoAccountExists(PIUTANG);
  if (pays.length) await ensureAutoAccountExists(cashAcc);
  if (changes.length) await ensureAutoAccountExists(AUTO_ACCOUNTS.REVENUE);
  if (offs.length) await ensureAutoAccountExists(TAK_TERTAGIH);
  if (fees.length) await ensureAutoAccountExists(AUTO_ACCOUNTS.BEBAN_PLATFORM);

  const onDate = await getNextJournalIds(o.date, changes.length + offs.length);
  const onPay = await getNextJournalIds(payDate, pays.length + fees.length);
  const ids = list.map(({ entry }) => ({
    nominal: entry.nominal !== undefined ? onDate.shift()! : '', off: entry.off ? onDate.shift()! : '',
    fee: entry.fee ? onPay.shift()! : '', pay: entry.pay ? onPay.shift()! : '', cash: doc(collection(db, 'cashFlow')).id,
  }));

  await runTransaction(db, async (tx) => {
    const snaps = [];
    for (const { r } of list) snaps.push(await tx.get(refOf(r)));
    list.forEach(({ r, entry }, i) => {
      const snap = snaps[i], data = snap.data(), id = ids[i];
      if (!snap.exists() || !data) throw new Error(`${r.code} tidak ditemukan.`);
      const manual = r.source === 'manual';
      if (!manual && data.status !== 'completed') throw new Error(`${r.code} belum Selesai, jadi belum ada piutangnya di buku besar. Catat pembayaran di muka lewat Penerimaan Transfer.`);
      const now = read(r, data), next = applyEntry(now, entry), stamp = Timestamp.now();
      const who = `${r.code} - ${now.name}`;
      const journal = (jid: string, day: string, refType: string, description: string, lines: any[], extra = {}) =>
        tx.set(doc(db, 'journalEntries', jid), { id: jid, date: at(day), description, refType, refId: r.id, isAuto: true, createdAt: stamp, lines, ...extra });

      if (id.fee) journal(id.fee, payDate, 'sales_order_completed', `Biaya Platform iOPEN SO ${r.code} - dipotong saat pencairan`, [line(AUTO_ACCOUNTS.BEBAN_PLATFORM, entry.fee!, 0), line(PIUTANG, 0, entry.fee!)]);
      if (id.nominal) {
        // Nominal turun = diskon bertambah = pendapatan berkurang; naik kebalikannya
        const cut = now.total - entry.nominal!, n = Math.abs(cut), note = o.note?.trim() || '';
        if (!cut) throw new Error(`${r.code}: nominalnya tidak berubah.`);
        journal(id.nominal, o.date, NOMINAL_REF, `Ubah Nominal Piutang SO ${who} - dari ${ntd(now.total)} jadi ${ntd(entry.nominal!)}${note ? ` (${note})` : ''}`,
          cut > 0 ? [line(AUTO_ACCOUNTS.REVENUE, n, 0), line(PIUTANG, 0, n)] : [line(PIUTANG, n, 0), line(AUTO_ACCOUNTS.REVENUE, 0, n)],
          { nominalFrom: now.total, nominalTo: entry.nominal, nominalNote: note });
      }
      if (id.off) journal(id.off, o.date, 'receivable_writeoff', `Hapus Piutang Tak Tertagih ${r.code}${o.note?.trim() ? ` - ${o.note.trim()}` : ''}`, [line(TAK_TERTAGIH, entry.off!, 0), line(PIUTANG, 0, entry.off!)]);
      if (id.pay) {
        const pay = entry.pay!, idr = rupiah ? Math.round((pay / 100) * o.fx) : undefined;
        journal(id.pay, payDate, 'sales_order_payment', `Terima Pembayaran Piutang ${manual ? 'Manual' : 'SO'} ${who}`, [line(cashAcc, pay, 0, idr), line(PIUTANG, 0, pay, idr)]);
        tx.set(doc(db, 'cashFlow', id.cash), {
          id: id.cash, date: at(payDate), ledger: rupiah ? 'IDR' : 'NTD', direction: 'inflow', amount: rupiah ? idr : pay,
          notes: `Terima Piutang ${who}`, category: 'operating', accountCode: cashAcc.code, refId: r.id, journalId: id.pay,
        });
      }
      tx.update(snap.ref, {
        paymentStatus: next.status, updatedAt: stamp,
        ...(entry.pay ? { amountPaid: next.paid + now.dp } : {}),
        ...(entry.off ? { writtenOff: next.off, writeOffNote: o.note?.trim() || null } : {}),
        ...(next.done ? { receivablePaidAt: at(entry.pay ? payDate : o.date) } : {}),
        ...(manual ? {} : { isUnpaid: !next.done, wasPiutang: true }),
        ...(entry.fee ? { totalPrice: next.total + now.dp, platformFee: next.fee } : {}),
        ...(id.nominal ? { totalPrice: next.total + now.dp, discount: next.discount, nominalChanges: arrayUnion({ id: id.nominal, date: o.date, from: now.total, to: entry.nominal, note: o.note?.trim() || '', by: o.by, at: stamp }) } : {}),
      });
    });
  });
  // Catatan kegiatan: ubah nominal dan hapus piutang perlu dicek owner
  for (const { r, entry } of list) {
    const base = { entityType: 'PIUTANG' as const, entityId: r.id, code: r.source === 'manual' ? r.code : `#${r.code}` };
    const note = o.note?.trim() ? ` (${o.note.trim()})` : '';
    if (entry.nominal !== undefined) logActivity({ ...base, action: 'UPDATE', details: `Nominal piutang diubah · ${r.name}${note}`, before: ntd(r.total), after: ntd(entry.nominal), sensitive: true });
    if (entry.off) logActivity({ ...base, action: 'UPDATE', details: `Piutang dihapus (tidak akan dibayar) · ${r.name}${note}`, after: ntd(entry.off), sensitive: true });
    if (entry.pay) logActivity({ ...base, action: 'UPDATE', details: `Pembayaran piutang dicatat · ${r.name}`, after: ntd(entry.pay) });
  }
  // Yang terakhir dicatat dibatalkan duluan
  return list.map(({ r }, i) => ({ r, journals: [ids[i].pay, ids[i].off, ids[i].nominal].filter(Boolean) }));
}

/** Batalkan satu catatan di riwayat. `journalId` kosong = pembayaran lama yang jurnalnya memang tidak ada. */
export async function undoEntry(r: Receivable, journalId: string, closedPeriods: string[], ghost = 0): Promise<void> {
  const cash = journalId ? (await getDocs(query(collection(db, 'cashFlow'), where('refId', '==', r.id)))).docs : [];
  const payments = journalId ? (await getDocs(query(collection(db, 'journalEntries'), where('refId', '==', r.id), where('refType', '==', 'sales_order_payment')))).size : 0;
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(refOf(r));
    if (!snap.exists()) throw new Error(`${r.code} tidak ditemukan.`);
    const now = read(r, snap.data()), stamp = Timestamp.now();
    if (!journalId) {
      const next = afterUndo(now, { kind: 'pay', amount: ghost });
      tx.update(snap.ref, { amountPaid: next.paid + now.dp, paymentStatus: next.status, receivablePaidAt: null, updatedAt: stamp, ...(r.source === 'manual' ? {} : { isUnpaid: true, wasPiutang: true }) });
      return;
    }
    const jRef = doc(db, 'journalEntries', journalId), jSnap = await tx.get(jRef);
    if (!jSnap.exists()) throw new Error('Catatan ini sudah dibatalkan.');
    const j = jSnap.data();
    if (isPeriodClosed(j.date?.toDate?.() || j.date, closedPeriods)) throw new Error(`Jurnal ${journalId} ada di periode yang sudah ditutup.`);
    const kind = ({ sales_order_payment: 'pay', receivable_writeoff: 'off', [NOMINAL_REF]: 'nominal' } as Record<string, 'pay' | 'off' | 'nominal'>)[j.refType];
    if (!kind || j.refId !== r.id) throw new Error('Catatan ini tidak bisa dibatalkan dari sini.');
    const next = afterUndo(now, { kind, amount: credit1110(j), from: j.nominalFrom, to: j.nominalTo });

    if (kind === 'pay') {
      // Arus kas lama belum menyimpan nomor jurnalnya: cocokkan tanggal dan jumlahnya
      const own = cash.filter((c) => c.data().direction === 'inflow');
      const debit = (j.lines || []).find((l: any) => ['1101', '1102'].includes(l.accountCode) && l.debit) || {};
      const worth = debit.accountCode === '1102' ? debit.originalDebitIDR : debit.debit;
      const hit = own.find((c) => c.data().journalId === journalId)
        || own.find((c) => !c.data().journalId && c.data().amount === worth && c.data().date?.seconds === j.date?.seconds)
        || (payments === 1 && own.length === 1 ? own[0] : undefined);
      if (!hit && own.length) throw new Error('Arus kas pembayaran ini tidak ketemu, jadi tidak dibatalkan. Cek di Bank & Kas.');
      if (hit) tx.delete(hit.ref);
    }
    tx.delete(jRef);
    const done = next.status === 'paid' || next.status === 'written_off';
    tx.update(snap.ref, {
      amountPaid: next.paid + now.dp, writtenOff: next.off, paymentStatus: next.status, updatedAt: stamp,
      ...(done ? {} : { receivablePaidAt: null }),
      ...(r.source === 'manual' ? {} : { isUnpaid: !done, wasPiutang: true }),
      ...(kind === 'nominal' ? { totalPrice: next.total + now.dp, discount: next.discount, nominalChanges: (snap.data().nominalChanges || []).filter((c: any) => c.id !== journalId) } : {}),
    });
  });
  logActivity({ action: 'DELETE', entityType: 'PIUTANG', entityId: r.id, code: r.source === 'manual' ? r.code : `#${r.code}`, details: `Catatan piutang dibatalkan (${journalId || 'pembayaran lama'}) · ${r.name}`, sensitive: true });
}

export const undoPosted = async (posted: Posted[], closedPeriods: string[]): Promise<void> => {
  for (const p of posted) for (const id of p.journals) await undoEntry(p.r, id, closedPeriods);
};

/** Simpan uang yang cair di platform tanpa menyentuh uang atau jurnal, supaya bedanya tetap terlihat di perangkat lain */
export const savePlatformPayment = (r: Receivable, p: PlatformPayment): Promise<void> =>
  updateDoc(refOf(r), { platformPayment: { ...p, checkedAt: Timestamp.now() } });

export interface ManualValues { name: string; amount: number; currency: 'NTD' | 'IDR'; fx: number; account: { code: string; name: string }; terms: 30 | 60 | 90; date: string; note: string }

export async function addManualReceivable(v: ManualValues, userId: string, closedPeriods: string[]): Promise<string> {
  assertOpenPeriod(v.date, closedPeriods);
  if (v.account.code === PIUTANG.code) throw new Error('Akun asal uang tidak boleh Piutang Usaha sendiri.');
  if (v.currency === 'IDR' && !(v.fx > 0)) throw new Error('Isi kurs rupiah dulu.');
  const cents = Math.round((v.currency === 'IDR' ? v.amount / v.fx : v.amount) * 100);
  if (cents <= ROUNDING) throw new Error('Jumlahnya belum diisi.');
  const id = doc(collection(db, 'manualReceivables')).id;
  const prefix = `PT${v.date.slice(2).replace(/-/g, '')}`;
  const codes = (await getDocs(collection(db, 'manualReceivables'))).docs.map((d) => String(d.data().receivableCode || '')).filter((c) => c.startsWith(prefix)).map((c) => parseInt(c.slice(prefix.length), 10) || 0);
  const code = `${prefix}${String(Math.max(0, ...codes) + 1).padStart(3, '0')}`;
  const due = new Date(`${v.date}T12:00:00`);
  due.setDate(due.getDate() + v.terms);
  await ensureAutoAccountExists(PIUTANG);
  const journalId = await getNextJournalId(v.date);
  await runTransaction(db, async (tx) => {
    const stamp = Timestamp.now();
    tx.set(doc(db, 'manualReceivables', id), {
      id, receivableCode: code, debtorName: v.name, amountNTD: cents, amountIDR: v.currency === 'IDR' ? v.amount : 0, currency: v.currency, exchangeRate: v.fx,
      creditAccountCode: v.account.code, creditAccountName: v.account.name, paymentTermsDays: v.terms, dueDate: toLocalDateStr(due), notes: v.note,
      amountPaid: 0, paymentStatus: 'unpaid', journalId, createdAt: stamp, createdBy: userId,
    });
    tx.set(doc(db, 'journalEntries', journalId), {
      id: journalId, date: at(v.date), description: `Piutang Manual ${code} - ${v.name}`, refType: 'manual_receivable', refId: id, isAuto: true, createdAt: stamp,
      lines: [line(PIUTANG, cents, 0), line(v.account, 0, cents)],
    });
  });
  return `${code}, ${v.name}, ${amt(cents)}`;
}
