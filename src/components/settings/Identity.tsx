// Pengaturan > Identitas usaha: nama, logo, kontak, dan rekening, dengan pratinjau tempat munculnya.
import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { useMediaQuery } from '../../lib/use-media-query';
import { brandLines, type BrandingSettings } from '../../lib/use-settings';
import { Segments, type Run } from './parts';

export type BrandEdits = Partial<BrandingSettings>;
const LABELS: Record<keyof BrandingSettings, string> = { logoUrl: 'logo', iconUrl: 'ikon', namaUsaha: 'nama usaha', alamat: 'alamat', kontak: 'kontak', rekeningPribadi: 'rekening' };

/** Kolom yang isinya benar-benar berbeda dari yang tersimpan. */
export const changedKeys = (saved: BrandingSettings, edits: BrandEdits) =>
  (Object.keys(edits) as (keyof BrandingSettings)[]).filter((k) => (edits[k] || '') !== (saved[k] || ''));

/** Gambar diperkecil supaya muat di Firestore. */
const readImage = (file: File, max: number) => new Promise<string>((resolve, reject) => {
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    const scale = Math.min(1, max / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.width * scale) || max;
    canvas.height = Math.round(img.height * scale) || max;
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
    URL.revokeObjectURL(url);
    resolve(canvas.toDataURL('image/png'));
  };
  img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('file ini bukan gambar yang bisa dibaca.')); };
  img.src = url;
});

const Picture: React.FC<{ title: string; about: string; src?: string; empty: string; max: number; onPick: (src: string) => void; onError: (text: string) => void }> =
  ({ title, about, src, empty, max, onPick, onError }) => {
    const pick = async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      if (file.size > 2 * 1024 * 1024) return onError('Gambar terlalu besar. Maksimal 2 MB.');
      try { onPick(await readImage(file, max)); } catch (err: any) { onError(`Gambar tidak terpasang: ${err.message}`); }
    };
    return (
      <div>
        <span className="kbi-set-lab">{title}</span>
        <div className="kbi-set-pic">{src ? <img src={src} alt={title} /> : <span className="kbi-set-soft">{empty}</span>}</div>
        <p className="kbi-set-hint">{about}</p>
        <div className="kbi-set-links">
          <label className="kbi-set-link">{src ? 'Ganti' : 'Pilih gambar'}<input type="file" accept="image/*" className="sr-only" aria-label={`${src ? 'Ganti' : 'Pilih'} ${title.toLowerCase()}`} onChange={pick} /></label>
          {src && <button type="button" className="kbi-set-link" data-tone="red" aria-label={`Hapus ${title.toLowerCase()}`} onClick={() => onPick('')}>Hapus</button>}
        </div>
      </div>
    );
  };

type Show = 'invoice' | 'laporan' | 'menu' | 'rincian';

const Preview: React.FC<{ b: BrandingSettings; show: Show }> = ({ b, show }) => {
  const lines = brandLines(b);
  const name = b.namaUsaha.trim() || 'Nama usaha';
  const logo = b.logoUrl ? <img src={b.logoUrl} alt="" className="kbi-set-paper__logo" /> : null;
  if (show === 'invoice') return (
    <>
      <div className="kbi-set-paper__top">
        <div>{logo}<b>{name}</b>{lines.map((l) => <p key={l} className="kbi-set-soft">{l}</p>)}</div>
        <div><b>Faktur penjualan</b><p className="kbi-set-soft kbi-sd-num">#S261214003</p><p className="kbi-set-soft">14 Des 2026</p></div>
      </div>
      <dl>
        <div><dt>Laut Bercerita, 2 buku</dt><dd className="kbi-sd-num">760</dd></div>
        <div><dt>Laskar Pelangi, 1 buku</dt><dd className="kbi-sd-num">330</dd></div>
        <div><dt><b>Total</b></dt><dd className="kbi-sd-num"><b>NT$ 1,090</b></dd></div>
      </dl>
    </>
  );
  if (show === 'laporan') return (
    <>
      <div className="kbi-set-paper__mid">{logo}<b>{name}</b>{!!lines.length && <p className="kbi-set-soft">{lines.join(', ')}</p>}<h3>Laporan Neraca</h3><p className="kbi-set-soft">Per 30 November 2026</p></div>
      <dl><div><dt>Aset</dt><dd>NT$</dd></div><div><dt>Kewajiban</dt><dd>NT$</dd></div><div><dt>Modal</dt><dd>NT$</dd></div></dl>
    </>
  );
  if (show === 'menu') return (
    <>
      <div className="kbi-set-paper__side">{(b.iconUrl || b.logoUrl) && <img src={b.iconUrl || b.logoUrl} alt="" />}<b>{name}</b></div>
      <ul className="kbi-set-paper__menu"><li>Dashboard</li><li>Laporan Harian</li><li>Katalog Buku</li><li>Sales Orders</li></ul>
    </>
  );
  return (
    <>
      <h3>Pengiriman</h3><p className="kbi-set-soft">Post Office, transfer</p>
      <div className="kbi-set-paper__bank"><span className="kbi-set-soft">Transfer ke</span><span className="kbi-sd-num">{b.rekeningPribadi || 'Belum diisi'}</span></div>
    </>
  );
};

export const Identity: React.FC<{
  saved: BrandingSettings;
  edits: BrandEdits;
  setEdits: (e: BrandEdits) => void;
  save: (changes: BrandEdits) => Promise<void>;
  run: Run;
  warn: (text: string) => void;
}> = ({ saved, edits, setEdits, save, run, warn }) => {
  const [show, setShow] = useState<Show>('invoice');
  const [saving, setSaving] = useState(false);
  /** Di HP yang bergulir adalah seluruh halaman, jadi bilah simpan melayang di atas menu bawah, di luar kotak halaman ini */
  const phone = useMediaQuery('(max-width: 767.98px)');
  const b = { ...saved, ...edits };
  const dirty = changedKeys(saved, edits);
  const set = (k: keyof BrandingSettings) => (v: string) => setEdits({ ...edits, [k]: v });
  const field = (k: 'namaUsaha' | 'alamat' | 'kontak', label: string) => (
    <div>
      <label className="kbi-set-lab" htmlFor={`set-${k}`}>{label}</label>
      <input id={`set-${k}`} className="kbi-set-in" value={b[k]} onFocus={() => setShow('invoice')} onChange={(e) => set(k)(e.target.value)} />
    </div>
  );
  const submit = async () => {
    if (!b.namaUsaha.trim()) return warn('Nama usaha tidak boleh kosong.');
    const next = Object.fromEntries(dirty.map((k) => [k, (b[k] || '').trim()])) as BrandEdits;
    const before = Object.fromEntries(dirty.map((k) => [k, saved[k] || ''])) as BrandEdits;
    setSaving(true);
    if (await run('Identitas usaha disimpan', () => save(next), () => () => save(before))) setEdits({});
    setSaving(false);
  };
  const bar = !!dirty.length && (
    <div className={`kbi-set-save${phone ? ' kbi-set-save--float kbi-sd-theme' : ''}`} role="status">
      <span>Belum disimpan: {dirty.map((k) => LABELS[k]).join(', ')}</span>
      <button type="button" disabled={saving} onClick={() => setEdits({})}>Batalkan</button>
      <button type="button" className="kbi-sd-btn kbi-sd-btn--solid" disabled={saving} onClick={submit}>{saving ? 'Menyimpan…' : 'Simpan'}</button>
    </div>
  );
  return (
    <>
      <section className="kbi-set-card" data-dirty={!!dirty.length || undefined}>
        <div className="kbi-set-head"><div><h2>Identitas usaha</h2><p className="kbi-set-soft">Dipakai di menu samping, invoice, dan laporan yang diekspor.</p></div></div>
        <div className="kbi-set-two">
          <div className="kbi-set-form">
            <div className="kbi-set-pair">
              <Picture title="Logo" about="Untuk invoice dan laporan" src={b.logoUrl} empty="Belum ada logo" max={400} onPick={set('logoUrl')} onError={warn} />
              <Picture title="Ikon" about="Untuk menu dan tab browser" src={b.iconUrl} empty="Memakai logo" max={256} onPick={set('iconUrl')} onError={warn} />
            </div>
            {field('namaUsaha', 'Nama usaha')}
            <div className="kbi-set-pair">{field('alamat', 'Alamat')}{field('kontak', 'Kontak')}</div>
            <div>
              <label className="kbi-set-lab" htmlFor="set-rekening">Rekening untuk order Post Office</label>
              <textarea id="set-rekening" className="kbi-set-in kbi-sd-num" rows={3} value={b.rekeningPribadi || ''} onFocus={() => setShow('rincian')} onChange={(e) => set('rekeningPribadi')(e.target.value)} />
              <p className="kbi-set-hint">Muncul di rincian order Post Office, siap disalin untuk pembeli.</p>
            </div>
          </div>
          <div className="kbi-set-look">
            <span className="kbi-set-lab">Pratinjau</span>
            <Segments value={show} label="Pratinjau" onPick={setShow} options={[['invoice', 'Invoice'], ['laporan', 'Laporan'], ['menu', 'Menu'], ['rincian', 'Rincian order']]} />
            <div className="kbi-set-paper"><Preview b={b} show={show} /></div>
          </div>
        </div>
      </section>
      {bar && (phone ? createPortal(bar, document.body) : bar)}
    </>
  );
};
