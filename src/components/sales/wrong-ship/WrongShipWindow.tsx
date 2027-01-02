// Jendela Salah kirim: buku mana yang seharusnya dikirim, buku apa yang terkirim, dan mau diapakan.
// Kolom kanan menunjukkan SO, total, dan stok sesudah disimpan. Dipakai desktop dan HP (WrongShip.css).
import React, { useId, useMemo, useRef, useState } from 'react';
import { ArrowLeftRight, ChevronLeft, Loader2, Minus, Plus, X } from 'lucide-react';
import type { Book, ExtraBill, SalesOrder, WrongShipChoice } from '../../../types';
import { payMethodText } from '../../../lib/dp';
import { isUnpaidTransferOrder } from '../../../lib/db-helpers';
import { formatInputWithCommas, formatNTDShort } from '../../../lib/decimal-utils';
import { getShippedDateMs, shortDate } from '../../../lib/order-dates';
import { displayCode, displayName } from '../../../lib/sales-row-view';
import { canBeWrong, freeCode, isKu, planWrongShip, priceFor, tagCode, type SentPick, type WrongShipInput, type WrongShipPlan } from '../../../lib/wrong-ship';
import { saveWrongShip, type Saved } from '../../../lib/wrong-ship-posting';
import { namesOf, previewOf, type PreviewCard, type StockLine } from '../../../lib/wrong-ship-view';
import { BigWindow, Cover } from '../desktop/parts';
import '../desktop/SalesDesktop.css';
import '../desktop/OrderWindows.css';
import '../desktop/ActionWindows.css';
import './WrongShip.css';

export interface WrongEnv {
  orders: SalesOrder[];
  books: Book[];
  /** Stok gudang per buku; null = belum termuat */
  stockOf: ((bookId: string) => number) | null;
  uid: string;
  canViewAmount: boolean;
  canIncome: boolean;
}

export const Option: React.FC<{ name: string; on: boolean; off?: boolean; title: string; sub: string; onPick: () => void }> = ({ name, on, off, title, sub, onPick }) => (
  <label className="kbi-sd-choice" data-on={on || undefined} data-off={off || undefined}>
    <input type="radio" name={name} checked={on} disabled={off} onChange={onPick} />
    <span><b>{title}</b><small>{sub}</small></span>
  </label>
);
export const Check: React.FC<{ on: boolean; title: string; sub?: string; onChange: (v: boolean) => void }> = ({ on, title, sub, onChange }) => (
  <label className="kbi-ws-check">
    <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} />
    <span><b>{title}</b>{sub && <small>{sub}</small>}</span>
  </label>
);

/** Pilihan yang hanya ada kalau bukunya dibeli */
export interface BuyState { wantBl: boolean; pay: 'COD' | 'Transfer'; more: WrongShipInput['more']; add: string | null; inNow: boolean; note: string | null; less: WrongShipInput['less'] }
export const BUY_START: BuyState = { wantBl: true, pay: 'Transfer', more: 'store', add: null, inNow: false, note: null, less: 'keep' };
const toCents = (text: string) => Math.round((parseFloat(text.replace(/,/g, '')) || 0) * 100);
export const buyInput = (b: BuyState): Pick<WrongShipInput, 'wantBl' | 'more' | 'addCents' | 'discountNote' | 'less'> => ({
  wantBl: b.wantBl, more: b.more, addCents: b.add === null ? Number.MAX_SAFE_INTEGER : toCents(b.add), discountNote: b.note || '', less: b.less,
});

export const BuyPart: React.FC<{ a: string; total: number; plan: WrongShipPlan | null; value: BuyState; canIncome: boolean; onChange: (v: BuyState) => void }> = ({ a, total, plan, value: v, canIncome, onChange }) => {
  const id = useId(), set = (p: Partial<BuyState>) => onChange({ ...v, ...p });
  const gap = plan?.gap || 0, d = Math.abs(gap), nt = formatNTDShort;
  const more = v.more === 'bl' && !v.wantBl ? 'store' : v.more, add = plan?.bill?.kind === 'extra' ? plan.bill.cents : 0;
  return (
    <>
      <div className="kbi-ws-part">
        <Check on={v.wantBl} title={`Buat SO untuk ${a}`} sub="Matikan kalau pembeli tidak mau lagi, atau memesannya lagi lewat Shopee." onChange={(wantBl) => set({ wantBl })} />
        {v.wantBl && (
          <div className="kbi-ws-pay" role="group" aria-label={`Bayar SO ${a} pakai`}>
            <span>Bayar pakai</span>
            {(['COD', 'Transfer'] as const).map((p) => <button key={p} type="button" className="kbi-sd-btn" aria-pressed={v.pay === p} onClick={() => set({ pay: p })}>{p}</button>)}
          </div>
        )}
      </div>
      {gap > 0 && (
        <div className="kbi-ws-part">
          <h3>Bukunya lebih mahal {nt(d)}. Kekurangannya?</h3>
          <div className="kbi-ws-three" role="radiogroup" aria-label="Kekurangannya">
            <Option name={`${id}-more`} on={more === 'store'} title="Ditanggung toko" sub={`Jadi diskon ${nt(d)} dengan catatan.`} onPick={() => set({ more: 'store' })} />
            <Option name={`${id}-more`} on={more === 'transfer'} title="Pembeli transfer kekurangannya" sub={`Total SO tetap ${nt(total)}, tambahannya dicatat terpisah.`} onPick={() => set({ more: 'transfer' })} />
            {v.wantBl && <Option name={`${id}-more`} on={more === 'bl'} title={`Ditagih di SO ${a}`} sub={`Total SO baru jadi ${nt((plan?.value || 0) + d)}.`} onPick={() => set({ more: 'bl' })} />}
          </div>
          {more === 'transfer' && (
            <div className="kbi-ws-add">
              <label>Ditransfer NT$<input className="kbi-sd-in kbi-sd-num" inputMode="decimal" value={v.add ?? nt(d).replace('NT$ ', '')} onFocus={(e) => e.target.select()} onChange={(e) => set({ add: formatInputWithCommas(e.target.value.replace(/-/g, '')) })} /></label>
              {canIncome && <Check on={v.inNow} title="Uangnya sudah masuk" onChange={(inNow) => set({ inNow })} />}
              <span className="kbi-sd-sub">{add < d ? `Sisa ${nt(d - add)} jadi diskon.` : 'Seluruh kekurangan dibayar pembeli.'}</span>
            </div>
          )}
          {!!plan?.autoNote && (
            <label className="kbi-ws-note"><span>Catatan diskon</span><textarea className="kbi-sd-in" rows={1} value={v.note ?? plan.autoNote} onChange={(e) => set({ note: e.target.value })} /></label>
          )}
        </div>
      )}
      {gap < 0 && (
        <div className="kbi-ws-part">
          <h3>Bukunya lebih murah {nt(d)}</h3>
          {plan?.bl ? <p className="kbi-ws-tip">Kelebihannya dipotong dari SO {a}, jadi pembeli membayar {nt(plan.bl.total)} di sana.</p> : (
            <div className="kbi-ws-two" role="radiogroup" aria-label="Kelebihannya">
              <Option name={`${id}-less`} on={v.less === 'keep'} title={`Tetap ${nt(total)}`} sub="Pembeli setuju tidak ada pengembalian." onPick={() => set({ less: 'keep' })} />
              <Option name={`${id}-less`} on={v.less === 'refund'} title={`Kembalikan ${nt(d)}`} sub="Uang keluar dari Kas." onPick={() => set({ less: 'refund' })} />
            </div>
          )}
        </div>
      )}
    </>
  );
};

export const Result: React.FC<{ cards: PreviewCard[]; stock: StockLine[] }> = ({ cards, stock }) => (
  <>
    {cards.map((c) => (
      <div key={c.code} className="kbi-ws-card">
        <div><b className="kbi-sd-num">{c.code}</b>{c.tag && <span className="kbi-ws-tag" data-tag={c.tag.tone}>{c.tag.text}</span>}</div>
        <small>{c.place}</small>
        {c.lines.map((l, i) => <div key={i} data-strong={l.strong || undefined}><span>{l.label}</span><span className="kbi-sd-num">{l.value}</span></div>)}
      </div>
    ))}
    {stock.length > 0 && (
      <div className="kbi-ws-stock">
        <b>Stok</b>
        {stock.map((l) => <div key={l.label}><span>{l.label}</span><span className="kbi-sd-num" data-tone={l.short ? 'red' : undefined}>{l.text}</span></div>)}
      </div>
    )}
  </>
);

const HITS = 6;
export const WrongShipWindow: React.FC<{ order: SalesOrder; env: WrongEnv; onSaved: (saved: Saved, bill: ExtraBill | null) => void; onClose: () => void }> = ({ order: o, env, onSaved, onClose }) => {
  const id = useId();
  const rows = useMemo(() => (o.items || []).map((it, index) => ({ it, index })).filter((r) => canBeWrong(r.it)), [o]);
  const [take, setTake] = useState<Record<number, number>>(() => (rows.length === 1 ? { [rows[0].index]: rows[0].it.qty } : {}));
  const [sent, setSent] = useState<SentPick[]>([]);
  const [text, setText] = useState('');
  const [pick, setPick] = useState(0);
  const [choice, setChoice] = useState<WrongShipChoice>('gift');
  const [ongkir, setOngkir] = useState(true);
  const [buy, setBuy] = useState<BuyState>(BUY_START);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const find = useRef<HTMLInputElement>(null);

  const wanted = rows.filter((r) => take[r.index] > 0).map((r) => ({ index: r.index, qty: take[r.index] }));
  const a = wanted.length ? namesOf(wanted.map((w) => ({ bookName: o.items[w.index].bookName, qty: w.qty }))) : 'buku yang benar';
  const input: WrongShipInput = { choice, wanted, sent, ...buyInput(buy) };
  const ready = wanted.length > 0 && sent.length > 0;
  const plan = ready ? planWrongShip(o, input, freeCode(o.orderCode, 'ku', env.orders.map((x) => x.orderCode || ''))) : null;
  const preview = plan && previewOf(o, plan, input, { choice, pay: buy.pay, returnShipping: ongkir }, { orders: env.orders, stockOf: env.stockOf, isUnpaidTransfer: isUnpaidTransferOrder, canViewAmount: env.canViewAmount });
  const short = !!preview?.stock.some((l) => l.short);
  const made = plan ? [plan.sk, plan.ku, plan.bl].filter(Boolean).length : 0;

  const term = text.trim().toLowerCase();
  const hits = term ? env.books.filter((b) => (b.bookName || '').toLowerCase().includes(term) && !sent.some((s) => s.bookId === b.id) && !wanted.some((w) => o.items[w.index].bookId === b.id)) : [];
  const setBooks = (next: SentPick[]) => { setSent(next); setBuy((b) => ({ ...b, add: null, note: null })); };
  const add = (b: Book) => {
    setBooks([...sent, { bookId: b.id, bookName: b.bookName, bookCover: b.cover || '', qty: 1, price: priceFor(o, b) }]);
    setText(''); setPick(0); find.current?.focus();
  };
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') { e.preventDefault(); if (hits[pick]) add(hits[pick]); }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const n = Math.min(hits.length, HITS); if (n) setPick((pick + (e.key === 'ArrowDown' ? 1 : n - 1)) % n); }
  };
  const step = (qty: number, max: number | null, set: (n: number) => void, name: string) => (
    <span className="kbi-ws-step">
      <button type="button" aria-label={`Kurangi ${name}`} disabled={qty <= 1} onClick={() => set(qty - 1)}><Minus size={15} /></button>
      <b className="kbi-sd-num">{qty}</b>
      <button type="button" aria-label={`Tambah ${name}`} disabled={max !== null && qty >= max} onClick={() => set(qty + 1)}><Plus size={15} /></button>
    </span>
  );

  const save = async () => {
    if (!plan || busy || short) return;
    setBusy(true); setError('');
    const ids = new Set([...wanted.map((w) => o.items[w.index].bookId), ...sent.map((s) => s.bookId)]);
    try {
      const saved = await saveWrongShip(o, input, { uid: env.uid, pay: buy.pay, returnShipping: ongkir, physical: env.stockOf ? Object.fromEntries([...ids].map((b) => [b, env.stockOf!(b)])) : undefined });
      onSaved(saved, saved.bill && env.canIncome && (saved.bill.kind === 'refund' || buy.inNow) ? saved.bill : null);
    } catch (err: any) { console.error(err); setError(err?.message || String(err)); setBusy(false); }
  };

  const cod = o.paymentMethod === 'COD' && o.status !== 'completed';
  return (
    <BigWindow className="kbi-ws" labelledBy={id} busy={busy} onClose={onClose}>
      <header>
        <button type="button" className="kbi-sd-ghost kbi-ws-back" aria-label="Kembali" disabled={busy} onClick={onClose}><ChevronLeft size={24} /></button>
        <span className="kbi-sd-act__icon" data-tone="amber" aria-hidden="true"><ArrowLeftRight size={18} /></span>
        <div>
          <h2 id={id}>Salah kirim</h2>
          <p className="kbi-sd-num">{[displayName(o), displayCode(o), payMethodText(o), `dikirim ${shortDate(getShippedDateMs(o))}`].filter(Boolean).join(', ')}</p>
        </div>
        <button type="button" className="kbi-sd-ghost kbi-ws-x" aria-label="Tutup" disabled={busy} onClick={onClose}><X size={18} /></button>
      </header>
      <fieldset disabled={busy} className="kbi-ws-lock"><div className="kbi-ws-body">
        <div className="kbi-ws-form">
          <section>
            <h3>Seharusnya dikirim</h3>
            {rows.map(({ it, index }) => {
              const on = take[index] > 0;
              return (
                <div key={index} className="kbi-ws-row" data-on={on || undefined}>
                  <label>
                    <input type="checkbox" checked={on} onChange={() => { setTake({ ...take, [index]: on ? 0 : it.qty }); setBuy({ ...buy, add: null, note: null }); }} />
                    <Cover src={it.bookCover || env.books.find((b) => b.id === it.bookId)?.cover} small />
                    <b>{it.bookName}</b>
                  </label>
                  {on && it.qty > 1 ? step(take[index], it.qty, (n) => { setTake({ ...take, [index]: n }); setBuy({ ...buy, add: null, note: null }); }, it.bookName)
                    : <span className="kbi-sd-num">{env.canViewAmount ? `${it.qty} × ${formatNTDShort(it.unitPrice || 0)}` : `${it.qty} buku`}</span>}
                </div>
              );
            })}
          </section>
          <section>
            <h3>Yang terkirim</h3>
            {sent.map((s) => (
              <div key={s.bookId} className="kbi-ws-row" data-on>
                <div><Cover src={s.bookCover} small /><span><b>{s.bookName}</b>{env.canViewAmount && <span className="kbi-sd-sub kbi-sd-num">{formatNTDShort(s.price)}</span>}</span></div>
                {step(s.qty, null, (qty) => setBooks(sent.map((x) => (x === s ? { ...x, qty } : x))), s.bookName)}
                <button type="button" className="kbi-sd-ghost" aria-label={`Hapus ${s.bookName}`} onClick={() => setBooks(sent.filter((x) => x !== s))}><X size={17} /></button>
              </div>
            ))}
            <input
              ref={find} className="kbi-sd-in" autoFocus autoComplete="off" aria-label="Buku yang terkirim" role="combobox" aria-expanded={!!term} aria-controls={`${id}-hits`}
              placeholder={sent.length ? 'Ketik judul lain kalau lebih dari satu buku' : 'Ketik judul buku yang terkirim'}
              value={text} onChange={(e) => { setText(e.target.value); setPick(0); }} onKeyDown={keys}
            />
            {term && (
              <div className="kbi-ws-hits" id={`${id}-hits`} role="listbox" aria-label="Hasil buku">
                {hits.slice(0, HITS).map((b, i) => (
                  <button key={b.id} type="button" role="option" aria-selected={i === pick} tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={() => add(b)}>
                    <Cover src={b.cover} small /><b>{b.bookName}</b>{env.canViewAmount && <span className="kbi-sd-num">{formatNTDShort(priceFor(o, b))}</span>}
                  </button>
                ))}
                {!hits.length && <p>Tidak ada judul itu di Katalog Buku.</p>}
                {hits.length > HITS && <p>Ada {hits.length - HITS} lagi. Ketik judulnya lebih lengkap.</p>}
              </div>
            )}
          </section>
          <section>
            <h3>Buku yang terkirim diapakan?</h3>
            <div className="kbi-ws-three" role="radiogroup" aria-label="Buku yang terkirim diapakan">
              <Option name={`${id}-c`} on={choice === 'gift'} title="Jadikan gift" sub={`Buku jadi milik pembeli. ${a[0].toUpperCase()}${a.slice(1)} dikirim ulang gratis.`} onPick={() => setChoice('gift')} />
              <Option name={`${id}-c`} on={choice === 'return'} title="Minta dikembalikan" sub={`Pembeli mengirim balik. ${a[0].toUpperCase()}${a.slice(1)} dikirim ulang gratis.`} onPick={() => setChoice('return')} />
              <Option
                name={`${id}-c`} on={choice === 'buy'} off={isKu(o) || !env.canViewAmount} title="Dibeli pembeli" onPick={() => setChoice('buy')}
                sub={isKu(o) ? `Tidak bisa di order kirim ulang. Harganya ada di ${tagCode(o.wrongShipOf!.code)}.` : !env.canViewAmount ? 'Butuh izin melihat nominal.' : `Menggantikan ${a} di order ini.`}
              />
            </div>
          </section>
          {choice === 'return' && <div className="kbi-ws-part"><Check on={ongkir} title="Catat ongkir return" sub="Kalau ongkirnya kamu tanggung. Nominalnya diisi di Expenses, Ongkir Transfer." onChange={setOngkir} /></div>}
          {choice === 'buy' && <BuyPart a={a} total={o.totalPrice || 0} plan={plan} value={buy} canIncome={env.canIncome} onChange={setBuy} />}
        </div>
        <aside>
          <h3>Setelah disimpan</h3>
          {preview ? <Result {...preview} /> : <p className="kbi-sd-soft">{wanted.length ? 'Ketik dulu buku yang terkirim. SO, total, dan stoknya muncul di sini.' : 'Centang dulu buku yang seharusnya dikirim.'}</p>}
        </aside>
      </div></fieldset>
      <footer>
        <p role={error || short ? 'alert' : undefined} data-tone={error || short ? 'red' : 'amber'}>
          {error || (short ? 'Stok buku yang terkirim tidak cukup di sistem. Betulkan dulu di Stok & Value.' : cod ? 'Uang COD belum diterima. Pastikan paket pertama sudah diambil pembeli.' : '')}
        </p>
        <button type="button" className="kbi-sd-btn kbi-ws-cancel" disabled={busy} onClick={onClose}>Batal</button>
        <button type="button" className="kbi-sd-btn kbi-sd-btn--solid" disabled={!ready || busy || short} onClick={save}>
          {busy ? <><Loader2 size={16} className="animate-spin" />Menyimpan…</> : !ready ? 'Pilih bukunya dulu' : made ? `Simpan, buat ${made} SO` : 'Ganti bukunya'}
        </button>
      </footer>
    </BigWindow>
  );
};
