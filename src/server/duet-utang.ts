// Claude Duet: mencatat pinjaman dan membayar utang. Bentuknya sama dengan addLoan dan payDebts (src/lib/accounting-posting.ts), dan
// penjagaannya sama dengan MoneyWindow.tsx; pembagian ke beberapa utang dihitung lib/debts.ts. Dijaga oleh scripts/emulator/test-duet-kas.ts.
import { db } from './duet-data';
import { Timestamp } from './firestore-admin';
import { assertCash } from './duet-modal';
import { ACC_KAS, at, journalId, journalRef, keepDraft, line, money, paidLine, rateFor, readDay, readPaid, twinText, VIA, type Job, type Paid } from './duet-posting';
import { ledger } from './duet-read';
import type { Kas } from '../lib/bank-kas';
import { toLocalDateStr } from '../lib/date-utils';
import { allocate, loanDebt, poDebt, type Debt } from '../lib/debts';
import { ntExact, rpText } from '../lib/expense-list';

// Sama dengan UTANG dan AUTO_ACCOUNTS di accounting-posting.ts
export const UTANG = { code: '2100', name: 'Utang Usaha' };
const FX = { code: '4210', name: 'Laba/Rugi Selisih Kurs' };
export const LOAN_REF = 'loan_disbursement', PAY_REFS = ['loan_payment', 'purchase_order_payment'];

export interface LoanDraft extends Paid { jenis: 'pinjam'; tanggal: string; siapa: string; catatan: string }
type Want = Pick<Debt, 'id' | 'kind' | 'code' | 'who' | 'left' | 'leftIdr'>;
/** kurs = Rp per NT$ 1, juga diisi kalau utangnya Rupiah tetapi dibayar dari Kas NTD */
export interface PayDraft extends Paid { jenis: 'bayar'; tanggal: string; catatan: string; debts: Want[] }

const leftText = (d: Pick<Debt, 'left' | 'leftIdr'> & { cur?: Kas }) => (d.leftIdr ? rpText(d.leftIdr) : ntExact(d.left));
const label = (d: Pick<Debt, 'kind' | 'code' | 'who'>) => `${d.kind === 'loan' ? 'Pinjaman' : 'PO'} ${d.code} ke ${d.who}`;
export const debtRef = (d: Pick<Debt, 'id' | 'kind'>) => db().doc(`${d.kind === 'loan' ? 'loans' : 'purchaseOrders'}/${d.id}`);
export const readDebt = (kind: Debt['kind'], id: string, data: any): Debt => (kind === 'loan' ? loanDebt : poDebt)({ ...data, id });

export async function prepareDebt(a: any): Promise<string> {
  const today = toLocalDateStr(), siapa = String(a.siapa || '').trim().slice(0, 100), low = (v: any) => String(v || '').trim().toLowerCase();
  if (a.jenis !== 'pinjam' && a.jenis !== 'bayar') throw new Error('Jenis harus pinjam (uang pinjaman masuk) atau bayar (membayar utang). Tanyakan kalau tidak jelas.');
  const tanggal = await readDay(a.tanggal, today), catatan = String(a.catatan || '').trim().slice(0, 200), led = await ledger(today);
  if (a.jenis === 'pinjam') {
    if (!siapa) throw new Error('Sebutkan pinjaman dari siapa.');
    const who = led.debts.find((d) => d.kind === 'loan' && low(d.who) === low(siapa))?.who || siapa, paid = await readPaid(a, tanggal, today);
    const twins = led.debts.filter((d) => d.kind === 'loan' && d.day === tanggal && low(d.who) === low(who) && d.cur === paid.kas && (paid.kas === 'idr' ? d.totalIdr === paid.jumlah : d.total === paid.cents));
    return keepDraft<LoanDraft>({ jenis: 'pinjam', tanggal, siapa: who, catatan, ...paid }, [
      'Masuk ke: Utang, pinjaman baru', `Tanggal: ${tanggal}`, `Dari: ${who}`, paidLine(paid), `Masuk ke kas: ${ACC_KAS[paid.kas].name}`, `Catatan: ${catatan || '(kosong)'}`, 'Akibatnya: kas dan utang bertambah, laba dan modal tidak berubah.', ...twinText(twins.map((d) => `${d.day} ${label(d)}`)),
    ]);
  }
  const code = low(a.kode), open = led.debts.filter((d) => d.open);
  let debts = code ? open.filter((d) => low(d.code) === code) : open.filter((d) => low(d.who) === low(siapa));
  if (!code && !siapa) throw new Error(`Sebutkan utang ke siapa atau kodenya. Yang belum lunas: ${open.slice(0, 20).map((d) => `${d.code} ${d.who} sisa ${leftText(d)}`).join('; ') || 'tidak ada'}.`);
  if (!debts.length) throw new Error(`Tidak ada utang "${code ? a.kode : siapa}" yang belum lunas. Yang belum lunas: ${open.slice(0, 20).map((d) => `${d.code} ${d.who} sisa ${leftText(d)}`).join('; ') || 'tidak ada'}.`);
  if (code && debts.length > 1) throw new Error(`Ada ${debts.length} utang berkode "${a.kode}". Catat yang ini di ERP.`);
  const both = new Set(debts.map((d) => d.cur)).size > 1, kasWant: Kas = a.mata_uang === 'IDR' ? 'idr' : 'ntd';
  // Seperti layar ERP: utang NT$ dan Rupiah tidak dicampur dalam satu pembayaran
  if (both) debts = debts.filter((d) => d.cur === kasWant);
  let paid = await readPaid(a, tanggal, today);
  if (paid.kas === 'ntd' && debts.some((d) => d.cur === 'idr')) {
    const kurs = a.kurs === undefined ? await rateFor(tanggal, today) : Number(a.kurs);
    if (!(kurs >= 100 && kurs <= 2000)) throw new Error('Kurs tidak wajar. Isi Rp per NT$ 1, misalnya 520.');
    paid = { ...paid, kurs };
  }
  const plan = allocate(debts, { kas: paid.kas, amount: paid.jumlah, rate: paid.kurs }), early = plan.parts.find((p) => p.debt.day > tanggal);
  if (plan.over > 0) throw new Error(`Lebih ${money(paid.kas, paid.kas === 'idr' ? plan.over : plan.over / 100)} dari sisa utangnya. Tanyakan jumlah yang benar.`);
  if (!plan.parts.length) throw new Error('Jumlahnya terlalu kecil.');
  if (early) throw new Error(`Tanggal bayar lebih awal dari tanggal utangnya (${early.debt.code || early.debt.who}, ${early.debt.day}).`);
  await assertCash(paid, today);
  const cash = Math.round(paid.jumlah * (paid.kas === 'idr' ? 1 : 100)), twins = debts.flatMap((d) => d.pays.filter((p) => p.day === tanggal && p.kas === paid.kas && p.cash === cash).map((p) => `${p.day} ${label(d)} ${money(p.kas, paid.jumlah)}`));
  return keepDraft<PayDraft>({ jenis: 'bayar', tanggal, catatan, debts: plan.parts.map(({ debt: { id, kind, code: c, who, left, leftIdr } }) => ({ id, kind, code: c, who, left, leftIdr })), ...paid }, [
    'Masuk ke: Utang, pembayaran', `Tanggal: ${tanggal}`, paidLine(paid), `Dibayar dari: ${ACC_KAS[paid.kas].name}`, ...(paid.kas === 'ntd' && paid.kurs ? [`Kurs: Rp ${paid.kurs.toLocaleString('en-US')} per NT$ 1`] : []),
    ...plan.parts.map((p) => `${label(p.debt)} (${p.debt.day}): sisa ${leftText(p.debt)}, dibayar ${p.cutIdr ? rpText(p.cutIdr) : ntExact(p.cut)}, ${p.done ? 'LUNAS' : `tersisa ${p.debt.cur === 'idr' ? rpText(p.debt.leftIdr - p.cutIdr) : ntExact(p.debt.left - p.cut)}`}`),
    `Catatan: ${catatan || '(kosong)'}`, ...(plan.fx ? [`${plan.fx > 0 ? 'Laba' : 'Rugi'} selisih kurs ${ntExact(Math.abs(plan.fx))} masuk Laba Rugi.`] : []),
    ...(both ? [`PERHATIAN: masih ada utang ${kasWant === 'idr' ? 'NT$' : 'Rupiah'} ke ${siapa} yang tidak ikut dibayar di sini.`] : []), ...twinText(twins),
  ]);
}

export async function loanJob(d: LoanDraft): Promise<Job> {
  const ymd = d.tanggal.slice(2).replace(/-/g, ''), prefix = `PY${ymd}`, idr = d.kas === 'idr' ? d.jumlah : 0, cash = ACC_KAS[d.kas], ref = db().collection('loans').doc(), counter = db().doc(`counters/PINJAMAN_${ymd}`);
  // Pinjaman lama bernomor tanpa counter, jadi nomor terbesar yang sudah ada ikut dilihat
  const used = Math.max(0, ...(await db().collection('loans').where('loanCode', '>=', prefix).where('loanCode', '<=', `${prefix}\uf8ff`).get()).docs.map((x) => parseInt(String(x.data().loanCode).slice(prefix.length), 10) || 0));
  const n = await db().runTransaction(async (tx) => { const next = Math.max(used, (await tx.get(counter)).data()?.value || 0) + 1; tx.set(counter, { value: next }); return next; });
  const loanCode = `${prefix}${String(n).padStart(3, '0')}`, id = await journalId(d.tanggal);
  return {
    days: [d.tanggal], journals: [id], accounts: [UTANG.code, cash.code], text: `Pinjaman ${loanCode} dari ${d.siapa}, ${money(d.kas, d.jumlah)}, ${d.tanggal}. Jurnal ${id}. Kalau salah, batalkan dengan siapkan_batal.`,
    log: { entityType: 'UTANG', entityId: ref.id, code: loanCode, details: `Pinjaman dari ${d.siapa} ${money(d.kas, d.jumlah)}` },
    run: async (tx) => (now) => {
      tx.set(ref, {
        id: ref.id, loanCode, creditorName: d.siapa, amountNTD: d.cents, amountIDR: idr, currency: idr ? 'IDR' : 'NTD', exchangeRate: idr ? d.kurs : 1, cashAccount: cash.code, amountPaid: 0, amountPaidIDR: 0, paymentStatus: 'unpaid',
        loanDate: d.tanggal, dueDate: '', notes: d.catatan, journalId: id, isLoan: true, createdAt: now, createdVia: VIA,
      });
      tx.set(journalRef(id), { id, date: at(d.tanggal), description: `Penerimaan Pinjaman ${loanCode} dari ${d.siapa}`, refType: LOAN_REF, refId: ref.id, isAuto: true, createdAt: now, createdVia: VIA, lines: [line(cash, 'debit', d.cents, idr), line(UTANG, 'credit', d.cents, idr)] });
    },
  };
}
export async function payDebtJob(d: PayDraft): Promise<Job> {
  await assertCash(d, toLocalDateStr());
  const refs = d.debts.map(debtRef), cash = ACC_KAS[d.kas], ids: string[] = [], who = `${d.debts.length === 1 ? `utang ${d.debts[0].code}` : `${d.debts.length} utang`} ke ${d.debts[0].who}`;
  for (const _ of d.debts) ids.push(await journalId(d.tanggal));
  return {
    days: [d.tanggal], journals: ids, accounts: [UTANG.code, cash.code, ...(d.kurs ? [FX.code] : [])], text: `bayar ${who}, ${money(d.kas, d.jumlah)}, ${d.tanggal}. Jurnal ${ids.join(', ')}. Kalau salah, batalkan dengan siapkan_batal.`,
    log: { entityType: 'UTANG', entityId: d.debts[0].id, ...(d.debts.length === 1 ? { code: d.debts[0].code } : {}), details: `Bayar ${who} ${money(d.kas, d.jumlah)}` },
    run: async (tx) => {
      const CHANGED = 'Sisa utangnya berubah sejak draft dibuat. Buat draftnya lagi.', snaps = await tx.getAll(...refs);
      if (snaps.some((s) => !s.exists)) throw new Error(CHANGED);
      const fresh = snaps.map((s, i) => readDebt(d.debts[i].kind, s.id, s.data()));
      if (fresh.some((x, i) => x.left !== d.debts[i].left || x.leftIdr !== d.debts[i].leftIdr)) throw new Error(CHANGED);
      const plan = allocate(fresh, { kas: d.kas, amount: d.jumlah, rate: d.kurs });
      if (plan.over > 0 || plan.parts.length !== fresh.length) throw new Error(CHANGED);
      return (now) => plan.parts.forEach((p, i) => {
        const { debt } = p, fx = p.cut - p.cashCents;
        tx.update(refs[i], { amountPaid: debt.paid + p.cut, ...(debt.cur === 'idr' ? { amountPaidIDR: debt.paidIdr + p.cutIdr } : {}), paymentStatus: p.done ? 'paid' : 'partial', ...(debt.kind === 'po' ? { isUnpaid: !p.done } : {}), updatedAt: now });
        tx.set(journalRef(ids[i]), {
          id: ids[i], date: at(d.tanggal), refType: PAY_REFS[debt.kind === 'loan' ? 0 : 1], refId: debt.id, isAuto: true, createdAt: now, createdVia: VIA,
          description: `${debt.kind === 'loan' ? 'Pelunasan Pinjaman' : 'Pelunasan Utang PO'} ${debt.code} - ${debt.who}${d.catatan ? ` — ${d.catatan}` : ''}`,
          lines: [line(UTANG, 'debit', p.cut, p.cutIdr), line(cash, 'credit', p.cashCents, d.kas === 'idr' ? p.cash : 0), ...(fx ? [line(FX, fx > 0 ? 'credit' : 'debit', Math.abs(fx))] : [])],
        });
      });
    },
  };
}
/** Isi dokumen utang sesudah satu pembayaran dibatalkan, sama dengan cancelDebtPay */
export const unpayFields = (kind: Debt['kind'], id: string, data: any, journal: any, now: Timestamp) => {
  const d = readDebt(kind, id, data), cut = (journal.lines || []).filter((l: any) => l.accountCode === UTANG.code), sum = (f: string, g: string) => cut.reduce((n: number, l: any) => n + (Number(l[f]) || 0) - (Number(l[g]) || 0), 0);
  const cents = sum('debit', 'credit'), idr = d.cur === 'idr' ? sum('originalDebitIDR', 'originalCreditIDR') || Math.round((d.totalIdr * cents) / d.total) : 0, paid = Math.max(0, d.paid - cents);
  return { amountPaid: paid, ...(d.cur === 'idr' ? { amountPaidIDR: paid ? Math.max(0, d.paidIdr - idr) : 0 } : {}), paymentStatus: paid ? 'partial' : 'unpaid', ...(kind === 'po' ? { isUnpaid: true } : {}), updatedAt: now };
};
