// Potongan FamiStore (好賣+): ongkir seller dan biaya transfer bank dipotong sebelum uangnya masuk ke bank, sedangkan
// pelunasan dicatat penuh (dikurangi biaya platform kalau SO-nya punya). Tiap pencairan dicatat sekali: ongkir ke Ongkir Transfer, biaya transfer ke Beban Lainnya.
// Penandanya settings/famistorePayouts, jadi pencairan yang biayanya dibatalkan Felix tidak dicatat lagi.
import { collection, doc, getDoc, getDocs, query, runTransaction, Timestamp, where } from 'firebase/firestore';
import type { SalesOrder } from '../types';
import { logActivity } from './activity-logger';
import { requestFamiPayouts, type FamiPayout } from './auto-ship';
import { ntExact, payoutLines, payoutText } from './expense-list';
import { assertOpen, at, KAS_ACC, nextCode, payLines, putOngkir } from './expense-posting';
import { db } from './firebase';
import { AUTO_ACCOUNTS, ensureAutoAccountExists } from './journalAuto';
import { getNextJournalIds } from './journalUtils';
import { dayText } from './report';

const plain = (code: any) => String(code || '').replace(/^#+/, '').trim();
const markRef = () => doc(db, 'settings', 'famistorePayouts');
const inList = async (name: string, field: string, values: string[]) => {
  const out: any[] = [];
  for (let i = 0; i < values.length; i += 30) out.push(...(await getDocs(query(collection(db, name), where(field, 'in', values.slice(i, i + 30))))).docs.map((d) => ({ ...d.data(), id: d.id })));
  return out;
};

/** Catat satu pencairan. null = sudah pernah dicatat (misalnya dari perangkat lain). */
export async function postPayout(p: FamiPayout): Promise<{ shipping: number; fee: number } | null> {
  await assertOpen(p.date);
  const orders: SalesOrder[] = await inList('salesOrders', 'orderNumber', [...new Set(p.orders.map((x) => x.orderNo))]);
  const codes = orders.flatMap((o) => [plain(o.orderCode), `#${plain(o.orderCode)}`]);
  const entries = [...await inList('ongkosKirim', 'soId', orders.map((o) => o.id)), ...await inList('ongkosKirim', 'sourceOrderNo', codes)];
  const { lines, skipped, fee } = payoutLines(p, orders, entries);
  const shipping = lines.reduce((n, l) => n + l.cents, 0), kas = KAS_ACC.ntd, cash = (cents: number) => ({ kas: 'ntd' as const, amount: cents / 100, rate: 0 });
  await Promise.all([ensureAutoAccountExists(kas), shipping && ensureAutoAccountExists(AUTO_ACCOUNTS.BEBAN_ONGKIR), fee && ensureAutoAccountExists(AUTO_ACCOUNTS.BEBAN_LAIN_LAIN)]);
  const ids = await getNextJournalIds(p.date, (shipping ? 1 : 0) + (fee ? 1 : 0)), shipJournal = shipping ? ids.shift()! : '', feeJournal = fee ? ids.shift()! : '';
  const payId = shipping ? await nextCode('OKB', p.date, 2) : '', feeId = `famistore_${p.key}`, now = Timestamp.now();
  const what = `Biaya transfer FamiStore, cair ${dayText(p.date, true)}`;
  const done = await runTransaction(db, async (tx) => {
    const mark = await tx.get(markRef());
    if (mark.data()?.payouts?.[p.key]) return false;
    if (shipping) await putOngkir(tx, lines, { date: p.date, ...cash(shipping) }, { payId, journalId: shipJournal, title: `Ongkos Kirim FamiStore, cair ${dayText(p.date, true)}` });
    if (fee) {
      tx.set(doc(db, 'bebanLainnya', feeId), {
        tanggal: p.date, kategori: 'admin', keterangan: what, dibayarViaCode: kas.code, dibayarViaName: kas.name, currency: 'NTD', amount: fee / 100, amountNTD: fee, exchangeRate: 1, journalId: feeJournal, createdAt: now,
      });
      tx.set(doc(db, 'journalEntries', feeJournal), {
        id: feeJournal, date: at(p.date), description: `Beban Lain-lain (Administrasi): ${what}`, refType: 'beban_lainnya', refId: feeId, createdAt: now, updatedAt: now, lines: payLines([{ acc: AUTO_ACCOUNTS.BEBAN_LAIN_LAIN, cents: fee }], cash(fee)),
      });
    }
    tx.set(markRef(), { payouts: { [p.key]: { date: p.date, collected: p.collected, net: p.net, fee: p.fee, shipping: p.shipping, posted: shipping + fee, payId, feeJournal, skipped, at: now } } }, { merge: true });
    return true;
  });
  if (!done) return null;
  if (shipping + fee) logActivity({ action: 'CREATE', entityType: 'BIAYA', entityId: payId || feeId, code: payId || undefined, details: `Potongan FamiStore cair ${dayText(p.date, true)}: ongkir ${ntExact(shipping)}, biaya transfer ${ntExact(fee)}` });
  return { shipping, fee };
}

/** Catat semua pencairan yang belum tercatat. '' = tidak ada yang baru. */
export async function recordFamiPayouts(): Promise<string> {
  const known = Object.keys((await getDoc(markRef())).data()?.payouts || {});
  const sum = { shipping: 0, fee: 0 };
  // Yang paling lama dulu, supaya nomor dokumennya urut
  for (const p of (await requestFamiPayouts(known)).sort((a, b) => a.date.localeCompare(b.date))) {
    const got = await postPayout(p);
    if (got) { sum.shipping += got.shipping; sum.fee += got.fee; }
  }
  return payoutText(sum);
}
