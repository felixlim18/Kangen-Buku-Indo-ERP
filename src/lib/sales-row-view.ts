// Isi satu baris order di daftar kerja Sales Orders (desktop): teks, warna, tombol utama, dan menu ⋯.
// Modul ini murni (tanpa Firebase dan React): scripts/test-sales-row-view.ts.
import type { SalesOrder } from '../types';
import { AUTO_SHIP_LABELS } from './auto-ship';
import { formatNTDShort } from './decimal-utils';
import { DP_LABEL, dpOf, upfrontLeft, upfrontPaid } from './dp';
import { isIopenManualCandidate } from './iopen-order';
import {
  ageDays, getCancelledDateMs, getCompletedDateMs, getOrderDateMs, getPackedDateMs, getReturnedDateMs, getShippedDateMs,
  getTimestampMs, isShippingDateFuture, parseShippingDate, shortDate,
} from './order-dates';
import {
  getKemasItems, getOrderResi, getResiSource, hasUnmatchedBook, isLateShipped, shippedAge, type GroupKey, type MissingBook, type Overtaken, type QueueEntry,
} from './sales-queue';
import { missingData } from './order-data';
import { cancelNotDelete, webLabel, webNotice } from './website-order';
import { canUndoSplit, listText } from './split-order';
import { isKu, isSk, isUnbilled, isWaitingReturn, startBlock, unbilledText, wrongShipTag, type TagTone } from './wrong-ship';

export type Tone = 'ink' | 'soft' | 'amber' | 'red' | 'green';

export type ActionKey =
  | 'confirm' | 'edit' | 'pack' | 'packNow' | 'transfer' | 'setDate' | 'agreed' | 'pin' | 'unpin'
  | 'ship' | 'getResi' | 'fillResi' | 'print' | 'complete' | 'return' | 'pickedUp' | 'copyResi'
  | 'revert' | 'split' | 'undoSplit' | 'invoice' | 'reco' | 'iopen' | 'remove'
  // Order transfer yang sudah dibayar: batal lewat jendela Kembalikan uang (Penerimaan Transfer)
  | 'cancelPaid' | 'refundPaid'
  // Pesanan website dibatalkan, bukan dihapus (lib/website-order.ts)
  | 'cancelWeb'
  // Salah kirim (lib/wrong-ship.ts)
  | 'wrong' | 'wrongChange' | 'wrongCancel' | 'returnResi' | 'buyAgain'
  // Hanya di rincian lengkap (order-detail.ts)
  | 'iopenTry' | 'refund' | 'dropLeft';

export interface RowAction {
  key: ActionKey;
  label: string;
  /** Tombol utama berwarna (pekerjaan berikutnya di antrian) */
  main?: boolean;
  danger?: boolean;
  /** Warna tombol: `pay` = ungu, tombol Terima transfer */
  tone?: 'pay';
}

/** Satu order di daftar: kelompoknya, dan hasil antriannya kalau order itu Pending. */
export interface Row {
  order: SalesOrder;
  group: GroupKey;
  entry?: QueueEntry;
  /** Dikirim lebih dari LATE_SHIPPED_DAYS hari dan belum Selesai/Return: baris mendapat tombol Tandai return */
  late?: boolean;
}

/** Tanggal yang menentukan urutan baris, dan umurnya */
export interface RowDate {
  /** Kejadiannya, untuk pembaca layar dan tooltip: "Dipesan" */
  what: string;
  date: string;
  age: string;
  tone: Tone;
}

export interface RowText {
  title: string;
  more: string;
  /** Salah kirim: Kirim ulang, Beli lagi, Ada gift, dan seterusnya */
  tag: { text: string; tone: TagTone } | null;
  /** Jumlah judul berbeda, untuk bayangan tumpukan buku */
  titles: number;
  qty: string;
  qtyTone: Tone;
  buyer: string;
  channel: string;
  code: string;
  courier: string;
  pay: string;
  payTone: Tone;
  /** null di hasil pencarian dan di kelompok yang tidak diurutkan orang dari tanggalnya: tanggalnya ada di `sub` */
  when: RowDate | null;
  info: string;
  infoTone: Tone;
  /** info berisi nomor resi: pakai huruf angka */
  infoIsResi: boolean;
  sub: string;
  subTone: Tone;
  /** Lanjutan `sub` yang disembunyikan saat kolomnya sempit */
  subMore: string;
  /** Pembeli dan keterangannya dalam satu baris, dipakai saat kolom lain tidak muat */
  who: string;
}

/** Nama status di hasil pencarian. `tone` = warna chip di SalesDesktop.css. */
export const GROUP_STATUS: Record<GroupKey, { label: string; tone: string }> = {
  draft: { label: 'Draft', tone: 'pending' },
  ready: { label: 'Pending', tone: 'pending' },
  lengkapi: { label: 'Perlu dilengkapi', tone: 'pending' },
  transfer: { label: 'Pending', tone: 'pending' },
  retur: { label: 'Menunggu resi return', tone: 'return' },
  hold: { label: 'Pending', tone: 'pending' },
  wait: { label: 'Pending', tone: 'pending' },
  resi: { label: 'Dikemas', tone: 'dikemas' },
  noresi: { label: 'Dikemas', tone: 'dikemas' },
  shipped: { label: 'Dikirim', tone: 'dikirim' },
  done: { label: 'Selesai', tone: 'selesai' },
  back: { label: 'Return', tone: 'return' },
  cancel: { label: 'Cancel', tone: 'cancel' },
};

/** Order lama diberi warna mulai hari ke-15, merah mulai hari ke-21. */
const ageTone = (days: number): Tone => (days >= 21 ? 'red' : days >= 15 ? 'amber' : 'ink');
const ageText = (days: number): string => (days === 0 ? 'Hari ini' : `${days} hari`);

/** Form menyimpan nama pembeli dengan HURUF BESAR; di layar ditulis biasa. Nama akun dan huruf Mandarin dibiarkan. */
export const displayName = (o: SalesOrder): string => {
  const name = (o.customerName || '').trim();
  if (!name) return (o.customerPlatformName || '').trim() || 'Tanpa nama';
  if (name !== name.toUpperCase()) return name;
  return name.toLowerCase().replace(/(^|[\s.(/-])(\p{L})/gu, (_, before, letter) => before + letter.toUpperCase());
};

/** Judul panel rincian: nama akun pembeli, atau nama pembelinya kalau akunnya kosong. */
export const accountName = (o: SalesOrder): string => (o.customerPlatformName || '').trim() || displayName(o);

export const displayCode = (o: SalesOrder): string => `#${String(o.orderCode || '').replace(/^#+/, '')}`;

/** Buku yang ditampilkan: yang akan dikemas, atau semuanya kalau semua sudah ditandai tertinggal. */
export const shownItems = (o: SalesOrder) => {
  const items = getKemasItems(o);
  return items.length ? items : o.items || [];
};

/** Kenapa draft belum bisa langsung dikonfirmasi: bukunya belum cocok, atau datanya perlu dilihat di form. */
export const draftIssue = (o: SalesOrder): 'match' | 'check' | null => {
  if (hasUnmatchedBook(o)) return 'match';
  // Draft Tarik Shopee yang rapi dan SO sisa kirim sebagian datanya sudah lengkap. Draft lain (dari chat LINE atau
  // "Simpan Draft") dilihat di form dulu. Begitu juga yang bisa memicu Auto Order iOPEN: dikonfirmasi berarti order
  // sungguhan langsung dibuat di iOPEN Mall.
  const fromShopee = o.buyerType === 'marketplace' && !!o.orderNumber && !!o.customerPlatformName;
  const leftover = !!o.parentOrderId && !o.needsData && !isIopenManualCandidate({ ...o, isDraft: false });
  if (!(fromShopee || leftover) || !getKemasItems(o).length) return 'check';
  return (o.customerNote || '').includes('[Import Shopee]') ? 'check' : null;
};

/** "20 Des" dari tanggal kirim yang diminta pembeli (YYYY-MM-DD). */
export const askedDate = (o: SalesOrder, now?: number): string => shortDate(parseShippingDate(o.estimatedShippingDate)?.getTime(), now);

export const holdText = (o: SalesOrder, entry?: QueueEntry, now?: number): string => {
  switch (entry?.hold) {
    case 'pin': return 'Di-pin';
    case 'transfer': return 'Transfer belum lunas';
    case 'date': return `Minta dikirim ${askedDate(o, now)}`;
    case 'confirm': return 'Perlu konfirmasi';
    case 'match': return unmatchedText(o);
    case 'empty': return 'Belum ada buku';
    default: return '';
  }
};

const unmatchedText = (o: SalesOrder) => `${getKemasItems(o).filter((it) => it.bookId === 'unknown').length} buku belum cocok`;

/** Kenapa buku ini belum bisa dikemas. */
export const missingText = ({ physical, need, heldFor }: MissingBook): string => {
  if (physical >= need) return `Stok ${physical}, sudah dijatah untuk ${heldFor.join(', ') || 'order yang lebih lama'}`;
  return physical > 0 ? `Stok ${physical}, butuh ${need}` : `Stok kosong, butuh ${need}`;
};

/** Yang ditunggu, di bawah judul. Kalau judulnya cuma satu, namanya sudah tertulis: sebut stoknya. */
const waitingText = (missing: MissingBook[], titles: number): string => {
  if (!missing.length) return '';
  if (titles > 1) return `menunggu ${missing.map((m) => m.bookName).join(', ')}`;
  const { physical, need } = missing[0];
  return physical >= need ? 'stok sudah dijatah' : physical > 0 ? `stok ${physical}` : 'stok kosong';
};

/** "1 ditunggu order 12 Des", atau "2 ditunggu 3 order lebih awal" */
const wantedText = (ahead: Overtaken[], now: number): string => {
  const books = new Set(ahead.flatMap((a) => a.bookIds)).size;
  return `${books} ditunggu ${ahead.length > 1 ? `${ahead.length} order lebih awal` : `order ${shortDate(getOrderDateMs(ahead[0].order), now)}`}`;
};

const iopenText = (o: SalesOrder): string => {
  const state = (o as any).iopenAutoOrder?.state;
  if (!state || state === 'done' || !isIopenManualCandidate(o)) return '';
  return state === 'running' ? 'iOPEN diproses' : state === 'unknown' ? 'iOPEN perlu dicek' : 'iOPEN gagal';
};

const payment = (o: SalesOrder, unpaid: boolean): string => unbilledText(o) || (
  o.paymentMethod === 'Transfer' ? (unpaid ? 'Belum lunas' : 'Transfer lunas') : dpOf(o) ? (unpaid ? 'Belum ditransfer' : DP_LABEL) : o.paymentMethod || '');

/** Sisa yang harus ditransfer, dalam sen (Transfer + COD: sisa DP-nya) */
const leftToPay = (o: SalesOrder): number => upfrontLeft(o);

export interface RowOptions {
  /** Nama kurir dari getEffectiveOrderLogistics */
  courier: string;
  unpaidTransfer: boolean;
  searching?: boolean;
  /** Izin sales.viewAmount; false = tanpa angka uang di teks (kosong dianggap boleh) */
  canViewAmount?: boolean;
  now?: number;
}

export const rowText = ({ order: o, group, entry }: Row, { courier, unpaidTransfer, searching, canViewAmount = true, now = Date.now() }: RowOptions): RowText => {
  const items = shownItems(o);
  const titles = new Set(items.map((it) => (it.bookId === 'unknown' ? it.bookName : it.bookId))).size;
  const pcs = items.reduce((n, it) => n + (it.qty || 0), 0);
  const waiting = waitingText(((group === 'wait' || group === 'transfer' || group === 'lengkapi') && entry?.missing) || [], titles);
  // Menunggu transfer dengan stok cukup: bukunya sudah disisihkan untuk pembeli ini
  const kept = group === 'transfer' && !waiting ? 'stok disisihkan' : '';
  // Siap dikemas, tapi bukunya juga ditunggu order yang lebih awal
  const wanted = group === 'ready' && entry?.ahead ? wantedText(entry.ahead, now) : '';
  const iopen = iopenText(o);
  const pay = payment(o, unpaidTransfer);
  const channel = webLabel(o) || o.platformChannel || o.platformOrder || '';
  const ordered = shortDate(getOrderDateMs(o), now);
  const days = ageDays(getOrderDateMs(o), now);
  const resi = getOrderResi(o);

  let info = '', sub = '', subMore = '';
  let infoTone: Tone = 'ink', subTone: Tone = 'soft';
  let infoIsResi = false;
  let when: RowDate | null = null;
  const dated = (what: string, ms: number, tone: Tone = 'soft'): RowDate | null =>
    (searching ? null : { what, date: shortDate(ms, now), age: ageText(ageDays(ms, now)), tone });
  switch (group) {
    case 'ready':
    case 'wait': {
      const tone = ageTone(days);
      when = dated('Dipesan', getOrderDateMs(o), tone === 'ink' ? 'soft' : tone);
      if (when) break;
      info = ageText(days); infoTone = tone; sub = `dipesan ${ordered}`;
      break;
    }
    case 'hold':
      info = holdText(o, entry, now); infoTone = 'amber';
      when = dated('Dipesan', getOrderDateMs(o));
      if (!when) { sub = ageText(days); subMore = `, dipesan ${ordered}`; }
      break;
    case 'lengkapi': {
      const empty = missingData(o);
      info = empty.length ? `Belum ada ${listText(empty)}` : 'Periksa datanya';
      infoTone = 'amber'; sub = `dipesan ${ordered}`;
      // SO sisa dari sebelum ada kode -SISA
      if (o.parentOrderId && !/-SISA\d*$/.test(o.orderCode || '')) sub = `sisa dari #${(o.parentOrderCode || '').replace(/^#+/, '')}`;
      break;
    }
    case 'transfer': {
      const paid = o.amountPaid || 0;
      info = paid <= 0 ? (dpOf(o) ? 'Belum ditransfer' : 'Belum dibayar') : canViewAmount ? `Dibayar ${formatNTDShort(paid)}, sisa ${formatNTDShort(leftToPay(o))}` : 'Dibayar sebagian';
      infoTone = 'amber';
      // Alasan yang menunggu sesudah lunas, supaya tidak kaget saat order pindah ke Tertahan
      const also = entry?.hold && entry.hold !== 'transfer' ? holdText(o, entry, now) : '';
      when = dated('Dipesan', getOrderDateMs(o));
      if (when) { sub = also; break; }
      sub = ageText(days); subMore = `, dipesan ${ordered}`;
      if (also) subMore += `, ${also.charAt(0).toLowerCase()}${also.slice(1)}`;
      break;
    }
    case 'draft': {
      const issue = draftIssue(o);
      info = issue === 'match' ? unmatchedText(o) : issue === 'check' ? 'Perlu dicek' : 'Lengkap';
      infoTone = issue ? 'amber' : 'ink';
      sub = `masuk ${shortDate(getTimestampMs(o.createdAt) || getOrderDateMs(o), now)}`;
      break;
    }
    case 'noresi': {
      const source = getResiSource(o);
      info = searching ? 'Belum ada resi' : source ? `Dari ${AUTO_SHIP_LABELS[source].site.replace(' Mall', '')}` : 'Isi manual';
      infoTone = searching || !source ? 'amber' : 'ink';
      when = dated('Dikemas', getPackedDateMs(o));
      if (!when) sub = `dikemas ${shortDate(getPackedDateMs(o), now)}`;
      break;
    }
    case 'resi':
      info = resi; infoIsResi = true;
      when = dated('Dikemas', getPackedDateMs(o));
      if (!when) sub = `dikemas ${shortDate(getPackedDateMs(o), now)}`;
      if (isShippingDateFuture(o.estimatedShippingDate)) { sub = `minta dikirim ${askedDate(o, now)}`; subTone = 'amber'; }
      break;
    case 'shipped':
      info = resi; infoIsResi = true;
      when = dated('Dikirim', getShippedDateMs(o), isLateShipped(o, now) ? 'red' : 'soft');
      if (when) break;
      sub = `dikirim ${shortDate(getShippedDateMs(o), now)} · ${shippedAge(o, now)} hari`;
      if (isLateShipped(o, now)) subTone = 'red';
      break;
    case 'done':
      info = resi; infoIsResi = true; sub = `selesai ${shortDate(getCompletedDateMs(o), now)}`;
      break;
    case 'retur':
      info = 'Resi belum diisi'; sub = days >= 5 ? `Sudah ${days} hari` : days ? `Sejak ${ordered}` : 'Sejak hari ini'; subTone = days >= 5 ? 'red' : 'amber';
      break;
    case 'back':
      info = isSk(o) ? 'Menunggu buku kembali' : 'Tidak diambil'; infoTone = isSk(o) ? 'amber' : 'red'; sub = `kembali ${shortDate(getReturnedDateMs(o), now)}`;
      break;
    case 'cancel':
      info = 'Dibatalkan'; sub = shortDate(getCancelledDateMs(o), now);
      break;
  }

  if (group !== 'cancel' && webNotice(o)) { info = 'Batal di website'; infoTone = 'red'; infoIsResi = false; }
  // Di hasil pencarian statusnya sudah tertulis di chip
  if (searching && group === 'ready') { info = ''; sub = 'siap dikemas'; }
  if (searching && (group === 'shipped' || group === 'done' || group === 'cancel')) info = '';

  const buyer = displayName(o);
  const dateText = when ? `${when.what.toLowerCase()} ${when.date}` : '';
  const detail = info && !infoIsResi ? info.charAt(0).toLowerCase() + info.slice(1) : info || sub || dateText;
  return {
    title: items[0]?.bookName || 'Belum ada buku',
    tag: wrongShipTag(o),
    more: titles > 1 ? ` +${titles - 1} judul` : '',
    titles,
    qty: [`${pcs} buku`, waiting || kept || wanted].filter(Boolean).join(', '),
    qtyTone: waiting || wanted ? 'amber' : kept ? 'green' : 'soft',
    buyer,
    channel,
    code: displayCode(o),
    courier: courier || (group === 'lengkapi' ? 'Belum diisi' : channel ? `Lewat ${channel}` : 'Belum diisi'),
    pay: [pay, iopen].filter(Boolean).join(', '),
    payTone: iopen && iopen !== 'iOPEN diproses' ? 'red' : 'soft',
    when, info, infoTone, infoIsResi, sub, subTone, subMore,
    who: `${buyer}, ${detail}`,
  };
};

export interface Step {
  label: string;
  date: string;
  state: 'done' | 'now' | 'next';
}

/** Perjalanan order di panel rincian. Tanggal yang tidak tercatat dibiarkan kosong. */
export const orderSteps = (o: SalesOrder, now?: number): Step[] => {
  const date = (...values: any[]) => shortDate(values.map(getTimestampMs).find(Boolean), now);
  if (isSk(o)) {
    const gone = o.status === 'cancelled' && o.precedingStatus !== 'returned', at = gone || o.status === 'returned' ? 1 : o.status === 'cancelled' ? 2 : 0;
    const steps: [string, string][] = [['Salah kirim', date(o.createdAt)], gone ? ['Cancel', date(o.cancelledAt)] : ['Return', date(o.returnedAt)], ...(gone ? [] : [['Buku kembali', date(o.diambilAt)] as [string, string]])];
    return steps.map(([label, d], i) => ({ label, date: i <= at ? d : '', state: i < at ? 'done' : i === at ? 'now' : 'next' }));
  }
  const ordered: [string, string] = ['Pending', shortDate(getOrderDateMs(o), now)];
  const all: [string, string][] = o.status === 'cancelled'
    ? [ordered, ['Cancel', date(o.cancelledAt)]]
    : [
        ordered,
        ['Dikemas', date(o.packedAt)],
        ['Dikirim', date(o.shippedAt, o.shipment?.arrangedAt, o.shipment?.shippingDate)],
        o.status === 'returned' ? ['Return', date(o.returnedAt)] : ['Selesai', date(o.completedAt)],
      ];
  const here = { packed: 1, cancelled: 1, shipped: 2, confirmed: 2, completed: 3, returned: 3 }[o.status as string] ?? 0;
  return all.map(([label, d], i) => ({ label, date: i <= here ? d : '', state: i < here ? 'done' : i === here ? 'now' : 'next' }));
};

export interface Fact {
  label: string;
  value: string;
  /** Teks yang disalin tombol Salin; kosong = tanpa tombol */
  copy?: string;
  strong?: boolean;
  /** Bisa diubah langsung dengan klik dua kali; barisnya tampil walau masih kosong */
  edit?: FactField;
}

export type FactField = 'resi' | 'orderNumber';

/**
 * Nomor yang boleh diubah langsung di panel: selama Pending, Dikemas, dan Dikirim. Batasnya sama dengan jendela lain:
 * resi diisi owner atau staff sampai Dikemas, data order yang sudah diproses hanya diubah owner.
 */
export const editableFacts = ({ order: o, group }: Row, { canEdit, isOwner }: { canEdit: boolean; isOwner: boolean }): FactField[] => {
  if (!canEdit) return [];
  switch (group) {
    case 'draft': case 'ready': case 'lengkapi': case 'transfer': case 'hold': case 'wait': return ['resi', 'orderNumber'];
    case 'resi': case 'noresi': return isOwner ? ['resi', 'orderNumber'] : ['resi'];
    case 'shipped': return isOwner ? ['resi', 'orderNumber'] : [];
    default: return []; // Menunggu resi return punya jendelanya sendiri; sisanya sudah selesai
  }
};

/** Data order yang sering dibutuhkan, untuk panel rincian. */
export const orderFacts = ({ order: o, group, entry }: Row, courier: string, now?: number, editable: FactField[] = []): Fact[] => {
  const resi = getOrderResi(o);
  const store = (o.pickupDetails || '').trim();
  const buyer = (o.customerName || '').trim() ? displayName(o) : '';
  const edit = (field: FactField) => (editable.includes(field) ? field : undefined);
  const resiFact: Fact = { label: 'Nomor resi', value: resi, copy: resi, strong: true, edit: edit('resi') };
  const facts: Fact[] = [
    ...(resi ? [resiFact] : []),
    { label: 'Nama pembeli', value: buyer, copy: buyer },
    { label: 'Telepon', value: o.phoneNumber || '', copy: o.phoneNumber },
    { label: 'Kirim lewat', value: [courier, store].filter(Boolean).join(', '), copy: store },
    { label: 'No. website', value: o.websiteOrder ? `#${o.websiteOrder.number}` : '', copy: o.websiteOrder?.number },
    { label: 'Nomor order', value: o.orderNumber || '', copy: o.orderNumber, edit: edit('orderNumber') },
    ...(resi ? [] : [resiFact]), // masih kosong: tidak mendahului data pembeli
    { label: 'Tertahan', value: group === 'hold' ? holdText(o, entry, now) : '' },
    { label: 'Minta dikirim', value: group === 'hold' && entry?.hold === 'date' ? '' : askedDate(o, now) },
    { label: 'Catatan', value: (o.customerNote || '').trim() },
  ];
  return facts.filter((f) => f.value || f.edit);
};

export interface ActionOptions {
  /** Owner atau staff; peran lain hanya bisa melihat */
  canEdit: boolean;
  /** Boleh membuka tab Penerimaan Transfer */
  canIncome: boolean;
  searching?: boolean;
}

/** Satu tombol untuk langkah berikutnya order ini, atau null kalau tidak ada yang perlu dikerjakan. */
export const mainAction = ({ order: o, group, entry }: Row, { canEdit, canIncome, searching }: ActionOptions): RowAction | null => {
  if (searching && (group === 'shipped' || group === 'done')) return getOrderResi(o) ? { key: 'copyResi', label: 'Salin resi' } : null;
  if (!canEdit) return null;
  switch (group) {
    case 'draft': {
      const issue = draftIssue(o);
      if (!issue) return { key: 'confirm', label: 'Konfirmasi', main: true };
      return { key: 'edit', label: issue === 'match' ? 'Cocokkan buku' : 'Periksa' };
    }
    case 'lengkapi': return { key: 'edit', label: missingData(o).length ? 'Lengkapi' : 'Periksa', main: true };
    case 'ready': return { key: 'pack', label: 'Kemas', main: true };
    case 'transfer': return canIncome ? { key: 'transfer', label: `Terima ${formatNTDShort(leftToPay(o))}`, tone: 'pay' } : null;
    case 'hold':
      switch (entry?.hold) {
        case 'pin': return { key: 'unpin', label: 'Lepas pin' };
        case 'transfer': return canIncome ? { key: 'transfer', label: 'Terima transfer' } : null;
        case 'date': return { key: 'setDate', label: 'Ubah tanggal' };
        case 'confirm': return { key: 'agreed', label: 'Sudah setuju' };
        case 'match': return { key: 'edit', label: 'Cocokkan buku' };
        default: return { key: 'edit', label: 'Edit order' };
      }
    case 'resi': return { key: 'ship', label: 'Kirim', main: true };
    case 'noresi': return getResiSource(o) ? { key: 'getResi', label: 'Ambil resi' } : { key: 'fillResi', label: 'Isi resi' };
    case 'retur': return { key: 'returnResi', label: 'Isi resi return', main: true };
    case 'shipped': return { key: 'complete', label: 'Selesai' };
    case 'back': return { key: 'pickedUp', label: 'Sudah diambil' };
    default: return null;
  }
};

/** Status yang dituju "Kembalikan ke …", atau '' kalau order masih di langkah pertama. */
export const revertTarget = (o: SalesOrder): string => {
  // -SK mundurnya ke Menunggu resi return, dan dari situ hanya lewat SO induknya
  if (isSk(o)) return isWaitingReturn(o) ? '' : o.status === 'returned' ? 'Menunggu resi return' : o.precedingStatus === 'returned' ? 'Return' : '';
  switch (o.status) {
    case 'packed': return 'Pending';
    case 'shipped': return 'Dikemas';
    case 'completed':
    case 'returned': return 'Dikirim';
    case 'cancelled': return o.precedingStatus === 'returned' ? 'Return' : 'Pending';
    default: return '';
  }
};

/** Order yang sudah menerima transfer (termasuk DP Transfer + COD) dan belum Selesai: tidak boleh dihapus, batalnya lewat jendela Kembalikan uang */
export const hasTransferMoney = (o: SalesOrder): boolean => (o.paymentMethod === 'Transfer' || dpOf(o) > 0) && upfrontPaid(o) > 0;

/** Order di baris Proses Massal seperti sekarang di database: baris yang berhasil dikirim dari jendela itu sudah Dikirim. */
export const bulkRowOrder = (o: SalesOrder, shippedHere: boolean): SalesOrder => (shippedHere ? { ...o, status: 'shipped' } : o);

/** Akibat tiap langkah kembali, ditulis sesuai revertOrder (sales-actions.ts) dan fungsi yang dipanggilnya. */
export const revertEffects = (o: SalesOrder, target: string): string[] => {
  switch (o.status) {
    case 'shipped':
    case 'confirmed':
      return ['Jurnal pengiriman dihapus, resi dan tanggal kirim dikosongkan.', 'Stok gudang tidak berubah, bukunya masih terhitung keluar.'];
    case 'packed':
      return ['Stok buku order ini kembali ke gudang.', 'Data kirim dikosongkan.'];
    case 'completed':
      return ['Jurnal Selesai dihapus, order tidak lagi masuk Piutang Usaha.', 'Tidak bisa kalau sudah dilunasi lewat Piutang Usaha atau periodenya sudah ditutup.'];
    case 'returned':
      return ['Order kembali ke Dikirim.', 'Stok tidak berubah.'];
    case 'cancelled':
      if (o.precedingStatus !== 'returned') return [`Order kembali ke ${target}, data kirim dikosongkan.`, 'Stok tidak berubah.'];
      return o.diambilAt
        ? ['Catatan Sudah diambil dibatalkan: stok dan catatan buku rusak kembali seperti sebelum diambil.', `Order kembali ke ${target}.`]
        : [`Order kembali ke ${target}.`, 'Stok tidak berubah.'];
    default:
      return [`Order kembali ke ${target}.`];
  }
};

/** Isi menu ⋯. Tiga yang pertama juga tampil sebagai tombol di panel rincian. */
export const menuActions = ({ order: o, group, entry }: Row, { canEdit, canIncome = true }: Pick<ActionOptions, 'canEdit'> & { canIncome?: boolean }): RowAction[] => {
  const list: (RowAction | false)[] = [];
  const invoice: RowAction = { key: 'invoice', label: 'Cetak invoice' };
  const reco: RowAction = { key: 'reco', label: 'Rekomendasi buku' };
  const print: RowAction = { key: 'print', label: 'Cetak resi' };
  const undoSplit: RowAction = { key: 'undoSplit', label: 'Batalkan kirim sebagian' };
  const revert = revertTarget(o);
  if (!canEdit) return [invoice, reco];
  // Buku yang harus kembali: tidak dikemas, tidak dicetak, tidak ditagih
  if (isSk(o)) return revert ? [{ key: 'revert', label: `Kembalikan ke ${revert}` }] : [];
  const wrong: RowAction[] = o.wrongShip && (o.status === 'shipped' || o.status === 'completed')
    ? [{ key: 'wrongChange', label: 'Ganti pilihan' }, { key: 'wrongCancel', label: 'Batalkan salah kirim', danger: true }] : [];
  if (group === 'draft' || group === 'ready' || group === 'lengkapi' || group === 'transfer' || group === 'hold' || group === 'wait') {
    // Stok bukunya ada, hanya sudah dijatah untuk order yang lebih lama: boleh didahulukan lewat jendela Kemas
    const canJumpQueue = group === 'wait' && !!entry?.missing.length && entry.missing.every((m) => m.physical >= m.need);
    list.push(
      canJumpQueue && { key: 'packNow', label: 'Kemas sekarang' },
      group !== 'lengkapi' && { key: 'edit', label: 'Edit order' },
      canUndoSplit(o) && undoSplit,
      getKemasItems(o).length > 1 && !isKu(o) && { key: 'split', label: 'Kirim sebagian' },
      invoice,
      isIopenManualCandidate(o) && { key: 'iopen', label: 'Buat order iOPEN' },
      entry?.hold !== 'pin' && (o.isPinned ? { key: 'unpin', label: 'Lepas pin' } : { key: 'pin', label: 'Pin order' }),
      reco,
      hasTransferMoney(o) ? canIncome && { key: 'cancelPaid', label: 'Batalkan order', danger: true } : cancelNotDelete(o) ? { key: 'cancelWeb', label: 'Batalkan order', danger: true } : !isKu(o) && { key: 'remove', label: 'Hapus order', danger: true },
    );
  } else {
    list.push(
      !startBlock(o) && { key: 'wrong', label: 'Salah kirim' },
      (o.status === 'shipped' || o.status === 'confirmed') && { key: 'return', label: 'Tandai return' },
      (group === 'resi' || group === 'shipped') && !!getOrderResi(o) && print,
      group === 'resi' && { key: 'fillResi', label: 'Ubah resi' },
      group === 'noresi' && !!getResiSource(o) && { key: 'fillResi', label: 'Isi resi' },
      invoice,
      !!revert && { key: 'revert', label: `Kembalikan ke ${revert}` },
      (group === 'done' || group === 'back' || group === 'cancel') && reco,
      canUndoSplit(o) && undoSplit,
      ...wrong,
      canIncome && hasTransferMoney(o) && o.status === 'packed' && { key: 'cancelPaid', label: 'Batalkan order', danger: true },
      canIncome && hasTransferMoney(o) && o.status === 'returned' && { key: 'refundPaid', label: 'Kembalikan uang', danger: true },
    );
  }
  return list.filter((a): a is RowAction => !!a);
};
