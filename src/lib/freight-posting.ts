// Simpan Freight In beserta jurnalnya: catat, ubah, jurnalkan ke modal buku, jurnal ulang, batalkan, lepas PO, hapus.
// Hitungan pembagiannya ada di freight-list.ts.
import { Timestamp, collection, doc, getDoc, getDocs, query, runTransaction, where, writeBatch } from 'firebase/firestore';
import { db } from './firebase';
import { FALLBACK_NTD_PER_IDR } from './exchangeRateConstants';
import { capitalPlan, cleanCode, findJournal, freightCents, nextDocNo, redoPlan, rescalePlan, type CapitalPlan } from './freight-list';
import { getNextJournalId } from './journalUtils';
import { formatPeriodName, getYearMonth, isPeriodClosed } from './period-closing-utils';
import { freightBookAllocations, stockOfFreight } from './perpetual-inventory';
import { freightCodes } from './purchase-list';

export interface FreightInput { code: string; date: string; kg: number; cost: number }

const freightRef = (id: string) => doc(db, 'freightIn', id);
const journalRef = (id: string) => doc(db, 'journalEntries', id);
const noon = (day: string) => new Date(`${day}T12:00:00`);

/** Jurnal di bulan yang sudah ditutup tidak boleh dibuat, diubah, atau dihapus. */
const assertOpen = async (...dates: any[]) => {
  const closed = (await getDocs(query(collection(db, 'periodClosings'), where('status', '==', 'Ditutup')))).docs.map((d) => d.id);
  const hit = dates.find((d) => d && isPeriodClosed(d, closed));
  if (hit) throw new Error(`Periode ${formatPeriodName(getYearMonth(hit))} sudah ditutup, jadi jurnalnya tidak bisa diubah.`);
};
const dateOfJournal = async (id?: string) => (id ? (await getDoc(journalRef(id))).data()?.date : undefined);

/** NTD per 1 Rupiah dari kurs terakhir yang diambil aplikasi */
export const freightRate = (): number => {
  try {
    const rate = JSON.parse(localStorage.getItem('last_fetched_rates') || 'null')?.IDR;
    return typeof rate === 'number' && rate > 0 ? rate : FALLBACK_NTD_PER_IDR;
  } catch { return FALLBACK_NTD_PER_IDR; }
};

const check = (v: FreightInput) => {
  const code = cleanCode(v.code);
  if (!code) throw new Error('Nomor Freight-In belum diisi.');
  if (code.includes('/')) throw new Error('Nomor Freight-In tidak boleh memakai garis miring.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v.date)) throw new Error('Tanggal bayar belum diisi.');
  if (!(v.kg > 0)) throw new Error('Berat harus lebih dari 0 kg.');
  if (!(v.cost >= 0)) throw new Error('Total biaya belum diisi.');
  return code;
};
const payLines = (cents: number, idr: number) => [
  { account: 'Freight-in Dalam Kapitalisasi', accountCode: '1120', debit: cents, credit: 0, originalCurrency: 'IDR', originalDebitIDR: idr, originalCreditIDR: 0 },
  { account: 'Cash: Rupiah', accountCode: '1102', debit: 0, credit: cents, originalCurrency: 'IDR', originalDebitIDR: 0, originalCreditIDR: idr },
];

export async function createFreight(v: FreightInput, list: any[]): Promise<string> {
  const code = check(v), day = noon(v.date), date = Timestamp.fromDate(day), rate = freightRate();
  await assertOpen(day);
  if ((await getDoc(freightRef(code))).exists()) throw new Error(`Nomor ${code} sudah tercatat.`);
  const docNo = nextDocNo(list, day.getTime()), ntd = v.cost * rate;
  // Nomor jurnal HARUS lewat generator bersama: penghitungnya naik di dalam transaksi, jadi aman dari dua user sekaligus.
  const journalId = await getNextJournalId(day.toISOString());
  await runTransaction(db, async (tx) => {
    if ((await tx.get(freightRef(code))).exists()) throw new Error(`Nomor ${code} sudah tercatat.`);
    if ((await tx.get(journalRef(journalId))).exists()) throw new Error(`Nomor jurnal ${journalId} sudah dipakai. Coba simpan lagi.`);
    tx.set(freightRef(code), {
      id: code, freightCode: code, ratePerKg: v.cost / v.kg, totalKg: v.kg, exchangeRate: rate, docNo,
      // createdAt = tanggal bayar yang dipilih (bisa mundur), inputAt = waktu mencatat; dipakai mengurutkan daftar
      createdAt: date, inputAt: Timestamp.now(), status: 'sudah_dijurnal', totalHargaPengiriman: v.cost, totalHargaPengirimanNTD: ntd, sudahDijurnal: true, journalId,
    });
    tx.set(journalRef(journalId), {
      id: journalId, date, description: `${docNo} - Pembayaran Freight-in`, refType: 'System', refId: code, freightCode: code, createdAt: Timestamp.now(),
      lines: payLines(Math.round(ntd * 100), Math.round(v.cost)),
    });
  });
  return code;
}

/** Jurnal bayar ikut diubah. Kalau sudah dijurnalkan, jurnal modalnya dibagi ulang dengan nominal baru. */
export async function editFreight(rec: any, v: FreightInput, purchaseOrders: any[], journals: any[]): Promise<string> {
  const code = check(v), old = rec.freightCode as string, moved = code !== rec.id || code !== old;
  const date = Timestamp.fromDate(noon(v.date)), ntd = v.cost * (rec.exchangeRate || FALLBACK_NTD_PER_IDR), cents = Math.round(ntd * 100);
  const payId = findJournal(rec, journals, 'pembayaran')?.id || rec.journalId, capId = findJournal(rec, journals, 'kapitalisasi')?.id || rec.capitalizationJournalId;
  await assertOpen(date, await dateOfJournal(payId), await dateOfJournal(capId));
  const others = moved ? journals.filter((j) => (j.freightCode === old || j.refId === old) && j.id !== payId && j.id !== capId) : [];
  const linked = moved ? purchaseOrders.filter((po) => freightCodes(po).includes(cleanCode(old))) : [];

  await runTransaction(db, async (tx) => {
    if (moved && (await tx.get(freightRef(code))).exists()) throw new Error(`Nomor ${code} sudah tercatat.`);
    const snap = await tx.get(freightRef(rec.id));
    if (!snap.exists()) throw new Error(`Freight-In ${old} tidak ditemukan.`);
    const pay = payId ? await tx.get(journalRef(payId)) : null, cap = capId ? await tx.get(journalRef(capId)) : null;
    const poSnaps = await Promise.all(linked.map((po) => tx.get(doc(db, 'purchaseOrders', po.id))));

    const next = {
      ...snap.data(), id: code, freightCode: code, ratePerKg: v.cost / v.kg, totalKg: v.kg, totalHargaPengiriman: v.cost, totalHargaPengirimanNTD: ntd, createdAt: date,
      journalId: payId || '', capitalizationJournalId: capId || '',
    };
    if (moved) { tx.set(freightRef(code), next); tx.delete(freightRef(rec.id)); } else tx.update(freightRef(code), next);

    for (const poSnap of poSnaps) {
      if (!poSnap.exists()) continue;
      const po = poSnap.data(), codes = freightCodes(po).map((c) => (c === cleanCode(old) ? code : c));
      tx.update(poSnap.ref, {
        kodeEkspedisi: codes[0] || code, freightCodes: codes,
        receipts: (po.receipts || []).map((r: any) => (cleanCode(r.kodeEkspedisi) === cleanCode(old) ? { ...r, kodeEkspedisi: code } : r)),
      });
    }
    if (pay?.exists()) {
      tx.update(pay.ref, { date, refId: code, freightCode: code, description: `${snap.data().docNo || rec.docNo || 'FI'} - Pembayaran Freight-in`, lines: payLines(cents, Math.round(v.cost)) });
    }
    if (cap?.exists()) {
      const allocs = cap.data().freightAllocations, plan = Array.isArray(allocs) && allocs.length ? rescalePlan(allocs, cents) : null;
      tx.update(cap.ref, {
        date, refId: code, freightCode: code, description: `${code} - Kapitalisasi Freight-in`,
        lines: plan ? plan.lines : [
          { account: 'Inventory On Hand', accountCode: '1201', debit: cents, credit: 0 },
          { account: 'Freight-in Dalam Kapitalisasi', accountCode: '1120', debit: 0, credit: cents },
        ],
        ...(plan ? { freightAllocations: plan.split } : {}),
      });
    }
    for (const j of others) tx.update(journalRef(j.id), { freightCode: code, refId: j.refId === old ? code : j.refId, ...(j.description ? { description: String(j.description).split(old).join(code) } : {}) });
  });
  return code;
}

/** Stok di gudang per buku. Yang sudah dikemas tapi belum dikirim ikut dihitung: HPP-nya baru dikunci saat dikirim. */
const packedByBook = async () => {
  const map = new Map<string, number>();
  (await getDocs(query(collection(db, 'salesOrders'), where('status', '==', 'packed')))).forEach((d) => {
    for (const it of d.data().items || []) if (it.bookId) map.set(it.bookId, (map.get(it.bookId) || 0) + (it.qty || 0));
  });
  return map;
};
const allocsOf = (rec: any, purchaseOrders: any[]) => {
  const cents = freightCents(rec);
  if (cents <= 0) throw new Error('Total biayanya masih 0. Isi dulu lewat Ubah.');
  const allocs = freightBookAllocations(rec, purchaseOrders, cents);
  if (!allocs.length) throw new Error(`Belum ada buku yang diterima dengan kode ${rec.freightCode}. Terima barangnya dulu di Purchase Orders.`);
  return { cents, allocs };
};
const planFrom = async (rec: any, purchaseOrders: any[], redo: boolean, packed: Map<string, number>, read: (ref: any) => Promise<any>): Promise<CapitalPlan> => {
  const { cents, allocs } = allocsOf(rec, purchaseOrders);
  const old = redo ? (await read(journalRef(rec.capitalizationJournalId))).data()?.freightAllocations : null;
  if (redo && !Array.isArray(old)) throw new Error('Jurnal lamanya tidak ditemukan atau tidak punya rincian per buku.');
  const onHand = new Map<string, number>();
  for (const a of allocs) {
    const stock = ((await read(doc(db, 'inventory', a.bookId))).data()?.endingStock || 0) + (packed.get(a.bookId) || 0);
    onHand.set(a.bookId, stockOfFreight(rec.freightCode, a.bookId, stock, purchaseOrders));
  }
  return redo ? redoPlan(allocs, old, onHand, cents) : capitalPlan(allocs, onHand, cents);
};

/** Isi jurnal yang akan dibuat, untuk ditunjukkan sebelum disimpan */
export const previewCapital = async (rec: any, purchaseOrders: any[], redo: boolean): Promise<CapitalPlan> => planFrom(rec, purchaseOrders, redo, await packedByBook(), getDoc);

/** Biaya freight masuk modal buku. `redo` = jurnal lama diganti jurnal baru dalam satu langkah. Keduanya bertanggal hari ini. */
export async function postCapital(rec: any, purchaseOrders: any[], redo: boolean): Promise<string> {
  allocsOf(rec, purchaseOrders);
  await assertOpen(new Date(), redo && (await dateOfJournal(rec.capitalizationJournalId)));
  const packed = await packedByBook(), journalId = await getNextJournalId(new Date().toISOString());
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(freightRef(rec.id)), data = snap.data();
    if (!data) throw new Error('Freight-In ini tidak ditemukan.');
    // Klik ganda atau dua user: tanpa cek ini terbentuk dua jurnal modal dan yang pertama jadi yatim
    if (!redo && data.isCapitalized) throw new Error(`${rec.freightCode} sudah dijurnal.`);
    if (redo && data.capitalizationJournalId !== rec.capitalizationJournalId) throw new Error(`Jurnal ${rec.freightCode} baru saja berubah. Buka lagi lalu ulangi.`);
    if ((await tx.get(journalRef(journalId))).exists()) throw new Error(`Nomor jurnal ${journalId} sudah dipakai. Coba lagi.`);
    const plan = await planFrom({ ...rec, ...data }, purchaseOrders, redo, packed, (ref) => tx.get(ref));

    if (redo) tx.delete(journalRef(rec.capitalizationJournalId));
    tx.update(freightRef(rec.id), { isCapitalized: true, capitalizationJournalId: journalId });
    tx.set(journalRef(journalId), {
      id: journalId, date: Timestamp.now(), description: `${rec.freightCode} - Kapitalisasi Freight-in`, refType: 'System', refId: rec.freightCode, freightCode: rec.freightCode,
      createdAt: Timestamp.now(), freightAllocations: plan.split, lines: plan.lines,
    });
  });
  return journalId;
}

export async function cancelCapital(rec: any): Promise<void> {
  const id = rec.capitalizationJournalId;
  if (!id) throw new Error('Nomor jurnal modalnya tidak tersimpan di Freight-In ini.');
  await assertOpen(await dateOfJournal(id));
  await runTransaction(db, async (tx) => {
    const data = (await tx.get(freightRef(rec.id))).data();
    if (!data) throw new Error('Freight-In ini tidak ditemukan.');
    if (data.capitalizationJournalId !== id) throw new Error('Jurnalnya baru saja berubah. Buka lagi lalu ulangi.');
    tx.update(freightRef(rec.id), { isCapitalized: false, capitalizationJournalId: '' });
    tx.delete(journalRef(id));
  });
}

/** Lepas satu PO dari kode ini. Jurnal modalnya ikut dibatalkan, karena pembagiannya sudah tidak berlaku. */
export async function unlinkPo(rec: any, poId: string): Promise<void> {
  const code = cleanCode(rec.freightCode), safe = code.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');
  await assertOpen(await dateOfJournal(rec.isCapitalized ? rec.capitalizationJournalId : ''));
  const poRef = doc(db, 'purchaseOrders', poId), po = (await getDoc(poRef)).data();
  if (!po) throw new Error('PO ini tidak ditemukan.');
  const receipts = (po.receipts || []).map((r: any) => {
    const { kodeEkspedisi, ...rest } = r;
    return {
      ...rest, ...(kodeEkspedisi !== undefined && cleanCode(kodeEkspedisi) !== code ? { kodeEkspedisi } : {}),
      ...(r.notes ? { notes: String(r.notes).replace(new RegExp(`\\[(?:Nomor|Kode)\\s+(?:Freight-in|Ekspedisi):\\s*${safe}\\]|\\.?\\s*(?:Freight-in|Resi|Kode\\s+Ekspedisi):\\s*${safe}(?![\\w-])`, 'gi'), '').trim() } : {}),
    };
  });
  const batch = writeBatch(db);
  batch.update(poRef, { kodeEkspedisi: '', receipts, updatedAt: Timestamp.now() });
  const data = (await getDoc(freightRef(rec.id))).data();
  if (data?.isCapitalized) {
    batch.update(freightRef(rec.id), { isCapitalized: false, capitalizationJournalId: '' });
    if (data.capitalizationJournalId) batch.delete(journalRef(data.capitalizationJournalId));
  }
  await batch.commit();
}

/** Hapus freight beserta jurnalnya. Hanya untuk yang tidak dipakai PO. */
export async function deleteFreight(rec: any): Promise<void> {
  await assertOpen(await dateOfJournal(rec.journalId), await dateOfJournal(rec.capitalizationJournalId));
  const batch = writeBatch(db);
  batch.delete(freightRef(rec.id));
  for (const id of new Set([`JU-FR-${rec.id}-payment`, `JU-FR-${rec.id}-capitalize`, rec.journalId, rec.capitalizationJournalId])) if (id) batch.delete(journalRef(id));
  await batch.commit();
}
