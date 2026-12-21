import { db } from './firebase';
import { collection, addDoc, serverTimestamp, doc } from 'firebase/firestore';
import type { ActivityAction, ActivityEntity, UserActivityLog } from '../types';

/**
 * Siapa yang sedang memakai aplikasi. Diisi AuthProvider, supaya fungsi di lib (selesaikan SO, kirim, ubah nominal)
 * bisa mencatat kegiatan tanpa harus menerima data user satu per satu.
 */
interface Actor { email: string; name: string; role: string }
let actor: Actor | null = null;
export const setActivityActor = (a: Actor | null) => { actor = a; };

export interface ActivityInput {
  action: ActivityAction;
  entityType: ActivityEntity;
  entityId: string;
  /** Kode yang dibaca orang, mis. #S2612001 */
  code?: string;
  details?: string;
  before?: string;
  after?: string;
  /** Perlu dicek owner: hapus, ubah harga/nominal, jurnal manual */
  sensitive?: boolean;
}

const clean = (o: Record<string, any>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== ''));
const build = (p: ActivityInput, who: Actor) => clean({
  timestamp: serverTimestamp(),
  userEmail: who.email,
  userDisplayName: who.name || who.email,
  userRole: who.role || 'staff',
  action: p.action,
  entityType: p.entityType,
  entityId: p.entityId,
  code: p.code,
  details: p.details,
  before: p.before,
  after: p.after,
  sensitive: p.sensitive || undefined,
}) as UserActivityLog;

/** Catat satu kegiatan. Tidak pernah melempar error: gagal mencatat tidak boleh menggagalkan pekerjaan aslinya. */
export const logActivity = (p: ActivityInput): void => {
  if (!actor?.email) return;
  addDoc(collection(db, 'userActivities'), build(p, actor)).catch((e) => console.error('Gagal mencatat kegiatan:', e));
};

/** Sama, tapi ikut di dalam batch yang sudah ada */
export const logActivityIn = (batch: { set: (ref: any, data: any) => any }, p: ActivityInput): void => {
  if (!actor?.email) return;
  batch.set(doc(collection(db, 'userActivities')), build(p, actor));
};

/** Cara lama (Katalog, PO, Stok minimum). Nama kosong diganti nama dari profil yang sedang masuk. */
export const logUserActivity = async (
  userEmail: string,
  userDisplayName: string,
  userRole: string,
  action: ActivityAction,
  entityType: ActivityEntity,
  entityId: string,
  details?: string,
  extra: Pick<ActivityInput, 'code' | 'before' | 'after' | 'sensitive'> = {},
) => {
  const email = userEmail || actor?.email || '';
  if (!email) return;
  try {
    await addDoc(collection(db, 'userActivities'), build({ action, entityType, entityId, details, ...extra }, {
      email, name: userDisplayName || (actor?.email === email ? actor.name : '') || email, role: userRole || actor?.role || 'staff',
    }));
  } catch (error) {
    console.error('Error logging user activity:', error);
  }
};

export const logUserActivityBatch = (
  batch: any,
  userEmail: string,
  userDisplayName: string,
  userRole: string,
  action: ActivityAction,
  entityType: ActivityEntity,
  entityId: string,
  details?: string,
) => {
  const email = userEmail || actor?.email || '';
  if (!email) return;
  batch.set(doc(collection(db, 'userActivities')), build({ action, entityType, entityId, details }, {
    email, name: userDisplayName || (actor?.email === email ? actor.name : '') || email, role: userRole || actor?.role || 'staff',
  }));
};
