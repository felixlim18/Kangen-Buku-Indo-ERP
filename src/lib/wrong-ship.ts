// Aturan Salah Kirim: buku yang terkirim bukan yang dipesan. Dari pilihan di jendela menjadi rencana (isi SO induk, SO baru,
// tagihan selisih), perpindahan stok, dan boleh tidaknya berubah pikiran. Murni: tanpa Firebase dan React, hanya memakai types,
// karena dipakai sales-queue, report, dan server. Yang menulis ke Firestore: wrong-ship-posting.ts. Tes: scripts/test-wrong-ship.ts.
import type { ExtraBill, SalesOrder, SalesOrderItem, WrongShip, WrongShipBook, WrongShipChoice, WrongShipDiff } from '../types';

export const WRONG_SHIP_REF = 'sales_order_wrong_ship';
export const EXTRA_PAY_REF = 'sales_order_extra_payment';
export const EXTRA_REFUND_REF = 'sales_order_extra_refund';

type Role = 'sk' | 'ku' | 'bl';
type Maybe = Pick<SalesOrder, 'wrongShipOf'> | null | undefined;
export const roleOf = (o: Maybe): Role | '' => o?.wrongShipOf?.role || '';
/** Buku yang salah terkirim dan harus kembali */
export const isSk = (o: Maybe): boolean => roleOf(o) === 'sk';
/** Buku yang benar, dikirim ulang gratis */
export const isKu = (o: Maybe): boolean => roleOf(o) === 'ku';
/** Data pembeli yang disalin ke SO baru. Kiriman ulang untuk pembeli Shopee tidak lewat Shopee: telepon dan alamatnya harus bisa diisi di form. */
export const copiedBuyer = (from: SalesOrder) => {
  const shopee = from.buyerType === 'marketplace' || (!from.buyerType && from.platformChannel === 'Shopee' && !from.phoneNumber);
  return {
    customerName: from.customerName || '', customerPlatformName: from.customerPlatformName || '', phoneNumber: from.phoneNumber || '',
    pickupLogistics: from.pickupLogistics || '', pickupDetails: from.pickupDetails || '', addressPhotoUrl: from.addressPhotoUrl || '',
    platformChannel: from.platformChannel || '', platformOrder: shopee ? '' : from.platformOrder || '', orderType: shopee ? '' : from.orderType || '',
    buyerType: shopee ? 'langsung' as const : from.buyerType,
  };
};
/** SO yang tidak pernah ditagih ke pembeli dan bukan order baru */
export const isUnbilled = (o: Maybe): boolean => isSk(o) || isKu(o);
/** Sisa kirim sebagian NT$ 0: uangnya sudah termasuk di SO induk */
export const billedOnParent = (o: Pick<SalesOrder, 'parentOrderId' | 'totalPrice'> | null | undefined): boolean => !!o?.parentOrderId && !((o.totalPrice || 0) > 0);
/** Pengganti metode bayar untuk SO yang tidak ditagih, atau '' */
export const unbilledText = (o: SalesOrder): string => (isUnbilled(o) ? 'Tidak ditagih' : billedOnParent(o) ? 'Ditagih di SO induk' : '');
/** -SK yang nomor order dan resi returnnya belum diisi: disimpan sebagai Dikirim, tampil di Pending */
export const isWaitingReturn = (o: (Maybe & { status?: string }) | null | undefined): boolean => isSk(o) && (o as any)?.status === 'shipped';

const plainCode = (code?: string) => String(code || '').replace(/^#+/, '');
export const tagCode = (code?: string) => `#${plainCode(code)}`;
/** "S261223001" dari "#S261223001-KU2" */
export const rootCode = (code: string): string => plainCode(code).replace(/(-(SK|KU|BL)\d*)+$/, '');
/** "-KU2" dari "#S261223001-KU2" */
export const suffixOf = (code?: string): string => plainCode(code).match(/-(SK|KU|BL)\d*$/)?.[0] || plainCode(code);
/** Kode berikutnya yang belum dipakai: #S261223001-KU, lalu -KU2, -KU3 */
export const freeCode = (code: string, role: Role, taken: Iterable<string>): string => {
  const used = new Set([...taken].map(plainCode)), base = `${rootCode(code)}-${role.toUpperCase()}`;
  let n = 1;
  while (used.has(n > 1 ? `${base}${n}` : base)) n++;
  return `#${n > 1 ? `${base}${n}` : base}`;
};

export const joinNames = (list: string[]): string => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} dan ${list[list.length - 1]}`);
const named = (list: { bookName: string; qty: number }[]) => joinNames(list.map((b) => (b.qty > 1 ? `${b.bookName} × ${b.qty}` : b.bookName)));
const num = (cents: number) => (cents / 100).toLocaleString('en-US', { maximumFractionDigits: 2 });

// ===================================================================== Rencana
export interface SentPick extends Omit<WrongShipBook, 'cost'> { cost?: number }
export interface WrongShipInput {
  choice: WrongShipChoice;
  /** Baris SO yang seharusnya dikirim, dan berapa */
  wanted: { index: number; qty: number }[];
  sent: SentPick[];
  /** Dibeli: buatkan SO untuk buku yang seharusnya */
  wantBl: boolean;
  /** Buku yang terkirim lebih mahal */
  more: 'store' | 'transfer' | 'bl';
  /** Yang ditransfer pembeli (sen), untuk more = transfer */
  addCents: number;
  /** Kosong = catatan otomatis */
  discountNote: string;
  /** Lebih murah dan tidak dibuatkan SO */
  less: 'keep' | 'refund';
}
/** `fee` = biaya platform (iOPEN), hanya untuk -BL. total = subtotal, dikurangi diskon dan fee */
export interface PlannedOrder { items: SalesOrderItem[]; subtotal: number; discount: number; discountNote: string; fee: number; total: number }
export interface WrongShipPlan {
  items: SalesOrderItem[];
  subtotal: number;
  discount: number;
  discountNote: string;
  separateCents: number;
  /** Catatan diskon otomatis, untuk isian jendela. Kosong kalau tidak ada diskon */
  autoNote: string;
  diff: WrongShipDiff;
  /** Harga buku terkirim dikurangi harga buku yang dipesan (hanya Dibeli) */
  gap: number;
  /** Harga buku yang seharusnya dikirim */
  value: number;
  wanted: WrongShip['wanted'];
  sk: PlannedOrder | null;
  ku: PlannedOrder | null;
  bl: PlannedOrder | null;
  bill: { kind: ExtraBill['kind']; cents: number; label: string } | null;
}
export type Body = Pick<SalesOrder, 'items' | 'subtotal' | 'discount' | 'discountNote' | 'separateCents' | 'platformFee'>;

/** Baris yang benar-benar keluar dari SO ini */
export const leaves = (it: Pick<SalesOrderItem, 'markedTertinggal' | 'markedRefund'>): boolean => !it.markedTertinggal && !it.markedRefund;
/** Baris yang bisa ditandai "seharusnya dikirim" */
export const canBeWrong = (it: SalesOrderItem): boolean => leaves(it) && !!it.bookId && it.bookId !== 'unknown' && !it.fromWrongShip && it.qty > 0;

const part = (it: SalesOrderItem, qty: number) => (qty >= it.qty ? it.lineTotal || 0 : Math.round(((it.lineTotal || 0) * qty) / it.qty));
/** Firestore menolak undefined */
const clean = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
const fresh = (it: SalesOrderItem, qty: number, lineTotal: number, unitPrice: number): SalesOrderItem => {
  const { sentVia, replaces, fromWrongShip, markedTertinggal, markedRefund, tertinggalPriceMoved, tertinggalCancelled, splitTo, promoPerUnit, promoFree, ...rest } = it;
  return clean({ ...rest, qty, lineTotal, unitPrice, cogsSnapshot: 0 });
};
/** Bagi `total` ke baris-baris sebanding harganya; baris terakhir menyerap pembulatan */
const spread = (rows: SalesOrderItem[], total: number): SalesOrderItem[] => {
  const sum = rows.reduce((n, r) => n + r.lineTotal, 0);
  let left = total;
  return rows.map((r, i) => {
    const line = i === rows.length - 1 ? left : Math.round(sum ? (total * r.lineTotal) / sum : total / rows.length);
    left -= line;
    return { ...r, lineTotal: line, unitPrice: Math.round(line / r.qty) };
  });
};

const paidOrder = (items: SalesOrderItem[], platformFee = 0, discount = 0): PlannedOrder => {
  const subtotal = items.reduce((n, it) => n + it.lineTotal, 0), fee = Math.min(platformFee || 0, subtotal - discount);
  return { items, subtotal, discount, discountNote: '', fee, total: subtotal - discount - fee };
};

/** `kuCode` ditulis di baris buku yang dipindah ("Dikirim lewat -KU"). Total SO induk tidak pernah berubah. */
export const planWrongShip = (o: Body, input: WrongShipInput, kuCode = ''): WrongShipPlan => {
  const take = new Map(input.wanted.filter((w) => w.qty > 0).map((w) => [w.index, w.qty]));
  const wanted = [...take].map(([index, qty]) => ({ index, qty: Math.min(qty, o.items[index].qty), bookId: o.items[index].bookId, bookName: o.items[index].bookName }));
  const value = wanted.reduce((n, w) => n + part(o.items[w.index], w.qty), 0);
  const base = { subtotal: o.subtotal || 0, discount: o.discount || 0, discountNote: o.discountNote || '', separateCents: o.separateCents || 0 };
  const sentRows = input.sent.map((b): SalesOrderItem => ({
    bookId: b.bookId, bookName: b.bookName, bookCover: b.bookCover || '', unitPrice: b.price, qty: b.qty, lineTotal: b.price * b.qty, cogsSnapshot: b.cost || 0, fromWrongShip: true,
  }));
  const pieces = wanted.map((w) => ({ it: o.items[w.index], qty: w.qty, line: part(o.items[w.index], w.qty) }));
  const wantedNames = named(wanted), sentNames = named(input.sent);
  const empty = { autoNote: '', diff: 'same' as WrongShipDiff, gap: 0, value, wanted, sk: null, ku: null, bl: null, bill: null };

  if (input.choice !== 'buy') {
    const items = o.items.flatMap((it, i) => {
      const qty = Math.min(take.get(i) || 0, it.qty);
      if (!qty) return [it];
      const line = part(it, qty);
      const moved: SalesOrderItem = { ...it, qty, lineTotal: line, cogsSnapshot: 0, markedTertinggal: true, sentVia: kuCode };
      return qty < it.qty ? [{ ...it, qty: it.qty - qty, lineTotal: (it.lineTotal || 0) - line }, moved] : [moved];
    });
    const zero = (rows: SalesOrderItem[]): PlannedOrder => ({ items: rows, subtotal: 0, discount: 0, discountNote: '', fee: 0, total: 0 });
    return {
      ...empty, ...base,
      items: input.choice === 'gift' ? [...items, ...sentRows.map((r) => ({ ...r, lineTotal: 0, isFree: true }))] : items,
      ku: zero(pieces.map((p) => fresh(p.it, p.qty, 0, 0))),
      sk: input.choice === 'return' ? zero(sentRows.map(({ fromWrongShip, ...r }) => ({ ...r, unitPrice: 0, lineTotal: 0 }))) : null,
    };
  }

  const sum = sentRows.reduce((n, r) => n + r.lineTotal, 0), gap = sum - value, d = Math.abs(gap);
  let rows: SalesOrderItem[] = sentRows.map((r) => ({ ...r, replaces: wantedNames }));
  let { subtotal, discount, discountNote, separateCents } = base;
  let diff: WrongShipDiff = 'same', autoNote = '', bill: WrongShipPlan['bill'] = null;
  const blRows = pieces.map((p) => fresh(p.it, p.qty, p.line, p.it.unitPrice));
  let bl: PlannedOrder | null = input.wantBl ? paidOrder(blRows, o.platformFee) : null;
  if (gap > 0) {
    diff = input.more === 'bl' && !bl ? 'store' : input.more;
    if (diff === 'bl') {
      rows = spread(rows, value);
      bl = paidOrder([...blRows, { bookId: 'selisih-salah-kirim', bookName: `Kekurangan ${sentNames}`, bookCover: '', unitPrice: d, qty: 1, lineTotal: d, cogsSnapshot: 0, chargeOnly: true, markedTertinggal: true }], o.platformFee);
    } else {
      const add = diff === 'transfer' ? Math.max(0, Math.min(d, Math.round(input.addCents) || 0)) : 0;
      subtotal += d; separateCents += add; discount += d - add;
      if (d > add) {
        autoNote = `Salah kirim: ${sentNames} (${num(sum)}) dijual seharga ${wantedNames} (${num(value)})`;
        discountNote = [base.discountNote, input.discountNote.trim() || autoNote].filter(Boolean).join('. ');
      }
      if (add) bill = { kind: 'extra', cents: add, label: sentNames };
    }
  } else if (gap < 0) {
    rows = spread(rows, value);
    if (bl) {
      diff = 'bl';
      bl = { ...paidOrder(blRows, o.platformFee, d), discountNote: `Kelebihan bayar ${sentNames} (${num(sum)}) yang dibayar seharga ${wantedNames} (${num(value)})` };
    } else {
      diff = input.less;
      if (diff === 'refund') bill = { kind: 'refund', cents: d, label: sentNames };
    }
  }
  const at = Math.min(...wanted.map((w) => w.index));
  const items = o.items.flatMap((it, i) => {
    const qty = Math.min(take.get(i) || 0, it.qty);
    const kept = !qty ? [it] : qty < it.qty ? [{ ...it, qty: it.qty - qty, lineTotal: (it.lineTotal || 0) - part(it, qty) }] : [];
    return i === at ? [...kept, ...rows] : kept;
  });
  return { ...empty, items, subtotal, discount, discountNote, separateCents, autoNote, diff, gap, bl, bill };
};

/** "Buat SO Buku A" sesudah Dibeli disimpan tanpa SO, atau SO-nya dihapus. Harga penuh, kecuali selisihnya memang dititipkan ke SO itu. */
export const planBuyAgain = (ws: WrongShip, platformFee = 0): PlannedOrder =>
  ws.diff === 'bl' ? planWrongShip({ ...ws.before, platformFee }, { choice: 'buy', wanted: ws.wanted, sent: ws.sent, wantBl: true, more: 'bl', addCents: 0, discountNote: '', less: 'keep' }).bl! : paidOrder(ws.wanted.map((w) => { const it = ws.before.items[w.index]; return fresh(it, w.qty, part(it, w.qty), it.unitPrice); }), platformFee);
/** Isi SO sebelum kejadian terakhir. Diskonnya mengikuti total yang sekarang, karena nominal bisa sudah diubah dari Piutang Usaha. */
export const bodyBefore = (o: SalesOrder): Body => {
  const b = o.wrongShip!.before;
  return {
    items: b.items, subtotal: b.subtotal, separateCents: b.separateCents, discountNote: b.discountNote, platformFee: o.platformFee,
    discount: (o.discount || 0) + (b.subtotal - (o.subtotal || 0)) - (b.separateCents - (o.separateCents || 0)),
  };
};

// ===================================================================== Stok dan jurnal
export interface StockMove {
  bookId: string;
  /** Positif = kembali ke gudang, negatif = keluar */
  qty: number;
  cents: number;
  free: boolean;
}
const outOf = (items: SalesOrderItem[]) => {
  const map = new Map<string, StockMove>();
  for (const it of items) {
    if (!leaves(it)) continue;
    const key = `${it.bookId}|${it.isFree ? 1 : 0}`, m = map.get(key) || { bookId: it.bookId, qty: 0, cents: 0, free: !!it.isFree };
    m.qty += it.qty; m.cents += (it.cogsSnapshot || 0) * it.qty;
    map.set(key, m);
  }
  return map;
};
/** Yang harus dicatat supaya isi SO berubah dari `before` ke `after` */
export const moveBetween = (before: SalesOrderItem[], after: SalesOrderItem[]): StockMove[] => {
  const a = outOf(before), b = outOf(after), none = { qty: 0, cents: 0 };
  return [...new Set([...a.keys(), ...b.keys()])].map((k) => {
    const x = a.get(k) || none, y = b.get(k) || none, m = (a.get(k) || b.get(k))!;
    return { bookId: m.bookId, free: m.free, qty: x.qty - y.qty, cents: Math.round(x.cents - y.cents) };
  }).filter((m) => m.qty || m.cents);
};
/** Perubahan stok gudang per buku */
export const stockChange = (moves: StockMove[]): Map<string, number> => {
  const out = new Map<string, number>();
  for (const m of moves) out.set(m.bookId, (out.get(m.bookId) || 0) + m.qty);
  return new Map([...out].filter(([, n]) => n));
};

export interface PlainLine { account: string; accountCode: string; debit: number; credit: number }
const NAMES: Record<string, string> = { '1201': 'Inventory On Hand', '1202': 'Inventory in Delivery', '5100': 'COGS', '5310': 'Beban Hadiah Pelanggan', '2110': 'Pendapatan Diterima di Muka', '4100': 'Revenue' };
export const line = (code: string, debit: number, credit: number): PlainLine => ({ account: NAMES[code], accountCode: code, debit, credit });
/** SO Dikirim memakai 1202. SO Selesai langsung ke modal (5100) atau hadiah (5310). */
export const moveLines = (moves: StockMove[], completed: boolean): PlainLine[] => {
  const lines: PlainLine[] = [];
  const sum = (test: (m: StockMove) => boolean) => moves.filter(test).reduce((n, m) => n + Math.abs(m.cents), 0);
  const back = (code: string, c: number) => { if (c) lines.push(line('1201', c, 0), line(code, 0, c)); };
  const out = (code: string, c: number) => { if (c) lines.push(line(code, c, 0), line('1201', 0, c)); };
  if (!completed) { back('1202', sum((m) => m.cents > 0)); out('1202', sum((m) => m.cents < 0)); return lines; }
  for (const free of [false, true]) back(free ? '5310' : '5100', sum((m) => m.cents > 0 && m.free === free));
  for (const free of [false, true]) out(free ? '5310' : '5100', sum((m) => m.cents < 0 && m.free === free));
  return lines;
};
export const balanced = (lines: { debit: number; credit: number }[]): boolean => lines.reduce((n, l) => n + l.debit - l.credit, 0) === 0;
/** Isi SO menurut jurnal Selesainya, untuk laporan nilai stok. Buku yang sama digabung supaya jumlahnya tidak hilang. */
export const soldItems = (o: any): any[] => {
  const items: any[] = o.completedItems || o.items || [];
  if (!o.wrongShip && !o.wrongShipHistory?.length && !o.wrongShipOf) return items;
  const map = new Map<string, any>();
  for (const it of items.filter(leaves)) {
    const m = map.get(it.bookId), cost = (it.cogsSnapshot || 0) * it.qty;
    if (m) { m.cogsSnapshot = (m.cogsSnapshot * m.qty + cost) / (m.qty + it.qty); m.qty += it.qty; } else map.set(it.bookId, { ...it, cogsSnapshot: it.cogsSnapshot || 0 });
  }
  return [...map.values()];
};

// ===================================================================== Uang selisih
export const openBills = (o: Pick<SalesOrder, 'extraBills'>): ExtraBill[] => (o.extraBills || []).filter((b) => b.status === 'open');
export const paidBills = (o: Pick<SalesOrder, 'extraBills'>): ExtraBill[] => (o.extraBills || []).filter((b) => b.status === 'paid');
/** Tambahan yang sudah diterima dikurangi kelebihan yang sudah dikembalikan. Tidak termasuk totalPrice. */
export const extraNet = (o: Pick<SalesOrder, 'extraBills'>): number => paidBills(o).reduce((n, b) => n + (b.kind === 'extra' ? b.cents : -b.cents), 0);
/** Uang selisih yang masih di 2110 dan harus menjadi pendapatan waktu SO Selesai */
export const heldLines = (o: Pick<SalesOrder, 'extraBills'>): PlainLine[] => {
  const n = paidBills(o).filter((b) => b.held === '2110').reduce((t, b) => t + (b.kind === 'extra' ? b.cents : -b.cents), 0);
  return n > 0 ? [line('2110', n, 0), line('4100', 0, n)] : n < 0 ? [line('4100', -n, 0), line('2110', 0, -n)] : [];
};
/** Akun lawan kas untuk membalik uang yang sudah dicatat */
export const undoAccount = (b: ExtraBill, completed: boolean): '2110' | '4100' => (b.held === '4100' || completed ? '4100' : '2110');
/** Sudah berpindah dari 2110 ke pendapatan: jurnal uangnya tidak bisa dihapus begitu saja, hanya dikembalikan */
export const canEraseBill = (b: ExtraBill, completed: boolean): boolean => !(b.held === '2110' && completed);

/**
 * Baris yang komisi partnernya dihitung di order ini. Buku yang dikirim ulang (-KU) tetap dihitung di SO induk, dengan harga di
 * induk dan modal di -KU. `waiting` = kirim ulangnya belum berangkat, jadi modalnya belum pasti.
 */
export const commissionRows = (o: SalesOrder, find: (id: string) => SalesOrder | undefined): { items: SalesOrderItem[]; waiting: boolean } => {
  if (isUnbilled(o)) return { items: [], waiting: false };
  let waiting = false;
  const items = (Array.isArray(o.items) ? o.items : []).flatMap((it): SalesOrderItem[] => {
    if (!it.sentVia) return leaves(it) ? [it] : [];
    const ku = find(eventsOf(o).find((w) => w.ku?.code === it.sentVia)?.ku?.id || ''), from = ku?.items?.find((x) => x.bookId === it.bookId);
    if (!ku || !['shipped', 'completed'].includes(ku.status)) waiting = true;
    return [{ ...it, cogsSnapshot: from?.cogsSnapshot || it.cogsSnapshot || 0 }];
  });
  return { items, waiting };
};

// ===================================================================== Boleh atau tidak
type Find = (id: string) => SalesOrder | undefined;
/** Alasan tidak boleh, dan SO yang harus dibuka untuk membereskannya */
export interface Block { title: string; text: string; openId?: string; openCode?: string }
const isPending = (o: SalesOrder) => !o.status || o.status === 'draft';
const STATUS: Record<string, string> = { packed: 'Dikemas', confirmed: 'Dikirim', shipped: 'Dikirim', completed: 'Selesai', returned: 'Return', cancelled: 'dibatalkan' };
export const eventsOf = (o: Pick<SalesOrder, 'wrongShip' | 'wrongShipHistory'>): WrongShip[] => [...(o.wrongShip ? [o.wrongShip] : []), ...[...(o.wrongShipHistory || [])].reverse()];
/**
 * -SK dan -KU yang ditinggalkan Batalkan atau Ganti pilihan: disimpan karena jurnalnya merujuk ke sana, tapi tidak ditampilkan.
 * -SK yang bukunya sudah kembali juga berstatus cancelled, tetapi induknya masih merujuk ke sana, jadi tetap tampil.
 */
export const abandonedIds = (orders: SalesOrder[]): Set<string> => {
  const gone = orders.filter((o) => isUnbilled(o) && o.status === 'cancelled' && !o.diambilAt);
  if (!gone.length) return new Set();
  const byId = new Map(orders.map((o) => [o.id, o]));
  return new Set(gone.filter((o) => {
    const parent = byId.get(o.wrongShipOf!.id);
    return !!parent && !eventsOf(parent).some((w) => w.sk?.id === o.id || w.ku?.id === o.id);
  }).map((o) => o.id));
};
const ofEvent = (o: SalesOrder) => (b: ExtraBill) => b.of === o.wrongShip?.id;

export const startBlock = (o: SalesOrder): string => {
  if (isSk(o)) return 'Order ini hanya untuk buku yang harus kembali.';
  if (o.status !== 'shipped' && o.status !== 'completed') return 'Hanya untuk order Dikirim atau Selesai.';
  return (o.items || []).some(canBeWrong) ? '' : 'Tidak ada buku lain di order ini.';
};
/** Buku yang seharusnya dikirim sudah berjalan di SO-nya sendiri */
const wantedSoBlock = (ws: WrongShip, find: Find): Block | null => {
  for (const ref of [ws.ku, ws.bl]) {
    const so = ref && find(ref.id);
    if (!so) continue;
    const name = named(ws.wanted), openId = so.id, openCode = tagCode(so.orderCode);
    if (!isPending(so)) return { title: `${openCode} sudah ${STATUS[so.status] || so.status}`, text: `${name} untuk pembeli ini sudah ${so.status === 'packed' ? 'dikemas' : 'berjalan'}. Kembalikan ${openCode} ke Pending dulu.`, openId, openCode };
    if ((so.amountPaid || 0) > 0) return { title: `${openCode} sudah dibayar`, text: `Kembalikan uangnya dulu di Penerimaan Transfer, lalu coba lagi.`, openId, openCode };
  }
  return null;
};
const moneyBlock = (o: SalesOrder): Block | null => {
  const paid = paidBills(o).find(ofEvent(o));
  if (!paid) return null;
  return paid.kind === 'extra'
    ? { title: 'Tambahan bayar sudah diterima', text: `Batalkan penerimaan NT$ ${num(paid.cents)} dulu di rincian order ini.` }
    : { title: 'Kelebihan bayar sudah dikembalikan', text: `Batalkan pengembalian NT$ ${num(paid.cents)} dulu di rincian order ini.` };
};
const pickedBlock = (ws: WrongShip, find: Find): Block | null => {
  const sk = ws.sk && find(ws.sk.id);
  if (!ws.returned && !sk?.diambilAt) return null;
  return { title: `${named(ws.sent)} sudah kembali`, text: `Bukunya sudah ditandai Sudah diambil di ${tagCode(ws.sk?.code)}. Kembalikan ${tagCode(ws.sk?.code)} ke Return dulu.`, openId: ws.sk?.id, openCode: tagCode(ws.sk?.code) };
};
const stateBlock = (o: SalesOrder): Block | null =>
  (!o.wrongShip ? { title: 'Tidak ada salah kirim di order ini', text: '' }
    : o.status === 'shipped' || o.status === 'completed' ? null
      : { title: `Order ini ${STATUS[o.status] || 'Pending'}`, text: 'Kembalikan ke Dikirim dulu.' });

/** null = boleh diganti ke `to` */
export const changeBlock = (o: SalesOrder, to: WrongShipChoice, find: Find): Block | null => {
  const ws = o.wrongShip, state = stateBlock(o);
  if (state || !ws) return state;
  if (to === 'buy' && isKu(o)) return { title: 'Order kirim ulang tidak bisa Dibeli', text: `Harganya ada di ${tagCode(o.wrongShipOf!.code)}. Catat sebagai gift atau minta dikembalikan.` };
  const picked = ws.choice === 'return' ? pickedBlock(ws, find) : null;
  if (picked) return picked;
  return to === 'buy' || ws.choice === 'buy' ? wantedSoBlock(ws, find) || moneyBlock(o) : null;
};
/** null = boleh dibatalkan */
export const cancelBlock = (o: SalesOrder, find: Find): Block | null =>
  stateBlock(o) || wantedSoBlock(o.wrongShip!, find) || pickedBlock(o.wrongShip!, find) || moneyBlock(o);

/** Kenapa SO ini tidak bisa mundur satu status, atau '' */
export const revertBlock = (o: SalesOrder): string => {
  if (isWaitingReturn(o)) return `Batalkan atau ganti pilihannya dari ${tagCode(o.wrongShipOf!.code)}.`;
  if (isUnbilled(o) && o.status === 'cancelled' && o.precedingStatus !== 'returned') return `Order ini batal karena pilihan di ${tagCode(o.wrongShipOf!.code)} diganti.`;
  if (o.status === 'completed' && o.completedItems) return o.wrongShip ? 'Isi order ini dikoreksi lewat Salah Kirim sesudah Selesai. Batalkan salah kirim dulu.' : 'Isi order ini pernah dikoreksi sesudah Selesai, jadi tidak bisa kembali ke Dikirim.';
  if (o.status === 'completed' && o.extraLocked) return 'Uang selisih order ini dibalik sesudah Selesai, jadi tidak bisa kembali ke Dikirim.';
  if (o.status === 'shipped' && o.wrongShip) return 'Batalkan salah kirim dulu, baru order ini bisa kembali ke Dikemas.';
  return '';
};
/** Kenapa SO ini tidak bisa ditandai Return, atau '' */
export const returnBlock = (o: SalesOrder): string => {
  const back = eventsOf(o).find((w) => w.choice === 'return');
  if (back) return `${named(back.sent)} sudah diurus di ${tagCode(back.sk?.code)}, jadi order ini tidak perlu Return.`;
  const paid = paidBills(o)[0];
  return paid ? `Ada uang selisih NT$ ${num(paid.cents)} yang sudah dicatat. ${paid.kind === 'extra' ? 'Kembalikan' : 'Batalkan pengembaliannya'} dulu di rincian order ini.` : '';
};
/** Kenapa SO ini tidak bisa dihapus atau dibatalkan sendiri, atau '' */
export const removeBlock = (o: SalesOrder): string =>
  (o.wrongShip ? 'Batalkan salah kirim di order ini dulu.'
    : isUnbilled(o) ? `Order ini bagian dari salah kirim ${tagCode(o.wrongShipOf!.code)}. Batalkan atau ganti pilihannya dari sana.` : '');

// ===================================================================== Teks
export type TagTone = 'amber' | 'green' | 'blue' | 'red';
export const wrongShipTag = (o: SalesOrder): { text: string; tone: TagTone } | null => {
  switch (roleOf(o)) {
    case 'sk': return { text: 'Salah kirim', tone: 'red' };
    case 'ku': return { text: 'Kirim ulang', tone: 'blue' };
    case 'bl': return { text: 'Beli lagi', tone: 'green' };
  }
  const ws = o.wrongShip;
  if (!ws) {
    if (o.parentOrderId) return { text: 'Sisa kirim', tone: 'blue' };
    const split = !!o.childOrderIds?.length && (o.items || []).some((it) => it.markedTertinggal && !it.tertinggalCancelled && !it.sentVia && !it.chargeOnly);
    return split ? { text: 'Dikirim sebagian', tone: 'amber' } : null;
  }
  if (ws.choice === 'return') return ws.returned ? { text: 'Buku sudah kembali', tone: 'green' } : { text: 'Menunggu buku kembali', tone: 'amber' };
  return { text: ws.choice === 'gift' ? 'Ada gift' : 'Buku diganti', tone: 'amber' };
};
/** Keterangan baris buku yang berasal dari salah kirim, atau '' */
export const itemNote = (it: SalesOrderItem, o?: SalesOrder): string => {
  if (it.sentVia) return `Dikirim lewat ${suffixOf(it.sentVia)}`;
  if (it.chargeOnly) return `Dari salah kirim${o?.wrongShipOf ? ` ${tagCode(o.wrongShipOf.code)}` : ''}`;
  if (it.fromWrongShip) return it.isFree ? 'Gratis, dari salah kirim' : `Menggantikan ${it.replaces || 'buku lain'}`;
  return '';
};
export const CHOICE_TEXT: Record<WrongShipChoice, string> = { gift: 'Jadikan gift', return: 'Minta dikembalikan', buy: 'Dibeli pembeli' };
/** Kalimat riwayat, mis. "Salah kirim: Buku B dijadikan gift, Buku A dikirim ulang lewat #S261223001-KU" */
export const eventText = (ws: Pick<WrongShip, 'choice' | 'wanted' | 'sent' | 'ku' | 'bl' | 'sk'>): string => {
  const b = named(ws.sent), a = named(ws.wanted);
  if (ws.choice === 'buy') return `Salah kirim: ${b} dibeli pembeli, menggantikan ${a}${ws.bl ? `. ${a} dipesan lagi lewat ${tagCode(ws.bl.code)}` : ''}`;
  return `Salah kirim: ${b} ${ws.choice === 'gift' ? 'dijadikan gift' : `diminta kembali (${tagCode(ws.sk?.code)})`}, ${a} dikirim ulang lewat ${tagCode(ws.ku?.code)}`;
};
/** SO lain yang terkait, untuk panel */
export const relatedOrders = (o: SalesOrder, find: Find): SalesOrder[] => {
  const home = o.wrongShipOf ? find(o.wrongShipOf.id) : o;
  const ids = [...(home && home.id !== o.id ? [home.id] : []), ...(home ? eventsOf(home).flatMap((w) => [w.sk, w.ku, w.bl]) : []).flatMap((r) => (r ? [r.id] : [])), ...eventsOf(o).flatMap((w) => [w.sk, w.ku, w.bl]).flatMap((r) => (r ? [r.id] : []))];
  if (o.parentOrderId) ids.unshift(o.parentOrderId);
  ids.push(...(o.childOrderIds || []));
  return [...new Set(ids)].filter((id) => id !== o.id).flatMap((id) => { const so = find(id); return so ? [so] : []; });
};

/** Harga buku menurut jenis order, sama dengan form order */
export const priceFor = (o: Pick<SalesOrder, 'buyerType' | 'platformChannel'>, b: { shopeePrice?: number; resellerPrice?: number; generalPrice?: number }): number =>
  (o.buyerType === 'marketplace' || o.platformChannel === 'Shopee' ? b.shopeePrice : o.buyerType === 'reseller' ? b.resellerPrice : 0) || b.generalPrice || 0;
