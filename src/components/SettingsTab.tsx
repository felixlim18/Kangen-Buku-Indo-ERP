// Halaman Pengaturan: satu menu dengan pencarian, dan satu bagian terbuka di kanannya.
// Owner melihat semuanya; staff hanya daftar pilihan dan akunnya sendiri (dijaga juga oleh firestore.rules).
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { sidePanel } from '../lib/side-panel';
import { doc, onSnapshot } from 'firebase/firestore';
import { ChevronLeft } from 'lucide-react';
import { useAuth } from '../lib/auth-context';
import { db } from '../lib/firebase';
import { IOPEN_AUTO_SETTINGS_DOC, setFamistoreAuto, setIopenAuto } from '../lib/iopen-auto-order';
import { LIST_IDS, LISTS, settingsNav, type ListId } from '../lib/settings-lists';
import { countUsage, explainError, requireOnline, useLists } from '../lib/settings-store';
import { useSettings } from '../lib/use-settings';
import { AskDialog, Toast, type Ask, type ToastState } from './sales/desktop/parts';
import { changedKeys, Identity, type BrandEdits } from './settings/Identity';
import { LinePage, lineProblem } from './settings/LinePage';
import { ListPage, type Usage } from './settings/ListPage';
import { Segments, Switch, type Run } from './settings/parts';
import './sales/desktop/SalesDesktop.css';
import './settings/Settings.css';

export type ThemePref = 'light' | 'dark' | 'system';
type Section = 'usaha' | ListId | 'auto' | 'line' | 'akun';

const PAGES: Record<Exclude<Section, ListId>, { title: string; words: string }> = {
  usaha: { title: 'Identitas usaha', words: 'logo ikon nama alamat kontak rekening bank post office invoice laporan branding' },
  auto: { title: 'Otomatisasi', words: 'auto order iopen famistore cs ai' },
  line: { title: 'Notifikasi LINE', words: 'owner reseller token webhook laporan pagi return siap dikirim' },
  akun: { title: 'Akun saya', words: 'nama email peran tema gelap terang keluar logout' },
};
const isList = (s: Section): s is ListId => s in LISTS;

interface NavItem { key: string; label: string; meta?: string; tone?: string; current?: boolean; go: () => void }

export const SettingsTab: React.FC<{ setTab: (tab: string) => void; theme: ThemePref; setTheme: (t: ThemePref) => void }> = ({ setTab, theme, setTheme }) => {
  const { branding, lineSettings, saveBranding, saveLineSettings } = useSettings();
  const { user, profile, logout, updateDisplayName } = useAuth();
  const owner = profile?.role === 'owner';
  const { lists, ready } = useLists();

  const [section, setSection] = useState<Section>(() => settingsNav.open || (owner ? 'usaha' : 'channel'));
  /** Di HP hanya satu yang tampil: menunya atau isinya */
  const [view, setView] = useState<'menu' | 'isi'>(() => (settingsNav.open ? 'isi' : 'menu'));
  useEffect(() => { settingsNav.open = undefined; }, []);
  const [openId, setOpenId] = useState<string>();
  const [search, setSearch] = useState('');
  const [edits, setEdits] = useState<BrandEdits>({});
  const [usage, setUsage] = useState<Usage>({});
  const [autoOn, setAutoOn] = useState({ iopen: false, famistore: false });
  const [accountName, setAccountName] = useState<string | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), toast.error ? 12000 : 8000); return () => clearTimeout(t); }, [toast]);
  useEffect(() => onSnapshot(doc(db, 'settings', IOPEN_AUTO_SETTINGS_DOC), (snap) => setAutoOn({ iopen: !!snap.data()?.enabled, famistore: !!snap.data()?.famistore?.enabled }), () => {}), []);

  // Jumlah pemakaian dihitung untuk daftar yang sedang dibuka, dan lagi setiap kali namanya berubah
  const listed = isList(section) ? section : null;
  const signature = listed ? JSON.stringify([lists[listed], lists.platform, lists.marketplace].map((l) => l.map((x) => [x.id, x.name, x.orderCategory]))) : '';
  useEffect(() => {
    if (!listed || !ready) return;
    let live = true;
    lists[listed].forEach((item) => countUsage(listed, item, lists).catch((err) => { console.warn('Gagal menghitung pemakaian:', err); return null; })
      .then((n) => { if (live) setUsage((u) => ({ ...u, [item.id]: n })); }));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listed, ready, signature]);

  const warn = useCallback((text: string) => setToast({ text, error: true }), []);
  const run: Run = useCallback(async (done, work, undo) => {
    try {
      const result = await work();
      const back = undo?.(result);
      setToast({
        text: typeof done === 'string' ? done : done(result),
        undo: back && (() => { back().then(() => setToast({ text: 'Dikembalikan seperti semula' })).catch((err) => warn(`Belum dikembalikan: ${explainError(err)}`)); }),
      });
      return true;
    } catch (err) {
      console.error('Pengaturan gagal disimpan:', err);
      warn(`Belum tersimpan: ${explainError(err)}`);
      return false;
    }
  }, [warn]);

  const go = (to: Section, id?: string) => {
    setSection(to); setOpenId(id); setView('isi'); setSearch('');
    root.current?.closest('.kbi-main')?.scrollTo(0, 0);
    window.scrollTo(0, 0); // di HP yang bergulir seluruh halaman
  };
  const dirty = changedKeys(branding, edits).length > 0;
  const lineOff = lineProblem(lineSettings);
  const allowed = (s: Section) => owner || isList(s) || s === 'akun';

  const nav = useMemo<{ title: string; items: NavItem[] }[]>(() => {
    const item = (s: Section, extra: Partial<NavItem> = {}): NavItem => ({ key: s, label: isList(s) ? LISTS[s].title : PAGES[s as keyof typeof PAGES].title, current: s === section, go: () => go(s), ...extra });
    const word = search.trim().toLowerCase();
    if (word) {
      const items: NavItem[] = (Object.keys(PAGES) as (keyof typeof PAGES)[]).filter((s) => allowed(s) && `${PAGES[s].title} ${PAGES[s].words}`.toLowerCase().includes(word)).map((s) => item(s, { current: false }));
      LIST_IDS.forEach((l) => {
        if (LISTS[l].title.toLowerCase().includes(word)) items.push(item(l, { current: false }));
        lists[l].filter((x) => x.name.toLowerCase().includes(word)).forEach((x) => items.push({ key: x.id, label: x.name, meta: LISTS[l].title, go: () => go(l, x.id) }));
      });
      return items.length ? [{ title: 'Hasil pencarian', items }] : [];
    }
    const list = (l: ListId) => item(l, { meta: ready ? String(lists[l].length) : '' });
    return [
      ...(owner ? [{ title: 'Usaha', items: [item('usaha', dirty ? { meta: 'Diubah', tone: 'amber' } : {})] }] : []),
      { title: 'Pilihan di Sales Order', items: LIST_IDS.filter((l) => l !== 'belanja').map(list) },
      { title: 'Pilihan di Purchase Order', items: [list('belanja')] },
      ...(owner ? [{ title: 'Berjalan otomatis', items: [item('auto'), item('line', lineOff ? { meta: lineSettings.enabled ? 'Belum siap' : 'Mati', tone: 'amber' } : { meta: 'Aktif', tone: 'green' })] }] : []),
      { title: 'Akun', items: [item('akun')] },
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, section, lists, ready, owner, dirty, lineOff, lineSettings.enabled]);

  const toggleAuto = (site: 'iopen' | 'famistore') => {
    const title = site === 'iopen' ? 'Auto Order iOPEN' : 'Auto Order FamiStore', set = site === 'iopen' ? setIopenAuto : setFamistoreAuto;
    const uid = user?.uid || '';
    const save = async (on: boolean, resume = false) => { requireOnline(); await set(on, uid, resume); };
    if (autoOn[site]) return run(`${title} dimatikan`, () => save(false), () => () => save(true, true));
    setAsk({
      title: `Nyalakan ${title}?`, body: 'Hanya order yang dibuat mulai sekarang yang diproses. Order lama tidak ikut.', yes: 'Nyalakan',
      run: () => { run(`${title} menyala`, () => save(true)); },
    });
  };
  const name = accountName ?? profile?.displayName ?? '';

  return (
    <div ref={root} className="kbi-set kbi-sd-theme">
      <div className="kbi-set-top">
        <h1>Pengaturan</h1>
        <input className="kbi-set-find" type="search" aria-label="Cari pengaturan" placeholder="Cari pengaturan, misalnya 7-Eleven" value={search} onChange={(e) => { setSearch(e.target.value); setView('menu'); }} />
      </div>
      <div className="kbi-set-grid" data-view={view}>
        <nav ref={sidePanel} className="kbi-set-nav kbi-set-side" aria-label="Bagian pengaturan">
          {nav.map((g) => (
            <React.Fragment key={g.title}>
              <h3>{g.title}</h3>
              {g.items.map((n) => <button key={n.key} type="button" aria-current={n.current ? 'page' : undefined} onClick={n.go}><span>{n.label}</span><span className="kbi-sd-num" data-tone={n.tone}>{n.meta}</span></button>)}
            </React.Fragment>
          ))}
          {!nav.length && <p className="kbi-set-none">Tidak ada pengaturan dengan kata itu.</p>}
        </nav>

        <div className="kbi-set-main">
          <button type="button" className="kbi-set-back" onClick={() => setView('menu')}><ChevronLeft size={18} aria-hidden="true" />Semua pengaturan</button>

          {section === 'usaha' && allowed('usaha') && <Identity saved={branding} edits={edits} setEdits={setEdits} save={saveBranding} run={run} warn={warn} />}

          {listed && <ListPage key={`${listed}:${openId || ''}`} list={listed} lists={lists} ready={ready} usage={usage} openId={openId} run={run} ask={setAsk} />}

          {section === 'auto' && allowed('auto') && (
            <section className="kbi-set-card">
              <div className="kbi-set-head"><div><h2>Otomatisasi</h2><p className="kbi-set-soft">Semua yang berjalan sendiri di ERP, dalam satu tempat.</p></div></div>
              <div className="kbi-set-set"><div><b>Auto Order iOPEN</b><p className="kbi-set-soft">Order baru Direct Order, 7-Eleven, COD, dan belum punya nomor order langsung dibuatkan di iOPEN Mall.</p><p className="kbi-set-hint" data-tone={autoOn.iopen ? 'green' : undefined}>{autoOn.iopen ? 'Aktif selama ERP terbuka di Chrome yang memakai extension KBI' : 'Mati. Order iOPEN dibuat lewat tombol di tiap order'}</p></div><Switch on={autoOn.iopen} label="Auto Order iOPEN" onChange={() => toggleAuto('iopen')} /></div>
              <div className="kbi-set-set"><div><b>Auto Order FamiStore</b><p className="kbi-set-soft">Order baru Direct Order dengan platform FamiStore, FamilyMart, COD, dan belum punya nomor order langsung dibuatkan di FamiStore.</p><p className="kbi-set-hint" data-tone={autoOn.famistore ? 'green' : undefined}>{autoOn.famistore ? 'Aktif selama ERP terbuka di Chrome yang memakai extension KBI' : 'Mati. Order FamiStore dibuat lewat tombol di tiap order'}</p></div><Switch on={autoOn.famistore} label="Auto Order FamiStore" onChange={() => toggleAuto('famistore')} /></div>
              <div className="kbi-set-set"><div><b>CS AI di LINE</b><p className="kbi-set-soft">Menyiapkan balasan untuk chat pelanggan di LINE Kangenbukuindo CS.</p></div><button type="button" className="kbi-sd-btn kbi-sd-btn--big" onClick={() => setTab('cs-ai')}>Buka CS AI</button></div>
              <div className="kbi-set-set"><div><b>Notifikasi LINE</b><p className="kbi-set-soft">Order baru, siap dikirim, return, dan laporan pagi.</p></div><button type="button" className="kbi-sd-btn kbi-sd-btn--big" onClick={() => go('line')}>Atur notifikasi</button></div>
            </section>
          )}

          {section === 'line' && allowed('line') && <LinePage settings={lineSettings} save={saveLineSettings} run={run} />}

          {section === 'akun' && (
            <section className="kbi-set-card">
              <div className="kbi-set-head"><div><h2>Akun saya</h2><p className="kbi-set-soft">Hanya berlaku untuk akun ini.</p></div></div>
              <div className="kbi-set-form kbi-set-form--narrow">
                <form onSubmit={async (e) => { e.preventDefault(); if (await run('Nama akun disimpan', () => { requireOnline(); return updateDisplayName(name); })) setAccountName(null); }}>
                  <label className="kbi-set-lab" htmlFor="set-account">Nama akun</label>
                  <div className="kbi-set-join">
                    <input id="set-account" className="kbi-set-in" value={name} disabled={!owner} onChange={(e) => setAccountName(e.target.value)} />
                    {owner && <button type="submit" className="kbi-sd-btn" disabled={!name.trim() || name.trim() === profile?.displayName}>Simpan</button>}
                  </div>
                  <p className="kbi-set-hint">{owner ? 'Tercatat di jejak kegiatan dan order yang dibuat.' : 'Nama akun staff hanya bisa diubah owner.'}</p>
                </form>
                <div><span className="kbi-set-lab">Email dan peran</span><p className="kbi-set-mail">{profile?.email}, {owner ? 'Owner' : 'Staff'}</p></div>
                <div><span className="kbi-set-lab">Tampilan di perangkat ini</span><Segments<ThemePref> value={theme} label="Tampilan" options={[['light', 'Terang'], ['dark', 'Gelap'], ['system', 'Ikut perangkat']]} onPick={setTheme} /></div>
                <div className="kbi-set-acts kbi-set-acts--plain">
                  {owner && <button type="button" className="kbi-sd-btn kbi-sd-btn--big" onClick={() => setTab('user-management')}>Buka Manajemen User</button>}
                  <button type="button" className="kbi-sd-btn kbi-sd-btn--big kbi-sd-btn--danger" onClick={() => logout()}>Keluar</button>
                </div>
              </div>
            </section>
          )}
        </div>
      </div>
      {ask && <AskDialog ask={ask} onClose={() => setAsk(null)} />}
      {toast && <Toast toast={toast} above={false} onClose={() => setToast(null)} />}
    </div>
  );
};
