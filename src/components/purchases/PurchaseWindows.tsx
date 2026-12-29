// Jendela Terima barang dan Sisanya tidak datang. Di HP tampil sebagai lembar dari bawah (Purchases.css).
// Hitungan stok dan jurnal tetap di PurchasesTab; jendela ini hanya mengumpulkan isian.
import React, { useId, useState } from 'react';
import { Minus, Plus, X } from 'lucide-react';
import { toLocalDateStr } from '../../lib/date-utils';
import { cleanCommas, formatInputWithCommas } from '../../lib/decimal-utils';
import { isCardPo, isUnpaid, missingValue, money, ntd, poCode, poCurrency, poItems, poRate, poReceived, rateText } from '../../lib/purchase-list';
import { BigWindow, Cover } from '../sales/desktop/parts';

export const Stepper: React.FC<{ value: number; min?: number; max?: number; label: string; disabled?: boolean; onChange: (n: number) => void }> = ({ value, min = 0, max = 9999, label, disabled, onChange }) => {
  const set = (n: number) => onChange(Math.max(min, Math.min(max, n || 0)));
  return (
    <span className="kbi-sd-qty kbi-po-qty">
      <button type="button" aria-label={`Kurangi ${label}`} disabled={disabled || value <= min} onClick={() => set(value - 1)}><Minus size={15} /></button>
      <input className="kbi-sd-num" inputMode="numeric" aria-label={`Jumlah ${label}`} value={value} disabled={disabled} onFocus={(e) => e.target.select()} onChange={(e) => set(parseInt(e.target.value.replace(/\D/g, ''), 10))} />
      <button type="button" aria-label={`Tambah ${label}`} disabled={disabled || value >= max} onClick={() => set(value + 1)}><Plus size={15} /></button>
    </span>
  );
};

const Head: React.FC<{ id: string; title: string; sub: string; busy: boolean; onClose: () => void }> = ({ id, title, sub, busy, onClose }) => (
  <header className="kbi-po-win__head">
    <div><h2 id={id}>{title}</h2><p>{sub}</p></div>
    <button type="button" className="kbi-sd-ghost kbi-sd-form__x" aria-label="Tutup" disabled={busy} onClick={onClose}><X size={18} /></button>
  </header>
);

export interface FreightOption { code: string; kg: number }
export interface ReceiveValues { counts: Map<string, number>; freight: string; date: string; note: string }

export const ReceiveWindow: React.FC<{
  po: any;
  platform: string;
  coverOf: (bookId: string) => string;
  freights: FreightOption[];
  /** Nama pembeli yang ordernya jadi siap dikemas kalau buku ini masuk */
  readyNames: (received: Map<string, number>) => string[];
  onSave: (values: ReceiveValues) => Promise<boolean>;
  onClose: () => void;
}> = ({ po, platform, coverOf, freights, readyNames, onSave, onClose }) => {
  const id = useId();
  const lines = poItems(po).filter((it) => !it.isCancelled && it.qty > it.qtyReceived);
  const [counts, setCounts] = useState(() => new Map(lines.map((it) => [it.bookId, it.qty - it.qtyReceived])));
  const [freight, setFreight] = useState('');
  const [date, setDate] = useState(() => toLocalDateStr());
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const sum = [...counts.values()].reduce((a, b) => a + b, 0);
  const left = lines.reduce((n, it) => n + it.qty - it.qtyReceived, 0) - sum;
  const names = sum ? readyNames(counts) : [];
  const ready = names.length ? ` Order ${names.length > 3 ? `${names.slice(0, 3).join(', ')} dan ${names.length - 3} lainnya` : names.join(', ').replace(/, ([^,]*)$/, ' dan $1')} jadi siap dikemas.` : '';
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sum || busy) return;
    setBusy(true);
    if (!(await onSave({ counts, freight, date, note: note.trim() }))) setBusy(false);
  };
  return (
    <BigWindow className="kbi-po-win" labelledBy={id} busy={busy} onClose={onClose}>
      <form onSubmit={submit}>
        <Head id={id} title="Terima barang" sub={`${poCode(po)}, ${platform}`} busy={busy} onClose={onClose} />
        <div className="kbi-po-win__body">
          <ul className="kbi-po-lines">
            {lines.map((it) => {
              const max = it.qty - it.qtyReceived, n = counts.get(it.bookId) || 0;
              return (
                <li key={it.bookId}>
                  <Cover src={coverOf(it.bookId)} small />
                  <span><b>{it.bookName}</b><span className="kbi-sd-sub" data-tone={n < max ? 'amber' : undefined}>Dipesan {it.qty}{it.qtyReceived > 0 && `, sudah datang ${it.qtyReceived}`}{n < max && `, kurang ${max - n}`}</span></span>
                  <Stepper value={n} max={max} label={it.bookName} disabled={busy} onChange={(v) => setCounts(new Map(counts).set(it.bookId, v))} />
                </li>
              );
            })}
          </ul>
          <div className="kbi-po-two">
            <label className="kbi-sd-field"><span className="kbi-sd-lab">Freight-In</span>
              <select className="kbi-sd-in" value={freight} disabled={busy} onChange={(e) => setFreight(e.target.value)}>
                <option value="">Tanpa Freight-In</option>
                {freights.map((f) => <option key={f.code} value={f.code}>{f.code}{f.kg ? `, ${f.kg} kg` : ''}</option>)}
              </select>
            </label>
            <label className="kbi-sd-field"><span className="kbi-sd-lab">Tanggal terima</span><input type="date" required className="kbi-sd-in" value={date} max={toLocalDateStr()} disabled={busy} onChange={(e) => setDate(e.target.value)} /></label>
          </div>
          <label className="kbi-sd-field"><span className="kbi-sd-lab">Catatan, boleh kosong</span><input className="kbi-sd-in" value={note} disabled={busy} onChange={(e) => setNote(e.target.value)} placeholder="Misalnya sampul penyok" /></label>
          <p className="kbi-sd-note" role="status" data-tone={sum && !left ? 'ok' : undefined}>
            {!sum ? 'Belum ada buku yang dihitung. Isi jumlah yang datang.' : `${left ? `${sum} buku masuk stok. ${left} sisanya tetap menunggu.` : `Semua ${sum} buku masuk stok dan PO selesai.`}${ready}`}
          </p>
        </div>
        <footer className="kbi-po-win__foot">
          <button type="button" className="kbi-sd-btn" disabled={busy} onClick={onClose}>Batal</button>
          <button type="submit" className="kbi-sd-btn kbi-sd-btn--solid" disabled={!sum || busy}>{busy ? 'Menyimpan…' : sum ? `Terima ${sum} buku` : 'Terima'}</button>
        </footer>
      </form>
    </BigWindow>
  );
};

export interface CloseValues { way: 'refund' | 'writeoff'; amount: string; date: string; note: string }

export const CloseWindow: React.FC<{
  po: any;
  platform: string;
  coverOf: (bookId: string) => string;
  canViewAmount: boolean;
  onSave: (values: CloseValues) => Promise<boolean>;
  onClose: () => void;
}> = ({ po, platform, coverOf, canViewAmount, onSave, onClose }) => {
  const id = useId();
  const cur = poCurrency(po), unpaid = isUnpaid(po), card = isCardPo(po), part = poReceived(po) > 0;
  const missing = missingValue(po);
  const value = cur === 'IDR' ? Math.round(missing.plat) : Math.round(missing.plat * 100) / 100;
  const [way, setWay] = useState<CloseValues['way']>('refund');
  const [amount, setAmount] = useState(value.toLocaleString('en-US', { maximumFractionDigits: 2 }));
  const [date, setDate] = useState(() => toLocalDateStr());
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const paid = parseFloat(cleanCommas(amount)) || 0, gap = paid - value;
  const refund = !unpaid && way === 'refund';
  const bad = refund && !(paid > 0);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (bad || busy) return;
    setBusy(true);
    if (!(await onSave({ way: unpaid ? 'refund' : way, amount, date, note: note.trim() }))) setBusy(false);
  };
  const ways: [CloseValues['way'], string, string][] = [['refund', card ? 'Uang kembali ke kartu' : 'Uang kembali', card ? 'Utang kartunya berkurang, kas tidak berubah.' : 'Penjual atau platform me-refund.'], ['writeoff', 'Uang tidak kembali', 'Nilainya dicatat sebagai rugi.']];
  return (
    <BigWindow className="kbi-po-win" labelledBy={id} busy={busy} onClose={onClose}>
      <form onSubmit={submit}>
        <Head id={id} title={part ? 'Sisanya tidak datang' : 'Dibatalkan penjual'} sub={`${poCode(po)}, ${platform}`} busy={busy} onClose={onClose} />
        <div className="kbi-po-win__body">
          <ul className="kbi-po-lines">
            {missing.lines.map(({ item, left, plat }) => (
              <li key={item.bookId}>
                <Cover src={coverOf(item.bookId)} small />
                <span><b>{item.bookName}</b><span className="kbi-sd-sub">{left} buku tidak datang</span></span>
                {canViewAmount && <span className="kbi-sd-num">{money(plat, cur)}</span>}
              </li>
            ))}
          </ul>
          {unpaid ? <p className="kbi-sd-note" data-tone="ok">PO ini belum dibayar, jadi utangnya berkurang{canViewAmount && ` ${ntd(missing.grossCents)}`}. Tidak ada uang yang dicatat masuk.</p> : (
            <>
              <div className="kbi-po-ways" role="radiogroup" aria-label="Uangnya bagaimana">
                {ways.map(([k, title, sub]) => (
                  <label key={k} data-on={way === k || undefined}><input type="radio" name={`${id}-way`} checked={way === k} disabled={busy} onChange={() => setWay(k)} /><span><b>{title}</b><span className="kbi-sd-sub">{sub}</span></span></label>
                ))}
              </div>
              {refund && (
                <div className="kbi-po-two">
                  <label className="kbi-sd-field"><span className="kbi-sd-lab">Uang yang kembali ({cur === 'IDR' ? 'Rp' : cur === 'USD' ? 'US$' : 'NT$'})</span><input className="kbi-sd-in kbi-sd-num" inputMode="decimal" value={amount} aria-invalid={bad || undefined} disabled={busy} onChange={(e) => setAmount(formatInputWithCommas(e.target.value))} /></label>
                  <label className="kbi-sd-field"><span className="kbi-sd-lab">Tanggal refund</span><input type="date" required className="kbi-sd-in" value={date} disabled={busy} onChange={(e) => setDate(e.target.value)} /></label>
                </div>
              )}
              <p className="kbi-sd-note" data-tone={refund && !bad && Math.abs(gap) < 0.01 ? 'ok' : undefined}>
                {!refund ? `${canViewAmount ? ntd(missing.grossCents) : 'Nilainya'} masuk ke beban lain-lain.`
                  : bad ? 'Isi uang yang kembali. Kalau tidak ada, pilih Uang tidak kembali.'
                    : Math.abs(gap) < 0.01 ? `Sama dengan nilai bukunya${cur === 'NTD' ? '' : `, dihitung dengan kurs PO ${rateText(poRate(po))}`}.`
                      : `${gap > 0 ? 'Lebih' : 'Kurang'}${canViewAmount ? ` ${money(Math.abs(gap), cur)}` : ''} dari nilai bukunya. Selisihnya dicatat otomatis sebagai ${gap > 0 ? 'pendapatan' : 'beban'} lain-lain.`}
              </p>
            </>
          )}
          <label className="kbi-sd-field"><span className="kbi-sd-lab">Catatan, boleh kosong</span><input className="kbi-sd-in" value={note} disabled={busy} onChange={(e) => setNote(e.target.value)} placeholder="Misalnya stok penjual kosong" /></label>
        </div>
        <footer className="kbi-po-win__foot">
          <button type="button" className="kbi-sd-btn" disabled={busy} onClick={onClose}>Batal</button>
          <button type="submit" className="kbi-sd-btn kbi-sd-btn--solid" disabled={bad || busy}>{busy ? 'Menyimpan…' : unpaid ? 'Batalkan sisanya' : refund ? 'Catat refund' : 'Catat rugi'}</button>
        </footer>
      </form>
    </BigWindow>
  );
};
