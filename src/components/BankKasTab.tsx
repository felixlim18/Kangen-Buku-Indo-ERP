// Bank & Kas: data dari Firestore dan pencatatan. Tampilannya di components/bank-kas,
// hitungannya di lib/bank-kas.ts, jurnalnya di lib/bank-kas-posting.ts.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { collection, onSnapshot } from 'firebase/firestore';
import { useAuth } from '../lib/auth-context';
import { toLocalDateStr } from '../lib/date-utils';
import { FALLBACK_IDR_PER_NTD } from '../lib/exchangeRateConstants';
import { db } from '../lib/firebase';
import { AUTO_ACCOUNTS, getLiveAutoAccounts } from '../lib/journalAuto';
import { fetchCurrentExchangeRate, getMonthlyRateIdrPerNtd } from '../lib/period-closing-utils';
import {
  balanceAt, bankKas, cashLines, checkRows, daysOf, DEFAULT_CODES, lastBankValues, moneyText, monthEnd, monthKas, monthName,
  ntdText, revalMonths, shiftYm, toCsv, type CashCodes, type CashLine, type Kas, type RevalMonth,
} from '../lib/bank-kas';
import { postRevaluation, postTransfer, removeLoneReversal, saveBank, saveCheck, setBankActive } from '../lib/bank-kas-posting';
import { BankKasScreen, type Card, type Todo, type View } from './bank-kas/BankKasScreen';
import { BanksWindow, CheckWindow, DetailPanel, HistoryWindow, KursWindow, TransferWindow, type Counter } from './bank-kas/BankKasWindows';
import { AskDialog, Toast, type Ask, type ToastState } from './sales/desktop/parts';
import './sales/desktop/SalesDesktop.css';
import './sales/desktop/OrderWindows.css';
import './purchases/Purchases.css';
import './bank-kas/BankKas.css';

type Win = { kind: 'check'; kas: Kas } | { kind: 'transfer' | 'kurs' | 'banks' | 'history' };
/** Selisih rekening dan buku yang dianggap perlu dicari: Rp 1 juta / NT$ 1.000 */
const BIG: Record<Kas, number> = { idr: 1_000_000, ntd: 100_000 };
const COUNTER_CODES = ['2100', '3101', '3102', '5500'];

export const BankKasTab: React.FC<{ setTab?: (tab: string) => void }> = () => {
  const { user, profile } = useAuth();
  const isOwner = profile?.role === 'owner';
  const canKurs = isOwner || profile?.permissions?.['bank-kas.revaluasi'] !== false;
  const by = (profile as any)?.name || (profile as any)?.displayName || user?.displayName || user?.email || 'User';

  const [journals, setJournals] = useState<any[] | null>(null);
  const [banks, setBanks] = useState<any[]>([]);
  const [recs, setRecs] = useState<any[]>([]);
  const [logs, setLogs] = useState<any[]>([]);
  const [coa, setCoa] = useState<any[]>([]);
  const [closed, setClosed] = useState<string[]>([]);
  const [codes, setCodes] = useState<CashCodes>(DEFAULT_CODES);
  const [fx, setFx] = useState(FALLBACK_IDR_PER_NTD);
  const [win, setWinRaw] = useState<Win | null>(null);
  const setWin = (w: Win | null) => { if (w) setToast(null); setWinRaw(w); };
  const [ask, setAsk] = useState<Ask | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [open, setOpen] = useState<CashLine | null>(null);

  useEffect(() => {
    const failed = (what: string) => (err: Error) => setToast({ text: `Gagal memuat ${what}: ${err.message}`, error: true });
    const list = (s: any) => s.docs.map((d: any) => ({ ...d.data(), id: d.id }));
    const unsubs = [
      onSnapshot(collection(db, 'journalEntries'), (s) => setJournals(list(s)), failed('jurnal')),
      onSnapshot(collection(db, 'bankAccounts'), (s) => setBanks(list(s).sort((a: any, b: any) => String(a.bankName).localeCompare(String(b.bankName)))), failed('rekening')),
      onSnapshot(collection(db, 'bankReconciliations'), (s) => setRecs(list(s)), failed('riwayat cocokkan')),
      onSnapshot(collection(db, 'revaluasiKursLogs'), (s) => setLogs(list(s)), failed('riwayat revaluasi')),
      onSnapshot(collection(db, 'coa'), (s) => setCoa(list(s)), failed('daftar akun')),
      onSnapshot(collection(db, 'periodClosings'), (s) => setClosed(s.docs.filter((d) => d.data().status === 'Ditutup').map((d) => d.id)), failed('tutup buku')),
    ];
    fetchCurrentExchangeRate().then(setFx).catch(console.error);
    getLiveAutoAccounts().then((a) => setCodes({ ntd: a.CASH_NTD?.code || '1101', idr: a.CASH_RUPIAH?.code || '1102' })).catch(console.error);
    return () => unsubs.forEach((u) => u());
  }, []);
  useEffect(() => {
    if (!toast || toast.error) return;
    const timer = setTimeout(() => setToast(null), 10000);
    return () => clearTimeout(timer);
  }, [toast]);

  const today = toLocalDateStr(), thisYm = today.slice(0, 7);
  const [ym, setYm] = useState(thisYm);
  const upto = ym === thisYm ? today : monthEnd(ym);
  const [view, setView] = useState<View>('all');
  const defaultDay = (m: string) => (m === thisYm ? Number(today.slice(8, 10)) : 0);
  const [day, setDayRaw] = useState(() => defaultDay(thisYm));
  const setDay = (d: number) => setDayRaw(d < 0 ? defaultDay(ym) || 1 : d);

  const lines = useMemo(() => cashLines(journals || [], fx, codes), [journals, fx, codes]);
  const rows = useMemo(() => checkRows(recs), [recs]);
  const last = useMemo(() => lastBankValues(rows, banks), [rows, banks]);
  const months = useMemo(() => revalMonths(journals || [], lines, today, logs, codes), [journals, lines, today, logs, codes]);
  const days = useMemo(() => daysOf(lines, ym), [lines, ym]);
  const bookAt = useCallback((kas: Kas, date: string) => balanceAt(lines, kas, date).own, [lines]);
  // Waktu pertama dibuka: kalau hari ini belum ada transaksi, tampilkan hari terakhir yang ada
  const [placed, setPlaced] = useState(false);
  useEffect(() => {
    if (placed || journals === null) return;
    setPlaced(true);
    if (!days[day]) { const had = Object.keys(days).map(Number).filter((d) => d <= day); if (had.length) setDayRaw(Math.max(...had)); }
  }, [placed, journals, days, day]);

  const cards: Card[] = (['ntd', 'idr'] as Kas[]).map((kas) => {
    const m = monthKas(lines, kas, ym, upto);
    const mine = banks.filter((b) => b.isActive !== false && bankKas(b) === kas);
    // Belum pernah lewat Cocokkan saldo: pakai saldo rekening dari "Pecah saldo" lama
    const split = mine.filter((b) => last[b.id]?.date);
    const check = rows.find((r) => r.kas === kas) || (split.length ? {
      date: split.reduce((d, b) => (last[b.id]!.date > d ? last[b.id]!.date : d), ''),
      total: split.reduce((s, b) => s + last[b.id]!.value, 0),
    } : undefined);
    return {
      kas, name: kas === 'ntd' ? 'Kas NTD' : 'Kas Rupiah', code: kas === 'ntd' ? codes.ntd : codes.idr,
      bal: m.end, ntdBook: m.endNtdBook, in: m.in, out: m.out,
      banks: mine.map((b) => ({ id: b.id, name: b.bankName, value: last[b.id]?.value })),
      checked: check?.date || '',
      // Buku dihitung ulang dengan aturan sekarang, bukan angka buku yang tersimpan waktu itu
      diff: check ? check.total - bookAt(kas, check.date) : undefined,
    };
  });

  const ago = (iso: string) => Math.round((Date.parse(today) - Date.parse(iso)) / 86_400_000);
  const todos: Todo[] = [];
  cards.forEach((c) => {
    if (c.diff !== undefined && Math.abs(c.diff) >= BIG[c.kas]) todos.push({ key: `beda-${c.kas}`, tone: 'red', title: `${c.name}: rekening ${c.diff > 0 ? 'lebih' : 'kurang'} ${moneyText(c.kas, Math.abs(c.diff))} dari buku`, cta: 'Lihat & cocokkan', run: () => setWin({ kind: 'check', kas: c.kas }) });
  });
  if (canKurs) {
    months.filter((m) => m.state === 'half').forEach((m) => todos.push({ key: `half-${m.ym}`, tone: 'red', title: `Jurnal pembalik revaluasi ${monthName(m.ym)} tidak punya pasangan`, cta: 'Lihat & betulkan', run: () => setWin({ kind: 'kurs' }) }));
    // Cukup bulan terakhir: revaluasinya sekaligus menyamakan bulan-bulan sebelumnya
    const due = months.filter((m) => m.state === 'todo' && !closed.includes(m.ym) && !closed.includes(shiftYm(m.ym, 1))).at(-1);
    if (due) todos.push({ key: `kurs-${due.ym}`, tone: 'amber', title: `Revaluasi kurs ${monthName(due.ym)} belum diposting`, cta: 'Posting revaluasi', run: () => setWin({ kind: 'kurs' }) });
  }
  cards.forEach((c) => {
    if (!c.checked || ago(c.checked) > 30) todos.push({ key: `cek-${c.kas}`, tone: 'gray', title: c.checked ? `${c.name} belum dicocokkan ${ago(c.checked)} hari` : `${c.name} belum pernah dicocokkan`, cta: 'Cocokkan sekarang', run: () => setWin({ kind: 'check', kas: c.kas }) });
  });

  const counters: Counter[] = useMemo(() => {
    const out = coa.filter((a) => a.code && a.isActive !== false && (COUNTER_CODES.includes(a.code) || (a.subType === 'Pendapatan Lain-lain' && a.code !== '4210'))).map((a) => ({ code: a.code, name: a.name }));
    [AUTO_ACCOUNTS.SETORAN_MODAL, AUTO_ACCOUNTS.PRIVE, AUTO_ACCOUNTS.BEBAN_LAIN_LAIN].forEach((a) => { if (!out.some((x) => x.code === a.code)) out.push({ code: a.code, name: a.name }); });
    return out.sort((a, b) => a.code.localeCompare(b.code));
  }, [coa]);
  const rateFor = useCallback(async (m: string) => (await getMonthlyRateIdrPerNtd(m)) || (m === thisYm ? fx : null), [fx, thisYm]);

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
  const download = () => {
    const shown = lines.filter((l) => l.date.startsWith(ym) && l.date <= upto);
    const url = URL.createObjectURL(new Blob([toCsv(shown)], { type: 'text/csv;charset=utf-8' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: `bank-kas-${ym}.csv` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setToast({ text: `${shown.length} mutasi ${monthName(ym)} diunduh.` });
  };
  const removeReversal = (m: RevalMonth) => setAsk({
    title: `Hapus jurnal ${m.reverse?.id}?`,
    body: `Ini jurnal pembalik revaluasi ${monthName(m.ym)} yang jurnal penyesuaiannya tidak ada. Setelah dihapus, nilai NT$ Kas Rupiah berubah ${ntdText(Math.abs(m.amount || 0), true)}. Jurnal yang dihapus tidak bisa dikembalikan.`,
    yes: 'Hapus jurnal', danger: true,
    run: () => { attempt(async () => { await removeLoneReversal(m.reverse.id, m.ym, closed); return { text: `Jurnal ${m.reverse.id} dihapus.` }; }); },
  });
  const close = () => setWinRaw(null);

  return (
    <>
      <BankKasScreen
        ym={ym} canNext={ym < thisYm} onMonth={(n) => { const next = shiftYm(ym, n); if (next > thisYm) return; setYm(next); setDayRaw(defaultDay(next)); }}
        upto={upto} today={today} loading={journals === null} cards={cards} todos={todos} days={days}
        view={view} setView={setView} day={day} setDay={setDay} lines={lines} openId={open?.id || ''} canKurs={canKurs}
        onOpen={setOpen} onTransfer={() => setWin({ kind: 'transfer' })} onCheck={(kas) => setWin({ kind: 'check', kas })}
        onKurs={() => setWin({ kind: 'kurs' })} onBanks={() => setWin({ kind: 'banks' })} onHistory={() => setWin({ kind: 'history' })} onDownload={download}
      />
      {win?.kind === 'check' && (
        <CheckWindow
          kas={win.kas} banks={banks} last={last} rows={rows} bookAt={bookAt} rate={fx} counters={counters} canAdjust={isOwner}
          onBanks={() => setWin({ kind: 'banks' })} onClose={close}
          save={(v) => attempt(async () => {
            const id = await saveCheck({ ...v, by }, closed);
            return { text: id ? `Hasil cocokkan disimpan. Jurnal penyesuaian ${id} dibuat.` : 'Hasil cocokkan disimpan.' };
          })}
        />
      )}
      {win?.kind === 'transfer' && (
        <TransferWindow banks={banks} rate={fx} onClose={close} save={(v) => attempt(async () => ({ text: `Transfer dicatat (${await postTransfer({ ...v, by }, closed)}).` }))} />
      )}
      {win?.kind === 'kurs' && (
        <KursWindow
          months={months} lines={lines} closed={closed} rateFor={rateFor} removeReversal={removeReversal} onClose={close}
          post={(m, rate) => attempt(async () => {
            const r = await postRevaluation(m, rate, lines, journals || [], by, closed);
            return { text: `Revaluasi ${monthName(m)} diposting: ${r.diff > 0 ? 'laba' : 'rugi'} kurs ${ntdText(Math.abs(r.diff), true)} (${r.adjust}, dibalik ${r.reverse}).` };
          })}
        />
      )}
      {win?.kind === 'banks' && (
        <BanksWindow
          banks={banks} onClose={close}
          save={(v) => attempt(async () => { await saveBank(v); return { text: `Rekening ${v.name.trim()} disimpan.` }; })}
          setActive={(b, on) => { attempt(async () => { await setBankActive(b.id, b.bankName, on); return { text: `${b.bankName} ${on ? 'diaktifkan lagi' : 'dinonaktifkan'}.` }; }); }}
        />
      )}
      {win?.kind === 'history' && <HistoryWindow rows={rows} onClose={close} />}
      {open && <DetailPanel line={open} onClose={() => setOpen(null)} />}
      {ask && <AskDialog key={ask.title} ask={ask} onClose={() => setAsk(null)} />}
      {toast && <Toast toast={toast} above={!!win} onClose={() => setToast(null)} />}
    </>
  );
};
export default BankKasTab;
