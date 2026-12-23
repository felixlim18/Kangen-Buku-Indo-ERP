// Jendela Partner: partner baru, aturan komisi, dan bayar komisi.
import React, { useId, useMemo, useState } from 'react';
import type { BusinessPartner, CoProducedBook } from '../../types';
import type { Kas } from '../../lib/bank-kas';
import { nt, ntExact, shortDay } from '../../lib/expense-list';
import { shareBasis, type PartnerOrder, type PartnerView, type Rule } from '../../lib/partner-commission';
import { dayKey } from '../../lib/report';
import { Field, FormWindow, KasSelect, num, RateLine, today, useRate } from '../expenses/shared';

export const NewPartner: React.FC<{ onSave: (name: string) => Promise<void>; onClose: () => void }> = ({ onSave, onClose }) => {
  const [name, setName] = useState('');
  return (
    <FormWindow title="Partner baru" sub="Sesudah ini komisinya bisa langsung diatur." yes="Lanjut atur komisi" ready={!!name.trim()} onSave={() => onSave(name)} onClose={onClose}>
      <Field label="Nama partner" wide><input className="kbi-sd-in" autoComplete="off" autoFocus value={name} onChange={(e) => setName(e.target.value)} /></Field>
    </FormWindow>
  );
};

type Mode = 'persen' | 'nominal' | 'nol';
interface Share { bookId: string; bookName: string; percent: string; basis: 'jual' | 'laba' | 'harga'; old?: CoProducedBook }
const decimals = (t: string) => t.replace(',', '.').replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1');
export const RuleWindow: React.FC<{ p: PartnerView; books: { id: string; title: string }[]; preview: (r: Rule) => number; onSave: (name: string, r: Rule) => Promise<void>; onClose: () => void }> = ({ p, books, preview, onSave, onClose }) => {
  const rec: BusinessPartner = p.rec, value = rec.komisiValue ?? rec.profitSharePercent ?? 0, listId = useId();
  const [name, setName] = useState(p.name);
  const [mode, setMode] = useState<Mode>(!p.set ? 'persen' : !value ? 'nol' : rec.komisiMode === 'nominal' ? 'nominal' : 'persen');
  const [pct, setPct] = useState(value && rec.komisiMode !== 'nominal' ? String(value) : ''), [nom, setNom] = useState(value && rec.komisiMode === 'nominal' ? String(value / 100) : ''), [per, setPer] = useState<'order' | 'buku'>(rec.komisiPer || 'order');
  const [shares, setShares] = useState<Share[]>(() => (rec.coProducedBooks || []).map((b) => ({ bookId: b.bookId, bookName: b.bookName, percent: String(b.sharePercent), basis: shareBasis(b), old: b })));
  const [find, setFind] = useState('');
  const byTitle = useMemo(() => new Map(books.map((b) => [b.title.trim().toLowerCase(), b])), [books]);
  const set = (id: string, x: Partial<Share>) => setShares(shares.map((s) => (s.bookId === id ? { ...s, ...x } : s)));
  const pickBook = (text: string) => {
    const b = byTitle.get(text.trim().toLowerCase());
    if (!b) return setFind(text);
    if (!shares.some((s) => s.bookId === b.id)) setShares([...shares, { bookId: b.id, bookName: b.title, percent: '', basis: 'jual' }]);
    setFind('');
  };
  const rule: Rule = {
    komisiMode: mode === 'nominal' ? 'nominal' : 'persen', komisiValue: mode === 'persen' ? num(pct) : mode === 'nominal' ? Math.round(num(nom) * 100) : 0, komisiPer: per, komisiSet: true, profitSharePercent: mode === 'persen' ? num(pct) : 0,
    coProducedBooks: shares.map((s) => ({ ...(s.old || { agreedPriceHistory: [] }), bookId: s.bookId, bookName: s.bookName, sharePercent: num(s.percent), basis: s.basis })),
  };
  const ready = !!name.trim() && (mode === 'persen' ? num(pct) > 0 && num(pct) <= 100 : mode === 'nominal' ? num(nom) > 0 : true) && shares.every((s) => num(s.percent) > 0 && num(s.percent) <= 100);
  const radio = (m: Mode, label: string, extra?: React.ReactNode) => (
    <div className="kbi-ex-mode"><label><input type="radio" name="mode" checked={mode === m} onChange={() => setMode(m)} />{label}</label>{mode === m && extra}</div>
  );
  return (
    <FormWindow title={`Komisi ${p.name}`} sub="Berlaku untuk order yang komisinya belum dibayar." yes="Simpan" ready={ready} onSave={() => onSave(name, rule)} onClose={onClose}>
      <Field label="Nama" wide><input className="kbi-sd-in" autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <div role="radiogroup" aria-label="Aturan komisi">
        {radio('persen', 'Persen dari penjualan', <><input className="kbi-sd-in kbi-sd-num kbi-ex-few" inputMode="decimal" autoComplete="off" autoFocus={!p.set} aria-label="Persen" placeholder="0" value={pct} onChange={(e) => setPct(decimals(e.target.value))} /><span>%</span></>)}
        {radio('nominal', 'Nominal tetap', <><span>NT$</span><input className="kbi-sd-in kbi-sd-num kbi-ex-few" inputMode="decimal" autoComplete="off" aria-label="Nominal" placeholder="0" value={nom} onChange={(e) => setNom(decimals(e.target.value))} /><select className="kbi-sd-in kbi-ex-per" aria-label="Per" value={per} onChange={(e) => setPer(e.target.value as 'order' | 'buku')}><option value="order">per order</option><option value="buku">per buku</option></select></>)}
        {radio('nol', shares.length ? 'Hanya bagi hasil buku di bawah' : 'Tanpa komisi, atau hanya bagi hasil buku di bawah')}
      </div>
      <div>
        <h3>Bagi hasil buku tertentu</h3>
        <p className="kbi-sd-sub">Dihitung dari semua order yang berisi buku ini, juga yang tidak lewat partner. Tidak ikut aturan di atas.</p>
        <ul className="kbi-ex-rows kbi-ex-shares">
          {shares.map((s) => (
            <li key={s.bookId}>
              <span><b>{s.bookName}</b></span>
              <input className="kbi-sd-in kbi-sd-num kbi-ex-few" inputMode="decimal" autoComplete="off" autoFocus={!s.old} aria-label={`Persen ${s.bookName}`} placeholder="0" value={s.percent} onChange={(e) => set(s.bookId, { percent: decimals(e.target.value) })} /><span>%</span>
              <select className="kbi-sd-in kbi-ex-per" aria-label={`Dasar bagi hasil ${s.bookName}`} value={s.basis} onChange={(e) => set(s.bookId, { basis: e.target.value as Share['basis'] })}>
                <option value="jual">penjualan</option><option value="laba">laba</option>{!!s.old?.agreedPriceHistory?.length && <option value="harga">harga sepakat − modal</option>}
              </select>
              <button type="button" className="kbi-sd-link" data-tone="red" aria-label={`Hapus bagi hasil ${s.bookName}`} onClick={() => setShares(shares.filter((o) => o.bookId !== s.bookId))}>Hapus</button>
            </li>
          ))}
        </ul>
        <input className="kbi-sd-in" list={listId} autoComplete="off" aria-label="Tambah buku bagi hasil" placeholder="Tambah buku: ketik judulnya, lalu pilih" value={find} onChange={(e) => pickBook(e.target.value)} />
        <datalist id={listId}>{books.filter((b) => !shares.some((s) => s.bookId === b.id)).map((b) => <option key={b.id} value={b.title} />)}</datalist>
      </div>
      <div className="kbi-fi-calc kbi-sd-num kbi-ex-sum"><span>{p.due.length ? `Komisi order yang belum dibayar jadi` : 'Belum ada order yang menunggu dibayar'}</span>{p.due.length > 0 && <b>{ready ? nt(preview(rule)) : '–'}</b>}</div>
    </FormWindow>
  );
};

export const orderLine = (o: PartnerOrder) => `${o.books} buku, ${nt(o.sales)}, ${shortDay(dayKey(o.ms), today())}`;
export const PayWindow: React.FC<{ p: PartnerView; onSave: (orders: PartnerOrder[], v: { day: string; kas: Kas; rate: number }) => Promise<void>; onClose: () => void }> = ({ p, onSave, onClose }) => {
  const rows = p.due.filter((o) => o.cents > 0), [off, setOff] = useState<Record<string, boolean>>({}), [day, setDay] = useState(today()), [kas, setKas] = useState<Kas>('ntd');
  const rate = useRate(day, kas), picked = rows.filter((o) => !off[o.id]), cents = picked.reduce((n, o) => n + o.cents, 0);
  return (
    <FormWindow title={`Bayar komisi ${p.name}`} sub="Semua order dipilih. Buang centang yang belum mau dibayar." yes="Bayar dan buat bukti" ready={cents > 0 && !!day && (kas === 'ntd' || rate.value > 0)} onSave={() => onSave(picked, { day, kas, rate: kas === 'idr' ? rate.value : 0 })} onClose={onClose}>
      <ul className="kbi-ex-rows">
        {rows.map((o) => <li key={o.id}><label className="kbi-ex-check"><input type="checkbox" checked={!off[o.id]} onChange={() => setOff({ ...off, [o.id]: !off[o.id] })} /><span><b className="kbi-sd-num">{o.code}</b><span className="kbi-sd-sub kbi-sd-num">{orderLine(o)}</span></span></label><b className="kbi-sd-num">{ntExact(o.cents)}</b></li>)}
      </ul>
      <div className="kbi-fi-two">
        <Field label="Tanggal"><input type="date" required className="kbi-sd-in kbi-sd-num" value={day} onChange={(e) => setDay(e.target.value)} /></Field>
        <Field label="Dibayar dari"><KasSelect value={kas} onChange={setKas} /></Field>
      </div>
      <div className="kbi-fi-calc kbi-sd-num kbi-ex-sum"><span>Total dibayar, {picked.length} order</span><b>{ntExact(cents)}</b></div>
      {kas === 'idr' && <RateLine kas={kas} rate={rate} cents={cents} />}
    </FormWindow>
  );
};
