// Cek pelunasan: pilih platform, Mulai, lalu hasilnya. Pengecekannya di lib/payment-check-context, jadi tetap jalan kalau jendela atau halaman ini ditutup.
import React, { useId, useState } from 'react';
import { X } from 'lucide-react';
import { PAYMENT_PLATFORM_LABELS, type PaymentPlatform } from '../../lib/auto-ship';
import { SITES, type Scope } from '../../lib/payment-check';
import type { CheckRun } from '../../lib/payment-check-context';
import { amt, checkState, dayText, kindOf, leftOf, ntd, SITE, siteOf, type Receivable } from '../../lib/receivables';
import { BigWindow } from '../sales/desktop/parts';
import { codes } from './ReceivableWindows';

const SHOWN = 5;

export const CheckWindow: React.FC<{
  run: CheckRun | null;
  targets: Record<PaymentPlatform, Receivable[]>;
  /** Platform yang bisa dicek extension di browser ini */
  ready: PaymentPlatform[];
  latest: (id: string) => Receivable | undefined;
  today: string;
  canAdjust: boolean;
  onStart: (scope: Scope) => void;
  onStop: () => void;
  /** Kembali ke pilihan platform */
  onAgain: () => void;
  onNominal: (r: Receivable) => void;
  onSettle: (list: Receivable[]) => void;
  /** Hasilnya sudah dilihat */
  onDone: () => void;
  onClose: () => void;
}> = ({ run, targets, ready, latest, today, canAdjust, onStart, onStop, onAgain, onDone, onNominal, onSettle, onClose }) => {
  const id = useId();
  const listOf = (s: Scope) => (s === 'all' ? ready : ready.filter((x) => x === s)).flatMap((x) => targets[x]);
  const [scope, setScope] = useState<Scope>('all');
  const [open, setOpen] = useState<string[]>([]);
  const chosen = listOf(scope).length;

  const results = run?.results.map((x) => ({ ...x, r: latest(x.r.id) || x.r })) || [];
  const seen = results.filter((x) => x.state === 'seen');
  const settled = seen.filter((x) => kindOf(x.r, today) === 'sisa' && checkState(x.r) === 'settled');
  const fixed = seen.filter((x) => kindOf(x.r, today) === 'lunas');
  const shopee = settled.filter((x) => x.r.platformPayment?.platform === 'shopee').map((x) => x.r);
  const groups = [
    { key: 'beda', title: 'Nominal beda', rows: seen.filter((x) => kindOf(x.r, today) === 'beda') },
    { key: 'lunas', title: 'Cocok, sudah dicatat lunas', rows: results.filter((x) => x.state === 'posted') },
    { key: 'sisa', title: 'Sudah dibayar semua, di ERP masih sisa', rows: settled },
    { key: 'lunas2', title: 'Sudah dibereskan', rows: fixed },
    { key: 'tunggu', title: 'Belum cair', rows: results.filter((x) => x.state === 'wait') },
    { key: 'gagal', title: 'Tidak bisa dicek', rows: results.filter((x) => x.state === 'error') },
  ].filter((g) => g.rows.length);
  const unready = SITES.filter((s) => !ready.includes(s) && targets[s].length);

  return (
    <BigWindow className="kbi-po-win kbi-ar-win kbi-ar-win--cek" labelledBy={id} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (!run) { if (chosen) onStart(scope); } else if (run.running) onStop(); else onDone(); }}>
        <header className="kbi-po-win__head">
          <div>
            <h2 id={id}>Cek pelunasan</h2>
            <p>{!run ? 'Pilih platform yang mau dicek, lalu Mulai.' : run.running ? 'Membuka situs platform lewat extension.' : `${results.length} order selesai dicek.`}</p>
          </div>
          <button type="button" className="kbi-sd-ghost kbi-sd-form__x" aria-label="Tutup" onClick={onClose}><X size={18} /></button>
        </header>
        <div className="kbi-po-win__body">
          {!run && (
            <>
              <div className="kbi-ar-sites" role="radiogroup" aria-label="Platform">
                {(['all', ...SITES] as Scope[]).map((s) => {
                  const list = listOf(s), off = !list.length, missing = off && unready.filter((x) => s === 'all' || x === s).reduce((n, x) => n + targets[x].length, 0);
                  return (
                    <label key={s} data-on={(scope === s && !off) || undefined} data-off={off || undefined}>
                      <input type="radio" name={id} checked={scope === s && !off} disabled={off} onChange={() => setScope(s)} />
                      <span>
                        <b>{s === 'all' ? 'Semua' : PAYMENT_PLATFORM_LABELS[s]}</b>
                        <span className="kbi-sd-sub kbi-sd-num">{missing ? `${missing} order, extension belum aktif` : off ? 'Tidak ada yang perlu dicek' : `${list.length} order, ${ntd(list.reduce((n, r) => n + leftOf(r), 0))}`}</span>
                      </span>
                    </label>
                  );
                })}
              </div>
              {unready.length > 0 && <p className="kbi-sd-note">{ready.length ? `${unready.map((s) => PAYMENT_PLATFORM_LABELS[s]).join(' dan ')} perlu extension KBI Auto 出貨 versi terbaru.` : 'Extension KBI Auto 出貨 belum aktif di browser ini.'} Buka chrome://extensions, klik reload di kartu KBI Auto 出貨, lalu refresh halaman ERP.</p>}
              <p className="kbi-sd-soft">Yang jumlahnya cocok langsung dicatat lunas dengan tanggal cairnya. Yang beda ditampilkan dulu, kamu yang memutuskan. Biaya transfer yang dipotong iOPEN dan FamiStore, juga ongkir FamiStore, ikut dicatat sebagai biaya.</p>
            </>
          )}
          {run?.running && (
            <div className="kbi-ar-run" role="status">
              <p><span>{run.cut?.state === 'run' ? run.cut.text : run.stopping ? 'Berhenti setelah order ini' : run.now ? `${SITE[siteOf(run.now)!]}, ${run.now.name}` : ''}</span><span className="kbi-sd-num">{run.done} dari {run.total}</span></p>
              <progress max={run.total} value={run.done} aria-label="Kemajuan" />
              <span className="kbi-sd-sub">Boleh ditutup dan buka halaman lain. Kabarnya muncul di bubble sebelah kanan.</span>
            </div>
          )}
          {run?.cut && !run.running && <p className={run.cut.state === 'error' ? 'kbi-sd-note' : 'kbi-sd-soft kbi-sd-num'}>{run.cut.text}{run.cut.state === 'error' ? ` Dicoba lagi otomatis waktu order ${(run.cut.failed || []).map((x) => SITE[x]).join(' atau ')} berikutnya dicek.` : ''}</p>}
          {run && !run.running && !groups.length && <p className="kbi-sd-note">Belum ada order yang dicek.</p>}
          {groups.map((g) => {
            const rows = open.includes(g.key) ? g.rows : g.rows.slice(0, SHOWN), rest = g.rows.length - rows.length;
            return (
              <section key={g.key} className="kbi-ar-res" data-kind={g.key} aria-label={g.title}>
                <header>
                  <i className="kbi-ar-dot" data-kind={g.key === 'lunas2' ? 'lunas' : g.key} aria-hidden="true" /><h3>{g.title}</h3><span className="kbi-sd-num">{g.rows.length}</span>
                  {g.key === 'sisa' && canAdjust && shopee.length > 1 && !run?.running && <button type="button" className="kbi-sd-btn kbi-sd-btn--main" onClick={() => onSettle(shopee)}>Samakan {shopee.length} order Shopee</button>}
                </header>
                <ul>
                  {rows.map(({ r, text }) => {
                    const p = r.platformPayment, due = r.total - r.off;
                    return (
                      <li key={r.id}>
                        <span><b>{r.name}</b><span className="kbi-sd-sub kbi-sd-num">{codes(r)}</span></span>
                        {g.key === 'beda' && p ? (
                          <>
                            <span className="kbi-ar-vs kbi-sd-num"><span>Di ERP<b>{amt(due)}</b></span><span>{SITE[p.platform]}<b>{amt(p.amount)}</b></span><span data-tone="amber">Selisih<b>{p.amount > due ? '+' : ''}{amt(p.amount - due)}</b></span></span>
                            {canAdjust && <button type="button" className="kbi-sd-btn kbi-sd-btn--solid" onClick={() => onNominal(r)}>Samakan nominal</button>}
                          </>
                        ) : g.key === 'sisa' ? (
                          <>
                            <p className="kbi-sd-num">Masuk {amt(r.paid)}, sisa {amt(leftOf(r))}</p>
                            {canAdjust && <button type="button" className="kbi-sd-btn" onClick={() => onNominal(r)}>Samakan</button>}
                          </>
                        ) : <p className="kbi-sd-num">{g.key === 'lunas2' ? `Nominal jadi ${amt(r.total)}${p?.paidDate ? `, cair ${dayText(p.paidDate)}` : ''}` : text}</p>}
                      </li>
                    );
                  })}
                </ul>
                {rest > 0 && <button type="button" className="kbi-sd-rest" onClick={() => setOpen([...open, g.key])}>Tampilkan {rest} lainnya</button>}
              </section>
            );
          })}
        </div>
        <footer className="kbi-po-win__foot">
          {!run ? (
            <>
              <button type="button" className="kbi-sd-btn" onClick={onClose}>Batal</button>
              <button type="submit" className="kbi-sd-btn kbi-sd-btn--solid" disabled={!chosen}>{chosen ? `Mulai cek ${chosen} order` : 'Mulai'}</button>
            </>
          ) : run.running ? <button type="submit" className="kbi-sd-btn" disabled={run.stopping}>{run.stopping ? 'Menghentikan…' : 'Hentikan'}</button> : (
            <>
              <button type="button" className="kbi-sd-btn" onClick={onAgain}>Cek ulang</button>
              <button type="submit" className="kbi-sd-btn kbi-sd-btn--solid">Selesai</button>
            </>
          )}
        </footer>
      </form>
    </BigWindow>
  );
};
