import React, { useState } from 'react';
import { Drawer } from 'vaul';
import {
  Search,
  X,
  SlidersHorizontal,
  ScanLine,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ArrowRight,
  Check,
  RotateCcw,
} from 'lucide-react';
import { formatDate } from '../../lib/date-utils';

export interface PurchaseOrderMobileFilterProps {
  activeFilterTab: string;
  setActiveFilterTab: (tab: string) => void;
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  // Status counts & sums
  allCount: number;
  pendingCount: number;
  pendingSum: number;
  partialCount: number;
  partialSum: number;
  receivedCount: number;
  receivedSum: number;
  cancelledCount: number;
  cancelledSum: number;
  canViewAmount: boolean;
  // Tombol Scan bulat besar di header (terima barang massal); disembunyikan kalau tidak ada izin
  onScan?: () => void;
  // Jumlah PO hasil filter saat ini, untuk tombol "Tampilkan N PO"
  resultCount?: number;
  // Date filter props
  startDate: any;
  endDate: any;
  datePresetLabel?: string;
  onDateChange: (start: any, end: any, label?: string) => void;
  // Platform filter props
  selectedPlatform?: string;
  setSelectedPlatform?: (platformId: string) => void;
  platforms?: Array<{ id: string; name: string; currency?: string }>;
  // Checklist "dikirim penjual"
  sellerShippedFilter?: 'all' | 'shipped' | 'not_shipped';
  setSellerShippedFilter?: (value: 'all' | 'shipped' | 'not_shipped') => void;
  // Checklist "sampai di ekspedisi"
  arrivedFilter?: 'all' | 'arrived' | 'not_arrived';
  setArrivedFilter?: (value: 'all' | 'arrived' | 'not_arrived') => void;
  onResetFilters?: () => void;
}

const DATE_PRESETS = ['Semua', 'Hari Ini', 'Bulan Ini'] as const;
const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const WEEKDAYS = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];

const pillClass = (active: boolean) =>
  `flex-1 min-h-[42px] px-3 rounded-full border-[1.5px] text-[14px] font-extrabold transition cursor-pointer active:scale-[0.98] ${
    active
      ? 'bg-gradient-to-r from-[#047857] to-[#0E7490] border-transparent text-white shadow-[0_6px_14px_-8px_rgba(4,120,87,0.7)]'
      : 'bg-white dark:bg-neutral-900 border-[#DCEDE6] dark:border-neutral-700 text-[#10261F] dark:text-neutral-200'
  }`;
const segWrap = 'flex bg-[#F0F8F4] dark:bg-neutral-800 rounded-2xl p-1 gap-0.5';
const segClass = (active: boolean) =>
  `flex-1 min-h-[42px] rounded-xl text-[13.5px] font-extrabold transition cursor-pointer ${
    active ? 'bg-white dark:bg-neutral-950 text-[#047857] dark:text-emerald-300 shadow-[0_2px_8px_rgba(4,120,87,0.14)]' : 'text-[#536861] dark:text-neutral-400'
  }`;

const toDate = (val: any): Date | null => {
  if (!val) return null;
  const d = val instanceof Date ? val : new Date(val);
  return isNaN(d.getTime()) ? null : d;
};
const dayKey = (d: Date) => d.getFullYear() * 10000 + d.getMonth() * 100 + d.getDate();
const shortDate = (d: Date | null) => (d ? `${d.getDate()} ${MONTHS[d.getMonth()].slice(0, 3)} ${d.getFullYear()}` : 'Pilih');

interface RangeCalendarProps {
  initialStart: any;
  initialEnd: any;
  onCancel: () => void;
  onApply: (start: Date, end: Date) => void;
}

// Kalender satu bulan untuk memilih rentang: ketuk tanggal mulai, lalu tanggal selesai.
const RangeCalendar: React.FC<RangeCalendarProps> = ({ initialStart, initialEnd, onCancel, onApply }) => {
  const today = new Date();
  const [start, setStart] = useState<Date | null>(toDate(initialStart));
  const [end, setEnd] = useState<Date | null>(toDate(initialEnd));
  const [focus, setFocus] = useState<'start' | 'end'>('start');
  const anchor = toDate(initialStart) || today;
  const [view, setView] = useState({ y: anchor.getFullYear(), m: anchor.getMonth() });

  const first = new Date(view.y, view.m, 1);
  const offset = (first.getDay() + 6) % 7;
  const daysInMonth = new Date(view.y, view.m + 1, 0).getDate();
  const cells: Array<Date | null> = [
    ...Array.from({ length: offset }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => new Date(view.y, view.m, i + 1)),
  ];
  while (cells.length % 7) cells.push(null);

  const shiftMonth = (n: number) => {
    const d = new Date(view.y, view.m + n, 1);
    setView({ y: d.getFullYear(), m: d.getMonth() });
  };

  const pick = (d: Date) => {
    if (focus === 'start' || !start || (start && end)) {
      setStart(d);
      setEnd(null);
      setFocus('end');
    } else if (dayKey(d) < dayKey(start)) {
      setEnd(start);
      setStart(d);
      setFocus('start');
    } else {
      setEnd(d);
      setFocus('start');
    }
  };

  const sKey = start ? dayKey(start) : null;
  const eKey = end ? dayKey(end) : null;
  const todayKey = dayKey(today);
  const nDays = start && end ? Math.round((end.getTime() - start.getTime()) / 86400000) + 1 : 0;

  return (
    <>
      <div className="flex items-center gap-3 px-5 pt-2 pb-1.5 shrink-0">
        <button type="button" onClick={onCancel} className="w-11 h-11 rounded-[15px] flex items-center justify-center bg-[#EEF6F2] dark:bg-neutral-800 cursor-pointer" aria-label="Kembali ke filter">
          <ChevronLeft className="w-5 h-5" strokeWidth={2.4} />
        </button>
        <h3 className="font-black text-[22px] tracking-[-0.01em]">Pilih Tanggal</h3>
      </div>

      <div className="px-5 pt-3 pb-5 space-y-[18px] overflow-y-auto flex-1" data-vaul-no-drag>
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
          {([['start', 'Mulai', start], ['end', 'Selesai', end]] as const).map(([key, label, value], i) => (
            <React.Fragment key={key}>
              {i === 1 && <ArrowRight className="w-[18px] h-[18px] text-[#536861]" strokeWidth={2.2} />}
              <button
                type="button"
                onClick={() => (key === 'start' || start) && setFocus(key)}
                className={`flex flex-col items-start gap-px px-3.5 py-2.5 rounded-2xl border-2 text-left min-h-[58px] cursor-pointer ${
                  focus === key ? 'border-[#047857] bg-white dark:bg-neutral-900' : 'border-transparent bg-[#F0F8F4] dark:bg-neutral-800'
                }`}
              >
                <small className="text-[12px] font-extrabold text-[#536861] dark:text-neutral-400">{label}</small>
                <b className={`text-[15px] font-black ${value ? '' : 'text-[#9AAAA3]'}`}>{shortDate(value)}</b>
              </button>
            </React.Fragment>
          ))}
        </div>

        <div className="flex items-center justify-between">
          <button type="button" onClick={() => shiftMonth(-1)} className="w-11 h-11 rounded-[15px] flex items-center justify-center bg-[#EEF6F2] dark:bg-neutral-800 cursor-pointer" aria-label="Bulan sebelumnya">
            <ChevronLeft className="w-5 h-5" strokeWidth={2.4} />
          </button>
          <b className="text-[18px] font-black">{MONTHS[view.m]} {view.y}</b>
          <button type="button" onClick={() => shiftMonth(1)} className="w-11 h-11 rounded-[15px] flex items-center justify-center bg-[#EEF6F2] dark:bg-neutral-800 cursor-pointer" aria-label="Bulan berikutnya">
            <ChevronRight className="w-5 h-5" strokeWidth={2.4} />
          </button>
        </div>

        <div className="space-y-1.5">
          <div className="grid grid-cols-7 text-center text-[12px] font-extrabold text-[#536861] dark:text-neutral-400">
            {WEEKDAYS.map((w) => <span key={w}>{w}</span>)}
          </div>
          <div className="grid grid-cols-7 gap-y-1">
            {cells.map((d, i) => {
              if (!d) return <span key={`b${i}`} className="h-[46px]" />;
              const k = dayKey(d);
              const isStart = sKey === k;
              const isEnd = eKey === k || (!eKey && isStart);
              const inRange = sKey !== null && eKey !== null && k > sKey && k < eKey;
              const band = inRange
                ? 'bg-[#E0F4EC] dark:bg-emerald-950/50'
                : isStart && eKey !== null && eKey !== sKey
                ? 'bg-[linear-gradient(90deg,transparent_50%,#E0F4EC_50%)] dark:bg-[linear-gradient(90deg,transparent_50%,rgba(2,44,34,0.5)_50%)]'
                : isEnd && eKey !== null && eKey !== sKey
                ? 'bg-[linear-gradient(90deg,#E0F4EC_50%,transparent_50%)] dark:bg-[linear-gradient(90deg,rgba(2,44,34,0.5)_50%,transparent_50%)]'
                : '';
              const weekend = i % 7 >= 5;
              return (
                <button
                  key={k}
                  type="button"
                  onClick={() => pick(d)}
                  aria-label={formatDate(d)}
                  aria-pressed={isStart || isEnd}
                  className={`h-[46px] flex items-center justify-center cursor-pointer ${band}`}
                >
                  <span className={`w-[42px] h-[42px] rounded-full flex items-center justify-center text-[15px] font-extrabold ${
                    isStart || isEnd
                      ? 'bg-gradient-to-br from-[#047857] to-[#0E7490] text-white shadow-[0_6px_14px_-6px_rgba(4,120,87,0.75)]'
                      : k > todayKey
                      ? 'text-[#B4C2BC] dark:text-neutral-600'
                      : weekend
                      ? 'text-[#8A9A93] dark:text-neutral-400'
                      : ''
                  } ${k === todayKey && !isStart && !isEnd ? 'ring-2 ring-inset ring-[#047857]' : ''}`}>
                    {d.getDate()}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <p className="text-center text-[13px] font-bold text-[#536861] dark:text-neutral-400">
          {!start ? 'Ketuk tanggal mulai' : !end ? 'Sekarang ketuk tanggal selesai' : `${nDays} hari dipilih`}
        </p>
      </div>

      <div className="px-5 pt-3 pb-[calc(env(safe-area-inset-bottom,0px)+16px)] border-t border-[#DCEDE6] dark:border-neutral-800 flex items-center gap-2.5 shrink-0">
        <button type="button" onClick={onCancel} className="min-h-[54px] px-5 rounded-[18px] bg-[#E0F4EC] dark:bg-emerald-950/40 text-[#047857] dark:text-emerald-300 text-[15.5px] font-black cursor-pointer">
          Batal
        </button>
        <button
          type="button"
          disabled={!start || !end}
          onClick={() => {
            if (!start || !end) return;
            const s = new Date(start); s.setHours(0, 0, 0, 0);
            const e = new Date(end); e.setHours(23, 59, 59, 999);
            onApply(s, e);
          }}
          className="flex-1 min-h-[54px] rounded-[18px] bg-gradient-to-r from-[#047857] to-[#0E7490] text-white text-[15.5px] font-black cursor-pointer disabled:opacity-45 disabled:cursor-default"
        >
          {start && end ? `Pakai ${nDays} hari` : 'Pakai tanggal'}
        </button>
      </div>
    </>
  );
};

export const PurchaseOrderMobileFilter: React.FC<PurchaseOrderMobileFilterProps> = React.memo(({
  activeFilterTab,
  setActiveFilterTab,
  searchQuery,
  setSearchQuery,
  allCount,
  pendingCount,
  partialCount,
  receivedCount,
  cancelledCount,
  onScan,
  resultCount,
  startDate,
  endDate,
  datePresetLabel,
  onDateChange,
  selectedPlatform,
  setSelectedPlatform,
  platforms = [],
  sellerShippedFilter = 'all',
  setSellerShippedFilter,
  arrivedFilter = 'all',
  setArrivedFilter,
  onResetFilters,
}) => {
  const [isFilterDrawerOpen, setIsFilterDrawerOpen] = useState(false);
  const [isCalendarOpen, setIsCalendarOpen] = useState(false);

  const statusTabs = [
    { key: 'Semua', count: allCount },
    { key: 'Menunggu', count: pendingCount },
    { key: 'Sebagian', count: partialCount },
    { key: 'Diterima', count: receivedCount },
    { key: 'Cancel', count: cancelledCount },
  ];

  const isPlatformActive = Boolean(selectedPlatform && selectedPlatform !== 'all' && selectedPlatform !== '');
  const isDateActive = Boolean(datePresetLabel && datePresetLabel !== 'Semua' && datePresetLabel !== 'Semua Tanggal');
  const activePreset = datePresetLabel === 'Hari Ini' || datePresetLabel === 'Bulan Ini'
    ? datePresetLabel
    : startDate ? 'Custom' : 'Semua';

  const applyDatePreset = (preset: typeof DATE_PRESETS[number]) => {
    const today = new Date();
    if (preset === 'Semua') return onDateChange(null, null, 'Semua');
    const start = preset === 'Hari Ini'
      ? new Date(today.getFullYear(), today.getMonth(), today.getDate())
      : new Date(today.getFullYear(), today.getMonth(), 1);
    const end = new Date(today);
    end.setHours(23, 59, 59, 999);
    onDateChange(start, end, preset);
  };

  const activeFiltersCount = (isPlatformActive ? 1 : 0) + (isDateActive ? 1 : 0) + (sellerShippedFilter !== 'all' ? 1 : 0) + (arrivedFilter !== 'all' ? 1 : 0);

  return (
    <div className="md:hidden -mx-4 -mt-[18px] px-4 pt-1.5 pb-4 rounded-b-[32px] bg-gradient-to-br from-[#D6F5E7] to-[#D3EFF4] dark:from-emerald-950/60 dark:to-cyan-950/50 font-['Nunito'] [&_button]:[font-family:inherit] [&_input]:[font-family:inherit] tabular-nums space-y-3.5">
      {/* 1. Cari + Scan */}
      <div className="flex items-center gap-3">
        <div className="relative flex-1 min-w-0 flex items-center bg-white/85 dark:bg-neutral-900/80 rounded-[20px] h-[52px] pl-4 pr-1.5 focus-within:ring-2 focus-within:ring-[#047857]/30 transition">
          <Search className="w-[18px] h-[18px] text-[#536861] shrink-0 mr-2.5" strokeWidth={2.2} />
          <input
            type="text"
            placeholder="Cari No. PO, order, resi, buku"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full min-w-0 bg-transparent border-none outline-none text-[15px] text-[#10261F] dark:text-white placeholder-[#536861]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="w-9 h-9 rounded-full flex items-center justify-center text-[#536861] shrink-0 active:bg-black/5 cursor-pointer"
              aria-label="Hapus pencarian"
            >
              <X className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setIsFilterDrawerOpen(true)}
            className={`relative w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 transition cursor-pointer ${
              activeFiltersCount > 0 ? 'bg-[#E0F4EC] text-[#047857]' : 'text-[#536861] active:bg-black/5'
            }`}
            aria-label="Buka filter lanjutan"
          >
            <SlidersHorizontal className="w-[18px] h-[18px]" strokeWidth={2.2} />
            {activeFiltersCount > 0 && (
              <span className="absolute -top-0.5 -right-0.5 w-4 h-4 rounded-full bg-[#047857] text-white text-[10px] font-extrabold flex items-center justify-center">
                {activeFiltersCount}
              </span>
            )}
          </button>
        </div>

        {onScan && (
          <button
            type="button"
            onClick={onScan}
            className="w-[60px] h-[60px] rounded-full border-4 border-white dark:border-neutral-900 bg-gradient-to-br from-[#047857] to-[#0E7490] text-white flex items-center justify-center shrink-0 shadow-[0_10px_24px_-8px_rgba(14,116,144,0.5)] active:scale-95 transition cursor-pointer"
            aria-label="Scan terima barang"
          >
            <ScanLine className="w-6 h-6" strokeWidth={2.2} />
          </button>
        )}
      </div>

      {/* 2. Segmented status */}
      <div role="group" aria-label="Filter status" className="flex bg-white/70 dark:bg-neutral-900/60 rounded-[18px] p-1 gap-0.5">
        {statusTabs.map((tab) => {
          const isActive = activeFilterTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              aria-pressed={isActive}
              onClick={() => setActiveFilterTab(tab.key)}
              className={`flex-1 min-w-0 min-h-[46px] rounded-[14px] flex flex-col items-center justify-center leading-[1.1] text-[11.5px] font-bold transition cursor-pointer select-none ${
                isActive
                  ? 'bg-white dark:bg-neutral-950 text-[#047857] dark:text-emerald-300 shadow-[0_2px_8px_rgba(4,120,87,0.14)]'
                  : 'text-[#536861] dark:text-neutral-400'
              }`}
            >
              <b className="text-[15px] font-black">{tab.count}</b>
              {tab.key}
            </button>
          );
        })}
      </div>

      {/* 3. Lembar filter lanjutan (vaul): halaman filter, atau kalender pilih periode */}
      <Drawer.Root open={isFilterDrawerOpen} onOpenChange={(open) => { setIsFilterDrawerOpen(open); if (!open) setIsCalendarOpen(false); }}>
        <Drawer.Portal>
          <Drawer.Overlay
            className="fixed inset-0 bg-[#10261F]/40 z-[9999]"
            onClick={(e) => e.stopPropagation()}
          />
          <Drawer.Content
            className="fixed bottom-0 left-0 right-0 z-[10000] bg-white dark:bg-neutral-900 rounded-t-[30px] h-[88dvh] flex flex-col outline-none font-['Nunito'] [&_button]:[font-family:inherit] tabular-nums text-[#10261F] dark:text-white"
            data-vaul-no-drag
          >
            <div className="mx-auto w-[42px] h-[5px] flex-shrink-0 rounded-full bg-[#D3E4DD] dark:bg-neutral-700 mt-2.5 mb-0.5" />

            {isCalendarOpen ? (
              <RangeCalendar
                initialStart={startDate}
                initialEnd={endDate}
                onCancel={() => setIsCalendarOpen(false)}
                onApply={(start, end) => {
                  onDateChange(start, end, 'Custom');
                  setIsCalendarOpen(false);
                }}
              />
            ) : (
              <>
                <div className="flex items-center justify-between px-5 pt-2 pb-1.5 shrink-0">
                  <div>
                    <h3 className="font-black text-[22px] tracking-[-0.01em]">Filter Pembelian</h3>
                    <p className="text-[13px] font-bold text-[#536861] dark:text-neutral-400 mt-0.5">
                      {activeFiltersCount > 0 ? `${activeFiltersCount} filter aktif` : 'Belum ada filter'}
                    </p>
                  </div>
                  {onResetFilters && (
                    <button
                      type="button"
                      onClick={onResetFilters}
                      className="w-11 h-11 rounded-[15px] flex items-center justify-center bg-[#EEF6F2] dark:bg-neutral-800 cursor-pointer"
                      aria-label="Reset semua filter"
                    >
                      <RotateCcw className="w-[18px] h-[18px]" strokeWidth={2.2} />
                    </button>
                  )}
                </div>

                <div className="px-5 pt-3.5 pb-5 space-y-6 overflow-y-auto flex-1" data-vaul-no-drag>
                  {/* Periode */}
                  <div className="space-y-2.5">
                    <label className="block text-[13px] font-extrabold text-[#536861] dark:text-neutral-400">Periode tanggal PO</label>
                    <div className="flex gap-2">
                      {DATE_PRESETS.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          aria-pressed={activePreset === preset}
                          onClick={() => applyDatePreset(preset)}
                          className={pillClass(activePreset === preset)}
                        >
                          {preset}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => setIsCalendarOpen(true)}
                      className="w-full flex items-center gap-3 min-h-[58px] px-4 rounded-[18px] bg-[#F0F8F4] dark:bg-neutral-800 text-left cursor-pointer"
                    >
                      <span className="w-9 h-9 rounded-xl bg-white dark:bg-neutral-900 text-[#047857] flex items-center justify-center shrink-0">
                        <CalendarDays className="w-[18px] h-[18px]" strokeWidth={2.2} />
                      </span>
                      <span className="flex-1 min-w-0 flex flex-col leading-tight">
                        <small className="text-[12px] font-bold text-[#536861] dark:text-neutral-400">
                          {activePreset === 'Custom' ? 'Tanggal pilihan' : activePreset === 'Semua' ? 'Pilih tanggal sendiri' : activePreset}
                        </small>
                        <b className="text-[15.5px] font-black">
                          {startDate ? `${formatDate(startDate)}  –  ${formatDate(endDate || startDate)}` : 'Semua tanggal'}
                        </b>
                      </span>
                      <ChevronRight className="w-[18px] h-[18px] text-[#536861]" strokeWidth={2.2} />
                    </button>
                  </div>

                  {/* Platform: grid dua kolom, platform berikutnya turun ke baris bawah */}
                  {platforms.length > 0 && setSelectedPlatform && (
                    <div className="space-y-2.5">
                      <label className="block text-[13px] font-extrabold text-[#536861] dark:text-neutral-400">Platform</label>
                      <div className="grid grid-cols-2 gap-2">
                        {[{ id: '', name: 'Semua Platform' }, ...platforms].map((plat) => {
                          const isSelected = plat.id === '' ? !isPlatformActive : selectedPlatform === plat.id;
                          return (
                            <button
                              key={plat.id || 'all'}
                              type="button"
                              aria-pressed={isSelected}
                              onClick={() => setSelectedPlatform(plat.id)}
                              className={`flex items-center gap-2.5 min-h-[50px] px-3.5 rounded-2xl border-[1.5px] text-[14px] font-extrabold text-left min-w-0 transition cursor-pointer ${
                                isSelected
                                  ? 'border-[#047857] bg-[#F0F8F4] dark:bg-emerald-950/40'
                                  : 'border-[#DCEDE6] dark:border-neutral-700 bg-white dark:bg-neutral-900'
                              }`}
                            >
                              <span className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 ${
                                isSelected ? 'bg-gradient-to-br from-[#047857] to-[#0E7490] text-white' : 'border-2 border-[#BCD3C9] dark:border-neutral-600'
                              }`}>
                                {isSelected && <Check className="w-3 h-3" strokeWidth={4} />}
                              </span>
                              <span className="min-w-0 leading-tight break-words py-2">{plat.name}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {setSellerShippedFilter && (
                    <div className="space-y-2.5">
                      <label className="block text-[13px] font-extrabold text-[#536861] dark:text-neutral-400">Pengiriman penjual</label>
                      <div role="group" aria-label="Pengiriman penjual" className={segWrap}>
                        {([['all', 'Semua'], ['shipped', 'Sudah dikirim'], ['not_shipped', 'Belum']] as const).map(([key, label]) => (
                          <button key={key} type="button" aria-pressed={sellerShippedFilter === key} onClick={() => setSellerShippedFilter(key)} className={segClass(sellerShippedFilter === key)}>
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {setArrivedFilter && (
                    <div className="space-y-2.5">
                      <label className="block text-[13px] font-extrabold text-[#536861] dark:text-neutral-400">Sampai di ekspedisi</label>
                      <div role="group" aria-label="Sampai di ekspedisi" className={segWrap}>
                        {([['all', 'Semua'], ['arrived', 'Sudah sampai'], ['not_arrived', 'Belum']] as const).map(([key, label]) => (
                          <button key={key} type="button" aria-pressed={arrivedFilter === key} onClick={() => setArrivedFilter(key)} className={segClass(arrivedFilter === key)}>
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                <div className="px-5 pt-3 pb-[calc(env(safe-area-inset-bottom,0px)+16px)] border-t border-[#DCEDE6] dark:border-neutral-800 flex items-center gap-2.5 shrink-0">
                  {onResetFilters && (
                    <button
                      type="button"
                      onClick={onResetFilters}
                      className="min-h-[54px] px-5 rounded-[18px] bg-[#E0F4EC] dark:bg-emerald-950/40 text-[#047857] dark:text-emerald-300 text-[15.5px] font-black cursor-pointer active:scale-[0.98]"
                    >
                      Reset
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setIsFilterDrawerOpen(false)}
                    className="flex-1 min-h-[54px] rounded-[18px] bg-gradient-to-r from-[#047857] to-[#0E7490] text-white text-[15.5px] font-black cursor-pointer active:scale-[0.98]"
                  >
                    {resultCount !== undefined ? `Tampilkan ${resultCount} PO` : 'Terapkan'}
                  </button>
                </div>
              </>
            )}
          </Drawer.Content>
        </Drawer.Portal>
      </Drawer.Root>
    </div>
  );
});

PurchaseOrderMobileFilter.displayName = 'PurchaseOrderMobileFilter';
