// Baca dan tulis daftar pilihan di Pengaturan. Semua fungsi tulis melempar error kalau gagal (pesannya lewat `explainError`)
// dan mengembalikan cara mengurungkannya.
import { useEffect, useState } from 'react';
import {
  collection, deleteDoc, deleteField, doc, getCountFromServer, getDocsFromServer, onSnapshot, query, setDoc, Timestamp, where, writeBatch,
  type DocumentReference,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  byPosition, channelKind, itemFields, LIST_IDS, LISTS, normalizePlatform, ownsOrder, sharesPlatformName, twinsOf,
  type ListId, type ListItem, type Lists, type OrderKind,
} from './settings-lists';

export type Undo = () => Promise<void>;
export type OngkirConfig = Record<string, { enabled: boolean; enabledAt?: string }>;

export const explainError = (err: any): string => {
  if (err?.code === 'permission-denied') return 'akun ini tidak punya izin.';
  if (err?.code === 'unavailable' || err?.message === 'offline') return 'tidak ada koneksi internet.';
  if (err?.code === 'resource-exhausted') return 'kuota Firestore hari ini habis.';
  return err?.message || String(err);
};

/** Tanpa koneksi, tulis ke Firestore menunggu selamanya; lebih baik langsung dikabari. */
export const requireOnline = () => { if (!navigator.onLine) throw new Error('offline'); };

const itemRef = (list: ListId, id: string) => doc(db, list === 'belanja' ? 'platforms' : 'categories', id);
const ongkirRef = () => doc(db, 'settings', 'ongkir_platform_config');

const EMPTY: Lists = { channel: [], marketplace: [], platform: [], logistik: [], campaign: [], belanja: [] };

/** Semua daftar dan saklar ongkir, langsung dari Firestore. */
export function useLists() {
  const [lists, setLists] = useState<Lists>(EMPTY);
  const [ongkir, setOngkir] = useState<OngkirConfig>({});
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const unsubs = [
      onSnapshot(collection(db, 'categories'), (snap) => {
        const next = { channel: [], marketplace: [], platform: [], logistik: [], campaign: [] } as Omit<Lists, 'belanja'>;
        snap.forEach((d) => {
          const list = LIST_IDS.find((l) => LISTS[l].prefix && d.id.startsWith(LISTS[l].prefix)) as keyof typeof next | undefined;
          if (list) next[list].push({ ...(d.data() as ListItem), id: d.id, name: d.data().name || '', adminFee: Number(d.data().adminFee) || 0 });
        });
        Object.values(next).forEach((l) => l.sort(byPosition));
        setLists((prev) => ({ ...prev, ...next }));
        setReady(true);
      }, (err) => { handleFirestoreError(err, OperationType.LIST, 'categories'); setReady(true); }),
      onSnapshot(collection(db, 'platforms'), (snap) => {
        const belanja = snap.docs.map((d) => ({ ...(d.data() as ListItem), id: d.id, name: d.data().name || '' })).sort(byPosition);
        setLists((prev) => ({ ...prev, belanja }));
      }, (err) => handleFirestoreError(err, OperationType.LIST, 'platforms')),
      onSnapshot(ongkirRef(), (snap) => setOngkir(snap.data()?.platforms || {}), (err) => handleFirestoreError(err, OperationType.GET, 'settings/ongkir_platform_config')),
    ];
    return () => unsubs.forEach((u) => u());
  }, []);
  return { lists, ongkir, ready };
}

const count = async (col: string, ...conds: [string, unknown][]) =>
  (await getCountFromServer(query(collection(db, col), ...conds.map(([f, v]) => where(f, '==', v))))).data().count;

const BUYER: Record<OrderKind, string> = { 'Direct Order': 'langsung', Marketplace: 'marketplace', Reseller: 'reseller' };

/** Berapa order atau PO memakai item ini. Dihitung server, jadi tidak mengunduh ordernya. */
export async function countUsage(list: ListId, item: ListItem, lists: Lists): Promise<number> {
  if (list === 'belanja') return count('purchaseOrders', ['supplierId', item.id]);
  const field = LISTS[list].field!;
  if (sharesPlatformName(list, item, lists)) {
    const asMarketplace = await count('salesOrders', [field, item.name], ['buyerType', 'marketplace']);
    return list === 'marketplace' ? asMarketplace : (await count('salesOrders', [field, item.name])) - asMarketplace;
  }
  const twins = twinsOf(list, item, lists);
  const own = (t: ListItem) => count('salesOrders', [field, item.name], ['buyerType', BUYER[channelKind(t)]]);
  if (twins.length > 1 && twins[0].id !== item.id) return own(item);
  const total = await count('salesOrders', [field, item.name]);
  if (twins.length > 1) return total - (await Promise.all(twins.slice(1).map(own))).reduce((a, b) => a + b, 0);
  return list === 'campaign' ? total + await count('adsPurchases', ['platform', item.name]) : total;
}

interface Change { ref: DocumentReference; next: Record<string, any>; prev: Record<string, any> }

/** Ditulis berurutan per 400 dokumen. Kalau terputus di tengah, menyimpan lagi melanjutkan sisanya karena item-nya sendiri ditulis terakhir. */
const commit = async (changes: Change[], side: 'next' | 'prev') => {
  requireOnline();
  for (let i = 0; i < changes.length; i += 400) {
    const batch = writeBatch(db);
    // set+merge hanya untuk settings: dokumennya bisa belum ada, dan nama platform boleh berisi titik
    changes.slice(i, i + 400).forEach((c) => (c.ref.path.startsWith('settings/') ? batch.set(c.ref, c[side], { merge: true }) : batch.update(c.ref, c[side])));
    await batch.commit();
  }
};

const apply = async (changes: Change[]): Promise<Undo> => {
  await commit(changes, 'next');
  return () => commit(changes, 'prev');
};

/** Perubahan satu dokumen; kolom yang tadinya kosong dihapus lagi saat diurungkan. */
const change = (ref: DocumentReference, before: Record<string, any>, next: Record<string, any>): Change => ({
  ref, next, prev: Object.fromEntries(Object.keys(next).map((k) => [k, before[k] === undefined ? deleteField() : before[k]])),
});

const ongkirChange = (ongkir: OngkirConfig, names: string[], value: OngkirConfig[string]): Change => ({
  ref: ongkirRef(),
  next: { platforms: Object.fromEntries(names.map((n) => [n, value])) },
  prev: { platforms: Object.fromEntries(names.map((n) => [n, ongkir[n] || deleteField()])) },
});

/** Sinkron Ongkos Kirim membaca saklar dari nama yang sudah dibakukan, bukan dari kolom ongkosKirim di item. */
export const isOngkirOn = (ongkir: OngkirConfig, name: string) => !!ongkir[normalizePlatform(name)]?.enabled;
const ongkirNames = (name: string) => [...new Set([normalizePlatform(name), name.trim()])];
const ongkirValue = (ongkir: OngkirConfig, name: string, enabled: boolean) => {
  const old = ongkir[normalizePlatform(name)];
  // Hanya order yang dibuat setelah dinyalakan yang ikut dicatat
  return { enabled, enabledAt: enabled && !old?.enabled ? new Date().toISOString() : old?.enabledAt || new Date().toISOString() };
};

export async function addItem(list: ListId, item: ListItem, lists: Lists, ongkir: OngkirConfig): Promise<Undo> {
  requireOnline();
  const ref = itemRef(list, LISTS[list].prefix + doc(collection(db, 'categories')).id);
  const position = Math.max(-1, ...lists[list].map((x) => x.position ?? -1)) + 1;
  await setDoc(ref, { ...itemFields(list, item), position, createdAt: Timestamp.now(), ...(list === 'belanja' ? { id: ref.id } : {}) });
  if (list === 'platform' && !!item.ongkosKirim !== isOngkirOn(ongkir, item.name)) await commit([ongkirChange(ongkir, ongkirNames(item.name), ongkirValue(ongkir, item.name, !!item.ongkosKirim))], 'next');
  return () => deleteDoc(ref);
}

/** Simpan perubahan item. Ganti nama ikut memperbarui order lama yang memakainya; `moved` = jumlah ordernya. */
export async function saveItem(list: ListId, before: ListItem, after: ListItem, lists: Lists, ongkir: OngkirConfig): Promise<{ undo: Undo; moved: number }> {
  requireOnline();
  const name = after.name.trim();
  const { field } = LISTS[list];
  const changes: Change[] = [];
  if (name !== before.name && before.name) {
    if (field) {
      const snap = await getDocsFromServer(query(collection(db, 'salesOrders'), where(field, '==', before.name)));
      snap.forEach((d) => { if (ownsOrder(list, before, lists, { id: d.id, ...d.data() } as any)) changes.push({ ref: d.ref, next: { [field]: name }, prev: { [field]: before.name } }); });
    }
    if (list === 'campaign') {
      (await getDocsFromServer(query(collection(db, 'adsPurchases'), where('platform', '==', before.name))))
        .forEach((d) => changes.push({ ref: d.ref, next: { platform: name }, prev: { platform: before.name } }));
    }
  }
  const moved = changes.length;
  if (list === 'platform') {
    if (name !== before.name) {
      lists.logistik.filter((l) => l.platforms?.includes(before.name)).forEach((l) =>
        changes.push(change(itemRef('logistik', l.id), l, { platforms: l.platforms!.map((p) => (p === before.name ? name : p)) })));
    }
    const on = !!after.ongkosKirim;
    if (on !== isOngkirOn(ongkir, name) || (name !== before.name && !ongkir[name])) {
      // Nama baru meneruskan waktu mulai nama lama, supaya order sebelum itu tidak mendadak ikut dicatat
      const from = isOngkirOn(ongkir, before.name) && on ? ongkir[normalizePlatform(before.name)] : ongkirValue(ongkir, name, on);
      changes.push(ongkirChange(ongkir, ongkirNames(name), { enabled: on, enabledAt: from.enabledAt || new Date().toISOString() }));
    }
  }
  changes.push(change(itemRef(list, before.id), before, itemFields(list, after)));
  return { undo: await apply(changes), moved };
}

/** Ubah sebagian kolom tanpa mengganti nama (saklar, sembunyikan). */
export const patchItem = (list: ListId, item: ListItem, next: Partial<ListItem>, ongkir: OngkirConfig): Promise<Undo> => apply([
  ...(next.ongkosKirim !== undefined ? [ongkirChange(ongkir, ongkirNames(item.name), ongkirValue(ongkir, item.name, next.ongkosKirim))] : []),
  change(itemRef(list, item.id), item, next),
]);

export const reorderItems = (list: ListId, ordered: ListItem[]): Promise<Undo> =>
  apply(ordered.flatMap((x, position) => (x.position === position ? [] : [change(itemRef(list, x.id), x, { position })])));

export async function removeItem(list: ListId, item: ListItem): Promise<Undo> {
  requireOnline();
  const ref = itemRef(list, item.id);
  const { id, ...data } = item;
  await deleteDoc(ref);
  return () => setDoc(ref, { ...data, ...(list === 'belanja' ? { id } : {}) });
}
