// Jendela uang masuk dan uang keluar milik pemilik: pinjaman, setoran modal, bayar pinjaman, dan prive.
// Dari halaman Utang jendela ini hanya untuk pinjaman, jadi pilihan setoran modal dan prive tidak muncul.
import React, { useMemo, useState } from 'react';
import { PEMILIK } from '../../lib/accounting';
import { addLoan, payDebts, saveEquity } from '../../lib/accounting-posting';
import type { Kas } from '../../lib/bank-kas';
import { allocate, needed, type Debt } from '../../lib/debts';
import { MIN, nt, ntExact, rpText, shortDay } from '../../lib/expense-list';
import { formatInputWithCommas } from '../../lib/decimal-utils';
import { Field, FormWindow, KasSelect, num, today, useRate, withCommas } from '../expenses/shared';

export interface MoneyStart {
  mode: 'in' | 'out';
  /** Dari halaman Modal: jenisnya bisa dipilih */
  choose: boolean;
  /** Kelompok 'idr' / 'ntd', atau id satu utang */
  pick?: string;
  kas?: Kas;
  amount?: number;
}
export const money = (cur: Kas, v: number) => (cur === 'idr' ? rpText(v) : ntExact(v));
export const leftOf = (d: Debt) => (d.cur === 'idr' ? d.leftIdr : d.left);
export const nameOf = (d: Debt, now: string) => (d.kind === 'po' ? (/^PO/i.test(d.code) ? d.code : `PO ${d.code}`) : `Pinjaman ${shortDay(d.day, now)}`);

interface Props { start: MoneyStart; /** Utang yang boleh dibayar dari jendela ini */ debts: Debt[]; /** Semua utang, untuk total di Neraca */ all: Debt[]; equity: number; cash: { ntd: number; idr: number }; covered: boolean; onClose: () => void; onDone: (text: string) => void }
export const MoneyWindow: React.FC<Props> = ({ start, debts, all, equity, cash, covered, onClose, onDone }) => {
  const isIn = start.mode === 'in', open = useMemo(() => debts.filter((d) => d.open), [debts]), now = today();
  const groups = (['ntd', 'idr'] as Kas[]).filter((c) => open.some((d) => d.cur === c)), firstKas: Kas = start.kas || (isIn ? 'ntd' : groups[0] || 'ntd');
  const [as, setAs] = useState<'loan' | 'own'>(isIn || open.length ? 'loan' : 'own'), [kas, setKasRaw] = useState<Kas>(firstKas), [pick, setPick] = useState(start.pick || firstKas);
  const [text, setText] = useState(start.amount ? withCommas(start.amount) : ''), [day, setDay] = useState(now), [who, setWho] = useState(PEMILIK), [note, setNote] = useState('');
  const loan = as === 'loan', paying = !isIn && loan, chosen = paying ? (pick === 'idr' || pick === 'ntd' ? open.filter((d) => d.cur === pick) : open.filter((d) => d.id === pick)) : [];
  const useKurs = kas === 'idr' || chosen.some((d) => d.cur === 'idr'), rate = useRate(day, useKurs ? 'idr' : 'ntd'), amount = num(text), kurs = useKurs ? rate.value : 0;
  const setKas = (k: Kas) => { setKasRaw(k); setText(''); if (start.choose && (pick === 'idr' || pick === 'ntd') && groups.includes(k)) setPick(k); };

  const noRate = useKurs && !(kurs > 0), cents = noRate ? 0 : Math.round((kas === 'idr' ? amount / kurs : amount) * 100), plan = paying && !noRate ? allocate(chosen, { kas, amount, rate: kurs }) : null;
  const poor = !isIn && (kas === 'idr' ? amount > cash.idr : Math.round(amount * 100) > cash.ntd), over = !!plan && plan.over > 0, creditor = paying ? chosen[0]?.who || '' : who.trim();
  const said = kas === 'idr' ? `${rpText(amount)}, dicatat ${nt(cents)}` : ntExact(cents), owed = all.filter((d) => d.open && d.who === creditor).reduce((n, d) => n + d.left, 0), one = chosen.length === 1 ? chosen[0] : null;
  const fx = plan && Math.abs(plan.fx) >= 100 ? ` ${plan.fx > 0 ? 'Laba' : 'Rugi'} selisih kurs ${nt(Math.abs(plan.fx))} masuk Laba Rugi.` : '';
  const calc = !(amount > 0) ? 'Isi jumlahnya dulu.' : noRate ? 'Isi kursnya dulu.'
    : poor ? `Kasnya tidak cukup. Saldonya sekarang ${kas === 'idr' ? rpText(cash.idr).replace('Rp -', `${MIN}Rp `) : ntExact(cash.ntd)}.`
      : over ? `Lebih ${money(kas, plan!.over)} dari sisa utangnya. Kurangi jumlahnya${start.choose ? ', atau catat kelebihannya sebagai prive' : ''}.`
        : isIn ? (loan ? `Utang ke ${creditor || '…'} bertambah ${said}. ${kas === 'idr' ? 'Pinjaman ini tetap dihitung dalam Rupiah, dan bisa dibayar dari kas mana pun.' : 'Modal dan laba tidak berubah.'}` : `Modal bertambah ${said}, jadi ${nt(equity + cents)}. Utang tidak berubah.`)
          : loan ? `Utang ke ${creditor} di Neraca turun ${nt(plan!.cut)}, jadi ${nt(owed - plan!.cut)}.${fx}` : `Modal berkurang ${said}, jadi ${nt(equity - cents)}. Utang ke ${PEMILIK} tetap.`;
  const ready = amount > 0 && !noRate && !poor && !over && !!day && (!isIn || !loan || !!who.trim()) && (!paying || !!plan?.parts.length);

  const save = async () => {
    const paid = { kas, amount, rate: kurs };
    if (paying) { await payDebts(chosen, { ...paid, date: day, note }); onDone(plan!.parts.every((p) => p.done) ? 'Pembayaran tercatat, utangnya lunas' : 'Pembayaran tercatat'); } else if (loan) { const r = await addLoan({ ...paid, date: day, who, note }); onDone(`Pinjaman ${r.code} tercatat`); } else { await saveEquity(isIn ? 'setoran' : 'prive', { ...paid, date: day, note }); onDone(isIn ? 'Setoran modal tercatat' : 'Prive tercatat'); }
  };
  const title = start.choose ? (isIn ? 'Uang masuk' : 'Ambil uang') : isIn ? 'Tambah pinjaman' : start.pick === 'idr' ? 'Bayar utang Rupiah' : start.pick === 'ntd' ? 'Bayar utang NT$' : one?.kind === 'po' ? `Bayar ${nameOf(one, now)}` : `Bayar pinjaman ${one ? shortDay(one.day, now) : ''}`;
  const sub = start.choose ? (isIn ? 'Uang dari Felix atau orang lain, bukan dari penjualan.' : `Uang usaha yang diambil ${PEMILIK}.`) : isIn ? 'Uang yang dipinjamkan ke usaha dan nanti dikembalikan.' : one && !one.owner ? `Utang ke ${one.who}.` : `Mengembalikan uang yang ${PEMILIK} pinjamkan ke usaha.`;
  const kinds: ['loan' | 'own', string, string][] = isIn ? [['loan', 'Pinjaman', 'Nanti dikembalikan'], ['own', 'Setoran modal', 'Tidak dikembalikan']]
    : [['loan', `Bayar pinjaman ${PEMILIK}`, open.length ? 'Mengembalikan uang yang kamu pinjamkan ke usaha' : 'Tidak ada pinjaman yang belum lunas'], ['own', 'Prive', 'Mengambil untuk keperluan pribadi, bukan pengembalian pinjaman']];

  return (
    <FormWindow title={title} sub={sub} yes={isIn ? (loan ? 'Simpan pinjaman' : 'Simpan setoran') : loan ? 'Simpan pembayaran' : 'Simpan prive'} ready={ready} covered={covered} onClose={onClose} onSave={save}>
      {start.choose && (
        <fieldset className="kbi-ac-opts" aria-label="Jenis">
          {kinds.map(([k, t, s]) => <label key={k}><input type="radio" name="kbi-ac-jenis" checked={as === k} disabled={k === 'loan' && !isIn && !open.length} onChange={() => setAs(k)} /><span><b>{t}</b><span className="kbi-sd-sub">{s}</span></span></label>)}
        </fieldset>
      )}
      <div className="kbi-fi-two">
        <Field label={isIn ? 'Masuk ke' : 'Diambil dari'}><KasSelect value={kas} onChange={setKas} /></Field>
        <Field label={kas === 'idr' ? 'Jumlah (Rp)' : 'Jumlah (NT$)'}><input className="kbi-sd-in kbi-sd-num" inputMode="decimal" autoComplete="off" placeholder="0" value={text} onChange={(e) => setText(formatInputWithCommas(e.target.value))} /></Field>
        <Field label="Tanggal"><input type="date" required max={now} className="kbi-sd-in kbi-sd-num" value={day} onChange={(e) => setDay(e.target.value)} /></Field>
        {useKurs && <Field label="Kurs (Rp per NT$ 1)"><input className="kbi-sd-in kbi-sd-num" inputMode="decimal" autoComplete="off" placeholder="…" value={rate.text} onChange={(e) => rate.set(e.target.value)} /></Field>}
        {isIn && loan && <Field label="Dari siapa"><input className="kbi-sd-in" autoComplete="off" value={who} onChange={(e) => setWho(e.target.value)} /></Field>}
        {paying && (open.length > 1 || start.choose) && (
          <label className="kbi-sd-field kbi-ac-full"><span className="kbi-sd-lab">Untuk pinjaman</span>
            <select className="kbi-sd-in" value={pick} onChange={(e) => setPick(e.target.value)}>
              {groups.map((g) => <option key={g} value={g}>Semua pinjaman {g === 'idr' ? 'Rupiah' : 'NT$'}, terlama dulu</option>)}
              {open.map((d) => <option key={d.id} value={d.id}>{nameOf(d, now)}, sisa {money(d.cur, leftOf(d))}</option>)}
            </select>
          </label>
        )}
      </div>
      {paying && (
        <div className="kbi-ac-split">
          {!noRate && chosen.length > 0 && <button type="button" className="kbi-sd-link" onClick={() => setText(withCommas(needed(chosen, kas, kurs)))}>Isi untuk melunasi {chosen.length > 1 ? 'semuanya' : ''}</button>}
          {!!plan?.parts.length && (
            <ul className="kbi-ex-rows">
              {plan.parts.map((p) => {
                const cur = p.debt.cur;
                return <li key={p.debt.id}><span><b>{nameOf(p.debt, now)}</b><span className="kbi-sd-sub kbi-sd-num">{p.done ? 'Lunas' : `Sisa ${cur === 'idr' ? rpText(p.debt.leftIdr - p.cutIdr) : ntExact(p.debt.left - p.cut)}`}{cur !== kas ? `, dibayar ${money(kas, p.cash)}` : ''}</span></span><b className="kbi-sd-num">{cur === 'idr' ? rpText(p.cutIdr) : ntExact(p.cut)}</b></li>;
              })}
            </ul>
          )}
        </div>
      )}
      <p className="kbi-fi-calc kbi-ac-calc kbi-sd-num" data-tone={poor || over ? 'red' : undefined} aria-live="polite">{calc}</p>
      <Field label="Catatan, boleh kosong"><input className="kbi-sd-in" autoComplete="off" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
    </FormWindow>
  );
};
