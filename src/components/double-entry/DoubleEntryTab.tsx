// Double Entry: Bagan Akun, Jurnal Umum, dan Tutup Periode. Jurnalnya dibaca sekali di sini untuk ketiganya.
import React, { useMemo, useState } from 'react';
import { books } from '../../lib/accounting';
import { useAuth } from '../../lib/auth-context';
import type { DoubleEntryTab as Tab } from '../../lib/double-entry';
import { closedIds, today, useCol, useDesk, useSetting } from '../expenses/shared';
import { AccountsScreen } from './AccountsScreen';
import { ClosingScreen } from './ClosingScreen';
import { JournalScreen } from './JournalScreen';
import type { Jump, Ledger } from './parts';

const SCREENS = { coa: AccountsScreen, journal: JournalScreen, closing: ClosingScreen };
export const DoubleEntryTab: React.FC<{ tab: Tab; setTab: (tab: string) => void; can: (tab: string) => boolean }> = ({ tab, setTab, can }) => {
  const desk = useDesk(), { say } = desk, now = today(), { user, profile } = useAuth(), [jump, setJump] = useState<Jump>({});
  const journals = useCol('journalEntries', say), coa = useCol('coa', say), closings = useCol('periodClosings', say), settings = useSetting('expenses');
  const email = profile?.email || user?.email || '', name = profile?.displayName || user?.displayName || email, owner = profile?.role === 'owner';
  const led = useMemo((): Ledger | null => (journals && coa && closings && settings !== undefined ? { b: books(journals, coa), journals, closings, closed: closedIds(closings), noAds: settings?.noAds || [], now, who: { email, name }, owner } : null), [journals, coa, closings, settings, now, email, name, owner]);
  const Screen = SCREENS[tab];
  return <Screen key={tab} desk={desk} led={led} jump={jump} can={can} open={(t, j = {}) => { say(null); setJump(j); setTab(t); }} />;
};
