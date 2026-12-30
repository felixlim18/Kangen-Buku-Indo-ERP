// Jendela Buat promo dan Ubah promo: aturannya di kiri, contoh hitungan dan pengaman rugi di kanan.
import React, { useMemo, useState } from 'react';
import { BadgePercent, BookCopy, Gift, Layers, Package, ShoppingBag, X, type LucideIcon } from 'lucide-react';
import type { Book } from '../../types';
import { cleanCommas, formatInputWithCommas } from '../../lib/decimal-utils';
import { nt, shortDay } from '../../lib/expense-list';
import type { BuyerType } from '../../lib/order-form';
import { BUYER_LABEL, evaluate, floorOf, marginCheck, priceFor, promoProblem, TYPE_LABEL, type Promo, type PromoType } from '../../lib/promo';
import { Field, FormWindow, today } from '../expenses/shared';
import { Cover } from '../sales/desktop/parts';

export const TYPE_ICON: Record<PromoType, LucideIcon> = { cut: BadgePercent, tier: Layers, multi: BookCopy, min: ShoppingBag, pack: Package, gift: Gift };
const HINT: Record<PromoType, string> = {
  cut: 'Harga buku turun % atau NT$', tier: 'Makin banyak buku, makin besar diskon', multi: 'Tiap sekian buku, dipotong sekian', min: 'Belanja sekian, dipotong sekian', pack: 'Beberapa buku dengan satu harga', gift: 'Beli sekian, gratis sekian',
};
const HITS = 8;
const int = (t: string) => Math.max(0, Math.floor(parseFloat(cleanCommas(t)) || 0));

/** Angka bulat; kosong dibaca 0 */
const Num: React.FC<{ label: string; value: number; max?: number; wide?: boolean; onChange: (n: number) => void }> = ({ label, value, max, wide, onChange }) => (
  <input className="kbi-sd-in kbi-sd-num" data-wide={wide || undefined} inputMode="numeric" autoComplete="off" aria-label={label} value={value ? formatInputWithCommas(String(value)) : ''} placeholder="0" onChange={(e) => { const n = int(e.target.value); onChange(max ? Math.min(max, n) : n); }} />
);

/** Cari judul lalu klik. `many` = boleh banyak, yang sudah dipilih tetap ada di daftar dengan tanda. */
const BookSearch: React.FC<{ label: string; books: Book[]; chosen: string[]; many?: boolean; onPick: (id: string) => void }> = ({ label, books, chosen, many, onPick }) => {
  const [q, setQ] = useState('');
  const word = q.trim().toLowerCase(), hits = word ? books.filter((b) => `${b.bookName} ${b.author || ''}`.toLowerCase().includes(word)) : [];
  return (
    <div className="kbi-pm-search">
      <input className="kbi-sd-in" autoComplete="off" aria-label={label} placeholder={label} value={q} onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => { if (e.key !== 'Enter') return; e.preventDefault(); if (hits[0]) { onPick(hits[0].id); if (!many) setQ(''); } }} />
      {word && (
        <ul>
          {hits.slice(0, HITS).map((b) => {
            const on = chosen.includes(b.id);
            return <li key={b.id}><button type="button" aria-pressed={on} onClick={() => { onPick(b.id); if (!many) setQ(''); }}><Cover src={b.cover} small /><span><b className="kbi-sd-cut">{b.bookName}</b><span className="kbi-sd-sub kbi-sd-num">{nt(b.generalPrice || 0)}</span></span>{on && <em>Dipilih</em>}</button></li>;
          })}
          {!hits.length && <li className="kbi-sd-sub">Tidak ada judul atau penulis yang cocok.</li>}
          {hits.length > HITS && <li className="kbi-sd-sub">Ada {hits.length - HITS} lagi. Ketik judulnya lebih lengkap.</li>}
        </ul>
      )}
    </div>
  );
};

/** Isi order contoh yang memenuhi syarat promonya */
const sample = (p: Promo, books: Book[], buyer: BuyerType) => {
  const pool = (p.books === 'all' ? books : books.filter((b) => (p.books as string[]).includes(b.id))).filter((b) => priceFor(b, buyer) && priceFor(b, buyer) >= floorOf(p) && (p.type !== 'gift' || b.id !== p.giftId));
  const items = pool.slice(0, p.type === 'pack' ? 99 : p.type === 'cut' ? 1 : 3).map((b) => ({ book: b, qty: 1 }));
  const need = p.type === 'tier' ? Math.max(1, ...p.tiers.map((t) => t.qty)) : p.type === 'multi' ? p.setQty : p.type === 'gift' ? p.buy + (p.giftId ? 0 : p.get) : 0;
  if (items[0] && need > items.length) items[0].qty += need - items.length;
  if (need && items.length > need) items.length = need;
  if (items[0] && p.type === 'min') { const sum = items.reduce((n, i) => n + priceFor(i.book, buyer), 0); if (sum < p.minCents) items[0].qty += Math.min(98, Math.ceil((p.minCents - sum) / priceFor(items[0].book, buyer))); }
  const gift = p.type === 'gift' && p.giftId ? books.find((b) => b.id === p.giftId) : undefined;
  if (gift && items.length) items.push({ book: gift, qty: p.get });
  return items.map((i) => ({ bookId: i.book.id, bookName: i.book.bookName, qty: i.qty, unitPrice: priceFor(i.book, buyer), lineTotal: priceFor(i.book, buyer) * i.qty }));
};

export const PromoWindow: React.FC<{
  start: Promo; books: Book[]; costOf: (id: string) => number; isOwner: boolean; canValue: boolean; used: number; covered: boolean;
  onSave: (p: Promo) => Promise<void>; onClose: () => void;
}> = ({ start, books, costOf, isOwner, canValue, used, covered, onSave, onClose }) => {
  const [p, setP] = useState(start), now = today();
  const set = (x: Partial<Promo>) => setP((old) => ({ ...old, ...x }));
  const byId = useMemo(() => new Map(books.map((b): [string, Book] => [b.id, b])), [books]);
  const active = useMemo(() => books.filter((b) => b.isActive !== false).sort((a, b) => a.bookName.localeCompare(b.bookName)), [books]);
  const title = (id: string) => byId.get(id)?.bookName || 'Buku yang sudah dihapus';
  const chosen = p.books === 'all' ? [] : p.books;
  const toggle = (id: string) => set({ books: chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id] });
  const setTier = (k: number, x: Partial<Promo['tiers'][number]>) => set({ tiers: p.tiers.map((t, i) => (i === k ? { ...t, ...x } : t)) });
  const pickType = (type: PromoType) => {
    // Satuan dan angka jenis lama tidak dibawa: 15% bukan NT$ 15
    const swap = (type === 'min') !== (p.type === 'min') ? (type === 'min' ? { unit: 'nominal' as const, value: 0 } : { unit: 'persen' as const, value: 0 }) : {};
    set({ type, ...swap, ...(type === 'pack' && p.books === 'all' ? { books: [] } : {}) });
  };

  const problem = promoProblem(p, books);
  const check = useMemo(() => marginCheck(p, books, costOf), [p, books, costOf]);
  const loss = problem ? 0 : check.loss, blocked = loss > 0 && !isOwner;
  const buyer = p.buyers[0] || 'langsung';
  const items = useMemo(() => sample(p, active, buyer), [p, active, buyer]);
  const got = evaluate(p, items, title), subtotal = items.reduce((n, i) => n + i.lineTotal, 0);
  const say = problem || (blocked ? `${loss} buku jadi rugi. Promo seperti ini hanya bisa disimpan owner.`
    : p.from > now ? `Mulai sendiri ${shortDay(p.from, now)}, berhenti sesudah ${shortDay(p.to, now)}.` : `Langsung berlaku, berhenti sesudah ${shortDay(p.to, now)}.`);

  return (
    <FormWindow
      title={start.id ? 'Ubah promo' : 'Promo baru'} sub={start.id && used ? `${used} order sudah memakai promo ini. Diskon di order itu tidak ikut berubah.` : undefined}
      yes={loss ? 'Tetap simpan' : 'Simpan promo'} ready={!problem && !blocked} covered={covered} onClose={onClose} onSave={() => onSave({ ...p, lossBooks: loss })}
      extra={<p className="kbi-pm-say" data-tone={problem || blocked || loss ? 'amber' : undefined} role="status">{say}</p>}
    >
      <div className="kbi-pm-cols">
        <div className="kbi-pm-left">
          <Field label="Nama promo"><input className="kbi-sd-in" autoComplete="off" autoFocus={!start.id} value={p.name} placeholder="Contoh: Akhir Tahun Hemat" onChange={(e) => set({ name: e.target.value })} /></Field>

          <section aria-label="Jenis promo">
            <h3>Jenis promo</h3>
            <div className="kbi-pm-kinds">
              {(Object.keys(TYPE_LABEL) as PromoType[]).map((k) => { const Icon = TYPE_ICON[k]; return <button key={k} type="button" aria-pressed={p.type === k} onClick={() => pickType(k)}><Icon size={20} aria-hidden="true" /><span><b>{TYPE_LABEL[k]}</b><span className="kbi-sd-sub">{HINT[k]}</span></span></button>; })}
            </div>
            <div className="kbi-pm-rule">
              {(p.type === 'cut' || p.type === 'min') && (
                <div>
                  {p.type === 'min' && <><span>Belanja minimal NT$</span><Num label="Minimal belanja" wide value={p.minCents / 100} onChange={(n) => set({ minCents: n * 100 })} /></>}
                  <span>{p.type === 'min' ? 'dipotong' : 'Potong'}</span>
                  <Num label="Besar potongan" max={p.unit === 'persen' ? 100 : undefined} value={p.unit === 'persen' ? p.value : p.value / 100} onChange={(n) => set({ value: p.unit === 'persen' ? n : n * 100 })} />
                  <span className="kbi-sd-seg" role="group" aria-label="Satuan potongan">
                    <button type="button" aria-pressed={p.unit === 'persen'} onClick={() => p.unit !== 'persen' && set({ unit: 'persen', value: 0 })}>%</button>
                    <button type="button" aria-pressed={p.unit === 'nominal'} onClick={() => p.unit !== 'nominal' && set({ unit: 'nominal', value: 0 })}>NT$</button>
                  </span>
                  {p.type === 'cut' && <span>untuk tiap buku</span>}
                </div>
              )}
              {p.type === 'tier' && <>
                {p.tiers.map((t, k) => (
                  <div key={k}><span>Beli</span><Num label={`Jumlah buku tingkat ${k + 1}`} max={999} value={t.qty} onChange={(qty) => setTier(k, { qty })} /><span>buku atau lebih, diskon</span><Num label={`Persen tingkat ${k + 1}`} max={100} value={t.percent} onChange={(percent) => setTier(k, { percent })} /><span>%</span>
                    {p.tiers.length > 1 && <button type="button" className="kbi-sd-link" onClick={() => set({ tiers: p.tiers.filter((_, i) => i !== k) })}>Hapus</button>}</div>
                ))}
                <button type="button" className="kbi-sd-link" onClick={() => { const last = p.tiers[p.tiers.length - 1]; set({ tiers: [...p.tiers, { qty: (last?.qty || 1) + 1, percent: Math.min(100, (last?.percent || 0) + 5) }] }); }}>Tambah tingkat</button>
              </>}
              {p.type === 'multi' && <div><span>Setiap beli</span><Num label="Kelipatan berapa buku" max={999} value={p.setQty} onChange={(setQty) => set({ setQty })} /><span>buku,</span><span className="kbi-pm-pair"><span>potong NT$</span><Num label="Potongan tiap kelipatan" wide value={p.setCents / 100} onChange={(n) => set({ setCents: n * 100 })} /></span></div>}
              {p.type === 'pack' && <div><span>Semua buku di bawah jadi NT$</span><Num label="Harga paket" wide value={p.packCents / 100} onChange={(n) => set({ packCents: n * 100 })} /></div>}
              {p.type === 'gift' && <>
                <div><span>Beli</span><Num label="Beli berapa buku" max={99} value={p.buy} onChange={(buy) => set({ buy })} /><span>buku, gratis</span><Num label="Gratis berapa buku" max={99} value={p.get} onChange={(get) => set({ get })} /><span>buku</span></div>
                <div>
                  <span>Hadiahnya</span>
                  {p.giftId ? <span className="kbi-pm-chip">{title(p.giftId)}<button type="button" aria-label="Ganti hadiahnya" onClick={() => set({ giftId: '' })}><X size={14} /></button></span> : <span>yang termurah di order, atau pilih satu judul:</span>}
                </div>
                {!p.giftId && <BookSearch label="Cari judul hadiah" books={active} chosen={[]} onPick={(giftId) => set({ giftId })} />}
              </>}
            </div>
          </section>

          <section aria-label="Buku yang ikut">
            <h3>{p.type === 'pack' ? 'Isi paket' : p.type === 'gift' && p.giftId ? 'Buku yang harus dibeli' : 'Buku yang ikut'}{chosen.length > 0 && <small className="kbi-sd-num"> {chosen.length} buku</small>}</h3>
            {p.type !== 'pack' && (
              <span className="kbi-sd-seg" role="group" aria-label="Buku yang ikut">
                <button type="button" aria-pressed={p.books === 'all'} onClick={() => set({ books: 'all' })}>Semua buku</button>
                <button type="button" aria-pressed={p.books !== 'all'} onClick={() => p.books === 'all' && set({ books: [] })}>Pilih buku</button>
              </span>
            )}
            {p.books !== 'all' && <>
              {chosen.length > 0 && <div className="kbi-pm-chips">{chosen.map((id) => <span key={id} className="kbi-pm-chip">{title(id)}<button type="button" aria-label={`Keluarkan ${title(id)}`} onClick={() => toggle(id)}><X size={14} /></button></span>)}</div>}
              <BookSearch label="Cari judul atau penulis" many books={active} chosen={chosen} onPick={toggle} />
            </>}
            {p.type !== 'pack' && (
              <div className="kbi-pm-rule kbi-pm-floor">
                <div><span>Harga minimal per buku NT$</span><Num label="Harga minimal per buku" wide value={p.minPriceCents / 100} onChange={(n) => set({ minPriceCents: n * 100 })} /></div>
                <span className="kbi-sd-sub">Kosongkan kalau semua harga ikut.</span>
              </div>
            )}
          </section>

          <section aria-label="Kapan">
            <h3>Kapan</h3>
            <div className="kbi-fi-two">
              <Field label="Mulai"><input type="date" className="kbi-sd-in kbi-sd-num" value={p.from} onChange={(e) => set({ from: e.target.value })} /></Field>
              <Field label="Sampai"><input type="date" className="kbi-sd-in kbi-sd-num" value={p.to} min={p.from} onChange={(e) => set({ to: e.target.value })} /></Field>
            </div>
          </section>

          <section aria-label="Untuk pembeli">
            <h3>Untuk pembeli</h3>
            {([['langsung', ''], ['reseller', 'Harga reseller dipotong lagi'], ['marketplace', 'Biasanya tidak perlu, diskonnya sudah dari Shopee']] as [BuyerType, string][]).map(([k, hint]) => (
              <label key={k} className="kbi-ex-check kbi-pm-check"><input type="checkbox" checked={p.buyers.includes(k)} onChange={(e) => set({ buyers: e.target.checked ? [...p.buyers, k] : p.buyers.filter((b) => b !== k) })} /><span>{BUYER_LABEL[k]}{hint && <span className="kbi-sd-sub">{hint}</span>}</span></label>
            ))}
          </section>

          <section aria-label="Batas">
            <h3>Batas</h3>
            <div className="kbi-pm-rule"><div><span>Hanya untuk</span><Num label="Batas jumlah order" max={99999} value={p.maxOrders} onChange={(maxOrders) => set({ maxOrders })} /><span>order pertama. Kosongkan kalau tanpa batas.</span></div></div>
            <label className="kbi-ex-check kbi-pm-check"><input type="checkbox" checked={p.oncePerBuyer} onChange={(e) => set({ oncePerBuyer: e.target.checked })} /><span>Sekali saja per pembeli<span className="kbi-sd-sub">Dikenali dari nomor telepon, atau nama akunnya. Order Marketplace tidak bisa dikenali.</span></span></label>
          </section>

          <section aria-label="Di order">
            <h3>Di order</h3>
            <label className="kbi-ex-check kbi-pm-check"><input type="checkbox" checked={p.auto} onChange={(e) => set({ auto: e.target.checked })} /><span>Isi diskon otomatis<span className="kbi-sd-sub">Kalau dimatikan, promonya dipilih sendiri di form order.</span></span></label>
          </section>
        </div>

        <div className="kbi-pm-right">
          <section aria-label="Contoh di order">
            <h3>Contoh di order</h3>
            {!items.length ? <p className="kbi-sd-sub">Pilih bukunya dulu.</p> : (
              <div className="kbi-pm-sum kbi-sd-num">
                {items.map((i) => <div key={i.bookId}><span>{i.bookName}{i.qty > 1 ? ` × ${i.qty}` : ''}</span><span>{nt(i.lineTotal)}</span></div>)}
                {got.cents > 0 ? <div data-promo><span>{p.name.trim() || 'Promo ini'}</span><span>{nt(-got.cents)}</span></div> : <div className="kbi-sd-sub"><span>Belum ada potongan</span></div>}
                <div data-total><span>Total</span><span>{nt(subtotal - got.cents)}</span></div>
              </div>
            )}
          </section>
          <section aria-label="Cek untung">
            {problem || !check.rows.length ? <><h3>Cek untung</h3><p className="kbi-sd-sub">{!problem && check.unknown ? 'Buku yang dipilih belum punya modal, jadi untung ruginya tidak bisa dicek.' : 'Muncul sesudah aturan promonya lengkap.'}</p></> : <>
              <h3 data-tone={check.loss ? 'red' : 'green'}>{check.loss ? `${check.loss} buku jadi rugi` : 'Semua buku masih untung'}</h3>
              <p className="kbi-sd-sub">{check.rows.length > 5 ? 'Lima untung terkecil' : 'Untung per buku'} pada diskon terbesar yang mungkin</p>
              <ul className="kbi-pm-margin">
                {check.rows.slice(0, canValue ? 5 : check.loss ? 5 : 0).filter((r) => canValue || r.margin < 0).map((r) => (
                  <li key={r.id}><b>{r.title}</b>{canValue ? <b className="kbi-sd-num" data-tone={r.margin < 0 ? 'red' : r.margin < r.after * 0.15 ? 'amber' : 'green'}>{r.margin < 0 ? `rugi ${nt(-r.margin)}` : nt(r.margin)}</b> : <b data-tone="red">rugi</b>}
                    <span className="kbi-sd-sub kbi-sd-num">{nt(r.price)} jadi {nt(r.after)}</span>{canValue && <span className="kbi-sd-sub kbi-sd-num">modal {nt(r.cost)}</span>}</li>
                ))}
              </ul>
              {check.unknown > 0 && <p className="kbi-sd-sub">{check.unknown} buku belum punya modal atau harga, jadi tidak ikut dicek.</p>}
            </>}
          </section>
        </div>
      </div>
    </FormWindow>
  );
};
