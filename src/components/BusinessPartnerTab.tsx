// Partner: reseller dan rekan bagi hasil, aturan komisinya, dan pembayarannya. Hitungannya di lib/partner-commission.
import React, { useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import type { BusinessPartner, SalesOrder } from '../types';
import { KAS_TEXT, nt, ntExact } from '../lib/expense-list';
import { partnerViews, type PartnerPay, type PartnerView } from '../lib/partner-commission';
import { cancelPartnerPay, deletePartner, partnerReceipt, payPartner, savePartner } from '../lib/partner-posting';
import { dayText } from '../lib/report';
import { closedIds, Page, Panel, useCol, useDesk } from './expenses/shared';
import { NewPartner, orderLine, PayWindow, RuleWindow } from './partners/PartnerWindows';

const SHOW = 10;
type Win = 'baru' | 'atur' | 'bayar' | null;

export const BusinessPartnerTab: React.FC = () => {
  const desk = useDesk(), { mobile, say } = desk;
  const partners = useCol<BusinessPartner>('partners', say), orders = useCol<SalesOrder>('salesOrders', say), batches = useCol('paymentBatches', say, true), closings = useCol('periodClosings', say), catalog = useCol('catalog', say);
  const loading = !partners || !orders || !batches || !closings;
  const views = useMemo(() => (loading ? [] : partnerViews(partners, orders, batches)), [loading, partners, orders, batches]);
  const books = useMemo(() => (catalog || []).map((b) => ({ id: b.id, title: String(b.bookName || '') })).filter((b) => b.title).sort((a, b) => a.title.localeCompare(b.title)), [catalog]);
  const [open, setOpen] = useState(''), [win, setWin] = useState<Win>(null), [all, setAll] = useState(false);
  const d = views.find((v) => v.id === open), closed = closedIds(closings);
  const due = views.reduce((n, v) => n + v.dueCents, 0);

  const receipt = (name: string, pay: PartnerPay) => { void partnerReceipt(name, pay).catch((err) => say({ text: `Bukti tidak bisa dibuat: ${err?.message || err}`, error: true })); };
  const cancel = (p: PartnerView, pay: PartnerPay) => desk.confirm({
    title: `Batalkan pembayaran ${pay.id}?`, body: `${ntExact(pay.cents)} untuk ${pay.orders.length} order kembali ke kas dan jurnalnya dihapus. Ordernya kembali ke belum dibayar.`, yes: 'Batalkan pembayaran', no: 'Tidak jadi', danger: true,
    run: () => { void desk.track(`Pembayaran ${pay.id} dibatalkan`, () => cancelPartnerPay(p, pay)); },
  });
  const empty = d && !d.pays.length && !d.due.length && !d.running.length && !d.orders;
  const payable = d ? d.due.some((o) => o.cents > 0) : false;

  return (
    <>
      <Page
        title="Partner" mobile={mobile} sub={loading ? 'Memuat…' : <span className="kbi-sd-num">{due ? `Komisi belum dibayar ${nt(due)}` : 'Reseller dan rekan bagi hasil, beserta komisinya'}</span>}
        actions={<button type="button" className="kbi-sd-btn kbi-sd-btn--big kbi-sd-btn--solid" disabled={loading} onClick={() => setWin('baru')}><Plus size={16} />Partner baru</button>}
      >
        <div className="kbi-sd-body" data-open={(d && !mobile) || undefined}>
          <div className="kbi-sd-list">
            {loading ? <section className="kbi-sd-card kbi-sd-wait" role="status">Memuat partner…</section> : !views.length ? <section className="kbi-sd-card kbi-sd-wait">Belum ada partner.</section> : (
              <section className="kbi-sd-card" aria-label="Daftar partner">
                <table data-kbi-own className="kbi-ex-t">
                  <thead><tr><th scope="col">Partner</th><th scope="col" className="x2" style={{ width: '32%' }}>Komisi</th><th scope="col" className="r x1" style={{ width: 120 }}>Omset</th><th scope="col" className="r" style={{ width: 150 }}>Belum dibayar</th></tr></thead>
                  <tbody>
                    {views.map((p) => (
                      <tr key={p.id} data-pick className={d === p ? 'is-open' : undefined} onClick={() => { setAll(false); setOpen(d === p ? '' : p.id); }}>
                        <th scope="row"><button type="button" id={`kbi-pt-${p.id}`} className="kbi-sd-title kbi-sd-cut" aria-expanded={d === p}>{p.name}</button><span className="kbi-sd-sub kbi-sd-num kbi-sd-cut">{p.books} buku, {p.orders} order selesai</span></th>
                        <td className="x2"><span className="kbi-sd-cut" data-tone={p.set ? undefined : 'amber'} title={p.rule}>{p.rule}</span></td>
                        <td className="r x1 kbi-sd-num">{nt(p.sales)}</td>
                        <td className="r kbi-sd-num"><b className={p.set ? undefined : 'kbi-ex-off'}>{nt(p.dueCents)}</b><span className="kbi-sd-sub kbi-sd-cut">{!p.set ? 'Atur komisinya dulu' : p.due.length ? `${p.due.length} order` : p.pays.length ? 'Sudah lunas' : 'Belum ada order'}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            )}
          </div>
          {d && (
            <Panel
              id={d.id} title={d.name} line={<span className="kbi-sd-num">{d.books} buku, omset {nt(d.sales)}</span>} label={`Rincian ${d.name}`} mobile={mobile} covered={!!win || desk.asking} rowId={`kbi-pt-${d.id}`} onClose={() => setOpen('')}
              acts={!d.set ? <button type="button" className="kbi-sd-btn kbi-sd-btn--solid" onClick={() => setWin('atur')}>Atur komisi</button> : payable ? <button type="button" className="kbi-sd-btn kbi-sd-btn--solid" onClick={() => setWin('bayar')}>Bayar {nt(d.dueCents)}</button> : undefined}
            >
              {!d.set && <p className="kbi-fi-warn">Komisinya belum diatur{d.due.length ? `, jadi ${d.due.length} order di bawah masih dihitung NT$ 0` : ''}.</p>}
              <div className="kbi-fi-total"><span>Komisi belum dibayar</span><strong className="kbi-sd-num">{nt(d.dueCents)}</strong>{d.paidCents > 0 && <span className="kbi-sd-num">sudah dibayar {nt(d.paidCents)}</span>}</div>
              <div className="kbi-ex-rule"><div>Aturan komisi<b>{d.rule}</b></div><button type="button" className="kbi-sd-btn" onClick={() => setWin('atur')}>{d.set ? 'Ubah' : 'Atur'}</button></div>
              <div><h3>Order belum dibayar</h3>
                {!d.due.length ? <p className="kbi-ex-off">Tidak ada.</p> : (
                  <ul className="kbi-ex-rows">{(all ? d.due : d.due.slice(0, SHOW)).map((o) => <li key={o.id}><span><b className="kbi-sd-num">{o.code}</b><span className="kbi-sd-sub kbi-sd-num">{orderLine(o)}</span></span><b className="kbi-sd-num">{ntExact(o.cents)}</b></li>)}</ul>
                )}
                {!all && d.due.length > SHOW && <button type="button" className="kbi-sd-link" onClick={() => setAll(true)}>Tampilkan {d.due.length - SHOW} lainnya</button>}
              </div>
              {d.running.length > 0 && (
                <div><h3>Masih berjalan</h3><p className="kbi-sd-sub">Komisinya bisa dibayar sesudah ordernya selesai.</p>
                  <ul className="kbi-ex-rows">{d.running.slice(0, SHOW).map((o) => <li key={o.id}><span><b className="kbi-sd-num">{o.code}</b><span className="kbi-sd-sub kbi-sd-num">{orderLine(o)}</span></span><span className="kbi-sd-num kbi-ex-off">{nt(o.cents)}</span></li>)}</ul>
                  {d.running.length > SHOW && <p className="kbi-ex-off">Dan {d.running.length - SHOW} order lain.</p>}
                </div>
              )}
              {d.pays.length > 0 && (
                <div><h3>Pembayaran</h3>
                  <ul className="kbi-ex-rows">
                    {d.pays.map((b) => (
                      <li key={b.docId}>
                        <span><b className="kbi-sd-num">{ntExact(b.cents)}</b><span className="kbi-sd-sub kbi-sd-num">{b.date ? dayText(b.date) : ''}, {b.orders.length} order, dari {/1102|rupiah/i.test(b.account) ? KAS_TEXT.idr : KAS_TEXT.ntd}</span></span>
                        <button type="button" className="kbi-sd-link" aria-label={`Bukti ${b.id}`} onClick={() => receipt(d.name, b)}>Bukti</button>
                        {!closed.includes(b.date.slice(0, 7)) && <button type="button" className="kbi-sd-link" data-tone="red" aria-label={`Batalkan ${b.id}`} disabled={desk.busy} onClick={() => cancel(d, b)}>Batalkan</button>}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {empty && <button type="button" className="kbi-sd-btn kbi-sd-btn--danger" disabled={desk.busy} onClick={() => desk.confirm({ title: `Hapus ${d.name}?`, body: 'Partner ini belum punya order atau pembayaran.', yes: 'Hapus', no: 'Tidak jadi', danger: true, run: () => { void desk.track(`${d.name} dihapus`, async () => { await deletePartner(d); setOpen(''); }); } })}>Hapus partner ini</button>}
            </Panel>
          )}
        </div>
      </Page>
      {win === 'baru' && <NewPartner onClose={() => setWin(null)} onSave={async (name) => { const id = await savePartner(null, name); setOpen(id); setWin('atur'); }} />}
      {win === 'atur' && d && (
        <RuleWindow
          key={d.id} p={d} books={books} onClose={() => setWin(null)} preview={(r) => partnerViews([{ ...d.rec, ...r }], orders || [], batches || [])[0].dueCents}
          onSave={async (name, r) => { await savePartner(d.id, name, r); setWin(null); say('Aturan komisi disimpan'); }}
        />
      )}
      {win === 'bayar' && d && <PayWindow p={d} onClose={() => setWin(null)} onSave={async (list, v) => { const pay = await payPartner(d, list, v); setWin(null); say(`Komisi ${d.name} dibayar, ${ntExact(pay.cents)}`); receipt(d.name, pay); }} />}
      {desk.layer(!!win || !!d)}
    </>
  );
};
export default BusinessPartnerTab;
