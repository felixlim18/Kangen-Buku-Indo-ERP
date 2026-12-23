// Jendela Impor CSV: pilih file, periksa perubahannya, baru disimpan.
import React, { useMemo, useState } from 'react';
import { planImport, type Plan, type TwinChoice } from '../../lib/catalog-import';
import { price } from '../../lib/catalog-list';
import type { ImportJob } from '../../lib/catalog-save';
import type { Book, Category } from '../../types';
import { num } from '../inventory/pieces';
import { Fail, Window } from './CatalogWindows';

const readCsv = async (file: File): Promise<string> => {
  const bytes = await file.arrayBuffer(), text = new TextDecoder().decode(bytes);
  // Excel di Windows kadang menyimpan CSV bukan sebagai UTF-8
  return text.includes('\uFFFD') ? new TextDecoder('windows-1252').decode(bytes) : text;
};
const SHOW = 50;
const More: React.FC<{ n: number; onAll: () => void }> = ({ n, onAll }) => (n > SHOW ? <button type="button" className="kbi-sd-link" onClick={onAll}>Tampilkan {num(n - SHOW)} lainnya</button> : null);

export const ImportWindow: React.FC<{
  books: Book[]; cats: Category[];
  onSave: (job: ImportJob, step: (done: number) => void) => Promise<string[]>;
  onExport?: () => void; onSample: () => void; onDone: (text: string) => void; onClose: () => void;
}> = ({ books, cats, onSave, onExport, onSample, onDone, onClose }) => {
  const [plan, setPlan] = useState<Plan | null>(null);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [over, setOver] = useState(false);
  const [twins, setTwins] = useState<Record<number, TwinChoice>>({});
  const [off, setOff] = useState<number[]>([]);
  const [pick, setPick] = useState<Record<string, string>>({});
  const [full, setFull] = useState<string[]>([]);
  const [progress, setProgress] = useState<{ done: number; all: number } | null>(null);
  const [failed, setFailed] = useState<string[] | null>(null);

  const read = async (file?: File | null) => {
    if (!file) return;
    setError('');
    if (/\.(xlsx?|numbers)$/i.test(file.name)) return setError('Ini file Excel. Simpan dulu sebagai CSV, lalu pilih lagi.');
    try {
      const p = planImport(await readCsv(file), books, cats);
      if ('error' in p) return setError(p.error);
      if (!p.rows) return setError('File ini tidak berisi baris buku.');
      setTwins({}); setOff([]); setPick({}); setFull([]); setName(file.name); setPlan(p);
    } catch (err: any) { setError(`File gagal dibaca: ${err?.message || err}`); }
  };
  const job = useMemo((): ImportJob | null => {
    if (!plan) return null;
    const of = (line: number) => twins[line] || 'ubah';
    const changes = [...plan.changes, ...plan.twins.filter((t) => of(t.line) === 'ubah' && t.twinChange!.diffs.length).map((t) => t.twinChange!)];
    const fresh = [...plan.fresh.filter((f) => !off.includes(f.line)), ...plan.twins.filter((t) => of(t.line) === 'baru')];
    const used = new Set([...changes, ...fresh].flatMap((x) => (x.patch.cats || []).map((c) => c.toLowerCase())));
    return { changes, fresh, pick, newCats: plan.newCats.filter((c) => used.has(c.toLowerCase())) };
  }, [plan, twins, off, pick]);
  const total = job ? job.changes.length + job.fresh.length : 0;
  const save = async () => {
    if (!job || progress) return;
    setProgress({ done: 0, all: total }); setError('');
    try {
      const bad = await onSave(job, (done) => setProgress({ done, all: total }));
      if (bad.length) { setProgress(null); setFailed(bad); return; }
      onDone(`${num(total)} buku dari ${name} disimpan`);
      onClose();
    } catch (err: any) { console.error('Impor gagal:', err); setProgress(null); setError(`Gagal menyimpan: ${err?.message || err}`); }
  };

  if (failed) return (
    <Window title={`${num(total - failed.length)} buku disimpan, ${num(failed.length)} gagal`} sub={name} onClose={onClose} foot={<button type="button" className="kbi-sd-btn kbi-sd-btn--solid" onClick={onClose}>Selesai</button>}>
      <p>Perbaiki baris ini di filenya, lalu impor lagi. Yang sudah tersimpan tidak akan dobel.</p>
      <ul className="kbi-kt-li">{failed.map((f) => <li key={f}><span>{f}</span></li>)}</ul>
    </Window>
  );
  if (!plan || !job) return (
    <Window title="Impor CSV" sub="Untuk menambah atau mengubah banyak buku sekaligus." onClose={onClose} foot={<button type="button" className="kbi-sd-btn" onClick={onClose}>Batal</button>}>
      <div className="kbi-kt-drop" data-over={over || undefined} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); void read(e.dataTransfer.files[0]); }}>
        <b>Seret file CSV ke sini</b><span className="kbi-kt-soft">Sebelum disimpan, semua perubahannya ditampilkan dulu</span>
        <label className="kbi-sd-btn kbi-sd-btn--solid">Pilih file<input type="file" accept=".csv,text/csv" onChange={(e) => { void read(e.target.files?.[0]); e.target.value = ''; }} /></label>
      </div>
      <Fail text={error} />
      <ul className="kbi-kt-li">
        {onExport && <li><span>Mengubah banyak buku<span className="kbi-sd-sub">Ekspor daftarnya, ubah di Excel, lalu impor lagi</span></span><button type="button" className="kbi-sd-btn" onClick={onExport}>Ekspor katalog</button></li>}
        <li><span>Menambah buku baru<span className="kbi-sd-sub">Isi contoh ini, Product ID dibiarkan kosong</span></span><button type="button" className="kbi-sd-btn" onClick={onSample}>Unduh contoh</button></li>
      </ul>
    </Window>
  );

  const cap = (key: string) => (full.includes(key) ? Infinity : SHOW), more = (key: string, n: number) => !full.includes(key) && <More n={n} onAll={() => setFull([...full, key])} />;
  return (
    <Window className="kbi-kt-mid" title="Periksa sebelum disimpan" sub={`${name}, ${num(plan.rows)} baris`} busy={!!progress} onClose={onClose}
      foot={<><span className="kbi-kt-need" data-calm aria-live="polite">{progress ? `Menyimpan ${num(progress.done)} dari ${num(progress.all)}. Jangan tutup halaman ini.` : 'Belum ada yang disimpan.'}</span><button type="button" className="kbi-sd-btn" disabled={!!progress} onClick={() => setPlan(null)}>Ganti file</button><button type="button" className="kbi-sd-btn kbi-sd-btn--solid" disabled={!!progress || !total} onClick={() => void save()}>{total ? `Simpan ${num(total)} buku` : 'Tidak ada perubahan'}</button></>}>
      <fieldset className="kbi-kt-check" disabled={!!progress}>
        <Fail text={error} />
        {plan.changes.length > 0 && <section><h3>{num(plan.changes.length)} buku berubah</h3><ul className="kbi-kt-li">{plan.changes.slice(0, cap('ubah')).map((c) => (
          <li key={c.line}><span>{c.book.bookName}</span><ul>{c.diffs.map((d) => <li key={d.label}><span className="kbi-kt-soft">{d.label}</span><span className="kbi-kt-ba kbi-sd-num"><s>{d.from}</s><b>{d.to}</b></span></li>)}</ul></li>
        ))}</ul>{more('ubah', plan.changes.length)}</section>}
        {plan.twins.length > 0 && <section><h3>{num(plan.twins.length)} judul sudah ada, tapi barisnya tanpa Product ID yang cocok</h3><ul className="kbi-kt-li">{plan.twins.map((t) => (
          <li key={t.line}><span>{t.title}<span className="kbi-sd-sub">Baris {t.line}{t.twin!.author ? `, ${t.twin!.author}` : ''}{(twins[t.line] || 'ubah') === 'ubah' ? `: ${t.twinChange!.diffs.map((d) => `${d.label} ${d.from} → ${d.to}`).join(', ') || 'tidak ada yang berubah'}` : ''}</span></span>
            <select className="kbi-sd-in" aria-label={`Baris ${t.title}`} value={twins[t.line] || 'ubah'} onChange={(e) => setTwins({ ...twins, [t.line]: e.target.value as TwinChoice })}><option value="ubah">Perbarui buku yang ada</option><option value="baru">Tambah sebagai buku lain</option><option value="lewati">Lewati</option></select></li>
        ))}</ul></section>}
        {plan.fresh.length > 0 && <section><div className="kbi-kt-line"><h3>{num(plan.fresh.length)} buku baru</h3>{plan.fresh.length > 1 && <button type="button" className="kbi-sd-link" onClick={() => setOff(off.length ? [] : plan.fresh.map((f) => f.line))}>{off.length ? 'Pilih semua' : 'Lepas semua'}</button>}</div><ul className="kbi-kt-li">{plan.fresh.slice(0, cap('baru')).map((f) => (
          <li key={f.line}><label><input type="checkbox" className="kbi-po-tick" checked={!off.includes(f.line)} onChange={() => setOff(off.includes(f.line) ? off.filter((x) => x !== f.line) : [...off, f.line])} />{f.title}</label><span className="kbi-kt-soft kbi-sd-num">{f.patch.shopeePrice ? `NT$ ${price(f.patch.shopeePrice)}` : 'Harga belum diisi'}</span></li>
        ))}</ul>{more('baru', plan.fresh.length)}</section>}
        {job.newCats.length > 0 && <section><h3>{num(job.newCats.length)} kategori belum terdaftar</h3><ul className="kbi-kt-li">{job.newCats.map((c) => (
          <li key={c}><span>{c}</span><select className="kbi-sd-in" aria-label={`Kategori ${c}`} value={pick[c.toLowerCase()] ?? 'buat'} onChange={(e) => setPick({ ...pick, [c.toLowerCase()]: e.target.value })}><option value="buat">Buat kategori {c}</option>{cats.map((x) => <option key={x.id} value={x.id}>Masukkan ke {x.name}</option>)}<option value="">Jangan dipakai</option></select></li>
        ))}</ul></section>}
        {(plan.skipped.length > 0 || plan.notes.length > 0) && <div className="kbi-sd-note"><ul>{plan.skipped.map((s) => <li key={s.line}><b>Baris {s.line} dilewati</b>, {s.why}.</li>)}{plan.notes.map((n) => <li key={n}>{n}</li>)}</ul></div>}
        {plan.same > 0 && <p className="kbi-kt-soft">{num(plan.same)} buku {plan.same < plan.rows ? 'lain ' : ''}sama persis dengan yang di katalog.</p>}
      </fieldset>
    </Window>
  );
};
