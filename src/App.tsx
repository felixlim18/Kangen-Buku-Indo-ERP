import React, { useState, useEffect, lazy, Suspense } from 'react';
import { AuthProvider, useAuth } from './lib/auth-context';
import { SidebarProvider, useSidebar } from './lib/sidebar-context';
import { Sidebar } from './components/Sidebar';
import { MobileNav } from './components/MobileNav';
import { initMobilePresentation } from './lib/mobile-presentation';
import { Lock, Sparkles, BookOpen } from 'lucide-react';
import { IopenAutoOrderWatcher } from './components/IopenAutoOrderWatcher';
import { TransferResiCollector } from './components/TransferResiCollector';
import { LabelBooksResponder } from './components/LabelBooksResponder';
import { PaymentCheckProvider, usePaymentCheck } from './lib/payment-check-context';
import { AutoPaymentCheck } from './lib/auto-payment-check';
import { NotesPopup } from './components/notes/NotesPopup';
import { useMediaQuery } from './lib/use-media-query';
import type { ThemePref } from './components/SettingsTab';
import type { AccountingTab as AccountingSub } from './lib/accounting';

// Setiap tab dimuat on-demand. Tanpa ini seluruh modul (termasuk library berat
// seperti xlsx/exceljs/jspdf/recharts yang cuma dipakai beberapa tab) ikut masuk
// ke bundle awal, sehingga login screen pun harus menunggu ~5 MB JS.
// Nama export tidak seragam: sebagian default, sebagian named.
const lazyNamed = <K extends string>(
  loader: () => Promise<Record<K, React.ComponentType<any>>>,
  key: K,
) => lazy(() => loader().then((m) => ({ default: m[key] })));

const DashboardTab = lazyNamed(() => import('./components/DashboardTab'), 'DashboardTab');
const CatalogTab = lazyNamed(() => import('./components/CatalogTab'), 'CatalogTab');
const SalesTab = lazyNamed(() => import('./components/SalesTab'), 'SalesTab');
const PurchasesTab = lazyNamed(() => import('./components/PurchasesTab'), 'PurchasesTab');
const InventoryTab = lazyNamed(() => import('./components/InventoryTab'), 'InventoryTab');
const AccountingTab = lazyNamed(() => import('./components/accounting/AccountingTab'), 'AccountingTab');
const DoubleEntryTab = lazyNamed(() => import('./components/double-entry/DoubleEntryTab'), 'DoubleEntryTab');
const FreightInTab = lazy(() => import('./components/FreightInTab'));
const AssetsTab = lazyNamed(() => import('./components/assets/AssetsTab'), 'AssetsTab');
const PromoTab = lazyNamed(() => import('./components/PromoTab'), 'PromoTab');
const PerlengkapanTab = lazyNamed(() => import('./components/PerlengkapanTab'), 'PerlengkapanTab');
const IklanTab = lazyNamed(() => import('./components/IklanTab'), 'IklanTab');
const BebanLainnyaTab = lazy(() => import('./components/BebanLainnyaTab'));
const OngkosKirimTab = lazyNamed(() => import('./components/OngkosKirimTab'), 'OngkosKirimTab');
const IncomeTab = lazyNamed(() => import('./components/IncomeTab'), 'IncomeTab');
const PiutangTab = lazyNamed(() => import('./components/PiutangTab'), 'PiutangTab');
const UserManagementTab = lazyNamed(() => import('./components/UserManagementTab'), 'UserManagementTab');
const CsAiTab = lazyNamed(() => import('./components/CsAiTab'), 'CsAiTab');
const BusinessPartnerTab = lazyNamed(() => import('./components/BusinessPartnerTab'), 'BusinessPartnerTab');
const BankKasTab = lazyNamed(() => import('./components/BankKasTab'), 'BankKasTab');
const SettingsTab = lazyNamed(() => import('./components/SettingsTab'), 'SettingsTab');
const LaporanTab = lazyNamed(() => import('./components/laporan/LaporanTab'), 'LaporanTab');

const CheckBubble = lazyNamed(() => import('./components/receivables/CheckBubble'), 'CheckBubble');

const TabLoader: React.FC = () => (
  <div className="flex flex-col items-center justify-center py-24" role="status" aria-label="Memuat modul">
    <div className="h-8 w-8 animate-spin rounded-full border-4 border-indigo-650 border-t-transparent"></div>
    <p className="mt-4 text-sm text-neutral-500 font-medium">Memuat modul...</p>
  </div>
);

/** Bubble Cek pelunasan, di halaman mana pun */
const CheckBubbleHost: React.FC<{ onResults: () => void }> = ({ onResults }) => (usePaymentCheck().run ? <Suspense fallback={null}><CheckBubble onResults={onResults} /></Suspense> : null);

const MainAppContent: React.FC = () => {
  const { user, profile, loading, signInWithGoogle, loginWithEmailPassword, authError } = useAuth();
  const { sidebarHidden, setSidebarHidden } = useSidebar();
  const [activeTab, setActiveTab ] = useState('dashboard');
  const [askNotes, setAskNotes] = useState(false);
  const [askCheck, setAskCheck] = useState(false);
  const [activeSubTab, setActiveSubTab] = useState<AccountingSub>('laporan');

  const [showEmailForm, setShowEmailForm] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const hasPerm = (key: string) => {
    if (key === 'settings') return true;
    if (profile?.role === 'owner') return true;
    if (key === 'user-management' || key === 'cs-ai') return false;
    if (key === 'financial') return !!profile?.permissions?.['financial'];
    if (key === 'fixed-assets') return !!profile?.permissions?.['fixed-assets'] || !!profile?.permissions?.['amortisasi'];
    if (key === 'laporan' || key === 'modal' || key === 'utang') return !!profile?.permissions?.['financial'];
    if (key === 'gaji') return !!profile?.permissions?.['financial'] && !!profile?.permissions?.['financial.payroll'];
    if (key === 'partners') return !!profile?.permissions?.['financial.partners'];
    if (key === 'expenses') return ['iklan', 'ongkir', 'beban-lainnya'].some((id) => !!profile?.permissions?.[id]);
    if (key === 'double-entry') return !!profile?.permissions?.['double-entry'];
    const doubleEntryTabs = ['coa', 'journal', 'closing'];
    if (doubleEntryTabs.includes(key)) {
      if (!profile?.permissions?.['double-entry']) return false;
      return profile?.permissions?.[key] !== false;
    }
    return !!profile?.permissions?.[key];
  };

  /** Laporan Keuangan, Modal, Utang, dan Gaji adalah isi Accounting Suite, bukan tab sendiri */
  const openTab = (tab: string) => {
    if (tab === 'laporan' || tab === 'modal' || tab === 'utang' || tab === 'gaji') { setActiveSubTab(tab); setActiveTab('financial'); } else setActiveTab(tab);
  };

  useEffect(() => {  
    if (!profile) return;
    if (!hasPerm(activeTab)) {
      const availableTabs = [
        'dashboard', 'catalog', 'sales', 'promo', 'purchases', 'freight-in', 'inventory',
        'income', 'piutang', 'perlengkapan', 'iklan', 'ongkir', 'beban-lainnya', 'partners', 'fixed-assets',
        'financial', 'double-entry', 'report-sales-detail', 'report-user-activity', 'user-management', 'settings'
      ];
      const firstAvailable = availableTabs.find(tab => hasPerm(tab));
      if (firstAvailable && firstAvailable !== activeTab) {
        setActiveTab(firstAvailable);
      }
    }
  }, [profile, activeTab]);

  // Order yang dikirim waktu koneksi putus: perlengkapannya dipotong menyusul. Tidak berbuat apa-apa kalau isi paket belum diatur.
  const signedIn = !!profile;
  useEffect(() => {
    if (signedIn) import('./lib/supplies-posting').then((m) => m.catchUpSupplies()).catch((err) => console.error('Stok perlengkapan belum disusulkan', err));
  }, [signedIn]);

  // Pilihan tampilan di perangkat ini; tanpa simpanan = ikut perangkat.
  const [themePref, setThemePref] = useState<ThemePref>(() => {
    const saved = localStorage.getItem('theme');
    return saved === 'dark' || saved === 'light' ? saved : 'system';
  });
  const deviceDark = useMediaQuery('(prefers-color-scheme: dark)');
  const theme: 'light' | 'dark' = themePref === 'system' ? (deviceDark ? 'dark' : 'light') : themePref;

  const pickTheme = (next: ThemePref) => {
    setThemePref(next);
    if (next === 'system') localStorage.removeItem('theme');
    else localStorage.setItem('theme', next);
  };
  const toggleTheme = () => pickTheme(theme === 'dark' ? 'light' : 'dark');

  // Re-presents desktop tables/dialogs as mobile-native cards and sheets.
  // Presentational only — inert above 768px. See lib/mobile-presentation.ts.
  useEffect(() => initMobilePresentation(), []);

  useEffect(() => {
    if (theme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [theme]);



  // If loading user state
  if (loading) {
    return (
      <div className="kbi-boot min-h-screen bg-slate-50 dark:bg-neutral-950 flex flex-col items-center justify-center">
        {/* Mobile: a shelf of book spines draws itself while the app boots */}
        <div className="kbi-boot__shelf md:hidden" role="status" aria-label="Memuat">
          <i /><i /><i />
        </div>
        <p className="kbi-boot__label md:hidden">Memuat ERP</p>

        <div className="hidden md:flex flex-col items-center space-y-4">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-indigo-650 border-t-transparent"></div>
          <p className="text-sm text-neutral-500 font-medium">Memuat KangenBukuIndo ERP...</p>
        </div>
      </div>
    );
  }

  // Not authenticated login gate screen
  if (!user) {
    return (
      <div className="kbi-auth min-h-screen bg-[#fafafa] dark:bg-[#0b0a0f] flex items-center justify-center p-4">
        <div className="kbi-auth__card w-full max-w-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-3xl p-8 shadow-2xl flex flex-col justify-between space-y-8 relative overflow-hidden">

          <div className="kbi-auth__ornament absolute top-0 right-0 p-3 opacity-10">
            <Sparkles className="h-32 w-32 text-indigo-500" />
          </div>

          {/* Mobile-only: a shelf of book spines — the brand in one glance */}
          <div className="kbi-auth__art md:hidden" aria-hidden="true">
            <i /><i /><i /><i /><i />
          </div>

          <div className="text-center space-y-3 relative z-10">
            <div className="hidden md:inline-flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-650/10 text-indigo-600 mb-2">
              <BookOpen className="h-6 w-6" />
            </div>
            <h2 className="kbi-auth__title text-2xl font-black tracking-tight text-neutral-900 dark:text-white uppercase">KangenBukuIndo</h2>
            <p className="text-xs text-neutral-500 max-w-[280px] mx-auto leading-relaxed">
              Business ERP & Logistics Hub untuk E-Commerce Buku Indonesia di Taiwan.
            </p>
          </div>

          {/* Social Sign-in Buttons */}
          <div className="space-y-4 relative z-10">
            {authError && (
              <div className={`p-4 rounded-xl text-xs font-semibold leading-relaxed border ${
                authError.startsWith('ℹ️') 
                  ? 'bg-blue-50/50 dark:bg-blue-950/10 border-blue-200 dark:border-blue-900/50 text-blue-700 dark:text-blue-300' 
                  : 'bg-rose-50/50 dark:bg-rose-950/10 border-rose-200 dark:border-rose-900/50 text-rose-700 dark:text-rose-300'
              }`}>
                {authError}
              </div>
            )}

            <button
              onClick={() => signInWithGoogle()}
              className="kbi-auth__cta w-full py-3 px-4 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl text-sm flex items-center justify-center gap-2.5 transition shadow-indigo-200 cursor-pointer"
            >
              Sign In with Google Account
            </button>

            <div className="pt-2 border-t border-neutral-100 dark:border-neutral-800 text-center space-y-2">
              <p className="text-xs text-neutral-400 font-medium">Atau masuk dengan email & password:</p>
              {!showEmailForm ? (
                <div className="grid grid-cols-1 gap-2">
                  <button
                    onClick={() => setShowEmailForm(true)}
                    className="py-2.5 px-3 bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-neutral-700 dark:text-neutral-200 font-semibold rounded-xl text-xs transition cursor-pointer"
                  >
                    Masuk dengan Email
                  </button>
                </div>
              ) : (
                <div className="space-y-3 text-left bg-neutral-50 dark:bg-neutral-800/50 p-3 rounded-xl border border-neutral-200 dark:border-neutral-800">
                  <div className="space-y-2">
                    <input
                      type="text"
                      placeholder="Email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="w-full text-xs p-2.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 focus:outline-none focus:ring-1 focus:ring-indigo-500 text-neutral-900 dark:text-neutral-100"
                    />
                    <input
                      type="password"
                      placeholder="Password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full text-xs p-2.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 focus:outline-none focus:ring-1 focus:ring-indigo-500 text-neutral-900 dark:text-neutral-100"
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          loginWithEmailPassword(email, password);
                        }
                      }}
                    />
                  </div>
                  <div className="flex gap-2">
                    <button
                      onClick={() => setShowEmailForm(false)}
                      className="flex-1 py-2 px-3 bg-neutral-200 dark:bg-neutral-800 hover:bg-neutral-300 dark:hover:bg-neutral-700 text-neutral-700 dark:text-neutral-300 font-semibold rounded-lg text-xs transition cursor-pointer"
                    >
                      Batal
                    </button>
                    <button
                      onClick={() => loginWithEmailPassword(email, password)}
                      className="flex-1 py-2 px-3 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold rounded-lg text-xs transition cursor-pointer shadow-sm"
                    >
                      Login
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="text-[10px] text-center text-neutral-400 font-medium pt-4 border-t border-neutral-100 dark:border-neutral-800">
            KangenBukuIndo Taiwan Group Inc. · All Rights Reserved · NTD/IDR Multi-Ledger
          </div>
        </div>
      </div>
    );
  }

  // Authenticated ERP interface shell layout
  return (
    <div className="min-h-screen bg-[#FAF8F3] dark:bg-[#0c0a12] text-neutral-800 dark:text-neutral-100 flex flex-col md:flex-row relative overflow-hidden select-text">
      {/* Premium ambient decorative blurred blobs */}
      <div className="absolute top-[-10%] left-[-15%] w-[50%] h-[50%] rounded-full bg-sky-200/20 dark:bg-sky-950/10 blur-[130px] pointer-events-none select-none transition-all duration-700"></div>
      <div className="absolute bottom-[5%] right-[-10%] w-[55%] h-[55%] rounded-full bg-blue-200/25 dark:bg-blue-950/10 blur-[150px] pointer-events-none select-none transition-all duration-700"></div>
      <div className="absolute top-[25%] right-[10%] w-[40%] h-[40%] rounded-full bg-cyan-200/15 dark:bg-cyan-950/10 blur-[120px] pointer-events-none select-none transition-all duration-700"></div>

      {/* Universal Desktop Sticky Sidebar Navigation */}
      <Sidebar 
        currentTab={activeTab} 
        setTab={setActiveTab} 
        activeSubTab={activeSubTab}
        setActiveSubTab={setActiveSubTab}
        theme={theme} 
        toggleTheme={toggleTheme} 
        sidebarHidden={sidebarHidden}
        setSidebarHidden={setSidebarHidden}
      />

      {/* Mobile Top App Bar & Bottom Navigation Shell */}
      <MobileNav
        currentTab={activeTab}
        setTab={setActiveTab}
        activeSubTab={activeSubTab}
        setActiveSubTab={setActiveSubTab}
        theme={theme}
        toggleTheme={toggleTheme}
      />

      {/* Auto Order iOPEN untuk SO 7-Eleven COD (butuh extension KBI di Chrome ini) */}
      {profile?.role === 'owner' && <IopenAutoOrderWatcher />}
      <LabelBooksResponder />
      <TransferResiCollector />
      <NotesPopup onOpenNotes={() => { setActiveTab('dashboard'); setAskNotes(true); }} />
      <CheckBubbleHost onResults={() => { setActiveTab('piutang'); setAskCheck(true); }} />
      
      {/* Main panel viewport content wrapper */}
      <main className={`kbi-main ${activeTab === 'purchases' ? 'kbi-main--po ' : ''}flex-1 p-3 sm:p-6 md:p-8 lg:p-10 max-w-full px-4 sm:px-6 md:px-8 space-y-6 overflow-y-auto h-[calc(100vh-57px)] md:h-screen relative z-10 bg-[#FAF8F3] dark:bg-[#0c0a12] pb-28 md:pb-10`}>
        
        {/* Tab switcher renderer */}
        {hasPerm(activeTab) ? (
          <Suspense fallback={<TabLoader />}>
            {activeTab === 'dashboard' && <DashboardTab setTab={setActiveTab} askNotes={askNotes} onNotesShown={() => setAskNotes(false)} />}
            {activeTab === 'catalog' && <CatalogTab setTab={setActiveTab} />}
            {activeTab === 'sales' && <SalesTab setTab={setActiveTab} />}
            {activeTab === 'purchases' && <PurchasesTab setTab={setActiveTab} />}
            {activeTab === 'freight-in' && <FreightInTab setTab={setActiveTab} />}
            {activeTab === 'inventory' && <InventoryTab setTab={setActiveTab} />}
            {activeTab === 'bank-kas' && <BankKasTab setTab={setActiveTab} />}
            {activeTab === 'financial' && (
              <AccountingTab tab={activeSubTab} setTab={openTab} can={hasPerm} />
            )}
            {(activeTab === 'coa' || activeTab === 'journal' || activeTab === 'closing') && <DoubleEntryTab tab={activeTab} setTab={openTab} can={hasPerm} />}
            {activeTab === 'fixed-assets' && <AssetsTab />}
            {activeTab === 'income' && <IncomeTab setTab={setActiveTab} />}
            {activeTab === 'piutang' && <PiutangTab setTab={setActiveTab} askCheck={askCheck} onCheckShown={() => setAskCheck(false)} />}
            {activeTab === 'promo' && <PromoTab setTab={setActiveTab} />}
            {activeTab === 'perlengkapan' && <PerlengkapanTab />}
            {activeTab === 'iklan' && <IklanTab setTab={setActiveTab} can={hasPerm} />}
            {activeTab === 'beban-lainnya' && <BebanLainnyaTab setTab={setActiveTab} can={hasPerm} />}
            {activeTab === 'ongkir' && <OngkosKirimTab setTab={setActiveTab} can={hasPerm} />}
            {activeTab === 'partners' && <BusinessPartnerTab />}
            {(activeTab === 'daily-report' || activeTab === 'report-sales-detail' || activeTab === 'report-user-activity') && (
              <LaporanTab tab={activeTab} setTab={openTab} hasPerm={hasPerm} />
            )}
            {activeTab === 'user-management' && <UserManagementTab />}
            {activeTab === 'cs-ai' && <CsAiTab />}
            {activeTab === 'settings' && <SettingsTab setTab={setActiveTab} theme={themePref} setTheme={pickTheme} />}
          </Suspense>
        ) : (
          <div className="flex flex-col items-center justify-center h-full text-center">
            <Lock className="h-16 w-16 text-neutral-300 dark:text-neutral-700 mb-4" />
            <h2 className="text-2xl font-bold text-neutral-800 dark:text-neutral-100 mb-2">Akses Ditolak</h2>
            <p className="text-neutral-500 dark:text-neutral-400 max-w-md">
              Anda tidak memiliki izin untuk mengakses modul <b>{activeTab}</b>. Silakan hubungi Owner untuk meminta akses.
            </p>
          </div>
        )}
      </main>
    </div>
  );
};

export default function App() {
  return (
    <SidebarProvider>
      <AuthProvider>
        <PaymentCheckProvider>
          {/* Cek pelunasan harian yang dibuka extension KBI Auto 出貨 (?kbiAutoCheck=…); tanpa tampilan */}
          <AutoPaymentCheck />
          <MainAppContent />
        </PaymentCheckProvider>
      </AuthProvider>
    </SidebarProvider>
  );
}
