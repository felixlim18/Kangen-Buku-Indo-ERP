// Promo menulis ke Firestore. Hitungannya di promo.ts. SO tidak pernah ikut diubah dari sini.
import { collection, deleteDoc, doc, getDocs, limit, query, setDoc, Timestamp, updateDoc, where } from 'firebase/firestore';
import { logActivity } from './activity-logger';
import { db } from './firebase';
import { floorOf, ruleText, type Promo } from './promo';

const ref = (id: string) => doc(db, 'promos', id);
const log = (p: Promo, action: 'CREATE' | 'UPDATE' | 'DELETE', details: string) =>
  logActivity({ action, entityType: 'PROMO', entityId: p.id, code: p.name, details, sensitive: p.lossBooks > 0 });

/** Simpan promo baru (id kosong) atau perubahannya. Hasilnya id promonya. */
export async function savePromo(p: Promo, titleOf: (id: string) => string): Promise<string> {
  const isNew = !p.id, target = isNew ? doc(collection(db, 'promos')) : ref(p.id), saved: Promo = { ...p, id: target.id, name: p.name.trim() };
  const { id, createdAt, ...data } = saved;
  if (data.type === 'multi') data.value = 0; // lihat Promo.setQty
  data.minPriceCents = floorOf(p);
  await setDoc(target, { ...data, createdAt: createdAt || Timestamp.now(), updatedAt: Timestamp.now() });
  log(saved, isNew ? 'CREATE' : 'UPDATE', `${ruleText(saved, titleOf)}, ${saved.from} sampai ${saved.to}${saved.lossBooks ? `, ${saved.lossBooks} buku rugi` : ''}`);
  return target.id;
}
/** '' = jalankan lagi */
export async function stopPromo(p: Promo, day: string): Promise<void> {
  await updateDoc(ref(p.id), { stoppedOn: day, updatedAt: Timestamp.now() });
  log(p, 'UPDATE', day ? 'Dihentikan' : 'Dijalankan lagi');
}
/** Hanya promo yang belum pernah dipakai order mana pun */
export async function deletePromo(p: Promo): Promise<void> {
  if (!(await getDocs(query(collection(db, 'salesOrders'), where('promoId', '==', p.id), limit(1)))).empty) throw new Error('Promo ini sudah dipakai order, jadi tidak bisa dihapus. Hentikan saja.');
  await deleteDoc(ref(p.id));
  log(p, 'DELETE', 'Dihapus sebelum dipakai');
}
