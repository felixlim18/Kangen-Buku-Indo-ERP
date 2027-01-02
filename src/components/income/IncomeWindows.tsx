// Jendela Penerimaan Transfer: terima transfer, terima banyak, kembalikan uang (atau pindah ke SO lain), hapus penerimaan.
// Dipakai di tab Penerimaan Transfer dan di Sales Orders. Hitungannya di lib/transfer-income.ts, penulisannya di lib/transfer-posting.ts.
import React, { useEffect, useId, useMemo, useState } from 'react';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { X } from 'lucide-react';
import { db } from '../../lib/firebase';
import { toLocalDateStr } from '../../lib/date-utils';
import { formatInputWithCommas } from '../../lib/decimal-utils';
import {
  agreedRp, cashName, dayText, fromJournal, isBalanced, leftOf, liveIns, ntd, num, PAY_REF, parseAmount, planReceive, readPaste, receiveLines, reverseLines,
  roundedRp, billRp, rupiah, statusText, type Cash, type Line, type Mode, type Payment, type TransferOrder,
} from '../../lib/transfer-income';
import { deletePayment, moveToOrder, receiveTransfers, refundOrder } from '../../lib/transfer-posting';
import { BigWindow } from '../sales/desktop/parts';
import '../sales/desktop/SalesDesktop.css';
import '../sales/desktop/OrderWindows.css';
import '../purchases/Purchases.css';
import '../receivables/Receivables.css';
import './Income.css';

/** Yang dibutuhkan semua jendela */
export interface IncomeEnv { rate: number; closed: string[]; uid: string }
/** Dipanggil sesudah tercatat, dengan kalimat untuk pesan di bawah layar */
type Done = (text: string) => void;

const yesterday = () => { const d = new Date(); d.setDate(d.getDate() - 1); return toLocalDateStr(d); };

/** Kerangka jendela: judul, isi, dan tombol simpan yang terkunci selama menyimpan. Galat tampil di dalam jendela. */
const Win: React.FC<{
  title: string; sub: React.ReactNode; className?: string; button: string; danger?: boolean; disabled?: boolean; total?: React.ReactNode; cancel?: string;
  onPaste?: (e: React.ClipboardEvent) => void; onSubmit: () => Promise<void>; onClose: () => void; children: React.ReactNode;
}> = ({ title, sub, className = '', button, danger, disabled, total, cancel = 'Batal', onPaste, onSubmit, onClose, children }) => {
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || disabled) return;
    setBusy(true); setError('');
    try { await onSubmit(); onClose(); } catch (err: any) { console.error(err); setError(err?.message || String(err)); setBusy(false); }
  };
  return (
    <BigWindow className={`kbi-po-win kbi-ar-win kbi-in-win ${className}`} labelledBy={id} busy={busy} onPaste={onPaste} onClose={onClose}>
      <form onSubmit={submit}>
        <header className="kbi-po-win__head">
          <div><h2 id={id}>{title}</h2><p className="kbi-sd-num">{sub}</p></div>
          <button type="button" className="kbi-sd-ghost kbi-sd-form__x" aria-label="Tutup" disabled={busy} onClick={onClose}><X size={18} /></button>
        </header>
        <fieldset className="kbi-ar-set" disabled={busy}>
          <div className="kbi-po-win__body">
            {children}
            {error && <p className="kbi-sd-err" role="alert">{error}</p>}
          </div>
        </fieldset>
        <footer className="kbi-po-win__foot">
          {total && <div className="kbi-ar-total">{total}</div>}
          <button type="button" className="kbi-sd-btn" disabled={busy} onClick={onClose}>{cancel}</button>
          <button type="submit" className={`kbi-sd-btn ${danger ? 'kbi-sd-btn--danger' : 'kbi-sd-btn--solid'}`} disabled={busy || disabled}>{busy ? 'Menyimpan…' : button}</button>
        </footer>
      </form>
    </BigWindow>
  );
};

const Jur: React.FC<{ lines: Line[]; title?: string; open?: boolean }> = ({ lines, title = 'Jurnal yang dibuat', open }) => !lines.length ? null : (
  <details className="kbi-ar-jur" open={open}>
    <summary>{title}</summary>
    <ul>{lines.map((l, i) => (
      <li key={i} data-side={l.debit ? 'D' : 'K'}>
        <span>{l.debit ? 'Debit' : 'Kredit'} {l.accountCode} {l.account}{l.originalCurrency === 'IDR' && (l.originalDebitIDR || l.originalCreditIDR) ? ` (${rupiah(l.originalDebitIDR || l.originalCreditIDR || 0)})` : ''}</span>
        <span className="kbi-sd-num">{num(l.debit || l.credit)}</span>
      </li>
    ))}</ul>
  </details>
);

const Picks = <T extends string>({ label, value, options, onPick }: { label: string; value: T; options: [T, string, string?, boolean?][]; onPick: (v: T) => void }) => {
  const name = useId();
  return (
    <div className="kbi-sd-field"><span className="kbi-sd-lab">{label}</span>
      <div className="kbi-po-ways" role="radiogroup" aria-label={label}>
        {options.map(([k, t, s, off]) => (
          <label key={k} data-on={value === k || undefined} data-off={off || undefined}>
            <input type="radio" name={name} checked={value === k} disabled={off} onChange={() => onPick(k)} />
            <span><b>{t}</b>{s && <span className="kbi-sd-sub kbi-sd-num">{s}</span>}</span>
          </label>
        ))}
      </div>
    </div>
  );
};

const DateField: React.FC<{ label: string; value: string; onChange: (v: string) => void; quick?: boolean }> = ({ label, value, onChange, quick }) => (
  <div className="kbi-sd-field"><label><span className="kbi-sd-lab">{label}</span><input type="date" required className="kbi-sd-in" value={value} max={toLocalDateStr()} onChange={(e) => onChange(e.target.value)} /></label>
    {quick && <div className="kbi-ar-pills kbi-ar-quick">{[[toLocalDateStr(), 'Hari ini'], [yesterday(), 'Kemarin']].map(([d, t]) => <button key={t} type="button" aria-pressed={value === d} onClick={() => onChange(d)}>{t}</button>)}</div>}
  </div>
);

const afterText = (t: TransferOrder, leftAfter: number) => {
  // Hanya order Pending (bukan draft) yang ada di grup Menunggu transfer; order lain cukup disebut kurangnya
  if (leftAfter > 0) return `Masih kurang ${ntd(leftAfter)}.${t.status === 'draft' && !t.unconfirmed ? ' Order tetap di Menunggu transfer sampai lunas.' : ''}`;
  const ok = t.dp ? `Transfernya lunas, sisa ${ntd(t.cod)} dibayar COD.` : 'Order lunas.';
  if (t.status === 'draft' && t.unconfirmed) return `${ok} Masih draft, perlu dikonfirmasi.`;
  if (t.status === 'draft' || t.status === 'confirmed') return `${ok} Kalau stoknya ada, order pindah ke Siap dikemas.`;
  return ok;
};

// ===== Terima transfer =====
export const ReceiveWindow: React.FC<{ t: TransferOrder; env: IncomeEnv; cash?: Cash; onDone: Done; onClose: () => void; after?: (leftAfter: number) => string | undefined }> = ({ t, env, cash: cash0, onDone, onClose, after }) => {
  const agreed = agreedRp(t), first: Cash = cash0 || (agreed ? '1102' : '1101');
  const left = leftOf(t);
  const [cash, setCash] = useState<Cash>(first);
  const fill = (c: Cash) => (c === '1102' ? (agreed || roundedRp(left, env.rate)).toLocaleString('en-US') : num(left));
  const [text, setText] = useState(() => fill(first));
  const [mode, setMode] = useState<Mode>('tagih');
  const [date, setDate] = useState(toLocalDateStr());
  const [note, setNote] = useState('');
  const idr = cash === '1102', value = parseAmount(text);
  const plan = planReceive({ left, cash, value, rate: env.rate, mode, agreed });
  const lines = plan.cashCents > 0 ? receiveLines(plan, cash) : [];
  const pick = (c: Cash) => { setCash(c); setText(fill(c)); setMode('tagih'); };
  const badge = plan.kind === 'empty' ? '' : plan.kind === 'pas' || plan.kind === 'bulat' ? 'Lunas' : plan.kind === 'kurang' ? `Kurang ${num(left - plan.cashCents)}` : `Lebih ${num(plan.cashCents - left)}`;
  const bill = billRp(left, env.rate);
  const why = agreed && plan.rp === agreed ? 'karena pembulatan dan perubahan kurs' : 'karena pembulatan', lunas = t.dp ? 'Transfer di mukanya' : 'Order';
  const info = plan.kind === 'bulat' && plan.gap
    ? (plan.gap > 0
      ? `Kurang ${rupiah(bill - plan.rp)} (${ntd(plan.gap)}) ${why}, otomatis dicatat ke Beban Lain-lain (5500). ${lunas} dianggap lunas.`
      : `Lebih ${rupiah(plan.rp - bill)} (${ntd(-plan.gap)}) ${why}, dicatat ke Beban Lain-lain (5500) sebagai pengurang. ${lunas} lunas.`)
    : plan.kind === 'lebih' ? `Lebihnya ${ntd(-plan.gap)} dicatat ke Beban Lain-lain (5500) sebagai pengurang. ${lunas} lunas.${t.dp ? ' Kalau kelebihannya mau memotong COD, ubah dulu jumlah transfernya di Edit order.' : ''}`
    : plan.kind === 'pas' && idr && plan.gap ? `Selisih sen ${num(Math.abs(plan.gap))} dicatat ke Beban Lain-lain (5500).` : '';
  return (
    <Win
      title="Terima transfer" button={plan.cashCents > 0 ? `Terima ${idr ? rupiah(plan.rp) : ntd(plan.cashCents)}` : 'Terima transfer'} disabled={!(plan.cashCents > 0)}
      sub={`${t.name}, ${t.code}, ${t.dp ? 'transfer di muka' : 'sisa'} ${ntd(left)}${t.paid ? ` (sudah masuk ${num(t.paid)})` : ''}${t.dp ? `, COD ${ntd(t.cod)}` : ''}`}
      onClose={onClose}
      onSubmit={async () => {
        const [jid] = await receiveTransfers([{ t, plan }], { date, cash, rate: env.rate, note, closedPeriods: env.closed });
        onDone(`${t.name}: ${idr ? rupiah(plan.rp) : ntd(plan.cashCents)} diterima (${jid}). ${after?.(plan.leftAfter) ?? afterText(t, plan.leftAfter)}`);
      }}
    >
      <Picks label="Masuk ke" value={cash} onPick={pick} options={[['1101', 'Cash NTD', 'Rekening Taiwan, NT$'], ['1102', 'Cash Rupiah', 'Rekening Indonesia, Rp']]} />
      <div className="kbi-sd-field">
        <label className="kbi-sd-field"><span className="kbi-sd-lab">Uang yang masuk</span>
          <span className="kbi-ar-amount kbi-sd-num">
            <span>{idr ? 'Rp' : 'NT$'}</span>
            <input inputMode="decimal" autoFocus value={text} onFocus={(e) => e.target.select()} onChange={(e) => setText(formatInputWithCommas(e.target.value.replace(/-/g, '')))} />
            {badge && <em data-tone={plan.kind === 'kurang' ? 'amber' : plan.kind === 'lebih' ? 'brand' : 'green'}>{badge}</em>}
          </span>
        </label>
        <div className="kbi-ar-pills kbi-ar-quick">
          <button type="button" aria-pressed={text === fill(cash)} onClick={() => setText(fill(cash))}>{idr ? `${agreed ? 'Sesuai kesepakatan' : 'Dibulatkan'} ${rupiah(agreed || roundedRp(left, env.rate))}` : `Pas ${ntd(left)}`}</button>
          {idr && <span className="kbi-sd-sub kbi-sd-num">Kurs hari ini Rp {env.rate.toLocaleString('en-US')} per NT$ 1 · {ntd(left)} = {rupiah(bill)}{agreed ? '' : ', dibulatkan ke bawah per Rp 5.000'}</span>}
        </div>
      </div>
      {plan.needMode && (
        <Picks label={`Uangnya kurang ${ntd(left - plan.cashCents)}. Sisanya:`} value={mode} onPick={setMode} options={[
          ['tagih', 'Masih ditagih', `Sisa ${ntd(left - plan.cashCents)} tetap ditagih. Order tetap tertahan.`],
          ['beban', 'Anggap lunas', `Kurangnya ${ntd(left - plan.cashCents)} dicatat ke Beban Lain-lain (5500).`],
        ]} />
      )}
      {info && <p className="kbi-sd-note kbi-sd-num">{info}</p>}
      <div className="kbi-po-two">
        <DateField label="Tanggal uang masuk" value={date} onChange={setDate} quick />
        <label className="kbi-sd-field"><span className="kbi-sd-lab">Catatan</span><input className="kbi-sd-in" value={note} placeholder="Mis. 5 digit akhir rekening pengirim" onChange={(e) => setNote(e.target.value)} /></label>
      </div>
      {plan.cashCents > 0 && <div className="kbi-in-after"><b>Sesudah ini</b><span>{afterText(t, plan.leftAfter)}</span></div>}
      <Jur lines={lines} />
    </Win>
  );
};

// ===== Terima banyak =====
type Row = { t: TransferOrder; on: boolean; text: string };
export const BulkWindow: React.FC<{ owing: TransferOrder[]; env: IncomeEnv; onDone: Done; onClose: () => void }> = ({ owing, env, onDone, onClose }) => {
  const list = useMemo(() => [...owing].sort((a, b) => a.orderMs - b.orderMs), [owing]);
  const [cash, setCash] = useState<Cash>('1101');
  const [date, setDate] = useState(toLocalDateStr());
  const [sel, setSel] = useState<Record<string, boolean>>({});
  const [vals, setVals] = useState<Record<string, string>>({});
  const [paste, setPaste] = useState(false);
  const [pasted, setPasted] = useState('');
  const [found, setFound] = useState('');
  const [q, setQ] = useState('');
  const idr = cash === '1102';
  const fill = (t: TransferOrder) => (idr ? (agreedRp(t) || roundedRp(leftOf(t), env.rate)).toLocaleString('en-US') : num(leftOf(t)));
  const rows: Row[] = list.map((t) => ({ t, on: !!sel[t.id], text: vals[t.id] ?? fill(t) }));
  const plans = rows.map((r) => ({ r, plan: planReceive({ left: leftOf(r.t), cash, value: parseAmount(r.text), rate: env.rate, mode: 'tagih', agreed: agreedRp(r.t) }) }));
  const good = plans.filter(({ r, plan }) => r.on && plan.cashCents > 0 && plan.kind !== 'lebih');
  const sum = good.reduce((a, { plan }) => a + (idr ? plan.rp : plan.cashCents), 0);
  const match = (text: string) => {
    const { hits, missing } = readPaste(text, list);
    setSel((s) => ({ ...s, ...Object.fromEntries(hits.map((h) => [h.id, true])) }));
    setVals((v) => ({ ...v, ...Object.fromEntries(hits.filter((h) => h.value).map((h) => [h.id, formatInputWithCommas(h.value.replace(/[^\d.,]/g, ''))])) }));
    setFound(`${hits.length} order dicentang${missing.length ? `, tidak ketemu: ${missing.join(', ')}` : ''}`);
  };
  const shown = rows.filter((r) => !q || `${r.t.name} ${r.t.code}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <Win
      title="Terima banyak" className="kbi-ar-win--wide" button={`Terima ${good.length} transfer`} disabled={!good.length}
      sub="Centang order yang transfernya sudah masuk. Uang yang kurang tetap ditagih; yang lebih dilewati, terima satu per satu."
      total={<><span className="kbi-sd-sub">{good.length} order</span><b className="kbi-sd-num">{idr ? rupiah(sum) : ntd(sum)}</b></>}
      onPaste={(e) => { if (!(e.target instanceof HTMLTextAreaElement) && !(e.target instanceof HTMLInputElement)) { const s = e.clipboardData.getData('text'); setPaste(true); setPasted(s); match(s); } }}
      onClose={onClose}
      onSubmit={async () => {
        const ids = await receiveTransfers(good.map(({ r, plan }) => ({ t: r.t, plan })), { date, cash, rate: env.rate, closedPeriods: env.closed });
        onDone(`${ids.length} transfer diterima, ${idr ? rupiah(sum) : ntd(sum)}.`);
      }}
    >
      <div className="kbi-po-two">
        <DateField label="Tanggal uang masuk" value={date} onChange={setDate} quick />
        <div className="kbi-sd-field"><span className="kbi-sd-lab">Masuk ke</span>
          <div className="kbi-ar-pills" role="group" aria-label="Masuk ke">{(['1101', '1102'] as Cash[]).map((c) => <button key={c} type="button" aria-pressed={cash === c} onClick={() => { setCash(c); setVals({}); }}>{cashName(c)}</button>)}</div>
        </div>
      </div>
      <div className="kbi-in-bulkbar">
        <input className="kbi-sd-in" aria-label="Cari order" placeholder="Cari nama atau kode SO" value={q} onChange={(e) => setQ(e.target.value)} />
        <button type="button" className="kbi-sd-btn" onClick={() => setPaste(!paste)}>{paste ? 'Tutup tempel Excel' : 'Tempel dari Excel'}</button>
      </div>
      {paste && (
        <div className="kbi-sd-field">
          <textarea className="kbi-sd-in kbi-in-paste kbi-sd-num" rows={4} value={pasted} placeholder={'Dua kolom: kode SO dan uang masuk\nS261220003\t650'} onChange={(e) => setPasted(e.target.value)} />
          <div className="kbi-in-bulkbar"><button type="button" className="kbi-sd-btn" onClick={() => match(pasted)}>Cocokkan</button>{found && <span className="kbi-sd-sub">{found}</span>}</div>
        </div>
      )}
      <div className="kbi-in-bulk" role="table" aria-label="Order yang ditagih">
        <div role="row"><span role="columnheader" /><span role="columnheader">Pembeli</span><span role="columnheader">Sisa</span><span role="columnheader">{idr ? 'Uang masuk (Rp)' : 'Uang masuk (NT$)'}</span><span role="columnheader">Hasil</span></div>
        {shown.map((r) => {
          const plan = plans.find((x) => x.r.t.id === r.t.id)!.plan;
          const res = !r.on ? '' : !(plan.cashCents > 0) ? 'Isi uang masuk' : plan.kind === 'lebih' ? `Lebih ${num(plan.cashCents - leftOf(r.t))}, dilewati` : plan.kind === 'kurang' ? `Kurang ${num(leftOf(r.t) - plan.cashCents)}, masih ditagih` : plan.gap ? `Lunas, pembulatan ${num(-plan.gap)} ke 5500` : 'Lunas';
          const tone = !r.on ? undefined : plan.kind === 'lebih' || !(plan.cashCents > 0) ? 'red' : plan.kind === 'kurang' ? 'amber' : 'green';
          return (
            <div role="row" key={r.t.id} data-on={r.on || undefined}>
              <span role="cell"><input type="checkbox" aria-label={`Pilih ${r.t.name}`} checked={r.on} onChange={() => setSel({ ...sel, [r.t.id]: !r.on })} /></span>
              <span role="cell"><b className="kbi-sd-cut">{r.t.name}</b><span className="kbi-sd-sub kbi-sd-num kbi-sd-cut">{r.t.code} · {r.t.dp ? `transfer di muka, COD ${num(r.t.cod)}` : r.t.channel}</span></span>
              <span role="cell" className="kbi-sd-num">{ntd(leftOf(r.t))}</span>
              <span role="cell"><input className="kbi-sd-in kbi-sd-num" inputMode="decimal" aria-label={`Uang masuk ${r.t.name}`} disabled={!r.on} value={r.text} onChange={(e) => setVals({ ...vals, [r.t.id]: formatInputWithCommas(e.target.value.replace(/-/g, '')) })} /></span>
              <span role="cell" className="kbi-sd-num" data-tone={tone}>{res}</span>
            </div>
          );
        })}
        {!shown.length && <p className="kbi-sd-soft">Tidak ada order yang cocok.</p>}
      </div>
    </Win>
  );
};

// ===== Kembalikan uang / batalkan order =====
/** Penerimaan order ini dari jurnal; kalau `payments` sudah ada (tab Penerimaan Transfer) tidak membaca lagi */
const usePayments = (t: TransferOrder, given?: Payment[]) => {
  const [docs, setDocs] = useState<{ p: Payment; data: any }[] | null>(null);
  useEffect(() => {
    let live = true;
    getDocs(query(collection(db, 'journalEntries'), where('refId', '==', t.id), where('refType', '==', PAY_REF)))
      .then((s) => live && setDocs(s.docs.map((d) => ({ p: fromJournal(d.id, d.data())!, data: d.data() })).filter((x) => x.p)))
      .catch((err) => { console.error(err); if (live) setDocs([]); });
    return () => { live = false; };
  }, [t.id, given?.length]);
  return docs;
};

const NOTES = ['Pembeli batal beli', 'Buku tidak tersedia', 'Pembeli ganti buku'];
export const RefundWindow: React.FC<{
  t: TransferOrder; env: IncomeEnv; others: TransferOrder[]; fromSales?: boolean; how?: 'balik' | 'pindah'; onDone: Done; onClose: () => void;
}> = ({ t, env, others, fromSales, how: how0 = 'balik', onDone, onClose }) => {
  const docs = usePayments(t);
  const ins = docs ? liveIns(docs.map((d) => d.p)) : [];
  const insData = docs ? docs.filter((d) => ins.includes(d.p)).map((d) => d.data) : [];
  const key = (o: TransferOrder) => [o.name.trim().toLowerCase(), String((o.order as any).phoneNumber || '').replace(/\D/g, '')];
  const [myName, myPhone] = key(t);
  const targets = others.filter((o) => o.id !== t.id && ['draft', 'confirmed', 'packed'].includes(o.status) && leftOf(o) > 0 && (() => { const [n, p] = key(o); return n === myName || (!!p && p === myPhone); })());
  const returned = t.status === 'returned';
  const canMove = !returned && !!targets.length;
  const [how, setHow] = useState<'balik' | 'pindah'>(canMove ? how0 : 'balik');
  const [to, setTo] = useState(targets[0]?.id || '');
  const [date, setDate] = useState(toLocalDateStr());
  const [note, setNote] = useState('');
  const target = targets.find((o) => o.id === to);
  const sum = ins.reduce((a, p) => a + p.credited, 0);
  const byCash = (['1101', '1102'] as Cash[]).map((c) => ({ c, list: ins.filter((p) => p.cash === c) })).filter((x) => x.list.length);
  const accText = byCash.map(({ c, list }) => `${cashName(c)}${c === '1102' ? ` (${rupiah(list.reduce((a, p) => a + p.rp, 0))})` : ''}`).join(' dan ');
  // Uang yang benar-benar keluar, dalam mata uang kasnya: Rp untuk Cash Rupiah
  const outText = byCash.map(({ c, list }) => (c === '1102' ? rupiah(list.reduce((a, p) => a + p.rp, 0)) : ntd(list.reduce((a, p) => a + p.cashCents, 0)))).join(' + ');
  const lines = byCash.flatMap(({ c }) => reverseLines(insData.filter((d) => fromJournal('', d)!.cash === c)));
  const over = how === 'pindah' && !!target && sum > leftOf(target) + 10;
  const shipped = t.status === 'shipped';
  const after = [
    returned ? 'SO tetap Return. Bukunya diurus lewat Sudah diambil di Sales Orders.' : `SO ${t.code} dibatalkan${t.status === 'packed' ? ', bukunya kembali ke stok' : ''}.`,
    !returned && t.order.websiteOrder ? `Pesanan website #${t.order.websiteOrder.number} ikut batal dan pembeli menerima email.` : '',
    how === 'balik' ? `Uang ${outText} tercatat keluar ${dayText(date)}.` : target ? `SO ${target.code} jadi sudah dibayar ${ntd(target.paid + sum)}, sisa ${ntd(Math.max(0, leftOf(target) - sum))}.` : '',
  ].filter(Boolean);
  return (
    <Win
      title={fromSales ? 'Batalkan order' : 'Kembalikan uang'} danger cancel="Kembali"
      sub={`${t.name}, ${t.code}, sudah masuk ${ntd(t.paid)} · ${statusText(t)}`}
      button={how === 'balik' ? `Kembalikan ${outText}${returned ? '' : ' dan batalkan SO'}` : 'Pindahkan dan batalkan SO'}
      disabled={shipped || !docs || !ins.length || !note.trim() || (how === 'pindah' && (!target || over))}
      onClose={onClose}
      onSubmit={async () => {
        if (how === 'balik') {
          await refundOrder(t, { date, note, closedPeriods: env.closed, uid: env.uid });
          onDone(`${t.code}${returned ? '' : ' dibatalkan'}. ${outText} dicatat dikembalikan ke ${t.name}.`);
        } else {
          await moveToOrder(t, target!, { note, uid: env.uid });
          onDone(`${t.code} dibatalkan. Uangnya ${ntd(sum)} pindah ke ${target!.code}.`);
        }
      }}
    >
      {shipped && <p className="kbi-sd-err" role="alert">Order ini sudah dikirim. Proses Return dulu di Sales Orders; setelah barangnya kembali, uangnya bisa dikembalikan.</p>}
      {fromSales && !shipped && <p className="kbi-sd-note">Order ini sudah dibayar. Uangnya mau diapakan?</p>}
      {!docs ? <p className="kbi-sd-soft" role="status">Memuat uang masuk…</p> : !ins.length ? (
        <p className="kbi-sd-err" role="alert">Uang masuk order ini tidak ditemukan di jurnal (order mencatat {ntd(t.paid)}). Cek dulu di Jurnal Umum.</p>
      ) : (
        <>
          <Picks label="Uang yang sudah masuk" value={how} onPick={setHow} options={[
            ['balik', 'Kembalikan ke pembeli', `Dicatat sebagai uang keluar dari ${accText}.`],
            ['pindah', 'Pindah ke SO lain', returned ? 'Order Return tidak bisa dipindah.' : targets.length ? 'Pembeli ganti order. Uangnya tetap di kas.' : `Belum ada SO lain atas nama ${t.name}.`, !canMove],
          ]} />
          {how === 'balik' && (
            <>
              <div className="kbi-ar-rows">{ins.map((p) => <div key={p.journalId}><span>Masuk {dayText(p.date)} ke {cashName(p.cash)}</span><span className="kbi-sd-num">{p.cash === '1102' ? rupiah(p.rp) : ntd(p.cashCents)}</span></div>)}</div>
              <DateField label="Tanggal uang dikembalikan" value={date} onChange={setDate} />
            </>
          )}
          {how === 'pindah' && (
            <Picks label={`Pindah ke SO milik ${t.name}`} value={to} onPick={setTo} options={targets.map((o) => [o.id, `${o.code} · ${o.dp ? 'transfer di muka' : 'tagihan'} ${ntd(o.total)}`, `${o.books.join(', ')} · sisa ${ntd(leftOf(o))}`] as [string, string, string])} />
          )}
          {over && <p className="kbi-sd-err" role="alert">Uangnya lebih besar dari sisa tagihan SO tujuan. Tambah bukunya dulu di SO itu, atau kembalikan uangnya.</p>}
          <div className="kbi-sd-field">
            <label className="kbi-sd-field"><span className="kbi-sd-lab">Catatan pembatalan</span><input className="kbi-sd-in" required value={note} placeholder="Wajib diisi, mis. pembeli batal beli" onChange={(e) => setNote(e.target.value)} /></label>
            <div className="kbi-ar-pills kbi-ar-quick">{NOTES.map((n) => <button key={n} type="button" aria-pressed={note === n} onClick={() => setNote(n)}>{n}</button>)}</div>
          </div>
          <div className="kbi-in-after"><b>Sesudah ini</b>{after.map((a) => <span key={a}>{a}</span>)}</div>
          {how === 'balik' ? <Jur lines={isBalanced(lines) ? lines : []} /> : (
            <details className="kbi-ar-jur"><summary>Tanpa uang keluar</summary><ul>{ins.map((p) => <li key={p.journalId}><span>{p.journalId} pindah ke {target?.code || '…'}</span><span className="kbi-sd-num">{ntd(p.credited)}</span></li>)}</ul></details>
          )}
        </>
      )}
    </Win>
  );
};

// ===== Hapus penerimaan (salah catat) =====
export const DeleteWindow: React.FC<{ t: TransferOrder; p: Payment; env: IncomeEnv; onDone: Done; onClose: () => void }> = ({ t, p, env, onDone, onClose }) => (
  <Win
    title="Hapus penerimaan" danger button="Hapus penerimaan" cancel="Kembali"
    sub={`${t.name}, ${t.code}, ${p.cash === '1102' ? rupiah(p.rp) : ntd(p.cashCents)} tercatat ${dayText(p.date)}`}
    onClose={onClose}
    onSubmit={async () => { await deletePayment(t, p.journalId, env.closed); onDone(`${t.name}: penerimaan ${p.journalId} dihapus.`); }}
  >
    <p>Hanya untuk <b>salah catat</b>: uangnya tidak pernah masuk, atau tercatat di order yang salah. Jurnal <span className="kbi-sd-num">{p.journalId}</span> dihapus dan SO <b>tidak</b> dibatalkan.</p>
    <p className="kbi-sd-note">Kalau uangnya memang masuk lalu dikembalikan ke pembeli, pakai Kembalikan uang supaya uang keluarnya tercatat.</p>
    <div className="kbi-ar-cmp" role="table" aria-label="Order ikut berubah">
      <div role="row"><span role="columnheader">Order ikut berubah</span><span role="columnheader">Sekarang</span><span role="columnheader">Jadi</span></div>
      {[['Sudah diterima', t.paid, Math.max(0, t.paid - p.credited)], ['Sisa tagihan', leftOf(t), Math.max(0, t.total - Math.max(0, t.paid - p.credited))]].map(([k, a, b]) => (
        <div role="row" key={k as string} data-changed={a !== b || undefined}><span role="rowheader">{k}</span><span role="cell" className="kbi-sd-num">{num(a as number)}</span><span role="cell" className="kbi-sd-num">{num(b as number)}</span></div>
      ))}
    </div>
  </Win>
);
