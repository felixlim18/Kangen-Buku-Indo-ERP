// Jendela isian Double Entry: akun, jurnal manual, dan tutup satu bulan.
import React, { useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { accountName, type Entry } from '../../lib/accounting';
import { monthEnd } from '../../lib/bank-kas';
import { formatInputWithCommas } from '../../lib/decimal-utils';
import { accountProblem, asOf, checksOf, draftFrom, draftProblem, draftReadyText, fxLines, gapOf, isLocked, KINDS, nextCode, debitSide, SIDE_NAME, SIDES, type Account, type AccountDraft, type Chart, type Cur, type Draft } from '../../lib/double-entry';
import { addAccount, addJournal, closePeriod, closingRate, deleteAccount, deleteJournal, editAccount, editJournal } from '../../lib/double-entry-posting';
import { ntExact } from '../../lib/expense-list';
import { monthName } from '../../lib/report';
import { Field, FormWindow, num, useRate, withCommas, type Desk } from '../expenses/shared';
import { exact, type Ledger } from './parts';

// ===================================================================== Akun
export const AccountForm: React.FC<{ chart: Chart; old?: Account; byName: boolean; canDelete: boolean; desk: Desk; onClose: () => void; onDone: (text: string, code: string) => void }> = ({ chart, old, byName, canDelete, desk, onClose, onDone }) => {
  const [d, setD] = useState<AccountDraft>(() => (old ? { name: old.name, side: old.side, code: old.code, kind: old.kind, parent: old.parent } : { name: '', side: 'Expenses', code: nextCode(chart, 'Expenses', 'Beban Operasional'), kind: 'Beban Operasional', parent: '' }));
  const [typed, setTyped] = useState(!!old), locked = !!old && isLocked(old), problem = accountProblem(chart, d, old);
  // Kodenya mengikuti jenis yang dipilih selama belum diketik sendiri
  const pick = (side: AccountDraft['side'], kind: string) => setD({ ...d, side, kind, code: typed && side === d.side ? d.code : nextCode(chart, side, kind), parent: side === d.side ? d.parent : '' });
  const parents = chart.list.filter((a) => a.side === d.side && a.code !== old?.code && a.doc && (!a.parent || a.code === d.parent));
  const remove = () => desk.confirm({
    title: `Hapus akun ${old!.name}?`, body: 'Akun ini belum pernah dipakai di jurnal. Setelah dihapus tidak bisa dikembalikan, tapi bisa dibuat lagi.', yes: 'Hapus akun', danger: true,
    run: () => { void desk.track('Akun dihapus', () => deleteAccount(old!)).then((ok) => { if (ok) onDone('Akun dihapus', ''); }); },
  });
  return (
    <FormWindow
      title={old ? 'Ubah akun' : 'Tambah akun'} sub={old ? 'Nama baru langsung dipakai di semua jurnal lama.' : 'Akun baru langsung bisa dipakai di jurnal.'} yes={old ? 'Simpan perubahan' : 'Tambah akun'} ready={!problem} covered={desk.asking}
      danger={canDelete ? { label: 'Hapus', run: remove } : undefined} onClose={onClose}
      onSave={async () => { await (old ? editAccount(old, d, chart.list, byName) : addAccount(d)); onDone(old ? 'Akun disimpan' : `Akun ${d.code} ${d.name.trim()} ditambahkan`, d.code); }}
    >
      <div className="kbi-fi-two">
        <Field label="Nama akun" wide><input className="kbi-sd-in" type="text" value={d.name} autoFocus={!old} placeholder="Contoh: Beban sewa gudang" onChange={(e) => setD({ ...d, name: e.target.value })} /></Field>
        <Field label="Kelompok"><select className="kbi-sd-in" value={d.side} disabled={locked} onChange={(e) => { const side = e.target.value as AccountDraft['side']; pick(side, KINDS[side][KINDS[side].length - 1][0]); }}>{SIDES.map((s) => <option key={s} value={s}>{SIDE_NAME[s]}</option>)}</select></Field>
        <Field label="Kode akun"><input className="kbi-sd-in kbi-sd-num" type="text" inputMode="numeric" value={d.code} disabled={locked} onChange={(e) => { setTyped(true); setD({ ...d, code: e.target.value.replace(/\D/g, '').slice(0, 4) }); }} /></Field>
        <Field label="Jenis"><select className="kbi-sd-in" value={d.kind} onChange={(e) => pick(d.side, e.target.value)}>{KINDS[d.side].map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></Field>
        {!old?.children.length && <Field label="Bagian dari akun lain"><select className="kbi-sd-in" value={d.parent} onChange={(e) => setD({ ...d, parent: e.target.value })}><option value="">Tidak</option>{parents.map((a) => <option key={a.code} value={a.code}>{a.code} {a.name}</option>)}</select></Field>}
      </div>
      <p className="kbi-fi-calc kbi-de-msg kbi-sd-num" role="status" data-tone={problem && d.name.trim() ? 'red' : undefined}>
        {problem || (locked ? `Kode dan kelompoknya dikunci karena akun ini ${old!.auto ? 'diisi otomatis' : 'sudah dipakai di jurnal'}.` : `${d.code === old?.code ? '' : `Kode ${d.code} belum dipakai. `}Saldonya bertambah di sisi ${debitSide(d.side) ? 'debit' : 'kredit'}.`)}
      </p>
    </FormWindow>
  );
};

// ===================================================================== Jurnal manual
interface Row { id: number; code: string; debit: string; credit: string; keep?: any }
let seq = 0;
/** 3.2 ditulis 3.20; bilangan bulat dan Rupiah tanpa sen */
const amount = (n: number) => (n ? withCommas(n).replace(/(\.\d)$/, '$10') : '');
const rowsOf = (d: Draft): Row[] => d.lines.map((l) => ({ id: ++seq, code: l.code, debit: amount(l.debit), credit: amount(l.credit), keep: l.keep }));
const blank = (): Row => ({ id: ++seq, code: '', debit: '', credit: '' });

const JournalBody: React.FC<{ led: Ledger; old?: Entry; was?: Draft; start: Draft; desk: Desk; onCopy: (d: Draft) => void; onClose: () => void; onDone: (text: string, day?: string) => void }> = ({ led, old, was, start, desk, onCopy, onClose, onDone }) => {
  const [title, setTitle] = useState(start.title), [day, setDay] = useState(start.day), [cur, setCurRaw] = useState<Cur>(start.cur), [rows, setRows] = useState<Row[]>(() => rowsOf(start));
  const typed = useRate(day, cur, start.rate), same = !!was && was.cur === cur && typed.text === withCommas(was.rate);
  // Kurs lama bisa punya angka di belakang koma lebih banyak daripada yang ditulis di isian
  const d: Draft = { title, day, cur, rate: cur === 'idr' ? (same ? was!.rate : typed.value) : 0, lines: rows.map((r) => ({ code: r.code, debit: num(r.debit), credit: num(r.credit), keep: r.keep })) };
  const shut = !!old && led.closed.includes(old.day.slice(0, 7)), problem = shut ? null : draftProblem(d, { today: led.now, closed: led.closed, was }), name = (code: string) => accountName(led.b, code), by = old?.journal.createdByName;
  const codes = useMemo(() => [...new Set([...[...led.b.accounts.entries()].filter(([, a]) => a.isActive !== false).map(([c]) => c), ...start.lines.map((l) => l.code)])].filter(Boolean).sort(), [led.b, start]);
  const patch = (id: number, p: Partial<Row>) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...p } : r)));
  const typeIn = (text: string) => formatInputWithCommas((cur === 'idr' ? text.replace(/\..*/, '') : text).replace(/-/g, '')).replace(/(\.\d\d)\d+$/, '$1');
  const setCur = (c: Cur) => { setCurRaw(c); setRows((rs) => rs.map((r) => ({ id: r.id, code: r.code, debit: '', credit: '' }))); };
  // Baris baru langsung berisi sisi yang masih kurang
  const add = () => { const gap = gapOf(d) / (cur === 'idr' ? 1 : 100); setRows([...rows, { ...blank(), debit: amount(Math.max(0, -gap)), credit: amount(Math.max(0, gap)) }]); };
  const remove = () => desk.confirm({
    title: 'Hapus jurnal ini?', body: 'Angkanya hilang dari semua laporan dan tidak bisa dikembalikan.', yes: 'Hapus jurnal', danger: true,
    run: () => { void desk.track('Jurnal dihapus', () => deleteJournal(old!, led.who)).then((ok) => { if (ok) onDone('Jurnal dihapus'); }); },
  });
  return (
    <FormWindow
      title={shut ? 'Jurnal manual' : old ? 'Ubah jurnal' : 'Buat jurnal'} wide covered={desk.asking} view={shut} yes={shut ? 'Tutup' : old ? 'Simpan perubahan' : 'Simpan jurnal'} ready={!problem} onClose={onClose}
      sub={old ? <span className="kbi-sd-num">{old.id}, {shut ? `terkunci karena ${monthName(old.day.slice(0, 7))} sudah ditutup.` : `dicatat manual${by ? ` oleh ${by}` : ''}.`}</span> : 'Untuk koreksi atau transaksi yang tidak punya halaman sendiri.'}
      danger={old && !shut ? { label: 'Hapus', run: remove } : undefined}
      extra={old && <button type="button" className={`kbi-sd-btn ${shut ? 'kbi-ex-left' : 'kbi-de-copy'}`} onClick={() => onCopy({ ...d, day: led.now, rate: 0, lines: d.lines.map(({ code, debit, credit }) => ({ code, debit, credit })) })}>Salin</button>}
      onSave={async () => {
        if (shut) return onClose();
        if (old) await editJournal(old, d, was!, led.now, name, led.who);
        const id = old ? old.id : await addJournal(d, led.now, name, led.who);
        return onDone(old ? 'Jurnal disimpan' : `Jurnal ${id} disimpan`, day);
      }}
    >
      <fieldset className="kbi-de-set" disabled={shut}>
        <div className="kbi-fi-two">
          <Field label="Keterangan"><input className="kbi-sd-in" type="text" value={title} autoFocus={!old} placeholder="Contoh: Biaya admin bank" onChange={(e) => setTitle(e.target.value)} /></Field>
          <Field label="Tanggal"><input className="kbi-sd-in kbi-sd-num" type="date" value={day} max={led.now} onChange={(e) => setDay(e.target.value)} /></Field>
          <Field label="Mata uang"><select className="kbi-sd-in" value={cur} onChange={(e) => setCur(e.target.value as Cur)}><option value="ntd">NT$</option><option value="idr">Rupiah</option></select></Field>
          {cur === 'idr' && <Field label="Kurs (Rp per NT$ 1)"><input className="kbi-sd-in kbi-sd-num" type="text" inputMode="decimal" value={typed.text} placeholder="…" onChange={(e) => typed.set(e.target.value)} /></Field>}
        </div>
        <div className="kbi-de-rows">
          <div className="kbi-de-row kbi-de-row--head" aria-hidden="true"><span>Akun</span><span>Debit</span><span>Kredit</span><span /></div>
          {rows.map((r, i) => (
            <div key={r.id} className="kbi-de-row">
              <select className="kbi-sd-in" aria-label={`Akun baris ${i + 1}`} value={r.code} onChange={(e) => patch(r.id, { code: e.target.value })}><option value="">Pilih akun</option>{codes.map((c) => <option key={c} value={c}>{c} {name(c)}</option>)}</select>
              <input className="kbi-sd-in kbi-sd-num" type="text" inputMode="decimal" placeholder="Debit" aria-label={`Debit baris ${i + 1}`} value={r.debit} onChange={(e) => { const debit = typeIn(e.target.value); patch(r.id, { debit, ...(debit ? { credit: '' } : {}) }); }} />
              <input className="kbi-sd-in kbi-sd-num" type="text" inputMode="decimal" placeholder="Kredit" aria-label={`Kredit baris ${i + 1}`} value={r.credit} onChange={(e) => { const credit = typeIn(e.target.value); patch(r.id, { credit, ...(credit ? { debit: '' } : {}) }); }} />
              <button type="button" className="kbi-sd-ghost" aria-label={`Hapus baris ${i + 1}`} disabled={rows.length <= 2} onClick={() => setRows(rows.filter((x) => x.id !== r.id))}><X size={18} /></button>
            </div>
          ))}
          {!shut && <button type="button" className="kbi-sd-link kbi-de-add" onClick={add}>Tambah baris</button>}
        </div>
      </fieldset>
      {!shut && <p className="kbi-fi-calc kbi-de-msg kbi-sd-num" role="status" data-tone={problem?.red ? 'red' : undefined}>{problem ? problem.text : draftReadyText(d)}</p>}
    </FormWindow>
  );
};
export const JournalForm: React.FC<{ led: Ledger; old?: Entry; desk: Desk; onClose: () => void; onDone: (text: string, day?: string) => void }> = ({ led, old, desk, onClose, onDone }) => {
  // Isi awalnya tetap walaupun data berubah waktu jendela terbuka; simpanannya yang memeriksa ulang
  const [entry] = useState(old), [copy, setCopy] = useState<Draft | null>(null), [was] = useState(() => (old ? draftFrom(old) : undefined));
  const [empty] = useState<Draft>(() => ({ title: '', day: led.now, cur: 'ntd', rate: 0, lines: [{ code: '', debit: 0, credit: 0 }, { code: '', debit: 0, credit: 0 }] }));
  return copy ? <JournalBody key="salin" led={led} start={copy} desk={desk} onCopy={setCopy} onClose={onClose} onDone={onDone} />
    : <JournalBody key="isi" led={led} old={entry} was={was} start={was || empty} desk={desk} onCopy={setCopy} onClose={onClose} onDone={onDone} />;
};

// ===================================================================== Tutup bulan
export const CloseForm: React.FC<{ led: Ledger; ym: string; count: number; covered: boolean; onClose: () => void; onDone: (text: string) => void }> = ({ led, ym, count, covered, onClose, onDone }) => {
  const [text, setText] = useState<string | null>(null), [auto, setAuto] = useState<{ rate: number; from: string } | null>(null), month = monthName(ym), only = month.split(' ')[0];
  useEffect(() => { let on = true; closingRate(ym, led.now).then((r) => { if (on) setAuto(r); }, (err) => { console.error('Kurs tidak terbaca', err); if (on) setAuto({ rate: 0, from: '' }); }); return () => { on = false; }; }, [ym, led.now]);
  const shown = text ?? (auto?.rate ? withCommas(auto.rate) : ''), rate = text === null ? auto?.rate || 0 : num(text), { warn } = useMemo(() => checksOf(led.b, ym, led.now, led.noAds), [led, ym]);
  const fx = useMemo(() => fxLines(led.journals, ym, rate, (c) => accountName(led.b, c)), [led, ym, rate]);
  const note = !rate ? (auto ? 'Isi kursnya dulu.' : 'Mencari kurs…') : !fx.lines.length ? 'Tidak ada kas atau utang Rupiah yang nilainya berubah.' : fx.gain ? `${fx.gain > 0 ? 'Laba' : 'Rugi'} selisih kurs ${only} ${ntExact(Math.abs(fx.gain))} masuk Laba Rugi.` : 'Laba dan rugi kursnya sama besar, jadi labanya tidak berubah.';
  return (
    <FormWindow title={`Tutup ${month}?`} sub={<span className="kbi-sd-num">{count} jurnal dikunci. Order dan pembelian baru tetap masuk ke bulan berjalan.</span>} yes={`Tutup ${only}`} ready={rate > 0} covered={covered} onClose={onClose} onSave={async () => { await closePeriod(ym, rate, led.now, led.who); onDone(`${month} ditutup`); }}>
      {warn && <p className="kbi-ex-warn">{warn}</p>}
      <Field label={`Kurs ${asOf(monthEnd(ym))} (Rp per NT$ 1)`}>
        <input className="kbi-sd-in kbi-sd-num" type="text" inputMode="decimal" value={shown} placeholder="…" onChange={(e) => setText(formatInputWithCommas(e.target.value.replace(/-/g, '')))} />
        {text === null && auto?.from && <span className="kbi-de-hint">{auto.from === ym ? `Diambil dari kurs awal ${only}. Ganti kalau sudah jauh berbeda.` : `Diambil dari kurs awal ${monthName(auto.from)}, yang paling dekat dengan akhir ${only}.`}</span>}
      </Field>
      {fx.lines.length > 0 && (
        <div><h3>Jurnal penyesuaian kurs yang dibuat</h3>
          <table data-kbi-own className="kbi-de-lines kbi-sd-num">
            <thead><tr><th scope="col">Akun</th><th scope="col">Debit</th><th scope="col">Kredit</th></tr></thead>
            <tbody>{fx.lines.map((l) => <tr key={l.code}><th scope="row">{l.name}<span className="kbi-sd-sub kbi-sd-num">{l.code}</span></th><td>{l.debit ? exact(l.debit) : ''}</td><td>{l.credit ? exact(l.credit) : ''}</td></tr>)}</tbody>
          </table>
        </div>
      )}
      <p className="kbi-fi-calc kbi-de-msg kbi-sd-num" role="status">{note}</p>
    </FormWindow>
  );
};
