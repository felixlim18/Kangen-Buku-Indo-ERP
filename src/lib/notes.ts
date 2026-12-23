// Catatan antara Felix (owner) dan Admin (semua staf). Satu dokumen = satu catatan di dashboardNotes.
// `read` = sudah dicentang selesai. Catatan lama tidak punya `to`: penerimanya lawan dari penulisnya.
import type { DashboardNote } from '../types';

export type NoteSide = 'felix' | 'admin';
export const NOTE_NAME: Record<NoteSide, string> = { felix: 'Felix', admin: 'Admin' };

const other = (s: NoteSide): NoteSide => (s === 'felix' ? 'admin' : 'felix');
export const noteFrom = (n: Pick<DashboardNote, 'who'>): NoteSide => (n.who === 'felix' ? 'felix' : 'admin');
export const noteTo = (n: Pick<DashboardNote, 'who' | 'to'>): NoteSide => n.to ?? other(noteFrom(n));

/** Partner tidak ikut: aturan database hanya membuka catatan untuk owner dan staf. */
export const sideOf = (role?: string | null): NoteSide | null => (role === 'owner' ? 'felix' : role === 'staff' ? 'admin' : null);

const ms = (t: any): number => (typeof t?.toMillis === 'function' ? t.toMillis() : typeof t?.seconds === 'number' ? t.seconds * 1000 : 0);

export const openNotesFor = (notes: DashboardNote[], to: NoteSide) =>
  notes.filter((n) => noteTo(n) === to && !n.read).sort((a, b) => ms(b.createdAt) - ms(a.createdAt));

export const doneNotesFor = (notes: DashboardNote[], to: NoteSide) =>
  notes.filter((n) => noteTo(n) === to && n.read).sort((a, b) => ms(b.doneAt ?? b.createdAt) - ms(a.doneAt ?? a.createdAt));

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
/** "24 Des, 09:12" */
export const noteTime = (d: Date) => `${d.getDate()} ${MONTHS[d.getMonth()]}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

/** Catatan lama yang sudah dibaca tidak menyimpan siapa dan kapan. */
export const doneLabel = (n: DashboardNote) =>
  n.doneAt ? `Dicentang ${n.doneBy || NOTE_NAME[noteTo(n)]}, ${noteTime(new Date(ms(n.doneAt)))}` : 'Sudah selesai';
