// Isi rincian lengkap satu order di desktop: alasan, data, riwayat, dan tombolnya.
// Modul ini murni (tanpa Firebase dan React): scripts/test-order-detail.ts.
import type { SalesOrder } from '../types';
import { AUTO_SHIP_LABELS } from './auto-ship';
import { isIopenManualCandidate } from './iopen-order';
import { ageDays, getOrderDateMs, getShippedDateMs, getTimestampMs, isShippingDateFuture, shortDate } from './order-dates';
import { getOrderResi, getResiSource, isPendingOrder, type MissingBook } from './sales-queue';
import { isKu, isSk, isUnbilled, tagCode } from './wrong-ship';
import { askedDate, draftIssue, mainAction, menuActions, orderSteps, type ActionOptions, type Row, type RowAction, type Step } from './sales-row-view';

const MARKETPLACES = ['Shopee', 'Tokopedia', 'TikTok Shop', 'Lazada'];

/** Order lama tidak punya buyerType, jadi dilihat dari platformnya. */
export const isMarketplaceOrder = (o: SalesOrder): boolean =>
  o.buyerType ? o.buyerType === 'marketplace' : MARKETPLACES.includes(o.platformOrder || '') || o.orderType === 'Marketplace';

export const isResellerOrder = (o: SalesOrder): boolean =>
  o.buyerType ? o.buyerType === 'reseller' : !isMarketplaceOrder(o) && (o.orderType === 'Reseller Order' || !!o.partnerId);

/** "Tidak jadi dikirim": hanya untuk SO sisa hasil kirim sebagian yang belum dikirim */
export const canDropLeftover = (o: SalesOrder): boolean =>
  !!o.parentOrderId && !o.tertinggalCancelApplied && !o.isMarketplaceRefunded && (o.status === 'draft' || o.status === 'packed');

const canRefund = (o: SalesOrder): boolean =>
  isMarketplaceOrder(o) && !o.isMarketplaceRefunded && !o.tertinggalCancelApplied && o.splitPricingMode !== 'zero'
  && (!!o.parentOrderId || ['cancelled', 'draft', 'confirmed'].includes(o.status));

/** Kapan buku ini terakhir dipesan ke supplier dan belum datang semua, atau null kalau tidak ada PO yang berjalan. */
export const openPurchase = (bookId: string, purchaseOrders: any[]): { ms: number } | null => {
  let found: { ms: number } | null = null;
  for (const po of purchaseOrders) {
    if (po.status !== 'pending' && po.status !== 'partial') continue;
    const items: any[] = Array.isArray(po.items) && po.items.length ? po.items : [po];
    if (!items.some((it) => it.bookId === bookId && !it.isCancelled && (it.qty || 0) > (it.qtyReceived || 0))) continue;
    const ms = getTimestampMs(po.purchaseDate) || getTimestampMs(po.createdAt) || 0;
    if (!found || ms > found.ms) found = { ms };
  }
  return found;
};

const list = (words: string[]) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} dan ${words[words.length - 1]}`);

const waitingFor = (missing: MissingBook[], titles: number, purchaseOrders: any[], now?: number): string => {
  const short = missing.filter((m) => m.physical < m.need);
  const taken = missing.filter((m) => m.physical >= m.need);
  const parts: string[] = [];
  if (short.length) {
    const names = list(short.map((m) => m.bookName));
    const bought = short.map((m) => ({ ...m, po: openPurchase(m.bookId, purchaseOrders) }));
    const without = bought.filter((m) => !m.po);
    const date = without.length ? '' : shortDate(Math.max(...bought.map((m) => m.po!.ms)), now);
    const state = without.length ? 'belum dipesan ke supplier.' : `sudah dipesan ke supplier${date ? ` ${date}` : ''}, belum datang.`;
    if (without.length && without.length < short.length) parts.push(`Menunggu ${names}.`, `${list(without.map((m) => m.bookName))} ${state}`);
    else if (titles > missing.length) parts.push(`Tinggal ${names}.`, state.charAt(0).toUpperCase() + state.slice(1));
    else parts.push(`${names} ${state}`);
  }
  if (taken.length) parts.push(`Stok ${list(taken.map((m) => m.bookName))} ada, tapi sudah dijatah untuk ${list([...new Set(taken.flatMap((m) => m.heldFor))]) || 'order yang lebih lama'}.`);
  return parts.join(' ');
};

export interface Reason {
  tone: 'warn' | 'ok' | 'bad';
  head: string;
  text: string;
}

export interface ReasonOptions {
  purchaseOrders: any[];
  /** Data stok sudah termuat */
  stockReady: boolean;
  /** Stok cukup dan tanggal kirimnya sudah tiba (canShipNow) */
  canShip: boolean;
  canViewAmount: boolean;
  now?: number;
}

/** Keadaan order sekarang dan apa yang ditunggu. */
export const orderReason = ({ order: o, group, entry }: Row, { purchaseOrders, stockReady, canShip, canViewAmount, now }: ReasonOptions): Reason => {
  if (!stockReady && isPendingOrder(o)) return { tone: 'ok', head: 'Mengecek stok gudang…', text: '' };
  const days = ageDays(getOrderDateMs(o), now);
  switch (group) {
    case 'draft': {
      const issue = draftIssue(o);
      return {
        tone: 'warn', head: 'Masih draft.',
        text: issue === 'match' ? 'Ada buku yang belum cocok dengan katalog. Cocokkan dulu supaya bisa dikonfirmasi.'
          : issue === 'check' ? 'Periksa datanya di form, lalu konfirmasi supaya masuk antrian.' : 'Datanya lengkap. Konfirmasi supaya masuk antrian.',
      };
    }
    case 'ready': return { tone: 'ok', head: 'Siap dikemas.', text: 'Semua buku ada di gudang.' };
    case 'transfer': {
      const later = entry?.hold && entry.hold !== 'transfer';
      return {
        tone: 'warn', head: 'Menunggu transfer.',
        text: entry?.missing.length ? 'Stoknya belum cukup. Begitu diterima, pindah ke Menunggu stok.'
          : later ? 'Stoknya ada dan disisihkan. Begitu diterima, pindah ke Tertahan.'
          : 'Stoknya ada dan disisihkan. Begitu diterima, langsung Siap dikemas.',
      };
    }
    case 'retur': return { tone: 'warn', head: 'Menunggu resi return.', text: 'Bukunya masih di pembeli. Isi nomor order dan resinya, lalu order ini pindah sendiri ke Return.' };
    case 'hold':
      switch (entry?.hold) {
        case 'pin': return { tone: 'warn', head: 'Di-pin.', text: 'Stoknya ada. Lepas pin supaya bisa dikemas.' };
        case 'transfer': return { tone: 'warn', head: 'Transfer belum lunas.', text: 'Stoknya ada. Terima transfernya supaya bisa dikemas.' };
        case 'date': return { tone: 'warn', head: `Minta dikirim ${askedDate(o, now)}.`, text: 'Stoknya ada. Pindah sendiri ke Siap dikemas pada tanggal itu.' };
        case 'confirm': return { tone: 'warn', head: 'Tanya pembeli dulu.', text: 'Stoknya ada. Tandai Sudah setuju setelah pembeli mau dikirim.' };
        case 'match': return { tone: 'warn', head: 'Ada buku yang belum cocok dengan katalog.', text: 'Cocokkan dulu di form supaya stoknya bisa dicek.' };
        default: return { tone: 'warn', head: 'Belum ada buku.', text: 'Tambahkan bukunya lewat Edit order.' };
      }
    case 'wait': {
      const titles = new Set((o.items || []).filter((it) => !it.markedTertinggal && !it.markedRefund).map((it) => it.bookId)).size;
      return {
        tone: 'warn', head: days > 0 ? `Menunggu stok, sudah ${days} hari.` : 'Menunggu stok.',
        text: waitingFor(entry?.missing || [], titles, purchaseOrders, now),
      };
    }
    case 'resi':
      if (isShippingDateFuture(o.estimatedShippingDate)) return { tone: 'warn', head: `Minta dikirim ${askedDate(o, now)}.`, text: 'Resi sudah ada, tapi tanggalnya belum tiba.' };
      if (stockReady && !canShip) return { tone: 'warn', head: 'Stok gudangnya minus.', text: 'Cek dulu bukunya sebelum dikirim.' };
      return { tone: 'ok', head: 'Siap dikirim.', text: 'Resi sudah ada. Cetak, tempel, lalu tekan Kirim.' };
    case 'noresi': {
      const source = getResiSource(o);
      return { tone: 'warn', head: 'Belum ada resi.', text: source ? `Ambil dari ${AUTO_SHIP_LABELS[source].site} atau isi sendiri.` : 'Isi nomor resinya supaya bisa dikirim.' };
    }
    case 'shipped': {
      const sent = ageDays(getShippedDateMs(o), now);
      return { tone: 'ok', head: `Menunggu diambil pembeli${sent > 0 ? `, sudah ${sent} hari` : ''}.`, text: 'Tandai selesai setelah paketnya diambil.' };
    }
    case 'done': {
      const money = isUnbilled(o) ? 'Kiriman ini tidak ditagih.' : !canViewAmount || !o.paymentStatus ? '' : o.paymentStatus === 'paid' ? 'Uangnya sudah tercatat masuk.' : 'Uangnya belum lunas di Piutang.';
      return { tone: 'ok', head: 'Order selesai.', text: money };
    }
    case 'back': if (isSk(o)) return { tone: 'warn', head: 'Buku salah kirim sedang kembali.', text: 'Tandai Sudah diambil setelah bukunya sampai. Stoknya baru bertambah waktu itu.' };
      return { tone: 'bad', head: 'Tidak diambil pembeli.', text: 'Tandai Sudah diambil setelah paketnya kembali ke kamu.' };
    case 'cancel':
      if (isSk(o)) return o.precedingStatus === 'returned' ? { tone: 'ok', head: 'Buku sudah kembali.', text: 'Stoknya sudah bertambah.' } : { tone: 'bad', head: 'Dibatalkan.', text: `Pilihan di ${tagCode(o.wrongShipOf!.code)} sudah diganti.` };
      if (o.tertinggalCancelApplied) return { tone: 'bad', head: 'Dibatalkan.', text: 'Buku tertinggal ini tidak jadi dikirim.' };
      return { tone: 'bad', head: 'Dibatalkan.', text: o.precedingStatus === 'returned' ? `Paketnya tidak diambil pembeli dan sudah kembali${o.diambilAt ? ` ${shortDate(getTimestampMs(o.diambilAt), now)}` : ''}.` : '' };
  }
};

/** Perjalanan order. Order yang dibatalkan setelah paketnya kembali ditulis lengkap sampai paketnya diambil. */
export const detailSteps = (o: SalesOrder, author: string, now?: number): Step[] => {
  const steps = o.status === 'cancelled' && o.precedingStatus === 'returned' && !isSk(o)
    ? [...orderSteps({ ...o, status: 'returned' }, now).map((s): Step => ({ ...s, state: 'done' })), { label: 'Paket kembali', date: shortDate(getTimestampMs(o.diambilAt || o.cancelledAt), now), state: 'now' as const }]
    : orderSteps(o, now);
  return steps.map((s, i) => (i === 0 && author ? { ...s, date: [s.date, `oleh ${author}`].filter(Boolean).join(', ') } : s));
};

export interface DetailFact {
  label: string;
  value: string;
  copy?: string;
  /** Huruf angka */
  num?: boolean;
  soft?: boolean;
  tone?: 'red' | 'amber';
  /** Tombol selain Salin */
  open?: { label: string; photo?: string; orderCode?: string };
}

export interface FactGroup {
  title: string;
  /** Teks untuk tombol "Salin data kirim" */
  sendText?: string;
  facts: DetailFact[];
}

export interface FactOptions {
  courier: string;
  unpaidTransfer: boolean;
  /** Nomor rekening pribadi dari Pengaturan */
  bankAccount: string;
  name: string;
  now?: number;
}

const iopenFact = (o: SalesOrder): DetailFact | null => {
  const info = (o as any).iopenAutoOrder;
  if (!info?.state) return null;
  const label: Record<string, string> = {
    running: 'Sedang diproses', done: `Order ${info.orderNo || ''} dibuat${info.replacedOrderNo ? `, menggantikan ${info.replacedOrderNo}` : ''}`, failed: 'Gagal', error: 'Gagal', unknown: 'Perlu dicek',
  };
  const ok = info.state === 'done' || info.state === 'running';
  return { label: 'Auto iOPEN', value: [label[info.state] || info.state, info.error].filter(Boolean).join(': '), tone: ok ? undefined : 'red' };
};

/** Hanya data yang terisi. */
export const detailFacts = (o: SalesOrder, { courier, unpaidTransfer, bankAccount, name, now }: FactOptions): FactGroup[] => {
  const text = (v?: string) => (v || '').trim();
  const resi = getOrderResi(o);
  const source = getResiSource(o);
  const store = text(o.pickupDetails);
  const phone = text(o.phoneNumber);
  const account = text(o.customerPlatformName);
  const copyable = (label: string, value: string, num = true): DetailFact => ({ label, value, copy: value, num });
  const waitingResi = isPendingOrder(o) || o.status === 'packed';
  const resiFact: DetailFact = resi ? copyable('Nomor resi', resi)
    : { label: 'Nomor resi', value: waitingResi && source ? `Diambil dari ${AUTO_SHIP_LABELS[source].site} setelah dikemas` : '', soft: true };
  const links: DetailFact[] = [
    ...(o.parentOrderCode ? [{ label: 'Bagian dari', value: `#${o.parentOrderCode.replace(/^#/, '')}`, num: true, open: { label: 'Buka', orderCode: o.parentOrderCode } }] : []),
    ...(o.childOrderCodes || []).map((code) => ({ label: 'Sisanya di', value: `#${code.replace(/^#/, '')}`, num: true, open: { label: 'Buka', orderCode: code } })),
  ];
  const tail: DetailFact[] = [
    { label: 'Minta dikirim', value: askedDate(o, now) },
    { label: 'Catatan', value: text(o.customerNote) },
    ...links,
  ];
  const groups: FactGroup[] = [];
  if (isMarketplaceOrder(o)) {
    groups.push({
      title: `Pesanan ${o.platformChannel || o.platformOrder || 'marketplace'}`,
      facts: [copyable('Nomor order', text(o.orderNumber)), copyable('Nama akun', account, false), resiFact, ...tail],
    });
  } else {
    const place = [courier, store].filter(Boolean).join(' ');
    groups.push({
      title: 'Pengiriman',
      sendText: [name, phone, place].filter(Boolean).join('\n'),
      facts: [
        resiFact,
        copyable('Telepon', phone),
        store ? copyable(courier || 'Toko / alamat', store) : { label: 'Kirim lewat', value: courier },
        { label: 'Foto alamat', value: o.addressPhotoUrl ? 'Ada' : '', open: { label: 'Lihat', photo: o.addressPhotoUrl } },
        // Post Office: uangnya ditransfer ke rekening pribadi, jadi nomornya sering disalin dari sini
        { ...copyable('Rekening', /post|郵局/i.test(courier) ? text(bankAccount) : '') },
      ],
    }, {
      title: 'Order',
      facts: [
        { label: 'Reseller', value: isResellerOrder(o) ? text(o.partnerName) : '' },
        copyable('Nomor order', text(o.orderNumber)),
        ...[iopenFact(o)].filter((f): f is DetailFact => !!f),
        copyable('Nama akun', text(o.customerName) ? account : '', false),
        { label: 'Bayar', value: isKu(o) ? 'Tidak ditagih, kirim ulang' : isSk(o) ? 'Tidak ditagih' : o.paymentMethod === 'Transfer' ? (unpaidTransfer ? 'Transfer, belum lunas' : 'Transfer, lunas') : text(o.paymentMethod), tone: unpaidTransfer ? 'amber' : undefined },
        { label: 'Platform order', value: text(o.platformOrder) },
        { label: 'Campaign', value: text(o.orderType) },
        ...tail,
      ],
    });
  }
  return groups.map((g) => ({ ...g, facts: g.facts.filter((f) => f.value) })).filter((g) => g.facts.length);
};

export interface DetailActions {
  /** Langkah berikutnya, tombol berwarna */
  main: RowAction | null;
  /** Tombol biasa di sebelahnya */
  side: RowAction[];
  /** Tombol di samping alasan */
  split: RowAction | null;
  /** Isi menu Lainnya */
  more: RowAction[];
}

export interface DetailActionOptions extends Pick<ActionOptions, 'canEdit' | 'canIncome'> {
  isOwner: boolean;
}

/** Semua tindakan untuk order ini, masing-masing satu kali. */
export const detailActions = (row: Row, { canEdit, canIncome, isOwner }: DetailActionOptions): DetailActions => {
  const { order: o, group } = row;
  const main = mainAction(row, { canEdit, canIncome });
  const processed = !!o.status && o.status !== 'draft';
  const pending = !processed;
  const extra: (RowAction | false)[] = canEdit ? [
    processed && isOwner && !isSk(o) && { key: 'edit', label: 'Edit data order' },
    pending && isIopenManualCandidate(o) && { key: 'iopenTry', label: 'Latihan order iOPEN' },
    o.status === 'confirmed' && (o.items || []).length > 1 && { key: 'split', label: 'Kirim sebagian' },
    canDropLeftover(o) && { key: 'dropLeft', label: 'Tidak jadi dikirim', danger: true },
    canRefund(o) && { key: 'refund', label: 'Refund Marketplace', danger: true },
  ] : [];
  const all = [...menuActions(row, { canEdit }), ...extra.filter((a): a is RowAction => !!a)].filter((a) => a.key !== main?.key);
  // Yang merusak paling bawah
  all.sort((a, b) => Number(!!a.danger) - Number(!!b.danger));
  const take = (key: RowAction['key']) => {
    const at = all.findIndex((a) => a.key === key);
    return at < 0 ? null : all.splice(at, 1)[0];
  };
  const split = group === 'wait' ? take('split') : null;
  const side = [take('print') || take('invoice'), pending ? take('edit') : null].filter((a): a is RowAction => !!a);
  return { main, side, split, more: all };
};
