// Form Orderan Baru dan Edit order di layar 1024px ke atas. Isian, hitungan total, dan penyimpanannya tetap dipegang
// SalesTab (dipakai juga oleh form di HP); komponen ini memegang tampilan, pembeli lama, dan pemeriksaan sebelum simpan.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Camera, Loader2, Minus, Plus, Search, X } from 'lucide-react';
import { DP_LABEL } from '../../../lib/dp';
import { isIncomplete } from '../../../lib/order-data';
import { isKu, itemNote, billedOnParent, tagCode } from '../../../lib/wrong-ship';
import type { Book, BusinessPartner, SalesOrder, SalesOrderItem } from '../../../types';
import { isUnpaidTransferOrder } from '../../../lib/db-helpers';
import { formatNTDShort } from '../../../lib/decimal-utils';
import { buyerKey, buyerNotes, buyerRecord, findBuyers, pastBuyers, type Buyer } from '../../../lib/order-buyers';
import { getOrderDateMs, shortDate } from '../../../lib/order-dates';
import {
  findSameOrderNumber, formProblems, orderOutcome, partnerCommission, reservedStock, stockLabel, willOrderIopen, type BuyerType, type FieldKey, type Outcome,
} from '../../../lib/order-form';
import { buildPendingQueue } from '../../../lib/sales-queue';
import { displayCode, missingText } from '../../../lib/sales-row-view';
import { PromoBox, type PromoBoxProps } from '../../promo/PromoBox';
import { AskDialog, BigWindow, Cover } from './parts';
import './OrderWindows.css';

export interface OrderFormValues {
  buyerType: BuyerType;
  date: string;
  customerName: string;
  customerPlatformName: string;
  phone: string;
  channel: string;
  partnerId: string;
  courier: string;
  payment: string;
  store: string;
  photo: string;
  platform: string;
  orderNumber: string;
  askedDate: string;
  campaign: string;
  note: string;
  confirmFirst: boolean;
  items: SalesOrderItem[];
}

export interface OrderFormProps {
  values: OrderFormValues;
  onChange: {
    buyerType: (v: BuyerType) => void;
    payment: (v: string) => void;
    platform: (v: string) => void;
    partner: (id: string) => void;
    /** Isian lain yang tidak punya akibat ke isian lain */
    text: (key: 'date' | 'customerName' | 'customerPlatformName' | 'phone' | 'channel' | 'courier' | 'store' | 'photo' | 'orderNumber' | 'askedDate' | 'campaign' | 'note', v: string) => void;
    confirmFirst: (v: boolean) => void;
    buyer: (last: SalesOrder) => void;
  };
  cart: {
    query: string;
    setQuery: (v: string) => void;
    hits: Book[];
    /** Baris buku Shopee yang sedang dicocokkan, atau null */
    matching: number | null;
    setMatching: (index: number | null) => void;
    addToCatalog: (index: number) => void;
    add: (book: Book) => void;
    qty: (index: number, delta: number) => void;
    toggleFree: (index: number) => void;
    remove: (index: number) => void;
    priceOf: (book: Book) => number;
  };
  money: {
    /** Semua dalam sen */
    subtotal: number;
    fee: number;
    total: number;
    discountInput: string;
    setDiscount: (v: string) => void;
    promo: PromoBoxProps;
    /** null = biaya platform dimatikan untuk platform ini */
    feeInput: string | null;
    setFee: (v: string) => void;
    setTotal: (v: string) => void;
  };
  /** Transfer + COD: yang ditransfer di muka. Jumlahnya dalam sen, teksnya hanya angka */
  dp: {
    cur: 'ntd' | 'rp'; text: string; cents: number;
    /** Sisa yang dibayar pembeli waktu mengambil paket */
    cod: number;
    rate: number; paid: number; issue: string; locked: boolean;
    /** false = order COD atau Transfer yang sudah diproses tidak bisa dijadikan Transfer + COD lagi */
    canPick: boolean;
    setCur: (v: 'ntd' | 'rp') => void; setText: (v: string) => void;
  };
  lists: {
    channels: string[];
    couriers: string[];
    platforms: string[];
    campaigns: string[];
    partners: BusinessPartner[];
  };
  channelColor: (name: string) => string;
  orders: SalesOrder[];
  books: Book[];
  editing: SalesOrder | null;
  /** price = order sudah diproses, buku dan harga terkunci. all = hanya bisa dilihat */
  lock: 'none' | 'price' | 'all';
  stockReady: boolean;
  stockOf: (bookId: string) => number;
  /** Kontrol Stok: termasuk PO yang belum datang, dikurangi semua order */
  controlOf: (bookId: string) => number;
  autoIopen: boolean;
  saving: boolean;
  covered: boolean;
  /** Menyimpan; hasilnya kode order, atau null kalau tidak jadi tersimpan */
  onSubmit: (isDraft: boolean) => Promise<string | null>;
  onSaved: (text: string) => void;
  onOpenOrder: (order: SalesOrder) => void;
  onPreview: (image: { url: string; title: string }) => void;
  onClose: () => void;
}

const CATEGORIES: [BuyerType, string][] = [['langsung', 'Direct'], ['marketplace', 'Marketplace'], ['reseller', 'Reseller']];
const HITS = 30;

const storeField = (courier: string): { label: string; hint: string; address?: boolean } => {
  if (/post|郵局/i.test(courier)) return { label: 'Alamat lengkap', hint: 'Kode pos, kota, jalan, nomor rumah', address: true };
  if (/7|seven|統一/i.test(courier)) return { label: `Kode toko ${courier}`, hint: 'Nomor 6 angka' };
  if (/family|全家/i.test(courier)) return { label: `Kode toko ${courier}`, hint: 'Nomor toko' };
  return { label: 'Kode toko atau alamat', hint: 'Toko tujuan' };
};
const showPhone = (v: string) => v.replace(/^(\d{4})(\d)/, '$1-$2').replace(/^(\d{4}-\d{3})(\d)/, '$1-$2');
const plain = (cents: number) => formatNTDShort(cents).replace('NT$ ', '');
const numeric = (v: string) => v.replace(/[^\d.,-]/g, '');
/** Pilihan sekarang tetap terlihat walau sudah dihapus atau disembunyikan di Pengaturan */
// Satu nama satu pilihan: nama yang sama bisa terdaftar dua kali di pengaturan (Shopee untuk Direct dan untuk Marketplace),
// dan key kembar membuat tombol lama tertinggal saat jenis order diganti.
const withCurrent = (list: string[], current: string) => [...new Set(current ? [...list, current] : list)];

const Segments: React.FC<{ label: string; options: [string, string][]; value: string; onPick: (v: string) => void; id?: string }> = ({ label, options, value, onPick, id }) => (
  <div id={id} tabIndex={id ? -1 : undefined} className="kbi-sd-seg" role="group" aria-label={label}>
    {options.map(([key, text]) => (
      <button key={key} type="button" aria-pressed={value === key} onClick={() => onPick(key)}>{text}</button>
    ))}
  </div>
);

const Field: React.FC<{ id: string; label: string; error?: string; wide?: 2 | 3; children: React.ReactNode }> = ({ id, label, error, wide, children }) => (
  <div className="kbi-sd-field" data-wide={wide}>
    <label htmlFor={id}>{label}</label>
    {children}
    {error && <p className="kbi-sd-err" id={`${id}-err`}>{error}</p>}
  </div>
);

export const OrderForm: React.FC<OrderFormProps> = (props) => {
  const { values: v, onChange: set, cart, money, dp, lists, orders, books, editing, lock, stockReady, stockOf, controlOf, saving } = props;
  const market = v.buyerType === 'marketplace';
  const locked = lock === 'all';
  const processed = lock !== 'none';
  const incomplete = isIncomplete(editing); // dibuka dari Perlu dilengkapi
  const resend = !!editing && isKu(editing); // kirim ulang tidak ditagih: buku, harga, dan bayarnya tidak diubah di sini
  const noBill = resend ? 'Tidak ditagih, kirim ulang' : editing && billedOnParent({ ...editing, totalPrice: money.total }) ? 'Ditagih di SO induk' : '';
  const fixed = processed || resend; // buku dan harga
  const [tried, setTried] = useState(false);
  const [asking, setAsking] = useState(false);
  const [focus, setFocus] = useState<'' | 'buyer' | 'book'>('');
  const [pick, setPick] = useState(-1); // baris yang disorot panah atas/bawah
  const [filled, setFilled] = useState<Buyer | null>(null);
  const [totalText, setTotalText] = useState<string | null>(null);

  // ===== Pembeli lama =====
  const buyers = useMemo(() => (market ? [] : pastBuyers(orders)), [orders, market]);
  const olds = focus === 'buyer' && !editing && !filled ? findBuyers(buyers, v.customerName) : [];
  const key = market ? '' : buyerKey({ buyerType: v.buyerType, phoneNumber: v.phone, customerPlatformName: v.customerPlatformName, platformChannel: v.channel } as SalesOrder);
  const known = key ? buyers.find((b) => b.key === key) : undefined;
  const notes = known && !processed ? buyerNotes(known, v.payment !== 'Transfer', editing?.id) : [];
  const usePast = (b: Buyer) => {
    set.buyer(b.last);
    setFilled(b);
    setFocus('');
    setPick(-1);
  };

  // ===== Stok dan tujuan order =====
  const physicalOf = useMemo(() => {
    const seen = new Map<string, number>();
    return (id: string) => {
      if (!seen.has(id)) seen.set(id, stockOf(id));
      return seen.get(id)!;
    };
  }, [stockOf]);
  const deps = useMemo(() => ({ stockOf: physicalOf, isUnpaidTransfer: isUnpaidTransferOrder }), [physicalOf]);
  const reserved = useMemo(() => (stockReady ? reservedStock(buildPendingQueue(orders, deps), editing?.id) : new Map<string, number>()), [orders, deps, stockReady, editing]);
  const draft = useMemo((): SalesOrder => ({
    ...(editing || {}), id: editing?.id || 'baru', orderCode: editing?.orderCode || '#S999999999', status: 'draft', isDraft: false, needsData: false,
    orderDate: { seconds: new Date(`${v.date || new Date().toISOString().slice(0, 10)}T12:00:00`).getTime() / 1000 },
    buyerType: v.buyerType, paymentMethod: v.payment === 'DP' ? 'COD' : v.payment, dpCents: v.payment === 'DP' ? dp.cents : 0, pickupLogistics: v.courier, estimatedShippingDate: v.askedDate,
    perluKonfirmasiSebelumKirim: v.confirmFirst, orderNumber: v.orderNumber, items: v.items, totalPrice: money.total,
  } as SalesOrder), [editing, v.date, v.buyerType, v.payment, v.courier, v.askedDate, v.confirmFirst, v.orderNumber, v.items, money.total, dp.cents]);
  const outcome = useMemo((): Outcome | null => (stockReady && !processed && v.items.length ? orderOutcome(draft, orders, deps) : null), [draft, orders, deps, stockReady, processed, v.items.length]);
  const iopen = (!editing || incomplete) && willOrderIopen(draft, props.autoIopen);
  /** Kontrol Stok tanpa order ini sendiri */
  const controlWithout = (bookId: string) => controlOf(bookId)
    + (editing && !editing.isDraft ? (editing.items || []).reduce((n, it) => (it.bookId === bookId && !it.markedTertinggal && !it.markedRefund ? n + it.qty : n), 0) : 0);
  const itemStock = (it: SalesOrderItem): { text: string; low?: boolean } => {
    if (it.bookId === 'unknown') return { text: 'Belum cocok dengan katalog', low: true };
    if (it.tertinggalCancelled) return { text: 'Tidak jadi dikirim' };
    if (it.markedTertinggal || it.markedRefund) return { text: 'Tidak ikut dikirim' };
    if (it.chargeOnly) return { text: itemNote(it) };
    if (!stockReady || processed) return { text: '' };
    const missing = outcome?.missing.find((m) => m.bookId === it.bookId);
    if (missing) return { text: `${missingText(missing)}, ${controlWithout(it.bookId) >= missing.need ? 'sudah ada PO' : 'perlu PO'}`, low: true };
    return { text: `Stok ${physicalOf(it.bookId)}` };
  };

  // ===== Kelengkapan dan simpan =====
  const problems = formProblems({ ...v, phoneNumber: v.phone, needsData: !processed && incomplete, dpIssue: noBill ? '' : dp.issue });
  const errorOf = (field: FieldKey) => (tried ? problems.find((p) => p.field === field)?.text : undefined);
  const twin = findSameOrderNumber(orders, v.orderNumber, editing?.id);
  const goTo = (field: FieldKey) => {
    const id = field === 'match' ? 'kbi-sd-match' : `kbi-sd-${field}`;
    document.getElementById(id)?.focus();
  };
  const save = async (isDraft: boolean) => {
    if (saving || locked) return;
    const blocking = problems.filter((p) => !(p.draftOk && (isDraft || processed)) && !(fixed && p.field === 'books'));
    if (blocking.length) {
      setTried(true);
      goTo(blocking[0].field);
      return;
    }
    const place = isDraft ? 'ada di Draft' : outcome ? `masuk ${outcome.place}` : 'masuk Pending';
    const code = await props.onSubmit(isDraft);
    if (code) props.onSaved(processed ? `Data order ${code} disimpan` : `Order ${code} tersimpan, ${place}`);
  };

  // Yang diketik sendiri. Platform dan kanal tidak ikut: keduanya bisa berubah sendiri mengikuti daftar di Pengaturan.
  const typed = JSON.stringify([v.date, v.buyerType, v.customerName, v.customerPlatformName, v.phone, v.partnerId, v.courier, v.payment, v.payment === 'DP' && [dp.cur, dp.text], v.store, v.photo.length, v.orderNumber, v.askedDate, v.campaign, v.note, v.confirmFirst, money.discountInput, money.promo.pick, v.items.map((it) => [it.bookId, it.qty, it.isFree])]);
  const atStart = useRef(typed);
  const hasContent = !!(v.customerName || v.customerPlatformName || v.phone || v.store || v.photo || v.orderNumber || v.note || v.items.length);
  const close = () => {
    if (typed !== atStart.current && (editing || hasContent)) setAsking(true);
    else props.onClose();
  };

  useEffect(() => {
    if (!editing) document.getElementById(market ? 'kbi-sd-customerPlatformName' : 'kbi-sd-customerName')?.focus();
  }, []);

  // ===== Foto alamat: pilih berkas atau tempel =====
  const readPhoto = (file?: File | null) => {
    if (!file || !file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = () => set.text('photo', String(reader.result || ''));
    reader.readAsDataURL(file);
  };
  const onPaste = (e: React.ClipboardEvent) => {
    const image = market || locked ? undefined : [...e.clipboardData.files].find((f) => f.type.startsWith('image/'));
    if (!image) return;
    e.preventDefault();
    readPhoto(image);
  };

  // ===== Papan ketik =====
  /** Panah memilih baris di daftar yang sedang terbuka, Enter mengambilnya. True = tombol ini sudah dipakai. */
  const listKeys = (e: React.KeyboardEvent, count: number, first: number, take: (i: number) => void): boolean => {
    if (!count) return false;
    const at = pick < 0 ? first : Math.min(pick, count - 1);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setPick(e.key === 'ArrowDown' ? (at + 1) % count : (at <= 0 ? count : at) - 1);
      return true;
    }
    if (e.key === 'Enter' && at >= 0) {
      e.preventDefault();
      take(at);
      return true;
    }
    return false;
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    // Enter saat memilih huruf Mandarin milik papan ketiknya, bukan perintah simpan
    if (e.key !== 'Enter' || e.defaultPrevented || e.nativeEvent.isComposing) return;
    const el = e.target as HTMLElement;
    const oneLine = el.tagName === 'TEXTAREA' && el.dataset.oneLine && !e.shiftKey;
    if (!oneLine && !(el instanceof HTMLInputElement && el.type !== 'checkbox' && el.type !== 'file')) return;
    e.preventDefault();
    save(false);
  };

  const hits = cart.hits.slice(0, HITS);
  const bookOpen = focus === 'book' && !!cart.query.trim() && !fixed;
  const addBook = (b: Book) => {
    cart.add(b);
    setPick(-1);
    setTotalText(null);
  };
  const covers = useMemo(() => new Map<string, string>(books.map((b): [string, string] => [b.id, b.cover || ''])), [books]);

  const store = storeField(v.courier);
  const tall = !!store.address || v.store.includes('\n') || v.store.length > 24;
  const partner = lists.partners.find((p) => p.id === v.partnerId);
  const commission = v.buyerType === 'reseller' ? partnerCommission(partner, v.items) : { cents: 0 };
  const pcs = v.items.reduce((n, it) => n + it.qty, 0);
  const couriers = withCurrent(lists.couriers, v.courier);
  const text = (k: Parameters<typeof set.text>[0]) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => set.text(k, e.target.value);
  const bad = (field: FieldKey, id: string) => (errorOf(field) ? { 'aria-invalid': true, 'aria-describedby': `${id}-err` } : {});

  const orderNumberField = (
    <Field id="kbi-sd-orderNumber" label="Nomor order" wide={market ? 2 : undefined}>
      <input
        id="kbi-sd-orderNumber" className="kbi-sd-in kbi-sd-num" autoComplete="off" value={v.orderNumber} onChange={text('orderNumber')}
        placeholder={iopen ? 'Diisi otomatis dari iOPEN' : market ? `Salin dari halaman pesanan ${v.channel}` : 'Kalau sudah ada'}
      />
      {twin && <p className="kbi-sd-err">Nomor ini sudah tercatat di <button type="button" className="kbi-sd-inline" onClick={() => props.onOpenOrder(twin)}>{displayCode(twin)}</button></p>}
    </Field>
  );

  return (
    <BigWindow className="kbi-sd-form" labelledBy="kbi-sd-form-title" covered={props.covered} busy={saving} onClose={close} onPaste={onPaste} onKeyDown={onKeyDown}>
      <div className="kbi-sd-form__head">
        <h2 id="kbi-sd-form-title">{editing ? `Edit order ${displayCode(editing)}` : 'Orderan baru'}</h2>
        <fieldset disabled={locked}>
          <Segments label="Kategori order" options={CATEGORIES} value={v.buyerType} onPick={(k) => { setFilled(null); setTried(false); set.buyerType(k as BuyerType); }} />
        </fieldset>
        <div className="kbi-sd-form__date">
          <label htmlFor="kbi-sd-date">Tanggal beli</label>
          <input id="kbi-sd-date" type="date" className="kbi-sd-in kbi-sd-num" disabled={locked} value={v.date} onChange={text('date')} />
        </div>
        <button type="button" className="kbi-sd-ghost kbi-sd-form__x" aria-label="Tutup form" disabled={saving} onClick={close}><X size={18} /></button>
      </div>

      <div className="kbi-sd-form__body">
        <div className="kbi-sd-form__left"><fieldset disabled={locked}>
          {resend && !processed && <p className="kbi-sd-note" data-tone="ok">Kirim ulang karena salah kirim. Tidak ditagih, jadi buku dan harganya terkunci.</p>}
          {processed && <p className="kbi-sd-note" data-tone="ok">Order ini sudah diproses, jadi buku dan harganya terkunci. Data lain masih bisa diubah.</p>}

          <section className="kbi-sd-sec" aria-label="Pembeli">
            <h3>Pembeli</h3>
            {!market && (
              <Field id="kbi-sd-customerName" label="Nama pembeli" error={errorOf('customerName')}>
                <input
                  id="kbi-sd-customerName" className="kbi-sd-in" autoComplete="off" value={v.customerName} placeholder="Nama, akun, atau telepon" {...bad('customerName', 'kbi-sd-customerName')}
                  role="combobox" aria-expanded={olds.length > 0} aria-controls="kbi-sd-olds"
                  onChange={(e) => { set.text('customerName', e.target.value); setFilled(null); setFocus('buyer'); setPick(-1); }}
                  onFocus={() => { setFocus('buyer'); setPick(-1); }} onBlur={() => setFocus('')}
                  onKeyDown={(e) => listKeys(e, olds.length, -1, (i) => usePast(olds[i]))}
                />
                {olds.length > 0 && (
                  <div className="kbi-sd-drop kbi-sd-drop--buyer" id="kbi-sd-olds" role="listbox" aria-label="Pembeli lama">
                    <p>Pernah beli. Pilih untuk mengisi datanya.</p>
                    {olds.map((b, i) => (
                      <button key={b.key} type="button" role="option" aria-selected={i === pick} tabIndex={-1} onMouseDown={(e) => { e.preventDefault(); usePast(b); }}>
                        <span><b>{b.name}</b><span className="kbi-sd-sub">{[b.account, b.last.platformChannel, b.last.pickupLogistics].filter(Boolean).join(', ')}</span></span>
                        <small data-tone={b.missed.length ? 'red' : undefined}>{buyerRecord(b)}</small>
                      </button>
                    ))}
                  </div>
                )}
              </Field>
            )}
            <Field id="kbi-sd-customerPlatformName" label={market ? 'Nama akun pembeli' : 'Nama akun'} error={errorOf('customerPlatformName')}>
              <input id="kbi-sd-customerPlatformName" className="kbi-sd-in" autoComplete="off" value={v.customerPlatformName} onChange={text('customerPlatformName')} placeholder={market ? `Username di ${v.channel}` : `Nama di ${v.channel}`} {...bad('customerPlatformName', 'kbi-sd-customerPlatformName')} />
            </Field>
            {!market && (
              <Field id="kbi-sd-phoneNumber" label="Telepon" error={errorOf('phoneNumber')}>
                <input
                  id="kbi-sd-phoneNumber" className="kbi-sd-in kbi-sd-num" inputMode="numeric" autoComplete="off" placeholder="09xx-xxx-xxx" value={showPhone(v.phone)} {...bad('phoneNumber', 'kbi-sd-phoneNumber')}
                  onChange={(e) => { const digits = e.target.value.replace(/\D/g, ''); set.text('phone', (digits.startsWith('886') && digits.length > 10 ? `0${digits.slice(3)}` : digits).slice(0, 10)); }}
                />
              </Field>
            )}
            {market && orderNumberField}
            {v.buyerType === 'reseller' && (
              <Field id="kbi-sd-partner" label="Reseller">
                <select id="kbi-sd-partner" className="kbi-sd-in" value={v.partnerId} onChange={(e) => set.partner(e.target.value)}>
                  <option value="">Tanpa reseller</option>
                  {lists.partners.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  {v.partnerId && !partner && <option value={v.partnerId}>{editing?.partnerName || 'Reseller lama'}</option>}
                </select>
              </Field>
            )}
            <div className="kbi-sd-field" data-wide={v.buyerType === 'reseller' ? 2 : 3}>
              <span className="kbi-sd-lab" id="kbi-sd-from">Order masuk dari</span>
              <div className="kbi-sd-picks" role="group" aria-labelledby="kbi-sd-from">
                {withCurrent(lists.channels, v.channel).map((c) => (
                  <button key={c} type="button" aria-pressed={v.channel === c} onClick={() => set.text('channel', c)}><i style={{ background: props.channelColor(c) }} aria-hidden="true" />{c}</button>
                ))}
              </div>
            </div>
            {notes.map((n) => (
              <div key={n.text} className="kbi-sd-note">
                <p>{n.text}</p>
                {n.order && <button type="button" className="kbi-sd-link" onClick={() => props.onOpenOrder(n.order!)}>Buka order itu</button>}
              </div>
            ))}
            {filled && !notes.length && (
              <p className="kbi-sd-note" data-tone="ok">Data {filled.name} diisi dari order terakhirnya, {shortDate(getOrderDateMs(filled.last))}. Cek kode tokonya kalau pindah.</p>
            )}
          </section>

          {!market && (
            <section className="kbi-sd-sec" aria-label="Pengiriman dan pembayaran">
              <h3>Pengiriman dan pembayaran</h3>
              <div className="kbi-sd-field" data-wide={3}>
                <span className="kbi-sd-lab">Kirim lewat</span>
                {couriers.length <= 4
                  ? <Segments id="kbi-sd-courier" label="Kirim lewat" options={couriers.map((c): [string, string] => [c, c])} value={v.courier} onPick={(c) => set.text('courier', c)} />
                  : <select id="kbi-sd-courier" className="kbi-sd-in" aria-label="Kirim lewat" value={v.courier} onChange={text('courier')}>{!v.courier && <option value="" />}{couriers.map((c) => <option key={c}>{c}</option>)}</select>}
                {errorOf('courier') && <p className="kbi-sd-err">{errorOf('courier')}</p>}
              </div>
              <div className="kbi-sd-field" data-wide={2}>
                <span className="kbi-sd-lab">Bayar</span>
                {noBill
                  ? <input className="kbi-sd-in" aria-label="Bayar" disabled value={noBill} title={resend ? undefined : `Sudah termasuk di ${tagCode(editing!.parentOrderCode)}`} />
                  : <fieldset disabled={dp.locked}><Segments id={v.payment === 'DP' ? undefined : 'kbi-sd-dp'} label="Bayar" options={[['COD', 'COD'], ['Transfer', 'Transfer'], ...(dp.canPick ? [['DP', DP_LABEL] as [string, string]] : [])]} value={v.payment} onPick={set.payment} /></fieldset>}
                {v.payment !== 'DP' && !noBill && dp.issue && <p className="kbi-sd-err">{dp.issue}</p>}
              </div>
              {v.payment === 'DP' && !noBill && (
                <div className="kbi-sd-field kbi-sd-dp" data-wide={3}>
                  <label htmlFor="kbi-sd-dp">Ditransfer di muka</label>
                  <div>
                    <fieldset disabled={dp.locked}><Segments label="Mata uang transfer" options={[['ntd', 'NT$'], ['rp', 'Rupiah']]} value={dp.cur} onPick={(c) => { dp.setCur(c as 'ntd' | 'rp'); document.getElementById('kbi-sd-dp')?.focus(); }} /></fieldset>
                    <input
                      id="kbi-sd-dp" className="kbi-sd-in kbi-sd-num" inputMode="numeric" autoComplete="off" disabled={dp.locked} placeholder={dp.cur === 'rp' ? '250,000' : '500'}
                      value={dp.text && Number(dp.text).toLocaleString('en-US')} onChange={(e) => dp.setText(e.target.value)} {...bad('dp', 'kbi-sd-dp')}
                    />
                    <p className="kbi-sd-num">
                      {dp.cents > 0 && !dp.issue ? <>Dibayar COD <b>{formatNTDShort(dp.cod)}</b></> : 'Sisanya dibayar COD'}
                      {dp.cur === 'rp' && dp.cents > 0 && <span className="kbi-sd-sub">Transfernya dihitung {formatNTDShort(dp.cents)}{!dp.locked && `, kurs hari ini Rp ${dp.rate.toLocaleString('en-US')}`}</span>}
                      {dp.paid > 0 && <span className="kbi-sd-sub">Sudah diterima {formatNTDShort(dp.paid)}</span>}
                    </p>
                  </div>
                  {dp.issue && (tried || dp.text) && <p className="kbi-sd-err" id="kbi-sd-dp-err">{dp.issue}</p>}
                </div>
              )}
              <Field id="kbi-sd-store" label={store.label} wide={tall ? 3 : undefined} error={errorOf('store')}>
                <textarea id="kbi-sd-store" className="kbi-sd-in" rows={tall ? 2 : 1} data-one-line={tall ? undefined : 'ya'} value={v.store} onChange={text('store')} placeholder={store.hint} {...bad('store', 'kbi-sd-store')} />
              </Field>
              <div className="kbi-sd-field">
                <span className="kbi-sd-lab">Foto alamat</span>
                {v.photo ? (
                  <div className="kbi-sd-photo" data-on>
                    <button type="button" onClick={() => props.onPreview({ url: v.photo, title: 'Foto alamat' })}><img src={v.photo} alt="" />Lihat foto</button>
                    <button type="button" className="kbi-sd-link" onClick={() => set.text('photo', '')}>Hapus</button>
                  </div>
                ) : (
                  <label className="kbi-sd-photo">
                    <input type="file" accept="image/*" onChange={(e) => { readPhoto(e.target.files?.[0]); e.target.value = ''; }} />
                    <Camera size={16} aria-hidden="true" />Pilih atau tempel
                  </label>
                )}
              </div>
              <Field id="kbi-sd-platform" label="Platform order">
                <select id="kbi-sd-platform" className="kbi-sd-in" value={v.platform} onChange={(e) => set.platform(e.target.value)}>
                  {!v.platform && <option value="" disabled>Pilih platform</option>}
                  {withCurrent(lists.platforms, v.platform).map((p) => <option key={p}>{p}</option>)}
                </select>
              </Field>
            </section>
          )}

          <section className="kbi-sd-sec" aria-label="Tambahan">
            <h3>Tambahan <small>boleh kosong</small></h3>
            {!market && orderNumberField}
            <Field id="kbi-sd-asked" label="Minta dikirim tanggal">
              <input id="kbi-sd-asked" type="date" className="kbi-sd-in kbi-sd-num" value={v.askedDate} onChange={text('askedDate')} />
            </Field>
            {v.buyerType === 'langsung' && (
              <Field id="kbi-sd-campaign" label="Sumber campaign">
                <select id="kbi-sd-campaign" className="kbi-sd-in" value={v.campaign} onChange={text('campaign')}>
                  <option value="">Tidak dari iklan</option>
                  {withCurrent(lists.campaigns, v.campaign).map((c) => <option key={c}>{c}</option>)}
                </select>
              </Field>
            )}
            <Field id="kbi-sd-note" label="Catatan pembeli" wide={2}>
              <textarea id="kbi-sd-note" className="kbi-sd-in" rows={v.note.includes('\n') || v.note.length > 70 ? 3 : 1} value={v.note} onChange={text('note')} placeholder="Contoh: tolong bungkus rapat" />
            </Field>
            <label className="kbi-sd-check">
              <input type="checkbox" checked={v.confirmFirst} onChange={(e) => set.confirmFirst(e.target.checked)} />Tanya pembeli dulu sebelum dikirim
            </label>
          </section>
          {market && <p className="kbi-sd-soft">Telepon, alamat, kurir, dan pembayaran diurus {v.channel}, jadi tidak perlu diisi di sini.</p>}
        </fieldset></div>

        <div className="kbi-sd-form__right">
          <div className="kbi-sd-find">
            <Search size={18} aria-hidden="true" />
            <input
              id="kbi-sd-books" className="kbi-sd-in" autoComplete="off" disabled={fixed} value={cart.query} aria-label={cart.matching === null ? 'Tambah buku' : 'Cari buku yang cocok'}
              placeholder={cart.matching === null ? 'Tambah buku: judul atau penulis' : 'Pilih buku yang cocok dari katalog'} aria-invalid={!!errorOf('books') || undefined}
              role="combobox" aria-expanded={bookOpen} aria-controls="kbi-sd-hits"
              onChange={(e) => { cart.setQuery(e.target.value); setFocus('book'); setPick(-1); }}
              onFocus={() => { setFocus('book'); setPick(-1); }} onBlur={() => setFocus('')}
              onKeyDown={(e) => { if (!listKeys(e, bookOpen ? hits.length : 0, 0, (i) => addBook(hits[i])) && e.key === 'Enter') e.preventDefault(); }}
            />
            {bookOpen && (
              <div className="kbi-sd-drop" id="kbi-sd-hits" role="listbox" aria-label="Hasil buku">
                {hits.map((b, i) => {
                  const stock = stockReady ? stockLabel(physicalOf(b.id), reserved.get(b.id) || 0, controlOf(b.id)) : null;
                  return (
                    <button key={b.id} type="button" role="option" aria-selected={i === Math.max(pick, 0)} tabIndex={-1} onMouseDown={(e) => { e.preventDefault(); addBook(b); }}>
                      <Cover src={b.cover} small />
                      <span><b>{b.bookName}</b><span className="kbi-sd-sub" data-tone={stock?.low ? 'amber' : undefined}>{stock ? stock.text : 'Mengecek stok…'}</span></span>
                      <span className="kbi-sd-num">{formatNTDShort(cart.priceOf(b))}</span>
                    </button>
                  );
                })}
                {!hits.length && <p>Tidak ada judul atau penulis yang cocok.</p>}
                {cart.hits.length > HITS && <p>Ada {cart.hits.length - HITS} lagi. Ketik judulnya lebih lengkap.</p>}
              </div>
            )}
          </div>

          <div className="kbi-sd-items">
            {!v.items.length && (
              <div className="kbi-sd-none">
                <p data-tone={errorOf('books') ? 'red' : undefined}>{errorOf('books') || 'Belum ada buku'}</p>
                <p>Ketik judulnya di atas, lalu Enter untuk menambahkan hasil teratas.</p>
              </div>
            )}
            <ul>
              {v.items.map((it, i) => {
                const cover = it.bookCover || covers.get(it.bookId) || '';
                const stock = itemStock(it);
                const unknown = it.bookId === 'unknown';
                return (
                  <li key={`${it.bookId}-${i}`}>
                    {cover
                      ? <button type="button" aria-label={`Lihat cover ${it.bookName}`} onClick={() => props.onPreview({ url: cover, title: it.bookName })}><Cover src={cover} /></button>
                      : <Cover />}
                    <div>
                      <b>{it.bookName}</b>
                      {stock.text && <span className="kbi-sd-sub" data-tone={unknown ? 'red' : stock.low ? 'amber' : undefined}>{stock.text}</span>}
                      {unknown && !fixed && (
                        <div className="kbi-sd-tools">
                          <button
                            type="button" className="kbi-sd-btn" id={v.items.findIndex((x) => x.bookId === 'unknown') === i ? 'kbi-sd-match' : undefined} aria-pressed={cart.matching === i}
                            onClick={() => { cart.setMatching(cart.matching === i ? null : i); if (cart.matching !== i) goTo('books'); }}
                          >{cart.matching === i ? 'Batal cocokkan' : 'Cocokkan'}</button>
                          <button type="button" className="kbi-sd-mini" onClick={() => cart.addToCatalog(i)}>Tambah ke katalog</button>
                        </div>
                      )}
                      {!fixed && !it.chargeOnly && (
                        <div className="kbi-sd-tools">
                          <span className="kbi-sd-qty">
                            <button type="button" aria-label={`Kurangi ${it.bookName}`} onClick={() => cart.qty(i, -1)}><Minus size={14} /></button>
                            <span className="kbi-sd-num">{it.qty}</span>
                            <button type="button" aria-label={`Tambah ${it.bookName}`} onClick={() => cart.qty(i, 1)}><Plus size={14} /></button>
                          </span>
                          <button type="button" className="kbi-sd-mini" aria-pressed={!!it.isFree} onClick={() => cart.toggleFree(i)}>Gratis</button>
                          <button type="button" className="kbi-sd-mini" onClick={() => cart.remove(i)}>Hapus</button>
                        </div>
                      )}
                    </div>
                    <div className="kbi-sd-num">
                      <b>{it.isFree ? 'Gratis' : plain(it.lineTotal)}</b>
                      {it.qty > 1 && !it.isFree && <span className="kbi-sd-sub">{it.qty} × {plain(it.unitPrice)}</span>}
                      {fixed && it.qty === 1 && <span className="kbi-sd-sub">1 buku</span>}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>

          <div className="kbi-sd-sum">
            <div><span>Subtotal, {pcs} buku</span><span className="kbi-sd-num">{formatNTDShort(money.subtotal)}</span></div>
            <PromoBox {...money.promo} setPick={(p) => { setTotalText(null); money.promo.setPick(p); }} />
            <div>
              <label htmlFor="kbi-sd-discount">{money.promo.choice.applied ? 'Diskon lain' : 'Diskon'}</label>
              <input id="kbi-sd-discount" className="kbi-sd-in kbi-sd-num" inputMode="decimal" autoComplete="off" disabled={fixed} placeholder="0" value={money.discountInput === '0' ? '' : money.discountInput} onChange={(e) => { setTotalText(null); money.setDiscount(numeric(e.target.value)); }} />
            </div>
            {money.feeInput !== null && (
              <div>
                <label htmlFor="kbi-sd-fee">Biaya platform</label>
                <input id="kbi-sd-fee" className="kbi-sd-in kbi-sd-num" inputMode="decimal" autoComplete="off" disabled={fixed} placeholder="0" value={money.feeInput === '0' ? '' : money.feeInput} onChange={(e) => { setTotalText(null); money.setFee(numeric(e.target.value)); }} />
              </div>
            )}
            {money.fee > 0 && <div><span>Dibayar pembeli</span><span className="kbi-sd-num">{formatNTDShort(money.total + money.fee)}</span></div>}
            {commission.cents > 0 && <div><span>Perkiraan komisi {partner?.name}</span><span className="kbi-sd-num">{formatNTDShort(commission.cents)}{commission.percent ? ` (${commission.percent}%)` : ''}</span></div>}
            <div>
              <label htmlFor="kbi-sd-total"><b>{money.fee > 0 ? 'Masuk ke rekening' : 'Total NT$'}</b>{!fixed && <small>Diubah? Diskon ikut berubah</small>}</label>
              <input
                id="kbi-sd-total" className="kbi-sd-in kbi-sd-num kbi-sd-total" inputMode="decimal" autoComplete="off" disabled={fixed} value={totalText ?? plain(money.total)}
                onChange={(e) => { const t = numeric(e.target.value); setTotalText(t); money.setTotal(t); }} onBlur={() => setTotalText(null)}
              />
            </div>
          </div>
        </div>
      </div>

      <div className="kbi-sd-form__foot">
        <div className="kbi-sd-next" role="status">
          {processed ? <span className="kbi-sd-soft">Status, stok, dan jurnal tidak berubah.</span> : problems.length ? (
            <>
              <i data-tone="amber" aria-hidden="true" /><b>Lengkapi dulu:</b>
              {problems.map((p) => <button key={p.field} type="button" className="kbi-sd-link" onClick={() => { setTried(true); goTo(p.field); }}>{p.short}</button>)}
            </>
          ) : (
            <>
              <i data-tone={outcome?.tone || 'amber'} aria-hidden="true" />
              <span><b>{outcome ? `Masuk ${outcome.place}.` : 'Masuk Pending.'}</b> {outcome ? outcome.why : 'Stok gudang sedang dicek.'}{iopen && ' Order iOPEN dibuat otomatis.'}</span>
            </>
          )}
        </div>
        {!processed && !incomplete && <button type="button" className="kbi-sd-btn kbi-sd-btn--big" disabled={saving} onClick={() => save(true)}>Simpan draft</button>}
        {!locked && (
          <button type="button" className="kbi-sd-btn kbi-sd-btn--big kbi-sd-btn--solid" disabled={saving} onClick={() => save(false)}>
            {saving ? <><Loader2 size={16} className="animate-spin" aria-hidden="true" />Menyimpan…</> : editing && !editing.isDraft ? 'Simpan perubahan' : 'Konfirmasi order'}
          </button>
        )}
      </div>

      {asking && (
        <AskDialog
          ask={{ title: editing ? 'Buang perubahan ini?' : 'Buang isian order ini?', body: editing ? 'Perubahanmu belum tersimpan.' : 'Yang sudah kamu isi belum tersimpan.', yes: 'Buang', no: 'Lanjut mengisi', danger: true, run: props.onClose }}
          onClose={() => setAsking(false)}
        />
      )}
    </BigWindow>
  );
};
