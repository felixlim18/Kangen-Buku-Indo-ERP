// Form PO Baru dan Edit PO. Menyimpan stok dan jurnal tetap di PurchasesTab (`onSave`).
import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Loader2, Search, X } from 'lucide-react';
import { FALLBACK_NTD_PER_IDR, FALLBACK_NTD_PER_USD } from '../../lib/exchangeRateConstants';
import { formatInputWithCommas, formatNTDShort } from '../../lib/decimal-utils';
import { billName, billOfPo, type CardBill } from '../../lib/card';
import { shortDate } from '../../lib/order-dates';
import { displayName } from '../../lib/sales-row-view';
import { boughtMs, money, ntd, onOrder, poCode, rateText, type BuyerNeeds, type Currency } from '../../lib/purchase-list';
import type { BuyLine } from '../../lib/purchase-nav';
import { draftOf, fmtNum, keepsRate, lineCost, marksShipped, poProblems, priceGap, sameOrderNo, sumsOf, toNum, type PoDraft, type PoField, type PoLine, type PriceTier } from '../../lib/purchase-form';
import { AskDialog, BigWindow, Cover, type Ask } from '../sales/desktop/parts';
import { Stepper } from './PurchaseWindows';

export interface PurchaseFormProps {
  /** null = PO Baru */
  editing: any | null;
  cardBills: CardBill[];
  editingDate: string;
  today: string;
  platforms: { id: string; name: string; currency?: string; hidden?: boolean }[];
  defaultPlatform: string;
  books: any[];
  tiers: PriceTier[];
  purchaseOrders: any[];
  needs: BuyerNeeds;
  /** Stok di gudang; undefined selama datanya belum termuat */
  stockOf?: (bookId: string) => number;
  /** PO Baru yang dibuka dari Stok & Value sudah berisi buku ini; harganya diisi di sini */
  startLines?: BuyLine[];
  /** Menyimpan; hasilnya kode PO, atau null kalau gagal */
  onSave: (draft: PoDraft, rate: number, asDraft: boolean) => Promise<string | null>;
  onSaved: (text: string) => void;
  onFixPrice: (line: PoLine) => Promise<void>;
  onClose: () => void;
}

const HITS = 12;
const SYMBOL: Record<Currency, string> = { IDR: 'Rp', USD: 'US$', NTD: 'NT$' };
const FALLBACK: Record<Currency, number> = { IDR: FALLBACK_NTD_PER_IDR, USD: FALLBACK_NTD_PER_USD, NTD: 1 };
const currencyOf = (c?: string): Currency => (c === 'IDR' || c === 'USD' ? c : 'NTD');
const RATES_KEY = 'last_fetched_rates';
const lastRates = (): Record<string, number> => { try { return JSON.parse(localStorage.getItem(RATES_KEY) || '{}') || {}; } catch { return {}; } };

/** Kurs NT$ hari ini. Gagal diambil = kurs terakhir yang pernah diambil di perangkat ini. */
const useRate = (currency: Currency, kept?: number): { rate: number; state: 'ok' | 'loading' | 'old' } => {
  const [got, setGot] = useState<Record<string, { rate: number; state: 'ok' | 'old' }>>({});
  useEffect(() => {
    if (currency === 'NTD' || kept || got[currency]) return;
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort('timeout'), 5000);
    let on = true;
    fetch(`https://open.er-api.com/v6/latest/${currency}`, { signal: abort.signal })
      .then((r) => r.json())
      .then((data) => {
        const rate = data?.result === 'success' ? data.rates?.TWD : 0;
        if (typeof rate !== 'number' || !(rate > 0)) throw new Error('Kurs tidak terbaca');
        try { localStorage.setItem(RATES_KEY, JSON.stringify({ ...lastRates(), [currency]: rate })); } catch { /* tidak wajib */ }
        if (on) setGot((p) => ({ ...p, [currency]: { rate, state: 'ok' } }));
      })
      .catch(() => { if (on) setGot((p) => ({ ...p, [currency]: { rate: lastRates()[currency] || FALLBACK[currency], state: 'old' } })); })
      .finally(() => clearTimeout(timer));
    return () => { on = false; clearTimeout(timer); abort.abort(); };
  }, [currency, kept]);
  if (currency === 'NTD') return { rate: 1, state: 'ok' };
  if (kept) return { rate: kept, state: 'ok' };
  return got[currency] || { rate: lastRates()[currency] || FALLBACK[currency], state: 'loading' };
};

export const PurchaseForm: React.FC<PurchaseFormProps> = (props) => {
  const { editing, platforms, books, purchaseOrders, needs, stockOf, tiers } = props;
  const id = useId();
  const blank = (platformId: string, date: string): PoDraft => ({ platformId, date, orderNo: '', resi: '', payment: 'paid', paid: '', lines: [] });
  const [d, setD] = useState<PoDraft>(() => (editing
    ? draftOf(editing, props.editingDate, currencyOf(platforms.find((p) => p.id === editing.supplierId)?.currency))
    : { ...blank(props.defaultPlatform, props.today), lines: (props.startLines || []).map((l) => ({ ...l, price: '', qtyReceived: 0, review: null })) }));
  const first = useRef(JSON.stringify(d));
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState('');
  /** Total dibayar selama sedang diketik; null = tampilkan nilai yang berlaku */
  const [paidText, setPaidText] = useState<string | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const set = (x: Partial<PoDraft>) => setD((p) => ({ ...p, ...x }));

  const platform = platforms.find((p) => p.id === d.platformId);
  const currency = currencyOf(platform?.currency);
  const { rate, state: rateState } = useRate(currency, keepsRate(editing, currency) ? editing.exchangeRate : undefined);
  const sums = sumsOf(d, rate);
  const problems = poProblems(d);
  const bad = (f: PoField) => (tried && problems.some((p) => p.field === f)) || undefined;
  const twin = sameOrderNo(purchaseOrders, d.orderNo, editing);
  const bill = editing ? billOfPo(props.cardBills, editing.id) : undefined;
  const ships = marksShipped(d.resi, editing);
  const closed = !!editing?.isClosedPartially;
  const bookOf = useMemo(() => new Map(books.map((b) => [b.id, b])), [books]);
  const stock = (bookId: string) => (stockOf ? `Stok ${stockOf(bookId)}` : '');

  const add = (b: { id: string; bookName: string }, qty = 1) => {
    if (!d.lines.some((l) => l.bookId === b.id)) set({ lines: [...d.lines, { bookId: b.id, bookName: b.bookName, qty, price: '', qtyReceived: 0, review: null }] });
    setQ('');
    requestAnimationFrame(() => document.getElementById(`${id}-harga-${b.id}`)?.focus());
  };
  const edit = (bookId: string, x: Partial<PoLine>) => setD((p) => ({ ...p, lines: p.lines.map((l) => (l.bookId === bookId ? { ...l, ...x } : l)) }));

  const find = q.trim().toLowerCase();
  const hits = useMemo(() => {
    if (!find) return [];
    const words = find.split(/\s+/);
    return books.filter((b) => b?.bookName && b.isActive !== false && (words.every((w) => b.bookName.toLowerCase().includes(w)) || [b.isbn, b.barcode, b.sku].some((v) => String(v || '').toLowerCase() === find))).slice(0, HITS);
  }, [books, find]);
  const inForm = new Set(d.lines.map((l) => l.bookId));
  const toBuy = editing ? [] : needs.toBuy.filter((n) => !inForm.has(n.bookId));

  const save = async (again: boolean, asDraft = false) => {
    if (busy || rateState === 'loading') return;
    if (problems.length) {
      setTried(true);
      const f = problems[0].field, line = d.lines.find((l) => !(toNum(l.price) > 0));
      (f === 'book' ? search.current : document.getElementById(f === 'price' ? `${id}-harga-${line?.bookId}` : `${id}-${f}`))?.focus();
      return;
    }
    const run = async () => {
      setBusy(true);
      const code = await props.onSave(d, rate, asDraft);
      if (!code) return setBusy(false);
      props.onSaved(`${code} ${asDraft ? 'disimpan sebagai draft' : 'tersimpan'}${again ? '. Form siap untuk PO berikutnya.' : ships ? ' dan masuk ke Menuju ekspedisi' : ''}`);
      if (!again) return props.onClose();
      const next = blank(d.platformId, d.date);
      first.current = JSON.stringify(next);
      setD(next); setTried(false); setQ(''); setBusy(false);
      search.current?.focus();
    };
    if (twin) return setAsk({ title: 'Nomor order sudah dicatat', body: `${d.orderNo.trim()} sudah ada di ${poCode(twin)}, ${shortDate(boughtMs(twin))}. Simpan lagi hanya kalau memang pembelian yang berbeda.`, yes: 'Tetap simpan', no: 'Cek lagi', danger: true, run: () => { void run(); } });
    return run();
  };
  const close = () => {
    if (busy) return;
    if (JSON.stringify(d) === first.current) return props.onClose();
    setAsk({ title: 'Tutup tanpa menyimpan?', body: editing ? 'Perubahan di PO ini hilang.' : 'Isian PO ini hilang.', yes: 'Tutup', no: 'Lanjut mengisi', danger: true, run: props.onClose });
  };

  const state = problems[0]?.text || (rateState === 'loading' ? 'Mengambil kurs hari ini…' : twin ? `Nomor order ini sudah ada di ${poCode(twin)}`
    : editing ? (ships ? 'Siap disimpan, masuk ke Menuju ekspedisi' : 'Siap disimpan') : `Siap disimpan, masuk ke ${ships ? 'Menuju ekspedisi' : 'Dipesan'}`);
  const good = !problems.length && !twin && rateState !== 'loading';

  return (
    <BigWindow className="kbi-sd-form kbi-po-form" labelledBy={`${id}-judul`} covered={!!ask} busy={busy} onClose={close}>
      <div className="kbi-sd-form__head">
        <h2 id={`${id}-judul`}>{editing ? `Edit ${poCode(editing)}` : 'PO Baru'}</h2>
        <div className="kbi-sd-picks" role="group" aria-label="Dibeli di">
          {platforms.filter((p) => !p.hidden || p.id === d.platformId).map((p, i) => (
            <button key={p.id} id={i ? undefined : `${id}-platform`} type="button" aria-pressed={p.id === d.platformId} disabled={busy} onClick={() => set({ platformId: p.id })}>{p.name}</button>
          ))}
        </div>
        <label className="kbi-sd-form__date">Tanggal beli<input id={`${id}-date`} type="date" className="kbi-sd-in" value={d.date} aria-invalid={bad('date')} disabled={busy} onChange={(e) => set({ date: e.target.value })} /></label>
        <button type="button" className="kbi-sd-ghost kbi-sd-form__x" aria-label="Tutup form" disabled={busy} onClick={close}><X size={18} /></button>
      </div>

      <div className="kbi-sd-form__body">
        <div className="kbi-sd-form__left">
          <fieldset disabled={busy}>
            {!closed && (
              <div className="kbi-po-seek">
                <Search size={18} aria-hidden="true" />
                <input
                  ref={search} className="kbi-sd-in" autoComplete="off" autoFocus={!editing} aria-label="Tambah buku dari katalog" placeholder="Tambah buku: ketik judul atau ISBN" value={q} aria-invalid={bad('book')}
                  onChange={(e) => setQ(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') { e.preventDefault(); const hit = hits.find((b) => !inForm.has(b.id)); if (hit) add(hit); }
                    if (e.key === 'Escape' && q) { e.stopPropagation(); e.nativeEvent.stopImmediatePropagation(); setQ(''); }
                  }}
                />
                {find && (
                  <div className="kbi-sd-drop">
                    {hits.map((b) => {
                      const wait = needs.waiting.get(b.id)?.length, has = inForm.has(b.id);
                      return (
                        <button key={b.id} type="button" disabled={has} onClick={() => add(b)}>
                          <Cover src={b.cover} small />
                          <span><b>{b.bookName}</b><small data-tone={wait ? 'brand' : undefined}>{has ? 'Sudah ada di PO ini' : wait ? `Ditunggu ${wait} order pembeli` : b.shopeePrice ? `Harga jual ${formatNTDShort(b.shopeePrice)}` : 'Harga jual belum diisi'}</small></span>
                          <small className="kbi-sd-num">{stock(b.id)}</small>
                        </button>
                      );
                    })}
                    {!hits.length && <p>Tidak ada di katalog. Tambahkan dulu di Katalog Buku.</p>}
                  </div>
                )}
              </div>
            )}
            {bad('book') && <p className="kbi-sd-err">Tambahkan bukunya dulu</p>}

            {d.lines.length > 0 && (
              <div className="kbi-po-table" role="table" aria-label="Buku di PO ini">
                <div role="row"><span role="columnheader">Buku</span><span role="columnheader">Jumlah</span><span role="columnheader">Harga total ({SYMBOL[currency]})</span><span role="columnheader">Modal per buku</span><span /></div>
                {d.lines.map((l) => {
                  const wait = needs.waiting.get(l.bookId)?.length, other = onOrder(l.bookId, purchaseOrders, editing?.id)[0], cost = lineCost(l, rate);
                  const unset = tried && !(toNum(l.price) > 0);
                  return (
                    <div key={l.bookId} role="row">
                      <div role="rowheader"><Cover src={bookOf.get(l.bookId)?.cover} small />
                        <span><b>{l.bookName}</b>
                          {wait && <small data-tone="brand">Ditunggu {wait} order pembeli</small>}
                          {other && <small data-tone="amber">Sedang dipesan {other.qty} buku di {poCode(other.po)}</small>}
                          {l.qtyReceived > 0 && <small>Sudah datang {l.qtyReceived}</small>}
                        </span>
                      </div>
                      <div role="cell"><Stepper value={l.qty} min={Math.max(1, l.qtyReceived)} max={closed ? l.qty : 9999} label={l.bookName} disabled={busy || closed} onChange={(qty) => edit(l.bookId, { qty })} /></div>
                      <div role="cell" data-label={`Harga total (${SYMBOL[currency]})`}><input id={`${id}-harga-${l.bookId}`} className="kbi-sd-in kbi-sd-num" inputMode="decimal" aria-label={`Harga total ${l.bookName}`} aria-invalid={unset || undefined} placeholder="0" value={l.price} onFocus={(e) => e.target.select()} onChange={(e) => edit(l.bookId, { price: formatInputWithCommas(e.target.value.replace(/-/g, '')) })} /></div>
                      <div role="cell" data-label="Modal per buku" className="kbi-sd-num">{toNum(l.price) > 0 ? ntd(cost.unit * 100 * sums.ratio) : ''}</div>
                      <div role="cell">{!closed && l.qtyReceived === 0 && <button type="button" className="kbi-sd-ghost" aria-label={`Hapus ${l.bookName}`} onClick={() => set({ lines: d.lines.filter((x) => x !== l) })}><X size={15} /></button>}</div>
                    </div>
                  );
                })}
              </div>
            )}

            {d.lines.filter((l) => !l.review).map((l) => {
              const gap = priceGap(l, currency, rate, tiers, bookOf.get(l.bookId));
              if (!gap) return null;
              return (
                <div key={l.bookId} className="kbi-sd-note">
                  <p><b>{l.bookName}:</b> harga jual di katalog {formatNTDShort(gap.now.mkt)} (marketplace) dan {formatNTDShort(gap.now.umum)} (umum). Patokan marginmu untuk harga beli ini {formatNTDShort(gap.want.mkt)} dan {formatNTDShort(gap.want.umum)}.</p>
                  <button type="button" className="kbi-sd-link" onClick={() => edit(l.bookId, { review: 'abaikan' })}>Biarkan</button>
                  <button type="button" className="kbi-sd-link" onClick={() => { edit(l.bookId, { review: 'perbaikan' }); void props.onFixPrice(l); }}>Catat untuk diperbaiki</button>
                </div>
              );
            })}

            {!find && toBuy.length > 0 && (
              <section className="kbi-po-needs" aria-label="Ditunggu pembeli, belum dipesan">
                <h3>Ditunggu pembeli, belum dipesan</h3>
                <ul>
                  {toBuy.map((n) => (
                    <li key={n.bookId}>
                      <Cover src={bookOf.get(n.bookId)?.cover} small />
                      <span><b>{n.bookName}</b><span className="kbi-sd-sub kbi-sd-cut">Kurang {n.qty}, untuk {n.orders.map(displayName).join(', ')}</span></span>
                      <button type="button" className="kbi-sd-link" aria-label={`Tambah ${n.bookName}`} onClick={() => add({ id: n.bookId, bookName: bookOf.get(n.bookId)?.bookName || n.bookName }, n.qty)}>Tambah</button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </fieldset>
        </div>

        <div className="kbi-sd-form__right">
          <fieldset className="kbi-po-side" disabled={busy}>
            <div className="kbi-sd-field">
              <label htmlFor={`${id}-orderNo`}>Nomor order{platform ? ` di ${platform.name}` : ''}</label>
              <input id={`${id}-orderNo`} className="kbi-sd-in kbi-sd-num" autoComplete="off" placeholder="Salin dari halaman pesanan" value={d.orderNo} aria-invalid={bad('orderNo') || !!twin || undefined} onChange={(e) => set({ orderNo: e.target.value })} />
              {twin ? <p className="kbi-sd-err">Sudah dicatat di {poCode(twin)}, {shortDate(boughtMs(twin))}</p> : bad('orderNo') && <p className="kbi-sd-err">Isi nomor ordernya</p>}
            </div>
            <div className="kbi-sd-field">
              <label htmlFor={`${id}-resi`}>Nomor resi, boleh menyusul</label>
              <input id={`${id}-resi`} className="kbi-sd-in kbi-sd-num" autoComplete="off" placeholder="Diisi setelah penjual kirim" value={d.resi} onChange={(e) => set({ resi: e.target.value })} />
            </div>
            <div className="kbi-sd-field">
              <span className="kbi-sd-lab">Pembayaran</span>
              <div className="kbi-sd-seg" role="group" aria-label="Pembayaran">
                {d.payment === 'settled' ? <button type="button" aria-pressed disabled>Dibayar lewat Utang</button>
                  : ([['paid', 'Lunas'], ['card', 'Kartu kredit'], ['unpaid', 'Belum dibayar']] as const).map(([k, t]) => <button key={k} type="button" aria-pressed={d.payment === k} disabled={!!bill} onClick={() => set({ payment: k })}>{t}</button>)}
              </div>
              {bill ? <p className="kbi-po-payhint">Sudah masuk tagihan {billName(bill.id)}, jadi cara bayar dan totalnya tidak bisa diubah.</p>
                : d.payment === 'card' && <p className="kbi-po-payhint">{sums.ntd > 0 ? `Utang kartu bertambah sekitar ${ntd(sums.ntd * 100)}.` : 'Masuk ke utang kartu.'} Kas belum berkurang. Angkanya disesuaikan saat tagihan datang.</p>}
            </div>
          </fieldset>
          <div className="kbi-sd-sum">
            <div><span className="kbi-sd-soft">Harga {sums.pcs} buku</span><span className="kbi-sd-num">{money(sums.gross, currency)}</span></div>
            <div>
              <label htmlFor={`${id}-paid`}><b>Total dibayar</b><small>{SYMBOL[currency]}, sesuai struk</small></label>
              <input id={`${id}-paid`} className="kbi-sd-in kbi-sd-num kbi-sd-total" inputMode="decimal" disabled={busy} placeholder={fmtNum(sums.gross)} value={paidText ?? (d.paid || (sums.gross ? fmtNum(sums.gross) : ''))} aria-invalid={sums.over || undefined}
                onFocus={(e) => e.target.select()} onBlur={() => setPaidText(null)}
                onChange={(e) => {
                  const text = formatInputWithCommas(e.target.value.replace(/-/g, ''));
                  setPaidText(text);
                  // Sama dengan harga buku = tanpa diskon, jadi tetap mengikuti kalau harga bukunya diubah
                  set({ paid: toNum(text) === sums.gross ? '' : text });
                }} />
            </div>
            {sums.over && <p className="kbi-sd-err">Lebih besar dari harga buku. Naikkan harga bukunya.</p>}
            <div><span className="kbi-sd-soft">Diskon, dihitung otomatis</span><span className="kbi-sd-num" data-tone={sums.discount ? 'green' : undefined}>{money(sums.discount, currency)}</span></div>
            <div className="kbi-po-cost">
              <span className="kbi-sd-soft">Modal{currency !== 'NTD' && `, kurs ${rateText(rate)}`}{rateState === 'old' && <small data-tone="amber">Kurs hari ini gagal diambil, memakai kurs terakhir</small>}</span>
              <b className="kbi-sd-num">{ntd(sums.ntd * 100)}</b>
            </div>
          </div>
        </div>
      </div>

      <div className="kbi-sd-form__foot">
        <div className="kbi-sd-next" data-tone={good ? 'green' : 'amber'} role="status"><i aria-hidden="true" /><span>{state}</span></div>
        {!editing && <button type="button" className="kbi-sd-btn" disabled={busy} onClick={() => save(true)}>Simpan, buat PO lagi</button>}
        {closed && <button type="button" className="kbi-sd-btn" disabled={busy} onClick={() => save(false, true)}>Simpan draft</button>}
        <button type="button" className="kbi-sd-btn kbi-sd-btn--solid" disabled={busy || rateState === 'loading'} onClick={() => save(false)}>{busy ? <><Loader2 size={15} className="animate-spin" />Menyimpan…</> : 'Simpan PO'}</button>
      </div>
      {ask && <AskDialog key={ask.title} ask={ask} onClose={() => setAsk(null)} />}
    </BigWindow>
  );
};
