// Kartu kredit di halaman Utang: yang belum masuk tagihan, riwayat tagihan, mencocokkan, dan membayar. Hitungannya di lib/card.ts.
import React, { useState } from 'react';
import { billDebt, billName, byDay, calcBill, type CardBill, type CardBook, type CardItem } from '../../lib/card';
import { cancelBill, cancelBillPay, payBill, saveBill } from '../../lib/card-posting';
import { BEBAN_KIND, KAS_TEXT, MIN, nt, ntExact, rpText, shortDay } from '../../lib/expense-list';
import { payManualOngkir, saveAd, saveBeban } from '../../lib/expense-posting';
import { formatInputWithCommas } from '../../lib/decimal-utils';
import { visibleItems } from '../../lib/settings-lists';
import { useLists } from '../../lib/settings-store';
import { Field, FormWindow, num, Panel, today, type Desk } from '../expenses/shared';

/** Pilihan di halaman Utang yang milik kartu kredit: yang belum masuk tagihan, atau satu tagihan */
export const CARD_OPEN = 'kartu', billKey = (id: string) => `kartu-${id}`;
const cents = (text: string) => Math.round(num(text) * 100);
const signed = (v: number) => (v === 0 ? 'NT$ 0' : `${v < 0 ? MIN : '+'} ${ntExact(Math.abs(v))}`);
const rp = (v: number) => (v < 0 ? `${MIN}${rpText(-v)}` : rpText(v));
/** Tanggal yang sama bulan depan; 31 Januari jadi 28 atau 29 Februari */
const nextMonth = (day: string): string => {
  const [y, m, d] = day.split('-').map(Number), last = new Date(y, m + 1, 0), to = new Date(y, m, Math.min(d, last.getDate()));
  return `${to.getFullYear()}-${String(to.getMonth() + 1).padStart(2, '0')}-${String(to.getDate()).padStart(2, '0')}`;
};

// ===================================================================== Daftar
export const CardSection: React.FC<{ card: CardBook; now: string; open: string; onOpen: (key: string) => void; onMatch: () => void; onPay: (b: CardBill) => void }> = ({ card, now, open, onOpen, onMatch, onPay }) => {
  const [all, setAll] = useState(false), due = card.due[0], bills = all ? card.bills : card.bills.slice(0, 6);
  const row = (key: string, title: string, sub: string, state: React.ReactNode, total: number, note = '') => (
    <tr key={key} data-pick className={open === key ? 'is-open' : undefined} onClick={() => onOpen(open === key ? '' : key)}>
      <th scope="row"><button type="button" id={`kbi-ut-${key}`} className="kbi-sd-title kbi-sd-cut" aria-expanded={open === key}>{title}</button><span className="kbi-sd-sub kbi-sd-num kbi-sd-cut">{sub}</span><span className="kbi-sd-sub kbi-sd-num kbi-ac-st-in">{state}</span></th>
      <td className="kbi-sd-num kbi-ac-st">{state}</td><td className="r kbi-sd-num"><b>{ntExact(total)}</b>{note && <span className="kbi-sd-sub">{note}</span>}</td>
    </tr>
  );
  return (
    <section className="kbi-sd-card" aria-label="Utang kartu kredit">
      <div className="kbi-sd-card__head kbi-ac-dh">
        <h2>Utang kartu kredit</h2>
        <p className="kbi-sd-num">{due ? `Tagihan ${billName(due.id)} jatuh tempo ${shortDay(due.due, now)}` : card.bills.length || card.open.length ? 'Tidak ada tagihan yang menunggu dibayar' : 'PO dan biaya yang dibayar dengan kartu kredit muncul di sini'}</p>
        {(card.owed !== 0 || card.open.length > 0) && <b className="kbi-sd-num kbi-ac-sum">{ntExact(card.owed)}</b>}
        {card.open.length > 0 && <button type="button" className="kbi-sd-btn" onClick={onMatch}>Cocokkan tagihan</button>}
        {due && !open && <button type="button" className="kbi-sd-btn" aria-label={`Bayar tagihan ${billName(due.id)}`} onClick={() => onPay(due)}>Bayar</button>}
      </div>
      {(card.open.length > 0 || bills.length > 0) && (
        <table data-kbi-own className="kbi-ex-t kbi-ac-debts">
          <thead><tr><th scope="col">Tagihan</th><th scope="col" className="kbi-ac-st" style={{ width: '30%' }}>Status</th><th scope="col" className="r" style={{ width: '27%' }}>Jumlah</th></tr></thead>
          <tbody>
            {card.open.length > 0 && row(CARD_OPEN, 'Belum masuk tagihan', `${card.open.length} belanja sejak ${shortDay(card.open[0].day, now)}`, 'Menunggu tagihan', card.openCents)}
            {bills.map((b) => row(billKey(b.id), `Tagihan ${billName(b.id)}`, `Cetak ${shortDay(b.cut, now)}, ${b.items.length} belanja`, b.paid ? <span data-tone="green">Dibayar {shortDay(b.paid.day, now)}</span> : <span data-tone={b.due < now ? 'red' : 'amber'}>Jatuh tempo {shortDay(b.due, now)}</span>, b.total, b.own ? `usaha ${ntExact(billDebt(b))}` : ''))}
          </tbody>
        </table>
      )}
      {!all && card.bills.length > 6 && <button type="button" className="kbi-sd-rest" onClick={() => setAll(true)}>Tampilkan {card.bills.length - 6} tagihan sebelumnya</button>}
    </section>
  );
};

const Items: React.FC<{ items: CardItem[]; now: string }> = ({ items, now }) => (
  <>
    {byDay(items).map((g) => (
      <div key={g.day}><h3 className="kbi-sd-num">{shortDay(g.day, now)}</h3>
        <ul className="kbi-ex-rows">{g.items.map((i) => <li key={i.journalId}><span><b>{i.title}</b><span className="kbi-sd-sub kbi-sd-num">{[i.code, i.idr ? rp(i.idr) : ''].filter(Boolean).join(', ')}</span></span><b className="kbi-sd-num">{ntExact(i.cents)}</b></li>)}</ul>
      </div>
    ))}
  </>
);

export const CardPanel: React.FC<{ card: CardBook; id: string; now: string; closed: string[]; desk: Desk; covered: boolean; onMatch: () => void; onPay: (b: CardBill) => void; onClose: () => void }> = ({ card, id, now, closed, desk, covered, onMatch, onPay, onClose }) => {
  const b = card.bills.find((x) => billKey(x.id) === id), base = { mobile: desk.mobile, covered, rowId: `kbi-ut-${id}`, onClose };
  if (id === CARD_OPEN && card.open.length) return (
    <Panel {...base} id={id} title="Belum masuk tagihan" line="Ikut dicocokkan di tagihan berikutnya" label="Belanja kartu yang belum masuk tagihan" acts={<button type="button" className="kbi-sd-btn kbi-sd-btn--solid" onClick={onMatch}>Cocokkan tagihan</button>}>
      <div className="kbi-fi-total"><span>Jumlah yang dicatat</span><strong className="kbi-sd-num">{ntExact(card.openCents)}</strong><span>Angka pastinya diketahui waktu tagihan datang</span></div>
      <Items items={card.open} now={now} />
    </Panel>
  );
  if (!b) return null;
  const name = billName(b.id), paid = b.paid;
  const unpay = () => desk.confirm({
    title: 'Batalkan pembayaran ini?', body: `Tagihan ${name}. ${ntExact(billDebt(b) + (paid?.priveId ? b.own : 0))} kembali ke ${KAS_TEXT.ntd}${paid?.priveId ? ', catatan privenya ikut dihapus,' : ''} dan utang kartunya bertambah lagi.`, yes: 'Batalkan pembayaran', no: 'Tidak jadi', danger: true,
    run: () => { void desk.track('Pembayaran dibatalkan', () => cancelBillPay(b)); },
  });
  const undo = () => desk.confirm({
    title: `Batalkan tagihan ${name}?`, body: `${b.items.length} belanja di dalamnya kembali ke Belum masuk tagihan. Biaya luar negeri dan selisih kursnya dihapus dari pembukuan.`, yes: 'Batalkan tagihan', no: 'Tidak jadi', danger: true,
    run: () => { void desk.track('Tagihan dibatalkan', async () => { await cancelBill(b); onClose(); }); },
  });
  return (
    <Panel {...base} id={id} title={`Tagihan ${name}`} line={`Cetak ${shortDay(b.cut, now)}, ${paid ? `dibayar ${shortDay(paid.day, now)}` : `jatuh tempo ${shortDay(b.due, now)}`}`} label={`Rincian tagihan ${name}`} acts={paid ? undefined : <button type="button" className="kbi-sd-btn kbi-sd-btn--solid" onClick={() => onPay(b)}>Bayar tagihan ini</button>}>
      <div className="kbi-fi-total"><span>Total tagihan</span><strong className="kbi-sd-num">{ntExact(b.total)}</strong></div>
      <ul className="kbi-ex-rows kbi-sd-num">
        <li><span>{b.items.length} belanja, seperti yang dicatat</span><b>{ntExact(b.est)}</b></li>
        <li><span>Biaya luar negeri</span><b>{signed(b.fee)}</b></li>
        <li><span>Selisih kurs</span><b>{signed(b.gap)}</b></li>
        {b.own > 0 && <li><span>Belanja pribadi{paid && <span className="kbi-sd-sub">{paid.priveId ? 'Dibayar dari kas usaha, dicatat sebagai prive' : 'Dibayar dengan uang pribadi'}</span>}</span><b>{signed(b.own)}</b></li>}
      </ul>
      <Items items={b.items} now={now} />
      {paid ? !closed.includes(paid.day.slice(0, 7)) && <div><button type="button" className="kbi-sd-link kbi-ac-all" data-tone="red" disabled={desk.busy} onClick={unpay}>Batalkan pembayaran</button></div>
        : !closed.includes(b.cut.slice(0, 7)) && <div><button type="button" className="kbi-sd-link kbi-ac-all" data-tone="red" disabled={desk.busy} onClick={undo}>Batalkan tagihan, cocokkan lagi</button></div>}
    </Panel>
  );
};

// ===================================================================== Cocokkan tagihan
const COST = { iklan: 'Iklan', ongkir: 'Ongkir', beban: 'Beban lainnya' };
/** Biaya usaha yang ada di tagihan tapi belum dicatat: langsung masuk Expenses, lalu muncul di daftar belanja */
const CostWindow: React.FC<{ day: string; onClose: () => void }> = ({ day: start, onClose }) => {
  const { lists } = useLists(), sources = visibleItems(lists.campaign).map((i) => i.name);
  const [type, setType] = useState<keyof typeof COST>('iklan'), [day, setDay] = useState(start), [source, setSource] = useState(''), [what, setWhat] = useState(''), [kind, setKind] = useState('admin'), [text, setText] = useState('');
  const from = source || sources[0] || '', amount = num(text), paid = { kas: 'card' as const, amount, rate: 0 };
  const save = async () => {
    if (type === 'iklan') await saveAd({ ...paid, date: day, platform: from, note: '' });
    else if (type === 'ongkir') await payManualOngkir({ ...paid, date: day, kurir: '', note: what });
    else await saveBeban({ ...paid, date: day, what, kind });
    onClose();
  };
  return (
    <FormWindow title="Catat biaya usaha" sub="Untuk biaya di tagihan yang belum dicatat. Masuk ke Expenses, dibayar dengan kartu kredit." yes="Simpan biaya" ready={amount > 0 && !!day && (type === 'iklan' ? !!from : !!what.trim())} onClose={onClose} onSave={save}>
      <div className="kbi-fi-two">
        <Field label="Jenis biaya"><select className="kbi-sd-in" value={type} onChange={(e) => setType(e.target.value as keyof typeof COST)}>{Object.entries(COST).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></Field>
        <Field label="Tanggal"><input type="date" required className="kbi-sd-in kbi-sd-num" value={day} onChange={(e) => setDay(e.target.value)} /></Field>
        {type === 'iklan' ? <Field label="Sumber iklan"><select className="kbi-sd-in" value={from} onChange={(e) => setSource(e.target.value)}>{sources.map((s) => <option key={s}>{s}</option>)}</select></Field>
          : <Field label={type === 'ongkir' ? 'Untuk kiriman apa' : 'Untuk apa'}><input className="kbi-sd-in" autoComplete="off" value={what} onChange={(e) => setWhat(e.target.value)} /></Field>}
        <Field label="Jumlah (NT$)"><input className="kbi-sd-in kbi-sd-num" inputMode="decimal" autoComplete="off" placeholder="0" value={text} onChange={(e) => setText(formatInputWithCommas(e.target.value))} /></Field>
        {type === 'beban' && <Field label="Kategori"><select className="kbi-sd-in" value={kind} onChange={(e) => setKind(e.target.value)}>{Object.entries(BEBAN_KIND).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></Field>}
      </div>
      <p className="kbi-sd-sub">Perlengkapan dicatat di menu Perlengkapan, pilih Kartu kredit, supaya stoknya ikut bertambah.</p>
    </FormWindow>
  );
};

export const MatchWindow: React.FC<{ card: CardBook; covered: boolean; onClose: () => void; onDone: (text: string) => void }> = ({ card, covered, onClose, onDone }) => {
  const now = today(), last = card.bills[0];
  const [cut, setCutRaw] = useState(last ? nextMonth(last.cut) : now), [due, setDue] = useState(last ? nextMonth(last.due) : ''), [pick, setPick] = useState<Record<string, boolean>>({});
  const [total, setTotal] = useState(''), [fee, setFee] = useState(''), [own, setOwn] = useState(''), [cost, setCost] = useState(false);
  // Tanggal cetak yang baru mencentang ulang; yang dipilih sendiri untuk tanggal lama tidak berlaku lagi
  const setCut = (v: string) => { if (v !== cut) { setCutRaw(v); setPick({}); } };
  const on = (i: CardItem) => pick[i.journalId] ?? i.day <= cut;
  const items = card.open.filter(on), input = { cut, due, total: cents(total), fee: cents(fee), own: cents(own), items }, c = calcBill(input);
  const twice = card.bills.some((b) => b.id === cut.slice(0, 7)), stop = twice ? `Tagihan ${billName(cut.slice(0, 7))} sudah dicocokkan` : c.stop, known = input.total > 0 && items.length > 0 && c.real > 0, idr = items.reduce((n, i) => n + i.idr, 0);
  const money = (label: string, value: string, set: (v: string) => void, hint?: string) => (
    <Field label={label}><input className="kbi-sd-in kbi-sd-num" inputMode="decimal" autoComplete="off" placeholder="0" value={value} onChange={(e) => set(formatInputWithCommas(e.target.value.replace(/-/g, '')))} />{hint && <span className="kbi-sd-sub">{hint}</span>}</Field>
  );
  return (
    <>
      <FormWindow
        title={`Cocokkan tagihan ${/^\d{4}-\d{2}/.test(cut) ? billName(cut.slice(0, 7)) : 'kartu'}`} sub={last ? `Terakhir dicocokkan: tagihan ${billName(last.id)}, cetak ${shortDay(last.cut, now)}, ${last.items.length} belanja.` : 'Samakan utang kartu di ERP dengan tagihan dari bank.'}
        yes="Simpan tagihan" ready={!stop} wide covered={covered || cost} onClose={onClose} onSave={async () => { const id = await saveBill(input); onDone(`Tagihan ${billName(id)} tersimpan, jatuh tempo ${shortDay(due, now)}`); }}
      >
        <div className="kbi-ac-match">
          <div>
            <div className="kbi-fi-two">
              <Field label="Tanggal cetak tagihan"><input type="date" required className="kbi-sd-in kbi-sd-num" value={cut} onChange={(e) => setCut(e.target.value)} /></Field>
              <Field label="Jatuh tempo"><input type="date" required className="kbi-sd-in kbi-sd-num" value={due} onChange={(e) => setDue(e.target.value)} /></Field>
            </div>
            <div className="kbi-ac-match__head"><h3>Belanja yang belum masuk tagihan</h3><p>Centang yang ada di tagihan bank. Yang tidak dicentang muncul lagi di tagihan berikutnya.</p></div>
            {byDay(card.open).map((g) => (
              <section key={g.day} aria-label={shortDay(g.day, now)}>
                <div className="kbi-ac-match__day kbi-sd-num"><span>{shortDay(g.day, now)}, {g.items.length} belanja</span><b>{ntExact(g.cents)}</b></div>
                {g.items.map((i) => {
                  const yes = on(i);
                  return (
                    <label key={i.journalId} className="kbi-ac-match__row" data-on={yes || undefined}>
                      <input type="checkbox" checked={yes} onChange={() => setPick({ ...pick, [i.journalId]: !yes })} />
                      <span><b>{i.title}</b><span className="kbi-sd-sub kbi-sd-num">{[i.code, i.idr ? rp(i.idr) : ''].filter(Boolean).join(', ')}</span>
                        {!yes ? <span className="kbi-sd-sub" data-tone="amber">{i.day > cut ? 'Sesudah tanggal cetak, ikut tagihan berikutnya' : 'Tidak dicentang, ikut tagihan berikutnya'}</span> : last && i.day <= last.cut && <span className="kbi-sd-sub">Tersisa dari tagihan sebelumnya</span>}</span>
                      <span className="kbi-sd-num">{ntExact(i.cents)}</span>
                    </label>
                  );
                })}
              </section>
            ))}
            <div className="kbi-ac-match__sum kbi-sd-num"><span>{items.length} belanja dicentang{idr ? `, ${rp(idr)}` : ''}</span><b>{ntExact(c.est)}</b></div>
            <button type="button" className="kbi-sd-btn" onClick={() => setCost(true)}>Catat biaya yang belum tercatat</button>
          </div>
          <div>
            {money('Total tagihan (NT$)', total, setTotal)}
            {money('Biaya luar negeri (NT$)', fee, setFee, 'Biasanya tertulis terpisah di tagihan. Kosongkan kalau tidak ada.')}
            {money('Belanja pribadi (NT$)', own, setOwn, 'Belanja sendiri dengan kartu yang sama. Tidak masuk biaya usaha.')}
            <ul className="kbi-ex-rows kbi-sd-num">
              <li><span>Dicatat waktu membeli</span><b>{ntExact(c.est)}</b></li>
              <li><span>Biaya luar negeri<span className="kbi-sd-sub">Masuk beban lain-lain</span></span><b>{signed(input.fee)}</b></li>
              <li><span>Selisih kurs<span className="kbi-sd-sub">{known && c.bankRate ? `Kurs bank Rp ${Math.round(c.bankRate).toLocaleString('en-US')}, dicatat Rp ${Math.round(c.bookRate).toLocaleString('en-US')}` : 'Dihitung otomatis'}</span></span><b>{known ? signed(c.gap) : '–'}</b></li>
              <li><span><b>Utang usaha ke bank</b>{input.own > 0 && <span className="kbi-sd-sub">Di luar belanja pribadi {ntExact(input.own)}</span>}</span><b>{known ? ntExact(c.debt) : '–'}</b></li>
            </ul>
            <p className="kbi-fi-calc kbi-ac-calc kbi-sd-num" data-tone={stop || c.wide ? 'amber' : undefined} aria-live="polite">{stop ? `${stop}.` : c.wide ? `Selisihnya ${ntExact(Math.abs(c.gap))}, lebih besar dari biasanya. Cek belanja yang dicentang.` : 'Cocok dengan tagihan, siap disimpan. Modal buku tidak berubah.'}</p>
          </div>
        </div>
      </FormWindow>
      {cost && <CostWindow day={cut && cut < now ? cut : now} onClose={() => setCost(false)} />}
    </>
  );
};

// ===================================================================== Bayar
export const PayBillWindow: React.FC<{ b: CardBill; cash: number; covered: boolean; onClose: () => void; onDone: (text: string) => void }> = ({ b, cash, covered, onClose, onDone }) => {
  const [day, setDay] = useState(today()), [withOwn, setWithOwn] = useState(false), debt = billDebt(b), out = debt + (withOwn ? b.own : 0), poor = out > cash, name = billName(b.id);
  return (
    <FormWindow title={`Bayar tagihan ${name}`} sub={`Dibayar penuh dari ${KAS_TEXT.ntd}.`} yes="Simpan pembayaran" ready={!!day && !poor} covered={covered} onClose={onClose} onSave={async () => { await payBill(b, { day, withOwn }); onDone(`Tagihan ${name} lunas`); }}>
      <div className="kbi-fi-two">
        <Field label="Tanggal bayar"><input type="date" required min={b.cut} max={today()} className="kbi-sd-in kbi-sd-num" value={day} onChange={(e) => setDay(e.target.value)} /></Field>
        <Field label="Keluar dari kas"><output className="kbi-ac-out kbi-sd-num">{ntExact(out)}</output></Field>
      </div>
      {b.own > 0 && (
        <fieldset className="kbi-ac-opts" aria-label="Belanja pribadi">
          {([[false, 'Belanja pribadi dibayar dengan uang pribadi', `Kas usaha hanya membayar ${ntExact(debt)}`], [true, 'Belanja pribadi ikut dibayar dari kas usaha', `${ntExact(b.own)} dicatat sebagai prive`]] as [boolean, string, string][]).map(([v, t, s]) => <label key={t}><input type="radio" name="kbi-ac-own" checked={withOwn === v} onChange={() => setWithOwn(v)} /><span><b>{t}</b><span className="kbi-sd-sub kbi-sd-num">{s}</span></span></label>)}
        </fieldset>
      )}
      <p className="kbi-fi-calc kbi-ac-calc kbi-sd-num" data-tone={poor ? 'red' : undefined} aria-live="polite">{poor ? `Kasnya tidak cukup. Saldonya sekarang ${ntExact(cash)}.` : `Utang kartu turun ${nt(debt)}.${withOwn ? ` Prive bertambah ${nt(b.own)}.` : ''}`}</p>
    </FormWindow>
  );
};
