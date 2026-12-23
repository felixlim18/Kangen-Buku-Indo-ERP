// Jendela Freight In: catat/ubah, jurnalkan ke modal buku, dan scan resi dengan kamera. Di HP tampil sebagai lembar dari bawah.
import React, { useEffect, useId, useRef, useState } from 'react';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import { RefreshCw, ScanLine, X } from 'lucide-react';
import { formatDate, toLocalDateStr } from '../../lib/date-utils';
import { cleanCommas, formatInputWithCommas } from '../../lib/decimal-utils';
import { cleanCode, rp, type CapitalPlan, type FreightView } from '../../lib/freight-list';
import type { FreightInput } from '../../lib/freight-posting';
import { getTimestampMs } from '../../lib/order-dates';
import { BigWindow } from '../sales/desktop/parts';

const cents = (n: number) => (n / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const Head: React.FC<{ id: string; title: string; sub: string; busy?: boolean; onClose: () => void }> = ({ id, title, sub, busy, onClose }) => (
  <header className="kbi-fi-win__head">
    <div><h2 id={id}>{title}</h2><p className="kbi-sd-num">{sub}</p></div>
    <button type="button" className="kbi-sd-ghost kbi-sd-form__x" aria-label="Tutup" disabled={busy} onClick={onClose}><X size={18} /></button>
  </header>
);

export const FreightForm: React.FC<{
  editing?: FreightView;
  code: string;
  taken: (code: string) => string;
  /** NTD per 1 Rupiah */
  rate: number;
  covered: boolean;
  onScan: () => void;
  onSave: (v: FreightInput) => Promise<void>;
  onClose: () => void;
}> = ({ editing, code: scanned, taken, rate, covered, onScan, onSave, onClose }) => {
  const id = useId(), rec = editing?.rec;
  const [date, setDate] = useState(() => toLocalDateStr(rec ? new Date(getTimestampMs(rec.createdAt) || Date.now()) : new Date()));
  const [code, setCode] = useState(editing?.code || scanned);
  const [kg, setKg] = useState(rec?.totalKg ? String(rec.totalKg) : '');
  const [cost, setCost] = useState(editing?.idr ? formatInputWithCommas(String(editing.idr)) : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { if (scanned) setCode(scanned); }, [scanned]);

  const kgNum = parseFloat(cleanCommas(kg)) || 0, costNum = parseFloat(cleanCommas(cost)) || 0, clean = cleanCode(code);
  const dup = clean && clean !== editing?.code ? taken(clean) : '';
  const ready = !!clean && !dup && !!date && kgNum > 0 && cost.trim() !== '' && !busy;
  const fx = rec?.exchangeRate || rate;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    setBusy(true); setError('');
    try { await onSave({ code: clean, date, kg: kgNum, cost: costNum }); } catch (err: any) { setError(err?.message || String(err)); setBusy(false); }
  };
  return (
    <BigWindow className="kbi-fi-win" labelledBy={id} busy={busy} covered={covered} onClose={onClose}>
      <form onSubmit={submit}>
        <Head id={id} title={editing ? 'Ubah Freight In' : 'Freight In baru'} sub={editing ? `${rec.docNo}, ${editing.code}` : 'Biaya kirim dari Indonesia ke Taiwan'} busy={busy} onClose={onClose} />
        <div className="kbi-fi-win__body">
          <div className="kbi-fi-two">
            <label className="kbi-sd-field"><span className="kbi-sd-lab">Tanggal bayar</span><input type="date" required className="kbi-sd-in" value={date} disabled={busy} onChange={(e) => setDate(e.target.value)} /></label>
            <div className="kbi-sd-field">
              <label htmlFor={`${id}-kode`}>Nomor Freight-In</label>
              <span className="kbi-fi-code">
                <input id={`${id}-kode`} className="kbi-sd-in kbi-sd-num" autoComplete="off" autoCapitalize="characters" autoFocus={!editing && !scanned} value={code} aria-invalid={!!dup || undefined} disabled={busy} onChange={(e) => setCode(e.target.value.toUpperCase())} />
                <button type="button" className="kbi-sd-btn kbi-sd-btn--icon" aria-label="Scan barcode resi" disabled={busy} onClick={onScan}><ScanLine size={18} /></button>
              </span>
              {dup && <p className="kbi-sd-err" role="alert">Nomor ini sudah tercatat ({dup}).</p>}
            </div>
            <label className="kbi-sd-field"><span className="kbi-sd-lab">Berat (kg)</span><input className="kbi-sd-in kbi-sd-num" inputMode="decimal" autoComplete="off" autoFocus={!editing && !!scanned} value={kg} disabled={busy} onChange={(e) => setKg(formatInputWithCommas(e.target.value))} placeholder="Misalnya 12.5" /></label>
            <label className="kbi-sd-field"><span className="kbi-sd-lab">Total biaya (Rp)</span><input className="kbi-sd-in kbi-sd-num" inputMode="numeric" autoComplete="off" value={cost} disabled={busy} onChange={(e) => setCost(formatInputWithCommas(e.target.value))} /></label>
          </div>
          <div className="kbi-fi-calc kbi-sd-num">
            <span>Harga per kg <b>{kgNum > 0 && costNum > 0 ? rp(costNum / kgNum) : '-'}</b></span>
            <span>Dalam NT$ <b>{costNum > 0 ? `NT$ ${cents(costNum * fx * 100)}` : '-'}</b></span>
            <p>
              {editing
                ? `Jurnal bayar${editing.payId ? ` ${editing.payId}` : ''} ikut diubah.${editing.stage === 'done' ? ' Jurnal modalnya dibagi ulang, dan tanggalnya mengikuti tanggal bayar.' : ''}`
                : `Kurs Rp ${Math.round(1 / fx).toLocaleString('en-US')} = NT$ 1. Saat disimpan, jurnal bayar dibuat: Kas Rupiah berkurang.`}
            </p>
          </div>
          {error && <p className="kbi-sd-err" role="alert">{error}</p>}
        </div>
        <footer className="kbi-fi-win__foot">
          <button type="button" className="kbi-sd-btn" disabled={busy} onClick={onClose}>Batal</button>
          <button type="submit" className="kbi-sd-btn kbi-sd-btn--solid" disabled={!ready}>{busy ? 'Menyimpan…' : editing ? 'Simpan perubahan' : 'Simpan'}</button>
        </footer>
      </form>
    </BigWindow>
  );
};

export const JournalWindow: React.FC<{
  v: FreightView; redo: boolean;
  load: () => Promise<CapitalPlan>;
  onSave: () => Promise<void>;
  onClose: () => void;
}> = ({ v, redo, load, onSave, onClose }) => {
  const id = useId();
  const [plan, setPlan] = useState<CapitalPlan | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let on = true;
    load().then((p) => { if (on) setPlan(p); }, (err) => { if (on) setError(err?.message || String(err)); });
    return () => { on = false; };
  }, []);
  const submit = async () => {
    if (!plan || busy) return;
    setBusy(true); setError('');
    try { await onSave(); } catch (err: any) { setError(err?.message || String(err)); setBusy(false); }
  };
  const total = `${rp(v.idr)} (NT$ ${cents(v.cents)})`;
  const where = plan && (plan.sold ? (plan.onHand ? ` ${plan.onHand} buku masih di gudang, ${plan.sold} sudah terjual.` : ' Semua bukunya sudah terjual.') : ' Semua bukunya masih di gudang.');
  // Jurnal ulang: buku yang terjual sesudah jurnal lama tetap memakai biaya lama (redoPlan)
  const carried = !!plan && redo && plan.split.some((a) => a.inventoryCents > Math.round((a.cents * a.onHandQty) / a.qty) + 1);
  const why: Record<string, string> = !plan ? {} : {
    '1201': `${plan.onHand} buku masih di gudang${carried ? ', dan yang sudah keluar lewat jurnal kirim' : ''}`,
    '5100': plan.lines.some((l) => l.accountCode === '5100' && l.credit) ? 'Koreksi biaya buku yang sudah terjual' : `${plan.sold} buku sudah terjual`,
    '1120': 'Biaya freight yang sudah dibayar',
  };
  return (
    <BigWindow className="kbi-fi-win" labelledBy={id} busy={busy} onClose={onClose}>
      <Head id={id} title={`${redo ? 'Jurnal ulang' : 'Jurnalkan'} ${v.code}`} sub={redo ? `Jurnal lama ${v.capId} diganti` : `Tanggal jurnal ${formatDate(new Date())}`} busy={busy} onClose={onClose} />
      <div className="kbi-fi-win__body">
        {!plan ? !error && <p role="status">Menghitung pembagiannya…</p> : (
          <>
            <p>
              {redo
                ? `${total} dibagi lagi ke ${plan.qty} buku, termasuk ${v.extra} buku yang datang belakangan. Biaya per buku berubah dari ${rp(v.idr / v.qty)} menjadi ${rp(v.idr / plan.qty)}.`
                : `${total} dibagi ke ${plan.qty} buku menurut jumlahnya.${where}`}
            </p>
            {!redo && v.stage === 'tunggu' && <p className="kbi-fi-warn">Buku yang belum datang tidak ikut kebagian. Kalau nanti datang dengan kode ini, pakai Jurnal ulang.</p>}
            <div className="kbi-fi-journal" role="table" aria-label="Isi jurnal">
              <div role="row"><span role="columnheader">Akun</span><span role="columnheader">Debit</span><span role="columnheader">Kredit</span></div>
              {plan.lines.map((l) => (
                <div role="row" key={l.accountCode}>
                  <span role="rowheader">{l.account} ({l.accountCode})<small className="kbi-sd-num">{why[l.accountCode]}</small></span>
                  <span role="cell" className="kbi-sd-num">{l.debit ? cents(l.debit) : ''}</span>
                  <span role="cell" className="kbi-sd-num">{l.credit ? cents(l.credit) : ''}</span>
                </div>
              ))}
            </div>
            <p className="kbi-sd-soft">{redo ? 'Jurnal lama dihapus dan jurnal baru dibuat dalam satu langkah, bertanggal hari ini.' : 'Bisa dibatalkan lagi dari menu titik tiga selama periodenya belum ditutup.'}</p>
          </>
        )}
        {error && <p className="kbi-sd-err" role="alert">{error}</p>}
      </div>
      <footer className="kbi-fi-win__foot">
        <button type="button" className="kbi-sd-btn" disabled={busy} onClick={onClose}>Batal</button>
        <button type="button" className="kbi-sd-btn kbi-sd-btn--solid" disabled={!plan || busy} onClick={submit}>{busy ? 'Menyimpan…' : redo ? 'Jurnal ulang' : 'Jurnalkan'}</button>
      </footer>
    </BigWindow>
  );
};

const READER = 'kbi-fi-reader';
/** Kamera berhenti sendiri saat jendela ditutup. Satu kode terbaca = selesai. */
export const FreightScanner: React.FC<{ onCode: (code: string) => void; onClose: () => void }> = ({ onCode, onClose }) => {
  const id = useId();
  const [facing, setFacing] = useState<'environment' | 'user'>('environment');
  const [error, setError] = useState('');
  const found = useRef(onCode);
  found.current = onCode;
  useEffect(() => {
    let on = true;
    setError('');
    const scanner = new Html5Qrcode(READER, { formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE, Html5QrcodeSupportedFormats.CODE_128], verbose: false, experimentalFeatures: { useBarCodeDetectorIfSupported: false } });
    const video: any = { facingMode: facing, width: { ideal: 1920 }, height: { ideal: 1080 }, aspectRatio: { ideal: 1.333333 }, advanced: [{ focusMode: 'continuous' }] };
    const started = scanner.start({ facingMode: facing }, { fps: 20, qrbox: 250, aspectRatio: 1.333333, videoConstraints: video }, (text) => {
      const code = cleanCode(text);
      if (on && code) { on = false; found.current(code); }
    }, () => {}).catch((err) => { if (on) setError(/NotAllowed|Permission/i.test(String(err?.message || err)) ? 'Kamera belum diizinkan. Izinkan kamera untuk situs ini di pengaturan browser, lalu coba lagi. Nomornya juga bisa diketik.' : 'Kamera tidak bisa dibuka. Nomornya bisa diketik.'); });
    return () => { on = false; started.then(() => (scanner.isScanning ? scanner.stop() : undefined)).catch(() => {}); };
  }, [facing]);
  return (
    <BigWindow className="kbi-fi-win" labelledBy={id} onClose={onClose}>
      <Head id={id} title="Scan resi" sub="Arahkan kamera ke barcode atau QR di resi" onClose={onClose} />
      <div className="kbi-fi-win__body">
        <div className="kbi-fi-camera" hidden={!!error}><div key={facing} id={READER} className={facing === 'user' ? 'video-mirror-user' : 'video-mirror-environment'} /></div>
        {error && <p className="kbi-sd-err" role="alert">{error}</p>}
      </div>
      <footer className="kbi-fi-win__foot">
        <button type="button" className="kbi-sd-btn" onClick={() => setFacing(facing === 'user' ? 'environment' : 'user')}><RefreshCw size={16} />Kamera {facing === 'user' ? 'belakang' : 'depan'}</button>
        <button type="button" className="kbi-sd-btn" onClick={onClose}>Tutup kamera</button>
      </footer>
    </BigWindow>
  );
};
