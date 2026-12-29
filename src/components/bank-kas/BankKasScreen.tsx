// Halaman Bank & Kas: baris "perlu dibereskan", kartu saldo per kas, kalender kas, dan transaksi hari terpilih.
// Hanya menampilkan; data dan pencatatannya di BankKasTab.
import React, { useState } from 'react';
import { sidePanel } from '../../lib/side-panel';
import { ArrowLeftRight, ChevronLeft, ChevronRight, MoreHorizontal, Search } from 'lucide-react';
import { calendarCells, moneyText, monthName, ntdText, shortText, tinyText, type CashCheck, type CashLine, type Day, type Kas } from '../../lib/bank-kas';
import { Menu } from '../sales/desktop/parts';

export interface Card {
  kas: Kas;
  name: string;
  code: string;
  /** Saldo di buku dalam mata uangnya sendiri */
  bal: number;
  /** Nilai NT$ di buku, untuk Kas Rupiah */
  ntdBook: number;
  in: number;
  out: number;
  /** Rekening dibanding saldo buku yang tampil di kartu */
  check: CashCheck;
}
export interface Todo { key: string; tone: 'red' | 'amber' | 'gray'; title: string; cta: string; run: () => void }
export type View = 'all' | Kas;

interface Props {
  ym: string;
  canNext: boolean;
  onMonth: (by: number) => void;
  /** Tanggal saldo yang ditampilkan: hari ini atau akhir bulan */
  upto: string;
  today: string;
  loading: boolean;
  cards: Card[];
  todos: Todo[];
  days: Record<number, Day>;
  view: View;
  setView: (v: View) => void;
  day: number;
  setDay: (d: number) => void;
  lines: CashLine[];
  openId: string;
  canKurs: boolean;
  onOpen: (l: CashLine) => void;
  onTransfer: () => void;
  onCheck: (kas: Kas) => void;
  onKurs: () => void;
  onBanks: () => void;
  onHistory: () => void;
  onDownload: () => void;
}

const HARI = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const dayTitle = (ym: string, d: number) => {
  const [y, m] = ym.split('-').map(Number);
  return `${HARI[new Date(y, m - 1, d).getDay()]}, ${d} ${monthName(ym).split(' ')[0]}`;
};
const shortDate = (iso: string) => (iso ? `${Number(iso.slice(8, 10))} ${monthName(iso.slice(0, 7)).slice(0, 3)}${iso.slice(0, 4) === new Date().getFullYear().toString() ? '' : ` ${iso.slice(0, 4)}`}` : '');
const diffText = (c: Card, upto: string, today: string) => {
  const { date, missing, diff } = c.check;
  if (!date) return upto < today ? `Belum dicocokkan sampai ${shortDate(upto)}` : 'Belum pernah dicocokkan';
  if (missing.length) return 'Belum lengkap';
  return !diff ? 'Sama' : `${diff > 0 ? 'Lebih' : 'Kurang'} ${moneyText(c.kas, Math.abs(diff))}`;
};
/** Baris kecil di bawah selisih: kenapa belum bisa dibandingkan, atau berapa transaksi sesudah rekening dicek */
const diffNote = ({ date, missing, since, matched }: CashCheck) => {
  if (!date) return '';
  if (missing.length) return `${missing.join(', ')} belum diisi`;
  if (!since) return '';
  return `${matched ? 'Cocok waktu dicek, lalu ada' : 'Ada'} ${since} transaksi sesudah ${shortDate(date)}`;
};
const valueOf = (view: View, d?: Day) => (!d ? 0 : view === 'ntd' ? d.ntd : view === 'idr' ? d.idr : d.ntd + d.idrNtd);

export const BankKasScreen: React.FC<Props> = (p) => {
  const [menu, setMenu] = useState(false);
  const [todoOpen, setTodoOpen] = useState(false);
  const [q, setQ] = useState('');
  const thisYm = p.today.slice(0, 7);
  const cells = calendarCells(p.ym);
  const unit: Kas = p.view === 'idr' ? 'idr' : 'ntd';
  const biggest = Math.max(1, ...Object.values(p.days).map((d: Day) => Math.abs(valueOf(p.view, d))));
  const viewLines = p.lines.filter((l) => l.kind !== 'kurs' && (p.view === 'all' || l.kas === p.view));
  const monthLines = viewLines.filter((l) => l.date.startsWith(p.ym));
  const shown = p.day
    ? monthLines.filter((l) => Number(l.date.slice(8, 10)) === p.day)
    : monthLines.filter((l) => !q.trim() || `${l.title} ${l.ref} ${l.journalId}`.toLowerCase().includes(q.trim().toLowerCase()));
  const dayInfo = p.day ? p.days[p.day] : undefined;
  const dayNet = valueOf(p.view, dayInfo);
  const first = p.todos[0];

  return (
    <div className="kbi-sd-theme kbi-sd kbi-bk">
      <header className="kbi-sd-head">
        <h1>Bank &amp; Kas</h1>
        <span className="kbi-bk-gap" />
        <div className="kbi-bk-month">
          <button type="button" aria-label="Bulan sebelumnya" onClick={() => p.onMonth(-1)}><ChevronLeft size={16} /></button>
          <span>{monthName(p.ym)}</span>
          <button type="button" aria-label="Bulan berikutnya" disabled={!p.canNext} onClick={() => p.onMonth(1)}><ChevronRight size={16} /></button>
        </div>
        <div className="kbi-sd-more">
          <button type="button" className="kbi-sd-btn kbi-sd-btn--big kbi-sd-btn--icon" aria-label="Menu lainnya" aria-expanded={menu} onClick={() => setMenu(!menu)}><MoreHorizontal size={18} /></button>
          {menu && (
            <>
              <div className="kbi-bk-veil" onClick={() => setMenu(false)} />
              <Menu items={[
                { key: 'rek', label: 'Kelola rekening', run: () => { setMenu(false); p.onBanks(); } },
                { key: 'riwayat', label: 'Riwayat cocokkan saldo', run: () => { setMenu(false); p.onHistory(); } },
                ...(p.canKurs ? [{ key: 'kurs', label: 'Revaluasi kurs', run: () => { setMenu(false); p.onKurs(); } }] : []),
                { key: 'unduh', label: `Unduh Excel ${monthName(p.ym)}`, run: () => { setMenu(false); p.onDownload(); } },
              ]} />
            </>
          )}
        </div>
        <button type="button" className="kbi-sd-btn kbi-sd-btn--big kbi-sd-btn--solid" aria-label="Transfer" onClick={p.onTransfer}><ArrowLeftRight size={16} /><span className="kbi-bk-hide-sm">Transfer</span></button>
      </header>

      {first && (
        <div className="kbi-bk-todo">
          <button type="button" className="kbi-bk-todo__bar" aria-expanded={todoOpen} onClick={() => setTodoOpen(!todoOpen)}>
            <b className="kbi-sd-num">{p.todos.length}</b>
            <span><strong>{p.todos.length} hal perlu dibereskan</strong><span className="kbi-bk-hide-sm"> · paling penting: {first.title}</span></span>
            <em>{todoOpen ? 'Tutup' : 'Lihat semua'}</em>
          </button>
          {todoOpen && (
            <ul>
              {p.todos.map((t) => (
                <li key={t.key}>
                  <i data-tone={t.tone} />
                  <span>{t.title}</span>
                  <button type="button" className="kbi-sd-btn" onClick={t.run}>{t.cta}</button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="kbi-bk-cards">
        {p.cards.map((c) => (
          <section key={c.kas} className="kbi-bk-card" data-kas={c.kas} data-bad={!p.loading && c.check.bad ? '' : undefined} aria-label={c.name}>
            <div className="kbi-bk-card__top">
              <div className="kbi-bk-card__name"><i>{c.kas === 'idr' ? 'Rp' : 'NT$'}</i><span>{c.name}</span><small className="kbi-sd-num">{c.code}</small></div>
              <p>Saldo di buku, {shortDate(p.upto)}</p>
              <b className="kbi-sd-num" data-minus={c.bal < 0 || undefined}>{p.loading ? '…' : moneyText(c.kas, c.bal)}</b>
              <p className="kbi-sd-num">
                {monthName(p.ym).split(' ')[0]} <span data-tone="green">+{moneyText(c.kas, c.in)}</span> masuk · <span data-tone="red">-{moneyText(c.kas, c.out)}</span> keluar
                {c.kas === 'idr' && <span className="kbi-bk-hide-sm"> · nilai di buku {ntdText(c.ntdBook, true)}</span>}
              </p>
            </div>
            <div className="kbi-bk-card__banks">
              <p>Rekening{c.check.date ? ` · saldo saat dicocokkan ${shortDate(c.check.date)}` : ''}</p>
              {c.check.banks.length ? c.check.banks.map((b) => (
                <div key={b.id}><span className="kbi-sd-cut">{b.name}{b.date && b.date !== c.check.date ? <small> · {shortDate(b.date)}</small> : null}</span><span className="kbi-sd-num">{b.value === undefined ? 'belum dicek' : moneyText(c.kas, b.value)}</span></div>
              )) : <div><span>Belum ada rekening.</span><button type="button" className="kbi-sd-link" onClick={p.onBanks}>Tambah</button></div>}
            </div>
            <footer className="kbi-bk-card__foot">
              <div>
                <p>Rekening dibanding buku{!p.loading && c.check.bad ? ' · perlu dicari' : ''}</p>
                <b className="kbi-sd-num">{p.loading ? '…' : diffText(c, p.upto, p.today)}</b>
                {!p.loading && diffNote(c.check) && <p>{diffNote(c.check)}</p>}
              </div>
              {c.kas === 'idr' && p.canKurs && <button type="button" className="kbi-sd-btn kbi-sd-btn--big" onClick={p.onKurs}>Revaluasi kurs</button>}
              <button type="button" className="kbi-sd-btn kbi-sd-btn--big kbi-sd-btn--solid" onClick={() => p.onCheck(c.kas)}>Cocokkan saldo</button>
            </footer>
          </section>
        ))}
      </div>

      <div className="kbi-bk-lower">
        <section className="kbi-bk-cal" aria-label="Kalender kas">
          <div className="kbi-bk-cal__head">
            <h2>Kalender kas</h2>
            <div className="kbi-sd-seg" role="group" aria-label="Kas yang ditampilkan">
              {([['all', 'Semua (NTD)'], ['ntd', 'Kas NTD'], ['idr', 'Kas Rupiah']] as [View, string][]).map(([v, t]) => (
                <button key={v} type="button" aria-pressed={p.view === v} onClick={() => p.setView(v)}>{t}</button>
              ))}
            </div>
          </div>
          <div className="kbi-bk-grid">
            {['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'].map((w) => <span key={w} className="kbi-bk-wd">{w}</span>)}
            {cells.map((d, i) => {
              if (!d) return <span key={`x${i}`} />;
              const iso = `${p.ym}-${String(d).padStart(2, '0')}`;
              const future = iso > p.today, info = p.days[d], v = valueOf(p.view, info);
              const heat = !v ? undefined : `${v > 0 ? 'in' : 'out'}${Math.abs(v) / biggest > 0.5 ? 3 : Math.abs(v) / biggest > 0.15 ? 2 : 1}`;
              const mark = iso === `${p.ym}-${String(cells.filter(Boolean).length).padStart(2, '0')}` && p.ym >= thisYm ? 'Revaluasi & cocokkan' : '';
              return (
                <button
                  key={d} type="button" className="kbi-bk-day" disabled={future} aria-pressed={p.day === d}
                  data-heat={heat} data-today={iso === p.today || undefined} data-future={future || undefined}
                  aria-label={`${d} ${monthName(p.ym)}${info ? `, ${info.n} transaksi, ${shortText(unit, v) || 'nol'}` : ', tidak ada transaksi'}`}
                  onClick={() => p.setDay(d)}
                >
                  <span className="kbi-bk-day__d kbi-sd-num">{d}{iso === p.today && <small>hari ini</small>}</span>
                  <span className="kbi-bk-day__v kbi-sd-num" aria-hidden="true">{!future && <><span className="kbi-bk-hide-sm">{shortText(unit, v, true)}</span><span className="kbi-bk-only-sm">{tinyText(unit, v)}</span></>}</span>
                  {mark && <span className="kbi-bk-day__m">{mark}</span>}
                </button>
              );
            })}
          </div>
          <div className="kbi-bk-legend">
            <span><i data-heat="in2" />lebih banyak masuk</span>
            <span><i data-heat="out2" />lebih banyak keluar</span>
            <span>angka dalam {unit === 'idr' ? 'Rupiah' : 'NT$'}{p.view === 'all' ? ', Rupiah dihitung dengan nilai di buku' : ''} · warna makin tua = makin besar</span>
          </div>
        </section>

        <section ref={sidePanel} className="kbi-bk-daylist" aria-label={p.day ? 'Transaksi hari terpilih' : 'Semua mutasi bulan ini'}>
          <div className="kbi-bk-daylist__head">
            {p.day ? (
              <>
                <h2>{dayTitle(p.ym, p.day)}</h2>
                <p className="kbi-sd-num">{dayInfo?.n ? `${dayInfo.n} transaksi · ${dayNet >= 0 ? '+' : '-'}${moneyText(unit, Math.abs(dayNet))} bersih` : 'Tidak ada uang masuk atau keluar.'}</p>
              </>
            ) : (
              <>
                <h2>Semua mutasi {monthName(p.ym)}</h2>
                <label className="kbi-sd-search kbi-bk-search">
                  <Search size={15} aria-hidden="true" />
                  <span className="kbi-bk-vh">Cari mutasi</span>
                  <input value={q} placeholder="Cari keterangan, SO, PO, jurnal" onChange={(e) => setQ(e.target.value)} />
                </label>
              </>
            )}
          </div>
          <div className="kbi-bk-rows">
            {shown.map((l, i) => {
              const v = l.kas === 'idr' ? l.idr : l.ntd;
              const head = !p.day && (i === 0 || shown[i - 1].date !== l.date);
              return (
                <React.Fragment key={l.id}>
                  {head && <div className="kbi-bk-rows__date">{dayTitle(p.ym, Number(l.date.slice(8, 10)))}</div>}
                  <button type="button" className="kbi-bk-row" aria-pressed={p.openId === l.id} onClick={() => p.onOpen(l)}>
                    <span><span className="kbi-sd-cut">{l.title}</span><small className="kbi-sd-cut">{l.journalId}</small></span>
                    <span>
                      <b className="kbi-sd-num" data-tone={v > 0 ? 'green' : 'red'}>{v > 0 ? '+' : '-'}{moneyText(l.kas, Math.abs(v))}</b>
                      <small data-kas={l.kas}>{l.kas === 'idr' ? 'Kas Rupiah' : 'Kas NTD'}</small>
                    </span>
                  </button>
                </React.Fragment>
              );
            })}
            {!shown.length && <p className="kbi-bk-none">{p.loading ? 'Memuat…' : p.day ? 'Tidak ada transaksi di tanggal ini.' : 'Tidak ada yang cocok.'}</p>}
          </div>
          <div className="kbi-bk-daylist__foot">
            {p.day
              ? <button type="button" className="kbi-sd-link" onClick={() => p.setDay(0)}>Lihat semua mutasi {monthName(p.ym).split(' ')[0]} ({monthLines.length})</button>
              : <button type="button" className="kbi-sd-link" onClick={() => p.setDay(-1)}>Kembali ke kalender</button>}
          </div>
        </section>
      </div>
    </div>
  );
};
