// Ongkir Transfer: ongkir yang kita bayar sendiri untuk order yang dibayar lewat transfer.
// Yang belum dibayar dihitung langsung dari Sales Orders; membuka halaman ini tidak menulis apa pun.
import React, { useMemo, useState } from 'react';
import type { SalesOrder } from '../types';
import { formatInputWithCommas } from '../lib/decimal-utils';
import './sales/wrong-ship/WrongShip.css';
import { KAS_TEXT, ntExact, ongkirOpen, ongkirPayments, ongkirSince, shortDay, type PayFrom, type OngkirPayment, type OngkirRow } from '../lib/expense-list';
import { cancelOngkir, deleteOngkirNote, payManualOngkir, payOngkir } from '../lib/expense-posting';
import { shortDate } from '../lib/order-dates';
import { dayText } from '../lib/report';
import { CardHead, closedIds, Field, FormWindow, KasSelect, num, Page, RateLine, today, useCol, useDesk, usePaid, useRate, useSetting, withCommas, type ExpensePageProps } from './expenses/shared';

// Yang sudah diketik tidak hilang waktu pindah menu
let kept: Record<string, string> = {};
const PAGE = 30;

const ManualForm: React.FC<{ onClose: () => void; onSaved: () => void }> = ({ onClose, onSaved }) => {
  const [day, setDay] = useState(today()), [note, setNote] = useState(''), [kurir, setKurir] = useState('');
  const paid = usePaid(day, { kas: 'ntd' });
  return (
    <FormWindow title="Catat ongkir manual" sub="Untuk kiriman yang tidak ada di Sales Orders. Langsung memotong kas, atau masuk utang kartu." yes="Simpan" ready={paid.ready && !!day && !!note.trim()} onClose={onClose} onSave={async () => { await payManualOngkir({ date: day, note, kurir, ...paid.paid }); onSaved(); }}>
      <Field label="Untuk kiriman apa" wide><input className="kbi-sd-in" autoComplete="off" autoFocus placeholder="Contoh: kirim sampel ke Taichung" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      <div className="kbi-fi-two">
        <Field label="Tanggal"><input type="date" required className="kbi-sd-in kbi-sd-num" value={day} onChange={(e) => setDay(e.target.value)} /></Field>
        <Field label="Kurir, boleh kosong"><input className="kbi-sd-in" autoComplete="off" value={kurir} onChange={(e) => setKurir(e.target.value)} /></Field>
        <Field label="Dibayar dari"><KasSelect card value={paid.kas} onChange={paid.setKas} /></Field>
        <Field label={paid.label}><input className="kbi-sd-in kbi-sd-num" inputMode="decimal" autoComplete="off" placeholder="0" value={paid.text} onChange={(e) => paid.setText(e.target.value)} /></Field>
      </div>
      <RateLine kas={paid.kas} rate={paid.rate} amount={paid.amount} />
    </FormWindow>
  );
};

export function OngkosKirimTab({ setTab, can }: ExpensePageProps) {
  const desk = useDesk(), { mobile, say } = desk;
  const orders = useCol<SalesOrder>('salesOrders', say), entries = useCol('ongkosKirim', say), closings = useCol('periodClosings', say), config = useSetting('ongkir_platform_config');
  const loading = !orders || !entries || !closings || config === undefined, now = today();
  const rows = useMemo(() => (loading ? [] : ongkirOpen(orders, entries, ongkirSince(config?.platforms, Date.now()))), [loading, orders, entries, config]);
  const pays = useMemo(() => ongkirPayments(entries || []), [entries]);

  const [typed, setTyped] = useState(kept), [off, setOff] = useState<Record<string, boolean>>({});
  const type = (next: Record<string, string>) => { kept = next; setTyped(next); };
  const [fill, setFill] = useState('60'), [kas, setKas] = useState<PayFrom>('ntd'), [day, setDay] = useState(now);
  const rate = useRate(day, kas);
  const [limit, setLimit] = useState(PAGE), [paidLimit, setPaidLimit] = useState(10);
  const [win, setWin] = useState<'manual' | OngkirPayment | null>(null);

  const value = (r: OngkirRow) => typed[r.id] ?? (r.cents ? withCommas(r.cents / 100) : '');
  const cents = (r: OngkirRow) => Math.round(num(value(r)) * 100);
  const picked = rows.filter((r) => value(r) !== '' && !off[r.id]), blank = rows.filter((r) => value(r) === '');
  const total = picked.reduce((n, r) => n + cents(r), 0);
  const fillAll = () => { type({ ...typed, ...Object.fromEntries(blank.map((r) => [r.id, fill])) }); setOff((o) => ({ ...o, ...Object.fromEntries(blank.map((r) => [r.id, false])) })); setLimit(rows.length); };

  const cancel = (p: OngkirPayment, ask = true) => {
    const run = () => { void desk.track('Pembayaran ongkir dibatalkan', async () => { await cancelOngkir(p); setWin(null); }); };
    if (!ask) return run();
    desk.confirm({ title: 'Batalkan pembayaran ini?', body: `${p.account === KAS_TEXT.card ? `Utang kartu berkurang ${ntExact(p.cents)}` : `${ntExact(p.cents)} kembali ke ${p.account}`} dan jurnalnya dihapus. Ordernya kembali ke Belum dibayar dengan ongkir yang sama.`, yes: 'Batalkan pembayaran', no: 'Tidak jadi', danger: true, run });
  };
  const pay = async () => {
    const list = picked.map((row) => ({ row, cents: cents(row) }));
    let done: OngkirPayment | null = null;
    const paidIds = new Set(picked.map((r) => r.id));
    await desk.track(total ? `${list.length} ongkir dibayar, ${ntExact(total)}` : `${list.length} order ditandai tanpa ongkir`, async () => {
      const r = await payOngkir(list, { date: day, kas, rate: kas === 'idr' ? rate.value : 0 });
      done = { key: r.payId, date: day, account: '', cents: r.cents, names: [], entries: list.map(({ row }) => ({ id: row.id, soId: row.soId, sourceOrderNo: row.soId ? row.code : '', journalId: r.journalId, payId: r.payId })) };
      type(Object.fromEntries(Object.entries<string>(typed).filter(([id]) => !paidIds.has(id))));
    }, () => done && cancel(done, false));
  };
  const opened = win && win !== 'manual' ? win : null;

  return (
    <>
      <Page
        title="Ongkir Transfer" sub="Ongkir yang kita bayar sendiri: order yang dibayar lewat transfer dan yang dipotong FamiStore" tab="ongkir" mobile={mobile} setTab={setTab} can={can}
        actions={<button type="button" className="kbi-sd-btn kbi-sd-btn--big" onClick={() => setWin('manual')}>Catat manual</button>}
      >
        <div className="kbi-sd-list">
          {loading ? <section className="kbi-sd-card kbi-sd-wait" role="status">Memuat ongkir…</section> : (
            <>
              <section className="kbi-sd-card" aria-label="Belum dibayar">
                <CardHead tone="amber" title="Belum dibayar" count={rows.length} hint="Order masuk ke sini sendiri begitu dikirim. Tulis 0 kalau tanpa ongkir." />
                {!rows.length ? <p className="kbi-sd-empty">Tidak ada ongkir yang menunggu dibayar.</p> : (
                  <>
                    {blank.length > 1 && (
                      <div className="kbi-ex-fill">
                        <label htmlFor="kbi-ex-rata">Isi semua yang kosong dengan NT$</label>
                        <input id="kbi-ex-rata" className="kbi-sd-in kbi-sd-num" inputMode="decimal" autoComplete="off" value={fill} onChange={(e) => setFill(formatInputWithCommas(e.target.value))} />
                        <button type="button" className="kbi-sd-btn" disabled={!fill} onClick={fillAll}>Isi</button>
                      </div>
                    )}
                    <table data-kbi-own className="kbi-ex-t">
                      <thead><tr>
                        <th scope="col" style={{ width: 50 }} aria-label="Pilih" /><th scope="col">Order</th><th scope="col" className="x2" style={{ width: '30%' }}>Kurir dan resi</th><th scope="col" className="x2" style={{ width: 110 }}>Dikirim</th><th scope="col" className="r" style={{ width: 142 }}>Ongkir (NT$)</th>
                      </tr></thead>
                      <tbody>
                        {rows.slice(0, limit).map((r) => {
                          const v = value(r), on = v !== '' && !off[r.id];
                          return (
                            <tr key={r.id} data-on={on || undefined}>
                              <td><input type="checkbox" aria-label={`Pilih ${r.code}`} checked={on} disabled={v === ''} onChange={() => setOff({ ...off, [r.id]: on })} /></td>
                              <th scope="row"><b className="kbi-sd-num kbi-sd-cut">{r.code}</b>{r.tag && <span className="kbi-ws-tag" data-tag="amber">{r.tag}</span>}<span className="kbi-sd-sub kbi-sd-cut">{[r.who, mobile ? r.kurir : ''].filter(Boolean).join(', ')}</span></th>
                              <td className="x2">
                                <span className="kbi-sd-cut">{r.kurir || '–'}</span>
                                {r.saved && !r.soId && !r.resi ? <button type="button" className="kbi-sd-link" disabled={desk.busy} onClick={() => desk.confirm({ title: 'Hapus catatan ini?', body: `${r.code}. Belum dibayar, jadi kas tidak berubah.`, yes: 'Hapus', no: 'Tidak jadi', danger: true, run: () => { void desk.track('Catatan dihapus', () => deleteOngkirNote(r)); } })}>Hapus catatan</button> : <span className="kbi-sd-sub kbi-sd-num kbi-sd-cut">{r.resi}</span>}
                              </td>
                              <td className="x2 kbi-sd-num">{shortDate(r.ms)}</td>
                              <td className="r"><input className="kbi-sd-in kbi-sd-num" inputMode="decimal" autoComplete="off" aria-label={`Ongkir ${r.code}`} placeholder="Isi" value={v} onChange={(e) => { type({ ...typed, [r.id]: formatInputWithCommas(e.target.value) }); setOff({ ...off, [r.id]: false }); }} /></td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    {rows.length > limit && <button type="button" className="kbi-sd-rest" onClick={() => setLimit(limit + PAGE)}>Tampilkan {Math.min(PAGE, rows.length - limit)} lainnya</button>}
                    <div className="kbi-ex-pay">
                      <div className="kbi-ex-pay__sum kbi-sd-num"><b>{ntExact(total)}</b><span>{picked.length} order dipilih{blank.length ? `, ${blank.length} belum diisi` : ''}</span></div>
                      <input type="date" className="kbi-sd-in kbi-sd-num" aria-label="Tanggal bayar" value={day} onChange={(e) => setDay(e.target.value)} />
                      <KasSelect card value={kas} label="Bayar dari" onChange={setKas} />
                      <button type="button" className="kbi-sd-btn kbi-sd-btn--big kbi-sd-btn--solid" disabled={!picked.length || desk.busy || !day || (kas === 'idr' && total > 0 && !(rate.value > 0))} onClick={() => void pay()}>
                        {desk.busy ? 'Menyimpan…' : total || !picked.length ? `Bayar ${picked.length || ''} ongkir`.replace('  ', ' ') : `Tandai ${picked.length} tanpa ongkir`}
                      </button>
                      {kas !== 'ntd' && total > 0 && <RateLine kas={kas} rate={rate} cents={total} />}
                    </div>
                  </>
                )}
              </section>
              <section className="kbi-sd-card" aria-label="Sudah dibayar">
                <CardHead tone="green" title="Sudah dibayar" hint={pays.length ? 'Buka satu pembayaran untuk melihat order di dalamnya atau membatalkannya.' : undefined} />
                {!pays.length ? <p className="kbi-sd-empty">Belum ada ongkir yang dibayar.</p> : (
                  <table data-kbi-own className="kbi-ex-t">
                    <thead><tr><th scope="col" style={{ width: mobile ? undefined : '30%' }}>Tanggal bayar</th><th scope="col" className="x2">Order</th><th scope="col" className="r" style={{ width: 120 }}>Total</th><th scope="col" style={{ width: 92 }} aria-label="Tindakan" /></tr></thead>
                    <tbody>
                      {pays.slice(0, paidLimit).map((p) => (
                        <tr key={p.key}>
                          <th scope="row"><b className="kbi-sd-num kbi-sd-cut">{p.date ? dayText(p.date) : 'Tanpa tanggal'}</b><span className="kbi-sd-sub kbi-sd-num kbi-sd-cut">{p.entries.length} order, dari {p.account}</span></th>
                          <td className="x2"><span className="kbi-sd-num kbi-sd-cut" title={p.names.join(', ')}>{p.names.join(', ')}</span></td>
                          <td className="r kbi-sd-num"><b>{ntExact(p.cents)}</b></td>
                          <td className="r"><button type="button" className="kbi-sd-btn" aria-label={`Buka pembayaran ${p.date ? dayText(p.date) : ''}`} onClick={() => setWin(p)}>Buka</button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                {pays.length > paidLimit && <button type="button" className="kbi-sd-rest" onClick={() => setPaidLimit(paidLimit + 20)}>Tampilkan {Math.min(20, pays.length - paidLimit)} lainnya</button>}
              </section>
            </>
          )}
        </div>
      </Page>
      {win === 'manual' && <ManualForm onClose={() => setWin(null)} onSaved={() => { setWin(null); say('Ongkir tercatat'); }} />}
      {opened && (
        <FormWindow
          title={`Ongkir ${opened.date ? shortDay(opened.date, now) : ''}, ${ntExact(opened.cents)}`} sub={`${opened.entries.length} order, dibayar dari ${opened.account}`} yes="Tutup" view ready covered={desk.asking}
          danger={closedIds(closings).includes(opened.date.slice(0, 7)) ? undefined : { label: 'Batalkan pembayaran', run: () => cancel(opened) }} onSave={async () => setWin(null)} onClose={() => setWin(null)}
        >
          <ul className="kbi-ex-rows">
            {opened.entries.map((e, k) => <li key={e.id}><span><b className="kbi-sd-num">{opened.names[k]}</b><span className="kbi-sd-sub">{[e.kurir, e.sourceOrderNo ? '' : e.docNo].filter(Boolean).join(', ')}</span></span><b className="kbi-sd-num">{e.nominalNTDCents || e.nominal ? ntExact(e.nominalNTDCents || Math.round(e.nominal * 100)) : 'Tanpa ongkir'}</b></li>)}
          </ul>
        </FormWindow>
      )}
      {desk.layer(!!win)}
    </>
  );
}
