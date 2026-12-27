// Isi layar Salah Kirim: kolom "Setelah disimpan", akibat Ganti dan Batalkan, dan status SO terkait.
// Murni: tanpa Firebase dan React. Aturannya di wrong-ship.ts. Tes: scripts/test-wrong-ship.ts.
import type { SalesOrder, SalesOrderItem, WrongShip, WrongShipChoice } from '../types';
import { formatNTDShort } from './decimal-utils';
import { isIncomplete } from './order-data';
import { buildPendingQueue, groupOrders, type GroupKey } from './sales-queue';
import { copiedBuyer, freeCode, isSk, isWaitingReturn, joinNames, stockChange, suffixOf, tagCode, moveBetween, wrongShipTag, type PlannedOrder, type WrongShipInput, type WrongShipPlan } from './wrong-ship';

const n2 = (cents: number) => formatNTDShort(cents).replace('NT$ ', '');
export const bookName = (b: { bookName: string; qty: number }) => (b.qty > 1 ? `${b.bookName} × ${b.qty}` : b.bookName);
export const namesOf = (list: { bookName: string; qty: number }[]) => joinNames(list.map(bookName));

const PLACE: Partial<Record<GroupKey, string>> = { ready: 'Siap dikemas', transfer: 'Menunggu transfer', wait: 'Menunggu stok', hold: 'Tertahan' };
const STATUS: Record<string, string> = { packed: 'Dikemas', confirmed: 'Dikirim', shipped: 'Dikirim', completed: 'Selesai', returned: 'Return', cancelled: 'Dibatalkan' };
export const statusWord = (o: SalesOrder): string =>
  (isWaitingReturn(o) ? 'Menunggu resi return' : isSk(o) && o.status === 'cancelled' && o.diambilAt ? 'Buku sudah kembali' : STATUS[o.status] || 'Pending');

export interface PreviewLine { label: string; value: string; strong?: boolean }
export interface PreviewCard { code: string; tag: ReturnType<typeof wrongShipTag>; place: string; lines: PreviewLine[] }
export interface StockLine { label: string; text: string; short?: boolean }

export interface PreviewEnv {
  orders: SalesOrder[];
  /** null = stok belum termuat */
  stockOf: ((bookId: string) => number) | null;
  isUnpaidTransfer: (o: SalesOrder) => boolean;
  canViewAmount: boolean;
}
export interface PreviewPick { choice: WrongShipChoice; pay: 'COD' | 'Transfer'; returnShipping: boolean }

/** Ke grup Pending mana SO baru ini masuk, dihitung dengan stok sesudah disimpan */
const placeOf = (o: SalesOrder, role: 'ku' | 'bl', p: PlannedOrder, pay: PreviewPick['pay'], stock: Map<string, number>, env: PreviewEnv): string => {
  if (isIncomplete({ ...copiedBuyer(o), status: 'draft', wrongShipOf: { id: o.id, code: o.orderCode, role } } as SalesOrder)) return 'Pending, Perlu dilengkapi';
  if (role === 'bl' && pay === 'Transfer' && p.total > 0) return 'Pending, Menunggu transfer';
  if (!env.stockOf) return 'Pending';
  const fake = { id: 'baru', orderCode: `${o.orderCode}-~`, status: 'draft', items: p.items, orderDate: new Date(), createdAt: new Date(), paymentMethod: role === 'ku' ? 'Transfer' : pay, paymentStatus: role === 'ku' ? 'paid' : 'unpaid', totalPrice: p.total } as unknown as SalesOrder;
  const queue = buildPendingQueue([...env.orders, fake], { stockOf: (id) => env.stockOf!(id) + (stock.get(id) || 0), isUnpaidTransfer: (x) => (x.id === 'baru' ? false : env.isUnpaidTransfer(x)) });
  const groups = groupOrders([fake], queue);
  const g = (Object.keys(groups) as GroupKey[]).find((k) => groups[k].length);
  return `Pending, ${(g && PLACE[g]) || 'Menunggu stok'}`;
};

export const previewOf = (o: SalesOrder, plan: WrongShipPlan, input: Pick<WrongShipInput, 'sent'>, pick: PreviewPick, env: PreviewEnv, kept?: { ku?: string }): { cards: PreviewCard[]; stock: StockLine[] } => {
  const money = (cents: number) => (env.canViewAmount ? n2(cents) : '');
  const total = (label: string, cents: number): PreviewLine[] => (env.canViewAmount ? [{ label, value: formatNTDShort(cents), strong: true }] : []);
  const taken = env.orders.map((x) => x.orderCode || '');
  const change = stockChange([...moveBetween(o.items, plan.items), ...(plan.sk ? plan.sk.items.map((it) => ({ bookId: it.bookId, qty: -it.qty, cents: 0, free: false })) : [])]);
  const row = (it: SalesOrderItem): PreviewLine => ({
    label: `${bookName(it)}${it.sentVia ? `, lewat ${suffixOf(it.sentVia)}` : ''}`, value: it.isFree ? 'Gratis' : money(it.lineTotal || 0),
  });
  const ws = { id: '', choice: pick.choice } as WrongShip;
  const home: PreviewCard = {
    code: tagCode(o.orderCode), tag: wrongShipTag({ ...o, wrongShipOf: undefined, wrongShip: ws }), place: `SO induk, tetap di ${STATUS[o.status] || 'Pending'}`,
    lines: [
      ...plan.items.filter((it) => !it.markedRefund && (!it.markedTertinggal || it.sentVia)).map(row),
      ...(env.canViewAmount && plan.separateCents ? [{ label: 'Dibayar terpisah', value: `−${n2(plan.separateCents)}` }] : []),
      ...(env.canViewAmount && plan.discount ? [{ label: 'Diskon', value: `−${n2(plan.discount)}` }] : []),
      ...(env.canViewAmount && o.platformFee ? [{ label: 'Biaya platform', value: `−${n2(o.platformFee)}` }] : []),
      ...total('Total', o.totalPrice || 0),
      ...(plan.bill && env.canViewAmount ? [{ label: plan.bill.kind === 'extra' ? 'Tambahan bayar' : 'Dikembalikan', value: `${formatNTDShort(plan.bill.cents)}, menunggu` }] : []),
    ],
  };
  const cards = [home];
  if (plan.sk) cards.push({
    code: freeCode(o.orderCode, 'sk', taken), tag: { text: 'Salah kirim', tone: 'red' }, place: 'Pending, Menunggu resi return',
    lines: [...plan.sk.items.map((it) => ({ label: bookName(it), value: 'harus kembali' })), ...(pick.returnShipping ? [{ label: 'Ongkir return', value: 'dicatat' }] : [])],
  });
  if (plan.ku && !kept?.ku) cards.push({
    code: freeCode(o.orderCode, 'ku', taken), tag: { text: 'Kirim ulang', tone: 'blue' }, place: placeOf(o, 'ku', plan.ku, pick.pay, change, env),
    lines: [...plan.ku.items.map(row), ...total('Total', 0)],
  });
  if (plan.bl) cards.push({
    code: freeCode(o.orderCode, 'bl', taken), tag: { text: 'Beli lagi', tone: 'green' }, place: placeOf(o, 'bl', plan.bl, pick.pay, change, env),
    lines: [
      ...plan.bl.items.map(row),
      ...(env.canViewAmount && plan.bl.discount ? [{ label: 'Diskon', value: `−${n2(plan.bl.discount)}` }] : []),
      ...(env.canViewAmount && plan.bl.fee ? [{ label: 'Biaya platform', value: `−${n2(plan.bl.fee)}` }] : []),
      ...total(`Total, ${pick.pay}`, plan.bl.total),
    ],
  });
  return { cards, stock: stockLines(o, plan, input.sent, pick, env, !!kept?.ku) };
};

/** Perubahan stok per buku, dengan kelanjutannya ("lalu −1 waktu dikemas") */
const stockLines = (o: SalesOrder, plan: WrongShipPlan, sent: { bookId: string; bookName: string; qty: number }[], pick: PreviewPick, env: PreviewEnv, keptKu: boolean): StockLine[] => {
  const signed = (n: number) => (n > 0 ? `+${n}` : `−${-n}`);
  const change = stockChange([...moveBetween(o.items, plan.items), ...(plan.sk ? plan.sk.items.map((it) => ({ bookId: it.bookId, qty: -it.qty, cents: 0, free: false })) : [])]);
  const names = new Map([...o.items, ...plan.items, ...(plan.sk?.items || [])].map((it) => [it.bookId, it.bookName]));
  const again = new Map<string, number>();
  for (const it of (keptKu ? [] : plan.ku?.items) || plan.bl?.items || []) if (!it.chargeOnly) again.set(it.bookId, (again.get(it.bookId) || 0) + it.qty);
  const back = new Map(plan.sk?.items.map((it) => [it.bookId, it.qty]) || []);
  const ids = [...new Set([...sent.map((b) => b.bookId), ...change.keys(), ...again.keys()])];
  return ids.flatMap((id) => {
    const now = change.get(id) || 0, parts = [now ? signed(now) : '', again.get(id) ? `−${again.get(id)} waktu dikemas` : '', back.get(id) ? `+${back.get(id)} waktu diambil` : ''].filter(Boolean);
    if (!parts.length) return [];
    const have = env.stockOf ? env.stockOf(id) : 0, short = !!env.stockOf && now < 0 && have + now < 0;
    return [{ label: names.get(id) || id, text: short ? `stok di sistem hanya ${have}` : parts.length > 1 ? `${parts[0]}, lalu ${parts.slice(1).join(', ')}` : parts[0], ...(short ? { short } : {}) }];
  });
};

/** Akibat "Ganti pilihan", satu kalimat per perubahan */
export const changeEffects = (o: SalesOrder, to: WrongShipChoice, plan: WrongShipPlan, orders: SalesOrder[]): string[] => {
  const ws = o.wrongShip!, a = namesOf(ws.wanted), b = namesOf(ws.sent), taken = orders.map((x) => x.orderCode || '');
  const live = (ref?: { id: string } | null) => !!ref && orders.some((x) => x.id === ref.id && x.status !== 'cancelled');
  const list: string[] = [];
  if (ws.choice === 'gift') list.push(`Baris gratis ${b} dihapus`);
  if (ws.choice === 'return' && live(ws.sk)) list.push(`${tagCode(ws.sk!.code)} dibatalkan dan tidak tampil lagi`);
  if (ws.choice === 'buy') { list.push(`${a} kembali ke order ini, ${b} tidak lagi dijual`); if (live(ws.bl)) list.push(`${tagCode(ws.bl!.code)} dihapus`); }
  if (to === 'gift') list.push(`${b} menjadi baris gratis`);
  if (to === 'return') list.push(`Dibuat ${freeCode(o.orderCode, 'sk', taken)}, menunggu resi return`);
  if (to === 'buy') { list.push(`${b} menggantikan ${a} di order ini`); if (live(ws.ku)) list.push(`${tagCode(ws.ku!.code)} dihapus dari Pending`); if (plan.bl) list.push(`Dibuat ${freeCode(o.orderCode, 'bl', taken)}`); }
  else if (ws.ku) list.push(`${tagCode(ws.ku.code)} tidak berubah`);
  else list.push(`Dibuat ${freeCode(o.orderCode, 'ku', taken)}`);
  return list;
};

/** Akibat "Batalkan salah kirim" */
export const cancelEffects = (o: SalesOrder, orders: SalesOrder[]): string[] => {
  const ws = o.wrongShip!;
  const live = [ws.sk, ws.ku, ws.bl].flatMap((r) => { const so = r && orders.find((x) => x.id === r.id && x.status !== 'cancelled'); return so ? [so] : []; });
  return [
    ...live.map((so) => (isSk(so) ? `${tagCode(so.orderCode)} dibatalkan dan tidak tampil lagi` : `${tagCode(so.orderCode)} dihapus dari Pending`)),
    `${namesOf(ws.wanted)} tercatat terkirim lagi`, `${namesOf(ws.sent)} kembali ke stok`, 'Jurnalnya ikut dikembalikan',
  ];
};
