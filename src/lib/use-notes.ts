import { useEffect, useMemo, useState } from 'react';
import { collection, deleteDoc, deleteField, doc, onSnapshot, setDoc, Timestamp, updateDoc } from 'firebase/firestore';
import { db } from './firebase';
import { useAuth } from './auth-context';
import { noteTime, openNotesFor, sideOf, type NoteSide } from './notes';
import type { DashboardNote } from '../types';

export const notesRef = () => collection(db, 'dashboardNotes');

/** Dipakai pop up, menu, dan Dashboard sekaligus; Firestore memakai satu sambungan yang sama untuk semuanya. */
export function useNotes() {
  const { profile } = useAuth();
  const me = sideOf(profile?.role);
  const [notes, setNotes] = useState<DashboardNote[]>([]);
  useEffect(() => {
    if (!me) { setNotes([]); return; }
    return onSnapshot(notesRef(), (s) => setNotes(s.docs.map((d) => ({ ...d.data(), id: d.id }) as DashboardNote)),
      (err) => console.error('Catatan tidak terbaca', err));
  }, [me]);
  const left = useMemo(() => (me ? openNotesFor(notes, me).length : 0), [notes, me]);
  const canOpen = profile?.role === 'owner' || (!!me && !!profile?.permissions?.['dashboard'] && profile.permissions['dashboard.catatan'] !== false);
  return { me, myName: profile?.displayName || '', notes, left, canOpen };
}

/** setDoc dengan id sendiri, bukan addDoc: kalau koneksi putus dan kiriman diulang, addDoc ditolak ("sudah ada") padahal catatannya tersimpan. */
export const addNote = (to: NoteSide, from: NoteSide, authorName: string, txt: string) =>
  setDoc(doc(notesRef()), { txt, to, who: from, authorName, when: noteTime(new Date()), pin: false, read: false, createdAt: Timestamp.now() });

export const setNoteDone = (id: string, done: boolean, by: string) =>
  updateDoc(doc(notesRef(), id), done ? { read: true, doneAt: Timestamp.now(), doneBy: by } : { read: false, doneAt: deleteField(), doneBy: deleteField() });

export const deleteNote = (id: string) => deleteDoc(doc(notesRef(), id));
