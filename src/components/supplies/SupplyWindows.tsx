// Jendela Perlengkapan: beli, terima, isi paket, dan hitung stok.
import React, { useState } from 'react';
import { X } from 'lucide-react';
import { formatInputWithCommas } from '../../lib/decimal-utils';
import { isCard, nt, ntExact, rpText, shortDay } from '../../lib/expense-list';
import type { BuyLine, Rest } from '../../lib/supplies-posting';
import type { Paid } from '../../lib/expense-posting';
import { isWrap, KINDS, packCents, stepText, suggestRule, WRAP_STEPS, type PackRule, type Supply, type SupplyOrder } from '../../lib/supplies';
import { Field, FormWindow, KasSelect, num, RateLine, today, useRate } from '../expenses/shared';

const digits = (t: string) => t.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
const pcs = (n: number) => n.toLocaleString('en-US');

interface Row { key: number; id: string; name: string; kind: string; qty: string; total: string }
const NEW = 'baru';
export const BuyWindow: React.FC<{ items: Supply[]; start?: Supply; onSave: (lines: BuyLine[], v: { day: string; kas: Paid['kas']; rate: number; arrived: boolean }) => Promise<void>; onClose: () => void }> = ({ items, start, onSave, onClose }) => {
  const blank = (key: number, id = ''): Row => ({ key, id: id || (items.length ? '' : NEW), name: '', kind: KINDS[0].name, qty: '', total: '' });
  const [rows, setRows] = useState<Row[]>([blank(0, start?.id)]), [next, setNext] = useState(1);
  const [day, setDay] = useState(today()), [kas, setKas] = useState<Paid['kas']>('ntd'), [arrived, setArrived] = useState(true);
  const rate = useRate(day, kas), unit = kas === 'idr' ? 'Rp' : 'NT$';
  const set = (key: number, x: Partial<Row>) => setRows(rows.map((r) => (r.key === key ? { ...r, ...x } : r)));
  const sum = rows.reduce((n, r) => n + num(r.total), 0);
  const ready = !!day && rows.every((r) => (r.id === NEW ? !!r.name.trim() : !!r.id) && Number(r.qty) > 0 && num(r.total) > 0) && (kas !== 'idr' || rate.value > 0);
  const lines = (): BuyLine[] => rows.map((r) => {
    const known = items.find((i) => i.id === r.id);
    return { itemId: known?.id || '', name: known?.name || r.name.trim(), kind: KINDS.find((k) => k.name === r.kind), qty: Number(r.qty), total: num(r.total) };
  });
  return (
    <FormWindow title="Beli perlengkapan" sub="Boleh beberapa barang sekaligus dalam satu nota." yes="Simpan" wide ready={ready} onClose={onClose} onSave={() => onSave(lines(), { day, kas, rate: kas === 'idr' ? rate.value : 0, arrived })}>
      <div className="kbi-ex-buy">
        {rows.map((r, k) => {
          const last = items.find((i) => i.id === r.id);
          return (
            <div key={r.key} className="kbi-ex-buy__row">
              <Field label="Barang">
                <select className="kbi-sd-in" value={r.id} autoFocus={k > 0} onChange={(e) => set(r.key, { id: e.target.value })}>
                  {!r.id && <option value="">Pilih barang</option>}
                  {items.map((i) => <option key={i.id} value={i.id} disabled={rows.some((o) => o.id === i.id && o.key !== r.key)}>{i.name}</option>)}
                  <option value={NEW}>Barang baru…</option>
                </select>
              </Field>
              <Field label="Jumlah"><input className="kbi-sd-in kbi-sd-num" inputMode="numeric" autoComplete="off" value={r.qty} onChange={(e) => set(r.key, { qty: digits(e.target.value) })} /></Field>
              <Field label={`Total (${unit})`}><input className="kbi-sd-in kbi-sd-num" inputMode="decimal" autoComplete="off" value={r.total} onChange={(e) => set(r.key, { total: formatInputWithCommas(e.target.value) })} /></Field>
              {rows.length > 1 && <button type="button" className="kbi-sd-ghost" aria-label="Buang baris ini" onClick={() => setRows(rows.filter((o) => o.key !== r.key))}><X size={16} /></button>}
              {r.id === NEW && (
                <div className="kbi-ex-buy__new">
                  <Field label="Nama barang baru"><input className="kbi-sd-in" autoComplete="off" autoFocus value={r.name} onChange={(e) => set(r.key, { name: e.target.value })} /></Field>
                  <Field label="Dipakai untuk"><select className="kbi-sd-in" value={r.kind} onChange={(e) => set(r.key, { kind: e.target.value })}>{KINDS.map((o) => <option key={o.name}>{o.name}</option>)}</select></Field>
                </div>
              )}
              {last && kas === 'ntd' && Number(r.qty) > 0 && num(r.total) > 0 && last.avg > 0 && (
                <p className="kbi-sd-sub kbi-sd-num">{ntExact((num(r.total) / Number(r.qty)) * 100)} per buah, rata-rata stok sekarang {ntExact(last.avg * 100)}</p>
              )}
            </div>
          );
        })}
        <button type="button" className="kbi-sd-link" onClick={() => { setRows([...rows, blank(next)]); setNext(next + 1); }}>Tambah barang</button>
      </div>
      <div className="kbi-fi-two">
        <Field label="Tanggal"><input type="date" required className="kbi-sd-in kbi-sd-num" value={day} onChange={(e) => setDay(e.target.value)} /></Field>
        <Field label="Dibayar dari"><KasSelect card value={kas} onChange={(k) => { setKas(k); setRows(rows.map((r) => ({ ...r, total: '' }))); }} /></Field>
      </div>
      <label className="kbi-ex-check"><input type="checkbox" checked={arrived} onChange={(e) => setArrived(e.target.checked)} /><span>Barangnya sudah di tangan<span className="kbi-sd-sub">{arrived ? 'Stok langsung bertambah' : 'Masuk ke Menunggu datang, stok bertambah waktu diterima'}</span></span></label>
      {kas === 'idr' ? <RateLine kas={kas} rate={rate} amount={sum} note={sum ? `Total ${rpText(sum)}` : undefined} /> : <div className="kbi-fi-calc kbi-sd-num kbi-ex-sum"><span>Total</span><b>{ntExact(sum * 100)}</b></div>}
      {kas === 'card' && <p className="kbi-sd-sub">Masuk ke utang kartu, kas belum berkurang.</p>}
    </FormWindow>
  );
};

export const ReceiveWindow: React.FC<{ p: SupplyOrder; covered: boolean; onCancel?: () => void; onSave: (got: number, rest: Rest, day: string) => Promise<void>; onClose: () => void }> = ({ p, covered, onCancel, onSave, onClose }) => {
  const [text, setText] = useState(String(p.left)), [day, setDay] = useState(today()), [rest, setRest] = useState<Rest>('tunggu');
  const got = Number(text) || 0, short = p.left - got, back = p.raw.currency === 'RP' ? rpText(short * (p.raw.pricePerUnit || 0)) : nt(short * (p.raw.pricePerUnitNTD || 0) * 100);
  const options: [Rest, string, string][] = [['tunggu', 'Masih ditunggu', 'Tetap ada di Menunggu datang'], ['uang', 'Tidak datang, uangnya kembali', isCard(p.raw) ? `Utang kartu berkurang ${back}` : `${back} kembali ke ${p.raw.currency === 'RP' ? 'Cash Rupiah' : 'Cash NT$'}`], ['rugi', 'Tidak datang, uangnya tidak kembali', `${back} dicatat sebagai kerugian`]];
  return (
    <FormWindow title={`Terima ${p.name}`} sub={`${p.docNo}, dipesan ${shortDay(p.day, today())}. ${p.left === p.qty ? `${pcs(p.qty)} buah` : `Sisa ${pcs(p.left)} dari ${pcs(p.qty)} buah`}.`} yes="Simpan" ready={text !== '' && short >= 0 && !!day && (got > 0 || (short > 0 && rest !== 'tunggu'))} covered={covered} danger={onCancel && { label: 'Batalkan pembelian', run: onCancel }} onClose={onClose} onSave={() => onSave(got, rest, day)}>
      <div className="kbi-fi-two">
        <Field label="Jumlah yang datang"><input className="kbi-sd-in kbi-sd-num" inputMode="numeric" autoComplete="off" autoFocus value={text} aria-invalid={short < 0 || undefined} onFocus={(e) => e.target.select()} onChange={(e) => setText(digits(e.target.value))} /></Field>
        <Field label="Tanggal"><input type="date" required className="kbi-sd-in kbi-sd-num" value={day} onChange={(e) => setDay(e.target.value)} /></Field>
      </div>
      {short < 0 && <p className="kbi-sd-err">Lebih banyak dari yang dipesan. Isi {p.left}, lalu tambahkan lebihnya lewat Hitung stok.</p>}
      {short > 0 && text !== '' && (
        <fieldset className="kbi-ex-radio"><legend>{pcs(short)} buah belum ada. Sisanya bagaimana?</legend>
          {options.map(([k, label, sub]) => <label key={k}><input type="radio" name="rest" checked={rest === k} onChange={() => setRest(k)} /><span>{label}<span className="kbi-sd-sub kbi-sd-num">{sub}</span></span></label>)}
        </fieldset>
      )}
    </FormWindow>
  );
};

export const PackWindow: React.FC<{ items: Supply[]; rule: PackRule | null; onSave: (r: Pick<PackRule, 'always' | 'wraps' | 'on'>) => Promise<void>; onClose: () => void }> = ({ items, rule, onSave, onClose }) => {
  const [start] = useState(() => rule || suggestRule(items));
  const [always, setAlways] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(start.always).map(([k, n]) => [k, String(n)])));
  const [wraps, setWraps] = useState(() => WRAP_STEPS.map((max, k) => ({ max, itemId: start.wraps[k]?.itemId || '' })));
  const [on, setOn] = useState(rule ? rule.on : true);
  // Bubble wrap dipilih di bagian bawah, kecuali yang memang pernah diisi di sini
  const list = items.filter((i) => !isWrap(i.name) || Number(start.always[i.id]) > 0);
  const next = { always: Object.fromEntries(Object.entries(always).map(([k, v]) => [k, Number(v) || 0]).filter(([, n]) => Number(n) > 0)) as Record<string, number>, wraps, on };
  const cost = (books: number) => ntExact(packCents({ ...next, since: 0 }, books, items));
  return (
    <FormWindow title="Isi paket per order" sub="Begitu order dikirim, barang di bawah ini dikurangi dari stok. Kalau pengirimannya dibatalkan, stoknya kembali." yes="Simpan" wide ready={!on || Object.keys(next.always).length > 0 || wraps.some((w) => w.itemId)} onClose={onClose} onSave={() => onSave(next)}>
      <label className="kbi-ex-check"><input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} /><span>Kurangi stok otomatis<span className="kbi-sd-sub">{on ? (rule?.on ? 'Sedang menyala' : 'Mulai dari order yang dikirim sesudah ini disimpan') : 'Stok hanya berubah lewat Beli dan Hitung stok'}</span></span></label>
      {on && (
        <>
          <div><h3>Selalu ikut, di setiap order</h3>
            <ul className="kbi-ex-rows">{list.map((i) => <li key={i.id}><span>{i.name}</span><input className="kbi-sd-in kbi-sd-num kbi-ex-few" inputMode="numeric" autoComplete="off" placeholder="0" aria-label={`Jumlah ${i.name} per order`} value={always[i.id] || ''} onChange={(e) => setAlways({ ...always, [i.id]: digits(e.target.value) })} /><span className="kbi-ex-off">buah</span></li>)}</ul>
          </div>
          <div><h3>Bubble wrap, menurut jumlah buku</h3>
            <ul className="kbi-ex-rows">
              {wraps.map((w, k) => (
                <li key={String(w.max)}><span className="kbi-sd-num">{stepText(k)}</span>
                  <select className="kbi-sd-in kbi-ex-wrap" aria-label={`Bubble wrap untuk ${stepText(k)}`} value={w.itemId} onChange={(e) => setWraps(wraps.map((o, j) => (j === k ? { ...o, itemId: e.target.value } : o)))}>
                    <option value="">Tidak pakai</option>{items.filter((i) => isWrap(i.name) || i.id === w.itemId).map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                  </select>
                </li>
              ))}
            </ul>
          </div>
          <p className="kbi-fi-calc kbi-sd-num"><span>Biaya satu paket: <b>{cost(1)}</b> untuk {stepText(0)}, <b>{cost(3)}</b> untuk {stepText(1)}, <b>{cost(5)}</b> untuk {stepText(2)}. Tercatat sebagai beban tiap order dikirim.</span></p>
        </>
      )}
    </FormWindow>
  );
};

export const CountWindow: React.FC<{ items: Supply[]; only?: Supply; onSave: (lines: { itemId: string; seen: number; actual: number }[], day: string) => Promise<void>; onClose: () => void }> = ({ items, only, onSave, onClose }) => {
  // Angka yang dilihat waktu jendela dibuka: kalau stoknya berubah sementara menghitung, simpanannya ditolak dan dihitung lagi
  const [list] = useState(() => (only ? [only] : items)), [text, setText] = useState<Record<string, string>>({}), [day, setDay] = useState(today());
  const rows = list.map((i) => { const v = text[i.id] ?? String(i.qty); return { i, v, diff: v === '' ? 0 : Number(v) - i.qty }; });
  const changed = rows.filter((r) => r.diff), value = changed.reduce((n, r) => n + Math.round(r.diff * r.i.avg * 100), 0);
  return (
    <FormWindow title={only ? `Betulkan stok ${only.name}` : 'Hitung stok'} sub="Tulis jumlah yang benar-benar ada. Yang sama tidak perlu diubah." yes="Simpan hitungan" wide={!only} ready={changed.length > 0 && !!day} onClose={onClose} onSave={() => onSave(changed.map((r) => ({ itemId: r.i.id, seen: r.i.qty, actual: Number(r.v) })), day)}>
      <table data-kbi-own className="kbi-ex-count">
        <thead><tr><th scope="col">Barang</th><th scope="col">Tercatat</th><th scope="col">Yang ada</th><th scope="col">Selisih</th></tr></thead>
        <tbody>{rows.map(({ i, v, diff }) => <tr key={i.id}><th scope="row">{i.name}</th><td className="kbi-sd-num">{pcs(i.qty)}</td><td><input className="kbi-sd-in kbi-sd-num" inputMode="numeric" autoComplete="off" aria-label={`Jumlah ${i.name} yang ada`} value={v} onFocus={(e) => e.target.select()} onChange={(e) => setText({ ...text, [i.id]: digits(e.target.value) })} /></td><td className="kbi-sd-num" data-tone={diff ? 'amber' : undefined}>{diff ? `${diff > 0 ? '+' : '−'}${pcs(Math.abs(diff))}` : '0'}</td></tr>)}</tbody>
      </table>
      <Field label="Tanggal hitung"><input type="date" required className="kbi-sd-in kbi-sd-num" value={day} onChange={(e) => setDay(e.target.value)} /></Field>
      <p className="kbi-fi-calc kbi-sd-num"><span>{!changed.length ? 'Tidak ada selisih.' : value < 0 ? `Selisihnya ${ntExact(-value)}, dicatat sebagai barang yang sudah terpakai.` : value > 0 ? `Selisihnya ${ntExact(value)}, mengurangi beban perlengkapan.` : 'Nilainya tidak berubah.'}</span></p>
    </FormWindow>
  );
};
