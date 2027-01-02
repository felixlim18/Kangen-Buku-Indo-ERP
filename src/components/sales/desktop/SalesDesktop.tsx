// Sales Orders di layar 1024px ke atas: antrian kerja (Pending -> Dikemas -> Dikirim) dengan panel rincian di samping.
// SalesTab memegang data dan jendela lama; komponen ini memegang tampilan dan tindakan cepat.
import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, Inbox, LayoutList, MoreHorizontal, Plus, Search, ShoppingBag, SlidersHorizontal, X } from 'lucide-react';
import type { Book, SalesOrder } from '../../../types';
import { useAuth } from '../../../lib/auth-context';
import { formatPrintResult, getLabelBooks, getPrintSection, publishShipOrder, requestPrintLabels } from '../../../lib/auto-ship';
import { isUnpaidTransferOrder, undoSplitTransaction } from '../../../lib/db-helpers';
import { toLocalDateStr } from '../../../lib/date-utils';
import { formatNTDShort } from '../../../lib/decimal-utils';
import { getActiveModalCount } from '../../../lib/modal-stack';
import { parseShippingDate, shortDate } from '../../../lib/order-dates';
import {
  fetchResi, packOrders, saveOrderNumber, saveResi, setAskedDate, setDraft, setNeedsConfirmation, setPinned, shipOrders, undoPack, type BatchResult,
} from '../../../lib/sales-actions';
import { getEffectiveOrderLogistics, sanitizeResiNumber } from '../../../lib/sales-logistics-utils';
import {
  ALL_GROUPS, STAGE_GROUPS, buildPendingQueue, canShipNow, countStage, getKemasItems, getOrderResi, getResiSource, groupOrders,
  hasUnmatchedBook, isLateShipped, isPendingOrder, LATE_SHIPPED_DAYS, matchesSearch, overtakenBy, placeAfterPayment, type GroupKey, type QueueEntry, type StageKey,
} from '../../../lib/sales-queue';
import { displayCode, displayName, shownItems, type ActionKey, type FactField, type Row } from '../../../lib/sales-row-view';
import { getResolvedPlatform } from '../../../lib/shipping-order';
import { codBillOf, dpOf } from '../../../lib/dp';
import { findSameOrderNumber } from '../../../lib/order-form';
import { logSoWith } from '../../../lib/so-activity';
// Sebelum komponennya: OrderWindows.css menimpa sebagian aturan dasar di sini
import './SalesDesktop.css';
import './ActionWindows.css';
import { FilterPanel, type FilterModel } from './FilterPanel';
import { OrderDetail } from './OrderDetail';
import { OrderForm, type OrderFormProps } from './OrderForm';
import { OrderPanel } from './OrderPanel';
import { OrderRow, type RowView } from './OrderRow';
import { AskDialog, Menu, Toast, type Ask, type ToastState } from './parts';
import { SalesMoney, type SalesMoneyKind } from '../../income/SalesMoney';
import { splitPair, splitRemoveBlock, undoSplitBlock, undoSplitText } from '../../../lib/split-order';
import { removeBlock, returnBlock, revertBlock, tagCode } from '../../../lib/wrong-ship';
import { WrongShipHost, type WrongOpen } from '../wrong-ship/WrongShipSmall';
import { OvertakeAllWindow, OvertakeWindow, type OvertakeEnv, type OvertakeItem } from '../OvertakeWindow';

/** Tindakan yang membuka jendela lama di SalesTab. `ship` = order yang harus dicek dulu sebelum dikirim. */
export type OrderWindow =
  | 'edit' | 'packNow' | 'transfer' | 'ship' | 'print' | 'complete' | 'return' | 'pickedUp' | 'revert' | 'split' | 'invoice'
  | 'reco' | 'iopen' | 'remove' | 'cancelWeb' | 'iopenTry' | 'refund' | 'dropLeft' | 'detail';

export interface SalesDesktopProps {
  /** Semua order: dipakai membagi stok, jadi tidak boleh yang sudah difilter */
  orders: SalesOrder[];
  /** Order yang lolos Filter (tanggal, platform, sumber, pengiriman) */
  visible: SalesOrder[];
  loading: boolean;
  stock: 'loading' | 'ready' | 'error';
  onRetryStock: () => void;
  stockOf: (bookId: string) => number;
  books: Book[];
  couriers: { name: string }[];
  channelColor: (name: string) => string;
  canEdit: boolean;
  canViewAmount: boolean;
  canIncome: boolean;
  initialQuery: string;
  filterCount: number;
  filter: FilterModel;
  pull: { busy: boolean; text: string; start: () => void; cancel?: () => void };
  /** Isi menu ⋯ atas; `run` menerima order yang sedang tampil (untuk Export CSV) */
  tools: { label: string; on?: boolean; run: (shown: SalesOrder[]) => void }[];
  onNewOrder: () => void;
  /** Pindah ke tab lain di aplikasi (setTab dari App), dipakai tombol Buka Penerimaan Transfer */
  onOpenTab?: (tab: string) => void;
  /** Proses Massal untuk order Dikemas; tidak ada = pengguna tidak punya izin sales.prosesMassal */
  bulk?: { count: number; open: () => void };
  onWindow: (key: OrderWindow, order: SalesOrder) => void;
  /** Order yang sedang dicetak atau dibuatkan order iOPEN dari SalesTab */
  working: { id: string; text: string } | null;
  /** Proses Massal terbuka: urutan label dipegang jendela itu */
  bulkOpen: boolean;
  /** Jendela lama di SalesTab yang tidak tercatat di modal-stack sedang terbuka (selalu paling depan): Esc berikutnya miliknya */
  windowOpen: boolean;
  /** Form Orderan Baru atau Edit order yang sedang terbuka */
  form: Omit<OrderFormProps, 'orders' | 'books' | 'channelColor' | 'stockReady' | 'stockOf' | 'covered' | 'onSaved' | 'onOpenOrder' | 'onPreview'> | null;
  /** Order yang rincian lengkapnya sedang terbuka */
  detail: SalesOrder | null;
  onCloseDetail: () => void;
  purchaseOrders: any[];
  isOwner: boolean;
  authorOf: (order: SalesOrder) => string;
  /** Rekening pribadi dari Pengaturan, untuk order Post Office */
  bankAccount: string;
  onPreview: (image: { url: string; title: string }) => void;
}

const PAGE = 50;

const GROUPS: Record<GroupKey, { title: string; hint: string; empty?: string }> = {
  draft: { title: 'Draft', hint: 'Konfirmasi dulu supaya masuk antrian.' },
  ready: { title: 'Siap dikemas', hint: 'Stok ada di gudang. Order terbaru di atas.', empty: 'Semua yang siap sudah dikemas.' },
  lengkapi: { title: 'Perlu dilengkapi', hint: 'Sisa kirim sebagian atau kirim ulang. Setelah datanya disimpan, masuk antrian sendiri.' },
  transfer: { title: 'Menunggu transfer', hint: 'Belum dibayar. Begitu diterima, pindah sendiri ke tempatnya.' },
  retur: { title: 'Menunggu resi return', hint: 'Buku sudah di luar. Isi nomor order dan resi, lalu pindah sendiri ke Return.' },
  hold: { title: 'Tertahan', hint: 'Ada yang perlu kamu bereskan dulu.' },
  wait: { title: 'Menunggu stok', hint: 'Pindah sendiri ke Siap dikemas begitu bukunya datang.' },
  resi: { title: 'Siap dikirim', hint: 'Resi sudah ada. Yang terakhir dikemas di atas.', empty: 'Belum ada order yang siap dikirim.' },
  noresi: { title: 'Belum ada resi', hint: 'Diambil otomatis dari Shopee dan iOPEN. Sisanya isi manual.' },
  shipped: { title: 'Dikirim', hint: 'Menunggu diambil pembeli.' },
  done: { title: 'Selesai', hint: '' },
  back: { title: 'Return', hint: 'Tandai setelah paketnya kamu ambil.' },
  cancel: { title: 'Cancel', hint: '' },
};
/** Tindakan yang tidak mengubah order: boleh kapan saja */
const READ_ONLY: ActionKey[] = ['copyResi', 'print', 'invoice', 'reco', 'transfer'];
const PENDING_QUEUE: GroupKey[] = ['ready', 'transfer', 'hold', 'wait'];
const SMALL_STAGES: { key: StageKey; label: string }[] = [
  { key: 'selesai', label: 'Selesai' }, { key: 'return', label: 'Return' }, { key: 'cancel', label: 'Cancel' }, { key: 'semua', label: 'Semua' },
];

export const SalesDesktop: React.FC<SalesDesktopProps> = (props) => {
  const { orders, visible, stock, stockOf, books, couriers, channelColor, canEdit, canViewAmount, canIncome, filterCount, pull, working } = props;
  const uid = useAuth().user?.uid || 'anonymous';

  const [stage, setStage] = useState<StageKey>('pending');
  const [query, setQuery] = useState(props.initialQuery);
  const [openId, setOpenId] = useState('');
  const [menu, setMenu] = useState(''); // id order, 'panel', atau 'top'
  const [showDraft, setShowDraft] = useState(false);
  const [showFilter, setShowFilter] = useState(false);
  const [limits, setLimits] = useState<Record<string, number>>({});
  const [ask, setAsk] = useState<Ask | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  // Jendela Penerimaan Transfer: terima transfer atau batalkan order yang sudah dibayar
  const [money, setMoney] = useState<{ kind: SalesMoneyKind; id: string } | null>(null);
  // Pesan sesudah Terima transfer: sebut ke mana order Pending ini pindah. undefined = pakai teks bawaan jendela.
  const afterPay = (o: SalesOrder) => (left: number): string | undefined => {
    if (!isPendingOrder(o) || stock !== 'ready') return undefined;
    if (left > 0) return `Masih kurang ${formatNTDShort(left)}. Order tetap di Menunggu transfer sampai lunas.`;
    const g = placeAfterPayment(o, orders, { stockOf, isUnpaidTransfer: isUnpaidTransferOrder });
    return `${dpOf(o) ? 'Transfer di mukanya' : 'Order'} lunas, pindah ke ${GROUPS[g].title}.`;
  };
  // Order yang mau dikemas memakai buku milik order lebih awal: satu order (Kemas) atau beberapa (Kemas semua)
  const [overtake, setOvertake] = useState<{ items: OvertakeItem[]; safe: SalesOrder[]; all: boolean } | null>(null);
  // Jendela Salah Kirim (salah kirim, ganti, batalkan, resi return, uang selisih)
  const [wrong, setWrong] = useState<WrongOpen | null>(null);
  const [job, setJob] = useState(''); // kemajuan pekerjaan massal: "Mengemas 3/12"
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());

  // ===== Data layar =====
  const queue = useMemo(
    () => (stock === 'ready' ? buildPendingQueue(orders, { stockOf, isUnpaidTransfer: isUnpaidTransferOrder }) : []),
    [orders, stock, stockOf]
  );
  const groups = useMemo(() => groupOrders(visible, queue), [visible, queue]);
  const rows = useMemo(() => {
    const entries = new Map<string, QueueEntry>(queue.map((e: QueueEntry) => [e.order.id, e]));
    return Object.fromEntries(
      ALL_GROUPS.map((group) => [group, groups[group].map((order): Row => ({ order, group, entry: entries.get(order.id) }))])
    ) as Record<GroupKey, Row[]>;
  }, [groups, queue]);

  // Order Dikirim lewat LATE_SHIPPED_DAYS hari: naik ke kotak sendiri, baris mendapat tombol Tandai return
  const late = useMemo(() => rows.shipped.filter((r) => isLateShipped(r.order)).map((r): Row => ({ ...r, late: true })), [rows]);

  const find = useDeferredValue(query.trim());
  const found = useMemo(() => (find ? ALL_GROUPS.flatMap((g) => rows[g].filter((r) => matchesSearch(r.order, find))) : []), [rows, find]);
  const openRow = useMemo(() => (openId ? ALL_GROUPS.flatMap((g) => rows[g]).find((r) => r.order.id === openId) : undefined), [rows, openId]);

  // Rincian lengkap bisa dibuka untuk order yang sedang tidak tampil karena Filter, jadi dicari di semua order.
  const detailId = props.detail?.id || '';
  const detailRow = useMemo((): Row | undefined => {
    const order = detailId ? orders.find((o) => o.id === detailId) : undefined;
    if (!order) return undefined;
    const one = groupOrders([order], queue);
    return { order, group: ALL_GROUPS.find((g) => one[g].length)!, entry: queue.find((e) => e.order.id === detailId) };
  }, [detailId, orders, queue]);

  const keys = STAGE_GROUPS[stage].filter((g) => !(stage === 'pending' && g === 'draft' && !showDraft));
  const stockPending = stock !== 'ready' && !find && keys.some((g) => PENDING_QUEUE.includes(g));
  const sections: { key: string; tone: string; title: string; hint: string; rows: Row[]; empty: string }[] = find
    ? [{ key: 'search', tone: 'search', title: 'Hasil pencarian', hint: 'Dicari di semua status, termasuk yang sudah selesai.', rows: found, empty: filterCount ? 'Tidak ada order yang cocok. Filter sedang aktif, jadi sebagian order disembunyikan.' : 'Tidak ada order yang cocok. Coba nama lain, nomor order, resi, atau judul buku.' }]
    : [
        ...(stage === 'dikirim' && late.length ? [{
          key: 'late', tone: 'late', title: `Lewat ${LATE_SHIPPED_DAYS} hari, belum selesai`,
          hint: `Sudah dikirim lebih dari ${LATE_SHIPPED_DAYS} hari. Cek ke pembeli atau kurir, lalu tandai Selesai atau Return.`,
          rows: late, empty: '',
        }] : []),
        ...keys
          .filter((g) => !(stockPending && PENDING_QUEUE.includes(g)))
          .map((g) => ({ g, list: g === 'shipped' && stage === 'dikirim' ? rows.shipped.filter((r) => !isLateShipped(r.order)) : rows[g] }))
          .filter(({ g, list }) => list.length || keys.length === 1 || (stage !== 'semua' && GROUPS[g].empty))
          .map(({ g, list }) => ({
            key: g, tone: g, title: g === 'shipped' && stage === 'dikirim' ? 'Menunggu diambil' : GROUPS[g].title,
            hint: g === 'shipped' && stage === 'dikirim' ? 'Yang terakhir dikirim di atas.' : GROUPS[g].hint, rows: list,
            empty: filterCount ? 'Tidak ada order yang cocok dengan Filter.' : GROUPS[g].empty || 'Tidak ada order di sini sekarang.',
          })),
      ];
  const shown = find ? found : STAGE_GROUPS[stage].flatMap((g) => rows[g]);
  const limitOf = (key: string) => limits[key] || PAGE;

  // ===== Menjalankan tindakan =====
  const latest = useRef(props);
  latest.current = props;
  const busyRef = useRef(new Set<string>());
  const mark = (list: SalesOrder[], on: boolean) => {
    list.forEach((o) => (on ? busyRef.current.add(o.id) : busyRef.current.delete(o.id)));
    setBusy(new Set(busyRef.current));
  };
  const fail = (err: any) => setToast({ text: String(err?.message || err), error: true });
  const toastBusy = (o: SalesOrder) => setToast({ text: `Order ${displayName(o)} masih diproses. Tunggu sebentar.`, error: true });

  /** Kunci order selama `work` jalan. Klik kedua pada order yang masih diproses diabaikan. */
  const track = async (list: SalesOrder[], work: (mine: SalesOrder[]) => Promise<unknown>) => {
    const mine = list.filter((o) => !busyRef.current.has(o.id));
    if (!mine.length) {
      if (list.length) toastBusy(list[0]);
      return;
    }
    mark(mine, true);
    try {
      await work(mine);
    } catch (err) {
      fail(err);
    } finally {
      mark(mine, false);
      if (mine.length > 1) setJob('');
    }
  };

  // Yang menulis stok atau jurnal antre satu per satu, supaya beberapa klik cepat tidak saling menimpa.
  const line = useRef<Promise<unknown>>(Promise.resolve());
  // `stockJobs` = berapa pekerjaan stok yang jalan atau menunggu giliran; jendela lama tidak boleh menulis selama itu.
  const stockJobs = useRef(0);
  const inLine = <T,>(work: () => Promise<T>): Promise<T> => {
    stockJobs.current += 1;
    const turn = line.current.then(work).finally(() => { stockJobs.current -= 1; });
    line.current = turn.catch(() => {});
    return turn;
  };
  /** Jendela lama yang menulis order tidak boleh dibuka selagi antrian bekerja. True = boleh lanjut. */
  const quiet = () => {
    if (stockJobs.current === 0) return true;
    setToast({ text: 'Masih ada order yang sedang dikemas atau dikirim. Tunggu sampai selesai.', error: true });
    return false;
  };

  // Order yang baru dikemas tapi belum terlihat di `orders` (data live menyusul sebentar): stoknya dikurangi di sini.
  const justPacked = useRef<SalesOrder[]>([]);
  /** Yang masih Pending di data terbaru: hanya itu yang stoknya belum dikurangi data live. */
  const stillPending = (list: SalesOrder[]) => {
    const pending = new Set(latest.current.orders.filter(isPendingOrder).map((o) => o.id));
    return list.filter((o) => pending.has(o.id));
  };
  const stockNow = (bookId: string) => {
    justPacked.current = stillPending(justPacked.current);
    return justPacked.current
      .flatMap(getKemasItems)
      .reduce((left, it) => (it.bookId === bookId ? left - it.qty : left), latest.current.stockOf(bookId));
  };

  const report = ({ done, failed }: BatchResult, word: string, undo?: (done: SalesOrder[]) => void) => setToast({
    text: [
      done.length === 1 ? `Order ${displayName(done[0])} ${word}` : done.length > 1 ? `${done.length} order ${word}` : '',
      failed.length ? `${failed.length} gagal` : '',
    ].filter(Boolean).join(', '),
    details: failed.map((f) => `${displayName(f.order)} (${displayCode(f.order)}): ${f.reason}`),
    error: failed.length > 0,
    undo: undo && done.length ? () => undo(done) : undefined,
  });
  const progress = (verb: string, total: number) => (r: BatchResult) => {
    if (total > 1) setJob(`${verb} ${r.done.length + r.failed.length}/${total}`);
  };

  const packing = useRef<SalesOrder[]>([]); // sedang dikemas atau menunggu giliran, stoknya belum dikurangi
  const pack = (list: SalesOrder[]) => track(list, async (mine) => {
    packing.current.push(...mine);
    try {
      progress('Mengemas', mine.length)({ done: [], failed: [] });
      const result = await inLine(() => packOrders(mine, uid, stockNow, progress('Mengemas', mine.length)));
      justPacked.current.push(...stillPending(result.done));
      report(result, 'dikemas', unpack);
    } finally {
      packing.current = packing.current.filter((o) => !mine.includes(o));
    }
  });
  /** Kemas, tapi tanya dulu kalau ada order lebih awal yang kehabisan buku karenanya. */
  const askPack = (list: SalesOrder[], all = false) => {
    // Klik cepat berturut-turut: order yang baru atau sedang dikemas sudah tidak antre, dan bukunya sudah terpakai
    const taken = new Map<string, SalesOrder>(stillPending([...justPacked.current, ...packing.current]).map((o): [string, SalesOrder] => [o.id, o]));
    const used = [...taken.values()].flatMap(getKemasItems);
    const left = (bookId: string) => used.reduce((n, it) => (it.bookId === bookId ? n - it.qty : n), latest.current.stockOf(bookId));
    const line = buildPendingQueue(latest.current.orders.filter((o) => !taken.has(o.id)), { stockOf: left, isUnpaidTransfer: isUnpaidTransferOrder });
    const items = list.map((order) => ({ order, ahead: overtakenBy(order, line, left) })).filter((i) => i.ahead.length);
    if (!items.length) return pack(list);
    setToast(null);
    setOvertake({ items, safe: list.filter((o) => !items.some((i) => i.order.id === o.id)), all });
  };
  const unpack = (list: SalesOrder[]) => track(list, async (mine) => {
    const result = await inLine(() => undoPack(mine, uid));
    const back = new Set(result.done.map((o) => o.id));
    justPacked.current = justPacked.current.filter((o) => !back.has(o.id));
    report(result, 'kembali ke Pending');
  });
  const ship = (list: SalesOrder[]) => track(list, async (mine) => {
    progress('Mengirim', mine.length)({ done: [], failed: [] });
    report(await inLine(() => shipOrders(mine, uid, progress('Mengirim', mine.length))), 'dikirim');
  });
  const getResi = (list: SalesOrder[]) => track(list, async (mine) => {
    progress('Mengambil resi', mine.length)({ done: [], failed: [] });
    report(await fetchResi(mine, progress('Mengambil resi', mine.length)), 'dapat resi');
  });
  /** Perubahan satu isian order, dengan Urungkan */
  const change = (o: SalesOrder, text: string, work: () => Promise<unknown>, undo: () => Promise<unknown>) => track([o], async () => {
    await work();
    setToast({ text, undo: () => track([o], async () => { await undo(); setToast({ text: `Order ${displayName(o)} kembali seperti semula` }); }) });
  });

  const courierOf = useMemo(() => (o: SalesOrder) => getEffectiveOrderLogistics(o, couriers, ''), [couriers]);
  const printable = (list: SalesOrder[]) => list.flatMap((o) => {
    const orderNo = o.orderNumber || '';
    const section = getPrintSection(orderNo, getOrderResi(o), getResolvedPlatform(o));
    return section ? [{ orderNo, section }] : [];
  });
  const printAll = async (list: SalesOrder[]) => {
    setJob('Mencetak resi');
    try {
      const { text, ok } = formatPrintResult(await requestPrintLabels(printable(list)));
      setToast({ text, error: !ok });
    } catch (err) {
      fail(err);
    } finally {
      setJob('');
    }
  };
  const askShip = (list: SalesOrder[], skipped = 0) => {
    const today = `Tanggal kirim hari ini, ${shortDate(Date.now())}.`;
    const one = list.length === 1 && !skipped ? list[0] : null;
    setAsk({
      title: one ? `Kirim order ${displayName(one)}?` : `Kirim ${list.length} order?`,
      body: one
        ? `${[courierOf(one), `resi ${getOrderResi(one)}`].filter(Boolean).join(', ')}. ${dpOf(one) && canViewAmount ? `Tagihan COD ${formatNTDShort(codBillOf(one))}. ` : ''}${today}`
        : `Semuanya sudah punya resi. ${today}${skipped ? ` ${skipped} order tidak ikut karena tanggal kirimnya belum tiba atau stoknya minus.` : ''}`,
      yes: one ? 'Kirim' : `Kirim ${list.length} order`,
      run: () => {
        // Order bisa berubah selagi dialog terbuka: cek ulang dari data terbaru
        const byId = new Map<string, SalesOrder>(latest.current.orders.map((o): [string, SalesOrder] => [o.id, o]));
        const fresh = list.flatMap((o) => {
          const now = byId.get(o.id);
          return now && now.status === 'packed' && getOrderResi(now) && canShipNow(now, latest.current.stockOf) ? [now] : [];
        });
        if (!fresh.length) return setToast({ text: 'Order sudah berubah, jadi tidak dikirim. Cek lagi.', error: true });
        return ship(fresh);
      },
    });
  };

  const copy = (text: string, label: string) =>
    navigator.clipboard.writeText(text).then(() => setToast({ text: `${label} disalin` }), () => fail('Tidak bisa menyalin. Izinkan akses papan klip di Chrome.'));

  const act = (key: ActionKey, { order: o }: Row) => {
    const name = displayName(o);
    setMenu('');
    const readOnly = READ_ONLY.includes(key);
    if (!readOnly && (busyRef.current.has(o.id) || working?.id === o.id)) return toastBusy(o);
    /** Buka jendela lama hanya kalau antrian sedang diam */
    const openOld = (k: OrderWindow) => (readOnly || quiet() ? props.onWindow(k, o) : undefined);
    if (key === 'edit' && detailRow) setToast(null); // pesan di atas layar akan menutupi kepala form
    if (key === 'edit' && props.form) {
      // Rincian dibuka dari form ("Buka order itu"): mengedit order ini memakai form yang sama
      return setAsk({
        title: 'Buang form yang sedang diisi?', body: `Order ${displayCode(o)} akan dibuka untuk diedit. Isian form yang belum tersimpan hilang.`,
        yes: 'Buang dan edit', no: 'Kembali', danger: true, run: () => openOld('edit'),
      });
    }
    const no = key === 'revert' ? revertBlock(o) : key === 'return' ? returnBlock(o) : key === 'remove' || key === 'cancelWeb' ? removeBlock(o) || splitRemoveBlock(o, orders) : key === 'undoSplit' ? undoSplitBlock(splitPair(o, orders)) : '';
    if (no) return setWrong({ kind: 'block', id: o.id, block: { title: key === 'revert' ? 'Belum bisa dikembalikan' : key === 'return' ? 'Tidak bisa ditandai Return' : key === 'undoSplit' ? 'Kirim sebagian belum bisa dibatalkan' : key === 'cancelWeb' ? 'Belum bisa dibatalkan' : 'Belum bisa dihapus', text: no, ...(o.wrongShipOf ? { openId: o.wrongShipOf.id, openCode: tagCode(o.wrongShipOf.code) } : {}) } });
    switch (key) {
      case 'wrong':
      case 'wrongChange':
      case 'wrongCancel':
      case 'returnResi':
      case 'buyAgain':
        if (!canEdit || !quiet()) return;
        setToast(null);
        return setWrong({ kind: ({ wrong: 'start', wrongChange: 'change', wrongCancel: 'cancel', returnResi: 'resi', buyAgain: 'again' } as const)[key], id: o.id });
      case 'transfer': if (!canIncome) return; setToast(null); return setMoney({ kind: 'terima', id: o.id });
      case 'cancelPaid':
      case 'refundPaid': if (!canIncome || !quiet()) return; setToast(null); return setMoney({ kind: 'batal', id: o.id });
      case 'undoSplit': {
        const { child, parent } = splitPair(o, orders);
        if (!child || !parent) return;
        return setAsk({
          title: 'Batalkan kirim sebagian?', body: undoSplitText(parent, child, canViewAmount ? formatNTDShort : undefined), yes: 'Batalkan kirim sebagian', no: 'Kembali', danger: true,
          run: () => track([child, parent], async (mine) => {
            if (mine.length < 2) return toastBusy(o);
            const r = await inLine(() => undoSplitTransaction(child.id));
            setToast({ text: `Kirim sebagian dibatalkan. Buku kembali ke ${r.parentOrderCode}.` });
          }),
        });
      }
      case 'pack': return askPack([o]);
      case 'getResi': return getResi([o]);
      case 'copyResi': return copy(getOrderResi(o), 'Resi');
      case 'confirm': return change(o, `Order ${name} masuk antrian`, () => setDraft(o, false), () => setDraft(o, true));
      case 'agreed': return change(o, `Order ${name} tidak lagi menunggu konfirmasi`, () => setNeedsConfirmation(o, false), () => setNeedsConfirmation(o, true));
      case 'pin': return change(o, `Order ${name} di-pin`, () => setPinned(o, true), () => setPinned(o, false));
      case 'unpin': return change(o, `Pin order ${name} dilepas`, () => setPinned(o, false), () => setPinned(o, true));
      case 'ship': return canShipNow(o, stockOf) ? askShip([o]) : openOld('ship');
      case 'setDate': {
        const before = o.estimatedShippingDate || '';
        const asked = parseShippingDate(before);
        return setAsk({
          title: `Tanggal kirim ${name}`,
          body: 'Order ini baru bisa dikemas pada tanggal itu. Kosongkan kalau pembeli tidak minta tanggal tertentu.',
          yes: 'Simpan',
          field: { label: 'Minta dikirim', type: 'date', value: asked ? toLocalDateStr(asked) : '' },
          run: (date) => change(o, `Tanggal kirim order ${name} disimpan`, () => setAskedDate(o, date), () => setAskedDate(o, before)),
        });
      }
      case 'fillResi': {
        const before = getOrderResi(o);
        return setAsk({
          title: `Resi ${name}`,
          body: `Ketik atau scan nomor resi${courierOf(o) ? ` ${courierOf(o)}` : ''}. Order belum dikirim sebelum kamu menekan Kirim.`,
          yes: 'Simpan',
          field: { label: 'Nomor resi', type: 'text', value: before, required: true },
          run: (resi) => {
            if (!sanitizeResiNumber(resi)) return setToast({ text: 'Nomor resi belum diisi', error: true });
            return change(o, `Resi order ${name} disimpan`, () => saveResi(o, resi), () => saveResi(o, before));
          },
        });
      }
      default: return openOld(key);
    }
  };

  /** Nomor resi atau nomor order yang diubah langsung di panel. False = ditolak, isiannya tetap terbuka. */
  const saveFact = (o: SalesOrder, field: FactField, typed: string): boolean => {
    const isResi = field === 'resi';
    const label = isResi ? 'Nomor resi' : 'Nomor order';
    const before = isResi ? getOrderResi(o) : o.orderNumber || '';
    const value = isResi ? sanitizeResiNumber(typed) : typed.replace(/\s+/g, '');
    if (value === before) return true;
    const refuse = (text: string) => { setToast({ text, error: true }); return false; };
    if (!value) return refuse(`${label} belum diisi`);
    if (busyRef.current.has(o.id) || working?.id === o.id) { toastBusy(o); return false; }
    if (!isResi && (o as any).iopenAutoOrder?.state === 'running') return refuse('Order iOPEN sedang dibuat dan nomornya terisi sendiri. Tunggu sampai selesai.');
    const write = async (from: string, to: string) => {
      await (isResi ? saveResi(o, to) : saveOrderNumber(o, to));
      logSoWith(o, 'UPDATE', `${label} diubah`, { before: from || 'Kosong', after: to || 'Kosong' });
    };
    const run = () => { void change(o, `${label} ${displayName(o)} disimpan`, () => write(before, value), () => write(value, before)); };
    const twin = isResi ? orders.find((x) => x.id !== o.id && x.status !== 'cancelled' && sanitizeResiNumber(getOrderResi(x)) === value) : findSameOrderNumber(orders, value, o.id);
    if (!twin) { run(); return true; }
    setToast(null);
    setAsk({
      title: `${label} sudah dipakai`, body: `${value} sudah tercatat di ${displayCode(twin)}, ${displayName(twin)}. Simpan juga di order ${displayName(o)}?`,
      yes: 'Tetap simpan', no: 'Kembali', run,
    });
    return false;
  };

  // Baris dibungkus React.memo, jadi fungsi yang diberikan harus tetap sama antar render.
  const actRef = useRef(act);
  actRef.current = act;
  const covers = useMemo(() => new Map<string, string>(books.map((b) => [b.id, b.cover || ''])), [books]);
  const overtakeEnv: OvertakeEnv = { stockOf, purchaseOrders: props.purchaseOrders, isUnpaidTransfer: isUnpaidTransferOrder, coverOf: (id) => covers.get(id) || '' };
  const view = useMemo((): RowView => ({
    courierOf, channelColor, canEdit, canIncome, canViewAmount,
    coverOf: (o) => { const it = shownItems(o)[0]; return it?.bookCover || covers.get(it?.bookId || '') || ''; },
    act: (key, row) => { actRef.current(key, row); },
    open: (id) => { setMenu(''); setOpenId((prev) => (prev === id ? '' : id)); },
    menu: setMenu,
  }), [courierOf, channelColor, canEdit, canIncome, canViewAmount, covers]);

  const queueIndex = (o: SalesOrder) => queue.findIndex((e) => e.order.id === o.id);
  const openWrong = (next: WrongOpen) => { if (quiet()) { setToast(null); setWrong(next); } };
  /** Buka order lain dari SO terkait: di panel, atau di rincian lengkap kalau itu yang sedang terbuka atau ordernya tersaring Filter */
  const openOther = (o: SalesOrder) => {
    if (detailId || !visible.some((x) => x.id === o.id)) return props.onWindow('detail', o);
    setMenu(''); setOpenId(o.id);
  };

  // ===== Efek =====
  useEffect(() => {
    if (!toast || toast.error) return;
    const timer = setTimeout(() => setToast(null), 8000);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!menu) return;
    const close = (e: PointerEvent) => { if (!(e.target as Element).closest?.('[data-kbi-sd-menu]')) setMenu(''); };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [menu]);

  // Pil filter aktif di bawah header; tiap pil menghapus bagiannya saja
  const chips: { key: string; title: string; text: string; clear: () => void }[] = [];
  {
    const f = props.filter;
    const fmt = (d: Date | null) => (d ? d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }) : '…');
    if (f.date.start || f.date.end) {
      const text = f.date.label && f.date.label !== 'Semua' ? f.date.label : `${fmt(f.date.start)} – ${fmt(f.date.end)}`;
      chips.push({ key: 'tanggal', title: 'tanggal', text, clear: () => f.date.set(null, null, 'Semua') });
    }
    for (const l of f.lists) if (l.selected.length) chips.push({ key: l.key, title: l.label, text: l.selected.join(', '), clear: () => l.set([]) });
    if (f.details.value.trim()) chips.push({ key: 'alamat', title: 'alamat', text: `"${f.details.value.trim()}"`, clear: () => f.details.set('') });
  }

  // Esc menutup menu, lalu panel. Fase capture: saat jendela lain terbuka, Esc itu milik jendelanya.
  useEffect(() => {
    if (!menu && !openId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || props.windowOpen || getActiveModalCount() > 0) return;
      if ((e.target as Element).closest?.('[data-kbi-sd-edit]')) return; // Esc itu membatalkan isian di panel
      // Pilihan Filter yang sedang terbuka menutup dirinya sendiri lebih dulu; panel baru menyusul pada Esc berikutnya
      if (document.querySelector('[aria-haspopup="listbox"][aria-expanded="true"]')) return;
      if (menu) setMenu(''); else setOpenId('');
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [menu, openId, props.windowOpen]);

  // Order yang rinciannya terbuka sudah dihapus
  const detailGone = !!detailId && !props.loading && !detailRow;
  useEffect(() => { if (detailGone) props.onCloseDetail(); }, [detailGone]);

  // Order yang sudah kembali ke Pending lewat jendela lain tidak lagi dihitung sebagai baru dikemas
  useEffect(() => {
    if (justPacked.current.length) justPacked.current = stillPending(justPacked.current);
  }, [orders]);

  // Label yang dicetak massal di Shopee disusun mengikuti urutan layar ini
  const labelOrder = stage === 'dikemas' && !props.bulkOpen
    ? JSON.stringify([...groups.resi, ...groups.noresi].map((o) => ({ orderNo: o.orderNumber || '', resi: getOrderResi(o), books: getLabelBooks(o.items) })))
    : '';
  useEffect(() => {
    if (labelOrder && labelOrder !== '[]') publishShipOrder(JSON.parse(labelOrder));
  }, [labelOrder]);

  // ===== Tampilan =====
  const goStage = (next: StageKey) => { setStage(next); setQuery(''); setOpenId(''); setMenu(''); setShowDraft(false); setLimits({}); };
  const bulkOf = (key: string): { label: string; run: () => void; solid?: boolean }[] => {
    if (key === 'late') {
      if (find) return [];
      const list = late.map((r) => getOrderResi(r.order)).filter(Boolean);
      return list.length ? [{ label: 'Salin daftar resi', run: () => copy(list.join('\n'), `${list.length} resi`) }] : [];
    }
    if (key === 'transfer') {
      const open = props.onOpenTab;
      return !find && canIncome && open ? [{ label: 'Buka Penerimaan Transfer', run: () => open('income') }] : [];
    }
    if (!canEdit || find) return [];
    if (key === 'ready') return groups.ready.length ? [{ label: `Kemas semua (${groups.ready.length})`, run: () => askPack([...groups.ready].reverse(), true), solid: true }] : [];
    if (key === 'resi') {
      const list = groups.resi.filter((o) => canShipNow(o, stockOf));
      const labels = printable(groups.resi).length;
      return [
        ...(labels ? [{ label: `Cetak semua resi (${labels})`, run: () => printAll(groups.resi) }] : []),
        ...(list.length && stock === 'ready' ? [{ label: `Kirim semua (${list.length})`, run: () => askShip(list, groups.resi.length - list.length), solid: true }] : []),
      ];
    }
    if (key === 'noresi') {
      const list = groups.noresi.filter(getResiSource);
      return list.length ? [{ label: `Ambil resi otomatis (${list.length})`, run: () => getResi(list), solid: true }] : [];
    }
    return [];
  };
  const countOf = (key: StageKey) => (props.loading ? '–' : countStage(groups, key));
  const stages: { key: StageKey; label: string; note: string; more?: string; hot?: boolean; alert?: boolean }[] = [
    { key: 'pending', label: 'Pending', note: props.loading ? 'memuat order' : stock === 'ready' ? `${groups.ready.length} siap dikemas` : 'mengecek stok', more: !props.loading && stock === 'ready' && groups.transfer.length ? `${groups.transfer.length} menunggu transfer` : '', hot: stock === 'ready' && groups.ready.length > 0 },
    { key: 'dikemas', label: 'Dikemas', note: props.loading ? 'memuat order' : `${groups.resi.length} siap dikirim`, hot: groups.resi.length > 0 },
    { key: 'dikirim', label: 'Dikirim', note: late.length ? `${late.length} lewat ${LATE_SHIPPED_DAYS} hari` : 'menunggu diambil', alert: late.length > 0 },
  ];
  const unmatched = groups.draft.filter(hasUnmatchedBook).length;
  const fromShopee = groups.draft.every((o) => o.platformChannel === 'Shopee') ? ' baru dari Shopee' : '';
  const drawn = sections.reduce((n, s) => n + Math.min(s.rows.length, limitOf(s.key)), 0);
  const busyOf = (id: string) => (working?.id === id ? working.text : busy.has(id));

  return (
    <div className="kbi-sd kbi-sd-theme">
      <header className="kbi-sd-head">
        <h1>Sales Orders</h1>
        <div className="kbi-sd-search" data-on={!!query || undefined}>
          <Search size={17} aria-hidden="true" />
          <input
            type="text" aria-label="Cari order di semua status" placeholder="Cari pembeli, nomor order, resi, judul buku"
            value={query} onChange={(e) => { setQuery(e.target.value); setOpenId(''); setMenu(''); }}
          />
          {query && <button type="button" className="kbi-sd-ghost" aria-label="Hapus pencarian" onClick={() => setQuery('')}><X size={16} /></button>}
        </div>
        <span className="kbi-sd-more">
          <button type="button" className="kbi-sd-btn kbi-sd-btn--big" data-kbi-sd-filter data-on={filterCount > 0 || undefined} aria-expanded={showFilter} onClick={() => setShowFilter(!showFilter)}>
            <SlidersHorizontal size={16} />Filter{filterCount > 0 && ` (${filterCount})`}
          </button>
          {showFilter && <FilterPanel model={props.filter} count={visible.length} onClose={() => setShowFilter(false)} />}
        </span>
        {canEdit && (
          <>
            <button type="button" className="kbi-sd-btn kbi-sd-btn--big" disabled={pull.busy} onClick={pull.start}>
              <ShoppingBag size={16} />{pull.busy ? pull.text || 'Menarik…' : 'Tarik Shopee'}
            </button>
            {pull.cancel && <button type="button" className="kbi-sd-btn kbi-sd-btn--big kbi-sd-btn--danger" onClick={pull.cancel}>Batal</button>}
            {props.bulk && (
              <button type="button" className="kbi-sd-btn kbi-sd-btn--big kbi-sd-btn--tint" onClick={() => { if (quiet()) props.bulk!.open(); }}>
                <LayoutList size={16} />Proses Massal{props.bulk.count > 0 && <span className="kbi-sd-count">{props.bulk.count}</span>}
              </button>
            )}
            <button type="button" className="kbi-sd-btn kbi-sd-btn--big kbi-sd-btn--solid" onClick={props.onNewOrder}><Plus size={16} />Orderan Baru</button>
            <span className="kbi-sd-more" data-kbi-sd-menu>
              <button type="button" className="kbi-sd-btn kbi-sd-btn--big kbi-sd-btn--icon" aria-label="Menu lain" aria-expanded={menu === 'top'} onClick={() => setMenu(menu === 'top' ? '' : 'top')}><MoreHorizontal size={18} /></button>
              {menu === 'top' && <Menu items={props.tools.map((tool) => ({ key: tool.label, ...tool, run: () => { setMenu(''); if (quiet()) tool.run(shown.map((r) => r.order)); } }))} />}
            </span>
          </>
        )}
      </header>

      {chips.length > 0 && (
        <div className="kbi-sd-chips" aria-label="Filter aktif">
          {chips.map((c) => (
            <span key={c.key} className="kbi-sd-fchip">
              {c.text}
              <button type="button" aria-label={`Hapus filter ${c.title}`} onClick={c.clear}><X size={13} /></button>
            </span>
          ))}
          <button type="button" className="kbi-sd-chips-clear" onClick={props.filter.reset}>Hapus semua</button>
        </div>
      )}

      <div className="kbi-sd-stages">
        <div role="group" aria-label="Tahap kerja">
          {stages.map((s, i) => (
            <button key={s.key} type="button" aria-pressed={!find && stage === s.key} onClick={() => goStage(s.key)}>
              <b className="kbi-sd-num">{countOf(s.key)}</b>
              <span><strong>{s.label}</strong><span data-tone={s.alert ? 'red' : s.hot ? 'green' : undefined}>{s.note}{s.more && <span className="kbi-sd-stage-more"> · {s.more}</span>}</span></span>
              {i < 2 && <ChevronRight size={20} aria-hidden="true" />}
            </button>
          ))}
        </div>
        <div role="group" aria-label="Status lain">
          {SMALL_STAGES.map((s) => (
            <button key={s.key} type="button" aria-pressed={!find && stage === s.key} onClick={() => goStage(s.key)}>
              {s.label} <span className="kbi-sd-num">{countOf(s.key)}</span>
            </button>
          ))}
        </div>
      </div>

      {stage === 'pending' && !find && !showDraft && groups.draft.length > 0 && (
        <section className="kbi-sd-strip" aria-label="Draft">
          <Inbox size={19} aria-hidden="true" />
          <p>
            <strong>{groups.draft.length} draft{fromShopee} perlu dicek.</strong>
            {unmatched > 0 && ` ${unmatched} order punya buku yang belum cocok dengan katalog.`}
          </p>
          <button type="button" className="kbi-sd-btn" onClick={() => setShowDraft(true)}>Cek draft</button>
        </section>
      )}

      <div className="kbi-sd-body" data-open={!!openRow || undefined}>
        <div className="kbi-sd-list">
          {props.loading && <section className="kbi-sd-card kbi-sd-wait" role="status">Memuat order…</section>}
          {!props.loading && stockPending && (
            <section className="kbi-sd-card kbi-sd-wait" role="status">
              {stock === 'loading'
                ? 'Mengecek stok gudang…'
                : <>Data stok gagal dimuat, jadi antrian Pending belum bisa disusun. <button type="button" className="kbi-sd-btn" onClick={props.onRetryStock}>Coba lagi</button></>}
            </section>
          )}
          {!props.loading && !stockPending && !sections.length && (
            <section className="kbi-sd-card"><p className="kbi-sd-empty">{filterCount ? 'Tidak ada order yang cocok dengan Filter.' : 'Belum ada order.'}</p></section>
          )}
          {!props.loading && sections.map((s) => {
            const rest = s.rows.length - limitOf(s.key);
            return (
              <section key={s.key} className="kbi-sd-card" aria-label={s.title}>
                <div className="kbi-sd-card__head">
                  <i data-tone={s.tone} aria-hidden="true" />
                  <h2>{s.title}</h2>
                  <span className="kbi-sd-num">{s.rows.length}</span>
                  <p>{s.hint}</p>
                  {bulkOf(s.key).map((b) => (
                    <button key={b.label} type="button" className={`kbi-sd-btn ${b.solid ? 'kbi-sd-btn--solid' : ''}`} disabled={!!job} onClick={b.run}>
                      {b.solid && job ? job : b.label}
                    </button>
                  ))}
                </div>
                {s.rows.length === 0 ? <p className="kbi-sd-empty">{s.empty}</p> : (
                  <table>
                    <thead>
                      <tr>
                        {[['buku', 'Buku'], ['beli', 'Pembeli'], ['kirim', 'Pengiriman'], ['info', 'Keterangan'], ['total', 'Total'], ['aksi', 'Tindakan']].map(([k, label]) => (
                          <th key={k} scope="col" className={`c-${k}`}><span>{label}</span></th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {s.rows.slice(0, limitOf(s.key)).map((row) => (
                        <OrderRow
                          key={row.order.id} row={row} view={view} searching={!!find}
                          selected={openId === row.order.id} menuOpen={menu === row.order.id} busy={busyOf(row.order.id)}
                        />
                      ))}
                    </tbody>
                  </table>
                )}
                {rest > 0 && (
                  <button type="button" className="kbi-sd-rest" onClick={() => setLimits({ ...limits, [s.key]: limitOf(s.key) + PAGE })}>
                    Tampilkan {Math.min(rest, PAGE)} lainnya
                  </button>
                )}
              </section>
            );
          })}
        </div>
        {openRow && (
          <OrderPanel
            key={openRow.order.id} row={openRow} view={view} coverOfBook={(id) => covers.get(id) || ''} busy={busyOf(openRow.order.id)}
            menuOpen={menu === 'panel'} orders={orders} isOwner={props.isOwner} onSaveFact={(field, value) => saveFact(openRow.order, field, value)} onWrong={openWrong} onOpenOrder={openOther} onCopy={copy} onDetail={() => { setMenu(''); props.onWindow('detail', openRow.order); }} onClose={() => setOpenId('')}
          />
        )}
      </div>

      {!props.loading && (
        <p className="kbi-sd-foot">
          Menampilkan {drawn} dari {shown.length} order
          {canViewAmount && `, nilai total ${formatNTDShort(shown.reduce((sum, r) => sum + (r.order.totalPrice || 0), 0))}`}.
          {filterCount > 0 && ' Filter sedang aktif.'}
        </p>
      )}

      {detailRow && (
        <OrderDetail
          key={`rincian-${detailRow.order.id}`} row={detailRow} view={view} orders={orders} purchaseOrders={props.purchaseOrders}
          stockReady={stock === 'ready'} canShip={stock === 'ready' && canShipNow(detailRow.order, stockOf)} isOwner={props.isOwner} author={props.authorOf(detailRow.order)}
          bankAccount={props.bankAccount} coverOfBook={(id) => covers.get(id) || ''} busy={busyOf(detailRow.order.id)} menuOpen={menu === 'detail'} covered={props.windowOpen}
          onWrong={openWrong} onOpenOrder={openOther} onCopy={copy} onPreview={props.onPreview} onClose={() => { setMenu(''); props.onCloseDetail(); }}
        />
      )}
      {props.form && (
        <OrderForm
          key={`form-${props.form.editing?.id || 'baru'}`} {...props.form} orders={orders} books={books} channelColor={channelColor}
          stockReady={stock === 'ready'} stockOf={stockOf} covered={props.windowOpen} onPreview={props.onPreview}
          onOpenOrder={(o) => props.onWindow('detail', o)} onSaved={(text) => setToast({ text })}
        />
      )}
      {money && orders.some((o) => o.id === money.id) && (
        <SalesMoney
          key={`${money.kind}-${money.id}`} kind={money.kind} order={orders.find((o) => o.id === money.id)!} orders={orders}
          after={money.kind === 'terima' ? afterPay(orders.find((o) => o.id === money.id)!) : undefined}
          onDone={(text) => { setMoney(null); setToast({ text }); }} onClose={() => setMoney(null)}
        />
      )}
      <WrongShipHost
        open={wrong} setOpen={setWrong} onDone={(text) => setToast({ text })} onOpenOrder={openOther}
        env={{ orders, books, stockOf: stock === 'ready' ? stockNow : null, uid, canViewAmount, canIncome }}
      />
      {overtake && (overtake.all ? (
        <OvertakeAllWindow
          items={overtake.items} safe={overtake.safe} env={overtakeEnv} onClose={() => setOvertake(null)}
          // Dari yang paling lama, sama seperti Kemas semua tanpa peringatan
          onConfirm={(list) => { setOvertake(null); void pack([...list].sort((a, b) => queueIndex(a) - queueIndex(b))); }}
        />
      ) : (
        <OvertakeWindow
          {...overtake.items[0]} env={overtakeEnv} onClose={() => setOvertake(null)}
          onConfirm={() => { setOvertake(null); void pack([overtake.items[0].order]); }}
          onSplit={(older) => { if (quiet()) { setOvertake(null); props.onWindow('split', older); } }}
        />
      ))}
      {ask && <AskDialog key={ask.title} ask={ask} onClose={() => setAsk(null)} />}
      {toast && <Toast toast={toast} above={!!detailRow || props.windowOpen} onClose={() => setToast(null)} />}
    </div>
  );
};
