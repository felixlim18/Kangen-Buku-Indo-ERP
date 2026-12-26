// Jendela Aset & Amortisasi: tambah, ubah, dan jual atau berhenti. Kotak birunya menghitung akibatnya sebelum disimpan.
import React, { useState } from 'react';
import { addAsset, editAsset, editPlan, releaseAsset } from '../../lib/asset-posting';
import { draftItem, duesOf, lastMonth, nextShare, planProblem, release, share, spanText, type AssetItem, type AssetKind } from '../../lib/assets';
import { formatInputWithCommas } from '../../lib/decimal-utils';
import { ntExact, rpText } from '../../lib/expense-list';
import { centsOf } from '../../lib/expense-posting';
import { monthName } from '../../lib/report';
import { Field, FormWindow, KasSelect, num, today, usePaid, withCommas } from '../expenses/shared';

export const money = (cents: number): string => ntExact(cents).replace(' ', '\u00a0');
interface Common { closed: string[]; covered: boolean; onClose: () => void }

const Choices: React.FC<{ label: string; value: string; options: [string, string, string][]; onChange: (v: string) => void }> = ({ label, value, options, onChange }) => (
  <fieldset className="kbi-ac-opts" aria-label={label}>
    {options.map(([k, t, s]) => <label key={k}><input type="radio" name="kbi-as-pilihan" checked={value === k} onChange={() => onChange(k)} /><span><b>{t}</b><span className="kbi-sd-sub">{s}</span></span></label>)}
  </fieldset>
);
const Calc: React.FC<{ red: boolean; lines: string[] }> = ({ red, lines }) => (
  <div className="kbi-fi-calc kbi-ac-calc kbi-as-calc kbi-sd-num" data-tone={red ? 'red' : undefined} aria-live="polite">{lines.filter(Boolean).map((t) => <span key={t}>{t}</span>)}</div>
);

type Unit = 'bulan' | 'tahun';
const PRESETS: Record<AssetKind, [string, number, Unit][]> = { aset: [['Elektronik', 3, 'tahun'], ['Perabot & rak', 5, 'tahun']], muka: [['3 bulan', 3, 'bulan'], ['6 bulan', 6, 'bulan'], ['1 tahun', 1, 'tahun']] };

/** Tambah barang baru, atau ubah `item`. Harga, tanggal, dan kas terkunci setelah ada bulan yang dicatat. */
export const AssetForm: React.FC<Common & { item?: AssetItem; onDone: (text: string, id: string) => void }> = ({ item, closed, covered, onClose, onDone }) => {
  const now = today(), whole = !!item && item.life % 12 === 0;
  const [kind, setKindRaw] = useState<AssetKind>(item?.kind || 'aset'), [name, setName] = useState(item?.name || ''), [note, setNote] = useState(item?.note || '');
  const [day, setDay] = useState(item?.day || now), [startAt, setStart] = useState(item && item.startDay !== item.day ? item.startDay : '');
  const [n, setN] = useState(item ? String(whole ? item.life / 12 : item.life) : '3'), [unit, setUnit] = useState<Unit>(item && !whole ? 'bulan' : 'tahun'), [salvText, setSalv] = useState(item?.salv ? withCommas(item.salv / 100) : '');
  const paid = usePaid(day, { kas: item?.kas || 'ntd', amount: item ? (item.kas === 'idr' && item.idr ? item.idr : item.price / 100) : 0, rate: item?.rate || 0 });
  const setKind = (k: AssetKind) => { const [, x, u] = PRESETS[k][k === 'aset' ? 0 : 2]; setKindRaw(k); setN(String(x)); setUnit(u); };

  const A = kind === 'aset', done = item?.posted.length || 0, locked = done > 0, spent = !!item && done >= item.life, start = A ? day : startAt || day;
  const life = Math.round(num(n)) * (unit === 'tahun' ? 12 : 1), salv = A ? Math.round(num(salvText) * 100) : 0, price = locked ? item!.price : paid.ready ? centsOf(paid.paid) : 0, base = locked ? item!.value : price;
  const same = !!item && life === item.life && salv === item.salv, shut = !locked && closed.includes(day.slice(0, 7)) && !(item && item.day === day && item.price === price && item.startDay === start && item.kas === paid.kas);
  const problem = spent || (locked && same) ? '' : price ? planProblem(base, salv, life, done) : '';
  const missing = !name.trim() ? 'Isi namanya dulu.' : !day || !start ? 'Isi tanggalnya dulu.' : !locked && !paid.amount ? `Isi ${A ? 'harganya' : 'jumlahnya'} dulu.` : !locked && !paid.ready ? 'Isi kursnya dulu.' : '';
  const lines: string[] = [];
  if (missing) lines.push(missing);
  else if (shut) lines.push(`Buku ${monthName(day.slice(0, 7))} sudah ditutup, jadi tidak bisa dicatat di tanggal itu.`);
  else if (problem) lines.push(problem);
  else if (spent) lines.push(`Semua ${done} bulannya sudah dicatat. Yang bisa diubah hanya nama dan catatannya.`);
  else if (locked) {
    const per = share(base, salv, life - done), was = nextShare(item!);
    lines.push(`Nilai sekarang ${money(base)} dibagi ke ${life - done} bulan sisanya, jadi beban ${money(per)} per bulan.${per !== was ? ` Sebelumnya ${money(was)}.` : ''}`, 'Bulan yang sudah dicatat tidak berubah.', `Harga, tanggal, dan kas terkunci karena ${done} bulan sudah dicatat.`);
  } else {
    const x = draftItem(kind, price, salv, life, start), due = duesOf(x, now, closed);
    lines.push(`${paid.kas === 'idr' ? `${rpText(paid.amount)} dicatat ${money(price)}. ` : ''}Beban ${money(nextShare(x))} per bulan, ${spanText(x.start, lastMonth(x))}.`);
    if (due.length) lines.push(`${spanText(due[0].ym, due[due.length - 1].ym)} langsung siap dicatat${due.length > 1 ? `, ${due.length} bulan sekaligus` : ''}.`);
  }
  const save = async () => {
    const values = { ...paid.paid, kind, name, note, date: day, start, life, salv };
    // Yang berubah hanya nama, catatan, atau lamanya: jurnal pembeliannya tidak disentuh
    const buySame = item && item.day === day && item.price === price && item.startDay === start && item.kas === paid.kas;
    if (!item) { const r = await addAsset(values); onDone(`${name.trim()} tercatat`, r.id); } else {
      if (locked || buySame) await editPlan(item, { name, note, life: spent ? item.life : life, salv: spent ? item.salv : salv }); else await editAsset(item, values);
      onDone('Perubahan tersimpan', item.id);
    }
  };
  return (
    <FormWindow title={item ? `Ubah ${item.name}` : 'Tambah'} sub={item ? item.code : 'Biayanya dibagi rata ke bulan-bulan pemakaiannya.'} yes={item ? 'Simpan perubahan' : 'Simpan'} ready={!missing && !shut && !problem} covered={covered} onClose={onClose} onSave={save}>
      {!item && <Choices label="Jenis" value={kind} onChange={(k) => setKind(k as AssetKind)} options={[['aset', 'Barang', 'Dipakai bertahun-tahun, misalnya laptop atau rak'], ['muka', 'Langganan atau sewa', 'Dibayar sekaligus untuk beberapa bulan']]} />}
      <Field label="Nama"><input className="kbi-sd-in" autoComplete="off" placeholder={A ? 'Misalnya Laptop admin' : 'Misalnya Sewa gudang'} value={name} onChange={(e) => setName(e.target.value)} /></Field>
      {!locked && (
        <div className="kbi-fi-two">
          <Field label={`${A ? 'Harga beli' : 'Jumlah dibayar'} (${paid.kas === 'idr' ? 'Rp' : 'NT$'})`}><input className="kbi-sd-in kbi-sd-num" inputMode="decimal" autoComplete="off" placeholder="0" value={paid.text} onChange={(e) => paid.setText(e.target.value)} /></Field>
          <Field label="Dibayar dari"><KasSelect value={paid.kas} onChange={paid.setKas} /></Field>
          {paid.kas === 'idr' && <Field label="Kurs (Rp per NT$ 1)"><input className="kbi-sd-in kbi-sd-num" inputMode="decimal" autoComplete="off" placeholder="…" value={paid.rate.text} onChange={(e) => paid.rate.set(e.target.value)} /></Field>}
          <Field label={A ? 'Tanggal beli' : 'Tanggal bayar'}><input type="date" required max={now} className="kbi-sd-in kbi-sd-num" value={day} onChange={(e) => setDay(e.target.value)} /></Field>
          {A ? <Field label="Perkiraan harga bekas (NT$)"><input className="kbi-sd-in kbi-sd-num" inputMode="decimal" autoComplete="off" placeholder="0" value={salvText} onChange={(e) => setSalv(formatInputWithCommas(e.target.value))} /></Field>
            : <Field label="Mulai berlaku"><input type="date" required className="kbi-sd-in kbi-sd-num" value={start} onChange={(e) => setStart(e.target.value)} /></Field>}
        </div>
      )}
      {!spent && (
        <div className="kbi-sd-field" role="group" aria-label="Dipakai berapa lama"><span className="kbi-sd-lab">Dipakai berapa lama</span>
          <div className="kbi-as-dur">
            <input className="kbi-sd-in kbi-sd-num" inputMode="numeric" autoComplete="off" aria-label="Lamanya, angka" value={n} onChange={(e) => setN(e.target.value.replace(/\D/g, '').slice(0, 3))} />
            <select className="kbi-sd-in" aria-label="Satuan lamanya" value={unit} onChange={(e) => setUnit(e.target.value as Unit)}><option value="bulan">bulan</option><option value="tahun">tahun</option></select>
            {PRESETS[kind].map(([t, x, u]) => <button key={t} type="button" aria-pressed={n === String(x) && unit === u} onClick={() => { setN(String(x)); setUnit(u); }}>{t}</button>)}
          </div>
        </div>
      )}
      {locked && !spent && A && <Field label="Perkiraan harga bekas (NT$)"><input className="kbi-sd-in kbi-sd-num" inputMode="decimal" autoComplete="off" placeholder="0" value={salvText} onChange={(e) => setSalv(formatInputWithCommas(e.target.value))} /></Field>}
      <Calc red={shut || !!problem} lines={lines} />
      <Field label="Catatan, boleh kosong"><input className="kbi-sd-in" autoComplete="off" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
    </FormWindow>
  );
};

/** Barang dijual atau dibuang, langganan dihentikan sebelum habis */
export const ReleaseForm: React.FC<Common & { item: AssetItem; onDone: (text: string) => void }> = ({ item, closed, covered, onClose, onDone }) => {
  const now = today(), A = item.kind === 'aset', [paidIn, setPaidIn] = useState(true), [day, setDay] = useState(now), [note, setNote] = useState(item.note);
  const paid = usePaid(day, { kas: 'ntd' }), got = paidIn && paid.ready ? centsOf(paid.paid) : 0, r = release(item, day || now, got, closed), shut = closed.includes(day.slice(0, 7));
  const missing = !day ? 'Isi tanggalnya dulu.' : paidIn && !paid.amount ? `Isi ${A ? 'harga jualnya' : 'uang yang kembali'} dulu.` : paidIn && !paid.ready ? 'Isi kursnya dulu.' : '', problem = shut ? `Buku ${monthName(day.slice(0, 7))} sudah ditutup, jadi tidak bisa dicatat di tanggal itu.` : r.problem, gap = money(Math.abs(r.diff));
  const lines: string[] = [];
  if (problem) lines.push(problem);
  else {
    if (r.before.length) lines.push(`Beban ${spanText(r.before[0].ym, r.before[r.before.length - 1].ym)} dicatat dulu.`);
    if (missing) lines.push(`${day ? `Nilai sekarang ${money(r.value)}. ` : ''}${missing}`);
    else {
      lines.push(A
        ? (paidIn ? `Nilai sekarang ${money(r.value)}, dijual ${money(got)}. ${r.diff ? `${r.diff < 0 ? 'Rugi' : 'Laba'} ${gap} masuk Laba Rugi.` : 'Tidak ada laba atau rugi.'}` : r.value ? `Sisa nilainya ${money(r.value)} jadi rugi di Laba Rugi. Kas tidak berubah.` : 'Nilainya sudah habis, jadi tidak ada laba atau rugi.')
        : (paidIn ? `Sisa ${money(r.value)}, kembali ${money(got)}. ${r.diff < 0 ? `${gap} jadi beban sekarang.` : r.diff ? `${gap} jadi pendapatan lain-lain.` : 'Tidak ada beban tambahan.'}` : `Sisa ${money(r.value)} langsung jadi beban di Laba Rugi.`));
      lines.push('Setelah ini tidak ada beban bulanan lagi. Pindah ke Sudah selesai.');
    }
  }
  const dateField = <Field label={A && paidIn ? 'Tanggal dijual' : 'Tanggal berhenti'}><input type="date" required max={now} min={item.day} className="kbi-sd-in kbi-sd-num" value={day} onChange={(e) => setDay(e.target.value)} /></Field>;
  return (
    <FormWindow title={A ? 'Jual atau berhenti dipakai' : 'Berhenti lebih awal'} sub={`${item.name}, ${item.code}`} yes={A ? (paidIn ? 'Simpan penjualan' : 'Simpan') : 'Hentikan'} ready={!missing && !problem} covered={covered} onClose={onClose}
      onSave={async () => { await releaseAsset(item, { ...paid.paid, paid: paidIn, date: day, note }); onDone(A ? (paidIn ? 'Penjualan tercatat' : 'Barang berhenti dipakai') : 'Langganan dihentikan'); }}
    >
      <Choices label="Alasan" value={paidIn ? 'a' : 'b'} onChange={(k) => setPaidIn(k === 'a')} options={A ? [['a', 'Dijual', 'Ada uang yang masuk'], ['b', 'Rusak atau dibuang', 'Tidak ada uang masuk']] : [['a', 'Ada uang kembali', 'Sebagian dikembalikan penjual'], ['b', 'Tidak ada uang kembali', 'Sisanya hangus']]} />
      <div className="kbi-fi-two">
        {paidIn && (
          <>
            <Field label={`${A ? 'Harga jual' : 'Uang kembali'} (${paid.kas === 'idr' ? 'Rp' : 'NT$'})`}><input className="kbi-sd-in kbi-sd-num" inputMode="decimal" autoComplete="off" placeholder="0" value={paid.text} onChange={(e) => paid.setText(e.target.value)} /></Field>
            <Field label="Masuk ke"><KasSelect value={paid.kas} onChange={paid.setKas} /></Field>
            {paid.kas === 'idr' && <Field label="Kurs (Rp per NT$ 1)"><input className="kbi-sd-in kbi-sd-num" inputMode="decimal" autoComplete="off" placeholder="…" value={paid.rate.text} onChange={(e) => paid.rate.set(e.target.value)} /></Field>}
          </>
        )}
        {dateField}
      </div>
      <Calc red={!!problem} lines={lines} />
      <Field label="Catatan, boleh kosong"><input className="kbi-sd-in" autoComplete="off" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
    </FormWindow>
  );
};
