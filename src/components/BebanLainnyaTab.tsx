// Beban Lainnya: pengeluaran kecil di luar buku, iklan, ongkir, dan gaji, plus pengingat beban yang berulang tiap bulan.
import React, { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { BEBAN_KIND, bebanMonths, KAS_TEXT, monthlyRows, nt, rpText, shortDay, type Beban, type MonthlyRow } from '../lib/expense-list';
import { addMonthly, deleteBeban, rateFor, removeMonthly, saveBeban } from '../lib/expense-posting';
import { CardHead, closedIds, Field, FormWindow, KasSelect, Page, RateLine, today, useCol, useDesk, usePaid, useSetting, type ExpensePageProps } from './expenses/shared';

const KindSelect: React.FC<{ value: string; onChange: (k: string) => void }> = ({ value, onChange }) => (
  <select className="kbi-sd-in" value={value} onChange={(e) => onChange(e.target.value)}>{Object.entries(BEBAN_KIND).map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select>
);

const NewLine: React.FC<{ busy: boolean; names: string[]; onSave: (v: Parameters<typeof saveBeban>[0], monthly: boolean) => Promise<boolean> }> = ({ busy, names, onSave }) => {
  const [day, setDay] = useState(today()), [what, setWhat] = useState(''), [kind, setKind] = useState('admin'), [monthly, setMonthly] = useState(false);
  const paid = usePaid(day, { kas: 'ntd' });
  const ready = paid.ready && !!day && !!what.trim() && !busy;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (ready && await onSave({ date: day, what, kind, ...paid.paid }, monthly)) { setWhat(''); paid.setText(''); setMonthly(false); }
  };
  return (
    <form className="kbi-sd-card kbi-ex-line" aria-label="Catat beban" onSubmit={submit}>
      <div>
        <Field label="Tanggal"><input type="date" required className="kbi-sd-in kbi-sd-num" value={day} onChange={(e) => setDay(e.target.value)} /></Field>
        <Field label="Untuk apa" wide><input className="kbi-sd-in" autoComplete="off" list="kbi-ex-names" placeholder="Contoh: tinta printer" value={what} onChange={(e) => setWhat(e.target.value)} /></Field>
        <datalist id="kbi-ex-names">{names.map((n) => <option key={n} value={n} />)}</datalist>
        <Field label="Kategori"><KindSelect value={kind} onChange={setKind} /></Field>
        <Field label="Dibayar dari"><KasSelect card value={paid.kas} onChange={paid.setKas} /></Field>
        <Field label={paid.label}><input className="kbi-sd-in kbi-sd-num" style={{ textAlign: 'right' }} inputMode="decimal" autoComplete="off" placeholder="0" value={paid.text} onChange={(e) => paid.setText(e.target.value)} /></Field>
        <button type="submit" className="kbi-sd-btn kbi-sd-btn--big kbi-sd-btn--solid" disabled={!ready}>{busy ? 'Menyimpan…' : 'Simpan'}</button>
      </div>
      {paid.kas !== 'ntd' && <RateLine kas={paid.kas} rate={paid.rate} amount={paid.amount} />}
      <label className="kbi-ex-check"><input type="checkbox" checked={monthly} onChange={(e) => setMonthly(e.target.checked)} />Ingatkan lagi tiap bulan</label>
    </form>
  );
};

const EditForm: React.FC<{ b: Beban; covered: boolean; onDelete: () => void; onClose: () => void; onSave: (v: Parameters<typeof saveBeban>[0]) => Promise<void> }> = ({ b, covered, onDelete, onClose, onSave }) => {
  const [day, setDay] = useState(b.date), [what, setWhat] = useState(b.what), [kind, setKind] = useState(b.kind);
  const paid = usePaid(day, b);
  return (
    <FormWindow title="Ubah beban" sub="Jurnalnya ikut diubah." yes="Simpan perubahan" ready={paid.ready && !!day && !!what.trim()} covered={covered} danger={{ label: 'Hapus', run: onDelete }} onClose={onClose} onSave={() => onSave({ date: day, what, kind, ...paid.paid })}>
      <Field label="Untuk apa" wide><input className="kbi-sd-in" autoComplete="off" value={what} onChange={(e) => setWhat(e.target.value)} /></Field>
      <div className="kbi-fi-two">
        <Field label="Tanggal"><input type="date" required className="kbi-sd-in kbi-sd-num" value={day} onChange={(e) => setDay(e.target.value)} /></Field>
        <Field label="Kategori"><KindSelect value={kind} onChange={setKind} /></Field>
        <Field label="Dibayar dari"><KasSelect card value={paid.kas} onChange={paid.setKas} /></Field>
        <Field label={paid.label}><input className="kbi-sd-in kbi-sd-num" inputMode="decimal" autoComplete="off" value={paid.text} onChange={(e) => paid.setText(e.target.value)} /></Field>
      </div>
      <RateLine kas={paid.kas} rate={paid.rate} amount={paid.amount} />
    </FormWindow>
  );
};

export default function BebanLainnyaTab({ setTab, can }: ExpensePageProps) {
  const desk = useDesk(), { mobile, say } = desk;
  const list = useCol('bebanLainnya', say), closings = useCol('periodClosings', say), settings = useSetting('expenses');
  const loading = !list || !closings || settings === undefined, now = today();
  const months = useMemo(() => (loading ? [] : bebanMonths(list, closedIds(closings), now)), [loading, list, closings, now]);
  const monthly = useMemo(() => (loading ? [] : monthlyRows(settings?.monthly || [], list, now)), [loading, settings, list, now]);
  const names = useMemo(() => [...new Set(months.slice(0, 6).flatMap((m) => m.rows.map((r) => r.what)))].slice(0, 40), [months]);
  const [limit, setLimit] = useState(3), [edit, setEdit] = useState<Beban | null>(null);

  const undo = (get: () => string) => () => { const id = get(); void desk.track('Beban dibatalkan', () => deleteBeban({ ...(list || []).find((x) => x.id === id), id })); };
  const save = async (v: Parameters<typeof saveBeban>[0], repeat: boolean) => {
    const id = `m_${Date.now()}`;
    return desk.track(repeat ? 'Beban tercatat, dan diingatkan lagi tiap bulan' : 'Beban tercatat', async () => {
      await saveBeban({ ...v, ...(repeat ? { monthlyId: id } : {}) });
      if (repeat) await addMonthly({ id, what: v.what.trim(), kind: v.kind, kas: v.kas, amount: v.amount, day: Number(v.date.slice(8)) });
    });
  };
  const repeat = async (m: MonthlyRow) => {
    let id = '';
    await desk.track(`${m.what} tercatat`, async () => { id = await saveBeban({ date: now, what: m.what, kind: m.kind, kas: m.kas, amount: m.amount, rate: m.kas === 'idr' ? await rateFor(now) : 0, monthlyId: m.id }); }, undo(() => id));
  };
  const forget = ({ done: _d, late: _l, ...m }: MonthlyRow) => desk.confirm({
    title: `Berhenti mengingatkan ${m.what}?`, body: 'Beban yang sudah dicatat tidak berubah.', yes: 'Hentikan', no: 'Tidak jadi', danger: true, run: () => { void desk.track('Pengingat dihapus', () => removeMonthly(m)); },
  });
  const remove = (b: Beban) => desk.confirm({
    title: 'Hapus beban ini?', body: `${b.what}, ${b.kas === 'idr' ? rpText(b.amount) : nt(b.cents)}. Jurnalnya ikut dihapus dan ${b.kas === 'card' ? 'utang kartunya berkurang' : `uangnya kembali ke ${b.account || 'kas'}`}. Pakai hanya kalau salah catat.`, yes: 'Hapus', no: 'Tidak jadi', danger: true,
    run: () => { void desk.track('Beban dihapus', async () => { await deleteBeban((list || []).find((x) => x.id === b.id)); setEdit(null); }); },
  });

  return (
    <>
      <Page title="Beban Lainnya" sub="Pengeluaran yang bukan buku, iklan, ongkir, atau gaji" tab="beban-lainnya" mobile={mobile} setTab={setTab} can={can}>
        <NewLine busy={desk.busy} names={names} onSave={save} />
        <div className="kbi-sd-body" data-side={(monthly.length > 0 && !mobile) || undefined}>
          {mobile && monthly.length > 0 && <MonthlyCard rows={monthly} busy={desk.busy} onAdd={repeat} onForget={forget} />}
          <div className="kbi-sd-list">
            {loading ? <section className="kbi-sd-card kbi-sd-wait" role="status">Memuat beban…</section> : months.slice(0, limit).map((m) => (
              <section key={m.ym} className="kbi-sd-card" aria-label={m.title}>
                <CardHead title={m.title} right={nt(m.cents)} hint={m.closed ? 'Buku bulan ini sudah ditutup, jadi tidak bisa diubah.' : undefined} />
                {!m.rows.length ? <p className="kbi-sd-empty">Belum ada beban bulan ini.</p> : (
                  <table data-kbi-own className="kbi-ex-t">
                    <thead><tr><th scope="col">Untuk apa</th><th scope="col" className="x2" style={{ width: '22%' }}>Kategori</th><th scope="col" className="r" style={{ width: 128 }}>Jumlah</th><th scope="col" className="x3" style={{ width: 84 }} aria-label="Tindakan" /></tr></thead>
                    <tbody>
                      {m.rows.map((b) => (
                        <tr key={b.id} data-pick={!m.closed || undefined} onClick={m.closed ? undefined : () => setEdit(b)}>
                          <th scope="row"><b className="kbi-sd-cut">{b.what}</b><span className="kbi-sd-sub kbi-sd-num kbi-sd-cut">{shortDay(b.date, now)}, {b.viaLine ? 'dicatat lewat LINE' : `dari ${b.account || 'kas'}`}</span></th>
                          <td className="x2"><span className="kbi-sd-cut">{BEBAN_KIND[b.kind]}</span></td>
                          <td className="r kbi-sd-num"><b>{nt(b.cents)}</b>{b.kas === 'idr' && <span className="kbi-sd-sub">{rpText(b.amount)}</span>}</td>
                          <td className="r x3">{!m.closed && <button type="button" className="kbi-sd-link" aria-label={`Ubah ${b.what}`}>Ubah</button>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </section>
            ))}
            {months.length > limit && <button type="button" className="kbi-sd-btn kbi-sd-btn--big" onClick={() => setLimit(limit + 6)}>Tampilkan bulan sebelumnya</button>}
          </div>
          {!mobile && monthly.length > 0 && <MonthlyCard rows={monthly} busy={desk.busy} onAdd={repeat} onForget={forget} />}
        </div>
      </Page>
      {edit && <EditForm key={edit.id} b={edit} covered={desk.asking} onDelete={() => remove(edit)} onClose={() => setEdit(null)} onSave={async (v) => { await saveBeban(v, edit); setEdit(null); say('Beban diubah'); }} />}
      {desk.layer(!!edit)}
    </>
  );
}

const MonthlyCard: React.FC<{ rows: MonthlyRow[]; busy: boolean; onAdd: (m: MonthlyRow) => void; onForget: (m: MonthlyRow) => void }> = ({ rows, busy, onAdd, onForget }) => (
  <aside className="kbi-sd-card kbi-ex-side" aria-label="Tiap bulan">
    <h2>Tiap bulan</h2>
    <p>Beban yang berulang. Satu tekan untuk mencatatnya bulan ini.</p>
    <ul className="kbi-ex-rows">
      {rows.map((m) => (
        <li key={m.id}>
          <span><b>{m.what}</b><span className="kbi-sd-sub kbi-sd-num" data-tone={m.late ? 'amber' : undefined}>{m.kas === 'idr' ? rpText(m.amount) : nt(m.amount * 100)}, tanggal {m.day}{m.kas !== 'ntd' ? `, ${KAS_TEXT[m.kas]}` : ''}</span></span>
          {m.done ? <b data-tone="green">Sudah</b> : <button type="button" className="kbi-sd-btn" disabled={busy} aria-label={`Catat ${m.what} bulan ini`} onClick={() => onAdd(m)}>Catat</button>}
          <button type="button" className="kbi-sd-ghost" aria-label={`Berhenti mengingatkan ${m.what}`} onClick={() => onForget(m)}><X size={15} /></button>
        </li>
      ))}
    </ul>
  </aside>
);
