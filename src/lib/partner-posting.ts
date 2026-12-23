// Partner menulis ke Firestore: aturan komisi, pembayaran beserta jurnalnya, dan bukti PDF. Hitungannya di partner-commission.ts.
import { collection, deleteDoc, deleteField, doc, getDocs, query, runTransaction, setDoc, Timestamp, where } from 'firebase/firestore';
import type { BusinessPartner, SalesOrder } from '../types';
import { logActivity } from './activity-logger';
import { db } from './firebase';
import { at, assertOpen, KAS_ACC, payLines, type Paid } from './expense-posting';
import { isDay, KAS_TEXT, ntExact } from './expense-list';
import { AUTO_ACCOUNTS, ensureAutoAccountExists, type AutoAccount } from './journalAuto';
import { getNextJournalId } from './journalUtils';
import { loadJsPDF } from './lazy-libs';
import type { PartnerOrder, PartnerPay, PartnerView } from './partner-commission';
import { ruleText, type Rule } from './partner-commission';
import { dayText } from './report';
import { brandLines, getStoredBranding } from './use-settings';

/** Akun yang dari dulu dipakai membayar komisi partner */
export const KOMISI_ACC: AutoAccount = { code: '5320', name: 'Beban Komisi Penjualan', type: 'Expenses', subType: 'Beban Penjualan / Pemasaran' };

export async function savePartner(id: string | null, name: string, rule?: Rule): Promise<string> {
  const clean = name.trim();
  if (!clean) throw new Error('Nama partner belum diisi.');
  if ((await getDocs(collection(db, 'partners'))).docs.some((d) => d.id !== id && String(d.data().name || '').trim().toLowerCase() === clean.toLowerCase())) throw new Error(`${clean} sudah ada di daftar.`);
  const ref = id ? doc(db, 'partners', id) : doc(collection(db, 'partners'));
  const data = rule ? {
    komisiMode: rule.komisiMode || 'persen', komisiValue: rule.komisiValue || 0, komisiPer: rule.komisiPer || 'order', komisiSet: true, coProducedBooks: rule.coProducedBooks || [],
    // Angka lama ikut disamakan karena beberapa layar lama masih membacanya
    profitSharePercent: rule.komisiMode === 'nominal' ? 0 : rule.komisiValue || 0,
  } : {};
  await setDoc(ref, { id: ref.id, name: clean, ...(id ? {} : { profitSharePercent: 0, createdAt: Timestamp.now() }), ...data, updatedAt: Timestamp.now() }, { merge: true });
  logActivity({ action: id ? 'UPDATE' : 'CREATE', entityType: 'PARTNER', entityId: ref.id, code: clean, details: rule ? `Aturan komisi: ${ruleText({ ...rule, komisiSet: true })}` : 'Partner baru', sensitive: !!id });
  return ref.id;
}
export async function deletePartner(p: PartnerView): Promise<void> {
  if (p.pays.length || p.due.length || p.running.length || p.orders) throw new Error('Partner ini sudah punya order atau pembayaran, jadi tidak bisa dihapus.');
  await deleteDoc(doc(db, 'partners', p.id));
  logActivity({ action: 'DELETE', entityType: 'PARTNER', entityId: p.id, code: p.name, details: 'Partner dihapus' });
}

/** Order lama jenis Business Partner: komisinya sudah jadi beban (5130) dan utang (2101) waktu selesai. Hasil: ID order ke utangnya, sen. */
const owedKomisi = async (orderIds: string[]): Promise<Map<string, number>> => {
  const owed = new Map<string, number>(), code = AUTO_ACCOUNTS.AP_PARTNERS.code;
  for (let k = 0; k < orderIds.length; k += 30) {
    for (const d of (await getDocs(query(collection(db, 'journalEntries'), where('refId', 'in', orderIds.slice(k, k + 30))))).docs) {
      const j = d.data(), n = (j.lines || []).reduce((t: number, l: any) => t + (l.accountCode === code ? (l.credit || 0) - (l.debit || 0) : 0), 0);
      if (n) owed.set(j.refId, (owed.get(j.refId) || 0) + n);
    }
  }
  return owed;
};

export async function payPartner(p: PartnerView, orders: PartnerOrder[], v: { day: string; kas: Paid['kas']; rate: number }): Promise<PartnerPay> {
  if (!orders.length) throw new Error('Pilih order yang dibayar dulu.');
  if (orders.length > 200) throw new Error('Paling banyak 200 order sekali bayar.');
  if (!isDay(v.day)) throw new Error('Tanggal belum diisi.');
  if (v.kas === 'idr' && !(v.rate > 0)) throw new Error('Kurs belum terbaca. Isi kursnya dulu.');
  const cents = orders.reduce((n, o) => n + o.cents, 0);
  if (cents <= 0) throw new Error('Komisinya nol, jadi tidak ada yang dibayar.');
  await assertOpen(v.day);
  await Promise.all([ensureAutoAccountExists(KOMISI_ACC), ensureAutoAccountExists(KAS_ACC[v.kas])]);
  const old = (await getDocs(query(collection(db, 'paymentBatches'), where('partnerId', '==', p.id)))).docs;
  const twice = orders.find((o) => old.some((d) => (d.data().soIds || []).includes(o.id)));
  if (twice) throw new Error(`Komisi ${twice.code} sudah dibayar. Muat ulang daftarnya.`);
  const ymd = v.day.slice(2).replace(/-/g, ''), counter = doc(db, 'counters', `PB_${ymd}`), acc = KAS_ACC[v.kas], now = Timestamp.now();
  const used = (await getDocs(query(collection(db, 'paymentBatches'), where('tanggal', '==', v.day)))).docs.map((d) => Number(String(d.data().id).slice(8)) || 0);
  const owedBy = await owedKomisi(orders.map((o) => o.id));
  const journalId = await getNextJournalId(v.day), paid: Paid = { kas: v.kas, rate: v.rate, amount: v.kas === 'idr' ? Math.round((cents / 100) * v.rate) : cents / 100 };
  const id = await runTransaction(db, async (tx) => {
    const n = Math.max((await tx.get(counter)).data()?.value || 0, ...used) + 1, no = `PB${ymd}${String(n).padStart(2, '0')}`, ref = doc(db, 'paymentBatches', no);
    if ((await tx.get(ref)).exists()) throw new Error('Nomor buktinya bentrok. Coba lagi.');
    const snaps = [];
    for (const o of orders) snaps.push(await tx.get(doc(db, 'salesOrders', o.id)));
    snaps.forEach((s, k) => { if (s.data()?.status !== 'completed') throw new Error(`Order ${orders[k].code} statusnya sudah berubah.`); });
    // Utang yang sudah tercatat dilunasi, supaya komisinya tidak jadi beban dua kali. Selisihnya membetulkan bebannya.
    const owed = snaps.reduce((t, s) => t + (s.data()!.partnerId === p.id ? Math.max(0, owedBy.get(s.id) || 0) : 0), 0), rest = cents - owed;
    const debits = [...(owed ? [{ acc: AUTO_ACCOUNTS.AP_PARTNERS, cents: owed }] : []), ...(rest > 0 ? [{ acc: KOMISI_ACC, cents: rest }] : [])];
    const lines = payLines(rest < 0 ? [{ acc: AUTO_ACCOUNTS.AP_PARTNERS, cents }] : debits, paid);
    if (rest < 0) { lines[0].debit = owed; lines.push({ account: AUTO_ACCOUNTS.PARTNER_PROFIT_SHARE.name, accountCode: AUTO_ACCOUNTS.PARTNER_PROFIT_SHARE.code, debit: 0, credit: -rest }); }
    // Dua partner bisa mendapat komisi dari order yang sama, jadi jumlahnya ditambahkan
    snaps.forEach((s, k) => tx.update(s.ref, { dibayar: true, batchId: no, paidKomisi: (Number(s.data()!.paidKomisi) || 0) + orders[k].cents }));
    tx.set(counter, { value: n });
    tx.set(ref, { id: no, partnerId: p.id, tanggal: v.day, soIds: orders.map((o) => o.id), amounts: Object.fromEntries(orders.map((o) => [o.id, o.cents])), totalKomisi: cents, akun: `${acc.code} - ${acc.name}`, journalId, createdAt: now });
    tx.set(doc(db, 'journalEntries', journalId), {
      id: journalId, date: at(v.day), description: `[${no}] Bayar komisi ke ${p.name}, ${orders.length} order`, refType: 'partner_payment', refId: no, isAuto: true, createdAt: now,
      lines,
    });
    return no;
  });
  logActivity({ action: 'CREATE', entityType: 'PARTNER', entityId: id, code: id, details: `Komisi ${p.name} ${ntExact(cents)}, ${orders.length} order` });
  return { docId: id, id, date: v.day, ms: Date.now(), account: `${acc.code} - ${acc.name}`, cents, orders: orders.map((o) => ({ id: o.id, code: o.code, cents: o.cents })) };
}

/** Batalkan satu pembayaran: jurnalnya dihapus dan ordernya kembali ke belum dibayar */
export async function cancelPartnerPay(p: PartnerView, pay: PartnerPay): Promise<void> {
  const ref = doc(db, 'paymentBatches', pay.docId);
  const journals = (await getDocs(query(collection(db, 'journalEntries'), where('refId', '==', pay.id), where('refType', '==', 'partner_payment')))).docs;
  if (!journals.length) throw new Error('Jurnal pembayaran ini tidak ketemu, jadi tidak bisa dibatalkan dari sini.');
  await assertOpen(pay.date, ...journals.map((j) => j.data().date));
  await runTransaction(db, async (tx) => {
    const batch = (await tx.get(ref)).data();
    if (!batch) throw new Error('Pembayaran ini sudah dibatalkan.');
    const snaps = [];
    for (const id of batch.soIds || []) snaps.push(await tx.get(doc(db, 'salesOrders', id)));
    for (const s of snaps) {
      const o = s.data() as SalesOrder | undefined;
      if (!o) continue;
      const left = Math.max(0, (Number(o.paidKomisi) || 0) - (batch.amounts?.[s.id] ?? (Number(o.paidKomisi) || 0)));
      // Pembayaran partner lain untuk order yang sama tetap berlaku
      if (o.batchId === pay.id || !left) tx.update(s.ref, { dibayar: left > 0, batchId: left > 0 ? o.batchId === pay.id ? '' : o.batchId : null, paidKomisi: left > 0 ? left : deleteField() });
      else tx.update(s.ref, { paidKomisi: left });
    }
    tx.delete(ref);
    journals.forEach((j) => tx.delete(j.ref));
  });
  logActivity({ action: 'DELETE', entityType: 'PARTNER', entityId: pay.id, code: pay.id, details: `Pembayaran komisi ${p.name} ${ntExact(pay.cents)} dibatalkan`, sensitive: true });
}

/** Bukti pembayaran komisi, A5 */
export async function partnerReceipt(name: string, pay: PartnerPay): Promise<void> {
  const JsPDF = await loadJsPDF(), pdf = new JsPDF({ unit: 'mm', format: 'a5' }), W = 148, H = 210, M = 16, brand = getStoredBranding();
  let y = 20;
  const text = (s: string, x: number, bold = false, right = false) => { pdf.setFont('helvetica', bold ? 'bold' : 'normal'); pdf.text(s, x, y, right ? { align: 'right' } : undefined); };
  const rule = () => { pdf.setDrawColor(210); pdf.line(M, y, W - M, y); };
  pdf.setTextColor(30); pdf.setFontSize(15); text('Bukti pembayaran komisi', M, true); y += 6;
  pdf.setFontSize(9); pdf.setTextColor(110);
  for (const line of pdf.splitTextToSize([brand.namaUsaha, ...brandLines(brand)].filter(Boolean).join(', '), W - M * 2)) { text(line, M); y += 4.5; }
  y += 2; rule(); y += 7; pdf.setFontSize(10); pdf.setTextColor(30);
  for (const [a, b] of [['Partner', name], ['Nomor', pay.id], ['Tanggal', dayText(pay.date)], ['Dibayar dari', /1102|rupiah/i.test(pay.account) ? KAS_TEXT.idr : KAS_TEXT.ntd]]) { text(a, M); text(b, M + 30, true); y += 6; }
  y += 3; text('Order', M, true); text('Komisi', W - M, true, true); y += 2.5; rule(); y += 6;
  for (const o of pay.orders) {
    if (y > H - 24) { pdf.addPage(); y = 20; }
    text(o.code, M); text(ntExact(o.cents).replace(/−/g, '-'), W - M, false, true); y += 6.5;
  }
  rule(); y += 8; pdf.setFontSize(12); text('Total', M, true); text(ntExact(pay.cents), W - M, true, true);
  pdf.save(`Bukti-Komisi-${name.replace(/[^\p{L}\p{N}]+/gu, '-')}-${pay.id}.pdf`);
}
