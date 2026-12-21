// Stok & Value: memuat data, menyimpan stok dan jurnal, dan memilih bagian yang tampil. Tampilannya di ./inventory.
import React, { useCallback, useEffect, useMemo, useRef, useState, useTransition } from 'react';
import { collection, doc, getDocs, query, Timestamp, updateDoc, where, writeBatch } from 'firebase/firestore';
import { Download, Plus, RotateCw, Search, X } from 'lucide-react';
import { logUserActivity } from '../lib/activity-logger';
import { useAuth } from '../lib/auth-context';
import { toLocalDateStr } from '../lib/date-utils';
import { db } from '../lib/firebase';
import { cacheKey, getCached, invalidateCollections } from '../lib/firestore-cache';
import { getAllBooksStockData, getCurrentKontrolStokForBook } from '../lib/inventory-utils';
import { getNextJournalId } from '../lib/journalUtils';
import { shortDate } from '../lib/order-dates';
import { buildPerpetualIndex, buildReportRows, type PerpetualData } from '../lib/perpetual-inventory';
import { purchaseNav, type BuyLine } from '../lib/purchase-nav';
import { BOUNDS } from '../lib/query-bounds';
import { deleteStockAdjustment, postStockAdjustment, updateAdjustmentNotes, updateStockAdjustment, type AdjustmentValues } from '../lib/stock-adjustment';
import { printSheet, saveExcel, type Sheet } from '../lib/stock-export';
import { byShort, soldCounts, stockRows, type CountRow, type StockRow } from '../lib/stock-list';
import { adjustKind, adjustValue, checkOf, ledgerBalances, monthFlow, monthName, reversedIds, shiftMonth, valueOf } from '../lib/stock-value';
import { useMediaQuery } from '../lib/use-media-query';
import type { Book, DamagedStock, InventoryLedgerEntry, InventoryRecord, JournalEntry } from '../types';
import './sales/desktop/SalesDesktop.css';
import './sales/desktop/OrderWindows.css';
import './purchases/Purchases.css';
import './inventory/Inventory.css';
import { AskDialog, Menu, Toast, type Ask, type ToastState } from './sales/desktop/parts';
import { AdjustScreen } from './inventory/AdjustScreen';
import { AdjustWindow } from './inventory/AdjustWindow';
import { OpnameScreen } from './inventory/OpnameScreen';
import { cents, num } from './inventory/pieces';
import { StockScreen } from './inventory/StockScreen';
import { ValueScreen } from './inventory/ValueScreen';

/** Koleksi yang dibutuhkan tab ini. Urutannya harus sama dengan destructure di loader. */
const INVENTORY_COLLECTIONS = [
  'catalog', 'inventory', 'inventoryLedger', 'damagedStock',
  'journalEntries', 'closedPeriods', 'purchaseOrders', 'freightIn', 'salesOrders',
] as const;

export interface InventoryData {
  books: Book[];
  inventoryList: InventoryRecord[];
  ledgerEntries: InventoryLedgerEntry[];
  damagedRecords: DamagedStock[];
  journals: JournalEntry[];
  closedPeriods: string[];
  purchaseOrders: any[];
  freightIn: any[];
  salesOrders: any[];
}

// Identitas stabil - dipakai sebagai state awal supaya memo tidak thrashing.
const EMPTY_INVENTORY_DATA: InventoryData = Object.freeze({
  books: [], inventoryList: [], ledgerEntries: [], damagedRecords: [],
  journals: [], closedPeriods: [], purchaseOrders: [], freightIn: [], salesOrders: [],
}) as InventoryData;

/**
 * Bentuk tiap koleksi: inventory/inventoryLedger/damagedStock disimpan tanpa `id` dari dokumen,
 * closedPeriods hanya id-nya, sisanya `{ id, ...data }`.
 */
async function fetchInventoryCollection(name: string): Promise<any[]> {
  const bound = BOUNDS[name];
  const ref = collection(db, name);
  const snap = await getDocs(
    bound ? query(ref, where(bound.field, '>=', Timestamp.fromDate(bound.value))) : ref
  );
  const out: any[] = [];
  if (name === 'closedPeriods') {
    snap.forEach((d) => out.push(d.id));
  } else if (name === 'inventory' || name === 'inventoryLedger' || name === 'damagedStock') {
    snap.forEach((d) => out.push(d.data()));
  } else {
    snap.forEach((d) => out.push({ id: d.id, ...d.data() }));
  }
  return out;
}

type Part = 'stok' | 'nilai' | 'sesuaikan' | 'opname';
const HINT: Record<Part, string> = { stok: 'Cari judul buku', nilai: 'Cari judul buku', sesuaikan: 'Cari buku, nomor, atau alasan', opname: 'Cari judul buku yang dihitung' };
const CHECK_MONTHS = 6;
const thisMonth = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };

export const InventoryTab: React.FC<{ setTab?: (tab: string) => void }> = ({ setTab }) => {
  const { user, profile } = useAuth();
  const mobile = useMediaQuery('(max-width: 767px)');
  const isStaffValue = profile?.role === 'owner' || profile?.role === 'staff';
  const hasPerm = (key: string) => profile?.role === 'owner' || !!profile?.permissions?.[key];
  const canValue = hasPerm('inventory.laporan');
  const parts = ([
    ['stok', 'Stok', hasPerm('inventory.kontrol')],
    ['nilai', mobile ? 'Nilai' : 'Nilai bulanan', canValue],
    ['sesuaikan', 'Penyesuaian', isStaffValue],
    ['opname', mobile ? 'Opname' : 'Stock opname', hasPerm('inventory.opname')],
  ] as [Part, string, boolean][]).filter(([, , ok]) => ok);

  const [chosen, setChosen] = useState<Part>('stok');
  const part: Part | undefined = parts.some(([k]) => k === chosen) ? chosen : parts[0]?.[0];
  // Nilai bulanan dihitung saat dibuka; dengan transition, tombol bagiannya tetap bisa diklik.
  const [waiting, startTransition] = useTransition();
  const [q, setQ] = useState('');
  const [openId, setOpenId] = useState('');
  const [month, setMonth] = useState(thisMonth);
  const [win, setWin] = useState<{ record: DamagedStock | null; book?: string } | null>(null);
  const [menu, setMenu] = useState(false);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [adjustTab, setAdjustTab] = useState<'semua' | 'terbalik'>('semua');

  // ===== Data =====
  const [data, setData] = useState<InventoryData>(EMPTY_INVENTORY_DATA);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [fetchedAt, setFetchedAt] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const loaded = useRef(false);

  // Dilayani cache sesi (firestore-cache.ts) sehingga buka-tutup tab tidak mengunduh ulang; `force` dipakai tombol
  // Data dan dipanggil setelah setiap tulisan. Hasilnya false kalau gagal.
  const loadData = useCallback(async (force = false): Promise<boolean> => {
    if (force) setRefreshing(true); else setStatus('loading');
    try {
      if (force) invalidateCollections(...INVENTORY_COLLECTIONS);
      const [books, inventoryList, ledgerEntries, damagedRecords, journals, closedPeriods, purchaseOrders, freightIn, salesOrders] = await Promise.all(
        INVENTORY_COLLECTIONS.map((name) => getCached(cacheKey(name, BOUNDS[name]?.describe), () => fetchInventoryCollection(name)))
      );
      setData({ books, inventoryList, ledgerEntries, damagedRecords, journals, closedPeriods, purchaseOrders, freightIn, salesOrders });
      setFetchedAt(Date.now());
      setStatus('ready');
      loaded.current = true;
      return true;
    } catch (err) {
      console.error('Error fetching data for InventoryTab:', err);
      // Angka yang sudah tampil tidak dibuang hanya karena muat ulangnya gagal
      if (loaded.current) setToast({ text: 'Data terbaru gagal dimuat. Angka yang tampil masih yang lama.', error: true });
      else setStatus('error');
      return false;
    } finally {
      setRefreshing(false);
    }
  }, []);
  useEffect(() => { void loadData(); }, [loadData]);

  const { books, inventoryList, ledgerEntries, damagedRecords, journals, closedPeriods, purchaseOrders, freightIn, salesOrders } = data;
  const ready = status === 'ready';

  // ===== Stok =====
  const rows = useMemo(() => stockRows(
    getAllBooksStockData(books, inventoryList, ledgerEntries, purchaseOrders, salesOrders, damagedRecords), inventoryList, soldCounts(salesOrders)
  ), [books, inventoryList, ledgerEntries, purchaseOrders, salesOrders, damagedRecords]);
  const readyOf = (bookId: string) => getCurrentKontrolStokForBook(bookId, inventoryList, ledgerEntries, purchaseOrders, salesOrders, damagedRecords);
  /** Modal untuk penyesuaian: rata-rata bergerak, atau harga di katalog kalau belum ada */
  const costOf = (bookId: string): number => {
    const mac = inventoryList.find((i) => i.bookId === bookId)?.movingAverageCost || 0;
    return mac > 0 ? mac : (books.find((b) => b.id === bookId) as any)?.priceNTD || 0;
  };

  // ===== Nilai bulanan =====
  const index = useMemo(() => {
    const d: PerpetualData = { inventoryList, ledgerEntries, purchaseOrders, salesOrders, journals, freightIn, damagedRecords, books };
    return ready ? buildPerpetualIndex(d) : null;
  }, [ready, inventoryList, ledgerEntries, purchaseOrders, salesOrders, journals, freightIn, damagedRecords, books]);
  const value = useMemo(() => {
    if (part !== 'nilai' || !index) return null;
    const months = Array.from({ length: CHECK_MONTHS }, (_, i) => shiftMonth(month, i + 1 - CHECK_MONTHS));
    const sheets = [shiftMonth(months[0], -1), ...months].map((m) => buildReportRows(index, books, m));
    const ledger = ledgerBalances(journals, months), reportRows = sheets[CHECK_MONTHS];
    return {
      rows: reportRows,
      flow: monthFlow(index, reportRows, valueOf(sheets[CHECK_MONTHS - 1]), month, damagedRecords),
      checks: months.map((m, i) => checkOf(m, valueOf(sheets[i + 1]), ledger[i])),
    };
  }, [part, index, books, month, journals, damagedRecords]);
  const reversed = useMemo(() => reversedIds(damagedRecords, journals), [damagedRecords, journals]);
  const reversedNow = useMemo(() => {
    const list = damagedRecords.filter((r) => reversed.has(r.id) && String(r.date).slice(0, 7) <= month);
    return { count: list.length, effect: Math.abs(list.reduce((n, r) => n + 2 * adjustValue(r), 0)) };
  }, [damagedRecords, reversed, month]);
  // Tanda "beda" di nama bagian, dihitung setelah daftar stoknya tampil
  const [offNow, setOffNow] = useState(false);
  useEffect(() => {
    if (!index || !canValue) return;
    const t = setTimeout(() => {
      const m = thisMonth();
      setOffNow(!checkOf(m, valueOf(buildReportRows(index, books, m)), ledgerBalances(journals, [m])[0]).ok);
    }, 400);
    return () => clearTimeout(t);
  }, [index, books, journals, canValue]);

  // ===== Menyimpan =====
  const email = profile?.email || 'system';
  const afterSave = async (text: string) => { await loadData(true); setToast({ text }); };

  const saveAdjustment = async (record: DamagedStock | null, v: AdjustmentValues, notesOnly: boolean) => {
    if (record && notesOnly) {
      await updateAdjustmentNotes(record, v.notes);
      return afterSave('Alasannya diperbarui');
    }
    if (record) {
      await updateStockAdjustment(record, v, { inventoryList, readyOf, costOf }, email);
      return afterSave('Penyesuaian diperbarui, jurnalnya dibuat ulang');
    }
    await postStockAdjustment({
      bookId: v.book.id, bookName: v.book.bookName, bookInventory: inventoryList.find((i) => i.bookId === v.book.id) || null, movingAverageCost: costOf(v.book.id),
      currentReady: readyOf(v.book.id), adjustmentType: v.type, qty: v.qty, date: v.date, notes: v.notes, userEmail: email,
    });
    return afterSave(`${num(v.qty)} buku ${v.type.replace('Barang ', '').toLowerCase()} tercatat: ${v.book.bookName}`);
  };
  const removeAdjustment = async (record: DamagedStock) => {
    await deleteStockAdjustment(record, { inventoryList, readyOf });
    return afterSave(`Penyesuaian dibatalkan, stok ${record.bookName} dikembalikan`);
  };
  const postCount = async (r: CountRow, date: string, notes: string) => {
    await postStockAdjustment({
      bookId: r.id, bookName: r.title, bookInventory: inventoryList.find((i) => i.bookId === r.id) || null, movingAverageCost: r.modal,
      currentReady: readyOf(r.id), adjustmentType: r.diff > 0 ? 'Barang Lebih' : 'Barang Kurang', qty: Math.abs(r.diff), date, notes, userEmail: email, source: 'opname',
    });
  };
  const saveMin = async (row: StockRow, min: number, undo = true) => {
    const apply = (n: number) => setData((d) => ({ ...d, books: d.books.map((b) => (b.id === row.id ? { ...b, minOrder: n } : b)) }));
    apply(min);
    try {
      await updateDoc(doc(db, 'catalog', row.id), { minOrder: min, updatedAt: Timestamp.now() });
      invalidateCollections('catalog');
      void logUserActivity(user?.email || '', profile?.displayName || '', profile?.role || '', 'UPDATE', 'CATALOG', row.id, `Stok minimum ${row.title}: ${row.min} menjadi ${min}`);
      setToast({ text: `Stok minimum ${row.title} jadi ${num(min)}`, undo: undo ? () => { void saveMin({ ...row, min }, row.min, false); } : undefined });
    } catch (err: any) {
      apply(row.min);
      setToast({ text: `Stok minimum gagal disimpan: ${err?.message || err}`, error: true });
    }
  };

  const check = value?.checks[CHECK_MONTHS - 1];
  const postGap = () => {
    if (!check || check.ok) return;
    if (closedPeriods.includes(month)) return setToast({ text: `Periode ${monthName(month)} sudah ditutup. Jurnal selisih tidak bisa ditambahkan.`, error: true });
    const diff = Math.round(check.gap), abs = Math.abs(diff);
    const onHand = { accountCode: '1201', account: 'Inventory On Hand' }, gain = { accountCode: '4210', account: 'Laba/Rugi Selisih Kurs' };
    const [debit, credit] = diff > 0 ? [onHand, gain] : [gain, onHand];
    setAsk({
      title: `Catat selisih ${cents(abs)}?`,
      body: `Jurnal akhir ${monthName(month)}: debit ${debit.accountCode} ${debit.account}, kredit ${credit.accountCode} ${credit.account}. Laba bulan itu ikut ${diff > 0 ? 'naik' : 'turun'}. Pakai hanya kalau penyebabnya sudah dicari dan tidak bisa dibetulkan.`,
      yes: 'Catat jurnal', no: 'Batal', danger: true,
      run: async () => {
        try {
          const [y, m] = month.split('-').map(Number);
          const lastDay = new Date(y, m, 0, 23, 59, 59);
          // refId tetap per bulan supaya bisa dilacak; nomor jurnalnya baru setiap kali.
          const id = await getNextJournalId(`${month}-${String(lastDay.getDate()).padStart(2, '0')}`);
          const batch = writeBatch(db);
          batch.set(doc(db, 'journalEntries', id), {
            id, date: Timestamp.fromDate(lastDay), refId: `ADJ-INV-${month}`, refType: 'inventory_adjustment',
            description: `Jurnal Penyesuaian Selisih Pembulatan Persediaan Fisik vs Ledger (${month})`,
            lines: [{ ...debit, debit: abs, credit: 0 }, { ...credit, debit: 0, credit: abs }],
            createdAt: Timestamp.now(), createdByName: profile?.displayName || user?.displayName || user?.email || 'Sistem ERP',
          });
          await batch.commit();
          await afterSave(`Jurnal ${id} sebesar ${cents(abs)} tercatat`);
        } catch (err: any) {
          console.error('Failed to post adjustment journal:', err);
          setToast({ text: `Jurnal selisih gagal dicatat: ${err?.message || err}`, error: true });
        }
      },
    });
  };

  // ===== Pindah tempat =====
  const go = (next: Part) => startTransition(() => { setChosen(next); setQ(''); setOpenId(''); setMenu(false); if (next === 'sesuaikan') setAdjustTab('semua'); });
  const buy = setTab && isStaffValue && hasPerm('purchases') ? (lines: BuyLine[]) => { purchaseNav.lines = lines; setTab('purchases'); } : undefined;
  const openOrder = setTab && hasPerm('sales') ? (code: string) => { localStorage.setItem('search_sales_order_filter', String(code || '').replace(/^#+/, '')); setTab('sales'); } : undefined;
  const openPo = setTab && hasPerm('purchases') ? (code: string) => { localStorage.setItem('search_po_filter', code); setTab('purchases'); } : undefined;

  // ===== Unduh =====
  const sheet = (): Sheet => {
    const stamp = toLocalDateStr(), nt = (v: number) => Math.round(v) / 100;
    if (part === 'nilai' && value) return {
      title: `Nilai persediaan ${monthName(month)}`, file: `Nilai persediaan ${month}`, head: ['Buku', 'Awal', 'Masuk', 'Keluar', 'Rusak', 'Akhir', 'Modal per buku (NT$)', 'Nilai (NT$)'],
      rows: value.rows.filter((r) => r.stokAwal || r.stokMasuk || r.stokKeluar || r.rusak || r.stokAkhir || Math.abs(r.totalNilaiStok) >= 0.5).sort((a, b) => b.totalNilaiStok - a.totalNilaiStok)
        .map((r) => [r.book.bookName || '', r.stokAwal, r.stokMasuk, r.stokKeluar, r.rusak, r.stokAkhir, nt(r.hargaRataRata), nt(r.totalNilaiStok)]),
    };
    if (part === 'sesuaikan') return {
      title: 'Penyesuaian stok', file: `Penyesuaian stok ${stamp}`, head: ['Tanggal', 'Nomor', 'Jenis', 'Buku', 'Jumlah', 'Nilai (NT$)', 'Alasan'],
      rows: [...damagedRecords].sort((a, b) => String(b.date).localeCompare(String(a.date))).map((r) => [r.date || '', r.docNo || '', adjustKind(r), r.bookName || '', (adjustKind(r) === 'Lebih' ? 1 : -1) * (r.qty || 0), nt(adjustValue(r)), r.notes || '']),
    };
    return {
      title: `Stok buku ${shortDate(fetchedAt)}`, file: `Stok buku ${stamp}`,
      head: ['Buku', 'Di gudang', 'Di jalan', 'Dipesan', 'Sisa', 'Sedang dikirim', 'Minimum', 'Laku 90 hari', 'Saran beli', ...(canValue ? ['Modal per buku (NT$)'] : [])],
      rows: [...rows].sort(byShort).map((r) => [r.title, r.gudang, r.jalan, r.dipesan, r.sisa, r.dikirim, r.min, r.laku, r.beli, ...(canValue ? [nt(r.modal)] : [])]),
    };
  };
  const download = async (run: (s: Sheet) => void | Promise<void>) => {
    setMenu(false);
    try { await run(sheet()); } catch (err: any) { setToast({ text: `Gagal disiapkan: ${err?.message || err}`, error: true }); }
  };
  useEffect(() => {
    if (!menu) return;
    const close = (e: PointerEvent) => { if (!(e.target as Element).closest?.('[data-kbi-sd-menu]')) setMenu(false); };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [menu]);
  useEffect(() => {
    if (!toast || toast.error) return;
    const t = setTimeout(() => setToast(null), toast.undo ? 8000 : 5000);
    return () => clearTimeout(t);
  }, [toast]);

  if (!part) return <div className="kbi-sd kbi-sd-theme kbi-st"><section className="kbi-sd-card"><p className="kbi-sd-empty">Akunmu belum punya izin untuk bagian mana pun di Stok &amp; Value.</p></section></div>;

  return (
    <div className="kbi-sd kbi-sd-theme kbi-po kbi-st" data-mobile={mobile || undefined}>
      <header className="kbi-sd-head">
        <h1>Stok &amp; Value</h1>
        <div className="kbi-sd-search" data-on={!!q || undefined}>
          <Search size={17} aria-hidden="true" />
          <input type="text" aria-label={HINT[part]} placeholder={HINT[part]} value={q} onChange={(e) => { setQ(e.target.value); setOpenId(''); }} />
          {q && <button type="button" className="kbi-sd-ghost" aria-label="Hapus pencarian" onClick={() => setQ('')}><X size={16} /></button>}
        </div>
        <button type="button" className="kbi-sd-btn kbi-sd-btn--big kbi-st-refresh" disabled={refreshing || status === 'loading'} aria-label="Muat ulang data" title="Ambil data terbaru" onClick={() => void loadData(true)}>
          <RotateCw size={16} className={refreshing ? 'animate-spin' : undefined} />{!mobile && <>Data <span className="kbi-sd-num">{fetchedAt ? new Date(fetchedAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }) : '–'}</span></>}
        </button>
        {isStaffValue && <button type="button" className="kbi-sd-btn kbi-sd-btn--big kbi-sd-btn--solid" disabled={!ready} onClick={() => setWin({ record: null, book: part === 'stok' ? openId : '' })}><Plus size={16} />{mobile ? 'Catat' : 'Catat penyesuaian'}</button>}
        {!mobile && (
          <span className="kbi-sd-more" data-kbi-sd-menu>
            <button type="button" className="kbi-sd-btn kbi-sd-btn--big kbi-sd-btn--icon" aria-label="Unduh" aria-expanded={menu} disabled={!ready} onClick={() => setMenu(!menu)}><Download size={17} /></button>
            {menu && <Menu items={[{ key: 'x', label: 'Unduh Excel', run: () => void download(saveExcel) }, { key: 'p', label: 'Cetak atau simpan PDF', run: () => void download(printSheet) }]} />}
          </span>
        )}
      </header>

      <div className="kbi-st-parts" role="group" aria-label="Bagian">
        {parts.map(([k, label]) => <button key={k} type="button" aria-pressed={part === k} onClick={() => go(k)}>{label}{k === 'nilai' && offNow && <em>beda</em>}</button>)}
        {waiting && <RotateCw size={15} className="animate-spin" aria-label="Menghitung" />}
      </div>

      {status === 'loading' ? <section className="kbi-sd-card kbi-sd-wait" role="status"><RotateCw size={16} className="animate-spin" />Memuat stok…</section>
        : status === 'error' ? <div className="kbi-sd-strip" role="alert"><p><strong>Data stok gagal dimuat.</strong> Periksa koneksi lalu coba lagi.</p><button type="button" className="kbi-sd-btn" onClick={() => void loadData()}>Coba lagi</button></div>
          : part === 'stok' ? (
            <StockScreen rows={rows} data={data} query={q} mobile={mobile} openId={openId} onOpen={setOpenId} windowOpen={!!win || !!ask} canValue={canValue}
              onBuy={buy} onMin={isStaffValue && hasPerm('catalog') ? (r, n) => void saveMin(r, n) : undefined} onAdjust={isStaffValue ? (r) => setWin({ record: null, book: r.id }) : undefined} onOrder={openOrder} onPo={openPo} />
          ) : part === 'nilai' ? (value && (
            <ValueScreen month={month} thisMonth={thisMonth()} onMonth={(by) => setMonth(shiftMonth(month, by))} rows={value.rows} flow={value.flow} checks={value.checks} reversed={reversedNow} closed={closedPeriods.includes(month)} query={q} mobile={mobile}
              onOpenBook={hasPerm('inventory.kontrol') ? (id) => { go('stok'); startTransition(() => setOpenId(id)); } : undefined} onReversed={isStaffValue ? () => { go('sesuaikan'); startTransition(() => setAdjustTab('terbalik')); } : undefined} onPost={isStaffValue ? postGap : undefined} />
          )) : part === 'sesuaikan' ? (
            <AdjustScreen key={adjustTab} records={damagedRecords} reversed={reversed} closedPeriods={closedPeriods} query={q} mobile={mobile} startTab={adjustTab} onOpen={(record) => setWin({ record })} />
          ) : (
            <OpnameScreen rows={rows} query={q} mobile={mobile} closedPeriods={closedPeriods} canProcess={isStaffValue} onRefresh={async () => { if (!(await loadData(true))) throw new Error('Data terbaru gagal dimuat'); }} onPost={postCount} setToast={setToast} />
          )}

      {win && (
        <AdjustWindow record={win.record} startBook={win.book} rows={rows} costOf={costOf} closedPeriods={closedPeriods}
          onSave={(v, notesOnly) => saveAdjustment(win.record, v, notesOnly)} onDelete={() => removeAdjustment(win.record!)} onClose={() => setWin(null)} />
      )}
      {ask && <AskDialog key={ask.title} ask={ask} onClose={() => setAsk(null)} />}
      {toast && <Toast toast={toast} onClose={() => setToast(null)} />}
    </div>
  );
};
