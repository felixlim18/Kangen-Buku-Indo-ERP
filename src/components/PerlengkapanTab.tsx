// Perlengkapan: stok barang packing dan hadiah. Stoknya berkurang sendiri tiap order dikirim, menurut isi paket.
import React, { useEffect, useMemo, useState } from 'react';
import { collection, onSnapshot, query, Timestamp, where } from 'firebase/firestore';
import { Plus } from 'lucide-react';
import type { SalesOrder } from '../types';
import { db } from '../lib/firebase';
import { isCard, nt, ntExact, shortDay } from '../lib/expense-list';
import { enoughText, historyOf, monthlyUse, readRule, supplies, waitingPurchases, type Supply, type SupplyOrder } from '../lib/supplies';
import { buySupplies, cancelPurchase, catchUpSupplies, countStock, deleteSupply, receiveSupply, saveRule, setMinQty } from '../lib/supplies-posting';
import { CardHead, Page, Panel, today, useCol, useDesk, useSetting } from './expenses/shared';
import { BuyWindow, CountWindow, PackWindow, ReceiveWindow } from './supplies/SupplyWindows';

const USE_DAYS = 30, MIN_SHOW = 8;
const pcs = (n: number) => n.toLocaleString('en-US');

/** Isian batas: disimpan waktu keluar dari kotaknya atau Enter */
const MinInput: React.FC<{ s: Supply; onSave: (n: number) => void }> = ({ s, onSave }) => {
  const [text, setText] = useState(String(s.min));
  useEffect(() => setText(String(s.min)), [s.min]);
  const done = () => { if (text === '') setText(String(s.min)); else if (Number(text) !== s.min) onSave(Number(text)); };
  return <input className="kbi-sd-in kbi-sd-num kbi-ex-min" inputMode="numeric" autoComplete="off" aria-label={`Batas minimum ${s.name}`} value={text} onClick={(e) => e.stopPropagation()} onChange={(e) => setText(e.target.value.replace(/\D/g, '').slice(0, 6))} onBlur={done} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />;
};

type Win = { key: 'beli'; item?: Supply } | { key: 'isi' } | { key: 'hitung'; item?: Supply } | { key: 'terima'; p: SupplyOrder } | null;

export function PerlengkapanTab() {
  const desk = useDesk(), { mobile, say } = desk;
  const itemDocs = useCol('perlengkapanItems', say), kinds = useCol('perlengkapanCategories', say), purchases = useCol('perlengkapanPurchases', say), ruleDoc = useSetting('supplyPack');
  const [journals, setJournals] = useState<any[]>([]), [sent, setSent] = useState<SalesOrder[]>([]);
  useEffect(() => onSnapshot(query(collection(db, 'journalEntries'), where('refType', 'in', ['Expenses', 'supplies_used', 'supplies_count'])), (s) => setJournals(s.docs.map((d) => ({ ...d.data(), id: d.id }))), (err) => console.error('Riwayat perlengkapan tidak terbaca', err)), []);
  useEffect(() => onSnapshot(query(collection(db, 'salesOrders'), where('shippedAt', '>=', Timestamp.fromMillis(Date.now() - USE_DAYS * 86_400_000))), (s) => setSent(s.docs.map((d) => ({ ...d.data(), id: d.id }) as SalesOrder)), (err) => console.error('Order terkirim tidak terbaca', err)), []);
  useEffect(() => { catchUpSupplies().catch((err) => console.error('Stok perlengkapan belum disusulkan', err)); }, []);

  const loading = !itemDocs || !kinds || !purchases || ruleDoc === undefined, now = today();
  const items = useMemo(() => (loading ? [] : supplies(itemDocs, kinds)), [loading, itemDocs, kinds]);
  const rule = useMemo(() => readRule(ruleDoc), [ruleDoc]), auto = !!rule?.on;
  const use = useMemo(() => monthlyUse(rule, sent.filter((o) => !o.isDraft), USE_DAYS), [rule, sent]);
  const waiting = useMemo(() => waitingPurchases(purchases || []), [purchases]);
  const value = items.reduce((n, i) => n + i.qty * i.avg * 100, 0);

  const [open, setOpen] = useState(''), [win, setWin] = useState<Win>(null), [allLog, setAllLog] = useState(false);
  const d = items.find((i) => i.id === open);
  const log = useMemo(() => (d ? historyOf(d, purchases || [], journals) : []), [d, purchases, journals]);
  const pick = (id: string) => { setAllLog(false); setOpen(open === id ? '' : id); };
  const setMin = (s: Supply, n: number) => { void desk.track(n ? `${s.name} diingatkan kalau stok tinggal ${pcs(n)}` : `${s.name} tidak diingatkan lagi`, () => setMinQty(s.id, n)); };
  const cancel = (p: any) => desk.confirm({
    title: `Batalkan pembelian ${p.docNo}?`, body: `${p.itemName}, ${pcs(p.qty)} buah. Jurnalnya dihapus, ${isCard(p) ? 'utang kartunya berkurang' : 'uangnya kembali ke kas'}${p.qtyReceived ? `, dan stok berkurang ${pcs(p.qtyReceived)}` : ''}. Pakai hanya kalau salah catat.`, yes: 'Batalkan pembelian', no: 'Tidak jadi', danger: true,
    run: () => { void desk.track(`Pembelian ${p.docNo} dibatalkan`, async () => { await cancelPurchase(p); setWin(null); }); },
  });
  const groups = [
    { t: 'Hampir habis', tone: 'amber' as const, hint: 'Waktunya beli lagi.', rows: items.filter((i) => i.low) },
    { t: 'Stok aman', tone: 'green' as const, hint: undefined, rows: items.filter((i) => !i.low) },
  ].filter((g) => g.rows.length);
  const usage = d && use.get(d.id);

  return (
    <>
      <Page
        title="Perlengkapan" mobile={mobile} sub={loading ? 'Memuat…' : <span className="kbi-sd-num">Nilai stok {nt(value)}. {auto ? 'Berkurang sendiri tiap order dikirim.' : 'Belum berkurang otomatis.'}</span>}
        actions={<>
          <button type="button" className="kbi-sd-btn kbi-sd-btn--big" disabled={loading || !items.length} onClick={() => setWin({ key: 'isi' })}>Isi paket</button>
          <button type="button" className="kbi-sd-btn kbi-sd-btn--big" disabled={loading || !items.length} onClick={() => setWin({ key: 'hitung' })}>Hitung stok</button>
          <button type="button" className="kbi-sd-btn kbi-sd-btn--big kbi-sd-btn--solid" disabled={loading} onClick={() => setWin({ key: 'beli' })}><Plus size={16} />Beli</button>
        </>}
      >
        {!loading && !auto && items.length > 0 && (
          <div className="kbi-ex-warn">
            <p><b>Stok belum berkurang otomatis.</b> Atur dulu apa saja yang ikut di setiap paket. Sesudah disimpan, stok dipotong sendiri tiap order dikirim.</p>
            <button type="button" className="kbi-sd-btn" onClick={() => setWin({ key: 'isi' })}>Atur isi paket</button>
          </div>
        )}
        <div className="kbi-sd-body" data-open={(d && !mobile) || undefined}>
          <div className="kbi-sd-list">
            {loading && <section className="kbi-sd-card kbi-sd-wait" role="status">Memuat perlengkapan…</section>}
            {!loading && !items.length && <section className="kbi-sd-card kbi-sd-wait">Belum ada barang. Tekan Beli untuk mencatat yang pertama.</section>}
            {waiting.length > 0 && (
              <section className="kbi-sd-card" aria-label="Menunggu datang">
                <CardHead tone="blue" title="Menunggu datang" count={waiting.length} />
                <ul className="kbi-ex-rows kbi-ex-pad">
                  {waiting.map((p) => <li key={p.id}><span><b>{pcs(p.left)} {p.name}</b><span className="kbi-sd-sub kbi-sd-num">{nt(p.cents)}, dipesan {shortDay(p.day, now)} ({p.docNo})</span></span><button type="button" className="kbi-sd-btn kbi-sd-btn--solid" aria-label={`Terima ${p.name} ${p.docNo}`} onClick={() => setWin({ key: 'terima', p })}>Terima</button></li>)}
                </ul>
              </section>
            )}
            {groups.map((g) => (
              <section key={g.t} className="kbi-sd-card" aria-label={g.t}>
                <CardHead tone={g.tone} title={g.t} count={g.rows.length} hint={g.hint} />
                <table data-kbi-own className="kbi-ex-t">
                  <thead><tr><th scope="col">Barang</th><th scope="col" className="r" style={{ width: mobile ? 70 : 84 }}>Stok</th><th scope="col" className="x1" style={{ width: 170, paddingLeft: 24 }}>Cukup untuk</th><th scope="col" className="r x2" style={{ width: 112 }}>Ingatkan di</th><th scope="col" className="r" style={{ width: 116 }} aria-label="Tindakan" /></tr></thead>
                  <tbody>
                    {g.rows.map((i) => (
                      <tr key={i.id} data-pick className={d === i ? 'is-open' : undefined} onClick={() => pick(i.id)}>
                        <th scope="row"><button type="button" id={`kbi-pl-${i.id}`} className="kbi-sd-title kbi-sd-cut" aria-expanded={d === i}>{i.name}</button><span className="kbi-sd-sub kbi-sd-cut">{i.category}</span></th>
                        <td className="r kbi-sd-num"><b data-tone={i.low ? 'amber' : undefined} style={{ fontSize: 16 }}>{pcs(i.qty)}</b></td>
                        <td className="x1" style={{ paddingLeft: 24 }}><span className="kbi-sd-num kbi-sd-cut">{enoughText(i.qty, use.get(i.id)) || '–'}</span></td>
                        <td className="r x2"><MinInput s={i} onSave={(n) => setMin(i, n)} /></td>
                        <td className="r"><button type="button" className={`kbi-sd-btn ${i.low ? 'kbi-sd-btn--solid' : ''}`} aria-label={`Beli lagi ${i.name}`} onClick={(e) => { e.stopPropagation(); setWin({ key: 'beli', item: i }); }}>Beli lagi</button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            ))}
            {items.length > 0 && <p className="kbi-ex-note">Kalau stok sampai di angka "Ingatkan di", pengingat muncul di menu Perlengkapan dan di Dashboard. Isi 0 kalau tidak perlu diingatkan.</p>}
          </div>
          {d && (
            <Panel
              id={d.id} title={d.name} line={d.low ? 'Hampir habis' : 'Stok aman'} tone={d.low ? 'amber' : 'green'} label={`Rincian ${d.name}`} mobile={mobile} covered={!!win || desk.asking} rowId={`kbi-pl-${d.id}`} onClose={() => setOpen('')}
              acts={<><button type="button" className="kbi-sd-btn" onClick={() => setWin({ key: 'hitung', item: d })}>Betulkan stok</button><button type="button" className="kbi-sd-btn kbi-sd-btn--solid" onClick={() => setWin({ key: 'beli', item: d })}>Beli lagi</button></>}
            >
              <div className="kbi-fi-total"><span>Stok sekarang</span><strong className="kbi-sd-num">{pcs(d.qty)} buah</strong><span className="kbi-sd-num">{usage ? `${enoughText(d.qty, usage)}, terpakai kira-kira ${pcs(Math.max(1, Math.round(usage)))} per bulan` : !auto ? 'Pemakaian dihitung sesudah isi paket diatur' : rule?.always[d.id] || rule?.wraps.some((w) => w.itemId === d.id) ? `Belum terpakai ${USE_DAYS} hari terakhir` : 'Tidak ada di isi paket'}</span></div>
              <dl className="kbi-fi-pair"><div><dt>Harga rata-rata</dt><dd className="kbi-sd-num">{ntExact(d.avg * 100)}</dd></div><div><dt>Nilai stok</dt><dd className="kbi-sd-num">{nt(d.qty * d.avg * 100)}</dd></div></dl>
              <div className="kbi-ex-remind"><span>Ingatkan kalau stok tinggal</span><MinInput s={d} onSave={(n) => setMin(d, n)} /></div>
              <div><h3>Riwayat</h3>
                {!log.length ? <p className="kbi-ex-off">Belum ada riwayat.</p> : (
                  <ul className="kbi-ex-rows">
                    {(allLog ? log : log.slice(0, MIN_SHOW)).map((l) => (
                      <li key={l.key}>
                        <span><b style={{ fontWeight: 500 }}>{l.text}</b><span className="kbi-sd-sub kbi-sd-num">{[shortDay(l.day, now), l.note].filter(Boolean).join(', ')}</span></span>
                        {l.purchase && <button type="button" className="kbi-sd-link" aria-label={`Batalkan pembelian ${l.purchase.docNo}`} onClick={() => cancel(l.purchase)}>Batalkan</button>}
                        <b className="kbi-sd-num" data-tone={l.delta > 0 ? 'green' : undefined}>{l.delta > 0 ? '+' : l.delta < 0 ? '−' : ''}{pcs(Math.abs(l.delta))}</b>
                      </li>
                    ))}
                  </ul>
                )}
                {!allLog && log.length > MIN_SHOW && <button type="button" className="kbi-sd-link" onClick={() => setAllLog(true)}>Tampilkan semua riwayat</button>}
              </div>
              {d.qty === 0 && <button type="button" className="kbi-sd-btn kbi-sd-btn--danger" disabled={desk.busy} onClick={() => desk.confirm({ title: `Hapus ${d.name}?`, body: 'Barang ini hilang dari daftar. Jurnal dan pembelian lamanya tetap ada.', yes: 'Hapus', no: 'Tidak jadi', danger: true, run: () => { void desk.track(`${d.name} dihapus`, async () => { await deleteSupply(d); setOpen(''); }); } })}>Hapus barang ini</button>}
            </Panel>
          )}
        </div>
      </Page>
      {win?.key === 'beli' && <BuyWindow items={items} start={win.item} onClose={() => setWin(null)} onSave={async (lines, v) => { await buySupplies(lines, v); setWin(null); say(v.arrived ? 'Pembelian tercatat, stok bertambah' : 'Pembelian tercatat, menunggu barang datang'); }} />}
      {win?.key === 'isi' && <PackWindow items={items} rule={rule} onClose={() => setWin(null)} onSave={async (r) => { await saveRule(r); setWin(null); say(r.on ? 'Isi paket disimpan. Stok berkurang sendiri tiap order dikirim.' : 'Pengurangan otomatis dimatikan'); }} />}
      {win?.key === 'hitung' && <CountWindow items={items} only={win.item} onClose={() => setWin(null)} onSave={async (lines, day) => { await countStock(lines, day); setWin(null); say(`Stok ${lines.length} barang dibetulkan`); }} />}
      {win?.key === 'terima' && <ReceiveWindow p={win.p} covered={desk.asking} onCancel={() => cancel(win.p.raw)} onClose={() => setWin(null)} onSave={async (got, rest, day) => { await receiveSupply(win.p.id, got, rest, day); setWin(null); say(`${win.p.name} diterima ${pcs(got)}`); }} />}
      {desk.layer(!!win || !!d)}
    </>
  );
}
