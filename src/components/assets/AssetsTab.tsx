// Aset & Amortisasi: aset tetap dan biaya dibayar di muka di satu halaman, beban bulanannya dicatat dengan satu tombol.
import React, { useMemo, useState } from 'react';
import { deleteAsset, recordDues, undoMonths, undoRelease, type Recorded } from '../../lib/asset-posting';
import { allDue, idleText, isDone, lastMonth, monthRows, nextShare, readItems, spanText, type AssetItem } from '../../lib/assets';
import { KAS_TEXT, rpText } from '../../lib/expense-list';
import { dayText, monthName } from '../../lib/report';
import { closedIds, Page, Panel, today, useCol, useDesk, type Desk } from '../expenses/shared';
import { AssetForm, money, ReleaseForm } from './AssetWindows';
import '../accounting/Accounting.css';
import './Assets.css';

const Bar: React.FC<{ item: AssetItem }> = ({ item }) => <i className="kbi-as-bar" aria-hidden="true"><i style={{ width: `${Math.min(100, (item.posted.length / item.life) * 100)}%` }} /></i>;
const used = (i: AssetItem) => `${i.posted.length} dari ${i.life} bulan`;
const endText = (i: AssetItem) => (!i.ended ? `Habis ${monthName(lastMonth(i))}` : `${i.kind === 'muka' ? 'Berhenti' : i.ended.paid ? 'Dijual' : 'Dibuang'} ${dayText(i.ended.day)}`);
const gainOf = (i: AssetItem) => (i.ended ? i.ended.got - i.ended.value : 0);
/** Sisa langganan yang hangus adalah beban, bukan rugi pelepasan */
const gainWord = (i: AssetItem) => (gainOf(i) > 0 ? 'Laba' : i.kind === 'aset' ? 'Rugi' : 'Beban');

const Table: React.FC<{ list: AssetItem[]; first: string; done?: boolean; open: string; onOpen: (id: string) => void }> = ({ list, first, done, open, onOpen }) => (
  <table data-kbi-own className="kbi-ex-t kbi-as-t">
    <thead><tr><th scope="col">{first}</th><th scope="col" className="x2" style={{ width: '23%' }}>Terpakai</th><th scope="col" className="r x2" style={{ width: '20%' }}>Beban per bulan</th><th scope="col" className="r" style={{ width: '22%', minWidth: 124 }}>{done ? 'Akhirnya' : 'Nilai sekarang'}</th></tr></thead>
    <tbody>
      {list.map((i) => {
        const gain = gainOf(i);
        return (
          <tr key={i.id} data-pick className={open === i.id ? 'is-open' : undefined} onClick={() => onOpen(open === i.id ? '' : i.id)}>
            <th scope="row"><button type="button" id={`kbi-as-${i.id}`} className="kbi-sd-title kbi-sd-cut" aria-expanded={open === i.id}>{i.name}</button><span className="kbi-sd-sub kbi-sd-num">{done || i.kind === 'muka' ? endText(i) : `Dibeli ${dayText(i.day)}`}</span><span className="kbi-sd-sub kbi-sd-num kbi-as-ph">{used(i)}</span></th>
            <td className="x2 kbi-sd-num">{used(i)}<Bar item={i} /></td>
            <td className="r x2 kbi-sd-num">{i.ended || i.posted.length >= i.life ? '–' : money(nextShare(i))}</td>
            <td className="r kbi-sd-num"><b>{!done ? money(i.value) : !i.ended ? 'Selesai' : gain ? `${gainWord(i)} ${money(Math.abs(gain))}` : 'Tanpa rugi'}</b></td>
          </tr>
        );
      })}
    </tbody>
  </table>
);

interface DetailProps { item: AssetItem; desk: Desk; now: string; closed: string[]; accName: (code: string) => string; covered: boolean; onClose: () => void; onEdit: () => void; onRelease: () => void; onChanged: () => void }
const Detail: React.FC<DetailProps> = ({ item: i, desk, now, closed, accName, covered, onClose, onEdit, onRelease, onChanged }) => {
  const [all, setAll] = useState(false), [month, setMonth] = useState('');
  const A = i.kind === 'aset', e = i.ended, gain = gainOf(i), done = i.posted.length, spent = done >= i.life, rows = useMemo(() => monthRows(i, now, closed), [i, now, closed]), short = rows.slice(Math.max(0, done - 2), done + 1).reverse();
  const info: [string, React.ReactNode][] = [
    [A ? 'Tanggal beli' : 'Tanggal bayar', dayText(i.day)], ['Dibayar dari', i.kas === 'idr' && i.idr ? `${KAS_TEXT.idr}, ${rpText(i.idr)}` : KAS_TEXT[i.kas]], [A ? 'Akumulasi penyusutan' : 'Sudah dibebankan', money(i.price - i.value)],
    ...(!A && i.startDay !== i.day ? [['Mulai berlaku', dayText(i.startDay)] as [string, string]] : []),
    ...(i.salv ? [['Perkiraan harga bekas', money(i.salv)] as [string, string]] : []),
    ...(e ? [[`Nilai waktu ${A ? 'dilepas' : 'berhenti'}`, money(e.value)], [A ? 'Uang dari penjualan' : 'Uang kembali', e.idr ? `${rpText(e.idr)}, dicatat ${money(e.got)}` : money(e.got)]] as [string, string][] : []),
    ...(i.note ? [['Catatan', i.note] as [string, string]] : []),
  ];
  const cancel = (ym: string, cents: number) => desk.confirm({
    title: `Batalkan beban ${monthName(ym)}?`, body: `Jurnal ${money(cents)} untuk ${i.name} dihapus, dan bulan ini bisa dicatat lagi nanti.`, yes: 'Batalkan beban', no: 'Tidak jadi', danger: true,
    run: () => { void desk.track(`Beban ${monthName(ym)} dibatalkan`, async () => { await undoMonths([{ item: i, yms: [ym] }]); onChanged(); }); },
  });
  const back = A && e?.paid ? 'Batalkan penjualan' : 'Pakai lagi';
  const undo = () => desk.confirm({
    title: `${back}?`, body: `${i.name} kembali ke daftar${A ? ' aset' : ''} dengan nilai ${money(i.value)}.${e?.got ? ` Uang ${e.idr ? rpText(e.idr) : money(e.got)} keluar lagi dari ${KAS_TEXT[e.kas]}.` : ''} Beban bulanan yang sudah dicatat tidak berubah.`, yes: back, no: 'Tidak jadi', danger: true,
    run: () => { void desk.track(`${i.name} dipakai lagi`, async () => { await undoRelease(i); onChanged(); }); },
  });
  const remove = () => {
    const shut = [i.day, ...i.posted.map((p) => p.day)].map((d) => d.slice(0, 7)).find((ym) => closed.includes(ym));
    if (shut) { desk.say({ text: `${i.name} tidak bisa dihapus karena buku ${monthName(shut)} sudah ditutup. Pakai ${A ? 'Jual atau berhenti' : 'Berhenti lebih awal'}.`, error: true }); return; }
    desk.confirm({
      title: `Hapus ${i.name}?`, yes: 'Hapus', no: 'Tidak jadi', danger: true,
      body: `Pembelian ${money(i.price)}${done ? ` dan ${done} catatan beban bulanan` : ''} dihapus dari pembukuan, dan ${KAS_TEXT[i.kas]} bertambah lagi. Pakai ini hanya kalau salah catat. ${A ? 'Kalau barangnya dijual atau rusak, pakai Jual atau berhenti.' : 'Kalau langganannya dihentikan, pakai Berhenti lebih awal.'}`,
      run: () => { void desk.track(`${i.name} dihapus`, async () => { await deleteAsset(i); onChanged(); onClose(); }); },
    });
  };
  return (
    <Panel id={i.id} title={i.name} line={`${A ? 'Aset tetap' : 'Biaya dibayar di muka'}, ${i.code}`} label="Rincian" mobile={desk.mobile} covered={covered} rowId={`kbi-as-${i.id}`} onClose={onClose}>
      <div className="kbi-fi-total">
        <span>{!e ? 'Nilai sekarang' : gain ? (A ? `${gainWord(i)} pelepasan aset` : gain > 0 ? 'Laba dari uang yang kembali' : 'Sisa yang jadi beban') : A ? 'Dilepas tanpa laba atau rugi' : 'Berhenti tanpa beban tambahan'}</span>
        <strong className="kbi-sd-num">{money(e ? Math.abs(gain) : i.value)}</strong>
        <span className="kbi-sd-num">{e ? `${endText(i)}.` : spent ? `Dari ${money(i.price)}, semua ${i.life} bulan sudah dicatat.` : `Dari ${money(i.price)}, ${used(i)} sudah dicatat. ${endText(i)}.`}</span>
        <Bar item={i} />
      </div>
      <div className="kbi-as-acts">
        {e ? <button type="button" className="kbi-sd-btn kbi-sd-btn--big" disabled={desk.busy} onClick={undo}>{back}</button> : (
          <>
            <button type="button" className="kbi-sd-btn kbi-sd-btn--big" onClick={onEdit}>Ubah</button>
            {(A || !spent) && <button type="button" className="kbi-sd-btn kbi-sd-btn--big" onClick={onRelease}>{A ? 'Jual atau berhenti' : 'Berhenti lebih awal'}</button>}
            <button type="button" className="kbi-sd-link" data-tone="red" disabled={desk.busy} onClick={remove}>Hapus</button>
          </>
        )}
      </div>
      <ul className="kbi-ex-rows kbi-sd-num kbi-as-info">{info.map(([t, v]) => <li key={t}><span>{t}</span><b>{v}</b></li>)}</ul>
      <div>
        <h3>Beban bulanan</h3>
        <ul className="kbi-ex-rows kbi-sd-num">
          {(all ? rows : short).map((m) => {
            const p = m.posted, last = !e && p && m.ym === i.posted[done - 1].ym && !closed.includes(p.day.slice(0, 7)), next = m.ym === rows[done]?.ym;
            const state = p ? (p.day.slice(0, 7) === m.ym ? 'Dicatat' : `Dicatat di ${monthName(p.day.slice(0, 7))}`) : m.state === 'siap' ? 'Siap dicatat' : next && `${m.ym}-28` > now ? `Bisa dicatat mulai ${dayText(`${m.ym}-28`, m.ym.slice(0, 4) !== now.slice(0, 4))}` : 'Belum';
            return (
              <li key={m.ym} className="kbi-as-month">
                <button type="button" aria-expanded={month === m.ym} onClick={() => setMonth(month === m.ym ? '' : m.ym)}><b>{monthName(m.ym)}</b><span className="kbi-sd-sub">{state}</span></button>
                <b>{money(m.cents)}</b>
                {last && <button type="button" className="kbi-sd-link" disabled={desk.busy} aria-label={`Batalkan beban ${monthName(m.ym)}`} onClick={() => cancel(m.ym, m.cents)}>Batalkan</button>}
                {month === m.ym && (
                  <div>
                    <span>{accName(i.acc.expense)}<b>debit {money(m.cents)}</b></span><span>{accName(i.acc.contra)}<b>kredit {money(m.cents)}</b></span>
                    {p && <span className="kbi-sd-sub">Jurnal {p.journalId}, {dayText(p.day)}</span>}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        {!rows.length && <p className="kbi-ex-off">Belum ada bulan yang dicatat.</p>}
        {rows.length > short.length && <button type="button" className="kbi-sd-link kbi-ac-all" onClick={() => { setAll(!all); setMonth(''); }}>{all ? 'Tampilkan yang terbaru saja' : `Lihat semua ${rows.length} bulan`}</button>}
      </div>
    </Panel>
  );
};

export const AssetsTab: React.FC = () => {
  const desk = useDesk(), { say } = desk, now = today();
  const assets = useCol('fixedAssets', say), prepaid = useCol('amortizations', say), coa = useCol('coa', say), closings = useCol('periodClosings', say);
  const [open, setOpen] = useState(''), [showDone, setShowDone] = useState(false), [win, setWin] = useState<'tambah' | 'ubah' | 'lepas' | null>(null), [last, setLast] = useState<Recorded | null>(null);
  const ready = !!assets && !!prepaid && !!closings, items = useMemo(() => readItems(assets || [], prepaid || []), [assets, prepaid]), closed = useMemo(() => closedIds(closings), [closings]);
  const live = items.filter((i) => !isDone(i)), group = (k: AssetItem['kind']) => live.filter((i) => i.kind === k), over = items.filter(isDone), item = items.find((i) => i.id === open), due = useMemo(() => allDue(items, now, closed), [items, now, closed]);
  const sum = (list: AssetItem[]) => list.reduce((n, i) => n + i.value, 0), names = useMemo(() => new Map((coa || []).map((a) => [String(a.code), String(a.name)])), [coa]);
  // Pesannya jadi bilah hijau di atas daftar, bukan pesan bawah
  const quiet = async (work: () => Promise<unknown>) => { if (await desk.track('', work)) say(null); };
  const record = () => quiet(async () => setLast(await recordDues(items, now)));
  const undo = () => quiet(async () => { if (last) await undoMonths(last.items); setLast(null); });
  const idle = !due.count && !last ? idleText(items, now) : '';

  const card = (title: string, hint: string, first: string, list: AssetItem[], empty: string) => (
    <section className="kbi-sd-card" aria-label={title}>
      <div className="kbi-sd-card__head kbi-as-head"><h2>{title}</h2><p>{hint}</p>{list.length > 0 && <b className="kbi-sd-num kbi-ac-sum">{money(sum(list))}</b>}</div>
      {list.length ? <Table list={list} first={first} open={open} onOpen={setOpen} /> : <p className="kbi-sd-empty">{empty}</p>}
    </section>
  );
  return (
    <>
      <Page
        title="Aset & Amortisasi" sub={ready ? <span className="kbi-sd-num">Nilai di Neraca {money(sum(live))}</span> : 'Memuat…'} mobile={desk.mobile}
        actions={<button type="button" className="kbi-sd-btn kbi-sd-btn--big kbi-sd-btn--solid" disabled={!ready} onClick={() => setWin('tambah')}>Tambah</button>}
      >
        {ready && due.count > 0 && (
          <div className="kbi-ex-warn kbi-as-band kbi-sd-num"><p><b>{spanText(due.from, due.to)} siap dicatat</b><br />{due.count} beban, {money(due.cents)}</p><button type="button" className="kbi-sd-btn kbi-sd-btn--big kbi-sd-btn--solid" disabled={desk.busy} onClick={() => void record()}>{desk.busy ? 'Mencatat…' : due.from === due.to ? `Catat ${monthName(due.from).split(' ')[0]}` : 'Catat semua'}</button></div>
        )}
        {ready && !due.count && last && (
          <div className="kbi-ex-warn kbi-as-band kbi-sd-num" data-ok role="status"><p><b>{spanText(last.from, last.to)} sudah dicatat</b><br />{last.count} beban, {money(last.cents)}</p><button type="button" className="kbi-sd-btn kbi-sd-btn--big" disabled={desk.busy} onClick={() => void undo()}>Batalkan</button></div>
        )}
        {ready && idle && <p className="kbi-ex-note kbi-sd-num">{idle}</p>}
        <div className="kbi-sd-body" data-open={(item && !desk.mobile) || undefined}>
          <div className="kbi-sd-list">
            {!ready ? <section className="kbi-sd-card kbi-sd-wait" role="status">Memuat aset…</section> : (
              <>
                {card('Aset tetap', 'Laptop, printer, rak', 'Barang', group('aset'), 'Belum ada aset. Barang yang dipakai bertahun-tahun dicatat di sini lewat tombol Tambah.')}
                {card('Biaya dibayar di muka', 'Langganan dan sewa', 'Biaya', group('muka'), 'Belum ada langganan atau sewa yang dibayar di muka.')}
                {over.length > 0 && (
                  <section className="kbi-sd-card" aria-label="Sudah selesai">
                    <div className="kbi-sd-card__head"><h2>Sudah selesai</h2><span className="kbi-sd-num">{over.length}</span><button type="button" className="kbi-sd-btn kbi-as-more" aria-expanded={showDone} onClick={() => setShowDone(!showDone)}>{showDone ? 'Tutup' : 'Lihat'}</button></div>
                    {showDone && <Table list={over} first="Barang" done open={open} onOpen={setOpen} />}
                  </section>
                )}
              </>
            )}
          </div>
          {item && <Detail key={item.id} item={item} desk={desk} now={now} closed={closed} accName={(c) => names.get(c) || c} covered={!!win || desk.asking} onClose={() => setOpen('')} onEdit={() => setWin('ubah')} onRelease={() => setWin('lepas')} onChanged={() => setLast(null)} />}
        </div>
      </Page>
      {(win === 'tambah' || (win === 'ubah' && item)) && <AssetForm item={win === 'ubah' ? item : undefined} closed={closed} covered={desk.asking} onClose={() => setWin(null)} onDone={(text, id) => { setWin(null); setOpen(id); setLast(null); say(text); }} />}
      {win === 'lepas' && item && <ReleaseForm item={item} closed={closed} covered={desk.asking} onClose={() => setWin(null)} onDone={(text) => { setWin(null); setLast(null); setShowDone(true); say(text); }} />}
      {desk.layer(!!win || !!item)}
    </>
  );
};
