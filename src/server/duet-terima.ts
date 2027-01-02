// Claude Duet: menerima transfer dari pembeli. Hitungannya dari lib/transfer-income.ts (sama dengan layar Penerimaan Transfer), dan
// bentuk dokumennya sama dengan receiveTransfers (src/lib/transfer-posting.ts). Dijaga oleh scripts/emulator/test-duet-kas.ts.
import { all, db } from './duet-data';
import { Timestamp } from './firestore-admin';
import { ACC, ACC_KAS, journalId, journalRef, keepDraft, plain, rateFor, readDay, readKas, tooFine, VIA, type Job } from './duet-posting';
import type { Kas } from '../lib/bank-kas';
import { toLocalDateStr } from '../lib/date-utils';
import { ntExact, rpText } from '../lib/expense-list';
import { agreedRp, fromSalesOrder, isBalanced, isOwing, leftOf, PAY_REF, planReceive, receiveLines, ROUNDING, statusText, type Cash, type ReceivePlan, type TransferOrder } from '../lib/transfer-income';
import type { SalesOrder } from '../types';

const MAX_ORDERS = 50;
interface Row { id: string; code: string; name: string; paid: number; total: number; status: string; plan: ReceivePlan }
export interface ReceiveDraft { jenis: 'terima'; tanggal: string; kas: Kas; kurs: number; catatan: string; rows: Row[] }
const cashCode = (kas: Kas) => ACC_KAS[kas].code as Cash;
const inText = (kas: Kas, p: ReceivePlan) => (kas === 'idr' ? `${rpText(p.rp)} (${ntExact(p.cashCents)})` : ntExact(p.cashCents));
/** Status bayar order sesudah uang masuknya berubah, sama dengan payFields di transfer-posting.ts */
export const payFields = (paid: number, total: number, now: Timestamp) => {
  const done = paid >= total - ROUNDING;
  return { amountPaid: Math.max(0, paid), paymentStatus: done ? 'paid' : paid > 0 ? 'partial' : 'unpaid', isUnpaid: !done, updatedAt: now };
};
const whyNot = (t: TransferOrder): string => (t.status === 'completed' ? 'sudah Selesai; pelunasannya diterima di menu Piutang Usaha' : t.status === 'cancelled' || t.status === 'returned' ? `sudah ${statusText(t)}` : !t.billed ? 'bukan order transfer' : 'sudah lunas');

export async function prepareReceive(a: any): Promise<string> {
  const today = toLocalDateStr(), wanted: any[] = Array.isArray(a.order) ? a.order : [], kas = readKas(a.masuk_ke), catatan = String(a.catatan || '').trim().slice(0, 200);
  if (!wanted.length) throw new Error('Sebutkan kode order dan uang yang masuk.');
  if (wanted.length > MAX_ORDERS) throw new Error(`Paling banyak ${MAX_ORDERS} order sekali catat.`);
  // Layar ERP memakai kurs hari ini, bukan kurs tanggal uangnya masuk
  const tanggal = await readDay(a.tanggal, today), kurs = kas === 'ntd' ? 0 : a.kurs === undefined ? await rateFor(today, today) : Number(a.kurs), orders = (await all('salesOrders') as SalesOrder[]).map(fromSalesOrder), rows: Row[] = [], lines: string[] = [];
  if (kas === 'idr' && !(kurs >= 100 && kurs <= 2000)) throw new Error('Kurs tidak wajar. Isi Rp per NT$ 1, misalnya 520.');
  for (const w of wanted) {
    const code = String(w?.kode || ''), hit = code ? orders.filter((t) => plain(t.code) === plain(code)) : [];
    if (!hit.length) throw new Error(`Order "${code}" tidak ditemukan. Cari kodenya dengan lihat_erp bagian transfer.`);
    if (hit.length > 1) throw new Error(`Ada ${hit.length} order berkode "${code}". Catat yang ini di ERP.`);
    const [t] = hit, left = leftOf(t), n = w.jumlah;
    if (!isOwing(t)) throw new Error(`Order ${t.code} ${whyNot(t)}, jadi tidak bisa menerima transfer di sini.`);
    if (rows.some((r) => r.id === t.id)) throw new Error(`Order "${code}" ditulis dua kali.`);
    if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0) throw new Error(`Berapa uang yang masuk untuk ${t.code}? Sisa tagihannya ${ntExact(left)}. Tanyakan, jangan menebak.`);
    if (tooFine(n, kas === 'idr' ? 1 : 100)) throw new Error(kas === 'idr' ? 'Rupiah harus angka bulat.' : 'NT$ paling banyak dua angka di belakang koma.');
    const plan = planReceive({ left, cash: cashCode(kas), value: n, rate: kurs, mode: w.anggap_lunas === true ? 'beban' : 'tagih', agreed: agreedRp(t) });
    if (!(plan.cashCents > 0)) throw new Error('Jumlahnya terlalu kecil.');
    rows.push({ id: t.id, code: t.code, name: t.name, paid: t.paid, total: t.total, status: t.status, plan });
    const gap = ntExact(Math.abs(plan.gap));
    lines.push(`${t.code}, ${t.name}, sisa ${ntExact(left)}${t.paid ? ` (sudah masuk ${ntExact(t.paid)})` : ''}: masuk ${inText(kas, plan)}. ${plan.leftAfter ? `MASIH KURANG ${ntExact(plan.leftAfter)}, tetap ditagih.` : t.dp ? `LUNAS untuk transfer di mukanya, sisa ${ntExact(t.cod)} dibayar COD.` : 'LUNAS.'}${
      plan.kind === 'lebih' ? ` PERINGATAN: lebih ${gap} dari tagihan, dicatat ke Beban Lain-lain sebagai pengurang. Tanyakan apakah jumlahnya benar.` : plan.kind === 'kurang' && plan.gap ? ` Kurangnya ${gap} dicatat ke Beban Lain-lain.` : plan.gap ? ` Selisih pembulatan ${gap} ke Beban Lain-lain.` : ''}`);
  }
  const total = rows.reduce((n, r) => n + (kas === 'idr' ? r.plan.rp : r.plan.cashCents), 0);
  return keepDraft<ReceiveDraft>({ jenis: 'terima', tanggal, kas, kurs, catatan, rows }, [
    'Masuk ke: Penerimaan Transfer', `Tanggal uang masuk: ${tanggal}`, `Masuk ke kas: ${ACC_KAS[kas].name}`, ...(kurs ? [`Kurs: Rp ${kurs.toLocaleString('en-US')} per NT$ 1`] : []), ...lines, `Total ${rows.length} order: ${kas === 'idr' ? rpText(total) : ntExact(total)}`, `Catatan: ${catatan || '(kosong)'}`,
  ]);
}

export async function receiveJob(d: ReceiveDraft): Promise<Job> {
  const cash = cashCode(d.kas), date = Timestamp.fromDate(new Date(d.tanggal)), refs = d.rows.map((r) => db().doc(`salesOrders/${r.id}`)), flows = d.rows.map(() => db().collection('cashFlow').doc()), ids: string[] = [], all_ = d.rows.map((r) => receiveLines(r.plan, cash));
  if (all_.some((l) => !isBalanced(l))) throw new Error('Jurnalnya tidak seimbang, tidak dicatat.');
  for (const _ of d.rows) ids.push(await journalId(d.tanggal));
  const total = d.rows.reduce((n, r) => n + (d.kas === 'idr' ? r.plan.rp : r.plan.cashCents), 0);
  return {
    days: [d.tanggal], journals: ids, accounts: ['2110', cash, ...(d.rows.some((r) => r.plan.gap) ? [ACC.beban.code] : [])],
    text: `transfer ${d.rows.map((r) => `${r.code}${r.plan.leftAfter ? `, masih kurang ${ntExact(r.plan.leftAfter)}` : ', lunas'}`).join('; ')}. Total ${d.kas === 'idr' ? rpText(total) : ntExact(total)}, ${d.tanggal}. Jurnal ${ids.join(', ')}. Kalau salah, batalkan dengan siapkan_batal.`,
    log: d.rows.map((r, i) => ({ entityType: 'BANK_KAS', entityId: r.id, code: r.code, details: `Transfer diterima · ${r.name}${r.plan.gap ? ` · selisih ${ntExact(Math.abs(r.plan.gap))} ke Beban Lain-lain` : ''} (${ids[i]})`, after: d.kas === 'idr' ? rpText(r.plan.rp) : ntExact(r.plan.cashCents) })),
    run: async (tx) => {
      const snaps = await tx.getAll(...refs);
      snaps.forEach((s, i) => {
        const o = s.data(), r = d.rows[i], t = o && fromSalesOrder({ ...o, id: s.id } as SalesOrder);
        if (!t || t.paid !== r.paid || t.total !== r.total || !isOwing(t)) throw new Error(`Order ${r.code} berubah sejak draft dibuat. Buat draftnya lagi.`);
      });
      return (now) => d.rows.forEach((r, i) => {
        const description = `${r.code} - Pendapatan Diterima di Muka${r.plan.leftAfter > 0 ? ' (Sebagian)' : r.paid > 0 ? ' (Sisa)' : ''}`;
        tx.set(journalRef(ids[i]), { id: ids[i], date, description, refType: PAY_REF, refId: r.id, isAuto: true, createdAt: now, createdVia: VIA, lines: all_[i], ...(d.kas === 'idr' ? { exchangeRate: d.kurs } : {}), ...(d.catatan ? { transferNote: d.catatan } : {}) });
        tx.set(flows[i], { id: flows[i].id, date, ledger: d.kas === 'idr' ? 'IDR' : 'NTD', direction: 'inflow', amount: d.kas === 'idr' ? r.plan.rp : r.plan.cashCents, notes: description, category: 'operating', accountCode: cash, refId: r.id, journalId: ids[i] });
        tx.update(refs[i], payFields(r.paid + r.plan.credited, snaps[i].data()?.totalPrice || 0, now));
      });
    },
  };
}
