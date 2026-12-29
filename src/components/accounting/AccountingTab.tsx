// Accounting Suite: Laporan Keuangan, Modal, Utang, dan Gaji. Jurnal dan utang dibaca sekali di sini untuk semuanya.
import React, { useMemo } from 'react';
import { books, type AccountingTab as Tab } from '../../lib/accounting';
import { balanceAt, cashLines } from '../../lib/bank-kas';
import { cardBook } from '../../lib/card';
import { debtList } from '../../lib/debts';
import { FALLBACK_IDR_PER_NTD } from '../../lib/exchangeRateConstants';
import { closedIds, today, useCol, useDesk } from '../expenses/shared';
import { GajiScreen } from './GajiScreen';
import { LaporanKeuangan } from './LaporanKeuangan';
import { ModalScreen } from './ModalScreen';
import type { Ledger } from './parts';
import { UtangScreen } from './UtangScreen';

const SCREENS = { laporan: LaporanKeuangan, modal: ModalScreen, utang: UtangScreen, gaji: GajiScreen };
export const AccountingTab: React.FC<{ tab: Tab; setTab: (tab: string) => void; can: (tab: string) => boolean }> = ({ tab, setTab, can }) => {
  const desk = useDesk(), { say } = desk, now = today();
  const journals = useCol('journalEntries', say), coa = useCol('coa', say), loans = useCol('loans', say), pos = useCol('purchaseOrders', say), closings = useCol('periodClosings', say), bills = useCol('cardBills', say);
  const led = useMemo((): Ledger | null => {
    if (!journals || !coa || !loans || !pos || !closings) return null;
    const b = books(journals, coa), lines = cashLines(journals, FALLBACK_IDR_PER_NTD);
    return { b, loans, debts: debtList(loans, pos, b), card: cardBook(b, pos, bills || []), now, cash: { ntd: balanceAt(lines, 'ntd', now).own, idr: Math.round(balanceAt(lines, 'idr', now).own) }, closed: closedIds(closings) };
  }, [journals, coa, loans, pos, closings, bills, now]);
  const Screen = SCREENS[can(tab) ? tab : 'laporan'];
  return (
    <>
      <Screen desk={desk} led={led} tab={can(tab) ? tab : 'laporan'} setTab={setTab} can={can} />
      {(tab === 'laporan' || !can(tab)) && desk.layer(false)}
    </>
  );
};
