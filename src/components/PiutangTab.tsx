// Piutang Usaha: data dari Firestore, pengecekan pelunasan lewat extension, dan pencatatan.
// Tampilannya di components/receivables, aturannya di lib/receivables.ts, jurnalnya di lib/receivable-posting.ts.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { useAuth } from '../lib/auth-context';
import { isPaymentCheckAvailable, PAYMENT_PLATFORM_LABELS, requestPlatformPayment, unrecordedPlatformFeeCents, type PaymentPlatform } from '../lib/auto-ship';
import { toLocalDateStr } from '../lib/date-utils';
import { FALLBACK_IDR_PER_NTD } from '../lib/exchangeRateConstants';
import { db } from '../lib/firebase';
import { fetchCurrentExchangeRate } from '../lib/period-closing-utils';
import { addManualReceivable, postEntries, savePlatformPayment, undoEntry, undoPosted, type ManualValues } from '../lib/receivable-posting';
import { amt, compare, dayText, fromManual, fromOrder, historyOf, isOpen, isReceivableOrder, leftOf, ntd, SITE, siteOf, type Log, type Receivable } from '../lib/receivables';
import { CheckWindow, SITES, type CheckResult, type CheckRun, type Scope } from './receivables/CheckWindow';
import { ReceivableScreen } from './receivables/ReceivableScreen';
import { BulkWindow, ManualWindow, NominalWindow, PayWindow, SettleWindow, WriteOffWindow, type Save } from './receivables/ReceivableWindows';
import { AskDialog, Toast, type Ask, type ToastState } from './sales/desktop/parts';

type Win =
  | { kind: 'cek' | 'bulk' | 'manual' }
  | { kind: 'nominal'; r: Receivable; to?: number; paid?: boolean; back?: boolean }
  | { kind: 'pay' | 'off'; r: Receivable }
  | { kind: 'settle'; list: Receivable[]; back?: boolean };

export const PiutangTab: React.FC<{ setTab?: (tab: string) => void }> = ({ setTab }) => {
  const { user, profile } = useAuth();
  const canAdjust = profile?.role === 'owner' || profile?.permissions?.['piutang.adjust'] === true;
  const by = profile?.name || user?.displayName || user?.email || '';

  const [orders, setOrders] = useState<Receivable[] | null>(null);
  const [manuals, setManuals] = useState<Receivable[] | null>(null);
  const [accounts, setAccounts] = useState<{ code: string; name: string }[]>([]);
  const [closed, setClosed] = useState<string[]>([]);
  const [fx, setFx] = useState(FALLBACK_IDR_PER_NTD);
  const [mobile, setMobile] = useState(() => window.innerWidth < 768);
  const [openId, setOpenId] = useState('');
  const [win, setWinRaw] = useState<Win | null>(null);
  // Pesan lama tidak ikut menutupi jendela yang baru dibuka
  const setWin = (w: Win | null) => { if (w && !('back' in w) && w.kind !== 'cek') setToast(null); setWinRaw(w); };
  const [ask, setAsk] = useState<Ask | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [run, setRun] = useState<CheckRun | null>(null);

  useEffect(() => {
    const failed = (what: string) => (err: Error) => setToast({ text: `Gagal memuat ${what}: ${err.message}`, error: true });
    const unsubs = [
      onSnapshot(collection(db, 'salesOrders'), (s) => setOrders(s.docs.filter((d) => isReceivableOrder(d.data())).map((d) => fromOrder(d.id, d.data()))), failed('Sales Orders')),
      onSnapshot(collection(db, 'manualReceivables'), (s) => setManuals(s.docs.map((d) => fromManual(d.id, d.data()))), failed('piutang manual')),
      onSnapshot(collection(db, 'coa'), (s) => setAccounts(s.docs.map((d) => d.data() as any).filter((a) => a.code && a.code !== '1110' && a.isActive !== false).sort((a, b) => a.code.localeCompare(b.code))), failed('daftar akun')),
      onSnapshot(collection(db, 'periodClosings'), (s) => setClosed(s.docs.filter((d) => d.data().status === 'Ditutup').map((d) => d.id)), failed('tutup buku')),
    ];
    const resize = () => setMobile(window.innerWidth < 768);
    window.addEventListener('resize', resize);
    fetchCurrentExchangeRate().then(setFx).catch(console.error);
    return () => { unsubs.forEach((u) => u()); window.removeEventListener('resize', resize); };
  }, []);
  useEffect(() => {
    if (!toast || toast.error) return;
    const timer = setTimeout(() => setToast(null), 10000);
    return () => clearTimeout(timer);
  }, [toast]);

  const list = useMemo(() => [...(orders || []), ...(manuals || [])], [orders, manuals]);
  const today = toLocalDateStr();
  const targets = useMemo(() => {
    const out: Record<PaymentPlatform, Receivable[]> = { shopee: [], iopen: [], familymart: [] };
    list.filter(isOpen).forEach((r) => { const s = siteOf(r); if (s) out[s].push(r); });
    return out;
  }, [list]);
  const ready = SITES.filter(isPaymentCheckAvailable);
  // Pengecekan berjalan beberapa menit: selalu pakai data terbaru, bukan yang ada waktu tombolnya ditekan
  const now = useRef({ list, closed, fx });
  now.current = { list, closed, fx };

  // ===== Riwayat piutang yang dibuka =====
  const current = list.find((r) => r.id === openId);
  const [journals, setJournals] = useState<{ id: string; docs: any[] } | null>(null);
  useEffect(() => {
    if (!openId) return;
    return onSnapshot(query(collection(db, 'journalEntries'), where('refId', '==', openId)), (s) => setJournals({ id: openId, docs: s.docs.map((d) => ({ ...d.data(), id: d.id })) }), (err) => setToast({ text: `Gagal memuat riwayat: ${err.message}`, error: true }));
  }, [openId]);
  const logs = useMemo(() => (current && journals?.id === current.id ? historyOf(journals.docs, current) : null), [current, journals]);

  // ===== Mencatat =====
  const attempt = async (work: () => Promise<ToastState>): Promise<boolean> => {
    try {
      setToast(await work());
      return true;
    } catch (err: any) {
      console.error(err);
      setToast({ text: err?.message || String(err), error: true });
      return false;
    }
  };
  const save: Save = (entries, o, done) => attempt(async () => {
    const posted = await postEntries(entries, { cash: '1101', fx, ...o, by, closedPeriods: closed });
    return { text: done, undo: () => { attempt(async () => { await undoPosted(posted, now.current.closed); return { text: 'Dikembalikan seperti semula.' }; }); } };
  });
  const undo = (r: Receivable, log: Log) => setAsk({
    title: log.kind === 'pay' ? 'Batalkan pembayaran?' : log.kind === 'nominal' ? 'Kembalikan nominal?' : 'Batalkan penghapusan?',
    body: `${log.text}${log.kind === 'nominal' ? '' : `, ${ntd(log.amount)}`}. ${log.kind === 'nominal' ? 'Nominal dan Diskon di Sales Order kembali seperti sebelumnya.' : `Piutang ${r.name} jadi ${ntd(leftOf(r) + log.amount)} lagi.`} Jurnalnya ikut dihapus.`,
    yes: log.kind === 'nominal' ? 'Kembalikan' : 'Batalkan', no: 'Tidak jadi', danger: true,
    run: () => { attempt(async () => { await undoEntry(r, log.id, closed, log.amount); return { text: log.kind === 'nominal' ? 'Nominal dikembalikan. Sales Order ikut berubah.' : `${ntd(log.amount)} dibatalkan.` }; }); },
  });

  // ===== Cek pelunasan =====
  const stopped = useRef(false);
  useEffect(() => { stopped.current = false; return () => { stopped.current = true; }; }, []);
  const checkOne = async (id: string): Promise<CheckResult | null> => {
    const r = now.current.list.find((x) => x.id === id), site = r && siteOf(r);
    if (!r || !site || !isOpen(r)) return null; // sudah lunas sewaktu menunggu giliran
    try {
      const info = await requestPlatformPayment(site, site === 'familymart' ? r.fmResi : r.orderNo);
      if (!info.transferred || !info.paidDate) return { r, state: 'wait', text: info.status || 'Belum cair' };
      const cents = Math.round((info.amount || 0) * 100), paidDate = info.paidDate;
      if (cents <= 0) return { r, state: 'error', text: `Jumlah uangnya tidak terbaca di ${PAYMENT_PLATFORM_LABELS[site]}.` };
      const fee = site === 'iopen' ? unrecordedPlatformFeeCents({ totalPrice: r.total, platformFee: r.fee, amountPaid: r.paid, writtenOff: r.off }, info) : 0;
      const state = fee ? 'match' : compare(r, cents);
      if (state !== 'match') {
        if (site === 'iopen' && info.platformFee === undefined) return { r, state: 'error', text: 'Extension KBI Auto 出貨 perlu versi 1.22.0. Reload di chrome://extensions, refresh ERP, lalu cek lagi.' };
        await savePlatformPayment(r, { platform: site, amount: cents, paidDate });
        return { r: { ...r, platformPayment: { platform: site, amount: cents, paidDate } }, state: 'seen', text: '' };
      }
      const pay = fee ? cents : leftOf(r);
      await postEntries([{ r, entry: { pay, fee, expectTotal: r.total } }], { date: paidDate, cash: '1101', fx: now.current.fx, by, closedPeriods: now.current.closed });
      return { r, state: 'posted', text: `${ntd(pay)}, cair ${dayText(paidDate)}${fee ? `, biaya ${SITE[site]} ${amt(fee)} dicatat` : ''}` };
    } catch (err: any) {
      return { r, state: 'error', text: err?.message || String(err) };
    }
  };
  const start = async (scope: Scope, only?: Receivable) => {
    if (run?.running) return;
    const ids = (only ? [only] : ready.filter((s) => scope === 'all' || s === scope).flatMap((s) => targets[s])).map((r) => r.id);
    if (!ids.length) return;
    stopped.current = false;
    setWin({ kind: 'cek' });
    setRun({ scope, only: only?.id, done: 0, total: ids.length, now: '', running: true, results: [] });
    // Satu per satu: extension hanya punya satu tab kerja per platform
    for (const id of ids) {
      const r = now.current.list.find((x) => x.id === id), site = r && siteOf(r);
      setRun((v) => v && { ...v, now: r && site ? `${PAYMENT_PLATFORM_LABELS[site]}, ${r.name}` : '' });
      const result = await checkOne(id);
      setRun((v) => v && { ...v, done: v.done + 1, results: result ? [...v.results, result] : v.results });
      if (stopped.current) break;
    }
    setRun((v) => v && { ...v, running: false, stopping: false });
  };

  const close = () => setWin(null);
  // Jendela yang dibuka dari hasil cek kembali ke hasilnya
  const leave = (back?: boolean) => setWin(back ? { kind: 'cek' } : null);
  const openOrder = useCallback((r: Receivable) => { localStorage.setItem('search_sales_order_filter', r.code); setTab!('sales'); }, [setTab]);

  return (
    <>
      <ReceivableScreen
        list={list} loading={!orders || !manuals} mobile={mobile} today={today} canAdjust={canAdjust} ready={ready} run={run} targets={SITES.reduce((n, s) => n + targets[s].length, 0)}
        openId={openId} logs={logs} onOpen={setOpenId}
        onCheck={() => { if (!run?.running) setRun(null); setWin({ kind: 'cek' }); }}
        onCheckOne={(r) => start(siteOf(r)!, r)}
        onBulk={() => setWin({ kind: 'bulk' })} onManual={() => setWin({ kind: 'manual' })}
        onNominal={(r, to) => setWin({ kind: 'nominal', r, to })} onPay={(r) => setWin({ kind: 'pay', r })} onWriteOff={(r) => setWin({ kind: 'off', r })}
        onSettle={(l) => setWin({ kind: 'settle', list: l })} onUndo={undo} onOrder={setTab ? openOrder : undefined}
      />
      {win?.kind === 'cek' && (
        <CheckWindow
          run={run} targets={targets} ready={ready} latest={(id) => list.find((r) => r.id === id)} today={today} canAdjust={canAdjust}
          onStart={(s) => start(s)} onStop={() => { stopped.current = true; setRun((v) => v && { ...v, stopping: true }); }} onAgain={() => setRun(null)}
          onNominal={(r) => setWin({ kind: 'nominal', r, to: compare(r, r.platformPayment!.amount) === 'settled' ? r.paid + r.off : undefined, back: true })}
          onSettle={(l) => setWin({ kind: 'settle', list: l, back: true })} onClose={close}
        />
      )}
      {win?.kind === 'nominal' && <NominalWindow key={`${win.r.id}${win.to}`} r={win.r} to={win.to} paid={win.paid} save={save} onClose={() => leave(win.back)} />}
      {win?.kind === 'settle' && <SettleWindow list={win.list} save={save} onClose={() => leave(win.back)} />}
      {win?.kind === 'pay' && <PayWindow r={win.r} fx={fx} canAdjust={canAdjust} save={save} onNominal={(to) => setWin({ kind: 'nominal', r: win.r, to, paid: true })} onClose={close} />}
      {win?.kind === 'off' && <WriteOffWindow r={win.r} save={save} onNominal={canAdjust && win.r.source === 'so' ? () => setWin({ kind: 'nominal', r: win.r }) : undefined} onClose={close} />}
      {win?.kind === 'bulk' && <BulkWindow all={list} fx={fx} canAdjust={canAdjust} save={save} onClose={close} />}
      {win?.kind === 'manual' && (
        <ManualWindow accounts={accounts} fx={fx} onClose={close} onSave={(v: ManualValues) => attempt(async () => ({ text: `Piutang ${await addManualReceivable(v, user?.uid || '', closed)} dicatat.` }))} />
      )}
      {ask && <AskDialog key={ask.title} ask={ask} onClose={() => setAsk(null)} />}
      {toast && <Toast toast={toast} above={!!win} onClose={() => setToast(null)} />}
    </>
  );
};
