// Jendela kecil Salah Kirim: isi resi return, uang selisih, ganti pilihan, batalkan, dan SO susulan.
// WrongShipHost memilih jendela yang terbuka; dipakai Sales Orders (desktop dan HP) dan Penerimaan Transfer.
import React, { useId, useState } from 'react';
import { ArrowLeftRight, Banknote, CircleAlert, Loader2, ShoppingBag, Undo2 } from 'lucide-react';
import type { ExtraBill, SalesOrder, WrongShipChoice } from '../../../types';
import { toLocalDateStr } from '../../../lib/date-utils';
import { formatInputWithCommas, formatNTDShort } from '../../../lib/decimal-utils';
import { displayCode, displayName } from '../../../lib/sales-row-view';
import { billRp, ntd, num, parseAmount, planReceive, roundedRp, rupiah, type Cash } from '../../../lib/transfer-income';
import { bodyBefore, cancelBlock, canEraseBill, changeBlock, CHOICE_TEXT, planBuyAgain, planWrongShip, tagCode, type Block } from '../../../lib/wrong-ship';
import { cancelWrongShip, changeWrongShip, createBuyAgain, dropBill, payBill, saveReturnResi, undoBill } from '../../../lib/wrong-ship-posting';
import { cancelEffects, changeEffects, namesOf } from '../../../lib/wrong-ship-view';
import { useIncomeEnv } from '../../income/useIncomeEnv';
import { ActionWindow, type ActionWindowProps } from '../desktop/ActionWindow';
import { Cover } from '../desktop/parts';
import { BUY_START, buyInput, BuyPart, Check, Option, WrongShipWindow, type BuyState, type WrongEnv } from './WrongShipWindow';

/** Jendela yang sedang terbuka. `billId` = uang selisih yang dimaksud. */
export type WrongOpen =
  | { kind: 'start' | 'change' | 'cancel' | 'resi' | 'again'; id: string }
  | { kind: 'pay' | 'undo' | 'drop'; id: string; billId: string }
  | { kind: 'block'; id: string; block: Block };

interface Common { order: SalesOrder; env: WrongEnv; onDone: (text: string) => void; onClose: () => void; onOpenOrder: (id: string) => void }

/** Kerangka: satu tombol simpan yang terkunci selama menyimpan. Galat tampil di dalam jendela. */
const Small: React.FC<Pick<ActionWindowProps, 'tone' | 'icon' | 'title' | 'sub' | 'width'> & {
  yes: string; no?: string; danger?: boolean; disabled?: boolean; run: () => Promise<void> | void; onClose: () => void; children?: React.ReactNode;
}> = ({ yes, no = 'Batal', danger, disabled, run, onClose, children, ...win }) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const id = useId();
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || disabled) return;
    setBusy(true); setError('');
    try { await run(); } catch (err: any) { console.error(err); setError(err?.message || String(err)); setBusy(false); }
  };
  return (
    <ActionWindow
      {...win} busy={busy} onClose={onClose}
      foot={<>
        <button type="button" className="kbi-sd-btn" disabled={busy} onClick={onClose}>{no}</button>
        <button type="submit" form={id} className={`kbi-sd-btn ${danger ? 'kbi-sd-btn--danger' : 'kbi-sd-btn--solid'}`} disabled={busy || disabled}>
          {busy ? <><Loader2 size={16} className="animate-spin" />Menyimpan…</> : yes}
        </button>
      </>}
    >
      <form id={id} className="kbi-ws-form2" onSubmit={submit}>
        {children}
        {error && <p className="kbi-ws-err" role="alert">{error}</p>}
      </form>
    </ActionWindow>
  );
};
const BookCard: React.FC<{ title: string; line: string; cover?: string; titles?: number; amount?: string }> = ({ title, line, cover, titles = 1, amount }) => (
  <div className="kbi-sd-ordercard" style={{ margin: 0 }}>
    <Cover src={cover} titles={titles} small />
    <div className="kbi-sd-ordercard__text"><b>{title}</b><span>{line}</span></div>
    {amount && <strong className="kbi-sd-ordercard__amount">{amount}</strong>}
  </div>
);
const Field: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => <label className="kbi-ws-field"><span>{label}</span>{children}</label>;
const physicalOf = (o: SalesOrder, env: WrongEnv) =>
  (env.stockOf && o.wrongShip ? Object.fromEntries([...o.wrongShip.wanted, ...o.wrongShip.sent].map((b) => [b.bookId, env.stockOf!(b.bookId)])) : undefined);

/** Yang menghalangi, dan tombol ke SO yang harus dibereskan dulu */
export const BlockWindow: React.FC<{ block: Block; code: string; onOpen?: () => void; onClose: () => void }> = ({ block, code, onOpen, onClose }) => (
  <ActionWindow
    tone="red" icon={<CircleAlert size={18} />} title={block.title} sub={code} onClose={onClose}
    foot={<>
      <button type="button" className={`kbi-sd-btn ${onOpen ? '' : 'kbi-sd-btn--solid'}`} onClick={onClose}>Tutup</button>
      {onOpen && <button type="button" className="kbi-sd-btn kbi-sd-btn--solid" onClick={onOpen}>Buka {block.openCode}</button>}
    </>}
  >
    {block.text && <p>{block.text}</p>}
  </ActionWindow>
);

const ResiWindow: React.FC<Common> = ({ order: o, onDone, onClose }) => {
  const [orderNumber, setOrderNumber] = useState(o.orderNumber || '');
  const [resi, setResi] = useState(String(o.shipment?.shippingNumber || ''));
  const [ongkir, setOngkir] = useState(!!o.returnShipping);
  const pcs = o.items.reduce((n, it) => n + it.qty, 0);
  return (
    <Small
      tone="red" icon={<Undo2 size={18} />} title="Isi resi return" sub={displayCode(o)} yes="Simpan, pindah ke Return" disabled={!orderNumber.trim() || !resi.trim()} onClose={onClose}
      run={async () => { await saveReturnResi(o, { orderNumber, resi, returnShipping: ongkir }); onDone(`${displayCode(o)} pindah ke Return.`); }}
    >
      <BookCard title={namesOf(o.items)} line={`${displayName(o)}, ${pcs} buku harus kembali`} cover={o.items[0]?.bookCover} titles={o.items.length} />
      <Field label="Nomor order return"><input className="kbi-sd-in kbi-sd-num" autoFocus autoComplete="off" value={orderNumber} onChange={(e) => setOrderNumber(e.target.value)} /></Field>
      <Field label="Resi return"><input className="kbi-sd-in kbi-sd-num" autoComplete="off" value={resi} onChange={(e) => setResi(e.target.value)} /></Field>
      <Check on={ongkir} title="Catat ongkir return di Ongkir Transfer" onChange={setOngkir} />
      <p className="kbi-ws-tip">Order ini pindah ke Return. Stok bertambah nanti, waktu kamu tekan Sudah diambil.</p>
    </Small>
  );
};

const PayWindow: React.FC<Common & { bill: ExtraBill }> = ({ order: o, bill, onDone, onClose }) => {
  const { rate, ready, closed } = useIncomeEnv(), into = bill.kind === 'extra', left = bill.cents;
  const [cash, setCash] = useState<Cash>('1101');
  const fill = (c: Cash) => (c === '1102' ? roundedRp(left, rate).toLocaleString('en-US') : num(left));
  const [text, setText] = useState<string | null>(null);
  const [date, setDate] = useState(toLocalDateStr());
  const [note, setNote] = useState('');
  const idr = cash === '1102', shown = text ?? fill(cash), value = parseAmount(shown);
  const plan = planReceive({ left, cash, value, rate, mode: 'tagih' }), amount = plan.cashCents > 0 ? (idr ? rupiah(plan.rp) : ntd(plan.cashCents)) : '';
  const wrong = plan.kind === 'lebih' ? `Lebih besar dari ${ntd(left)}. Cek lagi jumlahnya.` : !into && plan.kind === 'kurang' ? `Yang harus dikembalikan ${ntd(left)}.` : closed.includes(date.slice(0, 7)) ? 'Buku bulan itu sudah ditutup. Pilih tanggal lain.' : '';
  return (
    <Small
      tone={into ? 'blue' : 'amber'} icon={<Banknote size={18} />} title={into ? 'Terima tambahan bayar' : 'Kembalikan kelebihan'} sub={displayCode(o)}
      yes={`${into ? 'Terima' : 'Kembalikan'} ${amount}`.trim()} disabled={!amount || !!wrong || (idr && !ready)} onClose={onClose}
      run={async () => {
        await payBill(o, bill.id, { date, cash, value, rate, note });
        onDone(into ? `${displayName(o)}: tambahan ${amount} diterima.${plan.leftAfter > 0 ? ` Sisa ${ntd(plan.leftAfter)} masih ditagih.` : ''} Total order tetap ${formatNTDShort(o.totalPrice || 0)}.` : `${amount} dikembalikan ke ${displayName(o)}.`);
      }}
    >
      <BookCard title={bill.label} line={`${displayName(o)}, ${into ? 'kurang bayar' : 'lebih bayar'}`} cover={o.wrongShip?.sent[0]?.bookCover} amount={formatNTDShort(left)} />
      <div className="kbi-ws-field"><span>{into ? 'Masuk ke' : 'Uang keluar dari'}</span>
        <div className="kbi-ws-cash" role="group" aria-label={into ? 'Masuk ke' : 'Uang keluar dari'}>
          {(['1101', '1102'] as Cash[]).map((c) => <button key={c} type="button" className="kbi-sd-btn" aria-pressed={cash === c} onClick={() => { setCash(c); setText(null); }}>{c === '1101' ? 'Cash NTD' : 'Cash Rupiah'}</button>)}
        </div>
      </div>
      <div className="kbi-ws-act2">
        <Field label={`${into ? 'Uang yang masuk' : 'Uang yang dikembalikan'}${idr ? ' (Rp)' : ''}`}>
          <input className="kbi-sd-in kbi-sd-num" inputMode="decimal" autoFocus value={shown} onFocus={(e) => e.target.select()} onChange={(e) => setText(formatInputWithCommas(e.target.value.replace(/-/g, '')))} />
        </Field>
        <Field label={into ? 'Tanggal uang masuk' : 'Tanggal'}><input type="date" required className="kbi-sd-in" value={date} max={toLocalDateStr()} onChange={(e) => setDate(e.target.value)} /></Field>
      </div>
      {idr && <p className="kbi-sd-sub kbi-sd-num">Kurs hari ini Rp {rate.toLocaleString('en-US')} per NT$ 1, jadi {rupiah(billRp(left, rate))}.</p>}
      <Field label="Catatan"><input className="kbi-sd-in" value={note} placeholder={into ? 'Mis. 5 digit akhir rekening pengirim' : ''} onChange={(e) => setNote(e.target.value)} /></Field>
      {wrong ? <p className="kbi-ws-tip" data-tone="red">{wrong}</p>
        : into ? <p className="kbi-ws-tip">Total {displayCode(o)} tetap {formatNTDShort(o.totalPrice || 0)}.{plan.leftAfter > 0 ? ` Sisa ${ntd(plan.leftAfter)} masih ditagih.` : ''}</p>
          : <p className="kbi-ws-tip" data-tone="amber">Penjualan order ini berkurang {formatNTDShort(left)} di laporan. Total SO tetap {formatNTDShort(o.totalPrice || 0)}.</p>}
    </Small>
  );
};

const UndoWindow: React.FC<Common & { bill: ExtraBill }> = ({ order: o, bill, onDone, onClose }) => {
  const id = useId(), into = bill.kind === 'extra', can = canEraseBill(bill, o.status === 'completed');
  const [mode, setMode] = useState<'erase' | 'return'>(can ? 'erase' : 'return');
  const [date, setDate] = useState(toLocalDateStr());
  const [note, setNote] = useState('');
  const what = into ? 'Tambahan bayar' : 'Pengembalian';
  return (
    <Small
      tone="red" icon={<Undo2 size={18} />} title={`Batalkan ${what.toLowerCase()} ${formatNTDShort(bill.cents)}?`} sub={`${displayCode(o)}, ${bill.label}`} no="Tidak jadi" yes={mode === 'erase' ? 'Hapus catatannya' : into ? 'Catat uang keluar' : 'Catat uang masuk'} danger onClose={onClose}
      run={async () => { await undoBill(o, bill.id, { mode, date, note }); onDone(`${what} ${formatNTDShort(bill.cents)} dibatalkan.`); }}
    >
      <div className="kbi-sd-act__choices" role="radiogroup" aria-label="Kenapa dibatalkan">
        <Option name={id} on={mode === 'erase'} off={!can} title="Salah catat" sub={can ? 'Uangnya tidak pernah berpindah. Jurnal dan arus kasnya dihapus.' : 'Order sudah Selesai, jadi catatannya tidak bisa dihapus.'} onPick={() => setMode('erase')} />
        <Option name={id} on={mode === 'return'} title={into ? 'Uangnya dikembalikan ke pembeli' : 'Pembeli membayarnya lagi'} sub={`Dicatat sebagai uang ${into ? 'keluar' : 'masuk'} di ${bill.cash === '1102' ? 'Cash Rupiah' : 'Cash NTD'}.`} onPick={() => setMode('return')} />
      </div>
      {mode === 'return' && (
        <div className="kbi-ws-act2">
          <Field label="Tanggal"><input type="date" required className="kbi-sd-in" value={date} max={toLocalDateStr()} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="Catatan"><input className="kbi-sd-in" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        </div>
      )}
    </Small>
  );
};

const DropWindow: React.FC<Common & { bill: ExtraBill }> = ({ order: o, bill, onDone, onClose }) => {
  const extra = bill.kind === 'extra', amount = formatNTDShort(bill.cents);
  return (
    <Small
      tone="amber" icon={<Banknote size={18} />} title={extra ? `Jadikan diskon ${amount}?` : `Tidak jadi mengembalikan ${amount}?`} sub={displayCode(o)} yes={extra ? 'Jadikan diskon' : 'Ya, tidak dikembalikan'} no="Tidak jadi" onClose={onClose}
      run={async () => { await dropBill(o, bill.id); onDone(extra ? `Kekurangan ${amount} jadi diskon.` : `Kelebihan ${amount} tidak dikembalikan.`); }}
    >
      <p>{extra ? `Kekurangan ${bill.label} tidak ditagih lagi dan tercatat sebagai diskon dengan catatan.` : `Kelebihan bayar ${bill.label} tetap milik toko.`} Total order tetap {formatNTDShort(o.totalPrice || 0)}.</p>
    </Small>
  );
};

const CHOICE_SUB: Record<WrongShipChoice, (a: string) => string> = {
  gift: () => 'Buku jadi milik pembeli.', return: () => 'Pembeli mau mengirim balik bukunya.', buy: (a) => `Menggantikan ${a} di order ini.`,
};
const ChangeWindow: React.FC<Common & { onPay: (bill: ExtraBill) => void }> = ({ order: o, env, onDone, onClose, onOpenOrder, onPay }) => {
  const id = useId(), ws = o.wrongShip!, find = (x: string) => env.orders.find((s) => s.id === x);
  const options = (['gift', 'return', 'buy'] as WrongShipChoice[]).filter((c) => c !== ws.choice);
  const [to, setTo] = useState<WrongShipChoice>(() => options.find((c) => !changeBlock(o, c, find)) || options[0]);
  const [ongkir, setOngkir] = useState(true);
  const [buy, setBuy] = useState<BuyState>(BUY_START);
  const block = changeBlock(o, to, find) || (to === 'buy' && !env.canViewAmount ? { title: 'Butuh izin melihat nominal', text: 'Minta owner yang menggantinya.' } : null);
  const input = { choice: to, ...buyInput(buy) }, a = namesOf(ws.wanted);
  const plan = block ? null : planWrongShip(bodyBefore(o), { ...input, wanted: ws.wanted, sent: ws.sent }, ws.ku?.code || '');
  const yes = block?.openId ? `Buka ${block.openCode}` : `Ganti ke ${{ gift: 'gift', return: 'Return', buy: 'Dibeli' }[to]}`;
  return (
    <Small
      tone="amber" icon={<ArrowLeftRight size={18} />} title="Ganti pilihan" sub={`${displayCode(o)}, sekarang ${CHOICE_TEXT[ws.choice]}`} width={to === 'buy' && !block ? 680 : 440} yes={yes} disabled={!!block && !block.openId} onClose={onClose}
      run={async () => {
        if (block) return onOpenOrder(block.openId!);
        const saved = await changeWrongShip(o, input, { uid: env.uid, pay: buy.pay, returnShipping: ongkir, physical: physicalOf(o, env) });
        if (saved.bill && env.canIncome && (saved.bill.kind === 'refund' || buy.inNow)) return onPay(saved.bill);
        onDone(`Pilihan diganti ke ${CHOICE_TEXT[to]}.`);
      }}
    >
      <div className="kbi-sd-act__choices" role="radiogroup" aria-label="Ganti ke">
        {options.map((c) => <Option key={c} name={id} on={to === c} title={CHOICE_TEXT[c]} sub={CHOICE_SUB[c](a)} onPick={() => setTo(c)} />)}
      </div>
      {block ? <p className="kbi-ws-tip" data-tone="red"><b>{block.title}</b>{block.text}</p> : (
        <>
          {to === 'return' && <Check on={ongkir} title="Catat ongkir return" sub="Nominalnya diisi di Expenses, Ongkir Transfer." onChange={setOngkir} />}
          {to === 'buy' && <BuyPart a={a} total={o.totalPrice || 0} plan={plan} value={buy} canIncome={env.canIncome} onChange={setBuy} />}
          <ul className="kbi-sd-act__list">{changeEffects(o, to, plan!, env.orders).map((t) => <li key={t}>{t}</li>)}</ul>
        </>
      )}
    </Small>
  );
};

const CancelWindow: React.FC<Common> = ({ order: o, env, onDone, onClose, onOpenOrder }) => {
  const block = cancelBlock(o, (x) => env.orders.find((s) => s.id === x));
  if (block) return <BlockWindow block={{ ...block, title: block.title }} code={`Salah kirim ${displayCode(o)} belum bisa dibatalkan`} onOpen={block.openId ? () => onOpenOrder(block.openId!) : undefined} onClose={onClose} />;
  return (
    <Small
      tone="red" icon={<Undo2 size={18} />} title="Batalkan salah kirim?" sub={`${displayCode(o)} kembali seperti semula`} yes="Ya, batalkan" no="Tidak jadi" danger onClose={onClose}
      run={async () => { await cancelWrongShip(o, env.uid, physicalOf(o, env)); onDone(`Salah kirim di ${displayCode(o)} dibatalkan.`); }}
    >
      <ul className="kbi-sd-act__list">{cancelEffects(o, env.orders).map((t) => <li key={t}>{t}</li>)}</ul>
      <p className="kbi-ws-tip" data-tone="amber">Hanya untuk salah catat. Pastikan {namesOf(o.wrongShip!.sent)} memang ada di gudang.</p>
    </Small>
  );
};

const AgainWindow: React.FC<Common> = ({ order: o, env, onDone, onClose }) => {
  const [pay, setPay] = useState<'COD' | 'Transfer'>('Transfer');
  const ws = o.wrongShip!, plan = planBuyAgain(ws, o.platformFee), a = namesOf(ws.wanted);
  return (
    <Small
      tone="blue" icon={<ShoppingBag size={18} />} title={`Buat SO ${a}`} sub={`${displayName(o)}, dari ${displayCode(o)}`} yes="Buat SO" onClose={onClose}
      run={async () => { const so = await createBuyAgain(o, { uid: env.uid, pay }); onDone(`${tagCode(so.orderCode)} dibuat, ada di Pending.`); }}
    >
      <BookCard title={a} line="Data pembelinya sama, nomor order dan resinya kosong" cover={o.wrongShip!.before.items[ws.wanted[0]?.index]?.bookCover} titles={ws.wanted.length} amount={env.canViewAmount ? formatNTDShort(plan.total) : ''} />
      <div className="kbi-ws-field"><span>Bayar pakai</span>
        <div className="kbi-ws-cash" role="group" aria-label="Bayar pakai">{(['COD', 'Transfer'] as const).map((p) => <button key={p} type="button" className="kbi-sd-btn" aria-pressed={pay === p} onClick={() => setPay(p)}>{p}</button>)}</div>
      </div>
      <p className="kbi-ws-tip">{pay === 'Transfer' ? 'Menunggu uangnya masuk dulu sebelum dikemas.' : 'Masuk antrian Pending seperti order biasa.'}</p>
    </Small>
  );
};

export const WrongShipHost: React.FC<{
  open: WrongOpen | null; env: WrongEnv; setOpen: (o: WrongOpen | null) => void; onDone: (text: string) => void; onOpenOrder: (order: SalesOrder) => void;
}> = ({ open, env, setOpen, onDone, onOpenOrder }) => {
  const order = open && env.orders.find((o) => o.id === open.id);
  if (!open || !order) return null;
  const close = () => setOpen(null);
  const common: Common & { key: string } = {
    key: `${open.kind}-${open.id}`, order, env, onClose: close, onDone: (text) => { close(); onDone(text); },
    onOpenOrder: (id) => { const so = env.orders.find((o) => o.id === id); close(); if (so) onOpenOrder(so); },
  };
  const { key, ...rest } = common;
  const pay = (bill: ExtraBill) => setOpen({ kind: 'pay', id: order.id, billId: bill.id });
  switch (open.kind) {
    case 'start': return (
      <WrongShipWindow
        key={key} order={order} env={env} onClose={close}
        onSaved={(saved, bill) => {
          onDone(`Salah kirim dicatat.${saved.created.length ? ` Dibuat ${saved.created.map((o) => tagCode(o.orderCode)).join(' dan ')}.` : ''}`);
          if (bill) pay(bill); else close();
        }}
      />
    );
    case 'resi': return <ResiWindow key={key} {...rest} />;
    case 'change': return order.wrongShip ? <ChangeWindow key={key} {...rest} onPay={pay} /> : null;
    case 'cancel': return order.wrongShip ? <CancelWindow key={key} {...rest} /> : null;
    case 'again': return order.wrongShip ? <AgainWindow key={key} {...rest} /> : null;
    case 'block': return <BlockWindow key={key} block={open.block} code={displayCode(order)} onOpen={open.block.openId ? () => rest.onOpenOrder(open.block.openId!) : undefined} onClose={close} />;
    default: {
      // Sesudah menyimpan, tagihannya menyusul lewat data live
      const bill = order.extraBills?.find((b) => b.id === open.billId);
      if (!bill) return null;
      const Win = open.kind === 'pay' ? PayWindow : open.kind === 'undo' ? UndoWindow : DropWindow;
      return <Win key={`${key}-${bill.id}`} {...rest} bill={bill} />;
    }
  }
};
