// Gaji tetap: kalender 12 bulan per karyawan. Bulan yang belum dibayar bisa dibayar sekaligus.
import React, { useEffect, useMemo, useState } from 'react';
import { cancelSalary, paySalary, salaryPaid, saveStaff, type SalaryItem } from '../../lib/accounting-posting';
import type { Kas } from '../../lib/bank-kas';
import { joinWords, KAS_TEXT, nt, ntExact, rpText, shortDay } from '../../lib/expense-list';
import { centsOf, rateFor } from '../../lib/expense-posting';
import { bookDay, dueMonths, records, sameName, staffList, yearMonths, type Staff } from '../../lib/payroll';
import { monthName } from '../../lib/report';
import { Field, FormWindow, KasSelect, num, Panel, useCol, withCommas } from '../expenses/shared';
import { formatInputWithCommas } from '../../lib/decimal-utils';
import { Screen, Stepper, type ScreenProps } from './parts';

const pay = (cur: Kas, amount: number) => (cur === 'idr' ? rpText(amount) : ntExact(amount * 100));
const month = (ym: string, now: string) => (ym.slice(0, 4) === now.slice(0, 4) ? monthName(ym).split(' ')[0] : monthName(ym));
const keyOf = (s: Staff, ym: string) => `${ym}|${s.name}`;

const StaffForm: React.FC<{ old?: Staff; others: Staff[]; paid: boolean; now: string; covered: boolean; onClose: () => void; onDelete: () => void; onSave: (s: Staff) => Promise<void> }> = ({ old, others, paid, now, covered, onClose, onDelete, onSave }) => {
  const [name, setName] = useState(old?.name || ''), [cur, setCur] = useState<Kas>(old?.cur || 'idr'), [text, setText] = useState(old ? withCommas(old.amount) : ''), [from, setFrom] = useState(old?.from || now.slice(0, 7)), [until, setUntil] = useState(old?.until || '');
  const amount = num(text), twin = !old && others.some((s) => sameName(s.name, name));
  return (
    <FormWindow
      title={old ? `Ubah ${old.name}` : 'Tambah karyawan'} sub={old ? 'Berlaku untuk bulan yang belum dibayar. Yang sudah dibayar tidak berubah.' : 'Gajinya sama tiap bulan, dan diingatkan kalau belum dibayar.'} yes={old ? 'Simpan perubahan' : 'Tambah karyawan'}
      ready={!!name.trim() && !twin && amount > 0 && !!from && (!until || until >= from)} covered={covered} danger={old && !paid ? { label: 'Hapus', run: onDelete } : undefined} onClose={onClose} onSave={() => onSave({ name: name.trim(), cur, amount, from, until })}
    >
      {!old && <Field label="Nama" wide><input className="kbi-sd-in" autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} /></Field>}
      <div className="kbi-fi-two">
        <Field label="Gaji per bulan"><input className="kbi-sd-in kbi-sd-num" inputMode="decimal" autoComplete="off" placeholder="0" value={text} onChange={(e) => setText(formatInputWithCommas(e.target.value))} /></Field>
        <Field label="Mata uang"><select className="kbi-sd-in" value={cur} onChange={(e) => setCur(e.target.value as Kas)}><option value="idr">Rupiah</option><option value="ntd">NT$</option></select></Field>
        <Field label="Mulai bekerja"><input type="month" required className="kbi-sd-in kbi-sd-num" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="Bulan terakhir"><input type="month" className="kbi-sd-in kbi-sd-num" value={until} onChange={(e) => setUntil(e.target.value)} /></Field>
      </div>
      <p className="kbi-ac-quiet">{twin ? 'Nama ini sudah ada.' : 'Bulan terakhir dikosongkan selama orangnya masih bekerja.'}</p>
    </FormWindow>
  );
};

export const GajiScreen: React.FC<ScreenProps> = ({ desk, led, tab, setTab, can }) => {
  const docs = useCol('payroll', desk.say), loading = !led || !docs, now = led?.now || '', thisYear = now.slice(0, 4);
  const recs = useMemo(() => records(docs || []), [docs]), staff = useMemo(() => staffList(docs || []), [docs]), due = useMemo(() => (loading ? [] : dueMonths(staff, recs, now)), [loading, staff, recs, now]);
  const [pickedYear, setYear] = useState(''), [sel, setSel] = useState<Set<string> | null>(null), [view, setView] = useState(''), [kas, setKas] = useState<Kas>('idr'), [form, setForm] = useState<{ old?: Staff } | null>(null), [rates, setRates] = useState<Record<string, number>>({});
  const year = pickedYear || thisYear, firstYear = Math.min(Number(thisYear), ...staff.map((s) => Number(s.from.slice(0, 4)) || Number(thisYear))), years: [string, string][] = [];
  for (let y = Number(thisYear); y >= firstYear; y--) years.push([String(y), String(y)]);

  // Bulan lalu yang belum dibayar sudah terpilih dari awal
  const on: Set<string> = sel || new Set<string>(due.map((x) => keyOf(x.staff, x.ym)));
  const items: SalaryItem[] = [...on].sort().flatMap((k) => { const [ym, ...rest] = k.split('|'), s = staff.find((x) => x.name === rest.join('|')); return s && !recs.some((r) => r.ym === ym && sameName(r.name, s.name)) ? [{ staff: s, ym }] : []; });
  const needs = [...new Set(items.filter((i) => i.staff.cur === 'idr' || kas === 'idr').map((i) => i.ym))].filter((ym) => !rates[ym]).join(',');
  useEffect(() => {
    if (!needs) return undefined;
    let live = true;
    Promise.all(needs.split(',').map(async (ym) => [ym, await rateFor(bookDay(ym, now))] as const)).then((r) => { if (live) setRates((o) => ({ ...o, ...Object.fromEntries(r) })); }, (err) => console.error('Kurs tidak terbaca', err));
    return () => { live = false; };
  }, [needs]);
  const paid = needs ? [] : items.map((i) => salaryPaid(i.staff, kas, rates[i.ym] || 0)), total = paid.reduce((n, p) => n + p.amount, 0), cents = paid.reduce((n, p) => n + centsOf(p), 0);
  const seen = recs.find((r) => r.id === view), names = [...new Set(items.map((i) => i.staff.name))], monthly = [...new Set<string>(due.map((x) => x.ym))];
  const many = `${items.length} ${names.length > 1 ? 'gaji' : 'bulan'}`;
  const poor = kas === 'idr' ? total > (led?.cash.idr ?? 0) : Math.round(total * 100) > (led?.cash.ntd ?? 0);
  const toggle = (s: Staff, ym: string) => { const next = new Set(items.map((i) => keyOf(i.staff, i.ym))), k = keyOf(s, ym); if (!next.delete(k)) next.add(k); setSel(next); setView(''); };
  const yearPaid = recs.filter((r) => r.ym.startsWith(year)), inIdr = yearPaid.filter((r) => r.kas === 'idr').reduce((n, r) => n + r.amount, 0), yearCents = yearPaid.reduce((n, r) => n + r.cents, 0);
  const save = async (s: Staff) => { const old = form?.old; await saveStaff(old ? staff.map((x) => (sameName(x.name, old.name) ? s : x)) : [...staff, s], old ? `Data ${s.name} diubah` : `Karyawan ${s.name} ditambah`); setForm(null); setSel(null); desk.say(old ? 'Data karyawan diubah' : `${s.name} ditambahkan`); };
  const drop = (s: Staff) => desk.confirm({ title: `Hapus ${s.name}?`, body: 'Belum ada gaji yang pernah dibayar ke orang ini.', yes: 'Hapus', no: 'Tidak jadi', danger: true, run: () => { void desk.track(`${s.name} dihapus`, async () => { await saveStaff(staff.filter((x) => !sameName(x.name, s.name)), `Karyawan ${s.name} dihapus`); setForm(null); setSel(null); }); } });
  const cancel = () => seen && desk.confirm({
    title: `Batalkan gaji ${month(seen.ym, now)}?`, body: `${pay(seen.kas, seen.amount)} untuk ${seen.name}. Jurnalnya dihapus dan uangnya kembali ke ${KAS_TEXT[seen.kas]}.`, yes: 'Batalkan pembayaran', no: 'Tidak jadi', danger: true,
    run: () => { void desk.track('Pembayaran gaji dibatalkan', async () => { await cancelSalary(seen); setView(''); setSel(new Set()); }); },
  });
  const text: Record<string, string> = { paid: 'Dibayar', due: 'Belum dibayar', now: 'Bulan ini', off: '–' };

  return (
    <>
      <Screen
        title="Gaji" sub="Gaji tetap, dibayar tiap bulan" tab={tab} setTab={setTab} can={can} desk={desk}
        actions={<><Stepper label="Tahun" unit="Tahun" value={year} options={years} onChange={(y) => { setYear(y); setView(''); }} /><button type="button" className="kbi-sd-btn kbi-sd-btn--big" disabled={loading} onClick={() => setForm({})}>Tambah karyawan</button></>}
      >
        {monthly.length > 0 && <div className="kbi-ex-warn"><p><b>Gaji {joinWords(monthly.map((m) => month(m, now)))} belum dicatat.</b> Laba {monthly.length > 1 ? `${monthly.length} bulan itu` : 'bulan itu'} terlihat lebih besar dari sebenarnya.</p></div>}
        {loading ? <section className="kbi-sd-card kbi-sd-wait" role="status">Memuat gaji…</section> : !staff.length ? <section className="kbi-sd-card"><p className="kbi-sd-empty">Belum ada karyawan. Tambahkan dulu, lalu gajinya bisa dibayar per bulan.</p></section> : (
          <div className="kbi-sd-body" data-side={!desk.mobile || undefined}>
            <div className="kbi-sd-list">
              {staff.map((s) => (
                <section key={s.name} className="kbi-sd-card" aria-label={s.name}>
                  <div className="kbi-sd-card__head"><h2>{s.name}</h2><p className="kbi-sd-num">{pay(s.cur, s.amount)} per bulan{s.until ? `, sampai ${monthName(s.until)}` : ''}</p><button type="button" className="kbi-sd-link" aria-label={`Ubah gaji ${s.name}`} onClick={() => setForm({ old: s })}>Ubah gaji</button></div>
                  <div className="kbi-ac-yr">
                    {yearMonths(s, recs, Number(year), now).map((m) => {
                      const picked = m.record ? view === m.record.id : items.some((i) => i.staff === s && i.ym === m.ym);
                      return (
                        <button key={m.ym} type="button" data-state={m.state} aria-pressed={m.state === 'off' ? undefined : picked} disabled={m.state === 'off'} id={m.record ? `kbi-gj-${m.record.id}` : undefined} onClick={() => (m.record ? setView(picked ? '' : m.record.id) : toggle(s, m.ym))}>
                          <b>{monthName(m.ym).split(' ')[0]}</b><span data-tone={m.state === 'paid' ? 'green' : m.state === 'due' && !picked ? 'amber' : undefined}>{picked && !m.record ? 'Dipilih' : text[m.state]}</span>
                        </button>
                      );
                    })}
                  </div>
                </section>
              ))}
              <p className="kbi-ex-note kbi-sd-num">Sudah dibayar {year === thisYear ? 'tahun ini' : `tahun ${year}`} {inIdr ? `${rpText(inIdr)}, dicatat ` : ''}{nt(yearCents)}. Klik bulan yang belum dibayar untuk memilih, klik yang sudah dibayar untuk melihat rinciannya.</p>
            </div>
            {seen ? (
              <Panel
                id={seen.id} title={monthName(seen.ym)} line={`${seen.name}, sudah dibayar`} label="Rincian gaji" mobile={desk.mobile} covered={!!form || desk.asking} rowId={`kbi-gj-${seen.id}`} onClose={() => setView('')}
                acts={led!.closed.includes(seen.day.slice(0, 7)) ? undefined : <button type="button" className="kbi-sd-btn kbi-sd-btn--danger" disabled={desk.busy} onClick={cancel}>Batalkan pembayaran</button>}
              >
                <div className="kbi-fi-total"><strong className="kbi-sd-num">{pay(seen.kas, seen.amount)}</strong><span className="kbi-sd-num">{seen.kas === 'idr' ? `${nt(seen.cents)}, ` : ''}tercatat {shortDay(seen.day, now)} dari {KAS_TEXT[seen.kas]}</span></div>
                {seen.note && <p>{seen.note}</p>}
                {led!.closed.includes(seen.day.slice(0, 7)) && <p className="kbi-ex-off">Buku bulan ini sudah ditutup, jadi tidak bisa dibatalkan.</p>}
              </Panel>
            ) : (
              <aside className="kbi-sd-card kbi-ac-pay" aria-label="Bayar gaji">
                <div><h2>Bayar gaji</h2><p>{items.length ? `${joinWords(names)}, ${many}${items.length > 1 ? ' sekaligus' : ''}` : 'Pilih bulan yang mau dibayar'}</p></div>
                {items.length > 0 && (
                  <>
                    <div className="kbi-fi-total"><strong className="kbi-sd-num">{needs ? '…' : pay(kas, total)}</strong>{kas === 'idr' && !needs && <span className="kbi-sd-num">Dicatat {nt(cents)}</span>}</div>
                    <ul className="kbi-ex-rows">{items.map((i, k) => <li key={keyOf(i.staff, i.ym)}><span><b>{names.length > 1 ? `${i.staff.name}, ${month(i.ym, now)}` : month(i.ym, now)}</b><span className="kbi-sd-sub">Masuk beban {month(i.ym, now)}</span></span><b className="kbi-sd-num">{paid[k] ? pay(kas, paid[k].amount) : '…'}</b></li>)}</ul>
                    <Field label="Dibayar dari"><KasSelect value={kas} onChange={setKas} /></Field>
                    {poor && <p data-tone="amber" className="kbi-sd-num">Saldo {KAS_TEXT[kas]} sekarang {kas === 'idr' ? rpText(led!.cash.idr) : ntExact(led!.cash.ntd)}, kurang dari jumlah ini.</p>}
                  </>
                )}
                <button type="button" className="kbi-sd-btn kbi-sd-btn--big kbi-sd-btn--solid" disabled={!items.length || !!needs || desk.busy} onClick={() => void desk.track('Gaji tercatat', async () => { await paySalary(items, kas, now); setSel(new Set()); })}>{desk.busy ? 'Menyimpan…' : items.length ? `Bayar ${many}` : 'Bayar'}</button>
              </aside>
            )}
          </div>
        )}
      </Screen>
      {form && <StaffForm key={form.old?.name || 'baru'} old={form.old} others={staff} paid={!!form.old && recs.some((r) => sameName(r.name, form.old!.name))} now={now} covered={desk.asking} onClose={() => setForm(null)} onDelete={() => form.old && drop(form.old)} onSave={save} />}
      {desk.layer(!!form || !!seen)}
    </>
  );
};
