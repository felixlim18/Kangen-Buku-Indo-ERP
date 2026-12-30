// Aturan promo: siapa yang dapat, berapa potongannya, apakah ada buku yang jadi rugi, dan hasilnya. Semua uang dalam sen NT$.
// Modul ini murni (tanpa Firebase dan React): scripts/test-promo.ts. Yang menulis ke database ada di promo-posting.ts.
import type { Book, SalesOrder, SalesOrderItem } from '../types';
import { addDays, dayKey, daysIn, dayText, hppOf, inSpan, isBatal, nominalOf, sentItems, type Span } from './report';
import { getOrderDateMs } from './order-dates';
import { isUnbilled } from './wrong-ship';
import type { BuyerType } from './order-form';

export type PromoType = 'cut' | 'tier' | 'multi' | 'min' | 'pack' | 'gift';
export interface PromoTier { qty: number; percent: number }
export interface Promo {
  id: string;
  name: string;
  type: PromoType;
  /** cut dan min: potongannya persen atau NT$ */
  unit: 'persen' | 'nominal';
  /** Persen, atau sen kalau nominal */
  value: number;
  tiers: PromoTier[];
  /** multi: tiap `setQty` buku dipotong `setCents`. `value`-nya disimpan 0, karena ERP versi lama membaca jenis ini sebagai Potongan harga */
  setQty: number;
  setCents: number;
  minCents: number;
  packCents: number;
  /** gift: beli `buy`, gratis `get` */
  buy: number;
  get: number;
  /** Buku hadiahnya; '' = yang termurah dari buku yang ikut */
  giftId: string;
  books: 'all' | string[];
  /** Buku ikut kalau harga satuannya segini atau lebih, 0 = semua harga. Tidak berlaku untuk paket. */
  minPriceCents: number;
  /** YYYY-MM-DD, dua-duanya ikut */
  from: string;
  to: string;
  buyers: BuyerType[];
  /** Terpasang sendiri di order baru */
  auto: boolean;
  /** 0 = tanpa batas */
  maxOrders: number;
  oncePerBuyer: boolean;
  /** Hari dihentikan, '' = tidak dihentikan */
  stoppedOn: string;
  /** Jumlah buku yang rugi waktu disimpan; lebih dari 0 hanya boleh disimpan owner */
  lossBooks: number;
  createdAt?: any;
}

export const BUYER_LABEL: Record<BuyerType, string> = { langsung: 'Direct', reseller: 'Reseller', marketplace: 'Marketplace' };
export const TYPE_LABEL: Record<PromoType, string> = { cut: 'Potongan harga', tier: 'Beli banyak', multi: 'Kelipatan buku', min: 'Minimal belanja', pack: 'Paket buku', gift: 'Hadiah buku' };

const NT = 100;
const nt = (cents: number): string => `NT$ ${(Math.round(cents) / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
const list = (v: any): any[] => (Array.isArray(v) ? v : []);

/** Isi dokumen Firestore menjadi Promo yang lengkap */
export const readPromo = (d: any): Promo => ({
  id: String(d.id || ''), name: String(d.name || 'Promo'), type: (d.type in TYPE_LABEL ? d.type : 'cut') as PromoType, unit: d.unit === 'nominal' ? 'nominal' : 'persen',
  value: Number(d.value) || 0, tiers: list(d.tiers).map((t) => ({ qty: Number(t.qty) || 0, percent: Number(t.percent) || 0 })), setQty: Number(d.setQty) || 0, setCents: Number(d.setCents) || 0, minCents: Number(d.minCents) || 0, packCents: Number(d.packCents) || 0,
  buy: Number(d.buy) || 0, get: Number(d.get) || 0, giftId: String(d.giftId || ''), books: d.books === 'all' ? 'all' : list(d.books).map(String), minPriceCents: Number(d.minPriceCents) || 0,
  from: String(d.from || ''), to: String(d.to || ''), buyers: list(d.buyers).filter((b) => b in BUYER_LABEL), auto: d.auto !== false,
  maxOrders: Number(d.maxOrders) || 0, oncePerBuyer: d.oncePerBuyer === true, stoppedOn: String(d.stoppedOn || ''), lossBooks: Number(d.lossBooks) || 0, createdAt: d.createdAt,
});

/** Harga minimal yang berlaku; isi paket sudah dipilih satu per satu */
export const floorOf = (p: Pick<Promo, 'type' | 'minPriceCents'>): number => (p.type === 'pack' ? 0 : p.minPriceCents);

// ===================================================================== Tulisan
export type PromoState = 'now' | 'soon' | 'done';
export const stateOf = (p: Pick<Promo, 'from' | 'to' | 'stoppedOn'>, today: string): PromoState => (p.stoppedOn || p.to < today ? 'done' : p.from > today ? 'soon' : 'now');

const tiersUp = (p: Promo) => [...p.tiers].filter((t) => t.qty > 0 && t.percent > 0).sort((a, b) => a.qty - b.qty);
const cutText = (p: Promo) => (p.unit === 'persen' ? `${p.value}%` : nt(p.value));
export const ruleText = (p: Promo, titleOf: (id: string) => string): string => {
  if (p.type === 'cut') return `Potong ${cutText(p)} per buku`;
  if (p.type === 'tier') return tiersUp(p).map((t) => `${t.qty} buku ${t.percent}%`).join(', ');
  if (p.type === 'multi') return `Tiap ${p.setQty} buku, potong ${nt(p.setCents)}`;
  if (p.type === 'min') return `Belanja ${nt(p.minCents)}, potong ${cutText(p)}`;
  if (p.type === 'pack') return `${p.books.length} buku jadi ${nt(p.packCents)}`;
  return `Beli ${p.buy} gratis ${p.get}${p.giftId ? ` ${titleOf(p.giftId)}` : ' yang termurah'}`;
};
/** `full` = semua judul ditulis, untuk rincian */
export const booksText = (p: Promo, titleOf: (id: string) => string, full = false): string => {
  const from = floorOf(p) ? `mulai ${nt(floorOf(p))}` : '';
  if (p.books === 'all') return `Semua buku${from && ` ${from}`}`;
  if (p.books.length > 3 && !full) return `${p.books.length} buku${from && ` ${from}`}`;
  return p.books.length ? `${p.books.map(titleOf).join(', ')}${from && ` (${from})`}` : 'Belum ada buku';
};
export const timeText = (p: Promo, today: string): string => {
  if (p.stoppedOn) return `Dihentikan ${dayText(p.stoppedOn)}`;
  if (p.to < today) return `Selesai ${dayText(p.to)}`;
  if (p.from > today) return `Mulai ${daysIn(today, p.from) - 1} hari lagi`;
  const left = daysIn(today, p.to) - 1;
  return left ? `Sisa ${left} hari` : 'Hari terakhir';
};

// ===================================================================== Hitungan potongan
export interface PromoLine { perUnit: number; free: number }
export interface PromoResult {
  /** Potongan, NT$ utuh dalam sen. 0 = tidak dapat */
  cents: number;
  /** Sejajar dengan `items` */
  lines: (PromoLine | null)[];
  /** Kenapa tidak dapat */
  why: string;
  /** Ajakan supaya potongannya bertambah */
  tip: string;
  /** Buku hadiah yang belum ada di order */
  add: string;
}

type CartItem = Pick<SalesOrderItem, 'bookId' | 'qty' | 'unitPrice' | 'lineTotal'> & Partial<SalesOrderItem>;
/** Baris yang ditagih di order ini */
const billed = (it: CartItem): boolean =>
  !!it.bookId && it.bookId !== 'unknown' && it.qty > 0 && !it.isFree && !it.chargeOnly && !it.tertinggalPriceMoved && !it.tertinggalCancelled;
const none = (items: CartItem[], why: string, more: Partial<PromoResult> = {}): PromoResult => ({ cents: 0, lines: items.map(() => null), why, tip: '', add: '', ...more });

/** Bagi potongan ke baris buku. `raw` = potongan tiap baris sebelum dibulatkan. */
const settle = (items: CartItem[], raw: number[], free: number[], tip = '', add = ''): PromoResult => {
  const sum = raw.reduce((n, r) => n + r, 0), whole = items.reduce((n, it, i) => n + (raw[i] ? it.lineTotal : 0), 0);
  const cents = Math.min(Math.round(sum / NT) * NT, whole);
  if (cents <= 0) return none(items, 'Tidak ada potongan', { tip, add });
  return { cents, why: '', tip, add, lines: items.map((it, i) => (raw[i] ? { perUnit: (raw[i] / sum) * cents / it.qty, free: free[i] || 0 } : null)) };
};

/** Potongan satu promo untuk isi order, tanpa melihat tanggal, kuota, dan pembelinya. */
export const evaluate = (p: Promo, items: CartItem[], titleOf: (id: string) => string = (id) => id): PromoResult => {
  const inside = (id: string) => p.books === 'all' || p.books.includes(id);
  const floor = floorOf(p), listed = items.map((it) => billed(it) && inside(it.bookId)), on = items.map((it, i) => listed[i] && (!floor || it.unitPrice >= floor));
  const pcs = items.reduce((n, it, i) => n + (on[i] ? it.qty : 0), 0), sum = items.reduce((n, it, i) => n + (on[i] ? it.lineTotal : 0), 0);
  const zero = items.map(() => 0);
  // Judul hadiah tidak perlu memenuhi harga minimal, jadi bukan dia yang terhalang harga
  const absent = items.some((it, i) => listed[i] && !on[i] && !(p.type === 'gift' && it.bookId === p.giftId)) ? `Harga bukunya di bawah ${nt(floor)}` : 'Bukunya tidak ada di order ini';
  const atLeast = floor ? ` (minimal ${nt(floor)})` : '';

  if (p.type === 'cut') {
    if (!pcs) return none(items, absent);
    return settle(items, items.map((it, i) => (!on[i] ? 0 : p.unit === 'persen' ? (it.lineTotal * p.value) / 100 : Math.min(p.value * it.qty, it.lineTotal))), zero);
  }
  if (p.type === 'tier') {
    if (!pcs) return none(items, absent);
    const tiers = tiersUp(p), hit = [...tiers].reverse().find((t) => pcs >= t.qty), next = tiers.find((t) => t.qty > pcs);
    const tip = next ? `Tambah ${next.qty - pcs} buku lagi${atLeast}, diskon ${hit ? 'jadi ' : ''}${next.percent}%` : '';
    return hit ? settle(items, items.map((it, i) => (on[i] ? (it.lineTotal * hit.percent) / 100 : 0)), zero, tip) : none(items, tip, { tip });
  }
  if (p.type === 'multi') {
    if (!pcs) return none(items, absent);
    if (p.setQty < 1 || !(p.setCents > 0) || !(sum > 0)) return none(items, 'Tidak ada potongan');
    const sets = Math.floor(pcs / p.setQty), rest = pcs % p.setQty, full = sets * p.setCents;
    // Potongan yang sudah sebesar harga bukunya tidak diajak bertambah
    const tip = rest && full < sum ? `Tambah ${p.setQty - rest} buku lagi${atLeast}, ${sets ? 'potongannya jadi' : 'dipotong'} ${nt(full + p.setCents)}` : '';
    if (!sets) return none(items, tip, { tip });
    return settle(items, items.map((it, i) => (on[i] ? (Math.min(full, sum) * it.lineTotal) / sum : 0)), zero, tip);
  }
  if (p.type === 'min') {
    if (!pcs) return none(items, absent);
    if (sum < p.minCents) { const tip = `Belanja ${nt(p.minCents - sum)} lagi${floor ? ` (buku minimal ${nt(floor)})` : ''}, dipotong ${cutText(p)}`; return none(items, tip, { tip }); }
    const total = p.unit === 'persen' ? (sum * p.value) / 100 : Math.min(p.value, sum);
    return settle(items, items.map((it, i) => (on[i] ? (total * it.lineTotal) / sum : 0)), zero);
  }
  if (p.type === 'pack') {
    const books = p.books === 'all' ? [] : [...new Set(p.books)];
    const have = new Map(books.map((id): [string, number] => [id, items.reduce((n, it) => n + (billed(it) && it.bookId === id ? it.qty : 0), 0)]));
    const missing = books.filter((id) => !have.get(id));
    if (missing.length || !books.length) {
      if (!books.length || missing.length === books.length) return none(items, absent);
      const text = missing.length > 2 ? `${missing.length} buku` : missing.map(titleOf).join(' dan ');
      return none(items, `Belum ada ${text}`, missing.length === 1 ? { tip: `Tambah ${text}, jadi harga paket ${nt(p.packCents)}`, add: missing[0] } : {});
    }
    const sets = Math.min(...books.map((id) => have.get(id)!)), left = new Map(books.map((id): [string, number] => [id, sets]));
    // Yang masuk paket per baris; satu judul bisa ada di beberapa baris
    const inPack = items.map((it) => { if (!billed(it)) return 0; const n = Math.min(it.qty, left.get(it.bookId) || 0); if (n) left.set(it.bookId, left.get(it.bookId)! - n); return n * (it.lineTotal / it.qty); });
    const normal = inPack.reduce((n, v) => n + v, 0), off = normal - sets * p.packCents;
    if (off <= 0) return none(items, 'Harga paketnya tidak lebih murah');
    return settle(items, inPack.map((v) => (off * v) / normal), zero);
  }

  // Hadiah buku
  const { buy, get } = p;
  if (buy < 1 || get < 1) return none(items, 'Aturan hadiahnya belum lengkap');
  if (p.giftId) {
    const paid = items.reduce((n, it, i) => n + (on[i] && it.bookId !== p.giftId ? it.qty : 0), 0), gift = titleOf(p.giftId);
    if (!paid) return none(items, absent);
    const earned = Math.floor(paid / buy) * get;
    if (!earned) { const tip = `Tambah ${buy - paid} buku lagi${atLeast}, gratis ${get} ${gift}`; return none(items, tip, { tip }); }
    let left = earned;
    const free = items.map((it) => { if (!billed(it) || it.bookId !== p.giftId) return 0; const n = Math.min(it.qty, left); left -= n; return n; });
    // Hadiah yang sudah ditandai Gratis sendiri oleh admin tidak ditawarkan dua kali
    left -= items.reduce((n, it) => n + (it.isFree && it.bookId === p.giftId ? it.qty : 0), 0);
    const tip = left > 0 ? `Dapat ${left} ${gift} gratis, belum ada di order` : '';
    if (left === earned) return none(items, tip, { tip, add: p.giftId });
    return settle(items, items.map((it, i) => free[i] * (it.lineTotal / it.qty)), free, tip, left > 0 ? p.giftId : '');
  }
  if (!pcs) return none(items, absent);
  const group = buy + get, groups = Math.floor(pcs / group);
  const short = group - (pcs % group), tip = short <= get ? `Tambah ${short} buku lagi${atLeast}, gratis ${get} yang termurah` : '';
  if (!groups) return none(items, tip || `Tambah ${short} buku lagi${atLeast}, gratis ${get} yang termurah`, { tip });
  let left = groups * get;
  const free = [...zero];
  for (const i of items.map((_, k) => k).filter((k) => on[k]).sort((a, b) => items[a].lineTotal / items[a].qty - items[b].lineTotal / items[b].qty)) { free[i] = Math.min(items[i].qty, left); left -= free[i]; }
  return settle(items, items.map((it, i) => free[i] * (it.lineTotal / it.qty)), free, tip);
};

// ===================================================================== Pemakaian
/** Order yang memakai promo ini. Batal dan return mengembalikan kuotanya. */
export const usedBy = (promoId: string, orders: SalesOrder[], exceptId = ''): SalesOrder[] =>
  orders.filter((o) => !!promoId && o.promoId === promoId && o.id !== exceptId && !isBatal(o));

export interface OfferContext {
  buyerType: BuyerType;
  /** buyerKey pembeli yang sedang diisi, '' = belum bisa dikenali */
  buyer: string;
  keyOf: (o: SalesOrder) => string;
  orders: SalesOrder[];
  /** Order yang sedang diubah: pemakaiannya sendiri tidak dihitung */
  orderId?: string;
  today: string;
  titleOf: (id: string) => string;
  /** Harga buku untuk order ini, dipakai menimbang hadiah yang belum dimasukkan ke order */
  priceOf?: (id: string) => number;
}
export interface Offer extends PromoResult { promo: Promo }

/** Kenapa pembeli ini tidak boleh memakai promonya, atau '' */
const barred = (p: Promo, c: OfferContext): string => {
  if (!p.buyers.includes(c.buyerType)) return `Bukan untuk ${BUYER_LABEL[c.buyerType]}`;
  if (!p.maxOrders && !p.oncePerBuyer) return '';
  const used = usedBy(p.id, c.orders, c.orderId);
  if (p.maxOrders && used.length >= p.maxOrders) return `Kuota ${p.maxOrders} order sudah habis`;
  return p.oncePerBuyer && c.buyer && used.some((o) => c.keyOf(o) === c.buyer) ? 'Pembeli ini sudah pernah memakai' : '';
};

/** Semua promo yang berjalan hari ini, potongan terbesar di atas, yang tidak dapat di bawah beserta alasannya. */
export const offersFor = (promos: Promo[], items: CartItem[], c: OfferContext): Offer[] =>
  promos.filter((p) => stateOf(p, c.today) === 'now').map((promo): Offer => {
    const no = barred(promo, c);
    return { promo, ...(no ? none(items, no) : evaluate(promo, items, c.titleOf)) };
  }).sort((a, b) => b.cents - a.cents || Number(!!b.tip) - Number(!!a.tip) || a.promo.name.localeCompare(b.promo.name));

// ===================================================================== Di form order
/** auto = biarkan aplikasi memilih, none = tanpa promo, selain itu id promonya */
export type PromoPick = 'auto' | 'none' | string;
export interface AppliedPromo { id: string; name: string; cents: number; lines: (PromoLine | null)[]; /** Potongan waktu order disimpan, tidak dihitung ulang */ kept: boolean }
export interface SavedPromo { id: string; name: string; cents: number; /** Isi order waktu dibuka */ sig: string; lines: (PromoLine | null)[] }
export interface PromoChoice {
  applied: AppliedPromo | null;
  offers: Offer[];
  tip: string;
  add: string;
  /** Promo otomatis yang seharusnya dapat, tapi terhalang kuota atau sudah pernah dipakai */
  blocked: string;
  /** Order lama: potongannya berubah dari yang tersimpan. Harus disetujui dulu sebelum disimpan. */
  change: { name: string; from: number; to: number; why: string } | null;
}

export const cartSig = (items: CartItem[], buyerType: BuyerType): string =>
  JSON.stringify([buyerType, items.map((it) => [it.bookId, it.qty, it.lineTotal, !!it.isFree])]);
export const savedPromo = (o: SalesOrder, buyerType: BuyerType): SavedPromo | null => (o.promoId ? {
  id: o.promoId, name: o.promoName || 'Promo', cents: o.promoCents || 0, sig: cartSig(o.items || [], buyerType),
  lines: (o.items || []).map((it) => (it.promoPerUnit ? { perUnit: it.promoPerUnit, free: it.promoFree || 0 } : null)),
} : null);

export const choosePromo = (promos: Promo[], items: CartItem[], pick: PromoPick, saved: SavedPromo | null, isNew: boolean, c: OfferContext): PromoChoice => {
  const offers = offersFor(promos, items, c);
  const take = (o: Offer | undefined): AppliedPromo | null => (o && o.cents > 0 ? { id: o.promo.id, name: o.promo.name, cents: o.cents, lines: o.lines, kept: false } : null);
  let applied: AppliedPromo | null = null, why = '', tip = '', add = '';
  if (saved && (pick === 'auto' || pick === saved.id)) {
    if (cartSig(items, c.buyerType) === saved.sig) applied = { ...saved, kept: true };
    else {
      // Isinya berubah: aturan promonya dihitung lagi, tapi tanggal dan kuotanya tidak ditanya lagi karena order ini sudah memakainya
      const p = promos.find((x) => x.id === saved.id);
      const r = !p ? none(items, 'Promonya sudah tidak ada') : !p.buyers.includes(c.buyerType) ? none(items, `Bukan untuk ${BUYER_LABEL[c.buyerType]}`) : evaluate(p, items, c.titleOf);
      if (r.cents) applied = { id: saved.id, name: saved.name, cents: r.cents, lines: r.lines, kept: false };
      why = r.why; tip = r.tip; add = r.add;
    }
  } else if (pick === 'auto') {
    if (isNew) applied = take(offers.find((o) => o.promo.auto && o.cents > 0));
  } else if (pick !== 'none') applied = take(offers.find((o) => o.promo.id === pick));

  if (applied && !applied.kept && !tip) { const o = offers.find((x) => x.promo.id === applied!.id); tip = o?.tip || ''; add = o?.add || ''; }
  if (!applied && !saved && pick !== 'none' && isNew) { const o = offers.find((x) => x.promo.auto && x.tip); tip = o?.tip || ''; add = o?.add || ''; }
  // Hadiah yang sudah berhak didapat tapi bukunya belum ada di order: ditawarkan kalau nilainya mengalahkan promo yang terpasang
  if (applied && isNew && pick === 'auto' && c.priceOf) for (const o of offers) {
    if (!o.promo.auto || !o.promo.giftId || !o.add || o.promo.id === applied.id) continue;
    const price = c.priceOf(o.add), more = [...items, { bookId: o.add, bookName: '', qty: 1, unitPrice: price, lineTotal: price, isFree: false } as CartItem];
    if (offersFor(promos, more, c).find((x) => x.promo.auto && x.cents > 0)?.promo.id !== o.promo.id) continue;
    tip = `${o.promo.name}: ${o.tip.charAt(0).toLowerCase()}${o.tip.slice(1)}`; add = o.add; break;
  }
  const stuck = !applied && isNew && pick !== 'none' ? offers.find((o) => o.promo.auto && /^(Kuota|Pembeli ini)/.test(o.why) && evaluate(o.promo, items, c.titleOf).cents > 0) : undefined;
  const to = applied?.id === saved?.id ? applied?.cents || 0 : 0;
  return {
    applied, offers, tip, add, blocked: stuck ? `${stuck.promo.name}: ${stuck.why.charAt(0).toLowerCase()}${stuck.why.slice(1)}` : '',
    change: saved && (applied?.id !== saved.id || applied.cents !== saved.cents) ? { name: saved.name, from: saved.cents, to, why } : null,
  };
};

/** Tulis bagian promo di tiap baris buku; bekas promo lama dibuang. */
export const withPromoLines = <T extends CartItem>(items: T[], applied: AppliedPromo | null): T[] => items.map((it, i) => {
  const { promoPerUnit, promoFree, ...rest } = it, l = applied?.lines[i];
  return { ...rest, ...(l ? { promoPerUnit: l.perUnit, ...(l.free ? { promoFree: l.free } : {}) } : {}) } as T;
});
/** Isian promo di dokumen SO. Order yang tidak pernah memakai promo tidak diberi field apa pun. */
export const promoFields = (applied: AppliedPromo | null, before?: Pick<SalesOrder, 'promoId'> | null): Partial<SalesOrder> =>
  (applied ? { promoId: applied.id, promoName: applied.name, promoCents: applied.cents } : before?.promoId ? { promoId: '', promoName: '', promoCents: 0 } : {});

/** Baris diskon di rincian: promo dan potongan lain dipisah. Jumlahnya selalu sama dengan `discount`. */
export const discountLines = (o: Pick<SalesOrder, 'discount' | 'promoId' | 'promoName' | 'promoCents'>): { label: string; cents: number }[] => {
  if (!o.discount) return [];
  const promo = o.promoId ? o.promoCents || 0 : 0, rest = (o.discount || 0) - promo;
  return [...(promo ? [{ label: `Promo ${o.promoName || ''}`.trim(), cents: promo }] : []), ...(rest ? [{ label: promo ? 'Diskon lain' : 'Diskon', cents: rest }] : [])];
};

// ===================================================================== Pengaman rugi
type PricedBook = Pick<Book, 'id' | 'bookName' | 'generalPrice'> & Partial<Book>;
export const priceFor = (b: PricedBook, buyer: BuyerType): number => (buyer === 'marketplace' ? b.shopeePrice : buyer === 'reseller' ? b.resellerPrice : 0) || b.generalPrice || 0;
/** Buku yang ikut promonya; judul hadiah bukan buku yang dibeli */
const booksOf = (p: Promo, books: PricedBook[]) => (p.books === 'all' ? books.filter((b) => b.isActive !== false) : books.filter((b) => p.books.includes(b.id))).filter((b) => b.id !== p.giftId || p.type !== 'gift');
/** Harga termurah dari buku yang memenuhi harga minimal, 0 = tidak ada */
const cheapest = (mine: PricedBook[], buyer: BuyerType, floor: number): number => mine.reduce((n, b) => { const price = priceFor(b, buyer); return price && price >= floor && (!n || price < n) ? price : n; }, 0);
export interface MarginRow { id: string; title: string; price: number; after: number; cost: number; margin: number }
export interface MarginCheck { rows: MarginRow[]; loss: number; /** Belum punya modal atau harga, jadi tidak bisa dicek */ unknown: number }

/** Untung tiap buku pada diskon terbesar yang bisa terjadi, di harga terendah dari pembeli yang dipilih. Yang paling tipis di atas. */
export const marginCheck = (p: Promo, books: PricedBook[], costOf: (id: string) => number): MarginCheck => {
  const floor = floorOf(p), mine = booksOf(p, books).filter((b) => !floor || p.buyers.some((k) => priceFor(b, k) >= floor));
  const low = new Map(p.buyers.map((k): [BuyerType, number] => [k, cheapest(mine, k, floor)]));
  const rows: MarginRow[] = [];
  let unknown = 0;
  const giftCost = p.type === 'gift' && p.giftId ? costOf(p.giftId) : 0;
  for (const b of mine) {
    const cost = costOf(b.id);
    let worst: MarginRow | null = null;
    for (const buyer of p.buyers) {
      const price = priceFor(b, buyer);
      if (!price || !cost || price < floor) continue;
      let after = price;
      if (p.type === 'cut') after = p.unit === 'persen' ? price * (1 - p.value / 100) : price - Math.min(p.value, price);
      else if (p.type === 'tier') after = price * (1 - Math.max(0, ...p.tiers.map((t) => t.percent)) / 100);
      // Potongannya dibagi menurut harga, jadi persennya paling besar kalau isinya pas N buku termurah
      else if (p.type === 'multi') after = price * (1 - (p.setQty > 0 ? Math.min(1, p.setCents / (p.setQty * low.get(buyer)!)) : 1));
      else if (p.type === 'min') after = price * (1 - (p.unit === 'persen' ? p.value / 100 : p.minCents ? Math.min(1, p.value / p.minCents) : 1));
      else if (p.type === 'pack') { const sum = mine.reduce((n, x) => n + priceFor(x, buyer), 0); after = sum ? Math.min(price, (price * p.packCents) / sum) : price; }
      // Hadiah judul tertentu: modal hadiahnya ditanggung buku yang dibeli. Yang termurah: paling buruk kalau semua harganya sama.
      else if (p.buy > 0) after = p.giftId ? price - (giftCost * p.get) / p.buy : price * (1 - p.get / (p.buy + p.get));
      after = Math.round(after);
      if (!worst || after - cost < worst.margin) worst = { id: b.id, title: b.bookName, price, after, cost, margin: after - cost };
    }
    if (worst) rows.push(worst); else unknown++;
  }
  if (p.type === 'gift' && p.giftId && !giftCost) unknown++;
  rows.sort((a, b) => a.margin - b.margin || a.title.localeCompare(b.title));
  return { rows, loss: rows.filter((r) => r.margin < 0).length, unknown };
};

/** Yang masih salah di isian promo, atau '' */
export const promoProblem = (p: Promo, books: PricedBook[]): string => {
  if (!p.name.trim()) return 'Beri nama promonya.';
  if (p.books !== 'all' && !p.books.length) return 'Pilih minimal satu buku.';
  if ((p.type === 'cut' || p.type === 'min') && !(p.value > 0)) return 'Isi besar potongannya.';
  if ((p.type === 'cut' || p.type === 'min') && p.unit === 'persen' && p.value > 100) return 'Potongannya paling besar 100%.';
  if (p.type === 'min' && !(p.minCents > 0)) return 'Isi minimal belanjanya.';
  if (p.type === 'min' && p.unit === 'nominal' && p.value > p.minCents) return 'Potongannya lebih besar dari minimal belanja.';
  if (p.type === 'tier') {
    if (!p.tiers.length || p.tiers.some((t) => !(t.qty > 0) || !(t.percent > 0) || t.percent > 100)) return 'Isi jumlah buku dan persennya di tiap tingkat.';
    if (new Set(p.tiers.map((t) => t.qty)).size !== p.tiers.length) return 'Ada dua tingkat dengan jumlah buku yang sama.';
  }
  if (p.type === 'multi') {
    if (!(p.setQty >= 2)) return 'Kelipatannya minimal 2 buku.';
    if (!(p.setCents > 0)) return 'Isi besar potongannya.';
    const mine = booksOf(p, books);
    if (p.buyers.some((k) => { const low = cheapest(mine, k, floorOf(p)); return low > 0 && p.setCents > p.setQty * low; })) return `Potongannya lebih besar dari harga ${p.setQty} buku termurah.`;
  }
  if (p.type === 'pack') {
    if (p.books === 'all' || p.books.length < 2) return 'Paket butuh minimal dua buku.';
    if (!(p.packCents > 0)) return 'Isi harga paketnya.';
    const mine = books.filter((b) => p.books.includes(b.id));
    if (p.buyers.length && p.buyers.every((k) => mine.reduce((n, b) => n + priceFor(b, k), 0) <= p.packCents)) return 'Harga paketnya belum lebih murah dari harga biasa.';
  }
  if (p.type === 'gift' && !(p.buy > 0 && p.get > 0)) return 'Isi beli berapa dan gratis berapa.';
  if (p.type === 'gift' && p.giftId && p.books !== 'all' && p.books.every((id) => id === p.giftId)) return 'Buku yang dibeli harus berbeda dari hadiahnya.';
  if (floorOf(p) && p.buyers.length && p.buyers.every((k) => !cheapest(booksOf(p, books), k, floorOf(p)))) return `Tidak ada buku dengan harga ${nt(floorOf(p))} atau lebih.`;
  if (!p.from || !p.to) return 'Isi tanggal mulai dan sampai.';
  if (p.to < p.from) return 'Tanggal sampai lebih awal dari tanggal mulai.';
  return p.buyers.length ? '' : 'Pilih promonya untuk siapa.';
};

// ===================================================================== Hasil
export interface PromoStats { so: number; discount: number; sales: number; profit: number; orders: SalesOrder[] }
const real = (o: SalesOrder) => !o.isDraft && !isBatal(o);
/** Hasil order-order yang memakai promo. Laba kotor = penjualan dikurangi modal buku; modal baru lengkap sesudah dikirim. */
export const statsOf = (orders: SalesOrder[]): PromoStats => {
  const mine = orders.filter(real);
  return {
    so: mine.length, discount: mine.reduce((n, o) => n + (o.promoCents || 0), 0), sales: mine.reduce((n, o) => n + nominalOf(o), 0),
    profit: mine.reduce((n, o) => n + nominalOf(o) - hppOf(o), 0), orders: [...mine].sort((a, b) => getOrderDateMs(b) - getOrderDateMs(a)),
  };
};

export interface Lift { before: number; during: number; days: number }
/** Buku yang ikut promo terjual berapa per hari: selama promo, dan sebelum promo (paling sedikit 14 hari). null = belum mulai. */
export const liftOf = (p: Pick<Promo, 'type' | 'books' | 'minPriceCents' | 'from' | 'to' | 'stoppedOn'>, orders: SalesOrder[], today: string): Lift | null => {
  if (p.from > today) return null;
  const end = [p.to, today, p.stoppedOn || p.to].sort()[0], to = end < p.from ? p.from : end;
  const days = daysIn(p.from, to), back = Math.max(14, days);
  const during: Span = { from: p.from, to }, before: Span = { from: addDays(p.from, -back), to: addDays(p.from, -1) };
  let a = 0, b = 0;
  for (const o of orders) {
    if (!real(o) || isUnbilled(o)) continue;
    const ms = getOrderDateMs(o), now = inSpan(ms, during);
    if (!now && !inSpan(ms, before)) continue;
    const n = sentItems(o).reduce((s, it) => s + (!it.isFree && (p.books === 'all' || p.books.includes(it.bookId)) && (it.unitPrice || 0) >= floorOf(p) ? (it.qty || 0) - (it.promoFree || 0) : 0), 0);
    if (now) a += n; else b += n;
  }
  return { before: b / back, during: a / days, days };
};

export interface PromoReportRow { id: string; name: string; so: number; sales: number; discount: number; profit: number; lift: Lift | null }
/** Kartu Hasil promo di Laporan. `list` = order di periode itu, `orders` = semua order untuk pembandingnya. */
export const promoReport = (listed: SalesOrder[], orders: SalesOrder[], promos: Promo[], today: string): PromoReportRow[] => {
  const groups = new Map<string, SalesOrder[]>();
  for (const o of listed) if (o.promoId) groups.set(o.promoId, [...(groups.get(o.promoId) || []), o]);
  return [...groups].map(([id, mine]) => {
    const s = statsOf(mine), p = promos.find((x) => x.id === id);
    return { id, name: p?.name || mine[0].promoName || 'Promo', so: s.so, sales: s.sales, discount: s.discount, profit: s.profit, lift: p ? liftOf(p, orders, today) : null };
  }).filter((r) => r.so).sort((a, b) => b.sales - a.sales);
};

// ===================================================================== Stok lama
export const FRESH_DAYS = 60;
export interface StaleRow { id: string; title: string; cover: string; qty: number; value: number; cost: number; price: number }
/** Ada di gudang tapi tidak terjual 90 hari, bukan yang baru datang, dan belum ikut promo. Modal terbesar yang tertahan di atas. */
export const staleBooks = (
  rows: { id: string; title: string; cover: string; gudang: number; diam: boolean; modal: number }[],
  lastIn: Map<string, number>, books: Map<string, PricedBook>, promos: Promo[], today: string, now: number,
): StaleRow[] => {
  const taken = new Set(promos.filter((p) => stateOf(p, today) !== 'done' && p.books !== 'all').flatMap((p) => p.books as string[]));
  return rows.filter((r) => r.diam && !taken.has(r.id) && now - (lastIn.get(r.id) || 0) > FRESH_DAYS * 86_400_000 && (books.get(r.id)?.generalPrice || 0) > 0)
    .map((r) => ({ id: r.id, title: r.title, cover: r.cover, qty: r.gudang, value: r.gudang * r.modal, cost: r.modal, price: books.get(r.id)!.generalPrice }))
    .sort((a, b) => b.value - a.value || b.qty - a.qty || a.title.localeCompare(b.title));
};
/** Persen terbesar sampai 20% yang tidak membuat satu pun buku rugi, kelipatan 5. Paling kecil 5. */
export const suggestPercent = (rows: Pick<StaleRow, 'cost' | 'price'>[]): number =>
  [20, 15, 10].find((pct) => rows.every((r) => !r.cost || r.price * (1 - pct / 100) >= r.cost)) || 5;

export const todayKey = (): string => dayKey(Date.now());
