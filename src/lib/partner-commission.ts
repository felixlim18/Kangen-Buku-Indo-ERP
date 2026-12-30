// Komisi partner: aturan, hitungan per order, dan mana yang sudah dibayar. Semua uang dalam sen NT$.
// Dipakai halaman Partner dan perkiraan komisi di form Sales Orders.
import type { BusinessPartner, CoProducedBook, PaymentBatch, SalesOrder, SalesOrderItem } from '../types';
import { getCompletedDateMs, getOrderDateMs, getTimestampMs } from './order-dates';
import { dayKey } from './report';
import { commissionRows, isUnbilled } from './wrong-ship';
import { nt } from './expense-list';

export type Rule = Pick<BusinessPartner, 'komisiMode' | 'komisiValue' | 'komisiPer' | 'komisiSet' | 'coProducedBooks' | 'profitSharePercent'>;
type Item = Pick<SalesOrderItem, 'bookId' | 'qty' | 'lineTotal'> & Partial<SalesOrderItem>;

/** Harga satu baris sesudah potongan promo. Diskon manual di order tidak mengurangi komisi, sama seperti sebelumnya. */
export const netLine = (it: Item): number => Math.max(0, (it.lineTotal || 0) - (it.promoPerUnit || 0) * (it.qty || 0));

export const isRuleSet = (r: Rule): boolean => !!(r.komisiSet || r.komisiValue || r.profitSharePercent || r.coProducedBooks?.length);
const agreedPrice = (kp: CoProducedBook, day: string): number => {
  const list = [...(kp.agreedPriceHistory || [])].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
  let price = list[0]?.price || 0;
  for (const h of list) if (h.effectiveFrom <= day) price = h.price; else break;
  return price;
};
/** Cara bagi hasil satu buku. Data lama memakai harga sepakat; yang baru persen dari penjualan atau dari labanya. */
export const shareBasis = (kp: CoProducedBook): 'harga' | 'laba' | 'jual' => kp.basis || (kp.agreedPriceHistory?.length ? 'harga' : 'jual');
export const shareCents = (kp: CoProducedBook, it: Item, day: string): number => {
  const cost = (it.cogsSnapshot || 0) * it.qty, basis = shareBasis(kp);
  const base = basis === 'jual' ? netLine(it) : basis === 'laba' ? netLine(it) - cost : agreedPrice(kp, day) * it.qty - cost;
  return (Math.max(0, base) * (kp.sharePercent || 0)) / 100;
};

/** Komisi satu order menurut aturan yang berlaku sekarang */
export const commission = (rule: Rule, items: Item[], day: string): number => {
  const shares = new Map((rule.coProducedBooks || []).map((b) => [b.bookId, b]));
  let total = 0, rest = 0, books = 0;
  for (const it of items) {
    const kp = shares.get(it.bookId);
    if (kp) total += shareCents(kp, it, day);
    else if (it.itemKomisiMode && it.itemKomisiValue !== undefined) total += it.itemKomisiMode === 'nominal' ? it.itemKomisiValue * it.qty : (netLine(it) * it.itemKomisiValue) / 100;
    else { rest += netLine(it); if (!it.isFree) books += Math.max(0, it.qty - (it.promoFree || 0)); }
  }
  const value = rule.komisiValue ?? rule.profitSharePercent ?? 0;
  if (rest > 0 && value > 0) total += rule.komisiMode === 'nominal' ? value * (rule.komisiPer === 'buku' ? books : 1) : (rest * value) / 100;
  return Math.round(total);
};

export const ruleText = (r: Rule): string => {
  if (!isRuleSet(r)) return 'Belum diatur';
  const value = r.komisiValue ?? r.profitSharePercent ?? 0, n = r.coProducedBooks?.length || 0;
  const main = !value ? '' : r.komisiMode === 'nominal' ? `${nt(value)} per ${r.komisiPer || 'order'}` : `${value}% dari penjualan`;
  const share = n ? `${main ? 'bagi' : 'Bagi'} hasil ${n} buku` : '';
  return [main, share].filter(Boolean).join(', ') || 'Tanpa komisi';
};

export interface PartnerOrder { id: string; code: string; ms: number; books: number; sales: number; cents: number; status: SalesOrder['status'] }
export interface PartnerPay { docId: string; id: string; date: string; ms: number; account: string; cents: number; orders: { id: string; code: string; cents: number }[] }
export interface PartnerView {
  id: string; name: string; rec: BusinessPartner;
  set: boolean; rule: string;
  /** Sudah selesai, komisinya belum dibayar */
  due: PartnerOrder[]; dueCents: number;
  /** Masih berjalan; komisinya baru perkiraan */
  running: PartnerOrder[];
  pays: PartnerPay[]; paidCents: number;
  /** Dari order yang sudah selesai */
  books: number; sales: number; orders: number;
}

const dayOfOrder = (o: SalesOrder) => dayKey(getOrderDateMs(o) || Date.now());
/** Order milik partner: yang dijual lewat dia, atau yang berisi buku bagi hasilnya */
const ownedItems = (p: BusinessPartner, o: SalesOrder, find: (id: string) => SalesOrder | undefined): { items: SalesOrderItem[]; waiting: boolean } | null => {
  const rows = commissionRows(o, find);
  if (o.partnerId === p.id) return rows;
  const ids = new Set((p.coProducedBooks || []).map((b) => b.bookId)), items = rows.items.filter((it) => ids.has(it.bookId));
  return items.length ? { ...rows, items } : null;
};

export const partnerViews = (partners: BusinessPartner[], orders: SalesOrder[], batches: (PaymentBatch & { docId?: string })[]): PartnerView[] => {
  const byId = new Map(orders.map((o) => [o.id, o]));
  return partners.map((p): PartnerView => {
    const mine = batches.filter((b) => b.partnerId === p.id), paid = new Set(mine.flatMap((b) => b.soIds || []));
    const due: PartnerOrder[] = [], running: PartnerOrder[] = [];
    let books = 0, sales = 0, count = 0;
    for (const o of orders) {
      if (o.isDraft || isUnbilled(o) || o.status === 'cancelled' || o.status === 'returned') continue;
      const own = ownedItems(p, o, (id) => byId.get(id));
      if (!own) continue;
      const { items } = own, waiting = own.waiting && items.some((it) => it.sentVia && (p.coProducedBooks || []).some((b) => b.bookId === it.bookId && shareBasis(b) !== 'jual'));
      const row: PartnerOrder = {
        id: o.id, code: `#${String(o.orderCode || '').replace(/^#+/, '')}`, ms: o.status === 'completed' ? getCompletedDateMs(o) : getOrderDateMs(o), status: o.status,
        books: items.reduce((n, it) => n + (it.isFree ? 0 : it.qty || 0), 0), sales: o.partnerId === p.id ? o.totalPrice || 0 : items.reduce((n, it) => n + netLine(it), 0),
        cents: commission(p, items, dayOfOrder(o)),
      };
      if (o.status === 'completed') { books += row.books; sales += row.sales; count++; }
      if (paid.has(o.id)) continue;
      // Bagi hasil buku saja: order tanpa komisi tidak perlu ditagih. Order lewat partner tetap tampil supaya terlihat kalau hasilnya nol.
      if (!row.cents && o.partnerId !== p.id) continue;
      (o.status === 'completed' && !waiting ? due : running).push(row);
    }
    const newest = (a: PartnerOrder, b: PartnerOrder) => b.ms - a.ms || b.code.localeCompare(a.code);
    const pays = mine.map((b): PartnerPay => ({
      docId: b.docId || b.id, id: b.id, date: b.tanggal, ms: getTimestampMs(b.createdAt) || 0, account: b.akun, cents: Math.round(b.totalKomisi || 0),
      orders: (b.soIds || []).map((id) => { const o = byId.get(id); return { id, code: o ? `#${String(o.orderCode || '').replace(/^#+/, '')}` : id, cents: Math.round(b.amounts?.[id] ?? o?.paidKomisi ?? 0) }; }),
    })).sort((a, b) => b.date.localeCompare(a.date) || b.ms - a.ms);
    return {
      id: p.id, name: p.name || 'Tanpa nama', rec: p, set: isRuleSet(p), rule: ruleText(p), due: due.sort(newest), dueCents: due.reduce((n, r) => n + r.cents, 0),
      running: running.sort(newest), pays, paidCents: pays.reduce((n, b) => n + b.cents, 0), books, sales, orders: count,
    };
  }).sort((a, b) => b.dueCents - a.dueCents || b.due.length - a.due.length || a.name.localeCompare(b.name));
};
