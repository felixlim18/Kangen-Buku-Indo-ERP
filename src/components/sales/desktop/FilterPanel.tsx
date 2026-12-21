// Panel Filter desktop: pilihan tanggal cepat, pil pilihan banyak, dan kotak alamat. Semua langsung berlaku.
import React, { useCallback, useEffect, useRef } from 'react';
import { DateRangePicker } from '../../ui/DateRangePicker';
import { useModalEsc } from '../../../lib/use-modal-esc';

export interface FilterModel {
  date: { start: Date | null; end: Date | null; label: string; set: (start: Date | null, end: Date | null, label?: string) => void };
  lists: { key: 'platform' | 'sumber' | 'kirim'; label: string; groups: { label?: string; options: string[] }[]; selected: string[]; set: (next: string[]) => void }[];
  details: { value: string; set: (v: string) => void };
  reset: () => void;
}

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const endOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);
export const QUICK_DATES: { label: string; range: (now: Date) => [Date, Date] }[] = [
  { label: 'Hari ini', range: (n) => [startOfDay(n), endOfDay(n)] },
  { label: '7 hari', range: (n) => [startOfDay(new Date(n.getFullYear(), n.getMonth(), n.getDate() - 6)), endOfDay(n)] },
  { label: 'Bulan ini', range: (n) => [new Date(n.getFullYear(), n.getMonth(), 1), endOfDay(n)] },
  { label: 'Bulan lalu', range: (n) => [new Date(n.getFullYear(), n.getMonth() - 1, 1), endOfDay(new Date(n.getFullYear(), n.getMonth(), 0))] },
];

interface Props { model: FilterModel; count: number; onClose: () => void }

export const FilterPanel: React.FC<Props> = ({ model, count, onClose }) => {
  const ref = useRef<HTMLDivElement>(null);
  const [custom, setCustom] = React.useState(false);
  const close = useCallback(() => onClose(), [onClose]);
  useModalEsc(true, close);

  // Klik di luar panel menutupnya; klik di dalam panel (termasuk kalender) dan di tombol Filter diabaikan
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (!t) return;
      if (ref.current?.contains(t) || t.closest?.('[data-kbi-sd-filter]')) return;
      close();
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [close]);

  const isQuick = QUICK_DATES.some((q) => q.label === model.date.label);
  const customOn = custom || (!isQuick && (!!model.date.start || !!model.date.end));

  return (
    <div className="kbi-sd-filter" ref={ref} role="dialog" aria-label="Filter">
      <div className="kbi-sd-filter-head">
        <h2>Filter</h2>
        <button type="button" className="kbi-sd-filter-reset" onClick={() => { setCustom(false); model.reset(); }}>Reset</button>
      </div>

      <section>
        <h3>Tanggal order</h3>
        <div className="kbi-sd-pills">
          {QUICK_DATES.map((q) => (
            <button key={q.label} type="button" className="kbi-sd-pill" aria-pressed={model.date.label === q.label}
              onClick={() => { const [s, e] = q.range(new Date()); setCustom(false); model.date.set(s, e, q.label); }}>
              {model.date.label === q.label && '✓ '}{q.label}
            </button>
          ))}
          <button type="button" className="kbi-sd-pill" aria-pressed={customOn} onClick={() => setCustom(!custom)}>Pilih tanggal…</button>
        </div>
        {customOn && (
          <div className="kbi-sd-filter-date">
            <DateRangePicker startDate={model.date.start} endDate={model.date.end} presetLabel={model.date.label} onChange={model.date.set} />
          </div>
        )}
      </section>

      {model.lists.map((list) => (
        <section key={list.key}>
          <h3>{list.label}</h3>
          {list.groups.map((g, i) => g.options.length > 0 && (
            <div key={i} className="kbi-sd-filter-group">
              {g.label && <h4>{g.label}</h4>}
              <div className="kbi-sd-pills">
                {g.options.map((opt) => {
                  const on = list.selected.includes(opt);
                  return (
                    <button key={opt} type="button" className="kbi-sd-pill" aria-pressed={on}
                      onClick={() => list.set(on ? list.selected.filter((x) => x !== opt) : [...list.selected, opt])}>
                      {on && '✓ '}{opt}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </section>
      ))}

      <section>
        <h3><label htmlFor="kbi-sd-filter-alamat">Alamat atau catatan berisi</label></h3>
        <input id="kbi-sd-filter-alamat" type="text" className="kbi-sd-filter-input" placeholder="Ketik sebagian alamat atau catatan"
          value={model.details.value} onChange={(e) => model.details.set(e.target.value)} />
      </section>

      <div className="kbi-sd-filter-foot">
        <span>Langsung berlaku saat dipilih</span>
        <button type="button" className="kbi-sd-btn kbi-sd-btn--big kbi-sd-btn--solid" onClick={onClose}>Lihat {count} order</button>
      </div>
    </div>
  );
};
