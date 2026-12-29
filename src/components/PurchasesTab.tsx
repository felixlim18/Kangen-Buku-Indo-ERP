import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  onSnapshot,
  doc,
  getDoc,
  setDoc,
  query,
  where,
  Timestamp,
  getDocs,
  writeBatch
} from 'firebase/firestore';
import { Decimal } from 'decimal.js';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, Loader2, Upload, X } from 'lucide-react';
import type { SalesOrder } from '../types';
import { db } from '../lib/firebase';
import { apiFetch } from '../lib/api-fetch';
import { useAuth } from '../lib/auth-context';
import { useSidebar } from '../lib/sidebar-context';
import { getModalOverlayClass, useModalEsc } from '../lib/use-modal-esc';
import { loadXLSX, loadExcelJS } from '../lib/lazy-libs';
import { logUserActivity } from '../lib/activity-logger';
import { getNextJournalId } from '../lib/journalUtils';
import {
  AUTO_ACCOUNTS,
  ensureAutoAccountExists,
  getInventoryAccount,
  getInventoryInTransitAccount,
  getCashAccount,
  poDiscountPerUnitCents,
  prepareReceiptEventData,
  writeReceiptEventAndJournal,
  findAccountBySystemKey
} from '../lib/journalAuto';
import { generateSystemPoNumber, isUnpaidTransferOrder, sanitizePurchaseOrders } from '../lib/db-helpers';
import { FALLBACK_NTD_PER_IDR, FALLBACK_NTD_PER_USD } from '../lib/exchangeRateConstants';
import { cleanCommas } from '../lib/decimal-utils';
import { formatDate, toLocalDateStr } from '../lib/date-utils';
import { getPhysicalOnHandStockForBook } from '../lib/inventory-utils';
import { buildPendingQueue } from '../lib/sales-queue';
import { displayName } from '../lib/sales-row-view';
import { byPosition, settingsNav, visibleItems } from '../lib/settings-lists';
import { purchaseNav } from '../lib/purchase-nav';
import { boughtMs, buyerNeeds, isOpenPo, NO_NEEDS, poCode, poLabel, poLeft, poRate, poResi, readyAfter } from '../lib/purchase-list';
import { assertNotBilled } from '../lib/expense-posting';
import type { CardBill } from '../lib/card';
import { amountsOf, keptItems, marksShipped, type PoDraft, type PoLine } from '../lib/purchase-form';
import { Toast, type ToastState } from './sales/desktop/parts';
import { PurchaseScreen, type PoChange } from './purchases/PurchaseScreen';
import { PurchaseForm } from './purchases/PurchaseForm';
import { CloseWindow, ReceiveWindow, type CloseValues, type ReceiveValues } from './purchases/PurchaseWindows';
import { PurchaseScan } from './purchases/PurchaseScan';
import { PurchaseBulkReceiveMobile } from './purchases/PurchaseBulkReceiveMobile';
import { receiveBatchQueue, useReceiveBatches } from './purchases/receiveBatchQueue';

type PoWindow = { key: 'form' | 'receive' | 'close'; po: any | null };

const convertStringToTimestamp = (str: string) => {
  const d = new Date(str);
  return str && !isNaN(d.getTime()) ? Timestamp.fromDate(d) : Timestamp.now();
};
const parseCommasToNumber = (val: string) => parseFloat(cleanCommas(val)) || 0;
/** Tanggal untuk catatan di PO, dari isian tanggal "2026-12-20" */
const noteDate = (day: string) => formatDate(new Date(`${day}T12:00:00`));

export const PurchasesTab = ({ setTab }: { setTab?: (tab: string) => void }) => {
  const { user, profile } = useAuth();
  const { sidebarHidden } = useSidebar();
  const isStaffValue = profile?.role === "staff" || profile?.role === "owner";
  const hasPerm = (perm: string) => profile?.role === "owner" || profile?.permissions?.[perm] === true;
  const canViewAmount = hasPerm('purchases.viewAmount');
  const canReceive = hasPerm('purchases.receive');
  const can = useMemo(() => ({ edit: isStaffValue, receive: canReceive }), [isStaffValue, canReceive]);

  const [isMobileScreen, setIsMobileScreen] = useState(typeof window !== 'undefined' ? window.innerWidth < 768 : false);
  useEffect(() => {
    const handleResize = () => setIsMobileScreen(window.innerWidth < 768);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // ===== Data =====
  const [purchaseOrders, setPurchaseOrders] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [platforms, setPlatforms] = useState<any[]>([]);
  const [pricingTiers, setPricingTiers] = useState<any[]>([]);
  const [books, setBooks] = useState<any[]>([]);
  const [freightInList, setFreightInList] = useState<any[]>([]);
  // Penentu stok di gudang. Kosong (undefined) selama belum termuat, supaya buku tidak tampak habis.
  const [stockData, setStockData] = useState<{ inventory?: any[]; ledger?: any[]; orders?: SalesOrder[]; damaged?: any[] }>({});

  const [cardBills, setCardBills] = useState<CardBill[]>([]);
  const [toast, setToast] = useState<ToastState | null>(null);
  useEffect(() => {
    if (!toast || toast.error) return;
    const timer = setTimeout(() => setToast(null), 8000);
    return () => clearTimeout(timer);
  }, [toast]);
  const failed = (what: string, err: any) => setToast({ text: `${what}: ${err?.message || err}`, error: true });

  const [poWindow, setPoWindow] = useState<PoWindow | null>(null);
  // Kunci sinkron: klik ganda yang cepat sempat menyimpan dua kali dan mencatat jurnal "Pemesanan Barang"
  // kembar (insiden Agustus 2026).
  const savingPoRef = useRef(false);

  useEffect(() => {
    const unsubPO = onSnapshot(collection(db, 'purchaseOrders'), (poSnap) => {
      const pList: any[] = [];
      poSnap.forEach((d) => pList.push({ id: d.id, ...d.data() }));
      const sorted = pList.sort((a, b) => {
        const dateA = a.purchaseDate?.seconds || 0;
        const dateB = b.purchaseDate?.seconds || 0;
        return dateB - dateA;
      });
      setPurchaseOrders(sanitizePurchaseOrders(sorted));
      setLoading(false);
    }, (err) => {
      console.error('Real-time listener error for purchaseOrders:', err);
      setToast({ text: `Daftar pembelian gagal dimuat: ${err.message}`, error: true });
    });
    const live = (name: string, key: 'inventory' | 'ledger' | 'orders' | 'damaged') => onSnapshot(
      collection(db, name),
      (snap) => setStockData((prev) => ({ ...prev, [key]: snap.docs.map((d) => ({ id: d.id, ...d.data() })) })),
      (err) => console.error(`Gagal memuat ${name} untuk PurchasesTab:`, err)
    );
    const unsubBills = onSnapshot(collection(db, 'cardBills'), (snap) => setCardBills(snap.docs.map((d) => d.data() as CardBill)), (err) => console.error('Gagal memuat cardBills untuk PurchasesTab:', err));
    const unsubs = [unsubPO, unsubBills, live('inventory', 'inventory'), live('inventoryLedger', 'ledger'), live('salesOrders', 'orders'), live('damagedStock', 'damaged')];

    const loadMasterData = async () => {
      try {
        const [platSnap, catSnap, freightSnap, tiersSnap] = await Promise.all([
          getDocs(collection(db, 'platforms')),
          getDocs(collection(db, 'catalog')),
          getDocs(collection(db, 'freightIn')),
          getDocs(collection(db, 'pricingTiers'))
        ]);
        const rows = (snap: typeof platSnap): any[] => snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        setPlatforms(rows(platSnap).sort(byPosition));
        setBooks(rows(catSnap));
        setFreightInList(rows(freightSnap));
        setPricingTiers(rows(tiersSnap).sort((a, b) => a.from - b.from));
      } catch (err) {
        console.error('Error fetching master data for PurchasesTab:', err);
        failed('Katalog dan platform gagal dimuat. Muat ulang halaman', err);
      }
    };
    loadMasterData();
    return () => unsubs.forEach((stop) => stop());
  }, []);

  /** Dibuka dari tautan di Jurnal: kotak cari langsung terisi */
  const [initialQuery] = useState(() => localStorage.getItem('search_po_filter') || '');
  useEffect(() => { localStorage.removeItem('search_po_filter'); }, []);

  /** Datang dari Stok & Value: PO Baru langsung terbuka berisi buku yang dipilih, setelah platform dan katalog termuat */
  const [buyLines, setBuyLines] = useState(() => purchaseNav.lines);
  useEffect(() => { purchaseNav.lines = undefined; }, []);
  useEffect(() => { if (buyLines && platforms.length && books.length) setPoWindow({ key: 'form', po: null }); }, [buyLines, platforms, books]);

  // ===== Stok dan order pembeli yang menunggu =====
  const stockOf = useMemo(() => {
    const { inventory, ledger, orders, damaged } = stockData;
    if (loading || !inventory || !ledger || !orders || !damaged) return undefined;
    const seen = new Map<string, number>();
    /** Stok di gudang, angka yang sama dengan menu Stok & Value */
    return (bookId: string): number => {
      if (!seen.has(bookId)) seen.set(bookId, getPhysicalOnHandStockForBook(bookId, inventory, ledger, purchaseOrders, orders, damaged));
      return seen.get(bookId)!;
    };
  }, [stockData, purchaseOrders, loading]);
  const deps = useMemo(() => stockOf && { stockOf, isUnpaidTransfer: isUnpaidTransferOrder }, [stockOf]);
  // Ditunda: daftar tampil dulu, hitungan order yang menunggu menyusul
  const lateDeps = useDeferredValue(deps);
  const needs = useMemo(() => (lateDeps ? buyerNeeds(buildPendingQueue(stockData.orders!, lateDeps), purchaseOrders) : NO_NEEDS), [lateDeps]);
  const readyNames = (received: Map<string, number>): string[] => (deps ? readyAfter(stockData.orders!, deps, received).map(displayName) : []);

  const covers = useMemo(() => new Map(books.map((b): [string, string] => [b.id, b.cover || ''])), [books]);
  const coverOf = useCallback((bookId: string) => covers.get(bookId) || '', [covers]);
  const platformOf = (po: any): string => platforms.find(p => p.id === po.supplierId)?.name || po.supplierName || 'Tanpa platform';

  // ===== Scan terima =====
  const html5QrCodeRef = useRef<any>(null);
  const [scanErrorToast, setScanErrorToast] = useState<string|null>(null);
  const [scanWarnToast, setScanWarnToast] = useState<string|null>(null);
  const [scanSuccessToast, setScanSuccessToast] = useState<string | null>(null);
  const [tempKodeEkspedisi, setTempKodeEkspedisi] = useState('');
  const [kodeEkspedisi, setKodeEkspedisi] = useState('');
  const [scanDate, setScanDate] = useState(() => toLocalDateStr());
  /** Kode yang discan tapi tidak dikenal: boleh dipakai sebagai Freight-In yang belum terdaftar */
  const [unknownCode, setUnknownCode] = useState('');
  const [expandedScannedPoId, setExpandedScannedPoId] = useState<string|null>(null);
  const [isBulkReceiveScanOpen, setIsBulkReceiveScanOpen] = useState(false);
  // Hanya HP yang memisahkan langkah Freight-In (1) dan paket (2). Di desktop semuanya satu kolom scan.
  const [scanStep, setScanStep] = useState(1);
  // Desktop: kamera laptop hanya menyala bila operator memilihnya (cadangan saat scanner rusak).
  const [bulkDesktopCameraOn, setBulkDesktopCameraOn] = useState(false);
  const [bulkScanSearchQuery, setBulkScanSearchQuery] = useState('');
  const [bulkCameraFacingMode, setBulkCameraFacingMode] = useState('environment');
  // true selama kamera dibongkar-pasang ulang (efek di bawah stop lalu start lagi
  // setiap bulkCameraFacingMode berubah) - dipakai untuk overlay "Mengganti kamera…"
  // supaya kotak videonya tidak terlihat kosong selama jeda itu.
  const [isSwitchingCamera, setIsSwitchingCamera] = useState(false);
  const toggleBulkCameraFacingMode = () => {
    setIsSwitchingCamera(true);
    setBulkCameraFacingMode(p => p === 'environment' ? 'user' : 'environment');
  };

  const getPendingFreightInRecords = (): any[] => {
    if (!freightInList || !Array.isArray(freightInList)) return [];
    return freightInList
      .map(f => ({
        ...f,
        freightCode: (f.freightCode || f.id || '').toString().trim().toUpperCase()
      }))
      .filter(f => f.freightCode && f.status !== 'Completed' && f.status !== 'Selesai' && f.status !== 'Capitalized' && !f.isCapitalized);
  };

  const getFreightStatus = (f: string) => {
    if (!f) return 'Pending';
    const clean = f.trim().toUpperCase();
    const rec = freightInList.find(item => (item.freightCode || item.id || '').toString().trim().toUpperCase() === clean);
    if (!rec) return 'Pending';
    return rec.status || (rec.isCapitalized ? 'Completed' : 'Pending');
  };
  const isFreightClosed = (code: string) => {
    const rec = freightInList.find(item => (item.freightCode || item.id || '').toString().trim().toUpperCase() === code);
    return !!rec?.isCapitalized || ['Completed', 'Selesai', 'Capitalized'].includes(getFreightStatus(code));
  };
  const freightOptions = getPendingFreightInRecords().map(f => ({ code: f.freightCode as string, kg: Number(f.totalKg) || 0 }));

  const [scannedPos, setScannedPos] = useState<any[]>([]);
  const scannedPosRef = useRef<any[]>([]);
  const lastScannedTimeRef = useRef<{ code: string; time: number }>({ code: '', time: 0 });

  useEffect(() => {
    scannedPosRef.current = scannedPos;
  }, [scannedPos]);

  const playScanSound = () => {
    try {
      const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(880, ctx.currentTime);
      gain.gain.setValueAtTime(0.12, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.12);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.12);
    } catch (e) {
      // Audio context ignored if not active
    }
  };

  // Masukkan satu PO utuh ke antrean scan (dipakai scan kode PO & pencarian manual).
  // freightOverride: dipakai saat Freight-In baru saja diganti di tick yang sama (state belum ter-update).
  const showScanWarning = (msg: string) => {
    if (isMobileScreen) {
      setScanErrorToast(msg);
      setTimeout(() => setScanErrorToast(null), 4000);
      return;
    }
    setScanWarnToast(msg);
    setTimeout(() => setScanWarnToast(cur => (cur === msg ? null : cur)), 4500);
  };

  const addPoToScanQueue = (matchedPo: any, sourceCode: string, freightOverride?: string) => {
    const code = poCode(matchedPo);
    const paket = poResi(matchedPo) ? `Paket ${poResi(matchedPo)}` : code;
    setUnknownCode('');
    // PO yang sedang/selesai diproses di antrean Terima (latar belakang) jangan masuk dua kali.
    const locked = receiveBatchQueue.findPo(matchedPo.id);
    if (locked) {
      showScanWarning(`${paket} ${locked.status === 'saved' ? 'sudah diterima barusan' : 'sedang disimpan'}.`);
      return;
    }
    const currentScannedPos = scannedPosRef.current || [];
    const existingIndex = currentScannedPos.findIndex(s => s.id === matchedPo.id);
    if (existingIndex >= 0) {
      setExpandedScannedPoId(matchedPo.id);
      playScanSound();
      setScanSuccessToast(`${paket} sudah ada di daftar.`);
      setTimeout(() => setScanSuccessToast(null), 3500);
      return;
    }

    const poItems = matchedPo.items && matchedPo.items.length > 0 ? matchedPo.items : [{
      bookId: matchedPo.bookId,
      bookName: matchedPo.bookName,
      qty: matchedPo.qty,
      qtyReceived: matchedPo.qtyReceived || 0,
      pricePlatformTotal: matchedPo.purchasePriceIDR || matchedPo.purchasePriceNTD / 100,
      priceNTDTotal: matchedPo.purchasePriceNTD,
      pricePerItem: matchedPo.pricePerUnitNTD
    }];

    // PO yang semua bukunya sudah diterima jangan dimasukkan lagi (dulu terisi 1 pcs dan bisa
    // tercatat sebagai penerimaan ganda).
    if (!isOpenPo(matchedPo) || poItems.every((it: any) => it.isCancelled || Math.max(0, (it.qty || 0) - (it.qtyReceived || 0)) === 0)) {
      showScanWarning(`${paket} sudah diterima lengkap sebelumnya.`);
      return;
    }

    const initialMap: Record<string, { qtyReceivedThisTime: string, isCancelled: boolean }> = {};
    poItems.forEach((it: any) => {
      const remaining = Math.max(0, it.qty - (it.qtyReceived || 0));
      initialMap[it.bookId] = {
        qtyReceivedThisTime: String(it.isCancelled ? 0 : remaining),
        isCancelled: false
      };
    });

    const newEntry = {
      id: matchedPo.id,
      purchaseCode: matchedPo.purchaseCode,
      supplierId: matchedPo.supplierId,
      supplierName: matchedPo.supplierName,
      po: matchedPo,
      receiveItemsState: initialMap,
      isSaved: false,
      scannedBarcodes: [sourceCode],
      kodeEkspedisi: freightOverride ?? (kodeEkspedisi || tempKodeEkspedisi)
    };

    setScannedPos(prev => [newEntry, ...prev]);
    setExpandedScannedPoId(matchedPo.id);
    playScanSound();
    setScanSuccessToast(`${paket} masuk daftar.`);
    setTimeout(() => setScanSuccessToast(null), 3500);
  };

  // Pencarian manual: cocokkan sebagian teks (tanpa spasi/tanda baca, huruf besar-kecil
  // diabaikan) ke Kode PO, Nomor Pembelian supplier, atau Nomor Resi.
  const normalizeSearch = (v: any) => String(v || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const bulkScanSuggestions = useMemo(() => {
    const q = normalizeSearch(bulkScanSearchQuery);
    if (!q) return [];
    const results: Array<{ po: any; field: string; value: string; receivable: boolean }> = [];
    for (const po of purchaseOrders) {
      if (po.status === 'cancelled' || po.isCancelled) continue;
      const displayCode = (po.purchaseCode || '').replace(/^#?P(?!O)/, 'PO').replace(/^#/, '');
      const fields: Array<[string, string]> = [
        ['Kode PO', displayCode],
        ['No. Pembelian', po.supplierOrderNumber || ''],
        ['No. Resi', po.supplierTrackingNumber || '']
      ];
      const hit = fields.find(([, v]) => v && normalizeSearch(v).includes(q));
      if (!hit) continue;
      results.push({ po, field: hit[0], value: hit[1], receivable: po.status === 'pending' || po.status === 'partial' });
    }
    // PO yang masih bisa diterima dulu, lalu yang terbaru
    const ts = (po: any) => po.purchaseDate?.seconds || po.createdAt?.seconds || 0;
    return results.sort((a, b) => (Number(b.receivable) - Number(a.receivable)) || (ts(b.po) - ts(a.po))).slice(0, 8);
  }, [bulkScanSearchQuery, purchaseOrders]);

  const handleBulkManualSearchSubmit = () => {
    const receivable = bulkScanSuggestions.filter(r => r.receivable);
    if (receivable.length === 1) {
      addPoToScanQueue(receivable[0].po, bulkScanSearchQuery.trim());
    } else if (receivable.length > 1) {
      return; // biarkan user memilih dari daftar
    } else {
      handleProcessScannedCode(bulkScanSearchQuery); // barcode buku / ISBN
    }
    setBulkScanSearchQuery('');
  };

  // PO yang cocok dengan kode hasil scan: kode PO, id, nomor pembelian supplier, atau nomor resi.
  // PO yang masih berjalan didahulukan; yang sudah diterima tetap dikenali supaya pesannya jelas.
  const findScanPo = (lowerCode: string) => [...purchaseOrders.filter(isOpenPo), ...purchaseOrders.filter(po => po.status === 'received')].find(po => {
    const pCode = (po.purchaseCode || '').toLowerCase();
    const pId = (po.id || '').toLowerCase();
    const cleanPCode = pCode.replace(/^#?p(?!o)/, 'po').replace(/^#/, '');
    const supOrder = (po.supplierOrderNumber || '').toLowerCase();
    const supTrack = (po.supplierTrackingNumber || '').toLowerCase();

    return pCode === lowerCode ||
      pId === lowerCode ||
      cleanPCode === lowerCode ||
      (cleanPCode && lowerCode.includes(cleanPCode)) ||
      (pCode && lowerCode.includes(pCode)) ||
      (supOrder && supOrder === lowerCode) ||
      (supTrack && supTrack === lowerCode);
  });

  const handleProcessScannedCode = (rawCode: string) => {
    if (!rawCode || !rawCode.trim()) return;
    const cleanCode = rawCode.trim();
    const lowerCode = cleanCode.toLowerCase();

    // Debounce rapid identical camera scans within 1.2s
    const now = Date.now();
    if (lastScannedTimeRef.current.code === lowerCode && (now - lastScannedTimeRef.current.time) < 1200) {
      return;
    }
    lastScannedTimeRef.current = { code: lowerCode, time: now };

    const currentScannedPos = scannedPosRef.current || [];

    // 1. Check if cleanCode matches a Purchase Order (by purchaseCode, id, supplierOrderNumber, or supplierTrackingNumber)
    const matchedPo = findScanPo(lowerCode);

    if (matchedPo) {
      addPoToScanQueue(matchedPo, cleanCode);
      return;
    }

    // 2. Check if cleanCode matches an Item/Book Barcode, ISBN, SKU, or Product ID
    const matchedBook = books.find(b => {
      if (!b) return false;
      const isbn = (b.isbn || '').toString().trim().toLowerCase();
      const barcode = (b.barcode || '').toString().trim().toLowerCase();
      const sku = (b.sku || '').toString().trim().toLowerCase();
      const bId = (b.id || '').toString().trim().toLowerCase();
      const prodId = (b.productId || '').toString().trim().toLowerCase();
      const title = (b.bookName || '').toString().trim().toLowerCase();

      return isbn === lowerCode ||
        barcode === lowerCode ||
        sku === lowerCode ||
        bId === lowerCode ||
        prodId === lowerCode ||
        (lowerCode.length >= 4 && title === lowerCode);
    });

    const targetBookId = matchedBook ? matchedBook.id : null;
    const targetBookName = matchedBook ? matchedBook.bookName : cleanCode;

    const activePOs = purchaseOrders.filter(po => isOpenPo(po) && !receiveBatchQueue.findPo(po.id));

    const matchingPOs = activePOs.filter(po => {
      const items = po.items && po.items.length > 0 ? po.items : [{
        bookId: po.bookId,
        bookName: po.bookName,
        isbn: po.isbn,
        barcode: po.barcode
      }];

      return items.some((it: any) => {
        if (it.isCancelled || (it.qty || 0) <= (it.qtyReceived || 0)) return false;
        if (targetBookId && it.bookId === targetBookId) return true;
        const itIsbn = (it.isbn || '').toString().trim().toLowerCase();
        const itBarcode = (it.barcode || '').toString().trim().toLowerCase();
        const itName = (it.bookName || '').toString().trim().toLowerCase();
        return itIsbn === lowerCode || itBarcode === lowerCode || (lowerCode.length >= 4 && itName === lowerCode);
      });
    });

    if (matchingPOs.length > 0) {
      // Find an existing entry in currentScannedPos that still has room for this item
      let existingEntry = currentScannedPos.find(s => {
        if (!matchingPOs.some(mPo => mPo.id === s.id)) return false;
        const poItems = s.po.items && s.po.items.length > 0 ? s.po.items : [{
          bookId: s.po.bookId,
          bookName: s.po.bookName,
          qty: s.po.qty,
          qtyReceived: s.po.qtyReceived || 0
        }];
        const matchedItem = poItems.find((it: any) =>
          (targetBookId && it.bookId === targetBookId) ||
          (it.isbn || '').toString().trim().toLowerCase() === lowerCode ||
          (it.barcode || '').toString().trim().toLowerCase() === lowerCode ||
          (it.bookName || '').toString().trim().toLowerCase() === lowerCode
        );
        if (!matchedItem) return false;
        const curQty = Number(s.receiveItemsState[matchedItem.bookId]?.qtyReceivedThisTime || '0') || 0;
        return curQty < matchedItem.qty - (matchedItem.qtyReceived || 0);
      });

      if (!existingEntry) {
        existingEntry = currentScannedPos.find(s => matchingPOs.some(mPo => mPo.id === s.id));
      }

      if (existingEntry) {
        const targetPoId = existingEntry.id;
        const poItems = existingEntry.po.items && existingEntry.po.items.length > 0 ? existingEntry.po.items : [{
          bookId: existingEntry.po.bookId,
          bookName: existingEntry.po.bookName,
          qty: existingEntry.po.qty,
          qtyReceived: existingEntry.po.qtyReceived || 0
        }];

        const matchedItem = poItems.find((it: any) =>
          (targetBookId && it.bookId === targetBookId) ||
          (it.isbn || '').toString().trim().toLowerCase() === lowerCode ||
          (it.barcode || '').toString().trim().toLowerCase() === lowerCode ||
          (it.bookName || '').toString().trim().toLowerCase() === lowerCode
        ) || poItems[0];

        setScannedPos(prev => prev.map(entry => {
          if (entry.id === targetPoId) {
            const curState = entry.receiveItemsState[matchedItem.bookId] || { qtyReceivedThisTime: '0', isCancelled: false };
            const curQty = Number(curState.qtyReceivedThisTime || '0') || 0;
            const maxQty = matchedItem.qty - (matchedItem.qtyReceived || 0);
            const nextQty = Math.min(maxQty, curQty + 1);
            const newBarcodes = Array.from(new Set([...(entry.scannedBarcodes || []), cleanCode]));

            return {
              ...entry,
              isSaved: false,
              scannedBarcodes: newBarcodes,
              receiveItemsState: {
                ...entry.receiveItemsState,
                [matchedItem.bookId]: {
                  ...curState,
                  qtyReceivedThisTime: String(nextQty)
                }
              }
            };
          }
          return entry;
        }));

        setExpandedScannedPoId(targetPoId);
        playScanSound();
        setScanSuccessToast(`${matchedItem.bookName || targetBookName} ditambah di ${poCode(existingEntry.po)}.`);
        setTimeout(() => setScanSuccessToast(null), 3500);
        return;
      } else {
        const targetPo = matchingPOs[0];
        const poItems = targetPo.items && targetPo.items.length > 0 ? targetPo.items : [{
          bookId: targetPo.bookId,
          bookName: targetPo.bookName,
          qty: targetPo.qty,
          qtyReceived: targetPo.qtyReceived || 0,
          pricePlatformTotal: targetPo.purchasePriceIDR || targetPo.purchasePriceNTD / 100,
          priceNTDTotal: targetPo.purchasePriceNTD,
          pricePerItem: targetPo.pricePerUnitNTD
        }];

        const initialMap: Record<string, { qtyReceivedThisTime: string, isCancelled: boolean }> = {};
        poItems.forEach((it: any) => {
          const isThisItem = (targetBookId && it.bookId === targetBookId) ||
            (it.isbn || '').toString().trim().toLowerCase() === lowerCode ||
            (it.barcode || '').toString().trim().toLowerCase() === lowerCode ||
            (it.bookName || '').toString().trim().toLowerCase() === lowerCode;

          initialMap[it.bookId] = {
            qtyReceivedThisTime: isThisItem ? '1' : '0',
            isCancelled: false
          };
        });

        const newEntry = {
          id: targetPo.id,
          purchaseCode: targetPo.purchaseCode,
          supplierId: targetPo.supplierId,
          supplierName: targetPo.supplierName,
          po: targetPo,
          receiveItemsState: initialMap,
          isSaved: false,
          scannedBarcodes: [cleanCode],
          kodeEkspedisi: kodeEkspedisi || tempKodeEkspedisi
        };

        setScannedPos(prev => [newEntry, ...prev]);
        setExpandedScannedPoId(targetPo.id);
        playScanSound();
        setScanSuccessToast(`${poCode(targetPo)} masuk daftar, 1 buku ${targetBookName}.`);
        setTimeout(() => setScanSuccessToast(null), 3500);
        return;
      }
    }

    // 3. No match found
    if (!isMobileScreen) setUnknownCode(cleanCode.toUpperCase());
    setScanErrorToast(`${cleanCode} tidak ada di PO, Freight-In, atau katalog. Cek resinya, atau ketik kode PO.`);
    if (isMobileScreen) setTimeout(() => setScanErrorToast(null), 4000);
  };

  // Inti logika penyimpanan, TANPA alert() blocking - dipakai baik oleh tombol
  // "Terima" per-kartu (lewat wrapper di bawah) maupun oleh handleAcceptAllScanned
  // ("Terima Semua"), yang harus bisa melewati PO gagal tanpa dialog yang
  // menghentikan seluruh antrean.
  // Tipe hasil datar (bukan union bertanda) - proyek ini tidak mengaktifkan
  // strictNullChecks, jadi narrowing `if (!result.ok)` pada union tidak reliable

  const savingPoIdsRef = useRef<Set<string>>(new Set());
  // Simpan penerimaan satu PO dari daftar scan. Tidak menyentuh state daftar scan, jadi
  // juga dipakai antrean "Terima" di latar belakang (receiveBatchQueue).
  const saveReceiveEntryCore = async (entry: any, freightCode: string): Promise<{ ok: boolean; reason?: string; overallStatus?: string; updatedItems?: any[] }> => {
    const po = entry.po;
    const receiveState = entry.receiveItemsState || {};
    const currentKodeEkspedisi = (freightCode || '').trim().toUpperCase();

    // `isSaved` baru ter-set SETELAH commit, jadi klik ganda "Terima" (atau "Terima"
    // bersamaan dengan "Terima Semua") dulu lolos dua kali dan menulis ledger
    // purchase_received ganda - stok gudang jadi kelebihan. Kunci sinkron per PO.
    if (savingPoIdsRef.current.has(po.id)) return { ok: false, reason: 'PO ini sedang diproses.' };
    savingPoIdsRef.current.add(po.id);

    try {
      // Snapshot PO di antrean bisa basi (sudah diterima dari tab/jalur lain).
      // Tolak kalau qty diterima di server sudah berubah sejak PO discan.
      const freshSnap = await getDoc(doc(db, 'purchaseOrders', po.id));
      if (!freshSnap.exists()) return { ok: false, reason: 'PO tidak ditemukan di database.' };
      const fresh = freshSnap.data() as any;
      const receivedMap = (items: any[] | undefined, fallback: any) =>
        new Map<string, number>(
          (items && items.length > 0 ? items : [{ bookId: fallback.bookId, qtyReceived: fallback.qtyReceived }])
            .map((it: any) => [it.bookId, it.qtyReceived || 0])
        );
      const snapshotReceived = receivedMap(po.items, po);
      const freshReceived = receivedMap(fresh.items, fresh);
      const changed = [...freshReceived].some(([bookId, qty]) => qty !== (snapshotReceived.get(bookId) || 0));
      if (changed || fresh.status === 'cancelled') {
        return { ok: false, reason: 'PO sudah diterima/diubah sejak discan. Muat ulang halaman lalu scan ulang.' };
      }

      const batch = writeBatch(db);
      const poItems = po.items && po.items.length > 0 ? po.items : [{
        bookId: po.bookId,
        bookName: po.bookName,
        qty: po.qty,
        qtyReceived: po.qtyReceived || 0,
        pricePlatformTotal: po.purchasePriceIDR || po.purchasePriceNTD / 100,
        priceNTDTotal: po.purchasePriceNTD,
        pricePerItem: po.pricePerUnitNTD
      }];

      const currencyLabel = po.purchasePriceIDR ? 'IDR' : po.purchasePriceUSD ? 'USD' : 'NTD';
      let latestLogs: string[] = [...(po.receiptLogs || [])];
      let updatedItemsList = poItems.map((it: any) => ({ ...it }));
      let totalReceivedThisRunSum = 0;
      let hasPartialsRemaining = false;
      let allCancelled = true;
      let totalReceivedValueCents = 0;
      let totalReceivedValuePlat = 0;
      let bookDescriptions: string[] = [];
      // Dipakai untuk memposting jurnal penerimaan - bentuknya harus sama dengan
      // yang dipakai handleProcessReceiveGoods supaya writeReceiptEventAndJournal
      // menghitung nilai yang identik di kedua jalur.
      const itemsReceivedThisTime: Array<{ bookId: string; bookName: string; qtyReceived: number }> = [];
      const receivedOn: string = entry.receivedOn || toLocalDateStr();
      const todayFormatted = noteDate(receivedOn);

      for (let i = 0; i < updatedItemsList.length; i++) {
        const item = updatedItemsList[i];
        const stateRow = receiveState[item.bookId] || { qtyReceivedThisTime: '0', isCancelled: false };

        if (!stateRow.isCancelled) {
          allCancelled = false;
          const qtyRecNum = parseCommasToNumber(stateRow.qtyReceivedThisTime);
          if (qtyRecNum > 0) {
            totalReceivedThisRunSum += qtyRecNum;
            item.qtyReceived = (item.qtyReceived || 0) + qtyRecNum;
            const itemRecValNTDCents = Math.round(item.priceNTDTotal * (qtyRecNum / item.qty));
            totalReceivedValueCents += itemRecValNTDCents;
            totalReceivedValuePlat += currencyLabel === 'IDR' ? Math.round(item.pricePlatformTotal * (qtyRecNum / item.qty)) : 0;
            bookDescriptions.push(`${qtyRecNum} unit ${item.bookName}`);

            // Update inventory
            const invRef = doc(db, 'inventory', item.bookId);
            const invSnap = await getDocs(query(collection(db, 'inventory'), where('bookId', '==', item.bookId)));
            let prevEnding = 0;
            let prevReady = 0;
            let prevAvg = 0;
            let prevPurchased = 0;
            let prevTransit = 0;
            if (!invSnap.empty) {
              const cur = invSnap.docs[0].data();
              prevEnding = cur.endingStock || 0;
              prevReady = cur.readyStock || 0;
              prevAvg = cur.movingAverageCost || 0;
              prevPurchased = cur.totalPurchased || 0;
              prevTransit = cur.inTransitStock || 0;
            }
            const nextEnding = prevEnding + qtyRecNum;
            const nextReady = prevReady + qtyRecNum;
            const nextTransit = Math.max(0, prevTransit - qtyRecNum);

            const totalQtyOrdered = updatedItemsList.reduce((acc: number, it: any) => acc + (it.qty || 0), 0) || 1;
            const diskon_per_unit_cents = poDiscountPerUnitCents({ ...po, items: updatedItemsList }, item);
            const freight_per_unit_cents = ((po.forwarderFeeNTD || 0) * 100) / totalQtyOrdered;
            const unitLandedCents = item.pricePerItem - diskon_per_unit_cents + freight_per_unit_cents;

            let nextAvgCost = unitLandedCents;
            if (prevEnding + qtyRecNum > 0) {
              const prevValDecimal = new Decimal(prevEnding).mul(prevAvg);
              const recValDecimal = new Decimal(qtyRecNum).mul(unitLandedCents);
              nextAvgCost = prevValDecimal.plus(recValDecimal).div(prevEnding + qtyRecNum).toNumber();
            }

            batch.set(invRef, {
              bookId: item.bookId,
              // initialStock & totalDispatched sengaja tidak ditulis: merge:true
              // mempertahankan nilai lama. Dulu di-set 0 di sini, sehingga stok awal
              // (dipakai rumus Stok Digudang) terhapus setiap kali barang diterima.
              totalPurchased: prevPurchased + qtyRecNum,
              endingStock: nextEnding,
              readyStock: nextReady,
              inTransitStock: nextTransit,
              movingAverageCost: nextAvgCost,
              totalInventoryValue: new Decimal(nextEnding).mul(nextAvgCost).toNumber(),
              stockStatus: nextEnding > 0 ? 'in_stock' : 'sold_out',
              lastUpdated: Timestamp.now()
            }, { merge: true });

            const ledgerId = doc(collection(db, 'inventoryLedger')).id;
            batch.set(doc(db, 'inventoryLedger', ledgerId), {
              id: ledgerId,
              bookId: item.bookId,
              type: 'purchase_received',
              qtyDelta: qtyRecNum,
              unitCost: unitLandedCents,
              refCollection: 'purchaseOrders',
              refId: po.id,
              balanceAfter: nextEnding,
              movingAvgAfter: nextAvgCost,
              timestamp: Timestamp.now(),
              userId: user?.uid || 'anonymous'
            });

            itemsReceivedThisTime.push({ bookId: item.bookId, bookName: item.bookName, qtyReceived: qtyRecNum });

            latestLogs.push(`${todayFormatted} ${item.bookName}: diterima ${qtyRecNum} unit${currentKodeEkspedisi ? ` (Freight-In: ${currentKodeEkspedisi})` : ''}`);
          }
        }

        if ((item.qtyReceived || 0) < item.qty && !item.isCancelled) {
          hasPartialsRemaining = true;
        }
      }

      if (totalReceivedThisRunSum === 0 && !allCancelled) {
        return { ok: false, reason: 'Tidak ada jumlah barang diterima yang dimasukkan.' };
      }

      let overallStatus = 'received';
      if (allCancelled) {
        overallStatus = 'cancelled';
      } else if (hasPartialsRemaining) {
        overallStatus = 'partial';
      }

      const updatePoData: any = {
        status: overallStatus,
        items: updatedItemsList,
        receiptLogs: latestLogs,
        lastUpdated: Timestamp.now()
      };

      // Jalur scan dulu tidak menambah entri `receipts`, sehingga kartu PO tidak
      // menampilkan "Diterima <tanggal>". Catat sama seperti jalur penerimaan biasa.
      if (totalReceivedThisRunSum > 0 && itemsReceivedThisTime.length > 0) {
        updatePoData.receipts = [
          ...(fresh.receipts || []),
          {
            receivedDate: Timestamp.now(),
            ...(receivedOn !== toLocalDateStr() ? { receivedOn } : {}),
            receivedQty: totalReceivedThisRunSum,
            notes: currentKodeEkspedisi ? `[Nomor Freight-In: ${currentKodeEkspedisi}] Scan terima` : 'Scan terima',
            receivedBy: user?.uid || 'anonymous',
            ...(currentKodeEkspedisi ? { kodeEkspedisi: currentKodeEkspedisi } : {}),
            items: itemsReceivedThisTime
          }
        ];
      }

      if (currentKodeEkspedisi) {
        updatePoData.kodeEkspedisi = currentKodeEkspedisi;
      }

      const poRef = doc(db, 'purchaseOrders', po.id);
      batch.update(poRef, updatePoData);

      // Jalur ini dulu HANYA menulis baris inventoryLedger dan dokumen inventory,
      // tanpa jurnal sama sekali. Akibatnya nilai barang masuk terlihat di Laporan
      // Bulanan tapi tidak pernah masuk buku besar - itu sumber selisih
      // rekonsiliasi NT$3.302,91 di Agustus (20 PO). Sekarang memposting jurnal
      // yang sama persis dengan jalur penerimaan biasa.
      if (totalReceivedThisRunSum > 0 && itemsReceivedThisTime.length > 0) {
        const poForJournal = { ...po, items: updatedItemsList };
        const eventId = doc(collection(db, 'purchaseOrders', po.id, 'receiptEvents')).id;
        const receiptEventData = await prepareReceiptEventData(
          db,
          poForJournal,
          currentKodeEkspedisi || undefined,
          totalReceivedThisRunSum,
          overallStatus
        );
        writeReceiptEventAndJournal(
          batch,
          poForJournal,
          eventId,
          receiptEventData,
          totalReceivedThisRunSum,
          itemsReceivedThisTime,
          currentKodeEkspedisi || undefined,
          overallStatus,
          user?.email || user?.uid || 'anonymous'
        );
      }

      await batch.commit();
      return { ok: true, overallStatus, updatedItems: updatedItemsList };
    } catch (err: any) {
      console.error("Gagal menyimpan penerimaan bulk scan:", err);
      return { ok: false, reason: err.message || String(err) };
    } finally {
      savingPoIdsRef.current.delete(po.id);
    }
  };

  const saveBulkScannedPoCore = async (scannedId: string): Promise<{ ok: boolean; reason?: string }> => {
    const entry = scannedPos.find(s => s.id === scannedId);
    if (!entry || entry.isSaved) return { ok: false, reason: 'PO tidak ditemukan di antrean atau sudah tersimpan.' };
    const currentKodeEkspedisi = (kodeEkspedisi || tempKodeEkspedisi || entry.kodeEkspedisi || '').trim().toUpperCase();
    const result = await saveReceiveEntryCore(entry, currentKodeEkspedisi);
    if (!result.ok) return { ok: false, reason: result.reason };
    const po = entry.po;
    setScannedPos(prev => prev.map(old => {
      if (old.id === scannedId) {
        return {
          ...old,
          isSaved: true,
          po: {
            ...po,
            status: result.overallStatus,
            items: result.updatedItems,
            kodeEkspedisi: currentKodeEkspedisi || po.kodeEkspedisi
          }
        };
      }
      return old;
    }));
    setScanSuccessToast(`${poCode(po)} masuk stok.`);
    setTimeout(() => setScanSuccessToast(null), 3500);
    return { ok: true };
  };

  // Wrapper untuk tombol "Terima" per-kartu - perilakunya dipertahankan persis
  // seperti sebelum refactor.
  const handleSaveBulkScannedPO = async (scannedId: string) => {
    const result = await saveBulkScannedPoCore(scannedId);
    if (!result.ok) {
      setScanErrorToast(`Gagal menyimpan: ${result.reason}`);
    }
  };

  // ---- Antrean "Terima" di latar belakang (desktop) ----
  const receiveBatches = useReceiveBatches();
  const hasActiveReceiveBatch = receiveBatches.some(b => b.status === 'waiting' || b.status === 'running');
  // Pasang ulang setiap render supaya antrean selalu memakai data user dsb. paling baru.
  useEffect(() => {
    receiveBatchQueue.setSaveFn((entry) => saveReceiveEntryCore(entry, entry.kodeEkspedisi || ''));
    receiveBatchQueue.setOnFinished((b) => {
      const saved = b.items.filter(it => it.status === 'saved').length;
      const failed = b.items.filter(it => it.status === 'failed').length;
      const total = b.items.filter(it => it.status !== 'returned').length;
      const list = b.items.filter(it => it.status === 'failed').map(it => `${poCode(it.entry)}: ${it.reason}`);
      setToast(failed
        ? { text: `${saved} dari ${total} paket masuk stok. ${failed} gagal, buka Scan terima untuk mencoba lagi.`, details: list, error: true }
        : { text: b.status === 'stopped' ? `Dihentikan. ${saved} dari ${total} paket masuk stok.` : `${saved} paket masuk stok` });
      if (failed === 0) playScanSound();
    });
  });
  // Refresh / tutup tab saat batch masih berjalan akan menghentikannya: minta konfirmasi browser.
  useEffect(() => {
    if (!hasActiveReceiveBatch) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [hasActiveReceiveBatch]);

  const handleQueueReceiveBatch = () => {
    const pending = scannedPos.filter(e => !e.isSaved);
    const pcsOf = (entry: any) => {
      const items = entry.po?.items && entry.po.items.length > 0 ? entry.po.items : [{ bookId: entry.po?.bookId }];
      return items.reduce((s: number, it: any) => {
        const st = entry.receiveItemsState?.[it.bookId];
        return s + (st?.isCancelled ? 0 : Number(st?.qtyReceivedThisTime || '0') || 0);
      }, 0);
    };
    const freight = kodeEkspedisi.trim().toUpperCase();
    const toQueue = pending.filter(e => !computeHasAnyQtyExceeded(e) && pcsOf(e) > 0);
    const left = pending.length - toQueue.length;
    if (toQueue.length === 0) {
      setScanErrorToast('Belum ada jumlah yang diisi.');
      return;
    }
    receiveBatchQueue.enqueue(toQueue.map(e => ({ ...e, kodeEkspedisi: freight, receivedOn: scanDate })));
    const queuedIds = new Set(toQueue.map(e => e.id));
    setScannedPos(prev => prev.filter(e => !queuedIds.has(e.id)));
    setExpandedScannedPoId(null);
    setScanErrorToast(null);
    if (!left) return setIsBulkReceiveScanOpen(false);
    setScanSuccessToast(`${toQueue.length} paket sedang disimpan. ${left} tetap di daftar karena jumlahnya kosong.`);
  };

  // PO yang dihentikan / gagal dikembalikan ke daftar scan.
  const handleTakeBackBatch = (batchId: string) => {
    const items = receiveBatchQueue.takeBack(batchId);
    const restore: any[] = [];
    if (!(scannedPosRef.current || []).length && items[0]) {
      setKodeEkspedisi(items[0].entry.kodeEkspedisi || '');
      setScanDate(items[0].entry.receivedOn || toLocalDateStr());
    }
    for (const it of items) {
      if ((scannedPosRef.current || []).some(e => e.id === it.entry.id)) continue;
      if (it.status === 'failed') {
        // Data PO di batch mungkin sudah basi: muat ulang dari daftar PO terbaru.
        const fresh = purchaseOrders.find(po => po.id === it.entry.id);
        if (fresh) addPoToScanQueue(fresh, it.entry.scannedBarcodes?.[0] || fresh.purchaseCode || fresh.id);
      } else {
        restore.push({ ...it.entry, isSaved: false });
      }
    }
    if (restore.length > 0) setScannedPos(prev => [...restore, ...prev]);
    setScanSuccessToast(`${items.length} paket kembali ke daftar.`);
    setTimeout(() => setScanSuccessToast(null), 3500);
  };

  // Satu sumber kebenaran untuk "qty yang diketik melebihi qty dipesan" - dipakai
  // baik oleh render kartu (mematikan tombol Terima per-kartu) maupun validasi
  // pra-loop di handleAcceptAllScanned, supaya keduanya selalu sepakat.
  const computeHasAnyQtyExceeded = (entry: any): boolean => {
    const hasItems = entry.po?.items && entry.po.items.length > 0;
    const localItemsList = hasItems ? entry.po.items : [{
      bookId: entry.po?.bookId,
      qty: entry.po?.qty
    }];
    return localItemsList.some((item: any) => {
      const progressState = entry.receiveItemsState?.[item.bookId] || { qtyReceivedThisTime: '0', isCancelled: false };
      if (progressState.isCancelled) return false;
      const qtyThisTime = Number(progressState.qtyReceivedThisTime || '0') || 0;
      return qtyThisTime > item.qty;
    });
  };

  const [isAcceptingAll, setIsAcceptingAll] = useState(false); // true HANYA selama loop berjalan (untuk spinner)
  const [acceptAllDone, setAcceptAllDone] = useState(false);   // true permanen setelah user mengonfirmasi & proses selesai

  const acceptAllRunningRef = useRef(false);
  const handleAcceptAllScanned = async () => {
    if (isAcceptingAll || acceptAllRunningRef.current) return;

    const pending = scannedPos.filter(e => !e.isSaved);
    if (pending.length === 0) return;

    // Saring dulu yang qty-nya sudah pasti melebihi pesanan - jangan sampai
    // Terima Semua mengirim data tidak valid, dan biar user tahu sebelum menekan
    // konfirmasi, bukan sesudah.
    const toProcess: any[] = [];
    const preSkipped: Array<{ code: string; reason: string }> = [];
    for (const entry of pending) {
      if (computeHasAnyQtyExceeded(entry)) {
        preSkipped.push({ code: entry.purchaseCode || entry.id, reason: 'Qty melebihi pesanan' });
      } else {
        toProcess.push(entry);
      }
    }

    const totalPcs = pending.reduce((sum, entry) => {
      const hasItems = entry.po?.items && entry.po.items.length > 0;
      const items = hasItems ? entry.po.items : [{ bookId: entry.po?.bookId }];
      return sum + items.reduce((s: number, item: any) => {
        const st = entry.receiveItemsState?.[item.bookId];
        return s + (Number(st?.qtyReceivedThisTime || '0') || 0);
      }, 0);
    }, 0);

    const confirmMsg = preSkipped.length > 0
      ? `Terima ${toProcess.length} PO (${totalPcs} pcs)?\n\n${preSkipped.length} PO dilewati karena qty melebihi pesanan:\n${preSkipped.map(s => `- ${s.code}`).join('\n')}`
      : `Terima ${toProcess.length} PO, ${totalPcs} pcs sekaligus?`;

    if (!window.confirm(confirmMsg)) return;

    acceptAllRunningRef.current = true;
    setIsAcceptingAll(true);

    const failed: Array<{ code: string; reason: string }> = [...preSkipped];
    let succeeded = 0;

    for (const entry of toProcess) {
      const result = await saveBulkScannedPoCore(entry.id);
      if (result.ok) {
        succeeded++;
      } else {
        failed.push({ code: entry.purchaseCode || entry.id, reason: result.reason });
      }
    }

    const summary = failed.length === 0
      ? `${succeeded} dari ${pending.length} PO berhasil diterima.`
      : `${succeeded} dari ${pending.length} PO berhasil diterima. Gagal: ${failed.map(f => `${f.code} (${f.reason})`).join(', ')}`;
    setScanSuccessToast(summary);
    setTimeout(() => setScanSuccessToast(null), 6000);

    setIsAcceptingAll(false);
    acceptAllRunningRef.current = false;
    // acceptAllDone TIDAK pernah direset - tombol nonaktif permanen untuk sisa
    // sesi modal ini, sesuai keputusan user (mencegah klik ganda yang memproses
    // ulang PO yang sama, dan menandai dengan jelas bahwa antrean sudah dieksekusi).
    setAcceptAllDone(true);
  };

  const handleStopBulkReceiveScan = async () => {
    if (html5QrCodeRef.current) {
      try {
        if (html5QrCodeRef.current.isScanning) {
          await html5QrCodeRef.current.stop();
        }
        html5QrCodeRef.current.clear();
      } catch (e) {
        console.warn("Failed to stop scanner:", e);
      }
      html5QrCodeRef.current = null;
    }
  };

  // Kamera hidup lama: yang dipanggil selalu penangan terbaru, supaya data PO dan daftar scan tidak basi
  const scanRef = useRef<(code: string) => void>(() => {});
  // Scanner dynamic viewport effect initialization
  useEffect(() => {
    if (isBulkReceiveScanOpen && (isMobileScreen ? scanStep === 2 : bulkDesktopCameraOn)) {
      const timer = setTimeout(() => {
        const element = document.getElementById('bulk-qr-reader');
        if (element) {
          try {
            const scanner = new Html5Qrcode("bulk-qr-reader", {
              formatsToSupport: [
                Html5QrcodeSupportedFormats.QR_CODE,
                Html5QrcodeSupportedFormats.CODE_128
              ],
              verbose: false,
              experimentalFeatures: {
                useBarCodeDetectorIfSupported: false
              }
            });
            html5QrCodeRef.current = scanner;

            // Apply ZXing Try Harder overrides
            try {
              const anyScanner = scanner as any;
              if (anyScanner.qrcode) {
                const decoders = [
                  anyScanner.qrcode.primaryDecoder,
                  anyScanner.qrcode.secondaryDecoder
                ].filter(Boolean);
                decoders.forEach(decoder => {
                  if (decoder.hints && typeof decoder.hints.forEach === "function") {
                    decoder.hints.forEach((value: any, key: any) => {
                      if (value === false) {
                        decoder.hints.set(key, true);
                      }
                    });
                  }
                });
              }
            } catch (e) {
              console.warn("Hint modification skipped:", e);
            }

            scanner.start(
              { facingMode: bulkCameraFacingMode },
              {
                fps: 30,
                qrbox: 250,
                aspectRatio: 1.333333,
                videoConstraints: {
                  facingMode: bulkCameraFacingMode,
                  width: { ideal: 1920 },
                  height: { ideal: 1080 },
                  aspectRatio: { ideal: 1.333333 },
                  advanced: [{ focusMode: "continuous" }] as any
                }
              },
              (decodedText) => {
                scanRef.current(decodedText);
              },
              () => {
                // Ignore empty frames
              }
            ).then(() => {
              localStorage.setItem('cameraPermissionGranted', 'true');
              setIsSwitchingCamera(false);
            }).catch((err) => {
              console.error("Camera sweep start failed:", err);
              setScanErrorToast("Kamera tidak bisa dinyalakan. Izinkan akses kamera di browser.");
              setIsSwitchingCamera(false);
            });

          } catch (initErr) {
            console.error("Scanner setup error:", initErr);
            setScanErrorToast("Inisialisasi kamera gagal.");
            setIsSwitchingCamera(false);
          }
        }
      }, 300);

      return () => {
        clearTimeout(timer);
        handleStopBulkReceiveScan();
      };
    } else {
      handleStopBulkReceiveScan();
    }
  }, [isBulkReceiveScanOpen, scanStep, bulkCameraFacingMode, isMobileScreen, bulkDesktopCameraOn]);

  // Daftar scan selalu mulai kosong
  useEffect(() => {
    setBulkDesktopCameraOn(false);
    setScannedPos([]);
    setExpandedScannedPoId(null);
    setScanStep(1);
    setKodeEkspedisi('');
    setTempKodeEkspedisi('');
    setScanDate(toLocalDateStr());
    setBulkScanSearchQuery('');
    setUnknownCode('');
    setScanErrorToast(null);
    setScanWarnToast(null);
    setScanSuccessToast(null);
    setIsAcceptingAll(false);
    setAcceptAllDone(false);
  }, [isBulkReceiveScanOpen]);

  const clearScanMessage = () => { setScanErrorToast(null); setScanWarnToast(null); setScanSuccessToast(null); setUnknownCode(''); };
  const pickFreight = (code: string) => {
    clearScanMessage();
    if (code && isFreightClosed(code)) return setScanErrorToast(`Freight-In ${code} sudah dijurnalkan, tidak bisa dipakai lagi.`);
    setKodeEkspedisi(code);
    playScanSound();
    setScanSuccessToast(code ? `Freight-In ${code} dipakai untuk semua paket di daftar ini.` : 'Tanpa Freight-In.');
  };
  /** Desktop: satu kolom untuk semuanya. Urutannya Freight-In, lalu resi / kode PO / ISBN. */
  const handleDesktopScan = (raw: string, typed = false) => {
    const code = raw.trim().toUpperCase();
    if (!code) return;
    // Kamera membaca kode yang sama berkali-kali selama labelnya di depan lensa. Scanner dan ketikan tidak: dua buku
    // dengan ISBN sama memang discan dua kali.
    const last = lastScannedTimeRef.current, now = Date.now();
    lastScannedTimeRef.current = { code: code.toLowerCase(), time: now };
    if (!typed && last.code === code.toLowerCase() && now - last.time < 1200) return;
    clearScanMessage();
    setBulkScanSearchQuery('');
    if (freightInList.some(f => (f.freightCode || f.id || '').toString().trim().toUpperCase() === code)) return pickFreight(code);
    // Potongan kode yang hanya cocok dengan satu PO langsung masuk; kalau banyak, pilih dari daftar
    if (!findScanPo(code.toLowerCase()) && raw.trim() === bulkScanSearchQuery.trim()) {
      const open = bulkScanSuggestions.filter(r => r.receivable);
      if (open.length === 1) return addPoToScanQueue(open[0].po, raw.trim());
      if (open.length > 1) { setBulkScanSearchQuery(raw); return; }
    }
    lastScannedTimeRef.current = { code: '', time: 0 };
    handleProcessScannedCode(raw);
  };

  scanRef.current = isMobileScreen ? handleProcessScannedCode : handleDesktopScan;

  // ===== Import Excel / CSV =====
  const [isCsvUploadOpen, setIsCsvUploadOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragActive, setDragActive] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [csvValidationResult, setCsvValidationResult] = useState<any>(null);
  useModalEsc(isCsvUploadOpen, useCallback(() => setIsCsvUploadOpen(false), []), isImporting);

  const downloadImportTemplate = async () => {
    try {
      // Get actual, valid Product ID from current catalog if available
      const realBook1 = books && books.length > 0 ? (books[0].productId || books[0].id) : "BK001";
      const realBook2 = books && books.length > 1 ? (books[1].productId || books[1].id) : (books && books.length > 0 ? (books[0].productId || books[0].id) : "BK002");

      // Get actual, valid Platform name from current platforms list if available
      const idrPlat = platforms.find(p => p.currency === 'IDR')?.name || "Shopee Indonesia";
      const ntdPlat = platforms.find(p => p.currency === 'NTD')?.name || "Kangen Buku Taiwan";

      const ExcelJS = await loadExcelJS();
      const workbook = new ExcelJS.Workbook();
      const worksheet = workbook.addWorksheet('PO Import Template');

      // Define columns
      worksheet.columns = [
        { header: 'Nomor Pembelian', key: 'poNum', width: 22 },
        { header: 'Tanggal Pembelian (YYYY/MM/DD)', key: 'tglPo', width: 30 },
        { header: 'Tanggal Diterima (YYYY/MM/DD)', key: 'tglTerima', width: 30 },
        { header: 'Platform Belanja', key: 'plat', width: 25 },
        { header: 'Status Pembayaran', key: 'statusBayar', width: 35 },
        { header: 'Kode Akun Kas', key: 'kodeKas', width: 18 },
        { header: 'Nomor Resi', key: 'resi', width: 20 },
        { header: 'Nomor Freight In', key: 'freightIn', width: 22 },
        { header: 'Diskon Pembelian', key: 'diskon', width: 20 },
        { header: 'Product ID', key: 'prodId', width: 15 },
        { header: 'Qty', key: 'qty', width: 10 },
        { header: 'Status Penerimaan', key: 'statusTerima', width: 22 },
        { header: 'Harga Total (Mata Uang Asal)', key: 'hargaTotal', width: 32 },
        { header: 'NTD Total', key: 'ntdTotal', width: 15 },
        { header: '/ Item NTD', key: 'itemNtd', width: 15 }
      ];

      // Format header row
      const headerRow = worksheet.getRow(1);
      headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
      headerRow.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FF5B1D33' } // Elegant Dark Burgundy for KangenBukuIndo
      };
      headerRow.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      headerRow.height = 32;

      // Add 2 valid example rows
      worksheet.addRow({
        poNum: '2026072001',
        tglPo: '2026/07/21',
        tglTerima: '',
        plat: idrPlat,
        statusBayar: 'Lunas Langsung (Cash)',
        kodeKas: '1102', // Cash IDR
        resi: '',
        freightIn: '',
        diskon: 0,
        prodId: 'KB-260712-1520',
        qty: 1,
        statusTerima: 'Pending',
        hargaTotal: '',
        ntdTotal: '',
        itemNtd: 200
      });

      worksheet.addRow({
        poNum: '2026072001',
        tglPo: '2026/07/21',
        tglTerima: '',
        plat: idrPlat,
        statusBayar: 'Lunas Langsung (Cash)',
        kodeKas: '1102', // Cash IDR
        resi: '',
        freightIn: '',
        diskon: 0,
        prodId: 'KB-260712-1295',
        qty: 2,
        statusTerima: 'Pending',
        hargaTotal: 60000,
        ntdTotal: '',
        itemNtd: ''
      });

      // Align cells
      worksheet.eachRow((row, rowNumber) => {
        if (rowNumber > 1) {
          row.alignment = { vertical: 'middle', horizontal: 'left' };
          // Right align numbers
          row.getCell(9).alignment = { horizontal: 'right' }; // discount
          row.getCell(11).alignment = { horizontal: 'right' }; // qty
          row.getCell(13).alignment = { horizontal: 'right' }; // harga total
          row.getCell(14).alignment = { horizontal: 'right' }; // ntd total
          row.getCell(15).alignment = { horizontal: 'right' }; // item ntd
        }
      });

      // Platform, payment, and receipt statuses for dropdowns
      const platformNames = platforms.map(p => p.name).filter(Boolean);
      const platformFormula = `"${platformNames.join(',')}"`;
      const paymentStatusFormula = `"${['Lunas Langsung (Cash)', 'Belum Dibayar (Kredit/Utang)'].join(',')}"`;
      const receiptStatusFormula = `"${['Pending', 'Sebagian', 'Diterima'].join(',')}"`;

      // Apply data validation to rows 2-200
      for (let r = 2; r <= 200; r++) {
        const row = worksheet.getRow(r);
        
        // Platform Belanja (Col D / Column 4)
        row.getCell(4).dataValidation = {
          type: 'list',
          allowBlank: true,
          formulae: [platformFormula],
          showErrorMessage: true,
          errorTitle: 'Platform Tidak Valid',
          error: 'Pilih Platform Belanja dari daftar dropdown.'
        };

        // Status Pembayaran (Col E / Column 5)
        row.getCell(5).dataValidation = {
          type: 'list',
          allowBlank: true,
          formulae: [paymentStatusFormula],
          showErrorMessage: true,
          errorTitle: 'Status Pembayaran Tidak Valid',
          error: 'Pilih "Lunas Langsung (Cash)" atau "Belum Dibayar (Kredit/Utang)".'
        };

        // Status Penerimaan (Col L / Column 12)
        row.getCell(12).dataValidation = {
          type: 'list',
          allowBlank: true,
          formulae: [receiptStatusFormula],
          showErrorMessage: true,
          errorTitle: 'Status Penerimaan Tidak Valid',
          error: 'Pilih "Pending", "Sebagian", atau "Diterima" untuk item buku ini.'
        };
      }

      // Freeze headers
      worksheet.views = [{ state: 'frozen', ySplit: 1 }];

      // Write to buffer and trigger download
      const buffer = await workbook.xlsx.writeBuffer();
      const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = `template_import_po_${Date.now().toString().slice(-4)}.xlsx`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(link.href);

    } catch (err: any) {
      console.error('Error generating template:', err);
      failed('Template gagal dibuat', err);
    }
  };

  const sanitizeValue = (val: any): string => {
    if (val === null || val === undefined) return '';
    let str = String(val).trim();
    if (str.startsWith('"') && str.endsWith('"')) {
      str = str.substring(1, str.length - 1).trim();
    }
    if (str.startsWith("'") && str.endsWith("'")) {
      str = str.substring(1, str.length - 1).trim();
    }
    return str;
  };

  const cleanNumberClient = (val: any): number => {
    const str = sanitizeValue(val);
    if (!str) return NaN;
    
    let cleaned = str.replace(/^[a-zA-Z\$\s\.\,\-]+/, (match) => {
      return match.includes('-') ? '-' : '';
    });
    
    cleaned = cleaned.replace(/^(rp|ntd|nt\$|usd|idr)\s*/i, '');
    cleaned = cleaned.trim().replace(/\s+/g, '');
    
    if (cleaned.includes('.') && cleaned.includes(',')) {
      cleaned = cleaned.replace(/\./g, '').replace(/,/g, '.');
    } else if (cleaned.includes(',')) {
      const parts = cleaned.split(',');
      if (parts.length === 2 && parts[1].length <= 2) {
        cleaned = cleaned.replace(/,/g, '.');
      } else {
        cleaned = cleaned.replace(/,/g, '');
      }
    } else if (cleaned.includes('.')) {
      const parts = cleaned.split('.');
      if (parts.length > 2 || (parts.length === 2 && parts[1].length === 3)) {
        cleaned = cleaned.replace(/\./g, '');
      }
    }
    
    return parseFloat(cleaned);
  };

  const getValClient = (row: any, possibleKeys: string[]) => {
    for (const k of possibleKeys) {
      const cleanK = k.replace(/^\ufeff/, '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
      for (const origKey of Object.keys(row)) {
        const cleanOrig = origKey.replace(/^\ufeff/, '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
        if (cleanOrig === cleanK) {
          return sanitizeValue(row[origKey]);
        }
      }
    }
    return '';
  };

  const parseDateClient = (dateStr: any) => {
    if (!dateStr) return null;
    if (dateStr instanceof Date) {
      return isNaN(dateStr.getTime()) ? null : dateStr;
    }
    const rawStr = String(dateStr).trim();
    if (!rawStr) return null;

    if (/^\d{8}$/.test(rawStr)) {
      const y = parseInt(rawStr.substring(0, 4), 10);
      const m = parseInt(rawStr.substring(4, 6), 10) - 1;
      const d = parseInt(rawStr.substring(6, 8), 10);
      const date = new Date(y, m, d, 12, 0, 0);
      if (!isNaN(date.getTime())) return date;
    }

    if (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/.test(rawStr)) {
      const parts = rawStr.split(/[-/]/);
      const y = parseInt(parts[0], 10);
      const m = parseInt(parts[1], 10) - 1;
      const d = parseInt(parts[2], 10);
      const date = new Date(y, m, d, 12, 0, 0);
      if (!isNaN(date.getTime())) return date;
    }

    if (/^\d{1,2}[-/]\d{1,2}[-/]\d{4}$/.test(rawStr)) {
      const parts = rawStr.split(/[-/]/);
      const d = parseInt(parts[0], 10);
      const m = parseInt(parts[1], 10) - 1;
      const y = parseInt(parts[2], 10);
      const date = new Date(y, m, d, 12, 0, 0);
      if (!isNaN(date.getTime())) return date;
    }

    const d = new Date(rawStr);
    return isNaN(d.getTime()) ? null : d;
  };

  const processImportFile = async (file: File) => {
    setIsImporting(true);
    setCsvValidationResult(null);

    try {
      const reader = new FileReader();
      reader.onload = async (evt) => {
        try {
          const binaryData = evt.target?.result;
          const XLSX = await loadXLSX();
          const workbook = XLSX.read(binaryData, { type: 'binary', cellDates: true });
          const sheetName = workbook.SheetNames[0];
          const worksheet = workbook.Sheets[sheetName];
          const rawRows = XLSX.utils.sheet_to_json<any>(worksheet, { defval: '' });

          // Filter out rows where "Nomor Pembelian" is empty or helper rows
          const activeRows = rawRows.filter((row: any) => {
            const poNum = getValClient(row, ['Nomor Pembelian', 'NomorPembelian', 'No Pembelian', 'po', 'po_number', 'ponumber']);
            if (!poNum) return false;
            const str = String(poNum).trim();
            return str !== '' && !str.startsWith('#');
          });

          if (activeRows.length === 0) {
            setCsvValidationResult({
              status: 'error',
              message: 'Tidak ada baris data transaksi PO yang valid untuk diimpor. Pastikan file Anda memiliki kolom "Nomor Pembelian" dan tidak kosong.'
            });
            setIsImporting(false);
            if (fileInputRef.current) fileInputRef.current.value = '';
            return;
          }

          // Validation arrays
          const missingFieldsRows: string[] = [];
          const invalidNumbersRows: string[] = [];
          const invalidDatesRows: string[] = [];
          const invalidPlatformsRows: string[] = [];
          const invalidProductsRows: string[] = [];
          const invalidPriceColsRows: string[] = [];
          const inconsistentPoRows: string[] = [];
          const duplicatePoRows: string[] = [];

          // Catalog ID check mapping
          const catalogIds = new Set<string>();
          books.forEach(b => {
            if (b.id) catalogIds.add(b.id.toUpperCase());
            if (b.productId) catalogIds.add(b.productId.toUpperCase());
          });

          // Platform check mapping
          const platformMap = new Map<string, any>();
          platforms.forEach(p => {
            platformMap.set(p.id.toLowerCase(), p);
            if (p.name) {
              platformMap.set(p.name.trim().toLowerCase(), p);
            }
          });

          const findPlatformClient = (inputName: string) => {
            if (!inputName) return null;
            const cleanInput = inputName.trim().toLowerCase();
            if (platformMap.has(cleanInput)) return platformMap.get(cleanInput);
            for (const [key, val] of platformMap.entries()) {
              if (val.name && val.name.trim().toLowerCase() === cleanInput) return val;
            }
            return null;
          };

          // To check duplicate PO in system
          const systemPoCodes = new Set<string>();
          purchaseOrders.forEach(po => {
            if (po.purchaseCode) systemPoCodes.add(po.purchaseCode.toUpperCase());
            if (po.supplierOrderNumber) systemPoCodes.add(po.supplierOrderNumber.toUpperCase());
          });

          // Group by PO to validate PO-level fields consistency
          const poGroups = new Map<string, any[]>();

          activeRows.forEach((row: any, idx: number) => {
            const lineNum = idx + 2; // header is line 1

            const poNum = getValClient(row, ['Nomor Pembelian']);
            const tglPo = getValClient(row, ['Tanggal Pembelian (YYYY/MM/DD)', 'Tanggal Pembelian']);
            const tglTerima = getValClient(row, ['Tanggal Diterima (YYYY/MM/DD)', 'Tanggal Diterima']);
            const plat = getValClient(row, ['Platform Belanja']);
            const statusBayar = getValClient(row, ['Status Pembayaran']);
            const kodeKas = getValClient(row, ['Kode Akun Kas']);
            const resi = getValClient(row, ['Nomor Resi']);
            const freightIn = getValClient(row, ['Nomor Freight In']);
            const diskon = getValClient(row, ['Diskon Pembelian']);

            const prodId = getValClient(row, ['Product ID']);
            const qtyStr = getValClient(row, ['Qty']);
            const statusTerima = getValClient(row, ['Status Penerimaan']);

            const hargaTotalAsal = getValClient(row, ['Harga Total (Mata Uang Asal)']);
            const ntdTotal = getValClient(row, ['NTD Total']);
            const itemNtd = getValClient(row, ['/ Item NTD']);

            // Parse Date Helper to prevent parsing issue
            const parsedTglPo = parseDateClient(tglPo);
            const parsedTglTerima = parseDateClient(tglTerima);

            // Grouping for inconsistency check
            if (poNum) {
              const poKey = poNum.trim().toUpperCase();
              if (!poGroups.has(poKey)) poGroups.set(poKey, []);
              poGroups.get(poKey)!.push({
                lineNum,
                row,
                levelPO: {
                  tglPo: parsedTglPo ? toLocalDateStr(parsedTglPo) : '',
                  tglTerima: parsedTglTerima ? toLocalDateStr(parsedTglTerima) : '',
                  plat: plat ? plat.trim().toLowerCase() : '',
                  statusBayar: statusBayar ? statusBayar.trim().toLowerCase() : '',
                  kodeKas: kodeKas ? kodeKas.trim() : '',
                  resi: resi ? resi.trim().toLowerCase() : '',
                  freightIn: freightIn ? freightIn.trim().toLowerCase() : '',
                  diskon: diskon ? parseFloat(cleanCommas(diskon)) || 0 : 0
                }
              });
            }

            // Standard Dropdown Check
            if (statusBayar && statusBayar !== 'Lunas Langsung (Cash)' && statusBayar !== 'Belum Dibayar (Kredit/Utang)') {
              missingFieldsRows.push(`Baris ${lineNum}: Pilihan Status Pembayaran harus "Lunas Langsung (Cash)" atau "Belum Dibayar (Kredit/Utang)"`);
            }
            if (statusTerima && statusTerima !== 'Pending' && statusTerima !== 'Sebagian' && statusTerima !== 'Diterima') {
              missingFieldsRows.push(`Baris ${lineNum}: Pilihan Status Penerimaan harus "Pending", "Sebagian", atau "Diterima"`);
            }

            // Platform check
            const matchedPlat = plat ? findPlatformClient(plat) : null;
            if (plat && !matchedPlat) {
              invalidPlatformsRows.push(`Baris ${lineNum}: Platform "${plat}" tidak terdaftar`);
            }

            // Account Kas check
            if (statusBayar === 'Lunas Langsung (Cash)') {
              if (!kodeKas) {
                missingFieldsRows.push(`Baris ${lineNum}: Kode Akun Kas wajib diisi jika Status Pembayaran = "Lunas Langsung (Cash)"`);
              }
            } else if (statusBayar === 'Belum Dibayar (Kredit/Utang)') {
              if (kodeKas) {
                missingFieldsRows.push(`Baris ${lineNum}: Kode Akun Kas harus dikosongkan jika Status Pembayaran = "Belum Dibayar (Kredit/Utang)"`);
              }
            }

            // Duplicate system check
            if (poNum && systemPoCodes.has(poNum.trim().toUpperCase())) {
              duplicatePoRows.push(`Baris ${lineNum}: Nomor PO "${poNum}" sudah ada di sistem`);
            }

            // Product check
            if (!prodId) {
              missingFieldsRows.push(`Baris ${lineNum}: Product ID wajib diisi`);
            } else {
              const cleanProdId = prodId.trim().toUpperCase();
              if (!catalogIds.has(cleanProdId)) {
                invalidProductsRows.push(`Baris ${lineNum}: Product ID "${prodId}" tidak ditemukan di Katalog`);
              }
            }

            // Qty check
            const qtyVal = cleanNumberClient(qtyStr);
            if (!qtyStr || isNaN(qtyVal) || qtyVal <= 0) {
              invalidNumbersRows.push(`Baris ${lineNum}: Qty harus berupa angka positif > 0`);
            }

            // Dates check
            if (!tglPo) {
              missingFieldsRows.push(`Baris ${lineNum}: Tanggal Pembelian wajib diisi`);
            } else if (!parsedTglPo) {
              invalidDatesRows.push(`Baris ${lineNum}: format Tanggal Pembelian tidak valid ("${tglPo}")`);
            }

            if (tglTerima && !parsedTglTerima) {
              invalidDatesRows.push(`Baris ${lineNum}: format Tanggal Diterima tidak valid ("${tglTerima}")`);
            }

            // 3-Price-Columns option check
            let filledPrices = 0;
            const pTotalAsal = cleanNumberClient(hargaTotalAsal);
            const pNtdTotal = cleanNumberClient(ntdTotal);
            const pItemNtd = cleanNumberClient(itemNtd);

            if (!isNaN(pTotalAsal) && pTotalAsal > 0) filledPrices++;
            if (!isNaN(pNtdTotal) && pNtdTotal > 0) filledPrices++;
            if (!isNaN(pItemNtd) && pItemNtd > 0) filledPrices++;

            if (filledPrices === 0) {
              invalidPriceColsRows.push(`Baris ${lineNum}: Wajib mengisi TEPAT SATU kolom harga (Harga Total / NTD Total / / Item NTD) dengan angka > 0`);
            } else if (filledPrices > 1) {
              invalidPriceColsRows.push(`Baris ${lineNum}: Pengisian harga konflik. Hanya boleh mengisi salah satu dari tiga kolom harga (Harga Total / NTD Total / / Item NTD)`);
            }
          });

          // Validate PO-level consistency
          poGroups.forEach((groupItems, poCode) => {
            if (groupItems.length > 1) {
              const first = groupItems[0].levelPO;
              for (let i = 1; i < groupItems.length; i++) {
                const current = groupItems[i].levelPO;
                const diffs = [];
                if (first.tglPo !== current.tglPo) diffs.push('Tanggal Pembelian');
                if (first.tglTerima !== current.tglTerima) diffs.push('Tanggal Diterima');
                if (first.plat !== current.plat) diffs.push('Platform Belanja');
                if (first.statusBayar !== current.statusBayar) diffs.push('Status Pembayaran');
                if (first.kodeKas !== current.kodeKas) diffs.push('Kode Akun Kas');
                if (first.resi !== current.resi) diffs.push('Nomor Resi');
                if (first.freightIn !== current.freightIn) diffs.push('Nomor Freight In');
                if (first.diskon !== current.diskon) diffs.push('Diskon Pembelian');

                if (diffs.length > 0) {
                  inconsistentPoRows.push(`Nomor PO "${poCode}": Perbedaan nilai kolom Level PO di Baris ${groupItems[i].lineNum} dibanding Baris ${groupItems[0].lineNum} (kolom: ${diffs.join(', ')})`);
                }
              }
            }
          });

          // Show all errors if any
          if (
            missingFieldsRows.length > 0 ||
            invalidPlatformsRows.length > 0 ||
            invalidProductsRows.length > 0 ||
            invalidNumbersRows.length > 0 ||
            invalidDatesRows.length > 0 ||
            invalidPriceColsRows.length > 0 ||
            inconsistentPoRows.length > 0 ||
            duplicatePoRows.length > 0
          ) {
            setCsvValidationResult({
              status: 'error',
              message: 'Validasi Excel Gagal. Mohon perbaiki kesalahan berikut sebelum mengimpor:',
              details: {
                missingFields: missingFieldsRows.length > 0 ? missingFieldsRows.join('\n') : undefined,
                invalidProducts: invalidProductsRows.length > 0 ? invalidProductsRows.join('\n') : undefined,
                invalidPlatforms: invalidPlatformsRows.length > 0 ? invalidPlatformsRows.join('\n') : undefined,
                invalidDates: invalidDatesRows.length > 0 ? invalidDatesRows.join('\n') : undefined,
                invalidNumbers: invalidNumbersRows.length > 0 ? invalidNumbersRows.join('\n') : undefined,
                invalidPrices: invalidPriceColsRows.length > 0 ? invalidPriceColsRows.join('\n') : undefined,
                inconsistentPo: inconsistentPoRows.length > 0 ? inconsistentPoRows.join('\n') : undefined,
                duplicatePo: duplicatePoRows.length > 0 ? duplicatePoRows.join('\n') : undefined
              }
            });
            setIsImporting(false);
            if (fileInputRef.current) fileInputRef.current.value = '';
            return;
          }

          // Process and send to server
          const response = await apiFetch('/api/import-po', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({
              rows: rawRows,
              userId: user?.uid || 'admin',
              liveRates: {} // server mengambil kurs hari ini sendiri
            })
          });

          const responseData = await response.json();
          if (!response.ok) {
            setCsvValidationResult({
              status: 'error',
              message: responseData.error || 'Gagal melakukan import data PO.',
              details: responseData.details ? {
                missingFields: responseData.details.missingFields || undefined,
                invalidProducts: responseData.details.invalidProducts || undefined,
                invalidPlatforms: responseData.details.invalidPlatforms || undefined,
                invalidDates: responseData.details.invalidDates || undefined,
                invalidNumbers: responseData.details.invalidNumbers || undefined,
                invalidPrices: responseData.details.invalidPrices || undefined,
                inconsistentPo: responseData.details.inconsistentPo || undefined,
                duplicatePo: responseData.details.duplicatePo || undefined
              } : undefined
            });
          } else {
            setCsvValidationResult({
              status: 'success',
              message: responseData.summary || 'Seluruh data Purchase Order berhasil diimpor dengan sukses!'
            });
          }
        } catch (err: any) {
          setCsvValidationResult({
            status: 'error',
            message: `Gagal membaca file Excel: ${err.message}`
          });
        } finally {
          setIsImporting(false);
          if (fileInputRef.current) fileInputRef.current.value = '';
        }
      };
      reader.readAsBinaryString(file);
    } catch (err: any) {
      setCsvValidationResult({
        status: 'error',
        message: 'Error: ' + err.message
      });
      setIsImporting(false);
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await processImportFile(file);
  };

  const handleDrag = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === "dragenter" || e.type === "dragover") {
      setDragActive(true);
    } else if (e.type === "dragleave") {
      setDragActive(false);
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      const droppedFile = e.dataTransfer.files[0];
      await processImportFile(droppedFile);
    }
  };


  // ===== Simpan =====
  /** Kembalikan PO ke belum diterima: stok, jurnal penerimaan, dan refundnya dibalik */
  const handleRevertPOStatus = async (po: any) => {
    const batch = writeBatch(db);

    // Find all cashFlow entries associated with this PO
    const cfSnap = await getDocs(
      query(
        collection(db, 'cashFlow'),
        where('refId', '==', po.id)
      )
    );
    const cfDocsToDelete = cfSnap.docs.filter(docSnap => docSnap.data().refType === 'purchase_order');
    
    // Delete cashFlow entries
    cfDocsToDelete.forEach(docSnap => {
      batch.delete(docSnap.ref);
    });

    // Find all inventoryLedger entries associated with this PO
    const ledgerDeleteSnap = await getDocs(
      query(
        collection(db, 'inventoryLedger'),
        where('refId', '==', po.id)
      )
    );
    const ledgerDocsToDelete = ledgerDeleteSnap.docs.filter(docSnap => docSnap.data().refCollection === 'purchaseOrders');

    // Delete inventoryLedger entries
    ledgerDocsToDelete.forEach(docSnap => {
      batch.delete(docSnap.ref);
    });

    // Delete auto-journal entries
    batch.delete(doc(db, 'journalEntries', `JU-PO-${po.id}-rec-freight`));
    batch.delete(doc(db, 'journalEntries', `JU-PO-${po.id}-rec-capitalize`));
    batch.delete(doc(db, 'journalEntries', `JU-PO-${po.id}-rec-capitalize-mig`));
    batch.delete(doc(db, 'journalEntries', `JU-PO-${po.id}-close`));
    batch.delete(doc(db, 'journalEntries', `JU-PO-${po.id}-close-refund`));
    batch.delete(doc(db, 'journalEntries', `JU-PO-${po.id}-close-selisih`));
    
    // Aggressively find and delete any other journals related to this PO (e.g. corrections)
    const journalsQuery1 = query(collection(db, 'journalEntries'), where('refId', '==', po.id));
    const journalsQuery2 = query(collection(db, 'journalEntries'), where('refId', '==', po.purchaseCode));
    const journalsQuery3 = query(collection(db, 'journalEntries'), where('sourceId', '==', po.id));
    
    const [jSnap1, jSnap2, jSnap3] = await Promise.all([getDocs(journalsQuery1), getDocs(journalsQuery2), getDocs(journalsQuery3)]);
    
    const allJournals = new Map();
    jSnap1.forEach(d => allJournals.set(d.id, d));
    jSnap2.forEach(d => allJournals.set(d.id, d));
    jSnap3.forEach(d => allJournals.set(d.id, d));
    
    allJournals.forEach((docSnap, jId) => {
      const data = docSnap.data();
      // Do not delete the creation journal
      if (jId !== `JU-PO-${po.id}-create` && data.description !== 'Pemesanan Barang') {
        assertNotBilled(data);
        batch.delete(docSnap.ref);
      }
    });
    
    const receiptEventsSnap = await getDocs(collection(db, 'purchaseOrders', po.id, 'receiptEvents'));
    const freightsToUncapitalize = new Set<string>();
    
    receiptEventsSnap.forEach(d => {
      batch.delete(d.ref);
      batch.delete(doc(db, 'journalEntries', `JU-PO-${po.id}-rec-capitalize-${d.id}`));
      const data = d.data();
      if (data.freightCode) {
        freightsToUncapitalize.add(data.freightCode);
      }
    });
    
    // Uncapitalize associated Freight-In records if they were capitalized
    for (const fCode of Array.from(freightsToUncapitalize)) {
      const freightRef = doc(db, 'freightIn', fCode);
      const freightSnap = await getDoc(freightRef);
      if (freightSnap.exists()) {
        const fData = freightSnap.data();
        if (fData.isCapitalized) {
          batch.update(freightRef, {
            isCapitalized: false,
            capitalizationJournalId: ''
          });
          if (fData.capitalizationJournalId) {
            batch.delete(doc(db, 'journalEntries', fData.capitalizationJournalId));
          }
        }
      }
    }
    
    const poItems = po.items && po.items.length > 0 ? po.items : [{ bookId: po.bookId, qty: po.qty, qtyReceived: po.qtyReceived || 0, isCancelled: po.status === 'cancelled' }];
    for (const item of poItems) {
      const qtyReceived = item.qtyReceived || 0;
      const originalQty = item.cancelledQty ? (item.isCancelled ? item.qty : (item.qty + item.cancelledQty)) : item.qty;
      
      const inTransitToAdd = originalQty;
      const stockToSubtract = qtyReceived;

      const invSnap = await getDocs(query(collection(db, 'inventory'), where('bookId', '==', item.bookId)));
      if (!invSnap.empty) {
        const invRef = doc(db, 'inventory', item.bookId);
        const cur = invSnap.docs[0].data();
        
        // Revert moving average cost to before this receipt by fetching the latest previous ledger entry
        let nextAvgCost = cur.movingAverageCost || 0;
        const ledgersSnap = await getDocs(
          query(collection(db, 'inventoryLedger'), where('bookId', '==', item.bookId))
        );
        const remainingLedgers = ledgersSnap.docs
          .map(d => d.data())
          .filter(d => d.refId !== po.id)
          .sort((a, b) => {
            const timeA = a.timestamp?.seconds || 0;
            const timeB = b.timestamp?.seconds || 0;
            return timeB - timeA;
          });
          
        if (remainingLedgers.length > 0) {
          nextAvgCost = remainingLedgers[0].movingAvgAfter || 0;
        } else {
          nextAvgCost = 0;
        }

        const nextEnding = Math.max(0, (cur.endingStock || 0) - stockToSubtract);
        const nextReady = Math.max(0, (cur.readyStock || 0) - stockToSubtract);
        const nextTransit = (cur.inTransitStock || 0) + inTransitToAdd;
        
        batch.update(invRef, {
          endingStock: nextEnding,
          readyStock: nextReady,
          inTransitStock: nextTransit,
          movingAverageCost: nextAvgCost,
          totalInventoryValue: new Decimal(nextEnding).mul(nextAvgCost).toNumber(),
          stockStatus: nextEnding > 0 ? 'in_stock' : 'sold_out',
          lastUpdated: Timestamp.now()
        });
      }
    }

    // Reset nested items in PO to pending stats and restore their original quantities
    const cleanItems = poItems.map((item: any) => {
      const originalQty = item.cancelledQty ? (item.isCancelled ? item.qty : (item.qty + item.cancelledQty)) : item.qty;
      const { cancelledQty, ...rest } = item;
      return {
        ...rest,
        qty: originalQty,
        qtyReceived: 0,
        isCancelled: false
      };
    });

    // Satu batch dengan stok dan jurnalnya: tidak mungkin tersimpan separuh
    batch.update(doc(db, 'purchaseOrders', po.id), {
      status: 'pending',
      items: cleanItems,
      qtyReceived: 0,
      isCancelled: false,
      isClosedPartially: false,
      kodeEkspedisi: '',
      receipts: [],
      receiptLogs: [],
      updatedAt: Timestamp.now()
    });
    await batch.commit();
    setToast({ text: `${poCode(po)} kembali jadi belum diterima` });
  };

  /** Simpan PO baru atau hasil edit, dengan jurnal pemesanannya. Hasilnya kode PO, atau null kalau gagal. */
  const handleSavePurchaseOrder = async (draft: PoDraft, currentFXRate: number, saveAsDraft: boolean): Promise<string | null> => {
    if (savingPoRef.current) return null;
    savingPoRef.current = true;
    const { platformId, date: poDate, orderNo: supplierOrderNumber, resi: supplierTrackingNumber, payment } = draft;
    const editingPoId: string = poWindow?.po?.id || '';
    try {
      let poId = doc(collection(db, 'purchaseOrders')).id;
      let existingPo: any = null;
      let sysPoCode = '';

      if (editingPoId) {
        poId = editingPoId;
        existingPo = purchaseOrders.find(p => p.id === editingPoId);
        sysPoCode = existingPo.purchaseCode || await generateSystemPoNumber(new Date(poDate));
      } else {
        sysPoCode = await generateSystemPoNumber(new Date(poDate));
      }

      const poRef = doc(db, 'purchaseOrders', poId);

      const selectedPlatform = platforms.find(p => p.id === platformId);
      const isIdrCurrency = selectedPlatform?.currency === 'IDR';
      const amounts = amountsOf(draft, currentFXRate, isIdrCurrency ? 'IDR' : selectedPlatform?.currency === 'USD' ? 'USD' : 'NTD');
      const discountCents = amounts.discountCents;
      // Buku yang sudah dibatalkan tidak muncul di form, tetapi tetap tercatat di PO. Di PO yang ditutup nilainya sudah
      // dikeluarkan; di PO lama yang masih berjalan nilainya masih ikut, jadi tetap dihitung.
      const kept = keptItems(existingPo);
      const counted = existingPo?.isClosedPartially ? [] : kept;
      const itemsPayload: any[] = [...amounts.items, ...counted];
      const aggregateQty = itemsPayload.reduce((n, it) => n + (it.qty || 0), 0);
      const netNTDTotalCents = amounts.netCents + counted.reduce((n, it) => n + (it.priceNTDTotal || 0), 0);
      const netPlatformCurTotal = amounts.netPlat + counted.reduce((n, it) => n + (it.pricePlatformTotal || 0), 0);
      const firstItem = itemsPayload[0];
      const sameDay = existingPo?.purchaseDate && toLocalDateStr(new Date(boughtMs(existingPo))) === poDate;

      // Jurnal pemesanan yang lama. Cari juga lewat kode yang TERSIMPAN di database: kode di layar bisa hasil nomor ulang
      // sanitizePurchaseOrders, sehingga jurnal lama (kode asli) dulu tidak ketemu dan tercatat ganda.
      const oldOrders = new Map<string, any>();
      let paidLater = false;
      if (editingPoId) {
        const journals = collection(db, 'journalEntries'), stored = (await getDoc(poRef)).data()?.purchaseCode;
        const [byId, bySource, ...byCode] = await Promise.all([
          getDocs(query(journals, where('refId', '==', poId))), getDocs(query(journals, where('sourceId', '==', poId))),
          ...[...new Set([sysPoCode, stored].filter(Boolean))].map((code) => getDocs(query(journals, where('refId', '==', code)))),
        ]);
        paidLater = byId.docs.some((d) => d.data().refType === 'purchase_order_payment');
        [byId, bySource, ...byCode].forEach((snap) => snap.forEach((d) => {
          // Kode PO bisa dipakai dua dokumen (bekas nomor ulang): jangan sentuh jurnal milik PO lain
          const src = d.data().sourceId;
          if (d.data().description === 'Pemesanan Barang' && (!src || src === poId)) oldOrders.set(d.id, d);
        }));
      }
      // PO kredit yang sudah dibayar lewat Utang: kasnya keluar di jurnal pembayaran itu, jadi pemesanannya tetap ke Utang Usaha.
      // Dulu dicatat ulang sebagai lunas dari kas, dan uangnya keluar dua kali.
      const wasOwed = [...oldOrders.values()].some((d) => (d.data().lines || []).some((l: any) => l.accountCode === '2100'));
      const settled = paidLater || (payment === 'settled' && wasOwed);
      const isCard = !settled && payment === 'card', isCredit = settled || payment === 'unpaid';
      const paidSoFar = settled ? existingPo?.amountPaid || 0 : isCredit || isCard ? 0 : netNTDTotalCents;
      if (settled && !existingPo?.isClosedPartially && paidSoFar > netNTDTotalCents) throw new Error('totalnya lebih kecil dari yang sudah dibayar. Batalkan dulu pembayarannya di Accounting, bagian Utang');
      const poPaymentStatus = settled ? (paidSoFar >= netNTDTotalCents ? 'paid' : paidSoFar > 0 ? 'partial' : 'unpaid') : payment === 'settled' ? 'paid' : payment;
      const billed = [...oldOrders.values()].find((d) => d.data().cardBill);
      if (billed && !isCard) assertNotBilled(billed.data());

      const poPayload: any = {
        ...existingPo,
        id: poId,
        purchaseCode: sysPoCode,
        purchaseDate: sameDay ? existingPo.purchaseDate : convertStringToTimestamp(poDate),
        bookId: firstItem.bookId, // legacy support
        bookName: itemsPayload.length === 1 ? firstItem.bookName : `${firstItem.bookName} + ${itemsPayload.length - 1} item lainnya`,
        qty: aggregateQty,
        supplierId: platformId,
        supplierName: selectedPlatform?.name || 'Unknown platform',
        purchasePriceIDR: selectedPlatform?.currency === 'IDR' ? netPlatformCurTotal : 0,
        purchasePriceUSD: selectedPlatform?.currency === 'USD' ? netPlatformCurTotal : 0,
        exchangeRate: currentFXRate,
        discount: discountCents,
        purchasePriceNTD: netNTDTotalCents, // cents
        pricePerUnitNTD: Math.round(netNTDTotalCents / aggregateQty), // cents
        supplierOrderNumber: supplierOrderNumber.trim(),
        supplierTrackingNumber: supplierTrackingNumber.trim(),
        items: existingPo?.isClosedPartially ? [...itemsPayload, ...kept] : itemsPayload,
        paymentStatus: poPaymentStatus,
        isUnpaid: poPaymentStatus === 'unpaid' || poPaymentStatus === 'partial',
        wasCredit: isCredit,
        amountPaid: paidSoFar,
        updatedAt: Timestamp.now()
      };

      // Resi sudah ada = penjual sudah kirim
      if (marksShipped(supplierTrackingNumber, existingPo)) {
        poPayload.isShipped = true;
        poPayload.shippedAt = Timestamp.now();
      } else if (!existingPo) {
        poPayload.isShipped = false;
      }

      if (existingPo && existingPo.isClosedPartially) {
        poPayload.adjustmentStatus = saveAsDraft ? 'draft' : 'saved';
      }

      const batch = writeBatch(db);

      // Retroactive Adjustment check for existing PO updates
      if (editingPoId && existingPo && !saveAsDraft) {
        const coaSnap = await getDocs(collection(db, 'coa'));
        const coaAccounts = coaSnap.docs.map(doc => ({ id: doc.id, ...doc.data() } as any));
        const adjAccount = findAccountBySystemKey(coaAccounts, 'inventory_adjustment') || { code: '5500', name: 'Beban Lain-lain' };

        const oldItems = existingPo.items && existingPo.items.length > 0 ? existingPo.items : [{ bookId: existingPo.bookId, qty: existingPo.qty, qtyReceived: existingPo.qtyReceived || 0, pricePerItem: existingPo.pricePerUnitNTD || 0 }];
        const oldTotalQtyOrdered = oldItems.filter((it: any) => !it.isCancelled).reduce((sum: number, it: any) => sum + (it.qty || 0), 0) || 1;
        const oldDiscountCents = existingPo.discount || 0;
        const oldFreightCents = (existingPo.forwarderFeeNTD || 0) * 100;

        const newTotalQtyOrdered = itemsPayload.filter((it: any) => !it.isCancelled).reduce((sum: number, it: any) => sum + (it.qty || 0), 0) || 1;
        const newDiscountCents = discountCents;
        const newFreightCents = (existingPo.forwarderFeeNTD || 0) * 100;

        for (const newItem of itemsPayload) {
          const oldItem = oldItems.find((it: any) => it.bookId === newItem.bookId);
          if (!oldItem) continue;

          const qtyReceived = oldItem.qtyReceived || 0;
          if (qtyReceived <= 0) continue;

          // Compute old unit landed cost (cents)
          const oldItemPricePerItem = oldItem.pricePerItem || (existingPo.pricePerUnitNTD || 0);
          const oldAvgCostCents = Math.round(oldItemPricePerItem - (oldDiscountCents / oldTotalQtyOrdered) + (oldFreightCents / oldTotalQtyOrdered));

          // Compute new unit landed cost (cents)
          const newAvgCostCents = Math.round(newItem.pricePerItem - (newDiscountCents / newTotalQtyOrdered) + (newFreightCents / newTotalQtyOrdered));

          if (newAvgCostCents !== oldAvgCostCents) {
            const correctionCents = qtyReceived * (newAvgCostCents - oldAvgCostCents);
            
            // 1. Create a correction journal entry
            const corrJournalId = await getNextJournalId(toLocalDateStr());
            const corrJournalRef = doc(db, 'journalEntries', corrJournalId);
            
            const invAcc = getInventoryAccount();
            const absCorrection = Math.abs(correctionCents);

            const isCreditCorrection = correctionCents < 0;
            const corrLines = [
              {
                account: isCreditCorrection ? adjAccount.name : invAcc.name,
                accountCode: isCreditCorrection ? adjAccount.code : invAcc.code,
                debit: absCorrection,
                credit: 0,
                ...(isIdrCurrency ? {
                  originalCurrency: 'IDR',
                  originalDebitIDR: Math.round(absCorrection / 100 / currentFXRate),
                  originalCreditIDR: 0
                } : {})
              },
              {
                account: isCreditCorrection ? invAcc.name : adjAccount.name,
                accountCode: isCreditCorrection ? invAcc.code : adjAccount.code,
                debit: 0,
                credit: absCorrection,
                ...(isIdrCurrency ? {
                  originalCurrency: 'IDR',
                  originalDebitIDR: 0,
                  originalCreditIDR: Math.round(absCorrection / 100 / currentFXRate)
                } : {})
              }
            ];

            const corrJournalPayload = {
              id: corrJournalId,
              date: Timestamp.now(),
              description: `Koreksi Nilai Persediaan PO #${sysPoCode} - ${newItem.bookName}`,
              refType: 'System',
              refId: sysPoCode,
              createdAt: Timestamp.now(),
              lines: corrLines,
              poCode: sysPoCode,
              isCorrectionJournal: true
            };

            batch.set(corrJournalRef, corrJournalPayload);

            // 2. Adjust the inventory document
            const invSnap = await getDocs(query(collection(db, 'inventory'), where('bookId', '==', newItem.bookId)));
            if (!invSnap.empty) {
              const invRef = doc(db, 'inventory', newItem.bookId);
              const curData = invSnap.docs[0].data();
              const endingStock = curData.endingStock || 0;
              const totalInventoryValue = curData.totalInventoryValue || 0;
              const newTotalInventoryValue = Math.max(0, totalInventoryValue + correctionCents);
              const newMovingAverageCost = endingStock > 0 ? Math.round(newTotalInventoryValue / endingStock) : curData.movingAverageCost;

              batch.update(invRef, {
                totalInventoryValue: newTotalInventoryValue,
                movingAverageCost: newMovingAverageCost,
                lastUpdated: Timestamp.now()
              });
            }
          }
        }
      }

      // Auto-journal entry on creation / update (skip if saving draft adjustment)
      if (!saveAsDraft) {
        // Fetch sequential ID for creation
        let journalId = `JU-PO-${poId}-create`;
        const tglForJrn = existingPo ? existingPo.purchaseDate?.toDate?.() || new Date(existingPo.purchaseDate) : new Date();
        const dateStrForJrn = toLocalDateStr((tglForJrn instanceof Date && !isNaN(tglForJrn.getTime()) ? tglForJrn : new Date()));
        
        // If editing and it already has a sequential ID, we should try to keep it, 
        // but creation journal isn't explicitly saved in PO document. 
        // We will just create a new sequential ID and delete the old ones if any (which is handled below)
        journalId = await getNextJournalId(dateStrForJrn);
        
        const journalRef = doc(db, 'journalEntries', journalId);

        // Ensure required accounts exist in Chart of Accounts (CoA)
        const transitAcc = getInventoryInTransitAccount();
        const cashAcc = isCard ? AUTO_ACCOUNTS.UTANG_KARTU : getCashAccount(isIdrCurrency ? 'IDR' : 'NTD');

        await ensureAutoAccountExists(transitAcc);
        if (isCredit) {
          await ensureAutoAccountExists({ code: '2100', name: 'Utang Usaha', type: 'Liabilities', subType: 'Kewajiban Lancar' });
        } else {
          await ensureAutoAccountExists(cashAcc);
        }

        // Keep the original purchase price for the creation journal if adjusted
        let createJournalNTDCents = netNTDTotalCents;
        let createJournalPlatformTotal = netPlatformCurTotal;

        if (editingPoId && existingPo && existingPo.isClosedPartially) {
          createJournalNTDCents = existingPo.originalPurchasePriceNTD || existingPo.purchasePriceNTD || netNTDTotalCents;
          createJournalPlatformTotal = (selectedPlatform?.currency === 'IDR' ? (existingPo.originalPurchasePriceIDR || existingPo.purchasePriceIDR || 0) : (selectedPlatform?.currency === 'USD' ? (existingPo.originalPurchasePriceUSD || existingPo.purchasePriceUSD || 0) : 0)) || netPlatformCurTotal;
        }

        // Belanja kartu yang sudah masuk tagihan: jurnalnya dibiarkan, dan nilainya tidak boleh berubah
        if (billed && (billed.data().lines || []).reduce((n: number, l: any) => n + (l.credit || 0), 0) !== createJournalNTDCents) assertNotBilled(billed.data());
        // Jurnal pemesanan yang lama diganti yang baru, supaya tidak tercatat dua kali
        if (editingPoId && !billed) {
          oldOrders.forEach((d) => batch.delete(d.ref));
          batch.delete(doc(db, 'journalEntries', `JU-PO-${poId}-create`));
        }

        const journalPayload: any = {
          id: journalId,
          date: existingPo ? existingPo.purchaseDate : Timestamp.now(),
          description: 'Pemesanan Barang',
          refType: 'System',
          refId: sysPoCode,
          sourceId: poId, // tautan tetap ke dokumen PO walaupun kodenya berganti
          createdAt: existingPo ? (existingPo.createdAt || Timestamp.now()) : Timestamp.now(),
          lines: [
            {
              account: transitAcc.name,
              accountCode: transitAcc.code,
              debit: createJournalNTDCents,
              credit: 0,
              ...(isIdrCurrency ? {
                originalCurrency: 'IDR',
                originalDebitIDR: createJournalPlatformTotal,
                originalCreditIDR: 0
              } : {})
            },
            {
              account: isCredit ? 'Utang Usaha' : cashAcc.name,
              accountCode: isCredit ? '2100' : cashAcc.code,
              debit: 0,
              credit: createJournalNTDCents,
              // Utang kartu dicatat dalam NT$, bukan Rupiah
              ...(isIdrCurrency && !isCard ? {
                originalCurrency: 'IDR',
                originalDebitIDR: 0,
                originalCreditIDR: createJournalPlatformTotal
              } : {})
            }
          ]
        };
        if (!billed) batch.set(journalRef, journalPayload);

        // Also update close reconciliation journal if adjusting closed partially PO (only for non-refund closures)
        if (editingPoId && existingPo && existingPo.isClosedPartially && existingPo.closePoOption !== 'refund') {
          const closeJournalQuery = query(collection(db, 'journalEntries'), where('refId', '==', poId), where('description', '==', 'Tutup Pesanan (Potongan/Selisih)'));
          const closeJournalSnapDocs = await getDocs(closeJournalQuery);
          let closeJournalSnap = { exists: () => false, data: () => null };
          let closeJournalRef = null;
          if (!closeJournalSnapDocs.empty) {
            closeJournalRef = closeJournalSnapDocs.docs[0].ref;
            closeJournalSnap = { exists: () => true, data: () => closeJournalSnapDocs.docs[0].data() };
          }

          const initialNTDTotal = existingPo.originalPurchasePriceNTD || existingPo.purchasePriceNTD || 0;
          const initialPlatformTotal = (selectedPlatform?.currency === 'IDR' ? (existingPo.originalPurchasePriceIDR || existingPo.purchasePriceIDR || 0) : (selectedPlatform?.currency === 'USD' ? (existingPo.originalPurchasePriceUSD || existingPo.purchasePriceUSD || 0) : 0)) || 0;

          const adjustmentNTDCents = Math.max(0, initialNTDTotal - netNTDTotalCents);
          const adjustmentPlatformTotal = Math.max(0, initialPlatformTotal - netPlatformCurTotal);

          if (closeJournalSnap.exists()) {
            const jData = closeJournalSnap.data();
            const updatedLines = jData.lines.map((line: any, index: number) => {
              const lineCopy = { ...line };
              if (index === 0) {
                lineCopy.debit = adjustmentNTDCents;
                lineCopy.credit = 0;
                if (isIdrCurrency) {
                  lineCopy.originalDebitIDR = adjustmentPlatformTotal;
                  lineCopy.originalCreditIDR = 0;
                }
              } else if (index === 1) {
                lineCopy.debit = 0;
                lineCopy.credit = adjustmentNTDCents;
                if (isIdrCurrency) {
                  lineCopy.originalDebitIDR = 0;
                  lineCopy.originalCreditIDR = adjustmentPlatformTotal;
                }
              }
              return lineCopy;
            });
            batch.update(closeJournalRef!, {
              lines: updatedLines,
              updatedAt: Timestamp.now()
            });
          } else {
            if (!closeJournalRef) {
              const newCloseId = await getNextJournalId(toLocalDateStr());
              closeJournalRef = doc(db, 'journalEntries', newCloseId);
            }
            const transitAcc = getInventoryInTransitAccount();
            const isCredit = poPaymentStatus === 'unpaid';

            let offsetAccountCode = '';
            let offsetAccountName = '';
            const poCloseOption = existingPo.closePoOption || 'refund';

            if (isCredit) {
              offsetAccountCode = '2100';
              offsetAccountName = 'Utang Usaha';
            } else {
              if (poCloseOption === 'refund') {
                offsetAccountCode = cashAcc.code;
                offsetAccountName = cashAcc.name;
              } else {
                offsetAccountCode = '5500';
                offsetAccountName = 'Beban Lain-lain';
              }
            }

            const closeJournalPayload: any = {
              id: closeJournalRef!.id,
              date: Timestamp.now(),
              description: `Tutup Sisa PO ${existingPo.purchaseCode} - Penyesuaian`,
              refType: 'System',
              refId: existingPo.purchaseCode,
              createdAt: Timestamp.now(),
              lines: [
                {
                  account: offsetAccountName,
                  accountCode: offsetAccountCode,
                  debit: adjustmentNTDCents,
                  credit: 0,
                  ...(isIdrCurrency && offsetAccountCode !== AUTO_ACCOUNTS.UTANG_KARTU.code ? {
                    originalCurrency: 'IDR',
                    originalDebitIDR: adjustmentPlatformTotal,
                    originalCreditIDR: 0
                  } : {})
                },
                {
                  account: transitAcc.name,
                  accountCode: transitAcc.code,
                  debit: 0,
                  credit: adjustmentNTDCents,
                  ...(isIdrCurrency ? {
                    originalCurrency: 'IDR',
                    originalDebitIDR: 0,
                    originalCreditIDR: adjustmentPlatformTotal
                  } : {})
                }
              ]
            };
            batch.set(closeJournalRef, closeJournalPayload);
          }
        }
      }

      if (!editingPoId) {
        poPayload.createdAt = Timestamp.now();
        poPayload.forwarderFeeNTD = 0;
        poPayload.status = 'pending';
        poPayload.receipts = [];
        poPayload.receiptLogs = [];
        batch.set(poRef, poPayload);
      } else {
        batch.update(poRef, poPayload);
      }

      // If editing and NOT a closed/adjusted PO, adjust inTransitStock first
      if (!existingPo?.isClosedPartially) {
        if (editingPoId && existingPo) {
          const oldItems = existingPo.items && existingPo.items.length > 0 ? existingPo.items : [{ bookId: existingPo.bookId, qty: existingPo.qty }];
          for (const item of oldItems) {
            const invSnap = await getDocs(query(collection(db, 'inventory'), where('bookId', '==', item.bookId)));
            if (!invSnap.empty) {
              const invRef = doc(db, 'inventory', item.bookId);
              const curData = invSnap.docs[0].data();
              batch.update(invRef, {
                inTransitStock: Math.max(0, (curData.inTransitStock || 0) - item.qty),
                lastUpdated: Timestamp.now()
              });
            }
          }
        }

        // Increment inTransitStock on dynamic books inventory catalog for the new / updated books
        for (const item of itemsPayload) {
          const invRef = doc(db, 'inventory', item.bookId);
          const invSnap = await getDocs(query(collection(db, 'inventory'), where('bookId', '==', item.bookId)));
          
          if (invSnap.empty) {
            batch.set(invRef, {
              bookId: item.bookId,
              initialStock: 0,
              totalPurchased: 0,
              totalDispatched: 0,
              endingStock: 0,
              readyStock: 0,
              shippedStock: 0,
              inTransitStock: item.qty,
              ordersPlaced: 1,
              ordersShipped: 0,
              movingAverageCost: 0,
              totalInventoryValue: 0,
              stockStatus: 'sold_out',
              lastUpdated: Timestamp.now()
            });
          } else {
            const curData = invSnap.docs[0].data();
            batch.update(invRef, {
              inTransitStock: (curData.inTransitStock || 0) + item.qty,
              ordersPlaced: editingPoId ? (curData.ordersPlaced || 0) : ((curData.ordersPlaced || 0) + 1),
              lastUpdated: Timestamp.now()
            });
          }
        }
      }

      await batch.commit();

      logUserActivity(user?.email || '', profile?.displayName || '', profile?.role || '', editingPoId ? 'UPDATE' : 'CREATE', 'PURCHASE_ORDER', poId, `PO ${sysPoCode} ${editingPoId ? 'diperbarui' : 'dibuat'}`);

      return poCode({ purchaseCode: sysPoCode });
    } catch (err: any) {
      failed('PO gagal disimpan', err);
      return null;
    } finally {
      savingPoRef.current = false;
    }
  };

  // Simpan penerimaan dari jendela Terima barang
  const handleProcessReceiveGoods = async (selectedPo: any, values: ReceiveValues): Promise<boolean> => {
    const receiveKodeEkspedisi = values.freight;
    const receiveNoteGlobal = values.note;
    const receiveDate = noteDate(values.date);
    const poItems = selectedPo.items && selectedPo.items.length > 0 ? selectedPo.items : [{
      bookId: selectedPo.bookId,
      bookName: selectedPo.bookName,
      qty: selectedPo.qty,
      qtyReceived: selectedPo.qtyReceived || 0,
      pricePlatformTotal: selectedPo.purchasePriceIDR || selectedPo.purchasePriceNTD / 100,
      priceNTDTotal: selectedPo.purchasePriceNTD,
      pricePerItem: selectedPo.pricePerUnitNTD
    }];
    // Buku yang sudah dibatalkan dilewati; yang tidak disebut di jendela (sudah lengkap) dihitung 0
    const receiveItemsState: Record<string, { qtyReceivedThisTime: string; isCancelled: boolean }> = {};
    poItems.forEach((it: any) => {
      receiveItemsState[it.bookId] = { qtyReceivedThisTime: String(values.counts.get(it.bookId) || 0), isCancelled: !!it.isCancelled };
    });

    if (receiveKodeEkspedisi && isFreightClosed(receiveKodeEkspedisi)) {
      setToast({ text: `Freight-In ${receiveKodeEkspedisi} sudah dijurnalkan, tidak bisa dipakai lagi.`, error: true });
      return false;
    }
    // Kunci yang sama dengan Scan terima: satu PO tidak boleh diterima dua kali bersamaan
    const inBatch = receiveBatchQueue.findPo(selectedPo.id);
    if (savingPoIdsRef.current.has(selectedPo.id) || (inBatch && inBatch.status !== 'saved')) {
      setToast({ text: `${poCode(selectedPo)} sedang disimpan lewat Scan terima. Tunggu sampai selesai.`, error: true });
      return false;
    }
    savingPoIdsRef.current.add(selectedPo.id);

    try {
      const batch = writeBatch(db);
      const currencyLabel = selectedPo.purchasePriceIDR ? 'IDR' : selectedPo.purchasePriceUSD ? 'USD' : 'NTD';

      let latestLogs: string[] = [...(selectedPo.receiptLogs || [])];
      let updatedItemsList = poItems.map((it: any) => ({ ...it }));

      let totalReceivedThisRunSum = 0;
      let hasPartialsRemaining = false;
      let allCancelled = true;
      let totalReceivedValueCents = 0;
      let totalReceivedValuePlat = 0;
      let bookDescriptions: string[] = [];

      for (let i = 0; i < updatedItemsList.length; i++) {
        const item = updatedItemsList[i];
        const stateRow = receiveItemsState[item.bookId] || { qtyReceivedThisTime: '0', isCancelled: false };

        if (stateRow.isCancelled) {
          continue;
        } else {
          allCancelled = false;
          const qtyRecNum = parseCommasToNumber(stateRow.qtyReceivedThisTime);
          if (qtyRecNum > 0) {
            totalReceivedThisRunSum += qtyRecNum;
            item.qtyReceived = (item.qtyReceived || 0) + qtyRecNum;

            const itemRecValNTDCents = Math.round(item.priceNTDTotal * (qtyRecNum / item.qty));
            totalReceivedValueCents += itemRecValNTDCents;
            totalReceivedValuePlat += currencyLabel === 'IDR' ? Math.round(item.pricePlatformTotal * (qtyRecNum / item.qty)) : 0;
            bookDescriptions.push(`${qtyRecNum} unit ${item.bookName}`);

            // Update inventory
            const invRef = doc(db, 'inventory', item.bookId);
            const invSnap = await getDocs(query(collection(db, 'inventory'), where('bookId', '==', item.bookId)));

            let prevEnding = 0;
            let prevReady = 0;
            let prevAvg = 0;
            let prevPurchased = 0;
            let prevTransit = 0;

            if (!invSnap.empty) {
              const cur = invSnap.docs[0].data();
              prevEnding = cur.endingStock || 0;
              prevReady = cur.readyStock || 0;
              prevAvg = cur.movingAverageCost || 0;
              prevPurchased = cur.totalPurchased || 0;
              prevTransit = cur.inTransitStock || 0;
            }

            const nextEnding = prevEnding + qtyRecNum;
            const nextReady = prevReady + qtyRecNum;
            const nextTransit = Math.max(0, prevTransit - qtyRecNum);

            // Landed Unit cost in cents
            const totalQtyOrdered = updatedItemsList.reduce((acc: number, it: any) => acc + (it.qty || 0), 0) || 1;
            const diskon_per_unit_cents = poDiscountPerUnitCents({ ...selectedPo, items: updatedItemsList }, item);
            const freight_per_unit_cents = ((selectedPo.forwarderFeeNTD || 0) * 100) / totalQtyOrdered;
            const unitLandedCents = item.pricePerItem - diskon_per_unit_cents + freight_per_unit_cents;

            // Recalculate moving average
            let nextAvgCost = unitLandedCents;
            if (prevEnding + qtyRecNum > 0) {
              const prevValDecimal = new Decimal(prevEnding).mul(prevAvg);
              const recValDecimal = new Decimal(qtyRecNum).mul(unitLandedCents);
              nextAvgCost = prevValDecimal.plus(recValDecimal).div(prevEnding + qtyRecNum).toNumber();
            }

            batch.set(invRef, {
              bookId: item.bookId,
              // initialStock & totalDispatched sengaja tidak ditulis: merge:true
              // mempertahankan nilai lama. Dulu di-set 0 di sini, sehingga stok awal
              // (dipakai rumus Stok Digudang) terhapus setiap kali barang diterima.
              totalPurchased: prevPurchased + qtyRecNum,
              endingStock: nextEnding,
              readyStock: nextReady,
              inTransitStock: nextTransit,
              movingAverageCost: nextAvgCost,
              totalInventoryValue: new Decimal(nextEnding).mul(nextAvgCost).toNumber(),
              stockStatus: nextEnding > 0 ? 'in_stock' : 'sold_out',
              lastUpdated: Timestamp.now()
            }, { merge: true });

            // Create ledger run
            const ledgerId = doc(collection(db, 'inventoryLedger')).id;
            batch.set(doc(db, 'inventoryLedger', ledgerId), {
              id: ledgerId,
              bookId: item.bookId,
              type: 'purchase_received',
              qtyDelta: qtyRecNum,
              unitCost: unitLandedCents,
              refCollection: 'purchaseOrders',
              refId: selectedPo.id,
              balanceAfter: nextEnding,
              movingAvgAfter: nextAvgCost,
              timestamp: Timestamp.now(),
              userId: user?.uid || 'anonymous'
            });

            // Write Cash flow outflow and Double entry of the received portion (only if PO is paid/cash)
            if (selectedPo.paymentStatus !== 'unpaid' && selectedPo.paymentStatus !== 'card') {
              const cfId = doc(collection(db, 'cashFlow')).id;
              const recValPlat = currencyLabel === 'IDR' ? Math.round(item.pricePlatformTotal * (qtyRecNum / item.qty)) : currencyLabel === 'USD' ? Math.round(item.pricePlatformTotal * (qtyRecNum / item.qty)) : Math.round((qtyRecNum * item.pricePerItem) / 100);

              batch.set(doc(db, 'cashFlow', cfId), {
                id: cfId,
                date: Timestamp.now(),
                ledger: currencyLabel === 'USD' ? 'NTD' : currencyLabel,
                direction: 'outflow',
                category: 'wholesale_purchase',
                amount: recValPlat,
                amountNTD: Math.round(qtyRecNum * item.pricePerItem), // sen
                fxRateUsed: selectedPo.exchangeRate,
                refType: 'purchase_order',
                refId: selectedPo.id,
                description: `Paid partial: received ${qtyRecNum} units of ${item.bookName}`,
                createdAt: Timestamp.now()
              });
            }

            // Log item run progress
            const remaining = Math.max(0, item.qty - item.qtyReceived);
            const freightSuffix = receiveKodeEkspedisi.trim() ? ` (Freight-In: ${receiveKodeEkspedisi.trim().toUpperCase()})` : '';
            if (remaining > 0) {
              latestLogs.push(`${receiveDate} ${item.bookName}: ${qtyRecNum} item kurang ${remaining}${freightSuffix}`);
              hasPartialsRemaining = true;
            } else {
              latestLogs.push(`${receiveDate} ${item.bookName}: ${qtyRecNum} item diterima${freightSuffix}`);
            }
          } else {
            // Did not receive anything this time for this book, check if it still has pending leftovers
            const rem = Math.max(0, item.qty - item.qtyReceived);
            if (rem > 0) {
              hasPartialsRemaining = true;
            }
          }
        }
      }

      // Overall status determination
      let overallStatus = 'pending';
      if (allCancelled) {
        overallStatus = 'cancelled';
      } else if (hasPartialsRemaining) {
        overallStatus = 'partial';
      } else {
        overallStatus = 'received';
      }

      const activeReceipts = [...(selectedPo.receipts || [])];
      if (totalReceivedThisRunSum > 0) {
        const itemsReceivedThisTime = updatedItemsList
          .map((it: any) => {
            const stateRow = receiveItemsState[it.bookId] || { qtyReceivedThisTime: '0', isCancelled: false };
            const qty = parseCommasToNumber(stateRow.qtyReceivedThisTime);
            return { bookId: it.bookId, bookName: it.bookName, qtyReceived: qty };
          })
          .filter(it => it.qtyReceived > 0);

        activeReceipts.push({
          receivedDate: Timestamp.now(),
          ...(values.date !== toLocalDateStr() ? { receivedOn: values.date } : {}),
          receivedQty: totalReceivedThisRunSum,
          notes: receiveKodeEkspedisi.trim() 
            ? `[Nomor Freight-In: ${receiveKodeEkspedisi.trim().toUpperCase()}] ${receiveNoteGlobal.trim() || 'Received batch partial run'}` 
            : (receiveNoteGlobal.trim() || 'Received batch partial run'),
          receivedBy: user?.uid || 'anonymous',
          ...(receiveKodeEkspedisi.trim() ? { kodeEkspedisi: receiveKodeEkspedisi.trim().toUpperCase() } : {}),
          items: itemsReceivedThisTime
        });
      }

      const eventId = doc(collection(db, 'purchaseOrders', selectedPo.id, 'receiptEvents')).id;
      let receiptEventData = null;
      if (totalReceivedThisRunSum > 0) {
        receiptEventData = await prepareReceiptEventData(
          db,
          selectedPo,
          receiveKodeEkspedisi.trim() ? receiveKodeEkspedisi.trim().toUpperCase() : undefined,
          totalReceivedThisRunSum,
          overallStatus
        );
      }

      if (totalReceivedThisRunSum > 0 && receiptEventData) {
        const itemsReceivedThisTime = updatedItemsList
          .map((it: any) => {
            const stateRow = receiveItemsState[it.bookId] || { qtyReceivedThisTime: '0', isCancelled: false };
            const qty = parseCommasToNumber(stateRow.qtyReceivedThisTime);
            return { bookId: it.bookId, bookName: it.bookName, qtyReceived: qty };
          })
          .filter(it => it.qtyReceived > 0);

        writeReceiptEventAndJournal(
          batch,
          selectedPo,
          eventId,
          receiptEventData,
          totalReceivedThisRunSum,
          itemsReceivedThisTime,
          receiveKodeEkspedisi.trim() ? receiveKodeEkspedisi.trim().toUpperCase() : undefined,
          overallStatus,
          user?.email || user?.uid || 'anonymous'
        );
      }

      const poUpdatePayload: any = {
        status: overallStatus,
        items: updatedItemsList,
        receipts: activeReceipts,
        receiptLogs: latestLogs,
        updatedAt: Timestamp.now()
      };
      if (receiveKodeEkspedisi.trim()) {
        poUpdatePayload.kodeEkspedisi = receiveKodeEkspedisi.trim().toUpperCase();
      }

      batch.update(doc(db, 'purchaseOrders', selectedPo.id), poUpdatePayload);

      await batch.commit();

      setPoWindow(null);
      setToast({ text: overallStatus === 'received' ? `${totalReceivedThisRunSum} buku masuk stok. ${poCode(selectedPo)} selesai.` : `${totalReceivedThisRunSum} buku masuk stok. ${poLeft(selectedPo) - totalReceivedThisRunSum} lagi masih ditunggu.` });
      return true;
    } catch (err: any) {
      failed('Penerimaan gagal disimpan', err);
      return false;
    } finally {
      savingPoIdsRef.current.delete(selectedPo.id);
    }
  };

  /** Catatan otomatis di PO yang ditutup: apa yang datang dan apa yang batal */
  const closeNote = (po: any): string => {
    const items = po.items && po.items.length > 0 ? po.items : [{
      bookId: po.bookId,
      bookName: po.bookName,
      qty: po.qty,
      qtyReceived: po.qtyReceived || 0
    }];
    if (items.length === 1) {
      const it = items[0];
      const rec = it.qtyReceived || 0;
      const cancelled = (it.qty || 1) - rec;
      return `${it.bookName} Diterima ${rec}, Sisanya ${cancelled} dibatalkan`;
    } else {
      const parts: string[] = [];
      items.forEach((it: any) => {
        const rec = it.qtyReceived || 0;
        const cancelled = (it.qty || 1) - rec;
        if (rec > 0) {
          parts.push(`${it.bookName} Diterima ${rec}`);
        }
        if (cancelled > 0) {
          parts.push(`${it.bookName} sebanyak ${cancelled} dibatalkan`);
        }
      });
      return parts.join(", ");
    }
  };

  // Refund-specific partial closure logic with exact journals & cashFlow adjustments
  const handleConfirmRefundClosePo = async (po: any, refundAmount: string, refundDate: string, closePoNote: string) => {
    const batch = writeBatch(db);
    
    const currencyLabel = po.purchasePriceIDR ? 'IDR' : po.purchasePriceUSD ? 'USD' : 'NTD';
    const isIdrCurrency = currencyLabel === 'IDR';
    
    let poItems = po.items && po.items.length > 0 ? po.items : [{
      bookId: po.bookId,
      bookName: po.bookName,
      qty: po.qty,
      qtyReceived: po.qtyReceived || 0,
      pricePlatformTotal: po.purchasePriceIDR || po.purchasePriceUSD || po.purchasePriceNTD / 100,
      priceNTDTotal: po.purchasePriceNTD,
      pricePerItem: po.pricePerUnitNTD,
      isCancelled: po.isCancelled || false
    }];

    const getIDREquivalentLocal = (ntdCents: number, currentPo: any) => {
      const ntdValue = ntdCents / 100;
      const rate = currentPo.exchangeRate || FALLBACK_NTD_PER_IDR;
      if (rate > 0) {
        return Math.round(ntdValue / rate);
      }
      return Math.round(ntdValue / FALLBACK_NTD_PER_IDR);
    };

    const totalSubtotalNTD = poItems.reduce((acc: number, item: any) => acc + (item.priceNTDTotal || 0), 0) || 1;
    const totalSubtotalPlatform = poItems.reduce((acc: number, item: any) => acc + (item.pricePlatformTotal || 0), 0) || 1;
    const discountPlatform = currencyLabel === 'IDR' ? getIDREquivalentLocal(po.discount || 0, po) : (currencyLabel === 'USD' ? ((po.discount || 0) / 100 / (po.exchangeRate || FALLBACK_NTD_PER_USD)) : ((po.discount || 0) / 100));

    let totalCancelledCents = 0;
    let aggregateQtyReceived = 0;
    let totalCancelledPlat = 0;

    let updatedItemsList = poItems.map((it: any) => {
      const itemCopy = { ...it };
      const rec = itemCopy.qtyReceived || 0;
      const cancelledQty = itemCopy.qty - rec;
      
      const itemDiscountNTD = (po.discount || 0) * ((it.priceNTDTotal || 0) / totalSubtotalNTD);
      const netItemPriceNTDTotal = (it.priceNTDTotal || 0) - itemDiscountNTD; // cents
      const itemNetValCents = (netItemPriceNTDTotal / it.qty) * cancelledQty;

      const itemDiscountPlat = discountPlatform * ((it.pricePlatformTotal || 0) / totalSubtotalPlatform);
      const netItemPricePlat = (it.pricePlatformTotal || 0) - itemDiscountPlat;
      const itemNetValPlat = (netItemPricePlat / it.qty) * cancelledQty;

      totalCancelledCents += itemNetValCents;
      aggregateQtyReceived += rec;

      if (cancelledQty > 0) {
        totalCancelledPlat += itemNetValPlat;

        if (rec === 0) {
          itemCopy.isCancelled = true;
          itemCopy.cancelledQty = cancelledQty;
        } else {
          itemCopy.qty = rec;
          itemCopy.cancelledQty = cancelledQty;
        }
      }
      return itemCopy;
    });

    const totalCancelledNTD = totalCancelledCents / 100;

    // Parse user inputs
    const numRefundAmount = parseFloat(cleanCommas(refundAmount)) || 0;
    const numRefundRate = poRate(po);
    const calculatedNTD = numRefundAmount * numRefundRate;
    if (numRefundRate <= 0 || !/^\d{4}\/\d{2}\/\d{2}$/.test(refundDate)) {
      throw new Error('Kurs atau tanggal refund belum terisi.');
    }

    // Decrease transitStock in inventory
    for (const originalItem of poItems) {
      const rec = originalItem.qtyReceived || 0;
      const cancelledQty = originalItem.qty - rec;

      if (cancelledQty > 0) {
        const invSnap = await getDocs(query(collection(db, 'inventory'), where('bookId', '==', originalItem.bookId)));
        if (!invSnap.empty) {
          const curData = invSnap.docs[0].data();
          const invRef = doc(db, 'inventory', originalItem.bookId);
          batch.update(invRef, {
            inTransitStock: Math.max(0, (curData.inTransitStock || 0) - cancelledQty),
            lastUpdated: Timestamp.now()
          });
        }
      }
    }

    // Accounts
    const transitAcc = getInventoryInTransitAccount();
    // PO kartu kredit: uangnya kembali ke kartu, jadi utang kartunya yang berkurang dan kas tidak berubah
    const toCard = po.paymentStatus === 'card';
    const cashAcc = toCard ? AUTO_ACCOUNTS.UTANG_KARTU : getCashAccount(isIdrCurrency ? 'IDR' : 'NTD');
    await ensureAutoAccountExists(cashAcc);
    await ensureAutoAccountExists(transitAcc);

    // Parse custom Date
    const dateParts = refundDate.split('/');
    const parsedDate = new Date(
      parseInt(dateParts[0], 10),
      parseInt(dateParts[1], 10) - 1,
      parseInt(dateParts[2], 10),
      12,
      0,
      0
    );
    const timestampDate = Timestamp.fromDate(parsedDate);

    // 1. JURNAL 1 - Refund Barang (always created, value = Total Harga Buku dari Inventory in Transit in NT$)
    const dateStr = toLocalDateStr(parsedDate);
    const journal1Id = await getNextJournalId(dateStr);
    const journal1Ref = doc(db, 'journalEntries', journal1Id);
    const journal1Payload = {
      id: journal1Id,
      date: timestampDate,
      description: `PO #${po.purchaseCode} Refund Barang`,
      refType: 'System',
      refId: po.purchaseCode,
      createdAt: Timestamp.now(),
      lines: [
        {
          account: cashAcc.name,
          accountCode: cashAcc.code,
          debit: Math.round(totalCancelledNTD * 100),
          credit: 0,
          ...(isIdrCurrency && !toCard ? {
            originalCurrency: 'IDR',
            originalDebitIDR: Math.round(totalCancelledPlat),
            originalCreditIDR: 0
          } : {})
        },
        {
          account: transitAcc.name,
          accountCode: transitAcc.code,
          debit: 0,
          credit: Math.round(totalCancelledNTD * 100),
          ...(isIdrCurrency ? {
            originalCurrency: 'IDR',
            originalDebitIDR: 0,
            originalCreditIDR: Math.round(totalCancelledPlat)
          } : {})
        }
      ]
    };
    batch.set(journal1Ref, journal1Payload);

    // 2. JURNAL 2 - Selisih
    const selisihNTD = calculatedNTD - totalCancelledNTD;
    const selisihCents = Math.round(selisihNTD * 100);

    if (selisihCents !== 0) {
      const dateStr2 = toLocalDateStr(parsedDate);
      const journal2Id = await getNextJournalId(dateStr2);
      const journal2Ref = doc(db, 'journalEntries', journal2Id);
      
      let lines = [];
      if (selisihCents > 0) {
        // Untung: Debit Cash, Kredit Pendapatan Lain-lain
        await ensureAutoAccountExists({ code: '4104', name: 'Pendapatan Lain-lain', type: 'Revenue', subType: 'Pendapatan Non-Operasional' });
        lines = [
          {
            account: cashAcc.name,
            accountCode: cashAcc.code,
            debit: selisihCents,
            credit: 0,
            ...(isIdrCurrency && !toCard ? {
              originalCurrency: 'IDR',
              originalDebitIDR: Math.round(selisihCents / 100 / numRefundRate),
              originalCreditIDR: 0
            } : {})
          },
          {
            account: 'Pendapatan Lain-lain',
            accountCode: '4104',
            debit: 0,
            credit: selisihCents,
            ...(isIdrCurrency ? {
              originalCurrency: 'IDR',
              originalDebitIDR: 0,
              originalCreditIDR: Math.round(selisihCents / 100 / numRefundRate)
            } : {})
          }
        ];
      } else {
        // Rugi: Debit Beban Lain-lain, Kredit Cash
        const absSelisihCents = Math.abs(selisihCents);
        await ensureAutoAccountExists({ code: '5500', name: 'Beban Lain-lain', type: 'Expenses', subType: 'Biaya Umum dan Administrasi' });
        lines = [
          {
            account: 'Beban Lain-lain',
            accountCode: '5500',
            debit: absSelisihCents,
            credit: 0,
            ...(isIdrCurrency ? {
              originalCurrency: 'IDR',
              originalDebitIDR: Math.round(absSelisihCents / 100 / numRefundRate),
              originalCreditIDR: 0
            } : {})
          },
          {
            account: cashAcc.name,
            accountCode: cashAcc.code,
            debit: 0,
            credit: absSelisihCents,
            ...(isIdrCurrency && !toCard ? {
              originalCurrency: 'IDR',
              originalDebitIDR: 0,
              originalCreditIDR: Math.round(absSelisihCents / 100 / numRefundRate)
            } : {})
          }
        ];
      }

      const journal2Payload = {
        id: journal2Id,
        date: timestampDate,
        description: selisihCents > 0 
          ? `PO #${po.purchaseCode} Keuntungan Selisih Refund PO` 
          : `PO #${po.purchaseCode} Kerugian Selisih Refund PO`,
        refType: 'System',
        refId: po.purchaseCode,
        createdAt: Timestamp.now(),
        lines: lines
      };
      batch.set(journal2Ref, journal2Payload);
    }

    // Delete any old close single journal if it exists
    batch.delete(doc(db, 'journalEntries', `JU-PO-${po.id}-close`));

    // 3. CASH FLOW RECORD
    const refundCashFlowId = doc(collection(db, 'cashFlow')).id;
    if (!toCard) batch.set(doc(db, 'cashFlow', refundCashFlowId), {
      id: refundCashFlowId,
      date: timestampDate,
      ledger: currencyLabel === 'USD' ? 'NTD' : currencyLabel,
      direction: 'inflow',
      category: 'wholesale_purchase_cancellation_refund',
      amount: numRefundAmount,
      amountNTD: Math.round(calculatedNTD * 100), // sen
      fxRateUsed: numRefundRate,
      refType: 'purchase_order',
      refId: po.id,
      description: `Refund sisa PO ${po.purchaseCode} - ${po.bookName || 'Multiple books'}`,
      createdAt: Timestamp.now()
    });

    // 4. UPDATE PO DOCUMENT
    const activeReceipts = [...(po.receipts || [])];
    activeReceipts.push({
      receivedDate: timestampDate,
      receivedQty: 0,
      notes: closePoNote.trim() || 'Pembatalan sisa barang dikonfirmasi',
      receivedBy: user?.uid || 'anonymous'
    });

    let latestLogs = [...(po.receiptLogs || [])];
    latestLogs.push(`${refundDate} Sisa pesanan ditutup & dibatalkan via Refund: ${closePoNote.trim()}`);

    const hasNoItemsArray = !po.items || po.items.length === 0;
    const updateData: any = {
      status: 'received',
      isClosedPartially: true,
      closePoOption: 'refund',
      receipts: activeReceipts,
      receiptLogs: latestLogs,
      updatedAt: Timestamp.now(),
      originalItems: poItems,
      originalPurchasePriceNTD: po.purchasePriceNTD,
      originalPurchasePriceIDR: po.purchasePriceIDR || 0,
      originalPurchasePriceUSD: po.purchasePriceUSD || 0,
      originalQty: po.qty,
    };

    if (hasNoItemsArray) {
      const rec = po.qtyReceived || 0;
      updateData.qty = rec;
      if (rec === 0) {
        updateData.isCancelled = true;
      }
    } else {
      updateData.items = updatedItemsList;
      updateData.qty = aggregateQtyReceived;
    }

    batch.update(doc(db, 'purchaseOrders', po.id), updateData);

    await batch.commit();
  };

  // New feature: Tutup Sisa PO (Partial Closure & Reconciliation)
  const handleConfirmClosePo = async (po: any, values: CloseValues): Promise<boolean> => {
    if (savingPoIdsRef.current.has(po.id) || receiveBatchQueue.findPo(po.id)?.status === 'waiting' || receiveBatchQueue.findPo(po.id)?.status === 'saving') {
      setToast({ text: `${poCode(po)} sedang disimpan. Tunggu sampai selesai.`, error: true });
      return false;
    }
    savingPoIdsRef.current.add(po.id);
    const closePoOption = values.way;
    const closePoNote = [closeNote(po), values.note].filter(Boolean).join('. ');
    const done = (text: string) => { setPoWindow(null); setToast({ text }); return true; };
    try {
      if (po.paymentStatus !== 'unpaid' && closePoOption === 'refund') {
        await handleConfirmRefundClosePo(po, values.amount, values.date.replace(/-/g, '/'), closePoNote);
        return done(po.paymentStatus === 'card' ? `Refund ${poCode(po)} tercatat, utang kartunya berkurang` : `Refund ${poCode(po)} tercatat`);
      }
      const batch = writeBatch(db);
      
      const currencyLabel = po.purchasePriceIDR ? 'IDR' : po.purchasePriceUSD ? 'USD' : 'NTD';
      
      let poItems = po.items && po.items.length > 0 ? po.items : [{
        bookId: po.bookId,
        bookName: po.bookName,
        qty: po.qty,
        qtyReceived: po.qtyReceived || 0,
        pricePlatformTotal: po.purchasePriceIDR || po.purchasePriceUSD || po.purchasePriceNTD / 100,
        priceNTDTotal: po.purchasePriceNTD,
        pricePerItem: po.pricePerUnitNTD,
        isCancelled: po.isCancelled || false
      }];

      let totalCancelledCents = 0;
      let aggregateQtyReceived = 0;

      let updatedItemsList = poItems.map((it: any) => {
        const itemCopy = { ...it };
        const rec = itemCopy.qtyReceived || 0;
        const cancelledQty = itemCopy.qty - rec;
        
        totalCancelledCents += cancelledQty * (itemCopy.pricePerItem || 0);
        aggregateQtyReceived += rec;

        if (cancelledQty > 0) {
          if (rec === 0) {
            // Entirely cancelled item
            itemCopy.isCancelled = true;
            itemCopy.cancelledQty = cancelledQty;
          } else {
            // Partially received
            itemCopy.qty = rec;
            itemCopy.cancelledQty = cancelledQty;
          }
        }
        return itemCopy;
      });

      // Write inventory changes & decrease transitStock for cancelled items
      for (const originalItem of poItems) {
        const rec = originalItem.qtyReceived || 0;
        const cancelledQty = originalItem.qty - rec;

        if (cancelledQty > 0) {
          // Adjust inTransitStock in inventory
          const invSnap = await getDocs(query(collection(db, 'inventory'), where('bookId', '==', originalItem.bookId)));
          if (!invSnap.empty) {
            const curData = invSnap.docs[0].data();
            const invRef = doc(db, 'inventory', originalItem.bookId);
            batch.update(invRef, {
              inTransitStock: Math.max(0, (curData.inTransitStock || 0) - cancelledQty),
              lastUpdated: Timestamp.now()
            });
          }
        }
      }

      // Generate Auto-Journal for "Tutup Sisa PO"
      // removed unused tgl
      const dateStr = toLocalDateStr();
      const journalId = await getNextJournalId(dateStr);
      const journalRef = doc(db, 'journalEntries', journalId);

      const transitAcc = getInventoryInTransitAccount();
      const isIdrCurrency = currencyLabel === 'IDR';
      const isCredit = po.paymentStatus === 'unpaid';

      // Determine offset account and description based on Close PO Options
      let offsetAccountCode = '';
      let offsetAccountName = '';
      
      if (isCredit) {
        // Unpaid PO always cancels Utang Usaha (Debit Utang Usaha / Kredit Transit)
        offsetAccountCode = '2100';
        offsetAccountName = 'Utang Usaha';
        await ensureAutoAccountExists({ code: '2100', name: 'Utang Usaha', type: 'Liabilities', subType: 'Kewajiban Lancar' });
      } else {
        // Uang tidak kembali: rugi (Debit Beban Lain-lain / Kredit Transit). Refund ditangani di atas.
        offsetAccountCode = '5500';
        offsetAccountName = 'Beban Lain-lain';
        await ensureAutoAccountExists({ code: '5500', name: 'Beban Lain-lain', type: 'Expenses', subType: 'Biaya Umum dan Administrasi' });
      }

      const journalPayload: any = {
        id: journalId,
        date: Timestamp.now(),
        description: `Tutup Sisa PO ${po.purchaseCode} - ${isCredit ? 'Batal Utang' : 'Write-Off Selisih'}`,
        refType: 'System',
        refId: po.purchaseCode,
        createdAt: Timestamp.now(),
        lines: [
          {
            account: offsetAccountName,
            accountCode: offsetAccountCode,
            debit: totalCancelledCents,
            credit: 0,
            ...(isIdrCurrency ? {
              originalCurrency: 'IDR',
              originalDebitIDR: po.exchangeRate > 0 ? Math.round(totalCancelledCents / 100 / po.exchangeRate * 100) / 100 : 0,
              originalCreditIDR: 0
            } : {})
          },
          {
            account: transitAcc.name,
            accountCode: transitAcc.code,
            debit: 0,
            credit: totalCancelledCents,
            ...(isIdrCurrency ? {
              originalCurrency: 'IDR',
              originalDebitIDR: 0,
              originalCreditIDR: po.exchangeRate > 0 ? Math.round(totalCancelledCents / 100 / po.exchangeRate * 100) / 100 : 0
            } : {})
          }
        ]
      };
      batch.set(journalRef, journalPayload);

      // Append receipt log
      const activeReceipts = [...(po.receipts || [])];
      activeReceipts.push({
        receivedDate: Timestamp.now(),
        receivedQty: 0,
        notes: closePoNote.trim() || 'Pembatalan sisa barang dikonfirmasi',
        receivedBy: user?.uid || 'anonymous'
      });

      let latestLogs = [...(po.receiptLogs || [])];
      latestLogs.push(`${formatDate(new Date())} Sisa pesanan ditutup & dibatalkan: ${closePoNote.trim()}`);

      // Handle root-level single item PO updates if items array was empty
      const hasNoItemsArray = !po.items || po.items.length === 0;
      const updateData: any = {
        status: 'received', // Diterima
        isClosedPartially: true, // partial closure indicator
        adjustmentStatus: 'draft', // set initial adjustment status as draft
        closePoOption: closePoOption, // save the reconciliation option chosen
        receipts: activeReceipts,
        receiptLogs: latestLogs,
        updatedAt: Timestamp.now(),
        // Store original values before adjustment
        originalItems: poItems,
        originalPurchasePriceNTD: po.purchasePriceNTD,
        originalPurchasePriceIDR: po.purchasePriceIDR || 0,
        originalPurchasePriceUSD: po.purchasePriceUSD || 0,
        originalQty: po.qty,
      };

      if (hasNoItemsArray) {
        const rec = po.qtyReceived || 0;
        updateData.qty = rec;
        if (rec === 0) {
          updateData.isCancelled = true;
        }
      } else {
        updateData.items = updatedItemsList;
        // Keep po.qty updated as well
        updateData.qty = aggregateQtyReceived;
      }

      batch.update(doc(db, 'purchaseOrders', po.id), updateData);

      await batch.commit();
      return done(isCredit ? `Sisa ${poCode(po)} dibatalkan, utangnya berkurang` : `${poCode(po)} ditutup, kerugiannya tercatat`);
    } catch (err: any) {
      failed('PO gagal ditutup', err);
      return false;
    } finally {
      savingPoIdsRef.current.delete(po.id);
    }
  };


  /** Hapus PO beserta jurnalnya */
  const handleDeletePurchase = async (po: any) => {
    const poId: string = po.id;
    // Delete from Firestore via Batch to include auto-journals
    const batch = writeBatch(db);
    batch.delete(doc(db, 'purchaseOrders', poId));
    batch.delete(doc(db, 'journalEntries', `JU-PO-${poId}-create`));
    batch.delete(doc(db, 'journalEntries', `JU-PO-${poId}-rec-freight`));
    batch.delete(doc(db, 'journalEntries', `JU-PO-${poId}-rec-capitalize`));
    batch.delete(doc(db, 'journalEntries', `JU-PO-${poId}-rec-capitalize-mig`));
    
    // Kode di layar bisa hasil nomor ulang sanitizePurchaseOrders; jurnal lama memakai kode yang tersimpan
    // di database. Cari dengan keduanya, kalau tidak jurnal "Pemesanan Barang" tertinggal setelah PO dihapus.
    const storedSnap = await getDoc(doc(db, 'purchaseOrders', poId));
    const codes = [...new Set([po.purchaseCode, storedSnap.exists() ? storedSnap.data().purchaseCode : null].filter(Boolean))];
    const snaps = await Promise.all([
      getDocs(query(collection(db, 'journalEntries'), where('refId', '==', poId))),
      getDocs(query(collection(db, 'journalEntries'), where('sourceId', '==', poId))),
      ...codes.map(code => getDocs(query(collection(db, 'journalEntries'), where('refId', '==', code)))),
    ]);
    const toDelete = new Map<string, any>();
    // Jurnal yang tertaut ke dokumen PO lain (sourceId berbeda) tidak ikut terhapus walaupun kodenya sama
    snaps.forEach(snap => snap.forEach(d => {
      const src = d.data().sourceId;
      if (src && src !== poId) return;
      assertNotBilled(d.data());
      toDelete.set(d.id, d.ref);
    }));
    toDelete.forEach(ref => batch.delete(ref));

    const receiptEventsSnap = await getDocs(collection(db, 'purchaseOrders', poId, 'receiptEvents'));
    receiptEventsSnap.forEach(d => {
      batch.delete(d.ref);
      batch.delete(doc(db, 'journalEntries', `JU-PO-${poId}-rec-capitalize-${d.id}`));
    });
    await batch.commit();

    logUserActivity(user?.email || '', profile?.displayName || '', profile?.role || '', 'DELETE', 'PURCHASE_ORDER', poId, `PO ${po.purchaseCode} dihapus`, { code: poCode(po), sensitive: true });

    setToast({ text: `${poCode(po)} dihapus` });
  };

  /** Tanda kirim, sampai, dan resi */
  const markPos = async (changes: PoChange[]) => {
    const batch = writeBatch(db);
    changes.forEach(({ id, update }) => batch.update(doc(db, 'purchaseOrders', id), { ...update, updatedAt: Timestamp.now() }));
    await batch.commit();
  };
  const handleFixPrice = async (line: PoLine) => {
    const taskId = `task_price_${line.bookId}_${Date.now()}`;
    try {
      await setDoc(doc(db, 'dashboardTasks', taskId), {
        id: taskId,
        t: `Perlu Perbaikan Harga: ${line.bookName}`,
        due: 'today',
        done: false,
        createdAt: Timestamp.now()
      });
      setToast({ text: `${line.bookName} dicatat di tugas Dashboard` });
    } catch (err) {
      failed('Tugas gagal dicatat', err);
    }
  };

  // ===== Tampilan =====
  const openWindow = (key: 'edit' | 'receive' | 'close', po: any) => {
    const inBatch = receiveBatchQueue.findPo(po.id);
    if (inBatch && inBatch.status !== 'saved') return setToast({ text: `${poLabel(po)} sedang disimpan lewat Scan terima.`, error: true });
    setPoWindow({ key: key === 'edit' ? 'form' : key, po });
  };
  // Data PO di jendela mengikuti database; kalau PO-nya dihapus dari tempat lain, jendelanya tetap memakai yang terakhir
  const windowPo = poWindow?.po && (purchaseOrders.find(p => p.id === poWindow.po.id) || poWindow.po);
  const shopPlatforms = visibleItems(platforms);
  const tools = [
    ...(hasPerm('purchases.import') ? [{ label: 'Import Excel atau CSV', run: () => { setCsvValidationResult(null); setIsCsvUploadOpen(true); } }] : []),
    ...(isStaffValue && setTab ? [{ label: 'Atur platform belanja', run: () => { settingsNav.open = 'belanja'; setTab('settings'); } }] : []),
  ];
  const savingItems = receiveBatches.filter(b => b.status === 'waiting' || b.status === 'running').flatMap(b => b.items);
  const savingLeft = savingItems.filter(it => it.status === 'waiting' || it.status === 'saving').length;
  const freightLink = setTab && hasPerm('freight-in') ? () => setTab('freight-in') : undefined;
  const windowOpen = !!poWindow || isBulkReceiveScanOpen || isCsvUploadOpen;
  const scanMessage = scanErrorToast ? { kind: 'bad' as const, text: scanErrorToast } : scanWarnToast ? { kind: 'bad' as const, text: scanWarnToast }
    : scanSuccessToast ? { kind: 'ok' as const, text: scanSuccessToast } : null;
  const setScannedQty = (entryId: string, bookId: string, value: string) => setScannedPos(prev => prev.map(old => old.id === entryId
    ? { ...old, receiveItemsState: { ...old.receiveItemsState, [bookId]: { ...(old.receiveItemsState?.[bookId] || { isCancelled: false }), qtyReceivedThisTime: value } } }
    : old));
  const removeScanned = (id: string) => {
    setScannedPos(prev => prev.filter(item => item.id !== id));
    if (expandedScannedPoId === id) setExpandedScannedPoId(null);
    clearScanMessage();
  };
  const closeScan = async () => {
    await handleStopBulkReceiveScan();
    setIsBulkReceiveScanOpen(false);
  };

  return (
    <>
      <PurchaseScreen
        purchaseOrders={purchaseOrders}
        cardBills={cardBills}
        loading={loading}
        mobile={isMobileScreen}
        platforms={platforms}
        coverOf={coverOf}
        waiting={needs.waiting}
        can={can}
        canViewAmount={canViewAmount}
        initialQuery={initialQuery}
        tools={tools}
        saving={savingLeft ? `Menyimpan ${savingItems.length} paket, ${savingLeft} lagi.` : ''}
        windowOpen={windowOpen}
        onNew={() => setPoWindow({ key: 'form', po: null })}
        onScan={() => setIsBulkReceiveScanOpen(true)}
        onFreight={freightLink}
        onWindow={openWindow}
        onMark={markPos}
        onRevert={handleRevertPOStatus}
        onRemove={handleDeletePurchase}
        setToast={setToast}
      />

      {poWindow?.key === 'form' && (
        <PurchaseForm
          key={poWindow.po?.id || 'baru'}
          editing={poWindow.po && windowPo}
          cardBills={cardBills}
          editingDate={poWindow.po ? toLocalDateStr(new Date(boughtMs(poWindow.po) || Date.now())) : ''}
          today={toLocalDateStr()}
          platforms={platforms}
          defaultPlatform={(shopPlatforms.find(p => p.name.includes('Shopee Indonesia') && p.currency === 'IDR') || shopPlatforms[0])?.id || ''}
          books={books}
          tiers={pricingTiers}
          purchaseOrders={purchaseOrders}
          needs={needs}
          stockOf={stockOf}
          startLines={poWindow.po ? undefined : buyLines}
          onSave={handleSavePurchaseOrder}
          onSaved={(text) => setToast({ text })}
          onFixPrice={handleFixPrice}
          onClose={() => { setBuyLines(undefined); setPoWindow(null); }}
        />
      )}
      {poWindow?.key === 'receive' && (
        <ReceiveWindow
          po={windowPo}
          platform={platformOf(windowPo)}
          coverOf={coverOf}
          freights={freightOptions}
          readyNames={readyNames}
          onSave={(values) => handleProcessReceiveGoods(windowPo, values)}
          onClose={() => setPoWindow(null)}
        />
      )}
      {poWindow?.key === 'close' && (
        <CloseWindow
          po={windowPo}
          platform={platformOf(windowPo)}
          coverOf={coverOf}
          canViewAmount={canViewAmount}
          onSave={(values) => handleConfirmClosePo(windowPo, values)}
          onClose={() => setPoWindow(null)}
        />
      )}

      {/* CSV Upload / Import Modal */}
      {isCsvUploadOpen && (
        <div 
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setIsCsvUploadOpen(false);
            }
          }}
          className={getModalOverlayClass(sidebarHidden, 'z-50')}
        >
          <div className="bg-white/95 dark:bg-neutral-900/95 rounded-3xl border border-neutral-200/50 dark:border-neutral-800 shadow-2xl w-[92%] max-w-lg overflow-hidden backdrop-blur-md my-auto">
            <div className="p-5 border-b border-blue-100/50 dark:border-neutral-800 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-indigo-50 dark:bg-indigo-950/50 flex items-center justify-center text-indigo-600 dark:text-indigo-400">
                  <FileSpreadsheet className="h-4.5 w-4.5" />
                </div>
                <div>
                  <h3 className="text-sm font-black text-neutral-800 dark:text-neutral-100 uppercase tracking-wider">
                    Import Purchase Order (Excel / CSV)
                  </h3>
                  <p className="text-[10px] text-neutral-500 dark:text-neutral-450 font-semibold font-text">
                    Unggah file Excel (.xlsx, .xls) atau CSV (.csv) untuk membuat PO & item secara otomatis
                  </p>
                </div>
              </div>
              <button 
                onClick={() => setIsCsvUploadOpen(false)}
                className="p-1.5 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-400 hover:text-neutral-600 rounded-lg cursor-pointer transition"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-6 space-y-5 font-text max-h-[80vh] overflow-y-auto">
              {/* Download Template Section */}
              <div className="flex items-center justify-between p-3.5 bg-neutral-50 dark:bg-neutral-950 border border-neutral-150 dark:border-neutral-800 rounded-2xl">
                <div className="space-y-0.5">
                  <p className="text-[11px] font-bold text-neutral-700 dark:text-neutral-200">Belum punya format Excel / CSV?</p>
                  <p className="text-[10px] text-neutral-500 font-medium">Download template yang kompatibel dengan daftar platform terbaru.</p>
                </div>
                <button
                  onClick={downloadImportTemplate}
                  className="px-3 py-2 bg-white dark:bg-neutral-900 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-300 border border-neutral-200 dark:border-neutral-850 rounded-xl text-[11px] font-bold flex items-center gap-1.5 transition active:scale-97 cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  Template
                </button>
              </div>

              {/* File Selector */}
              <div className="space-y-2">
                <label className="block text-[11px] font-bold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">
                  Pilih File Excel / CSV *
                </label>
                <input ref={fileInputRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={handleImportFile} />
                <div 
                  onClick={() => {
                    fileInputRef.current?.click();
                  }}
                  onDragEnter={handleDrag}
                  onDragOver={handleDrag}
                  onDragLeave={handleDrag}
                  onDrop={handleDrop}
                  className={`border-2 border-dashed rounded-3xl p-6 text-center cursor-pointer transition ${
                    dragActive 
                      ? 'border-[#6B1F3D] dark:border-indigo-400 bg-neutral-100/50 dark:bg-neutral-900/50 scale-[1.01]' 
                      : 'border-neutral-200 hover:border-[#6B1F3D] dark:border-neutral-800 dark:hover:border-indigo-400 bg-neutral-50/20 dark:bg-neutral-950/20 hover:bg-neutral-50/50 dark:hover:bg-neutral-900/10'
                  }`}
                >
                  <div className="flex flex-col items-center gap-2">
                    <div className={`w-10 h-10 rounded-full flex items-center justify-center transition-colors ${
                      dragActive ? 'bg-[#6B1F3D]/10 text-[#6B1F3D] dark:text-indigo-400' : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-500'
                    }`}>
                      {isImporting ? (
                        <Loader2 className="h-5 w-5 animate-spin text-indigo-500" />
                      ) : (
                        <Upload className="h-5 w-5" />
                      )}
                    </div>
                    <p className="text-xs font-bold text-neutral-700 dark:text-neutral-300">
                      {isImporting ? "Sedang Mengimpor..." : (dragActive ? "Lepaskan file untuk mengunggah" : "Klik atau seret file ke sini untuk mengunggah")}
                    </p>
                    <p className="text-[10px] text-neutral-500">
                      Mendukung format file Excel (.xlsx, .xls) dan CSV (.csv)
                    </p>
                  </div>
                </div>
              </div>

              {/* CSV Validation Result Display */}
              {csvValidationResult && (
                <div className={`p-4 rounded-2xl border text-xs font-semibold leading-relaxed space-y-2.5 animate-fade-in ${
                  csvValidationResult.status === 'success'
                    ? 'bg-emerald-50/50 dark:bg-emerald-950/25 border-emerald-100/45 dark:border-emerald-900/30 text-emerald-850 dark:text-emerald-350'
                    : 'bg-rose-50/50 dark:bg-rose-950/25 border-rose-100/45 dark:border-rose-900/30 text-rose-850 dark:text-rose-350'
                }`}>
                  <div className="flex items-start gap-2.5">
                    {csvValidationResult.status === 'success' ? (
                      <CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                    ) : (
                      <AlertTriangle className="h-5 w-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                    )}
                    <div className="space-y-1">
                      <p className={`font-extrabold text-xs uppercase tracking-wide ${
                        csvValidationResult.status === 'success' ? 'text-emerald-900 dark:text-emerald-200' : 'text-rose-900 dark:text-rose-200'
                      }`}>
                        {csvValidationResult.status === 'success' ? 'Import Sukses' : 'Validasi Gagal'}
                      </p>
                      <p className="font-semibold text-neutral-600 dark:text-neutral-300">
                        {csvValidationResult.message}
                      </p>
                    </div>
                  </div>

                  {csvValidationResult.details && (
                    <div className="mt-3 pl-7 space-y-3 pt-3 border-t border-rose-100/45 dark:border-rose-900/30 text-[11px] text-neutral-600 dark:text-neutral-350 max-h-52 overflow-y-auto font-mono scrollbar-thin">
                      {csvValidationResult.details.missingFields && (
                        <div className="space-y-1">
                          <p className="font-bold text-rose-700 dark:text-rose-400">⚠️ Kolom Wajib Hilang atau Kosong:</p>
                          <pre className="p-2 bg-neutral-50 dark:bg-neutral-950 rounded-lg text-neutral-600 dark:text-neutral-450 border border-neutral-100 dark:border-neutral-850 whitespace-pre-wrap leading-tight text-[10px]">
                            {csvValidationResult.details.missingFields}
                          </pre>
                        </div>
                      )}

                      {csvValidationResult.details.invalidPlatforms && (
                        <div className="space-y-1">
                          <p className="font-bold text-rose-700 dark:text-rose-400">⚠️ Platform Belanja Tidak Cocok:</p>
                          <pre className="p-2 bg-neutral-50 dark:bg-neutral-950 rounded-lg text-neutral-600 dark:text-neutral-450 border border-neutral-100 dark:border-neutral-850 whitespace-pre-wrap leading-tight text-[10px]">
                            {csvValidationResult.details.invalidPlatforms}
                          </pre>
                        </div>
                      )}

                      {csvValidationResult.details.invalidProducts && (
                        <div className="space-y-1">
                          <p className="font-bold text-rose-700 dark:text-rose-400">⚠️ Product ID Tidak Ditemukan di Katalog:</p>
                          <pre className="p-2 bg-neutral-50 dark:bg-neutral-950 rounded-lg text-neutral-600 dark:text-neutral-450 border border-neutral-100 dark:border-neutral-850 whitespace-pre-wrap leading-tight text-[10px]">
                            {csvValidationResult.details.invalidProducts}
                          </pre>
                        </div>
                      )}

                      {csvValidationResult.details.invalidDates && (
                        <div className="space-y-1">
                          <p className="font-bold text-rose-700 dark:text-rose-400">⚠️ Format Tanggal Salah (Gunakan YYYY/MM/DD):</p>
                          <pre className="p-2 bg-neutral-50 dark:bg-neutral-950 rounded-lg text-neutral-600 dark:text-neutral-450 border border-neutral-100 dark:border-neutral-850 whitespace-pre-wrap leading-tight text-[10px]">
                            {csvValidationResult.details.invalidDates}
                          </pre>
                        </div>
                      )}

                      {csvValidationResult.details.invalidNumbers && (
                        <div className="space-y-1">
                          <p className="font-bold text-rose-700 dark:text-rose-400">⚠️ Qty atau Harga Tidak Valid:</p>
                          <pre className="p-2 bg-neutral-50 dark:bg-neutral-950 rounded-lg text-neutral-600 dark:text-neutral-450 border border-neutral-100 dark:border-neutral-850 whitespace-pre-wrap leading-tight text-[10px]">
                            {csvValidationResult.details.invalidNumbers}
                          </pre>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="px-6 py-4 bg-neutral-50 dark:bg-neutral-950 border-t border-neutral-150 dark:border-neutral-800 flex justify-end gap-2.5">
              <button 
                onClick={() => setIsCsvUploadOpen(false)}
                className="px-4 py-2 border border-neutral-300 dark:border-neutral-750 rounded-xl text-neutral-600 dark:text-neutral-300 font-bold text-xs hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer transition"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Scan terima di HP: kamera penuh dan daftar di lembar bawah */}
      {isBulkReceiveScanOpen && isMobileScreen && (
        <PurchaseBulkReceiveMobile
          step={scanStep}
          freightRecords={getPendingFreightInRecords()}
          tempKode={tempKodeEkspedisi}
          setTempKode={setTempKodeEkspedisi}
          activeKode={kodeEkspedisi}
          onUseFreight={() => {
            const cleanCode = tempKodeEkspedisi.trim().toUpperCase();
            if (isFreightClosed(cleanCode)) {
              setScanErrorToast(`Freight-In ${cleanCode} sudah dijurnalkan, tidak bisa dipakai lagi.`);
              return;
            }
            setKodeEkspedisi(cleanCode);
            setScanSuccessToast(`Freight-In ${cleanCode} dipakai.`);
            setScanStep(2);
            setTimeout(() => setScanSuccessToast(null), 3500);
          }}
          onSkipFreight={() => {
            setKodeEkspedisi("");
            setScanStep(2);
            setScanSuccessToast('Tanpa Freight-In.');
            setTimeout(() => setScanSuccessToast(null), 3000);
          }}
          onChangeFreight={() => {
            setScanStep(1);
          }}
          cameraFacing={bulkCameraFacingMode}
          isSwitchingCamera={isSwitchingCamera}
          onToggleCamera={toggleBulkCameraFacingMode}
          query={bulkScanSearchQuery}
          setQuery={setBulkScanSearchQuery}
          suggestions={bulkScanSuggestions}
          onPickSuggestion={(po, value) => addPoToScanQueue(po, value)}
          onSubmitSearch={handleBulkManualSearchSubmit}
          scannedPos={scannedPos}
          expandedId={expandedScannedPoId}
          setExpandedId={setExpandedScannedPoId}
          platformName={(supplierId, fallback) => platformOf({ supplierId, supplierName: fallback })}
          onRemove={removeScanned}
          onSetQty={setScannedQty}
          onSaveOne={(id) => handleSaveBulkScannedPO(id)}
          hasExceeded={computeHasAnyQtyExceeded}
          onAcceptAll={handleAcceptAllScanned}
          isAcceptingAll={isAcceptingAll}
          acceptAllDone={acceptAllDone}
          successToast={scanSuccessToast}
          errorToast={scanErrorToast}
          onDismissToast={() => { setScanErrorToast(null); setScanSuccessToast(null); }}
          onClose={closeScan}
        />
      )}
      {isBulkReceiveScanOpen && !isMobileScreen && (
        <PurchaseScan
          freights={freightOptions}
          freight={kodeEkspedisi}
          onFreight={pickFreight}
          date={scanDate}
          onDate={setScanDate}
          query={bulkScanSearchQuery}
          setQuery={setBulkScanSearchQuery}
          suggestions={bulkScanSuggestions}
          onPick={(po, value) => { clearScanMessage(); setBulkScanSearchQuery(''); addPoToScanQueue(po, value); }}
          onScan={(code) => handleDesktopScan(code, true)}
          message={scanMessage}
          unknown={unknownCode}
          packs={scannedPos}
          onRemove={removeScanned}
          onSetQty={(id, bookId, qty) => setScannedQty(id, bookId, String(qty))}
          platformOf={platformOf}
          coverOf={coverOf}
          cameraOn={bulkDesktopCameraOn}
          setCameraOn={setBulkDesktopCameraOn}
          cameraFront={bulkCameraFacingMode === 'user'}
          onFlipCamera={toggleBulkCameraFacingMode}
          batches={receiveBatches}
          onStop={(id) => receiveBatchQueue.requestStop(id)}
          onResume={(id) => receiveBatchQueue.resume(id)}
          onTakeBack={handleTakeBackBatch}
          onDismiss={(id) => receiveBatchQueue.dismiss(id)}
          onSave={handleQueueReceiveBatch}
          onClose={closeScan}
        />
      )}

      {toast && <Toast toast={toast} above={windowOpen || isMobileScreen} onClose={() => setToast(null)} />}
    </>
  );
};
