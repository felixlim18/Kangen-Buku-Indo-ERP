// Laporan > Kegiatan user: siapa mengerjakan apa, jam ramai, jam kerja per orang, dan kegiatan yang perlu dicek owner.
import React, { useEffect, useMemo, useState } from 'react';
import { collection, onSnapshot, query, Timestamp, where } from 'firebase/firestore';
import { ShieldAlert, Search } from 'lucide-react';
import { useAuth } from '../../lib/auth-context';
import { db } from '../../lib/firebase';
import { addDays, dayEnd, dayStart, dayText, spanText } from '../../lib/report';
import {
  accountsOf, ACTION, byDay, clock, ENTITIES, ENTITY, ENTITY_TAB, fromLog, hoursOf, needsCheck, NO_ACT_FILTER, passes, peopleOf, whoOf, withNames, type Account, type Act, type ActFilter,
} from '../../lib/activity-view';
import type { Sheet } from '../../lib/stock-export';
import { todayKey } from './PeriodBar';
import { initials, num } from './pieces';

interface Props {
  setTab?: (t: string) => void;
  exportRef: React.MutableRefObject<(() => { file: string; sheets: Omit<Sheet, 'file'>[] }) | null>;
}

const hhmm = (ms: number) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const actionTone = (a: Act) => (a.action === 'DELETE' ? 'del' : a.action === 'COMPLETE' ? 'ok' : undefined);

export const ActivityReport: React.FC<Props> = ({ setTab, exportRef }) => {
  const today = todayKey();
  const [span, setSpan] = useState({ from: today, to: today });
  const [logs, setLogs] = useState<Act[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [f, setF] = useState<ActFilter>(NO_ACT_FILTER);

  useEffect(() => {
    setState('loading');
    const q = query(collection(db, 'userActivities'),
      where('timestamp', '>=', Timestamp.fromMillis(dayStart(span.from))), where('timestamp', '<=', Timestamp.fromMillis(dayEnd(span.to))));
    return onSnapshot(q, (snap) => { setLogs(snap.docs.map((d) => fromLog(d.id, d.data()))); setState('ready'); },
      (e) => { console.error('Kegiatan user gagal dimuat', e); setState('error'); });
  }, [span.from, span.to]);

  // Semua akun ikut tampil di "Siapa" walau belum ada kegiatan. Hanya owner yang boleh membaca daftar akun; yang lain cukup melihat yang punya kegiatan.
  const isOwner = useAuth().profile?.role === 'owner';
  useEffect(() => {
    if (!isOwner) return;
    return onSnapshot(collection(db, 'authorizedUsers'), (snap) => setAccounts(accountsOf(snap.docs.map((d) => ({ id: d.id, data: d.data() })))),
      (e) => console.error('Daftar akun gagal dimuat', e));
  }, [isOwner]);

  const acts = useMemo(() => withNames(logs, accounts), [logs, accounts]);
  const shown = useMemo(() => acts.filter((a) => passes(a, f)), [acts, f]);
  const people = useMemo(() => peopleOf(acts.filter((a) => passes(a, { ...f, who: '' }))), [acts, f]);
  const everyone = useMemo(() => whoOf(peopleOf(acts), accounts), [acts, accounts]);
  const idle = f.who && !acts.some((a) => a.email === f.who) ? everyone.find((p) => p.email === f.who) : undefined;
  const hours = useMemo(() => hoursOf(shown), [shown]);
  const days = useMemo(() => byDay(shown), [shown]);
  const countBy = (x: Partial<ActFilter>) => acts.filter((a) => passes(a, { ...f, ...x })).length;
  const checkCount = acts.filter((a) => passes(a, { ...f, check: true })).length;
  const oneDay = span.from === span.to;
  const maxHour = Math.max(1, ...hours);

  const quick: [string, string, string][] = [['Hari ini', today, today], ['Kemarin', addDays(today, -1), addDays(today, -1)], ['7 hari', addDays(today, -6), today], ['30 hari', addDays(today, -29), today]];

  exportRef.current = () => ({
    file: `Kegiatan User ${span.from} sd ${span.to}`,
    sheets: [
      { title: 'Kejadian', head: ['Waktu', 'Siapa', 'Jenis', 'Aksi', 'Kode', 'Keterangan', 'Sebelum', 'Sesudah', 'Perlu dicek'],
        rows: [...shown].sort((a, b) => a.ms - b.ms).map((a) => [new Date(a.ms).toLocaleString('id-ID'), a.name, ENTITY[a.entity], ACTION[a.action], a.code, a.details, a.before, a.after, needsCheck(a) ? 'Ya' : '']) },
      { title: 'Per orang per hari', head: ['Siapa', 'Tanggal', 'Mulai', 'Terakhir', 'Kegiatan'],
        rows: people.flatMap((p) => p.days.map((d) => [p.name, d.day, hhmm(d.first), hhmm(d.last), d.n])) },
      { title: 'Per orang', head: ['Siapa', 'Kegiatan', 'SO dikerjakan', 'PO dikerjakan', 'Perlu dicek', 'Hari aktif', 'Rata-rata mulai', 'Rata-rata selesai'],
        rows: people.map((p) => [p.name, p.n, p.so, p.po, p.check, p.days.length, clock(p.start), clock(p.end)]) },
    ],
  });

  return (
    <>
      <section className="kbi-lp-filters" aria-label="Saringan kegiatan">
        <div>
          <b>Tanggal</b>
          {quick.map(([t, from, to]) => <button key={t} type="button" className="kbi-lp-chip" aria-pressed={span.from === from && span.to === to} onClick={() => setSpan({ from, to })}>{t}</button>)}
          <label htmlFor="lp-k-dari" className="vh">Dari</label>
          <input id="lp-k-dari" type="date" className="kbi-lp-field" max={today} value={span.from} onChange={(e) => e.target.value && setSpan((s) => ({ from: e.target.value, to: s.to < e.target.value ? e.target.value : s.to }))} />
          <span className="kbi-lp-soft">sampai</span>
          <label htmlFor="lp-k-sampai" className="vh">Sampai</label>
          <input id="lp-k-sampai" type="date" className="kbi-lp-field" max={today} min={span.from} value={span.to} onChange={(e) => e.target.value && setSpan((s) => ({ ...s, to: e.target.value }))} />
          <div className="kbi-lp-search" style={{ position: 'relative', marginLeft: 'auto' }}>
            <Search size={15} style={{ position: 'absolute', left: 10, top: 12, color: 'var(--sd-soft)' }} aria-hidden="true" />
            <label htmlFor="lp-k-cari" className="vh">Cari kegiatan</label>
            <input id="lp-k-cari" type="search" className="kbi-lp-field" style={{ width: '100%', paddingLeft: 32 }} placeholder="Cari kode SO, nama, keterangan" value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} />
          </div>
        </div>
        <div>
          <b>Siapa</b>
          <button type="button" className="kbi-lp-chip" aria-pressed={!f.who} onClick={() => setF({ ...f, who: '' })}>Semua<span>{num(countBy({ who: '' }))}</span></button>
          {everyone.map((p) => <button key={p.email} type="button" className="kbi-lp-chip" aria-pressed={f.who === p.email} onClick={() => setF({ ...f, who: f.who === p.email ? '' : p.email })}>{p.name}<span>{num(countBy({ who: p.email }))}</span></button>)}
        </div>
        <div>
          <b>Jenis</b>
          <button type="button" className="kbi-lp-chip" aria-pressed={!f.entity} onClick={() => setF({ ...f, entity: '' })}>Semua</button>
          {ENTITIES.map((e) => { const n = countBy({ entity: e }); return (n > 0 || f.entity === e) && <button key={e} type="button" className="kbi-lp-chip" aria-pressed={f.entity === e} onClick={() => setF({ ...f, entity: f.entity === e ? '' : e })}>{ENTITY[e]}<span>{num(n)}</span></button>; })}
          <button type="button" className="kbi-lp-chip" aria-pressed={f.check} onClick={() => setF({ ...f, check: !f.check })} style={{ marginLeft: 'auto' }}>
            <ShieldAlert size={14} style={{ marginRight: 6 }} />Perlu dicek owner<span>{num(checkCount)}</span>
          </button>
        </div>
      </section>

      <div className="kbi-lp-note">
        Sales Order, Piutang, Bank & Kas, penyesuaian stok, dan jurnal manual baru tercatat sejak versi ini dipasang. Sebelumnya yang tercatat hanya Katalog dan Purchase Order.
        &ldquo;Perlu dicek owner&rdquo; = semua yang dihapus, nominal piutang atau harga jual yang diubah, isi SO yang berubah nominalnya, dan jurnal manual.
      </div>

      <div className="kbi-lp-title">
        <h2>{oneDay ? dayText(span.from) : spanText(span)}</h2>
        <span>{state === 'ready' ? `${num(shown.length)} kegiatan` : state === 'error' ? 'Gagal dimuat' : 'Memuat…'}</span>
      </div>

      {state === 'error' && <div className="kbi-lp-note">Kegiatan gagal dimuat. Periksa koneksi lalu pilih tanggal lagi.</div>}

      {state === 'ready' && (
        <>
          <section className="kbi-lp-card" aria-label="Jam ramai">
            <div className="kbi-lp-card__head"><h3>Jam ramai</h3><p>Banyaknya kegiatan per jam{oneDay ? '' : ', semua hari digabung'}.</p></div>
            <div className="kbi-lp-card__body">
              <div className="kbi-lp-heat num">
                {hours.map((n, h) => (
                  <div key={h} title={`${String(h).padStart(2, '0')}:00 – ${num(n)} kegiatan`}>
                    <i style={{ opacity: n ? 0.15 + (n / maxHour) * 0.85 : 0.06 }} />
                    {n > 0 && <b data-dark={n / maxHour > 0.7 || undefined}>{n}</b>}
                    <span>{h}</span>
                  </div>
                ))}
              </div>
            </div>
          </section>

          {people.length > 0 && (
            <section aria-label="Per orang">
              <div className="kbi-lp-people">
                {people.map((p) => {
                  const day = p.days[0];
                  return (
                    <button key={p.email} type="button" className="kbi-lp-person" aria-pressed={f.who === p.email} onClick={() => setF({ ...f, who: f.who === p.email ? '' : p.email })}>
                      <div>
                        <span className="kbi-lp-avatar">{initials(p.name)}</span>
                        <div style={{ minWidth: 0 }}><b style={{ fontWeight: 600 }}>{p.name}</b><div className="kbi-lp-soft" style={{ fontSize: 12.5 }}>{num(p.n)} kegiatan · terakhir {hhmm(p.last)}</div></div>
                      </div>
                      <dl className="num">
                        <dt>{oneDay ? 'Jam kerja' : 'Rata-rata jam'}</dt><dd>{oneDay && day ? `${hhmm(day.first)} – ${hhmm(day.last)}` : `${clock(p.start)} – ${clock(p.end)} · ${p.days.length} hari aktif`}</dd>
                        <dt>Dikerjakan</dt><dd>{num(p.so)} SO · {num(p.po)} PO</dd>
                        <dt>Rincian</dt><dd>{p.byEntity.map((e) => `${ENTITY[e.entity]} ${e.n}`).join(' · ')}</dd>
                        {p.check > 0 && <><dt>Perlu dicek</dt><dd className="kbi-lp-down">{num(p.check)}</dd></>}
                      </dl>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          <section className="kbi-lp-card" aria-label="Kejadian">
            <div className="kbi-lp-card__head"><h3>Kejadian</h3><p>Terbaru di atas.</p></div>
            {days.length ? days.map((d) => (
              <div key={d.day}>
                {!oneDay && <div className="kbi-lp-day">{dayText(d.day)} · {num(d.acts.length)} kegiatan</div>}
                {d.acts.map((a) => (
                  <div key={a.id} className="kbi-lp-act">
                    <time className="num" dateTime={new Date(a.ms).toISOString()}>{hhmm(a.ms)}</time>
                    <span className="kbi-lp-avatar kbi-lp-avatar--small" aria-hidden="true">{initials(a.name)}</span>
                    <div style={{ minWidth: 0 }}>
                      <p><b>{a.name}</b> · {a.code && <b>{a.code} </b>}{a.details || `${ENTITY[a.entity]} ${ACTION[a.action].toLowerCase()}`}</p>
                      <div className="kbi-lp-act__tags">
                        {(a.before || a.after) && <span className="kbi-lp-tag num" data-tone="diff">{a.before && a.after ? `${a.before} → ${a.after}` : a.before ? `Sebelumnya ${a.before}` : a.after}</span>}
                        <span className="kbi-lp-tag">{ENTITY[a.entity]}</span>
                        <span className="kbi-lp-tag" data-tone={actionTone(a)}>{ACTION[a.action]}</span>
                        {needsCheck(a) && <span className="kbi-lp-tag" data-tone="warn">Perlu dicek</span>}
                      </div>
                    </div>
                    {setTab && ENTITY_TAB[a.entity] ? <button type="button" className="kbi-lp-link" style={{ paddingTop: 4 }} onClick={() => setTab(ENTITY_TAB[a.entity]!)}>Buka</button> : <span />}
                  </div>
                ))}
              </div>
            )) : <div className="kbi-lp-card__empty">{idle ? `${idle.name} belum ada kegiatan di tanggal ini.` : acts.length ? 'Tidak ada yang cocok dengan saringan.' : 'Belum ada kegiatan di tanggal ini.'}</div>}
          </section>
        </>
      )}
    </>
  );
};
