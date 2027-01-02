// Jendela Piutang Usaha: ubah nominal, samakan banyak sisa, terima bayar, terima banyak, piutang manual, tidak akan dibayar.
// Jendela hanya mengumpulkan isian; pencatatannya di PiutangTab lewat receivable-posting.ts.
import React, { useId, useState } from 'react';
import { X } from 'lucide-react';
import { toLocalDateStr } from '../../lib/date-utils';
import { formatInputWithCommas } from '../../lib/decimal-utils';
import {
  amt, checkState, dayText, discountAfter, leftOf, nominalProblem, ntd, pasteRows, readBulk, ROUNDING, SITE, toCents,
  type BulkLine, type BulkRow, type Entry, type Receivable,
} from '../../lib/receivables';
import type { Cash, ManualValues } from '../../lib/receivable-posting';
import { BigWindow } from '../sales/desktop/parts';

export interface SaveOptions { date: string; payDate?: string; cash?: Cash; fx?: number; note?: string }
/** true = tercatat, jendelanya ditutup */
export type Save = (list: { r: Receivable; entry: Entry }[], o: SaveOptions, done: string) => Promise<boolean>;
interface WindowProps { save: Save; onClose: () => void }

export const codes = (r: Receivable): string => [r.code, r.orderNo || r.fmResi].filter(Boolean).join(', ');
const CASH: Record<Cash, string> = { '1101': 'Cash NTD', '1102': 'Cash Rupiah' };

/** Kerangka jendela: judul, isi, dan tombol simpan yang terkunci selama menyimpan */
const Win: React.FC<{
  title: string; sub: React.ReactNode; className?: string; button: string; disabled?: boolean; total?: React.ReactNode;
  onPaste?: (e: React.ClipboardEvent) => void; onSubmit: () => Promise<boolean>; onClose: () => void; children: React.ReactNode;
}> = ({ title, sub, className = '', button, disabled, total, onPaste, onSubmit, onClose, children }) => {
  const id = useId();
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || disabled) return;
    setBusy(true);
    if (await onSubmit()) onClose(); else setBusy(false);
  };
  return (
    <BigWindow className={`kbi-po-win kbi-ar-win ${className}`} labelledBy={id} busy={busy} onPaste={onPaste} onClose={onClose}>
      <form onSubmit={submit}>
        <header className="kbi-po-win__head">
          <div><h2 id={id}>{title}</h2><p>{sub}</p></div>
          <button type="button" className="kbi-sd-ghost kbi-sd-form__x" aria-label="Tutup" disabled={busy} onClick={onClose}><X size={18} /></button>
        </header>
        <fieldset className="kbi-ar-set" disabled={busy}><div className="kbi-po-win__body">{children}</div></fieldset>
        <footer className="kbi-po-win__foot">
          {total && <div className="kbi-ar-total">{total}</div>}
          <button type="button" className="kbi-sd-btn" disabled={busy} onClick={onClose}>Batal</button>
          <button type="submit" className="kbi-sd-btn kbi-sd-btn--solid" disabled={busy || disabled}>{busy ? 'Menyimpan…' : button}</button>
        </footer>
      </form>
    </BigWindow>
  );
};

const Amount: React.FC<{ label: string; unit?: string; value: string; bad?: boolean; note?: React.ReactNode; onChange: (v: string) => void }> = ({ label, unit = 'NT$', value, bad, note, onChange }) => (
  <label className="kbi-sd-field"><span className="kbi-sd-lab">{label}</span>
    <span className="kbi-ar-amount kbi-sd-num" data-bad={bad || undefined}>
      <span>{unit}</span>
      <input inputMode="decimal" autoFocus aria-invalid={bad || undefined} value={value} onFocus={(e) => e.target.select()} onChange={(e) => onChange(formatInputWithCommas(e.target.value.replace(/-/g, '')))} />
      {note}
    </span>
  </label>
);

const DateField: React.FC<{ label: string; value: string; onChange: (v: string) => void }> = ({ label, value, onChange }) => (
  <label className="kbi-sd-field"><span className="kbi-sd-lab">{label}</span><input type="date" required className="kbi-sd-in" value={value} max={toLocalDateStr()} onChange={(e) => onChange(e.target.value)} /></label>
);
const NoteField: React.FC<{ value: string; placeholder?: string; onChange: (v: string) => void }> = ({ value, placeholder = 'Boleh kosong', onChange }) => (
  <label className="kbi-sd-field"><span className="kbi-sd-lab">Catatan</span><input className="kbi-sd-in" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} /></label>
);
const Pills = <T extends string | number>({ label, value, options, onPick }: { label: string; value: T; options: [T, string][]; onPick: (v: T) => void }) => (
  <div className="kbi-sd-field"><span className="kbi-sd-lab">{label}</span>
    <div className="kbi-sd-picks" role="group" aria-label={label}>{options.map(([k, t]) => <button key={k} type="button" aria-pressed={value === k} onClick={() => onPick(k)}>{t}</button>)}</div>
  </div>
);

type JurLine = ['D' | 'K', string, number];
const PIUTANG = '1110 Piutang Usaha';
/** Selisih nominal: turun = diskon bertambah, pendapatan berkurang */
const nominalLines = (cut: number): JurLine[] => (cut > 0 ? [['D', '4100 Revenue', cut], ['K', PIUTANG, cut]] : cut < 0 ? [['D', PIUTANG, -cut], ['K', '4100 Revenue', -cut]] : []);
const payLines = (cents: number, cash: Cash): JurLine[] => (cents > 0 ? [['D', cash === '1101' ? '1101 Cash: NTD' : '1102 Cash: Rupiah', cents], ['K', PIUTANG, cents]] : []);
const offLines = (cents: number): JurLine[] => (cents > 0 ? [['D', '5510 Beban Piutang Tak Tertagih', cents], ['K', PIUTANG, cents]] : []);
const Journal: React.FC<{ lines: JurLine[] }> = ({ lines }) => (lines.length ? (
  <details className="kbi-ar-jur">
    <summary>Lihat jurnal yang dibuat</summary>
    <ul>{lines.map(([side, name, n], i) => <li key={i} data-side={side}><span>{side === 'D' ? 'Debit' : 'Kredit'} {name}</span><span className="kbi-sd-num">{amt(n)}</span></li>)}</ul>
  </details>
) : null);

// Baris dan kolom dari div: di HP aplikasi mengubah setiap <table> jadi kartu bertumpuk (mobile-presentation.ts)
const Rows: React.FC<{ label: string; className: string; head: string[]; children: React.ReactNode }> = ({ label, className, head, children }) => (
  <div className={className} role="table" aria-label={label}>
    <div role="row">{head.map((h) => <span key={h} role="columnheader">{h}</span>)}</div>
    {children}
  </div>
);

const Compare: React.FC<{ rows: [string, number, number, boolean?][] }> = ({ rows }) => (
  <Rows label="Perubahan di Sales Order" className="kbi-ar-cmp" head={['Sales Order ikut berubah', 'Sekarang', 'Jadi']}>
    {rows.map(([k, a, b, strong]) => <div key={k} role="row" className={strong ? 'is-strong' : undefined} data-changed={a !== b || undefined}><span role="rowheader">{k}</span><span role="cell" className="kbi-sd-num">{amt(a)}</span><span role="cell" className="kbi-sd-num">{amt(b)}</span></div>)}
  </Rows>
);

// ===== Ubah nominal =====

export const NominalWindow: React.FC<WindowProps & { r: Receivable; to?: number; /** Dibuka dari Terima bayar: uangnya memang sudah masuk */ paid?: boolean }> = ({ r, to: first, paid, save, onClose }) => {
  const p = r.platformPayment, done = r.paid + r.off, today = toLocalDateStr();
  // Uang platform yang belum tercatat bisa langsung dicatat masuk dengan tanggal cairnya
  const fresh = p && checkState(r) === 'diff' && p.paidDate ? p : undefined;
  const [text, setText] = useState(amt(first ?? fresh?.amount ?? r.total));
  const [pay, setPay] = useState(!!fresh || !!paid);
  const [date, setDate] = useState(today);
  const [note, setNote] = useState('');
  const to = toCents(text), cut = r.total - to, error = text ? nominalProblem(r, to) : 'Isi jumlah yang masuk ke rekening.', ok = !error && cut !== 0;
  const left = Math.max(0, to - done), discount = discountAfter(r, to), willPay = pay && left > ROUNDING;
  const quick = new Map<number, string>();
  if (p) quick.set(p.amount, `Sesuai ${SITE[p.platform]}, ${amt(p.amount)}`);
  // DP dibayar pembeli, sisanya cair lewat platform
  if (fresh && r.paid > 0 && fresh.amount + r.paid <= r.subtotal) quick.set(fresh.amount + r.paid, `${SITE[fresh.platform]} ditambah yang sudah masuk, ${amt(fresh.amount + r.paid)}`);
  if (r.paid > 0 && !quick.has(done)) quick.set(done, `Sesuai yang sudah masuk, ${amt(done)}`);
  if (!quick.has(r.total)) quick.set(r.total, `Nominal sekarang, ${amt(r.total)}`);
  const rows = ([
    ['Harga buku', r.subtotal, r.subtotal], ['Diskon', -r.discount, ok ? -discount : -r.discount], ['Biaya platform', -r.fee, -r.fee], ['Sudah ditransfer di muka', -r.dp, -r.dp],
    ['Masuk ke rekening', r.total, ok ? to : r.total, true], ['Sudah diterima', r.paid, ok && willPay ? r.paid + left : r.paid], ['Sisa piutang', leftOf(r), ok ? (willPay ? 0 : left) : leftOf(r)],
  ] as [string, number, number, boolean?][]).filter(([k, a, b]) => !['Diskon', 'Biaya platform', 'Sudah ditransfer di muka'].includes(k) || a || b);
  return (
    <Win
      title="Ubah nominal piutang" sub={`${r.name}, ${codes(r)}`} onClose={onClose} disabled={!ok}
      button={!ok ? 'Ubah nominal' : willPay ? 'Ubah dan catat lunas' : `Ubah jadi ${ntd(to)}`}
      onSubmit={() => save([{ r, entry: { nominal: to, pay: willPay ? left : 0, expectTotal: r.total } }], { date, payDate: fresh?.paidDate || date, note }, `${r.code} jadi ${ntd(to)}${willPay || left <= ROUNDING ? ', lunas' : ''}. Sales Order ikut berubah.`)}
    >
      <div>
        <Amount label="Yang benar-benar masuk ke rekening" value={text} bad={!!error} onChange={setText} note={<em data-tone={cut && !error ? 'amber' : undefined}>{cut ? `${cut > 0 ? 'turun' : 'naik'} ${amt(Math.abs(cut))}` : 'belum berubah'}</em>} />
        {error && <p className="kbi-sd-err" role="alert">{error}</p>}
        <div className="kbi-ar-pills kbi-ar-quick">{[...quick].map(([n, t]) => <button key={n} type="button" aria-pressed={to === n} onClick={() => setText(amt(n))}>{t}</button>)}</div>
      </div>
      <Compare rows={rows} />
      {ok && <p className="kbi-sd-note" data-tone="ok">{cut > 0 ? `Selisih ${ntd(cut)} ditambahkan ke Diskon di Sales Order.` : `Selisih ${ntd(-cut)} mengurangi Diskon di Sales Order${discount < 0 ? '. Diskonnya jadi plus, artinya harga ditambah' : ''}.`}</p>}
      {ok && left > ROUNDING && (
        <label className="kbi-ar-tick" data-on={pay || undefined}>
          <input type="checkbox" checked={pay} onChange={(e) => setPay(e.target.checked)} />
          <span><b>Sekaligus catat lunas {ntd(left)}</b><span className="kbi-sd-sub">{fresh ? `Cair ${dayText(fresh.paidDate)} menurut ${SITE[fresh.platform]}` : `Uang masuk ${date === today ? 'hari ini' : dayText(date)}`}, masuk ke Cash NTD</span></span>
        </label>
      )}
      <div className="kbi-po-two"><DateField label="Tanggal koreksi" value={date} onChange={setDate} /><NoteField value={note} onChange={setNote} /></div>
      {ok && <Journal lines={[...nominalLines(cut), ...(willPay ? payLines(left, '1101') : [])]} />}
    </Win>
  );
};

/** Sisa order yang uangnya sudah masuk semua: nominalnya disamakan dengan yang masuk, selisihnya jadi diskon */
export const SettleWindow: React.FC<WindowProps & { list: Receivable[] }> = ({ list, save, onClose }) => {
  const [date, setDate] = useState(toLocalDateStr());
  const sum = list.reduce((n, r) => n + leftOf(r), 0);
  return (
    <Win
      title={`Samakan ${list.length} order Shopee`} sub="Nominal di Sales Order jadi sama dengan uang yang sudah masuk." button={`Samakan ${list.length} order`} disabled={!list.length} onClose={onClose}
      total={<><span className="kbi-sd-sub">Ditambahkan ke Diskon</span><b className="kbi-sd-num">{ntd(sum)}</b></>}
      onSubmit={() => save(list.map((r) => ({ r, entry: { nominal: r.paid + r.off, expectTotal: r.total } })), { date, note: 'Sisa disamakan dengan uang yang masuk' }, `${list.length} order Shopee lunas. ${ntd(sum)} ditambahkan ke Diskon Sales Order.`)}
    >
      {list.every((r) => checkState(r) === 'settled')
        ? <p className="kbi-sd-note" data-tone="ok">Sudah dicek: Shopee memang hanya membayar sebesar yang sudah masuk.</p>
        : <p className="kbi-sd-note">Pakai ini kalau Shopee memang sudah membayar semuanya. Kalau belum yakin, jalankan Cek pelunasan dulu.</p>}
      <Rows label="Order yang disamakan" className="kbi-ar-list" head={['Pembeli', 'Nominal', 'Jadi', 'Ke diskon']}>
        {list.map((r) => <div key={r.id} role="row"><span role="rowheader"><b>{r.name}</b><span className="kbi-sd-sub kbi-sd-num">{codes(r)}</span></span>{[r.total, r.paid + r.off, leftOf(r)].map((n, i) => <span key={i} role="cell" className="kbi-sd-num">{amt(n)}</span>)}</div>)}
      </Rows>
      <div className="kbi-po-two"><DateField label="Tanggal koreksi" value={date} onChange={setDate} /></div>
      <Journal lines={nominalLines(sum)} />
    </Win>
  );
};

// ===== Uang masuk =====

const CashFields: React.FC<{ cash: Cash; setCash: (c: Cash) => void; fx: string; setFx: (v: string) => void; cents: number }> = ({ cash, setCash, fx, setFx, cents }) => (
  <>
    <Pills label="Masuk ke" value={cash} options={Object.entries(CASH) as [Cash, string][]} onPick={setCash} />
    {cash === '1102' && (
      <label className="kbi-sd-field"><span className="kbi-sd-lab">Kurs, Rp per NT$</span>
        <input className="kbi-sd-in kbi-sd-num" inputMode="decimal" value={fx} aria-invalid={!toCents(fx) || undefined} onChange={(e) => setFx(formatInputWithCommas(e.target.value))} />
        {cents > 0 && toCents(fx) > 0 && <span className="kbi-sd-sub">Rp {Math.round((cents * toCents(fx)) / 10000).toLocaleString('en-US')}</span>}
      </label>
    )}
  </>
);

type Rest = 'sisa' | 'nominal' | 'off';
export const PayWindow: React.FC<WindowProps & { r: Receivable; fx: number; canAdjust: boolean; onNominal: (to: number) => void }> = ({ r, fx: live, canAdjust, onNominal, save, onClose }) => {
  const left = leftOf(r);
  const [text, setText] = useState(amt(left));
  const [date, setDate] = useState(toLocalDateStr());
  const [cash, setCash] = useState<Cash>('1101');
  const [fx, setFx] = useState(String(live));
  const [rest, setRest] = useState<Rest>('sisa');
  const name = useId();
  const n = toCents(text), gap = left - n, over = -gap > ROUNDING, less = n > 0 && gap > ROUNDING, adjust = canAdjust && r.source === 'so';
  const ways: [Rest, string, string][] = [['sisa', 'Biarkan jadi sisa', 'Pembeli masih akan membayar'], ...(adjust ? [['nominal', 'Samakan nominal', 'Sisanya masuk ke Diskon di Sales Order'] as [Rest, string, string]] : []), ['off', 'Tidak akan dibayar', 'Dicatat sebagai kerugian']];
  const entry: Entry = { pay: n, ...(less && rest === 'off' ? { off: gap } : {}), ...(less && rest === 'nominal' ? { nominal: r.total - gap } : {}), expectTotal: r.total };
  return (
    <Win
      title="Terima bayar" sub={`${r.name}, ${codes(r)}`} onClose={onClose} disabled={!(n > 0) || over || (cash === '1102' && !toCents(fx))}
      button={less && rest === 'sisa' ? `Catat ${ntd(n)}` : 'Catat lunas'}
      onSubmit={() => save([{ r, entry }], { date, cash, fx: toCents(fx) / 100 }, `${ntd(n)} dari ${r.name} dicatat${less && rest === 'sisa' ? `, sisa ${ntd(gap)}` : ', lunas'}.`)}
    >
      <div>
        <Amount label="Uang yang masuk" value={text} bad={over} onChange={setText} note={<em>dari {amt(left)}</em>} />
        {over && <p className="kbi-sd-err" role="alert">Lebih {ntd(-gap)} dari sisa piutang.{adjust && <> <button type="button" className="kbi-sd-inline" onClick={() => onNominal(r.total - gap)}>Naikkan nominalnya</button></>}</p>}
      </div>
      {less && (
        <div>
          <h3>Kurang {ntd(gap)}. Sisanya diapakan?</h3>
          <div className="kbi-po-ways" role="radiogroup" aria-label="Sisanya diapakan">
            {ways.map(([k, t, s]) => <label key={k} data-on={rest === k || undefined}><input type="radio" name={name} checked={rest === k} onChange={() => setRest(k)} /><span><b>{t}</b><span className="kbi-sd-sub">{s}</span></span></label>)}
          </div>
        </div>
      )}
      <div className="kbi-po-two">
        <DateField label="Tanggal uang masuk" value={date} onChange={setDate} />
        <CashFields cash={cash} setCash={setCash} fx={fx} setFx={setFx} cents={n} />
      </div>
      {n > 0 && !over && <Journal lines={[...payLines(n, cash), ...(less && rest === 'off' ? offLines(gap) : less && rest === 'nominal' ? nominalLines(gap) : [])]} />}
    </Win>
  );
};

const BULK_TEXT: Record<Exclude<BulkLine['state'], ''>, (l: BulkLine) => [string, 'green' | 'amber' | 'red']> = {
  ok: () => ['Lunas', 'green'], less: (l) => [`Kurang ${amt(leftOf(l.r!) - l.cents)}`, 'amber'], over: (l) => [`Lebih ${amt(l.cents - leftOf(l.r!))}`, 'red'],
  zero: () => ['Isi uang masuk', 'red'], paid: () => ['Sudah lunas', 'red'], twice: () => ['Dobel', 'red'], none: () => ['Tidak ketemu', 'red'],
};
const EMPTY: BulkRow = { code: '', amount: '' };
const spare = (rows: BulkRow[]) => (rows.length < 6 || rows[rows.length - 1].code ? [...rows, ...Array(Math.max(1, 6 - rows.length)).fill(EMPTY)] : rows);

export const BulkWindow: React.FC<WindowProps & { all: Receivable[]; fx: number; canAdjust: boolean }> = ({ all, fx: live, canAdjust, save, onClose }) => {
  const [rows, setRows] = useState<BulkRow[]>(() => spare([]));
  const [date, setDate] = useState(toLocalDateStr());
  const [cash, setCash] = useState<Cash>('1101');
  const [fx, setFx] = useState(String(live));
  const [rest, setRest] = useState<'nominal' | 'sisa'>(canAdjust ? 'nominal' : 'sisa');
  const lines = readBulk(rows, all), good = lines.filter((l) => l.state === 'ok' || l.state === 'less'), bad = lines.filter((l) => l.state && !good.includes(l)).length;
  const sum = good.reduce((n, l) => n + l.cents, 0);
  const put = (i: number, patch: Partial<BulkRow>) => setRows(spare(rows.map((x, j) => (j === i ? { ...x, ...patch } : x))));
  const paste = (e: React.ClipboardEvent) => {
    const cells = pasteRows(e.clipboardData.getData('text'));
    if (cells.length < 2 && cells[0].length < 2) return; // satu sel: biarkan browser menempelnya
    e.preventDefault();
    const at = (e.target as HTMLElement).dataset, start = at.row ? Number(at.row) : Math.max(0, rows.findIndex((x) => !x.code)), second = at.col === '1';
    const next = [...rows];
    cells.forEach((c, k) => {
      const amount = (v: string) => formatInputWithCommas(v.replace(/[^\d.]/g, ''));
      next[start + k] = second ? { ...(next[start + k] || EMPTY), amount: amount(c[0]) } : { code: c[0], amount: c.length > 1 ? amount(c[1]) : next[start + k]?.amount || '' };
    });
    setRows(spare(next));
  };
  return (
    <Win
      title="Terima banyak" sub="Tempel dua kolom dari Excel: nomor order dan uang yang masuk." className="kbi-ar-win--wide" onPaste={paste} onClose={onClose}
      disabled={!good.length || (cash === '1102' && !toCents(fx))} button={good.length ? `Catat ${good.length} pembayaran` : 'Catat pembayaran'}
      total={<><span className="kbi-sd-sub">{good.length} siap dicatat{bad > 0 && `, ${bad} dilewati`}</span><b className="kbi-sd-num">{ntd(sum)}</b></>}
      onSubmit={() => save(good.map((l) => {
        const gap = leftOf(l.r!) - l.cents;
        return { r: l.r!, entry: { pay: l.cents, expectTotal: l.r!.total, ...(l.state === 'less' && rest === 'nominal' && l.r!.source === 'so' ? { nominal: l.r!.total - gap } : {}) } };
      }), { date, cash, fx: toCents(fx) / 100 }, `${good.length} pembayaran dicatat, ${ntd(sum)}.`)}
    >
      <div className="kbi-po-two">
        <DateField label="Tanggal uang masuk" value={date} onChange={setDate} />
        <CashFields cash={cash} setCash={setCash} fx={fx} setFx={setFx} cents={sum} />
      </div>
      {canAdjust && <Pills label="Kalau uangnya kurang dari tagihan" value={rest} options={[['nominal', 'Samakan nominal, selisih ke Diskon'], ['sisa', 'Biarkan jadi sisa']]} onPick={setRest} />}
      <div className="kbi-ar-grid" role="table" aria-label="Daftar pembayaran">
        <div role="row"><span role="columnheader">Nomor order, kode SO, atau resi</span><span role="columnheader">Uang masuk</span><span role="columnheader">Pembeli</span><span role="columnheader">Sisa</span><span role="columnheader">Hasil</span><span /></div>
        {rows.map((row, i) => {
          const l = lines[i], [text, tone] = l.state ? BULK_TEXT[l.state](l) : ['', undefined];
          return (
            <div key={i} role="row" data-filled={!!row.code || undefined}>
              <input className="kbi-sd-in kbi-sd-num" aria-label={`Nomor order baris ${i + 1}`} data-row={i} data-col="0" value={row.code} onChange={(e) => put(i, { code: e.target.value })} />
              <input className="kbi-sd-in kbi-sd-num" aria-label={`Uang masuk baris ${i + 1}`} inputMode="decimal" data-row={i} data-col="1" value={row.amount} onChange={(e) => put(i, { amount: formatInputWithCommas(e.target.value.replace(/-/g, '')) })} />
              <span role="cell" className="kbi-sd-cut">{l.r?.name}</span>
              <span role="cell" className="kbi-sd-num">{l.r && amt(leftOf(l.r))}</span>
              <span role="cell" data-tone={tone}>{text}</span>
              {row.code || row.amount ? <button type="button" className="kbi-sd-ghost" aria-label={`Hapus baris ${i + 1}`} onClick={() => setRows(spare(rows.filter((_, j) => j !== i)))}><X size={16} /></button> : <span />}
            </div>
          );
        })}
      </div>
    </Win>
  );
};

// ===== Lainnya =====

const REASONS = ['Paket tidak diambil', 'Pembeli tidak bisa dihubungi', 'Lainnya'];
export const WriteOffWindow: React.FC<WindowProps & { r: Receivable; onNominal?: () => void }> = ({ r, onNominal, save, onClose }) => {
  const left = leftOf(r);
  const [text, setText] = useState(amt(left));
  const [date, setDate] = useState(toLocalDateStr());
  const [why, setWhy] = useState(REASONS[0]);
  const [note, setNote] = useState('');
  const n = toCents(text), over = n > left + ROUNDING;
  return (
    <Win
      title="Tidak akan dibayar" sub={`${r.name}, ${codes(r)}, sisa ${ntd(left)}`} button={n > 0 ? `Catat rugi ${ntd(n)}` : 'Catat rugi'} disabled={!(n > 0) || over} onClose={onClose}
      onSubmit={() => save([{ r, entry: { off: n, expectTotal: r.total } }], { date, note: why === 'Lainnya' ? note.trim() || why : [why, note.trim()].filter(Boolean).join(', ') }, `${ntd(n)} dari ${r.name} dicatat sebagai kerugian.`)}
    >
      <div>
        <Amount label="Yang tidak akan dibayar" value={text} bad={over} onChange={setText} />
        {over && <p className="kbi-sd-err" role="alert">Sisanya hanya {ntd(left)}.</p>}
      </div>
      <Pills label="Kenapa" value={why} options={REASONS.map((t) => [t, t])} onPick={setWhy} />
      <div className="kbi-po-two"><DateField label="Tanggal" value={date} onChange={setDate} /><NoteField value={note} onChange={setNote} /></div>
      {onNominal && <p className="kbi-sd-note"><span>Dipotong platform atau salah harga? Itu bukan kerugian.</span><button type="button" className="kbi-sd-link" onClick={onNominal}>Ubah nominal</button></p>}
      {n > 0 && !over && <Journal lines={offLines(n)} />}
    </Win>
  );
};

export const ManualWindow: React.FC<{ accounts: { code: string; name: string }[]; fx: number; onSave: (v: ManualValues) => Promise<boolean>; onClose: () => void }> = ({ accounts, fx: live, onSave, onClose }) => {
  const [name, setName] = useState('');
  const [text, setText] = useState('');
  const [currency, setCurrency] = useState<'NTD' | 'IDR'>('NTD');
  const [fx, setFx] = useState(String(live));
  const [code, setCode] = useState('1101');
  const [terms, setTerms] = useState<30 | 60 | 90>(30);
  const [date, setDate] = useState(toLocalDateStr());
  const [note, setNote] = useState('');
  const idr = currency === 'IDR', rate = toCents(fx) / 100, cents = idr ? (rate ? Math.round(toCents(text) / rate) : 0) : toCents(text);
  const account = accounts.find((a) => a.code === code);
  return (
    <Win
      title="Piutang manual" sub="Untuk uang yang dipinjam orang, atau tagihan di luar Sales Order." button={cents ? `Catat ${ntd(cents)}` : 'Catat piutang'} disabled={!name.trim() || !cents || !account} onClose={onClose}
      onSubmit={() => onSave({ name: name.trim(), amount: toCents(text) / 100, currency, fx: rate, account: account!, terms, date, note: note.trim() })}
    >
      <label className="kbi-sd-field"><span className="kbi-sd-lab">Siapa yang berutang</span><input className="kbi-sd-in" autoFocus required value={name} onChange={(e) => setName(e.target.value)} placeholder="Nama orang atau toko" /></label>
      <div className="kbi-po-two">
        <label className="kbi-sd-field"><span className="kbi-sd-lab">Jumlah</span><input className="kbi-sd-in kbi-sd-num" inputMode="decimal" required value={text} onChange={(e) => setText(formatInputWithCommas(e.target.value.replace(/-/g, '')))} placeholder="0" /></label>
        <Pills label="Mata uang" value={currency} options={[['NTD', 'NT$'], ['IDR', 'Rp']]} onPick={setCurrency} />
        {idr && <label className="kbi-sd-field"><span className="kbi-sd-lab">Kurs, Rp per NT$</span><input className="kbi-sd-in kbi-sd-num" inputMode="decimal" required value={fx} onChange={(e) => setFx(formatInputWithCommas(e.target.value))} />{cents > 0 && <span className="kbi-sd-sub">Jadi {ntd(cents)}</span>}</label>}
        <label className="kbi-sd-field"><span className="kbi-sd-lab">Uangnya dari akun</span>
          <select className="kbi-sd-in" required value={code} onChange={(e) => setCode(e.target.value)}>{!account && <option value={code}>Pilih akun</option>}{accounts.map((a) => <option key={a.code} value={a.code}>{a.code} {a.name}</option>)}</select>
        </label>
        <DateField label="Tanggal" value={date} onChange={setDate} />
      </div>
      <Pills label="Jatuh tempo" value={terms} options={[[30, '30 hari'], [60, '60 hari'], [90, '90 hari']]} onPick={setTerms} />
      <NoteField value={note} onChange={setNote} />
      {cents > 0 && account && <Journal lines={[['D', PIUTANG, cents], ['K', `${account.code} ${account.name}`, cents]]} />}
    </Win>
  );
};
