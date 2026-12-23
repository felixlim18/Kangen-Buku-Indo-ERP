import React, { useState } from 'react';
import { Check, Trash2 } from 'lucide-react';
import { doneLabel, doneNotesFor, NOTE_NAME, noteFrom, openNotesFor, type NoteSide } from '../../lib/notes';
import { addNote, deleteNote, setNoteDone, useNotes } from '../../lib/use-notes';
import type { DashboardNote } from '../../types';

/** Yang sudah selesai terus bertambah; cukup beberapa yang terbaru kecuali diminta semua. */
const DONE_SHOWN = 3;

const NotesCard: React.FC<{ to: NoteSide; me: NoteSide; myName: string; notes: DashboardNote[] }> = ({ to, me, myName, notes }) => {
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [allDone, setAllDone] = useState(false);
  const mine = to === me;
  const open = openNotesFor(notes, to), done = doneNotesFor(notes, to);
  const placeholder = `Tulis catatan untuk ${NOTE_NAME[to]}`;
  const run = (job: Promise<unknown>, message: string, undo?: () => void) => {
    setError('');
    job.catch((err) => { console.error(message, err); setError(message); undo?.(); });
  };
  const send = () => {
    const txt = draft.trim();
    if (!txt) return;
    setDraft('');
    run(addNote(to, me, myName || NOTE_NAME[me], txt), 'Catatan belum terkirim. Coba lagi.', () => setDraft((d) => d || txt));
  };
  const toggle = (n: DashboardNote) => run(setNoteDone(n.id, !n.read, myName || NOTE_NAME[me]), 'Belum tersimpan. Coba tekan lagi.');
  const remove = (n: DashboardNote) => {
    if (window.confirm(`Hapus catatan ini?\n\n${n.txt}`)) run(deleteNote(n.id), 'Catatan belum terhapus. Coba lagi.');
  };

  return (
    <section className="bg-white dark:bg-[#161b22] border border-neutral-200 dark:border-neutral-800 rounded-2xl shadow-xs overflow-hidden text-[#16181b] dark:text-neutral-100">
      <div className="flex items-center gap-2.5 px-5 pt-4 pb-3.5">
        <h3 className="m-0 text-base font-semibold">Catatan untuk {NOTE_NAME[to]}</h3>
        <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold ${to === 'felix' ? 'bg-[#f0ecfa] text-[#5b3fa8] dark:bg-violet-950/50 dark:text-violet-300' : 'bg-[#e8f2f9] text-[#17587f] dark:bg-sky-950/50 dark:text-sky-300'}`}>{open.length} belum selesai</span>
      </div>
      <div className="flex gap-2 px-5 pb-4">
        <input value={draft} onChange={(e) => setDraft(e.target.value)} aria-label={placeholder} placeholder={placeholder}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) send(); }}
          className="flex-1 min-w-0 h-11 px-3.5 border border-neutral-300 dark:border-neutral-700 rounded-[10px] bg-white dark:bg-neutral-900 text-sm outline-none focus:border-[#2b5a9e]" />
        <button type="button" onClick={send} className="h-11 px-4 border-0 rounded-[10px] bg-[#2b5a9e] hover:bg-[#22487e] text-white text-sm font-semibold cursor-pointer transition-colors shrink-0">Kirim</button>
      </div>
      {error && <p role="alert" className="m-0 px-5 pb-3 text-[13px] text-[#b4232f] dark:text-red-400">{error}</p>}
      {mine && open.length > 0 && <p className="m-0 px-5 py-2.5 border-t border-neutral-100 dark:border-neutral-800 bg-[#f6f5f0] dark:bg-neutral-900 text-[13px] text-neutral-600 dark:text-neutral-400">Tekan centang jika sudah selesai.</p>}
      {open.length === 0 && <p className="m-0 px-5 py-7 border-t border-neutral-100 dark:border-neutral-800 text-center text-sm text-neutral-500 dark:text-neutral-400">Tidak ada catatan yang belum selesai.</p>}
      {open.map((n) => (
        <div key={n.id} className="flex items-start gap-2 pl-5 pr-3 py-3 border-t border-neutral-100 dark:border-neutral-800">
          {mine && (
            <button type="button" role="checkbox" aria-checked={false} aria-label={`Selesai: ${n.txt}`} onClick={() => toggle(n)}
              className="group shrink-0 w-11 h-11 -mt-1.5 -ml-2.5 p-0 border-0 bg-transparent flex items-center justify-center cursor-pointer">
              <span className="w-[26px] h-[26px] rounded-lg border-2 border-neutral-500 group-hover:border-[#2f7a52] bg-white dark:bg-neutral-900 transition-colors" />
            </button>
          )}
          <div className="flex-1 min-w-0 pt-0.5">
            <div className="text-sm leading-normal whitespace-pre-wrap [overflow-wrap:anywhere]">{n.txt}</div>
            <div className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">Dari {n.authorName || NOTE_NAME[noteFrom(n)]}, {n.when}</div>
          </div>
          {noteFrom(n) === me && (
            <button type="button" onClick={() => remove(n)} aria-label={`Hapus catatan: ${n.txt}`} title="Hapus"
              className="shrink-0 w-11 h-11 -mt-1.5 p-0 border-0 bg-transparent text-neutral-500 dark:text-neutral-400 hover:text-[#b4232f] flex items-center justify-center cursor-pointer transition-colors">
              <Trash2 className="w-[17px] h-[17px]" aria-hidden="true" />
            </button>
          )}
        </div>
      ))}
      {done.length > 0 && (
        <div className="border-t border-neutral-200 dark:border-neutral-800 bg-[#fbfaf7] dark:bg-neutral-900/60">
          <h4 className="m-0 px-5 pt-3 pb-1.5 text-[13px] font-semibold text-neutral-600 dark:text-neutral-400">Sudah selesai</h4>
          {(allDone ? done : done.slice(0, DONE_SHOWN)).map((n) => (
            <div key={n.id} className="flex items-start gap-3 px-5 pt-2 pb-3">
              <span className="shrink-0 w-[26px] h-[26px] rounded-lg bg-[#2f7a52] text-white flex items-center justify-center" aria-hidden="true"><Check className="w-4 h-4" strokeWidth={3} /></span>
              <div className="flex-1 min-w-0">
                <div className="text-sm leading-normal line-through text-neutral-500 dark:text-neutral-400 whitespace-pre-wrap [overflow-wrap:anywhere]">{n.txt}</div>
                <div className="mt-1 text-xs text-[#2f6b4a] dark:text-emerald-400">{doneLabel(n)}</div>
              </div>
              {mine && <button type="button" onClick={() => toggle(n)} className="shrink-0 min-h-8 px-2.5 border border-neutral-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900 text-xs font-medium text-neutral-700 dark:text-neutral-200 cursor-pointer">Batalkan</button>}
            </div>
          ))}
          {done.length > DONE_SHOWN && (
            <button type="button" onClick={() => setAllDone(!allDone)} aria-expanded={allDone} className="w-full min-h-11 border-0 border-t border-neutral-200 dark:border-neutral-800 bg-transparent text-[13px] font-medium text-[#2b5a9e] dark:text-sky-400 cursor-pointer">
              {allDone ? 'Tampilkan yang terbaru saja' : `Tampilkan semua (${done.length})`}
            </button>
          )}
        </div>
      )}
    </section>
  );
};

/** Dashboard > Catatan. Kartu untuk saya selalu di depan. */
export const NotesPanel: React.FC = () => {
  const { me, myName, notes } = useNotes();
  if (!me) return null;
  const sides: NoteSide[] = me === 'felix' ? ['felix', 'admin'] : ['admin', 'felix'];
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
      {sides.map((to) => <NotesCard key={to} to={to} me={me} myName={myName} notes={notes} />)}
    </div>
  );
};
