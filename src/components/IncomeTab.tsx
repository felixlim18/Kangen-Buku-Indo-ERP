// Penerimaan Transfer: data dari Firestore dan jendela-jendelanya.
// Tampilannya di components/income, aturannya di lib/transfer-income.ts, jurnalnya di lib/transfer-posting.ts.
import React, { useEffect, useMemo, useState } from 'react';
import { collection, onSnapshot, query, where, type QuerySnapshot } from 'firebase/firestore';
import { useAuth } from '../lib/auth-context';
import { toLocalDateStr } from '../lib/date-utils';
import { db } from '../lib/firebase';
import { fromJournal, fromSalesOrder, isOwing, PAY_REF, REFUND_REF, type Payment, type TransferOrder } from '../lib/transfer-income';
import { EXTRA_PAY_REF, EXTRA_REFUND_REF } from '../lib/wrong-ship';
import type { SalesOrder } from '../types';
import { IncomeScreen } from './income/IncomeScreen';
import { BulkWindow, DeleteWindow, ReceiveWindow, RefundWindow } from './income/IncomeWindows';
import { useIncomeEnv } from './income/useIncomeEnv';
import { WrongShipHost, type WrongOpen } from './sales/wrong-ship/WrongShipSmall';
import { Toast, type ToastState } from './sales/desktop/parts';

type Win = { kind: 'terima' | 'refund'; t: TransferOrder } | { kind: 'hapus'; t: TransferOrder; p: Payment } | { kind: 'banyak' };

export const IncomeTab: React.FC<{ setTab?: (tab: string) => void }> = ({ setTab }) => {
  const { profile, user } = useAuth();
  const owner = profile?.role === 'owner';
  const env = useIncomeEnv();
  const [orders, setOrders] = useState<TransferOrder[] | null>(null);
  // Order yang pernah salah kirim: uang selisihnya dicatat di sini, juga kalau ordernya COD
  const [wrongShipped, setWrongShipped] = useState<TransferOrder[]>([]);
  // Transfer + COD: metodenya COD, tapi DP-nya diterima di sini
  const [withDp, setWithDp] = useState<TransferOrder[] | null>(null);
  const [bill, setBill] = useState<WrongOpen | null>(null);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [mobile, setMobile] = useState(() => window.innerWidth < 768);
  // Order yang dikirim dari Sales Orders atau tautan lain
  const [openId, setOpenId] = useState(() => localStorage.getItem('open_income_order') || '');
  const [win, setWin] = useState<Win | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);

  useEffect(() => {
    localStorage.removeItem('open_income_order');
    const failed = (what: string) => (err: Error) => setToast({ text: `Gagal memuat ${what}: ${err.message}`, error: true });
    const read = (s: QuerySnapshot) => s.docs.map((d) => fromSalesOrder({ ...(d.data() as SalesOrder), id: d.id }));
    const unsubs = [
      onSnapshot(query(collection(db, 'salesOrders'), where('paymentMethod', '==', 'Transfer')), (s) => setOrders(read(s)), failed('Sales Orders')),
      onSnapshot(query(collection(db, 'salesOrders'), where('dpCents', '>', 0)), (s) => setWithDp(read(s).filter((t) => t.dp > 0)), failed('Transfer + COD')),
      onSnapshot(query(collection(db, 'salesOrders'), where('wrongShip.id', '>', '')), (s) => setWrongShipped(read(s).filter((t) => t.order.extraBills?.length)), failed('tambahan bayar')),
      onSnapshot(query(collection(db, 'journalEntries'), where('refType', 'in', [PAY_REF, REFUND_REF, EXTRA_PAY_REF, EXTRA_REFUND_REF])), (s) => setPayments(s.docs.map((d) => fromJournal(d.id, d.data())).filter((p): p is Payment => !!p)), failed('uang masuk')),
    ];
    const resize = () => setMobile(window.innerWidth < 768);
    window.addEventListener('resize', resize);
    return () => { unsubs.forEach((u) => u()); window.removeEventListener('resize', resize); };
  }, []);
  useEffect(() => {
    if (!toast || toast.error) return;
    const timer = setTimeout(() => setToast(null), 10000);
    return () => clearTimeout(timer);
  }, [toast]);

  const list = useMemo(() => [...new Map([...wrongShipped, ...(withDp || []), ...(orders || [])].map((t) => [t.id, t])).values()], [orders, withDp, wrongShipped]);
  const owing = useMemo(() => list.filter(isOwing), [list]);
  // Staff hanya melihat yang perlu diterima dan yang belum selesai; riwayat (termasuk order Selesai) khusus owner
  const visiblePayments = owner ? payments : payments.filter((p) => { const t = list.find((o) => o.id === p.orderId); return !!t && !['completed', 'cancelled'].includes(t.status); });
  const done = (text: string) => { setWin(null); setToast({ text }); };
  const open = (w: Win) => { setToast(null); setWin(w); };

  return (
    <>
      <IncomeScreen
        orders={list} payments={visiblePayments} loading={!orders || !withDp} mobile={mobile} today={toLocalDateStr()} owner={owner} openId={openId}
        onOpen={setOpenId}
        onReceive={(t) => open({ kind: 'terima', t })}
        onBulk={() => open({ kind: 'banyak' })}
        onRefund={(t) => open({ kind: 'refund', t })}
        onBill={(open) => { setToast(null); setBill(open); }}
        onDelete={(t, p) => open({ kind: 'hapus', t, p })}
        onSales={(t) => { localStorage.setItem('search_sales_order_filter', t.code.replace(/^#/, '')); setTab?.('sales'); }}
      />
      {win?.kind === 'terima' && env.ready && <ReceiveWindow t={win.t} env={env} onDone={done} onClose={() => setWin(null)} />}
      {win?.kind === 'banyak' && env.ready && <BulkWindow owing={owing} env={env} onDone={done} onClose={() => setWin(null)} />}
      {win?.kind === 'refund' && <RefundWindow t={win.t} env={env} others={list} onDone={done} onClose={() => setWin(null)} />}
      {win?.kind === 'hapus' && <DeleteWindow t={win.t} p={win.p} env={env} onDone={done} onClose={() => setWin(null)} />}
      <WrongShipHost
        open={bill} setOpen={setBill} onDone={done} onOpenOrder={() => undefined}
        env={{ orders: list.map((t) => t.order), books: [], stockOf: null, uid: user?.uid || 'anonymous', canViewAmount: true, canIncome: true }}
      />
      {toast && <Toast toast={toast} onClose={() => setToast(null)} />}
    </>
  );
};
