// Freight In: data dan penyimpanan. Tampilannya di components/freight, aturannya di lib/freight-list, jurnalnya di lib/freight-posting.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { collection, onSnapshot } from 'firebase/firestore';
import { useAuth } from '../lib/auth-context';
import { sanitizePurchaseOrders } from '../lib/db-helpers';
import { db } from '../lib/firebase';
import { buildFreightViews, cleanCode, type FreightView } from '../lib/freight-list';
import { cancelCapital, createFreight, deleteFreight, editFreight, freightRate, postCapital, previewCapital, unlinkPo } from '../lib/freight-posting';
import { FreightScreen, type FreightAction } from './freight/FreightScreen';
import { FreightForm, FreightScanner, JournalWindow } from './freight/FreightWindows';
import { AskDialog, Toast, type Ask, type ToastState } from './sales/desktop/parts';

type Win = { key: 'form'; editing?: FreightView } | { key: 'journal' | 'redo'; v: FreightView } | null;

export default function FreightInTab({ setTab }: { setTab?: (tab: string) => void }) {
  const { profile } = useAuth();
  const canJournal = profile?.role === 'owner' || (!!profile?.permissions?.['double-entry'] && profile?.permissions?.journal !== false);
  const [list, setList] = useState<any[] | null>(null);
  const [purchaseOrders, setPurchaseOrders] = useState<any[] | null>(null);
  const [journals, setJournals] = useState<any[] | null>(null);
  useEffect(() => {
    const listen = (name: string, set: (rows: any[]) => void) => onSnapshot(collection(db, name),
      (snap) => set(snap.docs.map((d) => ({ ...d.data(), id: d.id }))),
      (err) => { console.error(`Gagal membaca ${name} (Freight In):`, err); setToast({ text: 'Data tidak bisa dimuat. Periksa koneksi, lalu muat ulang halaman.', error: true }); });
    const stops = [listen('freightIn', (rows) => setList(rows.map((r) => ({ ...r, freightCode: r.freightCode || r.id })))), listen('purchaseOrders', (rows) => setPurchaseOrders(sanitizePurchaseOrders(rows))), listen('journalEntries', setJournals)];
    return () => stops.forEach((stop) => stop());
  }, []);
  // Tahapnya ditentukan PO dan jurnal, jadi daftar baru benar sesudah ketiganya ada
  const loading = !list || !purchaseOrders || !journals;
  const views = useMemo(() => (loading ? [] : buildFreightViews(list, purchaseOrders, journals)), [loading, list, purchaseOrders, journals]);

  const [mobile, setMobile] = useState(() => window.innerWidth < 768);
  useEffect(() => {
    const onResize = () => setMobile(window.innerWidth < 768);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Datang dari Jurnal Umum: cari kodenya dan buka rinciannya
  const [initialQuery] = useState(() => cleanCode(localStorage.getItem('search_freight_filter')));
  useEffect(() => { localStorage.removeItem('search_freight_filter'); }, []);
  const [openCode, setOpenCode] = useState(initialQuery);

  const [win, setWin] = useState<Win>(null);
  const [scanning, setScanning] = useState(false);
  const [scanned, setScanned] = useState('');
  const [ask, setAsk] = useState<Ask | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  useEffect(() => {
    if (!toast || toast.error) return;
    const timer = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(timer);
  }, [toast]);

  const busyRef = useRef(new Set<string>());
  const [busy, setBusy] = useState(new Set<string>());
  /** Satu tindakan per freight: klik kedua diabaikan sampai yang pertama selesai */
  const track = async (id: string, text: string, work: () => Promise<unknown>) => {
    if (busyRef.current.has(id)) return;
    busyRef.current.add(id); setBusy(new Set(busyRef.current));
    try { await work(); setToast({ text }); } catch (err: any) { setToast({ text: err?.message || String(err), error: true }); } finally {
      busyRef.current.delete(id); setBusy(new Set(busyRef.current));
    }
  };

  const openForm = (editing?: FreightView) => { setScanned(''); setToast(null); setWin({ key: 'form', editing }); };
  const act = (key: FreightAction, v: FreightView) => {
    setToast(null);
    switch (key) {
      case 'edit': return openForm(v);
      case 'journal': case 'redo': return setWin({ key, v });
      case 'copy': return void navigator.clipboard.writeText(v.code).then(() => setToast({ text: `${v.code} disalin` }), () => setToast({ text: 'Tidak bisa menyalin. Izinkan akses papan klip.', error: true }));
      case 'cancel': return setAsk({
        title: `Batalkan jurnal ${v.code}?`, body: `Jurnal ${v.rec.capitalizationJournalId} dihapus dan biayanya keluar lagi dari modal buku. Freight ini bisa dijurnalkan lagi nanti.`, yes: 'Batalkan jurnal', no: 'Tidak jadi', danger: true,
        run: () => track(v.rec.id, `Jurnal ${v.code} dibatalkan`, () => cancelCapital(v.rec)),
      });
      case 'remove': return setAsk({
        title: `Hapus ${v.code}?`, body: 'Freight ini dan jurnal bayarnya dihapus, jadi Kas Rupiah bertambah lagi. Pakai hanya kalau salah catat. Tidak bisa diurungkan.', yes: 'Hapus', no: 'Tidak jadi', danger: true,
        run: () => track(v.rec.id, `${v.code} dihapus`, async () => { await deleteFreight(v.rec); setOpenCode(''); }),
      });
    }
  };
  const unlink = (v: FreightView, poId: string) => {
    const code = v.pos.find((p) => p.id === poId)?.code || 'PO';
    setAsk({
      title: `Lepas ${code}?`, body: `Buku di ${code} tidak lagi kebagian biaya ${v.code}.${v.stage === 'done' ? ` Jurnal ${v.capId || 'modalnya'} ikut dibatalkan, jadi freight ini perlu dijurnalkan lagi.` : ''}`, yes: 'Lepas', no: 'Tidak jadi', danger: true,
      run: () => track(v.rec.id, `${code} dilepas dari ${v.code}`, () => unlinkPo(v.rec, poId)),
    });
  };

  const windowOpen = !!win || scanning || !!ask;
  return (
    <>
      <FreightScreen
        views={views} loading={loading} mobile={mobile} busy={busy} windowOpen={windowOpen} initialQuery={initialQuery} openCode={openCode}
        onOpen={setOpenCode} onNew={() => openForm()} onScan={() => { setScanned(''); setScanning(true); }} onAct={act} onUnlink={unlink}
        onJournal={setTab && canJournal ? (id) => { localStorage.setItem('search_journal_filter', id); setTab('journal'); } : undefined}
      />
      {win?.key === 'form' && (
        <FreightForm
          editing={win.editing} code={scanned} rate={freightRate()} covered={scanning}
          taken={(code) => views.find((v) => v.code === code)?.rec.docNo || ''}
          onScan={() => setScanning(true)} onClose={() => setWin(null)}
          onSave={async (v) => {
            const code = win.editing ? await editFreight(win.editing.rec, v, purchaseOrders!, journals!) : await createFreight(v, list!);
            if (win.editing && openCode) setOpenCode(code);
            setWin(null);
            setToast({ text: win.editing ? `${code} disimpan` : `${code} tercatat. Jurnal bayarnya sudah dibuat.` });
          }}
        />
      )}
      {(win?.key === 'journal' || win?.key === 'redo') && (
        <JournalWindow
          v={win.v} redo={win.key === 'redo'} load={() => previewCapital(win.v.rec, purchaseOrders!, win.key === 'redo')} onClose={() => setWin(null)}
          onSave={async () => { const id = await postCapital(win.v.rec, purchaseOrders!, win.key === 'redo'); setWin(null); setToast({ text: `${win.v.code} dijurnal, ${id}` }); }}
        />
      )}
      {scanning && (
        <FreightScanner
          onClose={() => setScanning(false)}
          onCode={(code) => {
            setScanning(false); setScanned(code);
            if (win?.key === 'form') return;
            const known = views.find((v) => v.code === code);
            if (known) { setOpenCode(code); setToast({ text: `${code} sudah tercatat (${known.rec.docNo})` }); } else setWin({ key: 'form' });
          }}
        />
      )}
      {ask && <AskDialog key={ask.title} ask={ask} onClose={() => setAsk(null)} />}
      {toast && <Toast toast={toast} above={windowOpen || mobile || !!openCode} onClose={() => setToast(null)} />}
    </>
  );
}
