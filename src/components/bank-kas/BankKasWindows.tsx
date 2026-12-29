// Jendela Bank & Kas: cocokkan saldo, transfer, revaluasi kurs, kelola rekening, riwayat cocokkan, dan rincian transaksi.
// Jendela hanya mengumpulkan isian; pencatatannya di BankKasTab lewat bank-kas-posting.ts.
import React, { useId, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, X } from 'lucide-react';
import { toLocalDateStr } from '../../lib/date-utils';
import { formatInputWithCommas } from '../../lib/decimal-utils';
import { useModalEsc } from '../../lib/use-modal-esc';
import {
  bankKas, calcInput, dateOf, formatCalc, KIND_LABEL, moneyText, monthEnd, monthName, ntdText, revalCalc, rpText, shiftYm, shortText,
  type CashLine, type CheckRow, type Kas, type RevalMonth,
} from '../../lib/bank-kas';
import type { BankValues, CheckValues, TransferValues } from '../../lib/bank-kas-posting';
import { BigWindow } from '../sales/desktop/parts';

/** true = berhasil, jendelanya ditutup */
type Done = Promise<boolean>;
const KAS_NAME: Record<Kas, string> = { ntd: 'Kas NTD', idr: 'Kas Rupiah' };
const KAS_CODE: Record<Kas, string> = { ntd: '1101', idr: '1102' };
const num = (s: string) => Number(String(s).replace(/,/g, '')) || 0;
/** Isian ke satuan simpan: sen untuk NT$, rupiah utuh untuk Rp */
const toUnit = (kas: Kas, s: string) => (kas === 'ntd' ? Math.round(num(s) * 100) : Math.round(num(s)));
/** Isian yang boleh berupa hitungan; null = kosong atau hitungannya belum lengkap */
const calcUnit = (kas: Kas, s = '') => { const v = calcInput(s); return v === null ? null : Math.round(kas === 'ntd' ? v * 100 : v); };
const fromUnit = (kas: Kas, v: number) => formatInputWithCommas(String(kas === 'ntd' ? v / 100 : v));
const short = (iso: string) => (iso ? `${Number(iso.slice(8, 10))} ${monthName(iso.slice(0, 7)).slice(0, 3)} ${iso.slice(0, 4)}` : '');

/** Kerangka jendela: judul, isi, dan tombol simpan yang terkunci selama menyimpan */
const Win: React.FC<{
  title: string; sub?: React.ReactNode; className?: string; button?: string; disabled?: boolean; danger?: boolean; foot?: React.ReactNode;
  onSubmit?: () => Done; onClose: () => void; children: React.ReactNode;
}> = ({ title, sub, className = '', button, disabled, foot, onSubmit, onClose, children }) => {
  const id = useId();
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || disabled || !onSubmit) return;
    setBusy(true);
    if (await onSubmit()) onClose(); else setBusy(false);
  };
  return (
    <BigWindow className={`kbi-po-win kbi-bk-win ${className}`} labelledBy={id} busy={busy} onClose={onClose}>
      <form onSubmit={submit}>
        <header className="kbi-po-win__head">
          <div><h2 id={id}>{title}</h2>{sub && <p>{sub}</p>}</div>
          <button type="button" className="kbi-sd-ghost kbi-sd-form__x" aria-label="Tutup" disabled={busy} onClick={onClose}><X size={18} /></button>
        </header>
        <fieldset className="kbi-bk-set" disabled={busy}><div className="kbi-po-win__body">{children}</div></fieldset>
        <footer className="kbi-po-win__foot">
          {foot && <div className="kbi-bk-win__total">{foot}</div>}
          <button type="button" className="kbi-sd-btn" disabled={busy} onClick={onClose}>{button ? 'Batal' : 'Tutup'}</button>
          {button && <button type="submit" className="kbi-sd-btn kbi-sd-btn--solid" disabled={busy || disabled}>{busy ? 'Menyimpan…' : button}</button>}
        </footer>
      </form>
    </BigWindow>
  );
};

const KasTabs: React.FC<{ value: Kas; onPick: (k: Kas) => void }> = ({ value, onPick }) => (
  <div className="kbi-sd-seg kbi-bk-kastabs" role="group" aria-label="Kas">
    {(['ntd', 'idr'] as Kas[]).map((k) => <button key={k} type="button" aria-pressed={value === k} onClick={() => onPick(k)}>{KAS_NAME[k]}</button>)}
  </div>
);
/** `calc` = boleh minus dan boleh berupa hitungan (5,000+2,278); hasilnya tampil di bawah, Enter menggantinya dengan hasil */
const Money: React.FC<{ label: string; kas: Kas; value: string; autoFocus?: boolean; calc?: boolean; placeholder?: string; onChange: (v: string) => void }> = ({ label, kas, value, autoFocus, calc, placeholder = '0', onChange }) => {
  const sum = calc && /\d.*[+\-*/]/.test(value), result = sum ? calcUnit(kas, value) : null;
  return (
    <label className="kbi-sd-field"><span className="kbi-sd-lab">{label}</span>
      <span className="kbi-bk-amount kbi-sd-num">
        <span>{kas === 'idr' ? 'Rp' : 'NT$'}</span>
        {/* Keyboard angka di HP tidak punya + - * /, jadi isian hitungan memakai keyboard biasa */}
        <input inputMode={calc ? 'text' : 'decimal'} autoComplete="off" autoFocus={autoFocus} value={value} placeholder={placeholder} onFocus={(e) => e.target.select()}
          onKeyDown={(e) => { if (e.key !== 'Enter' || !sum) return; e.preventDefault(); if (result !== null) onChange(fromUnit(kas, result)); }}
          onChange={(e) => onChange(calc ? formatCalc(e.target.value) : formatInputWithCommas(e.target.value.replace(/-/g, '')))} />
      </span>
      {sum && <small className="kbi-bk-calc kbi-sd-num" role="status">{result === null ? 'Hitungan belum lengkap' : `= ${moneyText(kas, result, result % 100 !== 0)}`}</small>}
    </label>
  );
};
const DateField: React.FC<{ label: string; value: string; onChange: (v: string) => void }> = ({ label, value, onChange }) => (
  <label className="kbi-sd-field"><span className="kbi-sd-lab">{label}</span><input type="date" required className="kbi-sd-in" value={value} max={toLocalDateStr()} onChange={(e) => onChange(e.target.value)} /></label>
);
/** Pratinjau jurnal: baris debit dan kredit */
const Preview: React.FC<{ rows: { acc: string; d?: string; c?: string }[]; note?: string }> = ({ rows, note }) => (
  <div className="kbi-bk-jp">
    <p>Jurnal yang dibuat{note ? ` · ${note}` : ''}</p>
    <table>
      <thead><tr><th>Akun</th><th>Debit</th><th>Kredit</th></tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i}><td>{r.acc}</td><td className="kbi-sd-num">{r.d || ''}</td><td className="kbi-sd-num">{r.c || ''}</td></tr>)}</tbody>
    </table>
  </div>
);

// ===== Cocokkan saldo =====
export interface Counter { code: string; name: string }
export const CheckWindow: React.FC<{
  kas: Kas; banks: any[]; last: Record<string, { value: number; date: string } | undefined>; rows: CheckRow[];
  bookAt: (kas: Kas, date: string) => number; rate: number; counters: Counter[]; canAdjust: boolean;
  save: (v: Omit<CheckValues, 'by'>) => Done; onBanks: () => void; onClose: () => void;
}> = ({ kas: first, banks, last, rows, bookAt, rate, counters, canAdjust, save, onBanks, onClose }) => {
  const [kas, setKas] = useState<Kas>(first);
  const [date, setDate] = useState(toLocalDateStr());
  const [vals, setVals] = useState<Record<string, string>>({});
  const [note, setNote] = useState('');
  const [mode, setMode] = useState<'save' | 'adjust'>('save');
  const [counter, setCounter] = useState('');
  const list = banks.filter((b) => b.isActive !== false && bankKas(b) === kas);
  const filled = list.filter((b) => calcUnit(kas, vals[b.id]) !== null);
  // Jumlah sebagian rekening tidak bisa dibandingkan dengan seluruh buku
  const left = list.length - filled.length, ready = list.length > 0 && !left;
  const total = filled.reduce((s, b) => s + calcUnit(kas, vals[b.id])!, 0);
  const book = bookAt(kas, date);
  const diff = total - book;
  const prev = rows.filter((r) => r.kas === kas).slice(0, 6);
  const biggest = Math.max(1, ...prev.map((r) => Math.abs(r.diff)));
  const acc = counters.find((c) => c.code === counter);
  const cents = kas === 'ntd' ? Math.abs(diff) : Math.round((Math.abs(diff) / rate) * 100);
  const cash = `${KAS_CODE[kas]} ${KAS_NAME[kas]}`;
  const pick = (k: Kas) => { setKas(k); setVals({}); setMode('save'); };
  return (
    <Win
      title="Cocokkan saldo" sub="Isi saldo semua rekening sesuai m-banking. Tulis 0 kalau kosong. Boleh pakai hitungan, mis. 5000+2278."
      className="kbi-bk-win--wide" button={mode === 'adjust' && diff ? 'Simpan & buat jurnal' : 'Simpan hasil'}
      disabled={!ready || (mode === 'adjust' && !!diff && !acc)}
      foot={!ready ? (left ? <span>{left} rekening belum diisi</span> : undefined) : <><span>{diff ? `${diff > 0 ? 'Rekening lebih' : 'Rekening kurang'}` : 'Cocok'}</span><b className="kbi-sd-num" data-tone={diff ? 'amber' : 'green'}>{diff ? moneyText(kas, Math.abs(diff)) : '✓'}</b></>}
      onSubmit={() => save({ kas, date, banks: list.map((b) => ({ id: b.id, name: b.bankName, value: calcUnit(kas, vals[b.id])! })), book, note, adjust: mode === 'adjust' && diff && acc ? { ...acc, rate } : undefined })}
      onClose={onClose}
    >
      <div className="kbi-bk-row2">
        <KasTabs value={kas} onPick={pick} />
        <DateField label="Saldo per tanggal" value={date} onChange={setDate} />
      </div>
      <div className="kbi-bk-banks">
        {list.map((b) => (
          <div key={b.id} className="kbi-bk-bankin">
            <div><b>{b.bankName}</b><small>{b.accountNumber && b.accountNumber !== '-' ? b.accountNumber : 'Tanpa nomor'}{last[b.id] ? ` · terakhir ${moneyText(kas, last[b.id]!.value)} (${short(last[b.id]!.date)})` : ''}</small></div>
            <Money label={`Saldo ${b.bankName}`} kas={kas} value={vals[b.id] ?? ''} calc placeholder="belum diisi" onChange={(v) => setVals({ ...vals, [b.id]: v })} />
          </div>
        ))}
        {!list.length && <p className="kbi-bk-none">Belum ada rekening {KAS_NAME[kas]}. <button type="button" className="kbi-sd-link" onClick={onBanks}>Tambah rekening</button></p>}
      </div>
      <dl className="kbi-bk-sum kbi-sd-num">
        <div><dt>Jumlah semua rekening</dt><dd>{filled.length ? moneyText(kas, total) : '–'}</dd></div>
        <div><dt>Saldo di buku, {short(date)}</dt><dd>{moneyText(kas, book)}</dd></div>
        <div className="is-total"><dt>Selisih</dt><dd data-tone={!ready ? undefined : diff ? 'amber' : 'green'}>{!ready ? '–' : diff ? `${diff > 0 ? '+' : '-'}${moneyText(kas, Math.abs(diff))}` : 'Cocok'}</dd></div>
      </dl>
      {prev.length > 0 && (
        <div className="kbi-bk-trend">
          <p>Selisih cocokkan sebelumnya</p>
          <ul>
            {[...prev].reverse().map((r) => (
              <li key={r.id} title={`${short(r.date)}: ${moneyText(kas, r.diff)}`}>
                <b className="kbi-sd-num">{shortText(kas, r.diff, true) || '0'}</b>
                <span className="kbi-bk-trend__bar" data-minus={r.diff < 0 || undefined} style={{ height: `${Math.max(3, (Math.abs(r.diff) / biggest) * 44)}px` }} />
                <small className="kbi-sd-num">{short(r.date).replace(/ \d{4}$/, '')}</small>
              </li>
            ))}
          </ul>
        </div>
      )}
      {ready && !!diff && (
        <div className="kbi-bk-choice">
          <p className="kbi-sd-lab">Selisihnya mau diapakan?</p>
          <label><input type="radio" name="mode" checked={mode === 'save'} onChange={() => setMode('save')} /><span><b>Simpan saja</b><small>Buku tidak berubah. Selisihnya dicari dulu.</small></span></label>
          <label data-off={!canAdjust || undefined}><input type="radio" name="mode" disabled={!canAdjust} checked={mode === 'adjust'} onChange={() => setMode('adjust')} /><span><b>Buat jurnal penyesuaian</b><small>{canAdjust ? 'Buku disamakan dengan rekening.' : 'Hanya owner.'}</small></span></label>
          {mode === 'adjust' && (
            <>
              <label className="kbi-sd-field"><span className="kbi-sd-lab">Akun lawannya</span>
                <select className="kbi-sd-in" required value={counter} onChange={(e) => setCounter(e.target.value)}>
                  <option value="">Pilih akun…</option>
                  {counters.map((c) => <option key={c.code} value={c.code}>{c.code} {c.name}</option>)}
                </select>
              </label>
              {acc && (
                <Preview
                  note={kas === 'idr' ? `kurs ${rate.toFixed(2)}` : undefined}
                  rows={diff > 0
                    ? [{ acc: cash, d: ntdText(cents, true) }, { acc: `${acc.code} ${acc.name}`, c: ntdText(cents, true) }]
                    : [{ acc: `${acc.code} ${acc.name}`, d: ntdText(cents, true) }, { acc: cash, c: ntdText(cents, true) }]}
                />
              )}
            </>
          )}
        </div>
      )}
      <label className="kbi-sd-field"><span className="kbi-sd-lab">Catatan</span><input className="kbi-sd-in" value={note} placeholder="Boleh kosong" onChange={(e) => setNote(e.target.value)} /></label>
    </Win>
  );
};

// ===== Transfer =====
export const TransferWindow: React.FC<{ banks: any[]; rate: number; save: (v: Omit<TransferValues, 'by'>) => Done; onClose: () => void }> = ({ banks, rate, save, onClose }) => {
  const active = banks.filter((b) => b.isActive !== false);
  const pickFirst = (k: Kas) => active.find((b) => bankKas(b) === k)?.id || `kas-${k}`;
  const [from, setFrom] = useState(pickFirst('ntd'));
  const [to, setTo] = useState(pickFirst('idr'));
  const [date, setDate] = useState(toLocalDateStr());
  const [out, setOut] = useState('');
  const [got, setGot] = useState('');
  const [fee, setFee] = useState('');
  const [note, setNote] = useState('');
  const kasOf = (id: string): Kas => (id.startsWith('kas-') ? (id.slice(4) as Kas) : bankKas(active.find((b) => b.id === id)));
  const nameOf = (id: string) => (id.startsWith('kas-') ? KAS_NAME[kasOf(id)] : active.find((b) => b.id === id)?.bankName || '');
  const fk = kasOf(from), tk = kasOf(to), same = fk === tk;
  const o = toUnit(fk, out), g = toUnit(tk, got), f = toUnit(fk, fee);
  const ntdC = fk === 'ntd' ? o : g, rp = fk === 'ntd' ? g : o;
  const used = ntdC > 0 && rp > 0 ? rp / (ntdC / 100) : 0;
  const off = used && rate ? ((used - rate) / rate) * 100 : 0;
  const fillRate = () => {
    if (!o) return;
    setGot(fromUnit(tk, fk === 'ntd' ? Math.round((o / 100) * rate) : Math.round((o / rate) * 100)));
  };
  const feeC = fk === 'ntd' ? f : used ? Math.round((f / used) * 100) : 0;
  const options = (['ntd', 'idr'] as Kas[]).map((k) => (
    <optgroup key={k} label={KAS_NAME[k]}>
      {active.filter((b) => bankKas(b) === k).map((b) => <option key={b.id} value={b.id}>{b.bankName}</option>)}
      {!active.some((b) => bankKas(b) === k) && <option value={`kas-${k}`}>{KAS_NAME[k]}</option>}
    </optgroup>
  ));
  return (
    <Win
      title="Transfer" sub="Pindah uang antar rekening. Tukar NTD ke Rupiah (atau sebaliknya) dicatat dengan kurs yang dipakai."
      button={same ? undefined : 'Catat transfer'} disabled={same || !o || !g}
      foot={!same && used ? <><span>Kurs dipakai</span><b className="kbi-sd-num">1 NT$ = Rp {used.toFixed(2)}</b></> : undefined}
      onSubmit={() => save({ date, from: fk, out: o, got: g, fee: f, note })}
      onClose={onClose}
    >
      <div className="kbi-bk-route">
        <label className="kbi-sd-field"><span className="kbi-sd-lab">Dari</span><select className="kbi-sd-in" value={from} onChange={(e) => { setFrom(e.target.value); setOut(''); setGot(''); setFee(''); }}>{options}</select></label>
        <ArrowRight size={18} aria-hidden="true" />
        <label className="kbi-sd-field"><span className="kbi-sd-lab">Ke</span><select className="kbi-sd-in" value={to} onChange={(e) => { setTo(e.target.value); setGot(''); }}>{options}</select></label>
      </div>
      {same ? (
        <p className="kbi-sd-note">{from === to ? 'Pilih rekening tujuan yang lain.' : `Pindah antar rekening di ${KAS_NAME[fk]} tidak mengubah saldo buku, jadi tidak ada jurnal. Saldo tiap rekening diperbarui lewat Cocokkan saldo.`}</p>
      ) : (
        <>
          <div className="kbi-bk-row2">
            <DateField label="Tanggal" value={date} onChange={setDate} />
            <Money label={`Dikirim dari ${nameOf(from)}`} kas={fk} value={out} autoFocus onChange={setOut} />
          </div>
          <div className="kbi-bk-row2">
            <Money label={`Diterima di ${nameOf(to)}`} kas={tk} value={got} onChange={setGot} />
            <Money label="Biaya transfer (boleh kosong)" kas={fk} value={fee} onChange={setFee} />
          </div>
          <div className="kbi-bk-ratebar">
            <span className="kbi-sd-num">Kurs hari ini: 1 NT$ = Rp {rate.toFixed(2)}{used ? <> · dipakai Rp {used.toFixed(2)} <b data-tone={Math.abs(off) > 3 ? 'amber' : undefined}>({off >= 0 ? '+' : ''}{off.toFixed(1)}%)</b></> : ''}</span>
            <button type="button" className="kbi-sd-link" disabled={!o} onClick={fillRate}>Isi pakai kurs hari ini</button>
          </div>
          {Math.abs(off) > 3 && <p className="kbi-sd-note">Kurs yang dipakai beda lebih dari 3% dari kurs hari ini. Cek lagi jumlahnya.</p>}
          <label className="kbi-sd-field"><span className="kbi-sd-lab">Catatan</span><input className="kbi-sd-in" value={note} placeholder="Mis. tukar di Wise" onChange={(e) => setNote(e.target.value)} /></label>
          {o > 0 && g > 0 && (
            <Preview rows={[
              fk === 'ntd'
                ? { acc: `1102 Kas Rupiah (${rpText(rp)})`, d: ntdText(ntdC, true) }
                : { acc: '1101 Kas NTD', d: ntdText(ntdC, true) },
              ...(feeC ? [{ acc: '5500 Beban Lain-lain (biaya transfer)', d: ntdText(feeC, true) }] : []),
              fk === 'ntd'
                ? { acc: '1101 Kas NTD', c: ntdText(ntdC + feeC, true) }
                : { acc: `1102 Kas Rupiah (${rpText(rp + f)})`, c: ntdText(ntdC + feeC, true) },
            ]} />
          )}
        </>
      )}
    </Win>
  );
};

// ===== Revaluasi kurs =====
const STATE: Record<RevalMonth['state'], [string, string | undefined]> = {
  done: ['Sudah', 'green'], half: ['Perlu dicek', 'red'], todo: ['Belum', 'amber'], skip: ['Tidak perlu', undefined], wait: ['Akhir bulan', undefined], none: ['Tidak perlu', undefined],
};
export const KursWindow: React.FC<{
  months: RevalMonth[]; lines: CashLine[]; closed: string[]; rateFor: (ym: string) => Promise<number | null>;
  post: (ym: string, rate: number) => Done; removeReversal: (m: RevalMonth) => void; onClose: () => void;
}> = ({ months, lines, closed, rateFor, post, removeReversal, onClose }) => {
  const list = [...months].reverse().filter((m) => m.state !== 'none').slice(0, 12);
  const firstTodo = list.find((m) => m.state === 'todo' || m.state === 'half') || list[0];
  const [ym, setYm] = useState(firstTodo?.ym || '');
  const [rate, setRate] = useState('');
  const m = list.find((x) => x.ym === ym);
  React.useEffect(() => {
    let live = true;
    setRate('');
    if (ym) rateFor(ym).then((r) => { if (live && r) setRate(r.toFixed(2)); });
    return () => { live = false; };
  }, [ym, rateFor]);
  const r = num(rate);
  const calc = useMemo(() => (ym && r > 0 ? revalCalc(lines, ym, r) : null), [lines, ym, r]);
  const locked = !!m && (closed.includes(ym) || closed.includes(shiftYm(ym, 1)));
  const canPost = m?.state === 'todo' && !!calc?.diff && !locked;
  return (
    <Win
      title="Revaluasi kurs" sub="Nilai NT$ Kas Rupiah di akhir bulan disamakan dengan kurs akhir bulan. Jurnalnya dibalik otomatis tanggal 1 bulan berikutnya."
      className="kbi-bk-win--wide" button={m?.state === 'todo' ? 'Posting revaluasi' : undefined} disabled={!canPost}
      onSubmit={() => post(ym, r)} onClose={onClose}
    >
      <div className="kbi-bk-kurs">
        <ul className="kbi-bk-months" aria-label="Bulan">
          {list.map((x) => (
            <li key={x.ym}>
              <button type="button" aria-pressed={x.ym === ym} onClick={() => setYm(x.ym)}>
                <span>{monthName(x.ym)}</span>
                <b data-tone={STATE[x.state][1]}>{STATE[x.state][0]}</b>
              </button>
            </li>
          ))}
          {!list.length && <li className="kbi-bk-none">Belum ada transaksi Rupiah.</li>}
        </ul>
        <div className="kbi-bk-kurs__main">
          {m && <h3>{monthName(m.ym)}</h3>}
          {m?.state === 'done' && (
            <>
              <p>Sudah diposting{m.rate ? ` dengan kurs ${m.rate.toFixed(2)}` : ''}: {(m.amount || 0) >= 0 ? 'laba' : 'rugi'} kurs <b className="kbi-sd-num">{ntdText(Math.abs(m.amount || 0), true)}</b>.</p>
              <dl className="kbi-sd-facts">
                <div><dt>Jurnal</dt><dd className="kbi-sd-num">{m.adjust?.id}{m.reverse ? ` · pembalik ${m.reverse.id}` : ' · tanpa pembalik'}</dd></div>
              </dl>
            </>
          )}
          {m?.state === 'half' && (
            <>
              <div className="kbi-sd-note" data-tone="red"><p>Ada jurnal pembalik <b>{m.reverse?.id}</b> ({short(dateOf(m.reverse?.date))}, {ntdText(Math.abs(m.amount || 0), true)}) tapi jurnal penyesuaiannya tidak ada. Pembalik ini membuat nilai NT$ Kas Rupiah salah {ntdText(Math.abs(m.amount || 0), true)}.</p></div>
              <p>Hapus pembalik ini. Sesudah itu cukup posting revaluasi bulan terakhir yang belum; revaluasi selalu menyamakan seluruh saldo.</p>
              <div><button type="button" className="kbi-sd-btn kbi-sd-btn--danger" disabled={closed.includes(dateOf(m.reverse?.date).slice(0, 7))} onClick={() => removeReversal(m)}>Hapus jurnal pembalik</button></div>
              {closed.includes(dateOf(m.reverse?.date).slice(0, 7)) && <p className="kbi-sd-sub">Periodenya sudah ditutup, jadi tidak bisa dihapus dari sini.</p>}
            </>
          )}
          {m?.state === 'skip' && <p>Tidak perlu diposting: revaluasi bulan sesudahnya sudah menyamakan nilai NT$ Kas Rupiah.</p>}
          {m?.state === 'none' && <p>Belum ada uang Rupiah di bulan ini.</p>}
          {m?.state === 'wait' && <p>Revaluasi {monthName(m.ym)} bisa diposting mulai {short(monthEnd(m.ym))}.</p>}
          {m?.state === 'todo' && (
            <>
              <label className="kbi-sd-field kbi-bk-rate"><span className="kbi-sd-lab">Kurs akhir bulan (Rp per NT$)</span>
                <input className="kbi-sd-in kbi-sd-num" inputMode="decimal" autoFocus value={rate} placeholder="mis. 517.40" onChange={(e) => setRate(e.target.value.replace(/[^\d.]/g, ''))} />
              </label>
              {calc && (
                <dl className="kbi-bk-sum kbi-sd-num">
                  <div><dt>Saldo Rupiah, {short(monthEnd(ym))}</dt><dd>{rpText(calc.idr)}</dd></div>
                  <div><dt>Nilai NT$ di buku sekarang</dt><dd>{ntdText(calc.book, true)}</dd></div>
                  <div><dt>Nilai NT$ dengan kurs {r.toFixed(2)}</dt><dd>{ntdText(calc.target, true)}</dd></div>
                  <div className="is-total"><dt>{calc.diff >= 0 ? 'Laba kurs' : 'Rugi kurs'}</dt><dd data-tone={calc.diff >= 0 ? 'green' : 'red'}>{ntdText(Math.abs(calc.diff), true)}</dd></div>
                </dl>
              )}
              {calc && !!calc.diff && (
                <Preview note={`tanggal ${short(monthEnd(ym))}, dibalik ${short(`${shiftYm(ym, 1)}-01`)}`} rows={calc.diff > 0
                  ? [{ acc: '1102 Kas Rupiah', d: ntdText(calc.diff, true) }, { acc: '4210 Laba/Rugi Selisih Kurs', c: ntdText(calc.diff, true) }]
                  : [{ acc: '4210 Laba/Rugi Selisih Kurs', d: ntdText(-calc.diff, true) }, { acc: '1102 Kas Rupiah', c: ntdText(-calc.diff, true) }]} />
              )}
              {calc && !calc.diff && <p>Tidak ada selisih kurs.</p>}
              {locked && <p className="kbi-sd-note">Periode {monthName(ym)} atau bulan berikutnya sudah ditutup. Revaluasinya lewat Tutup Periode.</p>}
            </>
          )}
        </div>
      </div>
    </Win>
  );
};

// ===== Kelola rekening =====
export const BanksWindow: React.FC<{ banks: any[]; save: (v: BankValues) => Done; setActive: (b: any, on: boolean) => void; onClose: () => void }> = ({ banks, save, setActive, onClose }) => {
  const [edit, setEdit] = useState<BankValues | null>(null);
  const blank: BankValues = { name: '', number: '', holder: 'KangenBukuIndo', kas: 'ntd' };
  return (
    <Win
      title="Kelola rekening" sub="Rekening dikelompokkan per kas. Rekening yang tidak dipakai lagi dinonaktifkan, riwayatnya tetap ada."
      button={edit ? (edit.id ? 'Simpan perubahan' : 'Tambah rekening') : undefined} disabled={!edit?.name.trim()}
      onSubmit={async () => { if (!edit) return false; const ok = await save(edit); if (ok) setEdit(null); return false; }}
      onClose={onClose}
    >
      {(['ntd', 'idr'] as Kas[]).map((k) => (
        <section key={k} className="kbi-bk-banklist">
          <h3>{KAS_NAME[k]} <small className="kbi-sd-num">{KAS_CODE[k]}</small></h3>
          <ul>
            {banks.filter((b) => bankKas(b) === k).map((b) => (
              <li key={b.id} data-off={b.isActive === false || undefined}>
                <div><b>{b.bankName}</b><small>{[b.accountNumber !== '-' && b.accountNumber, b.accountHolder].filter(Boolean).join(' · ')}{b.isActive === false ? ' · nonaktif' : ''}</small></div>
                <button type="button" className="kbi-sd-btn" onClick={() => setEdit({ id: b.id, name: b.bankName || '', number: b.accountNumber === '-' ? '' : b.accountNumber || '', holder: b.accountHolder || '', kas: k })}>Ubah</button>
                <button type="button" className="kbi-sd-btn" onClick={() => setActive(b, b.isActive === false)}>{b.isActive === false ? 'Aktifkan' : 'Nonaktifkan'}</button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {edit ? (
        <div className="kbi-bk-bankform">
          <h3>{edit.id ? `Ubah ${edit.name || 'rekening'}` : 'Rekening baru'}</h3>
          <div className="kbi-bk-row2">
            <label className="kbi-sd-field"><span className="kbi-sd-lab">Nama rekening</span><input className="kbi-sd-in" autoFocus required value={edit.name} placeholder="mis. BCA, Line Bank" onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></label>
            <div className="kbi-sd-field"><span className="kbi-sd-lab">Masuk ke</span><KasTabs value={edit.kas} onPick={(kas) => setEdit({ ...edit, kas })} /></div>
          </div>
          <div className="kbi-bk-row2">
            <label className="kbi-sd-field"><span className="kbi-sd-lab">Nomor rekening</span><input className="kbi-sd-in" value={edit.number} placeholder="Boleh kosong" onChange={(e) => setEdit({ ...edit, number: e.target.value })} /></label>
            <label className="kbi-sd-field"><span className="kbi-sd-lab">Atas nama</span><input className="kbi-sd-in" value={edit.holder} onChange={(e) => setEdit({ ...edit, holder: e.target.value })} /></label>
          </div>
          <div><button type="button" className="kbi-sd-link" onClick={() => setEdit(null)}>Batal ubah</button></div>
        </div>
      ) : (
        <div><button type="button" className="kbi-sd-btn kbi-sd-btn--main" onClick={() => setEdit(blank)}>+ Tambah rekening</button></div>
      )}
    </Win>
  );
};

// ===== Riwayat cocokkan saldo =====
export const HistoryWindow: React.FC<{ rows: CheckRow[]; onClose: () => void }> = ({ rows, onClose }) => {
  const [kas, setKas] = useState<Kas | 'all'>('all');
  const shown = rows.filter((r) => kas === 'all' || r.kas === kas);
  return (
    <Win title="Riwayat cocokkan saldo" sub="Setiap kali saldo rekening dibandingkan dengan buku." className="kbi-bk-win--wide" onClose={onClose}>
      <div className="kbi-sd-seg" role="group" aria-label="Kas">
        {([['all', 'Semua'], ['ntd', 'Kas NTD'], ['idr', 'Kas Rupiah']] as [Kas | 'all', string][]).map(([k, t]) => <button key={k} type="button" aria-pressed={kas === k} onClick={() => setKas(k)}>{t}</button>)}
      </div>
      <table className="kbi-bk-table">
        <thead><tr><th>Tanggal</th><th>Kas</th><th>Rekening</th><th>Buku</th><th>Selisih</th><th>Oleh</th></tr></thead>
        <tbody>
          {shown.map((r) => (
            <tr key={r.id}>
              <td className="kbi-sd-num">{short(r.date)}</td>
              <td>{KAS_NAME[r.kas]}</td>
              <td className="kbi-sd-num">{moneyText(r.kas, r.total)}<small>{r.banks.map((b) => b.name).filter(Boolean).join(', ')}</small></td>
              <td className="kbi-sd-num">{moneyText(r.kas, r.book)}</td>
              <td className="kbi-sd-num" data-tone={r.diff ? 'amber' : 'green'}>{r.diff ? `${r.diff > 0 ? '+' : '-'}${moneyText(r.kas, Math.abs(r.diff))}` : 'Cocok'}{r.adjusted && <small>dijurnal {r.journalId || ''}</small>}{r.note && <small>{r.note}</small>}</td>
              <td>{r.by || '–'}</td>
            </tr>
          ))}
          {!shown.length && <tr><td colSpan={6} className="kbi-bk-none">Belum pernah dicocokkan.</td></tr>}
        </tbody>
      </table>
    </Win>
  );
};

// ===== Rincian transaksi =====
export const DetailPanel: React.FC<{ line: CashLine; onJournal?: () => void; onClose: () => void }> = ({ line, onJournal, onClose }) => {
  useModalEsc(true, onClose);
  const j = line.journal, v = line.kas === 'idr' ? line.idr : line.ntd;
  return createPortal(
    <div className="kbi-sd-theme kbi-bk-drawer" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <aside className="kbi-sd-panel" role="dialog" aria-modal="true" aria-label="Rincian transaksi">
        <div className="kbi-sd-panel__top"><span>Rincian transaksi</span><button type="button" className="kbi-sd-ghost kbi-sd-panel__close" aria-label="Tutup" onClick={onClose}><X size={18} /></button></div>
        <div>
          <h2>{line.title}</h2>
          <p className="kbi-sd-num"><b data-tone={v > 0 ? 'green' : 'red'}>{v > 0 ? '+' : '-'}{moneyText(line.kas, Math.abs(v))}</b> · {KAS_NAME[line.kas]}{line.kas === 'idr' && line.ntd ? ` (${ntdText(Math.abs(line.ntd), true)} di buku)` : ''}</p>
        </div>
        <dl className="kbi-sd-facts">
          <div><dt>Tanggal</dt><dd>{short(line.date)}</dd></div>
          <div><dt>Jenis</dt><dd>{KIND_LABEL[line.kind]}</dd></div>
          {line.ref && <div><dt>Referensi</dt><dd className="kbi-sd-num">{line.ref}</dd></div>}
          <div><dt>Jurnal</dt><dd className="kbi-sd-num">{line.journalId}</dd></div>
          {j?.fxRateUsed || j?.exchangeRate ? <div><dt>Kurs</dt><dd className="kbi-sd-num">1 NT$ = Rp {Number(j.fxRateUsed || j.exchangeRate).toFixed(2)}</dd></div> : null}
          {j?.createdBy && <div><dt>Dicatat oleh</dt><dd>{j.createdBy}</dd></div>}
        </dl>
        <div className="kbi-bk-jp">
          <p>Baris jurnal</p>
          <table>
            <thead><tr><th>Akun</th><th>Debit</th><th>Kredit</th></tr></thead>
            <tbody>
              {(j?.lines || []).map((l: any, i: number) => (
                <tr key={i}>
                  <td>{l.accountCode ? `${l.accountCode} ` : ''}{String(l.account || '').replace(/^\d{4}\s*/, '')}{(l.originalDebitIDR || l.originalCreditIDR) ? <small className="kbi-sd-num">{rpText(l.originalDebitIDR || l.originalCreditIDR)}</small> : null}</td>
                  <td className="kbi-sd-num">{l.debit ? ntdText(l.debit, true) : ''}</td>
                  <td className="kbi-sd-num">{l.credit ? ntdText(l.credit, true) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {onJournal && <div className="kbi-sd-panel__acts"><button type="button" className="kbi-sd-btn" onClick={onJournal}>Buka di Jurnal Umum</button></div>}
      </aside>
    </div>,
    document.body
  );
};
