// Pesanan kangenbukuindo.com <-> ERP. Aturannya di src/lib/website-order.ts, pengirimnya inc/erp.php di tema website.
//
// Masuk : POST /api/website/order (fungsi websiteOrder). Pesanan baru jadi SO draft `web_<id>`; pesanan batal ikut membatalkan draftnya.
// Keluar: SO yang dibatalkan di ERP diteruskan ke POST /wp-json/kbi/v1/erp-batal (fungsi cancelWebsiteOrder).
// Dua arah memakai kunci yang sama, WEBSITE_ORDER_KEY (npm run website:setup). Arahnya ikut ditandatangani, jadi kiriman
// ke satu arah tidak bisa dipakai untuk arah lain. Log tidak memuat data pembeli.
import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import type { DocumentSnapshot } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { getApps } from 'firebase-admin/app';
import appletConfig from '../../firebase-applet-config.json';
import type { Book } from '../types';
import { buildWebDraft, readWebOrder, shouldCancelWeb, webCancelEffect, webIds, webOrderDocId, type WebOrder } from '../lib/website-order';
import { getDb, Timestamp } from './firestore-admin';

const MAX_AGE_S = 300;
const key = () => (process.env.WEBSITE_ORDER_KEY || '').trim();
const site = () => process.env.WEBSITE_URL || 'https://kangenbukuindo.com';
const order = (id: string) => getDb().doc(`salesOrders/${id}`);

export const signWebsite = (to: 'erp' | 'web', time: string, body: string | Buffer, secret = key()): string =>
  crypto.createHmac('sha256', secret).update(`${to}.${time}.`).update(body).digest('hex');

const signed = (req: Request, body: Buffer): boolean => {
  const time = String(req.headers['x-kbi-time'] || ''), sign = String(req.headers['x-kbi-sign'] || '');
  if (!/^\d{10}$/.test(time) || !/^[a-f0-9]{64}$/.test(sign) || Math.abs(Date.now() / 1000 - Number(time)) > MAX_AGE_S) return false;
  return crypto.timingSafeEqual(Buffer.from(sign, 'hex'), Buffer.from(signWebsite('erp', time, body), 'hex'));
};

/** Foto fapiao atau alamat, disimpan di tempat yang sama dengan foto dari form order */
const storePhoto = async (jpg: Buffer): Promise<string> => {
  const path = `sales-photos/web_${Date.now()}_${crypto.randomBytes(8).toString('hex')}.jpg`, token = crypto.randomUUID();
  await getStorage(getApps()[0]).bucket(appletConfig.storageBucket).file(path)
    .save(jpg, { resumable: false, contentType: 'image/jpeg', metadata: { metadata: { firebaseStorageDownloadTokens: token } } });
  return `https://firebasestorage.googleapis.com/v0/b/${appletConfig.storageBucket}/o/${encodeURIComponent(path)}?alt=media&token=${token}`;
};
export const website = { storePhoto };

const readPhoto = (raw: unknown): Buffer | null => {
  if (typeof raw !== 'string' || !raw) return null;
  const jpg = Buffer.from(raw, 'base64');
  return jpg.length > 100 && jpg.length < 10 * 1024 * 1024 && jpg.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ? jpg : null;
};

/** Hanya buku yang mungkin cocok, supaya seluruh katalog tidak dibaca untuk setiap pesanan */
const candidates = async (o: WebOrder): Promise<Book[]> => {
  const found = new Map<string, Book>(), catalog = getDb().collection('catalog');
  const look = async (field: string, values: string[]) => {
    for (let i = 0; i < values.length; i += 30) (await catalog.where(field, 'in', values.slice(i, i + 30)).get()).docs.forEach((d) => found.set(d.id, { ...d.data(), id: d.id } as Book));
  };
  await look('websiteId', [...new Set(o.lines.flatMap(webIds))]);
  await look('bookNameLower', [...new Set(o.lines.map((l) => l.name.toLowerCase()))]);
  return [...found.values()];
};

const prepare = async (o: WebOrder) => {
  const books = await candidates(o), cogs = new Map<string, number>();
  for (const b of books) cogs.set(b.id, (await getDb().collection('inventory').where('bookId', '==', b.id).limit(1).get()).docs[0]?.data().movingAverageCost || 0);
  const couriers = (await getDb().collection('categories').get()).docs.filter((d) => d.id.startsWith('config_logistik_') && !d.data().hidden).map((d) => String(d.data().name || ''));
  return buildWebDraft(o, books, (id) => cogs.get(id) || 0, couriers);
};

const create = async (o: WebOrder, photo: unknown) => {
  const ref = order(webOrderDocId(o.id)), had = await ref.get();
  if (had.exists) return { result: 'ada', code: had.data()!.orderCode };
  const fields = await prepare(o);
  let addressPhotoUrl = '';
  if (photo) {
    const jpg = readPhoto(photo);
    try { if (!jpg) throw new Error('bukan JPG'); addressPhotoUrl = await website.storePhoto(jpg); } catch (e: any) {
      console.warn(`Pesanan website ${o.id}: foto tidak tersimpan (${e?.code || e?.message})`);
      fields.customerNote = [fields.customerNote, 'Foto alamat ada di WooCommerce'].filter(Boolean).join('\n');
    }
  }
  const day = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' }).slice(2).replace(/-/g, ''), counter = getDb().doc(`counters/S_${day}`);
  // Nomor SO dan draftnya disimpan bersama: kiriman ganda tidak membuat dua SO dan tidak melompati nomor
  return getDb().runTransaction(async (tx) => {
    const [now, count] = await Promise.all([tx.get(ref), tx.get(counter)]);
    if (now.exists) return { result: 'ada', code: now.data()!.orderCode };
    const value = (count.data()?.value || 0) + 1, code = `#S${day}${String(value).padStart(3, '0')}`, at = Timestamp.now();
    tx.set(counter, { value });
    tx.set(ref, { id: ref.id, orderCode: code, orderDate: o.createdAt ? Timestamp.fromMillis(o.createdAt * 1000) : at, ...fields, addressPhotoUrl, createdAt: at, updatedAt: at });
    return { result: 'dibuat', code };
  });
};

const cancel = async (o: WebOrder) => {
  const ref = order(webOrderDocId(o.id));
  return getDb().runTransaction(async (tx) => {
    const snap: DocumentSnapshot = await tx.get(ref), so = snap.data() as any;
    if (!so) return { result: 'tidak-ada', code: '' };
    const effect = webCancelEffect(so), at = Timestamp.now();
    if (effect !== 'none' && so.websiteOrder?.cancelledBy !== 'website') {
      tx.update(ref, { 'websiteOrder.cancelledBy': 'website', 'websiteOrder.cancelledAt': at, updatedAt: at, ...(effect === 'cancel' ? { status: 'cancelled', cancelledAt: at } : {}) });
    }
    return { result: effect === 'warn' ? 'diperingatkan' : 'batal', code: so.orderCode };
  });
};

export async function websiteOrderHandler(req: Request, res: Response): Promise<void> {
  res.set('Cache-Control', 'no-store');
  const body: Buffer | undefined = (req as any).rawBody;
  if (req.method !== 'POST' || !body) { res.status(405).json({ error: 'Hanya POST' }); return; }
  if (!key()) { console.error('WEBSITE_ORDER_KEY belum diisi'); res.status(500).json({ error: 'Kunci belum diisi' }); return; }
  if (!signed(req, body)) { res.status(401).json({ error: 'Tanda tangan tidak cocok atau kedaluwarsa' }); return; }
  let raw: any, o: WebOrder;
  try { raw = JSON.parse(body.toString('utf8')); o = readWebOrder(raw.order); } catch (e: any) { res.status(400).json({ error: e.message }); return; }
  try {
    // Website percobaan: semuanya diperiksa, tidak ada yang disimpan
    if (raw.uji === true) { res.json({ result: 'uji', code: '', draft: await prepare(o), photo: !!readPhoto(raw.photo) }); return; }
    const done = o.cancelled ? await cancel(o) : await create(o, raw.photo);
    console.log(`Pesanan website ${o.id}: ${done.result} ${done.code}`);
    res.json(done);
  } catch (e: any) {
    console.error(`Pesanan website ${o.id} gagal:`, e?.code || e?.message);
    res.status(500).json({ error: 'ERP belum bisa menyimpan' });
  }
}

/** Dipanggil setiap SO berubah. Melempar galat kalau website belum bisa dihubungi, supaya Cloud Functions mencobanya lagi. */
export async function cancelWebsiteOrder(id: string, before: any, after: any): Promise<string> {
  if (!shouldCancelWeb(before, after)) return '';
  const ref = order(id), so = (await ref.get()).data() as any, w = so?.websiteOrder;
  // Percobaan ulang bisa datang belakangan: keadaan yang sekarang yang menentukan
  if (!w || so.status !== 'cancelled' || w.cancelledBy === 'website' || w.cancelSync === 'done') return '';
  const note = (cancelSync: string, cancelError = '') => ref.update({ 'websiteOrder.cancelSync': cancelSync, 'websiteOrder.cancelError': cancelError });
  for (const child of so.childOrderIds || []) {
    const c = (await order(child).get()).data();
    if (c && c.status !== 'cancelled') { await note('refused', `${c.orderCode} dari kirim sebagian masih berjalan.`); return 'refused'; }
  }
  await note('waiting');
  const body = JSON.stringify({ id: w.id, code: so.orderCode }), time = String(Math.floor(Date.now() / 1000));
  let status = 0, answer: any = {};
  try {
    const res = await fetch(`${site()}/wp-json/kbi/v1/erp-batal`, {
      method: 'POST', body, redirect: 'error', signal: AbortSignal.timeout(25_000),
      headers: { 'Content-Type': 'application/json', 'X-KBI-Time': time, 'X-KBI-Sign': signWebsite('web', time, body) },
    });
    status = res.status;
    answer = await res.json().catch(() => ({}));
  } catch (e: any) { console.warn(`Website tidak terjangkau: ${e?.name}`); }
  if (status === 200 && answer.result === 'batal') { await note('done'); return 'done'; }
  if (status === 409) { await note('refused', String(answer.pesan || 'Website menolak pembatalan ini.').slice(0, 200)); return 'refused'; }
  await note('failed', 'Website belum bisa dihubungi.');
  throw new Error(`Pembatalan pesanan website ${w.id} gagal (HTTP ${status})`);
}
