// Claude Duet: membaca koleksi Firestore. Dipakai duet-check, duet-posting, dan duet-read.
import { getDb } from './firestore-admin';

export const db = () => getDb();
/** Foto alamat dan sampul disimpan sebagai base64 di dalam dokumen. Dibuang begitu dibaca supaya memori fungsi cukup. */
const slim = (v: any): any => {
  if (typeof v === 'string') return v.length > 500 && v.startsWith('data:') ? 'data:' : v;
  if (Array.isArray(v)) return v.map(slim);
  if (!v || typeof v !== 'object' || (Object.getPrototypeOf(v) !== Object.prototype && Object.getPrototypeOf(v) !== null)) return v; // Timestamp dibiarkan
  for (const k of Object.keys(v)) v[k] = slim(v[k]);
  return v;
};
export const all = async (name: string): Promise<any[]> => {
  const out: any[] = [];
  for await (const d of db().collection(name).stream() as AsyncIterable<any>) out.push({ ...slim(d.data()), id: d.id });
  return out;
};
