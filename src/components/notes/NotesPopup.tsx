import React, { useEffect, useId, useRef, useState } from 'react';
import { getDocsFromServer } from 'firebase/firestore';
import { Check, SquareCheck } from 'lucide-react';
import { registerModal, unregisterModal } from '../../lib/modal-stack';
import { NOTE_NAME, noteFrom, openNotesFor } from '../../lib/notes';
import { notesRef, setNoteDone, useNotes } from '../../lib/use-notes';
import type { DashboardNote } from '../../types';

/** Kembali ke ERP setelah selama ini ditinggal dihitung membuka ERP lagi (HP dan laptop jarang memuat ulang halaman). */
const AWAY_MS = 30 * 60 * 1000;

/** Muncul saat ERP dibuka kalau ada catatan untuk saya yang belum selesai. Catatan yang masuk sesudahnya hanya menambah angka merah. */
export const NotesPopup: React.FC<{ onOpenNotes: () => void }> = ({ onOpenNotes }) => {
  const { me, myName, notes, canOpen } = useNotes();
  // Isinya dikunci saat dibuka, supaya yang baru dicentang tetap terlihat dan bisa dibatalkan.
  const [ids, setIds] = useState<string[] | null>(null);
  const [failed, setFailed] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const modalId = useId();

  useEffect(() => {
    if (!me) { setIds(null); return; }
    let alive = true, hiddenAt = 0;
    // Dibaca dari server, bukan simpanan di perangkat: simpanan bisa memuat catatan yang sudah dicentang orang lain.
    const check = () => getDocsFromServer(notesRef()).then((s) => {
      if (!alive) return;
      const open = openNotesFor(s.docs.map((d) => ({ ...d.data(), id: d.id }) as DashboardNote), me).map((n) => n.id);
      setFailed(false);
      setIds(open.length ? open : null);
    }).catch((err) => console.error('Catatan tidak bisa dicek', err));
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') hiddenAt = Date.now();
      else if (hiddenAt && Date.now() - hiddenAt >= AWAY_MS) check();
    };
    check();
    document.addEventListener('visibilitychange', onVisibility);
    return () => { alive = false; document.removeEventListener('visibilitychange', onVisibility); };
  }, [me]);

  const rows = ids ? ids.map((id) => notes.find((n) => n.id === id)).filter((n): n is DashboardNote => !!n) : [];
  const shown = !!me && rows.length > 0;
  const close = () => setIds(null);

  useEffect(() => {
    if (!shown) return;
    registerModal({ id: modalId, onClose: close });
    panel.current?.focus();
    return () => unregisterModal(modalId);
  }, [shown, modalId]);

  if (!me || !shown) return null;
  const left = rows.filter((n) => !n.read).length;
  const toggle = (n: DashboardNote) => {
    setFailed(false);
    setNoteDone(n.id, !n.read, myName || NOTE_NAME[me]).catch((err) => { console.error('Centang gagal disimpan', err); setFailed(true); });
  };
  const btn = "flex-1 sm:flex-none h-[50px] sm:h-[46px] px-5 rounded-xl text-sm font-semibold cursor-pointer transition-colors";

  return (
    <div className="fixed inset-0 z-[200] flex items-end sm:items-center justify-center pt-14 sm:p-6 bg-[#11141a]/60 font-['Lexend']">
      <div ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={`${modalId}-t`}
        className="w-full sm:max-w-[520px] max-h-full flex flex-col bg-white dark:bg-neutral-900 text-[#16181b] dark:text-neutral-100 rounded-t-[20px] sm:rounded-[18px] overflow-hidden shadow-2xl outline-none">
        <div className="px-6 pt-6 pb-4 shrink-0">
          <h2 id={`${modalId}-t`} className="m-0 text-[21px] leading-tight font-semibold tracking-tight">Catatan untuk {NOTE_NAME[me]}</h2>
          <p className="m-0 mt-1.5 text-sm text-neutral-600 dark:text-neutral-400" aria-live="polite">{left ? `${left} catatan belum selesai` : 'Semua catatan sudah selesai'}</p>
        </div>
        <div className={`flex items-center gap-2.5 px-6 py-2.5 text-sm font-medium shrink-0 ${me === 'felix' ? 'bg-[#f0ecfa] text-[#5b3fa8] dark:bg-violet-950/50 dark:text-violet-300' : 'bg-[#e8f2f9] text-[#17587f] dark:bg-sky-950/50 dark:text-sky-300'}`}>
          <SquareCheck className="w-[18px] h-[18px] shrink-0" aria-hidden="true" />
          <span>Tekan centang jika sudah selesai</span>
        </div>
        <div className="flex-1 min-h-0 sm:max-h-[330px] overflow-y-auto">
          {rows.map((n) => (
            <div key={n.id} className="flex items-start gap-1.5 pl-3.5 pr-6 py-3.5 border-b border-neutral-100 dark:border-neutral-800">
              <button type="button" role="checkbox" aria-checked={n.read} aria-label={`Selesai: ${n.txt}`} onClick={() => toggle(n)}
                className="group shrink-0 w-12 h-11 -mt-1 p-0 border-0 bg-transparent flex items-center justify-center cursor-pointer">
                <span className={`w-[30px] h-[30px] rounded-[9px] border-2 flex items-center justify-center text-white transition-colors ${n.read ? 'bg-[#2f7a52] border-[#2f7a52]' : 'bg-white dark:bg-neutral-900 border-neutral-500 group-hover:border-[#2f7a52]'}`}>
                  {n.read && <Check className="w-[18px] h-[18px]" strokeWidth={3} aria-hidden="true" />}
                </span>
              </button>
              <div className="flex-1 min-w-0">
                <div className={`text-[15px] leading-normal whitespace-pre-wrap [overflow-wrap:anywhere] ${n.read ? 'line-through text-neutral-500 dark:text-neutral-400' : ''}`}>{n.txt}</div>
                <div className="mt-1 text-[13px] text-neutral-500 dark:text-neutral-400">{n.read ? 'Selesai. Tekan lagi untuk membatalkan.' : `Dari ${n.authorName || NOTE_NAME[noteFrom(n)]}, ${n.when}`}</div>
              </div>
            </div>
          ))}
        </div>
        {failed && <p role="alert" className="m-0 px-6 pt-3 text-sm text-[#b4232f] dark:text-red-400 shrink-0">Belum tersimpan. Coba tekan lagi.</p>}
        <div className="flex sm:justify-end gap-2.5 px-5 sm:px-6 pt-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] shrink-0">
          <button type="button" onClick={close} className={`${btn} border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800`}>{left ? 'Nanti saja' : 'Tutup'}</button>
          {canOpen && <button type="button" onClick={() => { close(); onOpenNotes(); }} className={`${btn} border-0 bg-[#2b5a9e] hover:bg-[#22487e] text-white`}>Buka Catatan</button>}
        </div>
      </div>
    </div>
  );
};
