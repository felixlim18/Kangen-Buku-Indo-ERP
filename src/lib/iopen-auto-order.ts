// Auto Order iOPEN sisi ERP. Aturan data ada di iopen-order.ts; alur di situs iOPEN ada di extension
// (iopen-order-bg.js / iopen-order.js); penguncian SO dan pencatatan hasil ada di auto-order.ts.
import { doc, setDoc, Timestamp } from 'firebase/firestore';
import { db } from './firebase';
import { buildIopenOrderRequest, isIopenOrderCandidate, isIopenManualCandidate } from './iopen-order';
import { requestIopenOrder, ackIopenResult } from './auto-ship';
import { createAutoOrder, type AutoOrderSettings } from './auto-order';

/** settings/iopenAutoOrder: saklar otomatis. SO yang dibuat sebelum activeFrom tidak diproses otomatis. */
export const IOPEN_AUTO_SETTINGS_DOC = 'iopenAutoOrder';
export interface IopenAutoSettings extends AutoOrderSettings {
  /** Saklar Auto Order FamiStore, di dokumen yang sama (firestore.rules: hanya owner yang mengubah) */
  famistore?: AutoOrderSettings;
}

/** Menyalakan = mulai dari sekarang: SO yang dibuat sebelumnya tidak ikut diproses. `resume` meneruskan batas waktu lama. */
const switchFields = (enabled: boolean, resume: boolean): AutoOrderSettings => ({ enabled, ...(enabled && !resume ? { activeFrom: Timestamp.now() } : {}) });

const save = (fields: IopenAutoSettings, uid: string): Promise<void> =>
  setDoc(doc(db, 'settings', IOPEN_AUTO_SETTINGS_DOC), { ...fields, updatedAt: Timestamp.now(), updatedBy: uid }, { merge: true });

export const setIopenAuto = (enabled: boolean, uid: string, resume = false): Promise<void> => save(switchFields(enabled, resume), uid);
export const setFamistoreAuto = (enabled: boolean, uid: string, resume = false): Promise<void> => save({ famistore: switchFields(enabled, resume) }, uid);

export const iopenAuto = createAutoOrder({
  name: 'iOPEN',
  field: 'iopenAutoOrder',
  needs: 'Direct Order, 7-Eleven, COD',
  isCandidate: isIopenOrderCandidate,
  isManualCandidate: isIopenManualCandidate,
  build: buildIopenOrderRequest,
  request: requestIopenOrder,
  ack: ackIopenResult,
});
