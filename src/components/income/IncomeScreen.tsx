// Layar Penerimaan Transfer: Perlu diterima, Sudah diterima (belum selesai), dan Riwayat uang masuk (khusus owner).
// Di HP rinciannya satu halaman penuh. Data dan jendelanya dipegang IncomeTab.
import React, { useMemo, useState } from 'react';
import { payMethodText } from '../../lib/dp';
import { sidePanel } from '../../lib/side-panel';
import { createPortal } from 'react-dom';
import { ChevronLeft, ListPlus, Search, X } from 'lucide-react';
import { useModalEsc } from '../../lib/use-modal-esc';
import {
  billRows, canDelete, canRefund, cashName, dayLong, dayText, daysBetween, daysSince, gapOf, isOwing, isPaidOpen, leftOf, netCash, ntd, num, paymentLine, rupiah,
  signed, statusText, type Cash, type BillRow, type Payment, type TransferOrder,
} from '../../lib/transfer-income';
import { formatNTDShort } from '../../lib/decimal-utils';
import { Bill } from '../sales/wrong-ship/WrongShipPart';
import type { WrongOpen } from '../sales/wrong-ship/WrongShipSmall';
import '../sales/desktop/SalesDesktop.css';
import '../purchases/Purchases.css';
import '../receivables/Receivables.css';
import './Income.css';

const PAGE = 50;
type Tab = 'perlu' | 'sudah' | 'riwayat';

export interface IncomeScreenProps {
  orders: TransferOrder[];
  payments: Payment[];
  loading: boolean;
  mobile: boolean;
  today: string;
  owner: boolean;
  openId: string;
  onOpen: (id: string) => void;
  onReceive: (t: TransferOrder) => void;
  onBulk: () => void;
  onRefund: (t: TransferOrder) => void;
  onDelete: (t: TransferOrder, p: Payment) => void;
  /** Uang selisih salah kirim: terima, jadikan diskon, atau batalkan */
  onBill: (open: WrongOpen) => void;
  onSales: (t: TransferOrder) => void;
}

const lastIn = (list: Payment[]) => list.filter((p) => p.kind === 'in').sort((a, b) => a.date.localeCompare(b.date)).pop();

const Detail: React.FC<{ t: TransferOrder; pays: Payment[]; p: IncomeScreenProps }> = ({ t, pays, p }) => {
  const close = React.useCallback(() => p.onOpen(''), [p.onOpen]);
  useModalEsc(p.mobile, close);
  const left = leftOf(t), owing = isOwing(t), zero = t.total <= 0, bills = t.order.extraBills || [], waiting = bills.filter((b) => b.status === 'open' && b.kind === 'extra');
  const big = !t.billed ? ntd(waiting.reduce((a, b) => a + b.cents, 0)) : t.status === 'cancelled' ? 'Dibatalkan' : owing ? ntd(left) : zero ? 'NT$ 0' : 'Lunas';
  const status = !t.billed ? (waiting.length ? 'Tambahan bayar belum masuk' : 'Tidak ada tambahan yang ditunggu') : t.status === 'cancelled' ? (t.order as any).refundNote || 'Order dibatalkan' : owing ? (t.paid ? 'Sisa yang belum masuk' : 'Belum ada transfer masuk') : zero ? 'Total order NT$ 0, periksa ordernya' : t.dp ? `Transfer di muka sudah diterima, sisa ${ntd(t.cod)} dibayar COD` : 'Transfer sudah diterima semua';
  const rows: [string, string, boolean?][] = !t.billed ? [[`Total order ${payMethodText(t.order)}, tidak berubah`, ntd(t.total), true]] : [
    ...(t.dp ? [['Total order', ntd(t.dp + t.cod)], ['Dibayar COD', `− ${ntd(t.cod)}`]] as [string, string][] : []),
    [t.dp ? 'Transfer di muka' : 'Tagihan', ntd(t.total), true], ['Sudah diterima', t.paid ? `− ${ntd(t.paid)}` : 'NT$ 0'], ['Sisa', ntd(owing ? left : 0), true],
  ];
  const history = [...pays].sort((a, b) => (b.date + b.createdMs).localeCompare(a.date + a.createdMs));
  const body = (
    <>
      <div>
        <p className="kbi-ar-big kbi-sd-num">{big}</p>
        <p data-tone={owing || waiting.length ? 'amber' : zero || t.status === 'cancelled' ? 'red' : 'green'}>{status}</p>
      </div>
      {(owing && !['returned', 'cancelled', 'completed'].includes(t.status)) && (
        <div className="kbi-sd-panel__acts"><button type="button" className="kbi-sd-btn kbi-sd-btn--solid" onClick={() => p.onReceive(t)}>Terima transfer {ntd(left)}</button></div>
      )}
      <div className="kbi-ar-rows">{rows.map(([k, v, s]) => <div key={k} className={s ? 'is-strong' : undefined}><span>{k}</span><span className="kbi-sd-num">{v}</span></div>)}</div>
      {bills.map((b) => <Bill key={b.id} order={t.order} bill={b} canEdit canIncome onAct={p.onBill} />)}
      <dl className="kbi-in-facts">
        <div><dt>Order</dt><dd>{statusText(t)}</dd></div>
        <div><dt>Buku</dt><dd>{t.books.join(', ') || '—'}</dd></div>
      </dl>
      <div className="kbi-ar-log">
        <h3>Uang masuk</h3>
        {!history.length ? <p className="kbi-sd-soft">Belum ada uang masuk untuk order ini.</p> : (
          <ul>
            {history.map((x) => {
              const l = paymentLine(x);
              return (
                <li key={x.journalId}>
                  <span className="kbi-sd-num">{dayText(x.date)}</span>
                  <span data-tone={l.out ? 'red' : undefined}>{l.text}<span className="kbi-sd-sub kbi-sd-num">{l.sub}</span></span>
                  {canDelete(x, t) && !x.movedFrom && <button type="button" className="kbi-sd-link" title="Hanya untuk salah catat" aria-label={`Hapus penerimaan ${x.journalId}`} onClick={() => p.onDelete(t, x)}>Hapus</button>}
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <div className="kbi-ar-more">
        <button type="button" className="kbi-sd-link" onClick={() => p.onSales(t)}>Buka di Sales Orders</button>
        {canRefund(t) && <button type="button" className="kbi-sd-link" data-tone="red" onClick={() => p.onRefund(t)}>Kembalikan uang</button>}
      </div>
      {t.paid > 0 && t.status === 'shipped' && <p className="kbi-sd-sub">Order sudah dikirim. Untuk mengembalikan uang, proses Return dulu di Sales Orders.</p>}
    </>
  );
  const head = `${t.code} · ${t.channel}`;
  if (p.mobile) return createPortal(
    <div className="kbi-sd-theme kbi-po-page kbi-ar-page" role="dialog" aria-modal="true" aria-label={`Rincian ${t.name}`}>
      <header><button type="button" className="kbi-sd-ghost" aria-label="Kembali ke daftar" onClick={close}><ChevronLeft size={22} /></button><div><h2 className="kbi-sd-cut">{t.name}</h2><p className="kbi-sd-num">{head}</p></div></header>
      <div className="kbi-po-page__body">{body}</div>
    </div>,
    document.body
  );
  return (
    <aside ref={sidePanel} className="kbi-sd-panel" aria-label={`Rincian ${t.name}`}>
      <div>
        <div className="kbi-sd-panel__top"><span className="kbi-sd-num">{head}</span><button type="button" className="kbi-sd-ghost kbi-sd-panel__close" aria-label="Tutup rincian" onClick={close}><X size={18} /></button></div>
        <h2>{t.name}</h2>
        <p>{[t.channel, t.via].filter(Boolean).join(', ')}</p>
      </div>
      {body}
    </aside>
  );
};

interface Cell { a: React.ReactNode; b?: React.ReactNode; right?: boolean; strong?: boolean; tone?: string; wide?: boolean }
interface RowView { key: string; t: TransferOrder; tag?: string; link?: { label: string; run: () => void }; cells: Cell[]; act?: { label: string; danger?: boolean; run: () => void } }
interface Group { key: string; kind: string; title: string; hint?: string; sum: string; head: string[]; rows: RowView[] }

export const IncomeScreen: React.FC<IncomeScreenProps> = (p) => {
  const { orders, payments, loading, mobile, today, owner, openId } = p;
  const [tab, setTabRaw] = useState<Tab>('perlu');
  const [filt, setFilt] = useState<'' | 'sebagian' | 'lama'>('');
  const [chip, setChip] = useState('');
  const [q, setQ] = useState('');
  const [limits, setLimits] = useState<Record<string, number>>({});
  const setTab = (t: Tab) => { setTabRaw(t); setFilt(''); setChip(''); setLimits({}); p.onOpen(''); };

  const byId = useMemo(() => new Map(orders.map((t) => [t.id, t])), [orders]);
  const paysOf = useMemo(() => {
    const m = new Map<string, Payment[]>();
    payments.forEach((x) => m.set(x.orderId, [...(m.get(x.orderId) || []), x]));
    return m;
  }, [payments]);
  const owing = useMemo(() => orders.filter(isOwing), [orders]);
  const paidOpen = useMemo(() => orders.filter(isPaidOpen), [orders]);
  const open = useMemo(() => billRows(orders, 'open'), [orders]);
  const extras = open.filter((x) => x.bill.kind === 'extra'), giveBack = open.filter((x) => x.bill.kind === 'refund');
  const heldExtras = useMemo(() => billRows(orders, 'paid').filter((x) => x.bill.kind === 'extra'), [orders]);
  const sumBills = (l: BillRow[]) => l.reduce((a, x) => a + x.bill.cents, 0);
  const month = today.slice(0, 7);
  const thisMonth = payments.filter((x) => x.date.startsWith(month) && !x.movedFrom);
  const hit = (t: TransferOrder) => !q.trim() || `${t.name} ${t.code} ${(t.order as any).orderNumber || ''}`.toLowerCase().includes(q.trim().toLowerCase());
  const sumLeft = (l: TransferOrder[]) => l.reduce((a, t) => a + leftOf(t), 0);
  const part = owing.filter((t) => t.paid > 0), old = owing.filter((t) => daysSince(t.orderMs) > 3), oldExtras = extras.filter((x) => daysSince(x.ms) > 3);
  const plus = (l: BillRow[]) => (l.length ? `, ${l.length} tambahan bayar` : '');

  // Saluran (atau akun kas di Riwayat) untuk pilihan kecil di kanan tab
  const pool = tab === 'perlu' ? [...owing, ...open.map((x) => x.t)] : [...paidOpen, ...heldExtras.map((x) => x.t)];
  const chips: [string, string, number][] = tab === 'riwayat'
    ? [['', 'Semua', payments.length], ['1101', 'Cash NTD', payments.filter((x) => x.cash === '1101').length], ['1102', 'Cash Rupiah', payments.filter((x) => x.cash === '1102').length]]
    : [['', 'Semua', pool.length], ...Array.from(new Set<string>(pool.map((t) => t.channel))).map((c): [string, string, number] => [c, c, pool.filter((t) => t.channel === c).length]).sort((a, b) => b[2] - a[2])];

  const strip = tab === 'riwayat' ? [
    { k: '', t: `Masuk ${dayText(`${month}-01`).split(' ')[1]}`, v: ntd(thisMonth.reduce((a, x) => a + netCash(x), 0)), s: `${thisMonth.length} catatan, sudah dikurangi pengembalian`, on: false, go: () => setChip(''), dot: 'ok' },
    { k: '1101', t: 'Cash NTD', v: ntd(thisMonth.filter((x) => x.cash === '1101').reduce((a, x) => a + netCash(x), 0)), s: `${thisMonth.filter((x) => x.cash === '1101').length} catatan`, on: chip === '1101', go: () => setChip(chip === '1101' ? '' : '1101'), dot: 'brand' },
    { k: '1102', t: 'Cash Rupiah', v: rupiah(thisMonth.filter((x) => x.cash === '1102').reduce((a, x) => a + (x.kind === 'in' ? x.rp : -x.rp), 0)), s: `${thisMonth.filter((x) => x.cash === '1102').length} catatan`, on: chip === '1102', go: () => setChip(chip === '1102' ? '' : '1102'), dot: 'brand' },
    { k: 'gap', t: 'Selisih ke Beban Lain-lain', v: ntd(thisMonth.reduce((a, x) => a + gapOf(x), 0)), s: 'pembulatan dan kurang/lebih', on: false, go: () => undefined, dot: 'amber' },
    { k: 'tagih', t: 'Masih ditagih', v: ntd(sumLeft(owing) + sumBills(extras)), s: `${owing.length} order${plus(extras)}`, on: false, go: () => setTab('perlu'), dot: 'amber' },
  ] : [
    { k: '', t: 'Belum diterima', v: ntd(sumLeft(owing) + sumBills(extras)), s: `${owing.length} order transfer${plus(extras)}`, on: false, go: () => { setTab('perlu'); }, dot: 'amber' },
    { k: 'sebagian', t: 'Dibayar sebagian', v: ntd(sumLeft(part)), s: `${part.length} order, sisanya`, on: tab === 'perlu' && filt === 'sebagian', go: () => { if (tab !== 'perlu') setTab('perlu'); setFilt(filt === 'sebagian' ? '' : 'sebagian'); }, dot: 'brand' },
    { k: 'lama', t: 'Lebih dari 3 hari', v: ntd(sumLeft(old) + sumBills(oldExtras)), s: `${old.length} order${plus(oldExtras)} belum dibayar`, on: tab === 'perlu' && filt === 'lama', go: () => { if (tab !== 'perlu') setTab('perlu'); setFilt(filt === 'lama' ? '' : 'lama'); }, dot: 'red' },
    { k: 'sudah', t: 'Diterima, belum selesai', v: ntd(paidOpen.reduce((a, t) => a + t.paid, 0) + sumBills(heldExtras)), s: 'Saldo 2110 diterima di muka', on: tab === 'sudah', go: () => setTab('sudah'), dot: 'ok' },
    ...(owner ? [{ k: 'bulan', t: `Masuk ${dayText(`${month}-01`).split(' ')[1]}`, v: ntd(thisMonth.reduce((a, x) => a + netCash(x), 0)), s: `${thisMonth.length} catatan`, on: false, go: () => setTab('riwayat'), dot: 'ok' }] : []),
  ];

  const groups: Group[] = useMemo(() => {
    if (tab === 'perlu') {
      let list = owing.filter(hit).filter((t) => !chip || t.channel === chip);
      if (filt === 'lama') list = list.filter((t) => daysSince(t.orderMs) > 3);
      list = [...list].sort((a, b) => a.orderMs - b.orderMs);
      const row = (t: TransferOrder): RowView => {
        const d = daysSince(t.orderMs);
        return {
          key: t.id, t, act: !['returned'].includes(t.status) ? { label: 'Terima transfer', run: () => p.onReceive(t) } : undefined,
          cells: [
            { a: t.channel, b: t.via, wide: true },
            { a: ntd(t.total), b: [t.dp && `COD ${num(t.cod)}`, t.paid && `sudah ${num(t.paid)}`].filter(Boolean).join(', '), right: true, wide: true },
            { a: ntd(leftOf(t)), right: true, strong: true },
            { a: statusText(t), b: d === 0 ? 'Order hari ini' : `Order ${d} hari lalu`, tone: d >= 14 ? 'red' : d > 3 ? 'amber' : undefined },
          ],
        };
      };
      const billRow = ({ t, bill, ms }: BillRow): RowView => {
        const d = daysSince(ms), extra = bill.kind === 'extra', act = (kind: 'pay' | 'drop') => () => p.onBill({ kind, id: t.id, billId: bill.id });
        return {
          key: bill.id, t, tag: extra ? 'Tambahan bayar' : 'Kelebihan bayar', act: { label: extra ? 'Terima' : 'Kembalikan', run: act('pay') }, link: { label: extra ? 'Jadikan diskon' : 'Tidak jadi', run: act('drop') },
          cells: [
            { a: bill.label, b: `Total tetap ${formatNTDShort(t.total)}`, wide: true },
            { a: '', right: true, wide: true },
            { a: ntd(bill.cents), right: true, strong: true },
            { a: statusText(t), b: d === 0 ? 'Hari ini' : `${d} hari lalu`, tone: d >= 14 ? 'red' : d > 3 ? 'amber' : undefined },
          ],
        };
      };
      const mine = (l: BillRow[]) => l.filter((x) => hit(x.t) && (!chip || x.t.channel === chip) && (filt !== 'lama' || daysSince(x.ms) > 3));
      const g = (key: string, title: string, hint: string, l: TransferOrder[], more: BillRow[] = []): Group[] => l.length + more.length ? [{
        key, kind: key, title, hint, sum: ntd(sumLeft(l) + sumBills(more)), head: ['Saluran', 'Tagihan', 'Sisa', 'Order'],
        rows: [...l.map((t) => ({ ms: t.orderMs, r: row(t) })), ...more.map((x) => ({ ms: x.ms, r: billRow(x) }))].sort((a, b) => a.ms - b.ms).map((x) => x.r),
      }] : [];
      return [
        ...(filt === 'lama' ? [] : g('sebagian', 'Dibayar sebagian', 'Sisanya belum masuk.', list.filter((t) => t.paid > 0))),
        ...(filt === 'sebagian' ? [] : g('belum', 'Belum dibayar', 'Yang paling lama di atas.', list.filter((t) => !t.paid), mine(extras))),
        ...(filt ? [] : g('kembali', 'Harus dikembalikan', 'Kelebihan bayar karena salah kirim.', [], mine(giveBack))),
      ];
    }
    if (tab === 'sudah') {
      const list = paidOpen.filter(hit).filter((t) => !chip || t.channel === chip).sort((a, b) => a.orderMs - b.orderMs);
      const paidDay = (t: TransferOrder) => lastIn(paysOf.get(t.id) || [])?.date || '';
      const check = (t: TransferOrder) => t.total <= 0 || (['draft', 'confirmed'].includes(t.status) && !!paidDay(t) && daysBetween(paidDay(t), today) >= 30);
      const row = (t: TransferOrder): RowView => {
        const pd = paidDay(t), d = pd ? daysBetween(pd, today) : 0, zero = t.total <= 0, last = lastIn(paysOf.get(t.id) || []);
        const late = !zero && ['draft', 'confirmed'].includes(t.status) && d >= 30;
        return {
          key: t.id, t,
          act: zero ? { label: 'Buka order', run: () => p.onSales(t) } : canRefund(t) ? { label: 'Kembalikan uang', danger: true, run: () => p.onRefund(t) } : undefined,
          cells: [
            { a: t.channel, b: t.via, wide: true },
            zero ? { a: 'NT$ 0', b: 'Total order NT$ 0', right: true, tone: 'red' } : { a: ntd(t.paid), b: last ? `${dayText(last.date)} · ${cashName(last.cash as Cash)}` : '', right: true, strong: true },
            { a: statusText(t), b: zero ? 'Periksa isi order' : pd ? (late ? `Dibayar ${d} hari lalu, belum dikirim` : d === 0 ? 'Dibayar hari ini' : d === 1 ? 'Dibayar kemarin' : `Dibayar ${d} hari lalu`) : '', tone: zero || late ? 'red' : undefined },
          ],
        };
      };
      const billRow = ({ t, bill }: BillRow): RowView => ({
        key: bill.id, t, tag: 'Tambahan bayar',
        cells: [
          { a: bill.label, b: `Total tetap ${formatNTDShort(t.total)}`, wide: true },
          { a: ntd(bill.cents), b: `${dayText(bill.date || '')} · ${cashName((bill.cash || '1101') as Cash)}`, right: true, strong: true },
          { a: statusText(t) },
        ],
      });
      const g = (key: string, title: string, hint: string, l: TransferOrder[], more: BillRow[] = []): Group[] => l.length + more.length ? [{
        key, kind: key, title, hint, sum: ntd(l.reduce((a, t) => a + t.paid, 0) + sumBills(more)), head: ['Saluran', 'Diterima', 'Order'], rows: [...l.map(row), ...more.map(billRow)],
      }] : [];
      return [
        ...g('cek', 'Perlu dicek', 'Total order NT$ 0, atau sudah dibayar lebih dari 30 hari tapi belum dikirim.', list.filter(check)),
        ...g('tunggu', 'Belum dikirim', 'Kalau order batal, kembalikan uangnya dari sini. Hilang dari sini setelah order Selesai.', list.filter((t) => !check(t) && ['draft', 'confirmed'].includes(t.status))),
        ...g('jalan', 'Sudah dikemas, dikirim, atau Return', '', list.filter((t) => !check(t) && !['draft', 'confirmed'].includes(t.status)), heldExtras.filter((x) => hit(x.t) && (!chip || x.t.channel === chip))),
      ];
    }
    const list = payments.filter((x) => (!chip || x.cash === chip) && (!q.trim() || hit(byId.get(x.orderId) || ({ name: '', code: '', order: {} } as any))))
      .sort((a, b) => (b.date + b.journalId).localeCompare(a.date + a.journalId));
    const days = Array.from(new Set<string>(list.map((x) => x.date))).slice(0, limits.__days || 30);
    return days.map((day) => {
      const l = list.filter((x) => x.date === day);
      return {
        key: day, kind: 'hari', title: day ? dayLong(day) : 'Tanpa tanggal', sum: ntd(l.filter((x) => !x.movedFrom).reduce((a, x) => a + netCash(x), 0)), head: ['Masuk ke', 'Jumlah', 'Selisih', 'Jurnal'],
        rows: l.map((x): RowView => {
          const t = byId.get(x.orderId) || ({ id: x.orderId, name: 'Order tidak ditemukan', code: '', channel: '', status: '', order: {} } as any as TransferOrder);
          const out = x.kind === 'out', g = gapOf(x);
          return {
            key: x.journalId, t, tag: x.extra ? (out ? 'Uang selisih' : 'Tambahan bayar') : undefined,
            cells: [
              { a: out ? `Dikembalikan dari ${cashName(x.cash)}` : x.movedFrom ? `Pindahan dari ${x.movedFrom}` : cashName(x.cash), b: out ? x.note : x.cash === '1102' ? `${rupiah(x.rp)}` : x.note, tone: out ? 'red' : undefined },
              { a: `${out ? '−' : ''}${ntd(x.movedFrom ? x.credited : x.cashCents)}`, right: true, strong: true, tone: out ? 'red' : undefined },
              { a: Math.abs(g) >= 1 ? signed(g) : '—', right: true, wide: true },
              { a: x.journalId, b: statusText(t), wide: true },
            ],
          };
        }),
      };
    });
  }, [tab, owing, paidOpen, open, heldExtras, payments, chip, filt, q, paysOf, byId, today, limits.__days]);

  const current = openId ? byId.get(openId) : undefined;
  const stop = (fn: () => void) => (e: React.MouseEvent) => { e.stopPropagation(); fn(); };
  const toggle = (id: string) => p.onOpen(openId === id ? '' : id);
  const filtered = !!(q || filt || chip);
  const tabs: [Tab, string, number][] = [['perlu', mobile ? 'Perlu' : 'Perlu diterima', owing.length + open.length], ['sudah', mobile ? 'Belum selesai' : 'Sudah diterima, belum selesai', paidOpen.length + heldExtras.length], ...(owner ? [['riwayat', mobile ? 'Riwayat' : 'Riwayat uang masuk', payments.length] as [Tab, string, number]] : [])];

  return (
    <div className="kbi-sd kbi-sd-theme kbi-po kbi-ar kbi-in" data-mobile={mobile || undefined}>
      <header className="kbi-sd-head">
        <h1>Penerimaan Transfer</h1>
        <div className="kbi-sd-search" data-on={!!q || undefined}>
          <Search size={17} aria-hidden="true" />
          <input type="text" aria-label="Cari order" placeholder={mobile ? 'Cari nama atau kode SO' : 'Cari nama pembeli, kode SO, atau nomor order'} value={q} onChange={(e) => setQ(e.target.value)} />
          {q && <button type="button" className="kbi-sd-ghost" aria-label="Hapus pencarian" onClick={() => setQ('')}><X size={16} /></button>}
        </div>
        <button type="button" className="kbi-sd-btn kbi-sd-btn--big kbi-sd-btn--solid" disabled={!owing.length} onClick={p.onBulk}><ListPlus size={16} />Terima banyak</button>
      </header>

      <div className="kbi-ar-tabs">
        <div role="group" aria-label="Bagian">
          {tabs.map(([k, t, n]) => <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k)}>{t} <span className="kbi-sd-num">{n}</span></button>)}
        </div>
        {chips.length > 2 && (
          <div className="kbi-ar-pills" role="group" aria-label={tab === 'riwayat' ? 'Akun kas' : 'Saluran penjualan'}>
            {chips.map(([k, t, n]) => <button key={k} type="button" aria-pressed={chip === k} onClick={() => setChip(k)}>{t} <span className="kbi-sd-num">{n}</span></button>)}
          </div>
        )}
      </div>

      {!loading && (
        <div className="kbi-ar-strip" role="group" aria-label="Ringkasan" style={mobile ? undefined : { gridTemplateColumns: `1.3fr repeat(${strip.length - 1}, minmax(0, 1fr))` }}>
          {strip.map((s) => (
            <button key={s.k} type="button" aria-pressed={s.on} onClick={s.go}>
              <span><i className="kbi-ar-dot" data-kind={s.dot === 'ok' ? 'lunas' : s.dot === 'brand' ? 'sisa' : s.dot === 'red' ? 'telat' : 'beda'} aria-hidden="true" />{s.t}</span>
              <b className="kbi-sd-num">{s.v}</b>
              <small className="kbi-sd-num">{s.s}</small>
            </button>
          ))}
        </div>
      )}

      <div className="kbi-sd-body" data-open={(!mobile && !!current) || undefined}>
        <div className="kbi-sd-list">
          {loading ? <section className="kbi-sd-card kbi-sd-wait" role="status">Memuat order transfer…</section> : !groups.length && (
            <section className="kbi-sd-card kbi-sd-wait">
              {filtered ? <>Tidak ada yang cocok. <button type="button" className="kbi-sd-link" onClick={() => { setQ(''); setFilt(''); setChip(''); }}>Tampilkan semua</button></>
                : tab === 'perlu' ? 'Semua transfer sudah diterima.' : tab === 'sudah' ? 'Tidak ada order yang sudah dibayar dan belum selesai.' : 'Belum ada uang masuk.'}
            </section>
          )}
          {!loading && groups.map((g) => {
            const limit = limits[g.key] || PAGE, rest = g.rows.length - limit;
            return (
              <section key={g.key} className="kbi-sd-card" data-kind={g.kind} aria-label={g.title}>
                <div className="kbi-sd-card__head">
                  <i className="kbi-ar-dot" data-kind={({ sebagian: 'sisa', belum: 'beda', cek: 'telat', tunggu: 'tunggu', jalan: 'lunas', hari: 'lunas', kembali: 'telat' } as any)[g.kind]} aria-hidden="true" />
                  <h2>{g.title}</h2><span className="kbi-sd-num">{g.rows.length}</span>
                  {g.hint && <p>{g.hint}</p>}
                  <b className="kbi-sd-num kbi-in-sum">{g.sum}</b>
                </div>
                {mobile ? (
                  <ul className="kbi-ar-cards">
                    {g.rows.slice(0, limit).map((r) => {
                      const main = r.cells.find((c) => c.strong) || r.cells[1];
                      return <li key={r.key}><button type="button" onClick={() => p.onOpen(r.t.id)}><span><b className="kbi-sd-cut">{r.t.name}</b>{r.tag && <span className="kbi-ws-tag" data-tag="pay">{r.tag}</span>}<span className="kbi-sd-sub kbi-sd-cut kbi-sd-num">{r.t.code} · {r.t.channel}</span><span className="kbi-sd-sub" data-tone={r.cells[r.cells.length - 1].tone}>{[r.cells[r.cells.length - 1].a, r.cells[r.cells.length - 1].b].filter(Boolean).join(', ')}</span></span><b className="kbi-sd-num" data-tone={main.tone}>{main.a}</b></button></li>;
                    })}
                  </ul>
                ) : (
                  <table data-cols={g.head.length}>
                    <thead><tr><th scope="col" className="c-nama">Pembeli</th>{g.head.map((h, i) => <th key={h} scope="col" className={`c-${i}`} data-right={g.rows[0]?.cells[i]?.right || undefined} data-wide={g.rows[0]?.cells[i]?.wide || undefined}>{h}</th>)}<th scope="col" className="c-aksi" aria-label="Tindakan" /></tr></thead>
                    <tbody>
                      {g.rows.slice(0, limit).map((r) => (
                        <tr key={r.key} className={openId === r.t.id ? 'is-open' : undefined} onClick={() => toggle(r.t.id)}>
                          <th scope="row" className="c-nama"><button type="button" className="kbi-sd-cut" aria-expanded={openId === r.t.id} onClick={stop(() => toggle(r.t.id))}>{r.t.name}</button>{r.tag && <span className="kbi-ws-tag" data-tag="pay">{r.tag}</span>}<span className="kbi-sd-sub kbi-sd-num kbi-sd-cut">{r.t.code}{(r.t.order as any).shipment?.shippingNumber ? ` · ${(r.t.order as any).shipment.shippingNumber}` : ''}</span></th>
                          {r.cells.map((c, i) => (
                            <td key={i} className={`c-${i} ${c.strong ? 'is-strong' : ''}`} data-right={c.right || undefined} data-wide={c.wide || undefined}>
                              <span className="kbi-sd-num kbi-sd-cut" data-tone={c.b ? undefined : c.tone}>{c.a}</span>
                              {c.b && <span className="kbi-sd-sub kbi-sd-num kbi-sd-cut" data-tone={c.tone}>{c.b}</span>}
                            </td>
                          ))}
                          <td className="c-aksi">{r.link && <button type="button" className="kbi-sd-link kbi-in-link" onClick={stop(r.link.run)}>{r.link.label}</button>}{r.act && <button type="button" className={`kbi-sd-btn ${r.act.danger ? 'kbi-in-red' : 'kbi-sd-btn--main'}`} onClick={stop(r.act.run)}>{r.act.label}</button>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                {rest > 0 && <button type="button" className="kbi-sd-rest" onClick={() => setLimits({ ...limits, [g.key]: limit + PAGE })}>Tampilkan {Math.min(rest, PAGE)} lainnya</button>}
              </section>
            );
          })}
          {!loading && tab === 'riwayat' && new Set(payments.map((x) => x.date)).size > (limits.__days || 30) && (
            <button type="button" className="kbi-sd-btn kbi-in-older" onClick={() => setLimits({ ...limits, __days: (limits.__days || 30) + 30 })}>Tampilkan hari yang lebih lama</button>
          )}
        </div>
        {current && <Detail key={current.id} t={current} pays={paysOf.get(current.id) || []} p={p} />}
      </div>
    </div>
  );
};
