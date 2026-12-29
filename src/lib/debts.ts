// Utang: pinjaman dan PO yang belum dibayar, masing-masing dalam mata uang aslinya, dan pembagian satu pembayaran ke beberapa utang.
// Tidak menyentuh Firestore. `cents` = sen NT$, `idr` = Rupiah utuh.
import type { Kas } from './bank-kas';
import { dateOf } from './bank-kas';
import { isPemilik, type Books } from './accounting';

export interface DebtPay { journalId: string; day: string; /** Pengurang utang di buku */ cents: number; /** Pengurang utang Rupiah */ idr: number; kas: Kas; /** Uang yang keluar, dalam mata uang kasnya */ cash: number }
export interface Debt {
  id: string; kind: 'loan' | 'po'; code: string; who: string; owner: boolean; day: string; note: string; due: string; journalId: string;
  cur: Kas;
  total: number; paid: number; left: number;
  /** Hanya untuk utang Rupiah */
  totalIdr: number; paidIdr: number; leftIdr: number;
  /** Rp per NT$ 1 waktu dipinjam */
  rate: number;
  open: boolean;
  pays: DebtPay[];
}

const make = (x: Pick<Debt, 'id' | 'kind' | 'code' | 'who' | 'day' | 'note' | 'due' | 'journalId'>, total: number, paid: number, totalIdr: number, storedIdr: any, settled: boolean): Debt => {
  const left = settled ? 0 : Math.max(0, total - paid), cur: Kas = totalIdr > 0 && total > 0 ? 'idr' : 'ntd';
  // Pinjaman lama belum menyimpan Rupiah yang sudah dibayar: dihitung sebanding. Simpanan yang jauh meleset berarti pernah diubah versi lama.
  const guess = cur === 'idr' ? Math.round((totalIdr * paid) / total) : 0, kept = typeof storedIdr === 'number' && Math.abs(storedIdr - guess) <= 100 ? storedIdr : guess, paidIdr = settled ? totalIdr : Math.min(totalIdr, kept);
  return { ...x, owner: x.kind === 'loan' && isPemilik(x.who), cur, total, paid, left, totalIdr: cur === 'idr' ? totalIdr : 0, paidIdr: cur === 'idr' ? paidIdr : 0, leftIdr: cur === 'idr' && left ? Math.max(0, totalIdr - paidIdr) : 0, rate: cur === 'idr' ? totalIdr / (total / 100) : 0, open: left > 0, pays: [] };
};
export const loanDebt = (d: any): Debt => make({ id: d.id, kind: 'loan', code: d.loanCode || '', who: String(d.creditorName || 'Tanpa nama'), day: dateOf(d.loanDate), note: d.notes || '', due: d.dueDate || '', journalId: d.journalId || '' },
  Number(d.amountNTD) || 0, Number(d.amountPaid) || 0, Number(d.amountIDR) || 0, d.amountPaidIDR, d.paymentStatus === 'paid');
export const poDebt = (d: any): Debt => make({ id: d.id, kind: 'po', code: d.purchaseCode || '', who: String(d.supplierName || 'Penjual'), day: dateOf(d.purchaseDate || d.createdAt), note: d.bookName || '', due: d.dueDate || '', journalId: '' },
  Number(d.purchasePriceNTD) || 0, Number(d.amountPaid) || 0, Number(d.purchasePriceIDR) || 0, d.amountPaidIDR, false);
/** PO kredit yang belum lunas. Sebagian besar PO dibayar langsung, dan yang dibatalkan tidak ditagih. */
export const isUnpaidPo = (po: any): boolean => !(po.paymentStatus === 'paid' || po.paymentStatus === 'card' || po.paymentStatus === 'lunas' || po.paymentStatus === 'Lunas Langsung (Cash)' || po.isUnpaid === false || po.status === 'cancelled'
  || !(Number(po.purchasePriceNTD) > 0) || (Number(po.amountPaid) || 0) >= (Number(po.purchasePriceNTD) || 0));

const PAY_TYPES = ['loan_payment', 'purchase_order_payment'];
/** Semua utang, terlama di atas, beserta pembayarannya dari jurnal */
export const debtList = (loans: any[], pos: any[], b: Books): Debt[] => {
  const list = [...loans.map(loanDebt), ...pos.filter(isUnpaidPo).map(poDebt)], by = new Map(list.map((d) => [d.id, d]));
  for (const e of b.entries) {
    const d = PAY_TYPES.includes(e.refType) ? by.get(e.refId) : undefined;
    if (!d) continue;
    const cut = e.lines.filter((l) => l.code === '2100'), cash = e.lines.filter((l) => l.code === '1101' || l.code === '1102'), cents = cut.reduce((n, l) => n + l.net, 0), kas: Kas = cash.some((l) => l.code === '1102') ? 'idr' : 'ntd';
    const idr = d.cur === 'idr' ? cut.reduce((n, l) => n + l.idr, 0) || Math.round((d.totalIdr * cents) / d.total) : 0;
    d.pays.push({ journalId: e.id, day: e.day, cents, idr, kas, cash: Math.abs(cash.reduce((n, l) => n + (kas === 'idr' ? l.idr : l.net), 0)) });
  }
  return list.sort((x, y) => x.day.localeCompare(y.day) || x.code.localeCompare(y.code));
};
/** Bagian `paid` yang tidak punya jurnal pembayaran sendiri, mis. catatan lama */
export const unlisted = (d: Debt): number => Math.max(0, d.paid - d.pays.reduce((n, p) => n + p.cents, 0));

// ===================================================================== Pembagian pembayaran
export interface Part {
  debt: Debt;
  /** Uang dari kas untuk utang ini: sen NT$ atau Rupiah utuh */
  cash: number;
  /** Nilai `cash` dalam sen NT$ */
  cashCents: number;
  /** Utang di buku yang hilang, sen NT$ */
  cut: number;
  /** Utang Rupiah yang hilang */
  cutIdr: number;
  done: boolean;
}
export interface Plan { parts: Part[]; /** Sisa uang yang tidak punya tujuan, dalam satuan kasnya */ over: number; cut: number; cashCents: number; /** plus = laba selisih kurs */ fx: number }
/** `amount`: dolar NT$ kalau dari Kas NT$, Rupiah utuh kalau dari Kas Rupiah. `rate` = Rp per NT$ 1. */
export const allocate = (debts: Debt[], pay: { kas: Kas; amount: number; rate: number }): Plan => {
  const { kas, rate } = pay, parts: Part[] = [];
  let rest = kas === 'idr' ? Math.round(pay.amount) : Math.round(pay.amount * 100);
  let restIdr = Math.round(pay.amount * (kas === 'idr' ? 1 : rate || 0)); // dikurangi per pinjaman, supaya pembulatannya tidak menyisakan Rp 1
  const inCents = (n: number) => (kas === 'idr' ? Math.round((n / rate) * 100) : n);
  for (const debt of debts) {
    if (rest <= 0) break;
    if (!debt.open) continue;
    const same = debt.cur === kas;
    if ((!same || kas === 'idr') && !(rate > 0)) break;
    const need = same ? (kas === 'idr' ? debt.leftIdr : debt.left) : kas === 'ntd' ? Math.round((debt.leftIdr / rate) * 100) : Math.round((debt.left / 100) * rate);
    // Lintas mata uang jarang pas: beda sampai NT$ 1 dianggap lunas
    const near = !same && Math.abs(rest - need) <= (kas === 'ntd' ? 100 : rate), cash = near ? rest : Math.min(rest, need), done = near || cash >= need, cashCents = inCents(cash);
    const cutIdr = debt.cur !== 'idr' ? 0 : done ? debt.leftIdr : Math.min(debt.leftIdr, same ? cash : restIdr);
    const cut = done ? debt.left : Math.min(debt.left, debt.cur === 'idr' ? Math.round((cutIdr / debt.leftIdr) * debt.left) : cashCents);
    parts.push({ debt, cash, cashCents, cut, cutIdr, done });
    rest -= cash; restIdr = Math.max(0, restIdr - (cutIdr || Math.round((cash / 100) * rate)));
  }
  const sum = (f: (p: Part) => number) => parts.reduce((n, p) => n + f(p), 0), cut = sum((p) => p.cut), cashCents = sum((p) => p.cashCents);
  return { parts, over: Math.max(0, rest), cut, cashCents, fx: cut - cashCents };
};
/** Uang yang diperlukan untuk melunasi semuanya, dalam satuan isian kasnya (dolar NT$ atau Rupiah) */
export const needed = (debts: Debt[], kas: Kas, rate: number): number => debts.filter((d) => d.open).reduce((n, d) => n + (d.cur === kas ? (kas === 'idr' ? d.leftIdr : d.left / 100) : !(rate > 0) ? 0 : kas === 'ntd' ? Math.round((d.leftIdr / rate) * 100) / 100 : Math.round((d.left / 100) * rate)), 0);
