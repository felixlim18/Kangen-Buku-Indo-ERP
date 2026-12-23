// Menulis Salah Kirim ke Firestore: simpan, ganti pilihan, batalkan, SO Buku A, resi return, dan uang selisih.
// Isi SO, stok, ledger stok, jurnal, dan SO baru selalu dalam satu transaksi. Hitungannya di wrong-ship.ts.
// Rencana disusun dari data yang baru dibaca; di dalam transaksi hanya dipastikan datanya belum berubah, lalu ditulis.
import { collection, doc, getDoc, getDocs, query, runTransaction, Timestamp, where, type DocumentReference, type Transaction } from 'firebase/firestore';
import type { ExtraBill, SalesOrder, SalesOrderItem, WrongShip } from '../types';
import { logActivity } from './activity-logger';
import { toLocalDateStr } from './date-utils';
import { at, assertOpen } from './expense-posting';
import { db } from './firebase';
import { AUTO_ACCOUNTS, ensureAutoAccountExists } from './journalAuto';
import { getNextJournalIds } from './journalUtils';
import { getMovingAverageLandedCost } from './landed-cost';
import { sanitizeResiNumber } from './sales-logistics-utils';
import { logSoWith } from './so-activity';
import { planReceive, receiveLines, reverseLines, type Cash, type Line } from './transfer-income';
import {
  balanced, bodyBefore, cancelBlock, canEraseBill, changeBlock, CHOICE_TEXT, eventText, EXTRA_PAY_REF, EXTRA_REFUND_REF, freeCode, isKu, isSk, leaves, line, moveBetween,
  moveLines, planBuyAgain, planWrongShip, rootCode, startBlock, stockChange, tagCode, undoAccount, WRONG_SHIP_REF,
  type Block, type Body, type PlannedOrder, type StockMove, type WrongShipInput, type WrongShipPlan,
} from './wrong-ship';

const soRef = (id: string) => doc(db, 'salesOrders', id);
const invRef = (id: string) => doc(db, 'inventory', id);
const journalRef = (id: string) => doc(db, 'journalEntries', id);
const newId = (name: string) => doc(collection(db, name)).id;
const nt = (cents: number) => `NT$ ${(cents / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
const clean = (o: Record<string, any>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
const fail = (b: Block) => new Error([b.title, b.text].filter(Boolean).join('. '));
const read = async (id: string): Promise<SalesOrder> => {
  const snap = await getDoc(soRef(id));
  if (!snap.exists()) throw new Error('Order tidak ditemukan.');
  return { ...(snap.data() as SalesOrder), id };
};
const docsOf = async (name: string, refId: string) => (await getDocs(query(collection(db, name), where('refId', '==', refId)))).docs;
const all = async (name: string) => (await getDocs(collection(db, name))).docs.map((d) => d.data());
/** JSON dengan kolom diurutkan. Firestore tidak menjamin urutan kolom di dalam map, jadi isi yang sama bisa datang dengan urutan berbeda. */
const json = (v: unknown) => JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
/** Yang menentukan rencana. Kalau salah satunya berubah di antara baca dan tulis, tidak ada yang dicatat. */
const print = (o: SalesOrder) => json([o.status, o.items, o.subtotal, o.discount, o.separateCents, o.totalPrice, o.amountPaid || 0, o.wrongShip?.id, o.wrongShip?.choice, o.wrongShip?.bl?.id, o.extraBills?.map((b) => [b.id, b.status]), !!o.diambilAt]);
const CHANGED = 'Order ini baru saja berubah di perangkat lain. Tutup jendela ini dan coba lagi.';

/** Modal satuan buku saat ini, dengan rumus yang sama seperti waktu order dikirim */
const costsOf = async (bookIds: string[]): Promise<Map<string, number>> => {
  const out = new Map<string, number>();
  if (!bookIds.length) return out;
  const [pos, journals, ledgers, orders, freights] = await Promise.all([
    getDocs(query(collection(db, 'purchaseOrders'), where('status', '==', 'received'))).then((s) => s.docs.map((d) => d.data())), all('journalEntries'), all('inventoryLedger'), all('salesOrders'), all('freightIn'),
  ]);
  for (const id of new Set(bookIds)) {
    const inv = (await getDoc(invRef(id))).data();
    out.set(id, getMovingAverageLandedCost(id, pos, journals, ledgers, orders, freights, inv?.initialStock || 0, inv?.movingAverageCost || 0) || inv?.movingAverageCost || 0);
  }
  return out;
};
const codesLike = async (code: string): Promise<string[]> => {
  const root = rootCode(code);
  const lists = await Promise.all(['#', ''].map((p) => getDocs(query(collection(db, 'salesOrders'), where('orderCode', '>=', `${p}${root}`), where('orderCode', '<=', `${p}${root}\uf8ff`)))));
  return lists.flatMap((s) => s.docs.map((d) => d.data().orderCode));
};

// ===================================================================== SO baru
const newOrder = (from: SalesOrder, role: 'sk' | 'ku' | 'bl', code: string, p: PlannedOrder, uid: string, o: { pay?: 'COD' | 'Transfer'; returnShipping?: boolean }): SalesOrder => {
  const now = Timestamp.now(), shopee = from.buyerType === 'marketplace' || (!from.buyerType && from.platformChannel === 'Shopee' && !from.phoneNumber);
  const free = role !== 'bl';
  return clean({
    id: newId('salesOrders'), orderCode: code, orderDate: now, createdAt: now, updatedAt: now, createdBy: uid,
    customerName: from.customerName || '', customerPlatformName: from.customerPlatformName || '', phoneNumber: from.phoneNumber || '',
    pickupLogistics: from.pickupLogistics || '', pickupDetails: from.pickupDetails || '', addressPhotoUrl: from.addressPhotoUrl || '',
    platformChannel: from.platformChannel || '', platformOrder: shopee ? '' : from.platformOrder || '', orderType: shopee ? '' : from.orderType || '',
    // Kiriman ulang untuk pembeli Shopee tidak lewat Shopee: telepon dan alamatnya harus bisa diisi di form
    buyerType: shopee ? 'langsung' : from.buyerType,
    partnerId: from.partnerId, partnerName: from.partnerName, komisiMode: from.komisiMode, komisiValue: from.komisiValue,
    customerNote: from.customerNote || '', orderNumber: '', estimatedShippingDate: '', isDraft: false,
    items: p.items, subtotal: p.subtotal, discount: p.discount, discountNote: p.discountNote || undefined, platformFee: p.fee, totalPrice: p.total,
    paymentMethod: free ? 'Transfer' : o.pay || 'COD', paymentStatus: free ? 'paid' : 'unpaid', amountPaid: 0,
    wrongShipOf: { id: from.id, code: from.orderCode, role },
    // -SK dan -KU bukan pembelian: jangan sampai Cloud Function sendMetaPurchaseEvent mengirimnya ke Meta
    ...(free ? { sudahDikirimKeMeta: true } : {}),
    ...(role === 'sk' ? { status: 'shipped', shippedAt: from.shippedAt || now, returnShipping: !!o.returnShipping } : { status: 'draft' }),
  }) as SalesOrder;
};

// ===================================================================== Satu simpanan
interface Child { order: SalesOrder; what: 'remove' | 'cancel' }
interface Work {
  live: SalesOrder;
  /** Isi baru SO induk dan kolom lain yang ikut berubah */
  items: SalesOrderItem[];
  fields: Record<string, any>;
  /** Buku yang ada di SO sejak dikirim: catatan stoknya memakai tanggal kirim */
  original: SalesOrderItem[];
  create: SalesOrder[];
  drop: Child[];
  names: Map<string, string>;
  /** Stok gudang menurut layar; inventory.endingStock bisa tertinggal */
  physical?: Record<string, number>;
  text: string;
  uid: string;
}
const skMoves = (o: SalesOrder, sign: 1 | -1): StockMove[] => o.items.map((it) => ({ bookId: it.bookId, free: false, qty: sign * it.qty, cents: Math.round(sign * (it.cogsSnapshot || 0) * it.qty) }));

const commit = async (w: Work): Promise<void> => {
  const { live, uid } = w, done = live.status === 'completed', today = toLocalDateStr(), now = Timestamp.now();
  await assertOpen(today);
  const moves = moveBetween(live.items, w.items), sk = w.create.find(isSk), oldSk = w.drop.find((c) => isSk(c.order))?.order;
  const books = [
    { id: live.id, code: live.orderCode, what: 'Salah kirim', refType: WRONG_SHIP_REF, moves, done },
    ...(oldSk ? [{ id: oldSk.id, code: oldSk.orderCode, what: 'Salah kirim dibatalkan', refType: WRONG_SHIP_REF, moves: skMoves(oldSk, 1), done: false }] : []),
    ...(sk ? [{ id: sk.id, code: sk.orderCode, what: 'Barang Dikirim (salah kirim)', refType: 'sales_order_shipped', moves: skMoves(sk, -1), done: false }] : []),
  ].map((b) => ({ ...b, lines: moveLines(b.moves, b.done) })).filter((b) => b.lines.length);
  for (const b of books) if (!balanced(b.lines)) throw new Error('Jurnalnya tidak seimbang, jadi tidak dicatat.');
  if (books.some((b) => b.lines.some((l) => l.accountCode === '5310'))) await ensureAutoAccountExists(AUTO_ACCOUNTS.BEBAN_HADIAH_PELANGGAN);
  const ids = await getNextJournalIds(today, books.length);

  // Stok per buku: `stock` = di gudang, `out` = dalam pengiriman
  const stock = stockChange([...moves, ...(oldSk ? skMoves(oldSk, 1) : []), ...(sk ? skMoves(sk, -1) : [])]);
  const out = new Map([...stockChange([...(done ? [] : moves), ...(oldSk ? skMoves(oldSk, 1) : []), ...(sk ? skMoves(sk, -1) : [])])].map(([id, n]) => [id, -n]));
  const affected = new Set(moves.map((m) => m.bookId));
  const touched = [...new Set([...stock.keys(), ...out.keys(), ...affected, ...(sk?.items || []).map((it) => it.bookId)])];
  const isMove = (t: string) => ['PACKED', 'DISPATCHED', 'sale_shipped', 'COMPLETED_SALE', 'COMPLETED (SALE)'].includes(t);
  const oldLedgers: DocumentReference[] = [
    ...(await docsOf('inventoryLedger', live.id)).filter((d) => isMove(d.data().type) && affected.has(d.data().bookId)).map((d) => d.ref),
    ...(oldSk ? (await docsOf('inventoryLedger', oldSk.id)).filter((d) => isMove(d.data().type)).map((d) => d.ref) : []),
  ];

  await runTransaction(db, async (tx) => {
    const same = async (o: SalesOrder) => { const s = await tx.get(soRef(o.id)); if (!s.exists() || print({ ...(s.data() as SalesOrder), id: o.id }) !== print(o)) throw new Error(CHANGED); };
    await same(live);
    for (const c of w.drop) await same(c.order);
    const inv = new Map<string, any>();
    for (const id of touched) {
      const d = (await tx.get(invRef(id))).data();
      if (!d) throw new Error(`${w.names.get(id) || 'Buku ini'} belum pernah masuk stok. Terima pembeliannya dulu di Purchase Orders.`);
      inv.set(id, d);
    }
    const left = (id: string) => (w.physical?.[id] ?? inv.get(id).endingStock ?? 0) + (stock.get(id) || 0);
    for (const id of touched) if ((stock.get(id) || 0) < 0 && left(id) < 0) {
      throw new Error(`Stok ${w.names.get(id) || 'buku ini'} di sistem tidak cukup: ada ${left(id) - stock.get(id)!}, yang terkirim ${-stock.get(id)!}. Betulkan stoknya dulu di Stok & Value.`);
    }
    for (const id of touched) {
      const d = inv.get(id), n = stock.get(id) || 0, end = n ? left(id) : d.endingStock || 0;
      tx.update(invRef(id), {
        endingStock: end, readyStock: Math.max(0, (d.readyStock || 0) + n), totalDispatched: Math.max(0, (d.totalDispatched || 0) - n), shippedStock: Math.max(0, (d.shippedStock || 0) + (out.get(id) || 0)),
        totalInventoryValue: Math.round(end * (d.movingAverageCost || 0)), stockStatus: end > 0 ? 'in_stock' : 'sold_out', lastUpdated: now,
      });
    }
    oldLedgers.forEach((r) => tx.delete(r));
    const ledger = (order: SalesOrder, items: SalesOrderItem[], type: string, when: (it: SalesOrderItem) => any) => items.filter(leaves).forEach((it) => {
      const id = newId('inventoryLedger');
      tx.set(doc(db, 'inventoryLedger', id), {
        id, bookId: it.bookId, type, qtyDelta: -it.qty, unitCost: it.cogsSnapshot || 0, refCollection: 'salesOrders', refId: order.id, balanceAfter: Math.max(0, left(it.bookId)), movingAvgAfter: it.cogsSnapshot || 0, timestamp: when(it), userId: uid,
        ...(type === 'COMPLETED_SALE' ? { unitLanded: it.cogsSnapshot || 0 } : {}),
      });
    });
    const mine = w.items.filter((it) => affected.has(it.bookId)), first = new Set(w.original.filter(leaves).map((it) => it.bookId));
    ledger(live, mine, 'DISPATCHED', (it) => (first.has(it.bookId) && live.shippedAt) || now);
    if (done) ledger(live, mine, 'COMPLETED_SALE', (it) => (first.has(it.bookId) && live.completedAt) || now);
    if (sk) ledger(sk, sk.items, 'DISPATCHED', () => now);

    books.forEach((b, i) => tx.set(journalRef(ids[i]), {
      id: ids[i], date: now, description: `Sales Order ${b.code} - ${b.what}`, lines: b.lines, refType: b.refType, refId: b.id, isAuto: true, createdAt: now,
      // Koreksi sesudah Selesai: laporan nilai stok memindahkan bukunya sebesar ini
      ...(b.done ? { stockMoves: b.moves.map(({ bookId, qty, cents }) => ({ bookId, qty, cents })) } : {}),
    }));
    w.create.forEach((o) => tx.set(soRef(o.id), o));
    w.drop.forEach((c) => (c.what === 'remove' ? tx.delete(soRef(c.order.id)) : tx.update(soRef(c.order.id), { status: 'cancelled', cancelledAt: now, updatedAt: now })));
    tx.update(soRef(live.id), { ...w.fields, items: w.items, updatedAt: now });
  });
  logSoWith(live, 'UPDATE', w.text, { sensitive: true });
};

const namesOf = (...lists: { bookId: string; bookName: string }[][]) => new Map(lists.flat().map((b) => [b.bookId, b.bookName]));
/** SO Pending yang tidak dipakai lagi dihapus. Kalau pernah punya jurnal, dibatalkan saja supaya jurnalnya tetap punya order. */
const dropOf = async (ref: { id: string } | null | undefined): Promise<Child[]> => {
  if (!ref) return [];
  const snap = await getDoc(soRef(ref.id));
  if (!snap.exists() || snap.data().status === 'cancelled') return [];
  const order = { ...(snap.data() as SalesOrder), id: ref.id };
  return [{ order, what: isSk(order) || (await docsOf('journalEntries', ref.id)).length ? 'cancel' : 'remove' }];
};
/** Isi SO waktu Selesai, disimpan sebelum koreksi pertama dan dihapus kalau isinya sudah sama lagi */
const soldFields = (live: SalesOrder, items: SalesOrderItem[]) => {
  if (live.status !== 'completed') return {};
  const sold = live.completedItems || live.items;
  return { completedItems: json(sold) === json(items) ? null : sold };
};
const planFields = (live: SalesOrder, p: WrongShipPlan, ws: WrongShip, kept: ExtraBill[]) => ({
  subtotal: p.subtotal, discount: p.discount, discountNote: p.discountNote, separateCents: p.separateCents, wrongShip: ws, ...soldFields(live, p.items),
  extraBills: [...kept, ...(p.bill ? [{ id: newId('salesOrders'), of: ws.id, ...p.bill, status: 'open', at: Timestamp.now() } as ExtraBill] : [])],
});

export interface SaveOptions {
  uid: string;
  /** Bayar SO Buku A (Dibeli) */
  pay: 'COD' | 'Transfer';
  /** Ongkir return ditanggung toko (Minta dikembalikan) */
  returnShipping: boolean;
  physical?: Record<string, number>;
}
export interface Saved { created: SalesOrder[]; bill: ExtraBill | null }

const build = async (live: SalesOrder, body: Body, input: WrongShipInput, o: SaveOptions, old: WrongShip | null): Promise<{ plan: WrongShipPlan; ws: WrongShip; create: SalesOrder[]; drop: Child[] }> => {
  const code = tagCode(live.orderCode), taken = await codesLike(live.orderCode);
  const buy = input.choice === 'buy', keepKu = !buy && old?.ku ? old.ku : null;
  const plan = planWrongShip(body, input, buy ? '' : keepKu?.code || freeCode(code, 'ku', taken)), create: SalesOrder[] = [];
  const make = (role: 'sk' | 'ku' | 'bl', p: PlannedOrder | null) => {
    if (!p) return null;
    const so = newOrder(live, role, freeCode(code, role, taken), p, o.uid, o);
    create.push(so);
    return { id: so.id, code: so.orderCode };
  };
  const ws: WrongShip = {
    id: old?.id || newId('salesOrders'), choice: input.choice, wanted: plan.wanted, diff: plan.diff,
    sent: input.sent.map((b) => ({ bookId: b.bookId, bookName: b.bookName, bookCover: b.bookCover || '', qty: b.qty, price: b.price, cost: b.cost || 0 })),
    before: { items: body.items, subtotal: body.subtotal || 0, discount: body.discount || 0, discountNote: body.discountNote || '', separateCents: body.separateCents || 0 },
    sk: make('sk', plan.sk), ku: keepKu || make('ku', plan.ku), bl: make('bl', plan.bl), at: old?.at || Timestamp.now(), by: old?.by || o.uid,
  };
  const drop = old ? [...(await dropOf(old.sk)), ...(buy ? await dropOf(old.ku) : []), ...(await dropOf(old.bl))] : [];
  return { plan, ws, create, drop };
};
const billOf = (fields: { extraBills: ExtraBill[]; wrongShip: WrongShip }) => fields.extraBills.find((b) => b.status === 'open' && b.of === fields.wrongShip.id) || null;

/** Catat salah kirim. `order` = yang terlihat di jendela; kalau isinya sudah lain, ditolak. */
export async function saveWrongShip(order: SalesOrder, input: WrongShipInput, o: SaveOptions): Promise<Saved> {
  const live = await read(order.id), no = startBlock(live);
  if (no) throw new Error(no);
  if (JSON.stringify([live.status, live.items.map((it) => [it.bookId, it.qty])]) !== JSON.stringify([order.status, order.items.map((it) => [it.bookId, it.qty])])) throw new Error(CHANGED);
  if (!input.wanted.length || !input.sent.length) throw new Error('Pilih bukunya dulu.');
  if (input.choice === 'buy' && isKu(live)) throw new Error('Order kirim ulang tidak bisa Dibeli.');
  const cost = await costsOf(input.sent.map((b) => b.bookId));
  const { plan, ws, create } = await build(live, live, { ...input, sent: input.sent.map((b) => ({ ...b, cost: cost.get(b.bookId) || 0 })) }, o, null);
  const fields = { ...planFields(live, plan, ws, live.extraBills || []), ...(live.wrongShip ? { wrongShipHistory: [...(live.wrongShipHistory || []), live.wrongShip] } : {}) };
  await commit({ live, items: plan.items, fields, original: live.items, create, drop: [], names: namesOf(live.items, input.sent), physical: o.physical, text: eventText(ws), uid: o.uid });
  return { created: create, bill: billOf(fields) };
}

const childrenOf = async (ws: WrongShip) => {
  const list = (await Promise.all([ws.sk, ws.ku, ws.bl].flatMap((r) => (r ? [getDoc(soRef(r.id))] : [])))).filter((s) => s.exists()).map((s) => ({ ...(s.data() as SalesOrder), id: s.id }));
  return (id: string) => list.find((x) => x.id === id);
};

/** Ganti pilihan. Buku dan modalnya tetap yang dicatat pertama kali; `input` hanya dipakai pilihan dan cara selisihnya. */
export async function changeWrongShip(order: SalesOrder, input: Omit<WrongShipInput, 'wanted' | 'sent'>, o: SaveOptions): Promise<Saved> {
  const live = await read(order.id), old = live.wrongShip;
  if (!old) throw new Error(CHANGED);
  const no = changeBlock(live, input.choice, await childrenOf(old));
  if (no) throw fail(no);
  if (old.choice === input.choice) throw new Error('Pilihannya masih sama.');
  const { plan, ws, create, drop } = await build(live, bodyBefore(live), { ...input, wanted: old.wanted, sent: old.sent }, o, old);
  const fields = planFields(live, plan, ws, (live.extraBills || []).filter((b) => b.of !== old.id));
  await commit({ live, items: plan.items, fields, original: old.before.items, create, drop, names: namesOf(live.items, old.sent, old.before.items), physical: o.physical, text: `Pilihan diganti dari ${CHOICE_TEXT[old.choice]} ke ${CHOICE_TEXT[ws.choice]}. ${eventText(ws)}`, uid: o.uid });
  return { created: create, bill: billOf(fields) };
}

/** Salah catat: SO induk, stok, dan SO barunya kembali seperti semula. */
export async function cancelWrongShip(order: SalesOrder, uid: string, physical?: Record<string, number>): Promise<void> {
  const live = await read(order.id), old = live.wrongShip;
  if (!old || old.id !== order.wrongShip?.id) throw new Error(CHANGED);
  const no = cancelBlock(live, await childrenOf(old));
  if (no) throw fail(no);
  const body = bodyBefore(live), history = [...(live.wrongShipHistory || [])], prev = history.pop() || null;
  await commit({
    live, items: body.items, original: body.items, create: [], drop: [...(await dropOf(old.sk)), ...(await dropOf(old.ku)), ...(await dropOf(old.bl))],
    fields: {
      subtotal: body.subtotal, discount: body.discount, discountNote: body.discountNote, separateCents: body.separateCents, wrongShip: prev, wrongShipHistory: history,
      extraBills: (live.extraBills || []).filter((b) => b.of !== old.id), ...soldFields(live, body.items),
    },
    names: namesOf(live.items, old.sent, old.before.items), physical, text: 'Salah kirim dibatalkan', uid,
  });
}

/** "Buat SO Buku A" sesudah Dibeli disimpan tanpa SO-nya */
export async function createBuyAgain(order: SalesOrder, o: Pick<SaveOptions, 'uid' | 'pay'>): Promise<SalesOrder> {
  const live = await read(order.id), ws = live.wrongShip;
  if (!ws || ws.choice !== 'buy') throw new Error(CHANGED);
  const so = newOrder(live, 'bl', freeCode(live.orderCode, 'bl', await codesLike(live.orderCode)), planBuyAgain(ws, live.platformFee), o.uid, o);
  await runTransaction(db, async (tx) => {
    const now = (await tx.get(soRef(live.id))).data() as SalesOrder | undefined;
    if (!now?.wrongShip || now.wrongShip.id !== ws.id || now.wrongShip.choice !== 'buy') throw new Error(CHANGED);
    const made = now.wrongShip.bl && (await tx.get(soRef(now.wrongShip.bl.id))).data();
    if (made && made.status !== 'cancelled') throw new Error(`Sudah dibuatkan ${tagCode(made.orderCode)}.`);
    tx.set(soRef(so.id), so);
    tx.update(soRef(live.id), { 'wrongShip.bl': { id: so.id, code: so.orderCode }, updatedAt: Timestamp.now() });
  });
  logSoWith(live, 'UPDATE', `${ws.wanted.map((w) => w.bookName).join(', ')} dipesan lagi lewat ${tagCode(so.orderCode)}`);
  return so;
}

// ===================================================================== Buku yang harus kembali
/** Nomor order dan resi return terisi: -SK pindah ke Return */
export async function saveReturnResi(order: SalesOrder, v: { orderNumber: string; resi: string; returnShipping: boolean }): Promise<void> {
  const orderNumber = v.orderNumber.trim(), resi = sanitizeResiNumber(v.resi);
  if (!orderNumber || !resi) throw new Error('Isi nomor order dan resinya dulu.');
  await runTransaction(db, async (tx) => {
    const live = (await tx.get(soRef(order.id))).data() as SalesOrder | undefined, now = Timestamp.now();
    if (!live || !isSk(live) || live.status !== 'shipped') throw new Error(CHANGED);
    tx.update(soRef(order.id), { status: 'returned', returnedAt: now, updatedAt: now, orderNumber, returnShipping: v.returnShipping, shipment: { orderNumber, shippingNumber: resi, shippingDate: now, arrangedAt: now } });
  });
  logSoWith(order, 'STATUS', 'Resi return diisi, pindah ke Return');
}
/** Tandai di SO induk bahwa bukunya sudah kembali (atau belum lagi, kalau "Sudah diambil" dibatalkan) */
export async function markReturned(sk: SalesOrder, returned: boolean): Promise<void> {
  if (!isSk(sk)) return;
  await runTransaction(db, async (tx) => {
    const ref = soRef(sk.wrongShipOf!.id), home = (await tx.get(ref)).data() as SalesOrder | undefined;
    if (!home) return;
    const set = (w: WrongShip) => (w.sk?.id === sk.id ? { ...w, returned } : w);
    tx.update(ref, { ...(home.wrongShip ? { wrongShip: set(home.wrongShip) } : {}), ...(home.wrongShipHistory ? { wrongShipHistory: home.wrongShipHistory.map(set) } : {}) });
  });
}

// ===================================================================== Uang selisih
export interface MoneyInput { date: string; cash: Cash; /** NT$ atau rupiah yang diketik */ value: number; rate: number; note: string }
const cashAcc = (c: Cash) => (c === '1102' ? AUTO_ACCOUNTS.CASH_RUPIAH : AUTO_ACCOUNTS.CASH_NTD);
/** Sebelum Selesai uangnya di 2110, sesudahnya langsung ke pendapatan */
const toHeld = (lines: Line[], held: '2110' | '4100') => (held === '2110' ? lines : lines.map((l) => (l.accountCode === '2110' ? { ...l, account: line('4100', 0, 0).account, accountCode: '4100' } : l)));
const rpOf = (lines: Line[], cash: Cash) => { const l = lines.find((x) => x.accountCode === cash)!; return cash === '1102' ? (l.originalDebitIDR || 0) + (l.originalCreditIDR || 0) : l.debit + l.credit; };
const accountsFor = async (cash: Cash, lines: Line[]) => {
  await ensureAutoAccountExists(cashAcc(cash));
  await ensureAutoAccountExists(AUTO_ACCOUNTS.PENDAPATAN_DITERIMA_DI_MUKA);
  await ensureAutoAccountExists(AUTO_ACCOUNTS.REVENUE);
  if (lines.some((l) => l.accountCode === '5500')) await ensureAutoAccountExists(AUTO_ACCOUNTS.BEBAN_LAIN_LAIN);
};
const post = (tx: Transaction, o: SalesOrder, p: { id: string; date: string; text: string; refType: string; lines: Line[]; cash: Cash; into: boolean; note: string; rate: number }) => {
  if (!balanced(p.lines)) throw new Error('Jurnalnya tidak seimbang, jadi tidak dicatat.');
  const description = `${tagCode(o.orderCode)} - ${p.text}`, cf = newId('cashFlow');
  tx.set(journalRef(p.id), {
    id: p.id, date: at(p.date), description, refType: p.refType, refId: o.id, isAuto: true, createdAt: Timestamp.now(), lines: p.lines,
    ...(p.cash === '1102' && p.rate > 0 ? { exchangeRate: p.rate } : {}), ...(p.note ? { transferNote: p.note } : {}),
  });
  tx.set(doc(db, 'cashFlow', cf), {
    id: cf, date: at(p.date), ledger: p.cash === '1102' ? 'IDR' : 'NTD', direction: p.into ? 'inflow' : 'outflow', amount: rpOf(p.lines, p.cash), notes: description, category: 'operating', accountCode: p.cash, refId: o.id, journalId: p.id,
  });
};
const liveBill = async (tx: Transaction, orderId: string, billId: string, status: ExtraBill['status']) => {
  const snap = await tx.get(soRef(orderId)), live = { ...(snap.data() as SalesOrder), id: orderId };
  const bill = snap.exists() ? (live.extraBills || []).find((b) => b.id === billId) : undefined;
  if (!bill || bill.status !== status) throw new Error(CHANGED);
  return { live, bill };
};
const swap = (list: ExtraBill[] | undefined, id: string, by: ExtraBill[]) => (list || []).flatMap((b) => (b.id === id ? by : [b]));

/** Catat uang selisih: pembeli menambah (extra) atau kelebihannya dikembalikan (refund). Total SO tidak berubah. */
export async function payBill(order: SalesOrder, billId: string, v: MoneyInput): Promise<void> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v.date)) throw new Error('Tanggal belum diisi.');
  if (v.cash === '1102' && !(v.rate > 0)) throw new Error('Kurs rupiah belum ada.');
  await assertOpen(v.date);
  const seen = (order.extraBills || []).find((b) => b.id === billId);
  if (!seen) throw new Error(CHANGED);
  const plan = planReceive({ left: seen.cents, cash: v.cash, value: v.value, rate: v.rate, mode: 'tagih' }), into = seen.kind === 'extra';
  if (!(plan.cashCents > 0)) throw new Error('Isi jumlahnya dulu.');
  if (!into && plan.leftAfter > 0) throw new Error(`Yang harus dikembalikan ${nt(seen.cents)}.`);
  if (plan.kind === 'lebih') throw new Error(`Lebih besar dari ${nt(seen.cents)}. Cek lagi jumlahnya.`);
  const base = receiveLines(plan, v.cash), lines = into ? base : reverseLines([{ lines: base }]);
  await accountsFor(v.cash, lines);
  const [id] = await getNextJournalIds(v.date, 1);
  await runTransaction(db, async (tx) => {
    const { live, bill } = await liveBill(tx, order.id, billId, 'open');
    if (live.status !== 'shipped' && live.status !== 'completed') throw new Error('Order ini sudah tidak Dikirim atau Selesai.');
    if (bill.cents !== seen.cents) throw new Error(CHANGED);
    const held = live.status === 'completed' ? '4100' : '2110';
    post(tx, live, { id, date: v.date, text: into ? `Tambahan bayar ${bill.label}` : `Kelebihan bayar ${bill.label} dikembalikan`, refType: into ? EXTRA_PAY_REF : EXTRA_REFUND_REF, lines: toHeld(lines, held), cash: v.cash, into, note: v.note.trim(), rate: v.rate });
    const paid: ExtraBill = { ...bill, cents: plan.credited, status: 'paid', date: v.date, cash: v.cash, rp: plan.rp, note: v.note.trim(), journalId: id, held };
    const rest: ExtraBill[] = plan.leftAfter > 0 ? [{ id: newId('salesOrders'), of: bill.of, kind: bill.kind, cents: plan.leftAfter, label: bill.label, status: 'open', at: bill.at }] : [];
    tx.update(soRef(order.id), { extraBills: swap(live.extraBills, billId, [paid, ...rest]), updatedAt: Timestamp.now() });
  });
  logActivity({ action: 'CREATE', entityType: 'BANK_KAS', entityId: order.id, code: tagCode(order.orderCode), details: `${into ? 'Tambahan bayar diterima' : 'Kelebihan bayar dikembalikan'} · ${seen.label} (${id})`, after: nt(plan.cashCents) });
}

/**
 * Batalkan uang selisih yang sudah dicatat. `erase` = salah catat, jurnal dan arus kasnya dihapus. `return` = uangnya memang
 * berpindah lagi, dicatat hari `date`. Tagihannya terbuka lagi, jadi pilihannya bisa diganti atau dijadikan diskon.
 */
export async function undoBill(order: SalesOrder, billId: string, v: { mode: 'erase' | 'return'; date: string; note: string }): Promise<void> {
  const seen = (order.extraBills || []).find((b) => b.id === billId);
  if (!seen?.journalId || !seen.cash) throw new Error(CHANGED);
  const old = (await getDoc(journalRef(seen.journalId))).data();
  if (!old) throw new Error('Jurnalnya sudah tidak ada.');
  const erase = v.mode === 'erase', cash = seen.cash;
  if (!erase && !/^\d{4}-\d{2}-\d{2}$/.test(v.date)) throw new Error('Tanggal belum diisi.');
  await assertOpen(erase ? old.date : v.date);
  const flows = erase ? (await docsOf('cashFlow', order.id)).filter((d) => d.data().journalId === seen.journalId) : [];
  const [id] = erase ? [''] : await getNextJournalIds(v.date, 1);
  await runTransaction(db, async (tx) => {
    const { live, bill } = await liveBill(tx, order.id, billId, 'paid'), done = live.status === 'completed';
    if (live.status === 'cancelled') throw new Error('Order ini sudah dibatalkan.');
    if (erase && !canEraseBill(bill, done)) throw new Error('Order sudah Selesai, jadi catatannya tidak bisa dihapus. Pilih uangnya dikembalikan.');
    if (erase) { tx.delete(journalRef(bill.journalId!)); flows.forEach((f) => tx.delete(f.ref)); } else {
      const held = undoAccount(bill, done), into = bill.kind === 'refund';
      const lines = toHeld(reverseLines([{ lines: old.lines }]).map((l) => (l.accountCode === '4100' ? { ...l, accountCode: '2110' } : l)), held);
      post(tx, live, { id, date: v.date, text: into ? `Kelebihan bayar ${bill.label} diterima kembali` : `Tambahan bayar ${bill.label} dikembalikan`, refType: into ? EXTRA_PAY_REF : EXTRA_REFUND_REF, lines, cash, into, note: v.note.trim(), rate: old.exchangeRate || 0 });
    }
    const open: ExtraBill = { id: bill.id, of: bill.of, kind: bill.kind, cents: bill.cents, label: bill.label, status: 'open', at: bill.at };
    tx.update(soRef(order.id), { extraBills: swap(live.extraBills, billId, [open]), updatedAt: Timestamp.now(), ...(!erase && done && bill.held === '2110' ? { extraLocked: true } : {}) });
  });
  logActivity({ action: erase ? 'DELETE' : 'UPDATE', entityType: 'BANK_KAS', entityId: order.id, code: tagCode(order.orderCode), sensitive: true, details: `${seen.kind === 'extra' ? 'Tambahan bayar' : 'Pengembalian kelebihan'} ${erase ? 'dihapus (salah catat)' : 'dibalik'} · ${seen.label}`, before: nt(seen.cents) });
}

/** Tidak jadi ditagih atau dikembalikan. Tambahan bayar menjadi diskon dengan catatan; kelebihan tetap milik toko. */
export async function dropBill(order: SalesOrder, billId: string): Promise<void> {
  let cents = 0, label = '', kind: ExtraBill['kind'] = 'extra';
  await runTransaction(db, async (tx) => {
    const { live, bill } = await liveBill(tx, order.id, billId, 'open');
    ({ cents, label, kind } = bill);
    const extraBills = swap(live.extraBills, billId, []);
    tx.update(soRef(order.id), bill.kind === 'refund' ? { extraBills, updatedAt: Timestamp.now() } : {
      extraBills, separateCents: Math.max(0, (live.separateCents || 0) - bill.cents), discount: (live.discount || 0) + bill.cents,
      discountNote: [live.discountNote, `Kekurangan ${bill.label} ${nt(bill.cents)} tidak jadi ditagih`].filter(Boolean).join('. '), updatedAt: Timestamp.now(),
    });
  });
  logSoWith(order, 'UPDATE', kind === 'extra' ? `Tambahan bayar ${label} ${nt(cents)} dijadikan diskon` : `Kelebihan bayar ${label} ${nt(cents)} tidak jadi dikembalikan`, { sensitive: true });
}
