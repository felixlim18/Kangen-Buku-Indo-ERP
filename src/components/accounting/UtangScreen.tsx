// Utang menurut mata uangnya: pinjaman Rupiah, pinjaman NT$, lalu penjual dan orang lain.
import React, { useMemo, useState } from 'react';
import { cancelDebtPay, deleteLoan } from '../../lib/accounting-posting';
import type { Kas } from '../../lib/bank-kas';
import { unlisted, type Debt, type DebtPay } from '../../lib/debts';
import { KAS_TEXT, nt, ntExact, rpText, shortDay } from '../../lib/expense-list';
import { CardHead, Panel } from '../expenses/shared';
import type { CardBill } from '../../lib/card';
import { CARD_OPEN, CardPanel, CardSection, MatchWindow, PayBillWindow } from './CardScreen';
import { leftOf, money, MoneyWindow, nameOf, type MoneyStart } from './MoneyWindow';
import { Screen, type ScreenProps } from './parts';

const sum = (list: Debt[], f: (d: Debt) => number) => list.reduce((n, d) => n + f(d), 0);
const borrowed = (d: Debt) => (d.cur === 'idr' ? d.totalIdr : d.total), paidOf = (d: Debt) => (d.cur === 'idr' ? d.paidIdr : d.paid);

const Table: React.FC<{ list: Debt[]; open: string; now: string; showWho?: boolean; onOpen: (id: string) => void }> = ({ list, open, now, showWho, onOpen }) => (
  <table data-kbi-own className="kbi-ex-t kbi-ac-debts">
    <thead><tr><th scope="col">{showWho ? 'Utang' : 'Pinjaman'}</th><th scope="col" className="r x2" style={{ width: '22%' }}>Dipinjam</th><th scope="col" className="r x2" style={{ width: '22%' }}>Sudah dibayar</th><th scope="col" className="r" style={{ width: '27%', minWidth: 130 }}>Sisa</th></tr></thead>
    <tbody>
      {list.map((d) => (
        <tr key={d.id} data-pick className={open === d.id ? 'is-open' : undefined} onClick={() => onOpen(open === d.id ? '' : d.id)}>
          <th scope="row"><button type="button" id={`kbi-ut-${d.id}`} className="kbi-sd-title kbi-sd-cut" aria-expanded={open === d.id}>{nameOf(d, now)}</button><span className="kbi-sd-sub kbi-sd-num kbi-sd-cut">{showWho && !d.owner ? `${d.who}, ` : ''}{d.kind === 'po' ? shortDay(d.day, now) : d.code}</span></th>
          <td className="r x2 kbi-sd-num">{money(d.cur, borrowed(d))}</td><td className="r x2 kbi-sd-num">{paidOf(d) ? money(d.cur, paidOf(d)) : '–'}</td>
          <td className="r kbi-sd-num"><b>{d.open ? money(d.cur, leftOf(d)) : 'Lunas'}</b>{d.open && d.cur === 'idr' && <span className="kbi-sd-sub">dicatat {nt(d.left)}</span>}</td>
        </tr>
      ))}
    </tbody>
  </table>
);

export const UtangScreen: React.FC<ScreenProps> = ({ desk, led, tab, setTab, can }) => {
  const [open, setOpen] = useState(''), [done, setDone] = useState(false), [win, setWin] = useState<{ start: MoneyStart; debts: Debt[] } | null>(null), [cardWin, setCardWin] = useState<'match' | CardBill | null>(null);
  const now = led?.now || '', all = led?.debts || [], due = useMemo(() => all.filter((d) => d.open), [all]), settled = useMemo(() => all.filter((d) => !d.open).reverse(), [all]);
  const mine = due.filter((d) => d.owner), others = due.filter((d) => !d.owner), d = all.find((x) => x.id === open), lost = d ? unlisted(d) : 0, cardId = open.startsWith(CARD_OPEN) ? open : '';
  const pay = (x: Debt) => setWin({ debts: [x], start: { mode: 'out', choose: false, pick: x.id, kas: x.cur, amount: x.cur === 'idr' ? x.leftIdr : x.left / 100 } });
  const cancel = (x: Debt, p: DebtPay) => desk.confirm({
    title: 'Batalkan pembayaran ini?', body: `${money(p.kas, p.cash)}, ${shortDay(p.day, now)}. Jurnalnya dihapus, uangnya kembali ke ${KAS_TEXT[p.kas]}, dan utangnya bertambah lagi. Pembayaran lain tidak berubah.`, yes: 'Batalkan pembayaran', no: 'Tidak jadi', danger: true,
    run: () => { void desk.track('Pembayaran dibatalkan', () => cancelDebtPay(x, p)); },
  });
  const remove = (x: Debt) => desk.confirm({
    title: 'Hapus pinjaman ini?', body: `${x.code}, ${money(x.cur, borrowed(x))}. Jurnalnya ikut dihapus dan uangnya keluar lagi dari kas. Pakai hanya kalau salah catat.`, yes: 'Hapus', no: 'Tidak jadi', danger: true,
    run: () => { void desk.track('Pinjaman dihapus', async () => { await deleteLoan(x); setOpen(''); }); },
  });
  const group = (cur: Kas, title: string) => {
    const list = mine.filter((x) => x.cur === cur), total = cur === 'idr' ? rpText(sum(list, (x) => x.leftIdr)) : ntExact(sum(list, (x) => x.left));
    return (
      <section key={cur} className="kbi-sd-card" aria-label={title}>
        <div className="kbi-sd-card__head kbi-ac-dh">
          <h2>{title}</h2><p className="kbi-sd-num">{list.length ? `${list.length} pinjaman dari Felix${cur === 'idr' ? `, di Neraca ${nt(sum(list, (x) => x.left))}` : ''}` : 'Tidak ada'}</p>
          {list.length > 0 && <><b className="kbi-sd-num kbi-ac-sum">{total}</b><button type="button" className="kbi-sd-btn" aria-label={`Bayar ${title}`} onClick={() => setWin({ debts: list, start: { mode: 'out', choose: false, pick: cur, kas: cur } })}>Bayar</button></>}
        </div>
        {list.length > 0 && <Table list={list} open={open} now={now} onOpen={setOpen} />}
      </section>
    );
  };

  return (
    <>
      <Screen
        title="Utang" sub={led ? <span className="kbi-sd-num">Total di Neraca {nt(sum(due, (x) => x.left) + led.card.owed)}</span> : 'Memuat…'} tab={tab} setTab={setTab} can={can} desk={desk}
        actions={<button type="button" className="kbi-sd-btn kbi-sd-btn--big kbi-sd-btn--solid" disabled={!led} onClick={() => setWin({ debts: [], start: { mode: 'in', choose: false, kas: 'ntd' } })}>Tambah pinjaman</button>}
      >
        <div className="kbi-sd-body" data-open={((d || cardId) && !desk.mobile) || undefined}>
          <div className="kbi-sd-list">
            {!led ? <section className="kbi-sd-card kbi-sd-wait" role="status">Memuat utang…</section> : (
              <>
                <CardSection card={led.card} now={now} open={open} onOpen={setOpen} onMatch={() => setCardWin('match')} onPay={setCardWin} />
                {group('idr', 'Utang Rupiah')}
                {group('ntd', 'Utang NT$')}
                <section className="kbi-sd-card" aria-label="Penjual dan orang lain">
                  <CardHead title="Penjual dan orang lain" hint={others.length ? `${others.length} belum lunas` : 'PO yang belum dibayar muncul di sini'} right={others.length ? nt(sum(others, (x) => x.left)) : undefined} />
                  {others.length > 0 && <Table list={others} open={open} now={now} showWho onOpen={setOpen} />}
                </section>
                {settled.length > 0 && (
                  <section className="kbi-sd-card" aria-label="Sudah lunas">
                    <div className="kbi-sd-card__head kbi-ac-dh"><h2>Sudah lunas</h2><p className="kbi-sd-num">{settled.length} pinjaman, {nt(sum(settled, (x) => x.total))}</p><button type="button" className="kbi-sd-btn" aria-expanded={done} onClick={() => setDone(!done)}>{done ? 'Tutup' : 'Lihat'}</button></div>
                    {done && <Table list={settled} open={open} now={now} showWho onOpen={setOpen} />}
                  </section>
                )}
              </>
            )}
          </div>
          {led && cardId && <CardPanel card={led.card} id={cardId} now={now} closed={led.closed} desk={desk} covered={!!cardWin || desk.asking} onMatch={() => setCardWin('match')} onPay={setCardWin} onClose={() => setOpen('')} />}
          {d && (
            <Panel
              id={d.id} title={nameOf(d, now)} line={[d.who, d.kind === 'loan' ? d.code : '', d.note].filter(Boolean).join(', ')} label="Rincian utang" mobile={desk.mobile} covered={!!win || desk.asking} rowId={`kbi-ut-${d.id}`} onClose={() => setOpen('')}
              acts={d.open ? <button type="button" className="kbi-sd-btn kbi-sd-btn--solid" onClick={() => pay(d)}>{d.kind === 'po' ? 'Bayar PO ini' : 'Bayar pinjaman ini'}</button> : undefined}
            >
              <div className="kbi-fi-total"><span>Sisa</span><strong className="kbi-sd-num">{d.open ? money(d.cur, leftOf(d)) : 'Lunas'}</strong>{d.open && d.cur === 'idr' && <span className="kbi-sd-num">Dicatat {nt(d.left)}, kurs waktu dipinjam <span className="kbi-ac-nb">Rp {Math.round(d.rate).toLocaleString('en-US')}</span></span>}</div>
              <ul className="kbi-ex-rows kbi-sd-num"><li><span>Dipinjam</span><b>{money(d.cur, borrowed(d))}</b></li><li><span>Sudah dibayar</span><b>{paidOf(d) ? money(d.cur, paidOf(d)) : '–'}</b></li></ul>
              <div><h3>Pembayaran</h3>
                {d.pays.length || lost ? (
                  <ul className="kbi-ex-rows">
                    {d.pays.map((p) => (
                      <li key={p.journalId}>
                        <span><b className="kbi-sd-num">{money(p.kas, p.cash)}</b><span className="kbi-sd-sub kbi-sd-num">{shortDay(p.day, now)}, dari {KAS_TEXT[p.kas]}{p.kas !== d.cur ? `. Utang turun ${d.cur === 'idr' ? rpText(p.idr) : ntExact(p.cents)}` : ''}</span></span>
                        {!led!.closed.includes(p.day.slice(0, 7)) && <button type="button" className="kbi-sd-link" disabled={desk.busy} aria-label={`Batalkan pembayaran ${money(p.kas, p.cash)}`} onClick={() => cancel(d, p)}>Batalkan</button>}
                      </li>
                    ))}
                    {lost > 0 && <li><span><b className="kbi-sd-num">{ntExact(lost)}</b><span className="kbi-sd-sub">Pembayaran lama tanpa jurnal sendiri</span></span></li>}
                  </ul>
                ) : <p className="kbi-ex-off">Belum pernah dibayar.</p>}
              </div>
              {d.kind === 'loan' && d.open && !d.paid && !d.pays.length && !led!.closed.includes(d.day.slice(0, 7)) && <div><button type="button" className="kbi-sd-link kbi-ac-all" data-tone="red" disabled={desk.busy} onClick={() => remove(d)}>Hapus, salah catat</button></div>}
            </Panel>
          )}
        </div>
      </Screen>
      {win && led && <MoneyWindow start={win.start} debts={win.debts} all={led.debts} equity={0} cash={led.cash} covered={desk.asking} onClose={() => setWin(null)} onDone={(t) => { setWin(null); desk.say(t); }} />}
      {cardWin === 'match' && led && <MatchWindow card={led.card} covered={desk.asking} onClose={() => setCardWin(null)} onDone={(t) => { setCardWin(null); desk.say(t); }} />}
      {cardWin && cardWin !== 'match' && led && <PayBillWindow b={cardWin} cash={led.cash.ntd} covered={desk.asking} onClose={() => setCardWin(null)} onDone={(t) => { setCardWin(null); desk.say(t); }} />}
      {desk.layer(!!win || !!cardWin || !!d || !!cardId)}
    </>
  );
};
