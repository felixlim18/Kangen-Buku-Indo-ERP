// Perlengkapan menulis ke Firestore: beli, terima, hitung stok, isi paket, dan pemotongan stok waktu order dikirim.
// Hitungannya di supplies.ts. Semua melempar Error berbahasa Indonesia, kecuali pemotongan otomatis (hanya dicatat di console).
import { isSk } from './wrong-ship';
import { collection, doc, getDoc, getDocs, query, runTransaction, setDoc, Timestamp, updateDoc, where, type Transaction } from 'firebase/firestore';
import type { SalesOrder } from '../types';
import { logActivity } from './activity-logger';
import { db } from './firebase';
import { at, assertNotBilled, assertOpen, checkPaid, closedPeriods, KAS_ACC, payLines, type Paid } from './expense-posting';
import { isCard, isDay, ntExact } from './expense-list';
import { AUTO_ACCOUNTS, ensureAutoAccountExists, type AutoAccount } from './journalAuto';
import { getNextJournalId, getNextJournalIds } from './journalUtils';
import { getShippedDateMs, getTimestampMs } from './order-dates';
import { isPeriodClosed } from './period-closing-utils';
import { dayKey } from './report';
import { avgAfter, booksInPack, countEffect, isFor, packUse, readRule, takeFromStock, type PackRule, type Supply, type UsedLine } from './supplies';

const items = () => collection(db, 'perlengkapanItems');
const purchases = () => collection(db, 'perlengkapanPurchases');
const itemRef = (id: string) => doc(db, 'perlengkapanItems', id);
const journalRef = (id: string) => doc(db, 'journalEntries', id);
const ruleRef = () => doc(db, 'settings', 'supplyPack');
const newId = (prefix: string, k = 0) => `${prefix}_${Date.now()}${k ? `_${k}` : ''}_${Math.random().toString(36).slice(2, 6)}`;

// ===================================================================== Akun beban per jenis barang
const accountOf = async (code: string): Promise<{ code: string; name: string }> => {
  const auto = (Object.values(AUTO_ACCOUNTS) as AutoAccount[]).find((a) => a.code === code);
  if (auto) { await ensureAutoAccountExists(auto); return auto; }
  const snap = await getDocs(query(collection(db, 'coa'), where('code', '==', code)));
  return snap.empty ? AUTO_ACCOUNTS.BEBAN_PERLENGKAPAN : { code, name: snap.docs[0].data().name };
};
/** Kode akun beban per jenis; jenis tanpa akun masuk Beban Perlengkapan Packing */
const kindAccounts = async (): Promise<Map<string, string>> =>
  new Map((await getDocs(collection(db, 'perlengkapanCategories'))).docs.map((d) => [d.id, d.data().adjustmentAccountCode || AUTO_ACCOUNTS.BEBAN_PERLENGKAPAN.code]));
const kindId = async (name: string, account: string): Promise<string> => {
  const old = (await getDocs(collection(db, 'perlengkapanCategories'))).docs.find((d) => String(d.data().name).trim().toLowerCase() === name.toLowerCase());
  if (old) return old.id;
  const id = newId('cat');
  await setDoc(doc(db, 'perlengkapanCategories', id), { id, name, adjustmentAccountCode: account, createdAt: Timestamp.now() });
  return id;
};
/** Baris jurnal dari beban per akun: plus = beban bertambah dan stok berkurang */
const expenseLines = async (effect: Map<string, number>) => {
  const out: any[] = [];
  let stock = 0;
  for (const [code, cents] of effect) {
    if (!cents) continue;
    const acc = await accountOf(code);
    stock += cents;
    out.push({ account: acc.name, accountCode: acc.code, debit: Math.max(0, cents), credit: Math.max(0, -cents) });
  }
  const inv = AUTO_ACCOUNTS.PERLENGKAPAN;
  if (stock) out.push({ account: inv.name, accountCode: inv.code, debit: Math.max(0, -stock), credit: Math.max(0, stock) });
  return out;
};

// ===================================================================== Beli
export interface BuyLine {
  itemId: string;
  /** Barang baru: nama, jenis, dan akun bebannya */
  name: string; kind?: { name: string; account: string };
  qty: number;
  /** Harga seluruh baris, dalam uang yang dipakai membayar */
  total: number;
}
const nextNumbers = async (day: string, n: number): Promise<string[]> => {
  const ymd = day.slice(2).replace(/-/g, ''), ref = doc(db, 'counters', `PL_${ymd}`);
  // Nomor lama dibuat dari daftar pembelian, jadi penghitungnya mulai dari nomor terbesar hari itu
  const used = (await getDocs(query(purchases(), where('docNo', '>=', `PL${ymd}`), where('docNo', '<=', `PL${ymd}\uf8ff`)))).docs.map((d) => Number(String(d.data().docNo).slice(8)) || 0);
  const from = await runTransaction(db, async (tx) => { const v = Math.max((await tx.get(ref)).data()?.value || 0, ...used); tx.set(ref, { value: v + n }); return v; });
  return Array.from({ length: n }, (_, k) => `PL${ymd}${String(from + k + 1).padStart(2, '0')}`);
};
const addStock = (tx: Transaction, id: string, d: any, qty: number, value: number) => {
  const had = Number(d.qty) || 0;
  tx.update(itemRef(id), { qty: had + qty, avgPrice: avgAfter(had, Number(d.avgPrice) || 0, qty, value), updatedAt: Timestamp.now() });
};

/** Tiap barang jadi satu pembelian dengan nomor dan jurnalnya sendiri. `arrived` = barangnya sudah di tangan. */
export async function buySupplies(lines: BuyLine[], v: { day: string; kas: Paid['kas']; rate: number; arrived: boolean }): Promise<string[]> {
  if (!lines.length) throw new Error('Pilih barangnya dulu.');
  const paid = lines.map((l): Paid => ({ kas: v.kas, rate: v.rate, amount: l.total }));
  lines.forEach((l) => {
    if (!l.itemId && !l.name.trim()) throw new Error('Ada barang yang belum dipilih.');
    if (!Number.isInteger(l.qty) || l.qty <= 0) throw new Error(`Isi jumlah ${l.name || 'barangnya'} dulu.`);
  });
  const cents = paid.map((p) => checkPaid(v.day, p));
  const ids = lines.map((l) => l.itemId).filter(Boolean);
  if (new Set(ids).size < ids.length) throw new Error('Ada barang yang ditulis dua kali. Gabungkan jadi satu baris.');
  await assertOpen(v.day);
  const existing = (await getDocs(items())).docs.map((d) => d.data());
  for (const l of lines) if (!l.itemId && existing.some((d) => String(d.name).trim().toLowerCase() === l.name.trim().toLowerCase())) throw new Error(`${l.name.trim()} sudah ada di daftar. Pilih dari daftarnya.`);
  await Promise.all([ensureAutoAccountExists(AUTO_ACCOUNTS.PERLENGKAPAN), ensureAutoAccountExists(KAS_ACC[v.kas])]);
  const kinds: string[] = [];
  for (const l of lines) kinds.push(l.itemId ? '' : await kindId(l.kind?.name || 'Packing', l.kind?.account || '5220'));
  const docNos = await nextNumbers(v.day, lines.length), journalIds = await getNextJournalIds(v.day, lines.length), now = Timestamp.now();
  await runTransaction(db, async (tx) => {
    const snaps = [];
    for (const l of lines) snaps.push(l.itemId ? await tx.get(itemRef(l.itemId)) : null);
    lines.forEach((l, k) => {
      const d = snaps[k]?.data();
      if (l.itemId && !d) throw new Error(`${l.name} sudah dihapus dari daftar.`);
      const id = l.itemId || newId('item', k + 1), pid = newId('pl', k + 1), name = d?.name || l.name.trim(), value = cents[k] / 100;
      if (!d) tx.set(itemRef(id), { id, categoryId: kinds[k], name, qty: v.arrived ? l.qty : 0, avgPrice: value / l.qty, createdAt: now, updatedAt: now });
      else if (v.arrived) addStock(tx, id, d, l.qty, value);
      tx.set(doc(purchases(), pid), {
        id: pid, docNo: docNos[k], categoryId: d?.categoryId || kinds[k], itemName: name, itemId: id, qty: l.qty, qtyReceived: v.arrived ? l.qty : 0,
        currency: v.kas === 'idr' ? 'RP' : 'NTD', paidFrom: v.kas, pricePerUnit: l.total / l.qty, exchangeRate: v.kas === 'idr' ? 1 / v.rate : 1, pricePerUnitNTD: value / l.qty, totalNTD: value,
        status: v.arrived ? 'Diterima' : 'Pending', receipts: v.arrived ? [{ id: `rc_${pid}`, date: at(v.day), qty: l.qty, amountNTD: value }] : [],
        date: at(v.day), journalId: journalIds[k], journalIds: [journalIds[k]], createdAt: now,
      });
      tx.set(journalRef(journalIds[k]), {
        id: journalIds[k], date: at(v.day), description: `Pembelian - ${docNos[k]} - ${name}, Jumlah: ${l.qty} pcs`, refType: 'Expenses', refId: pid, isAuto: true, createdAt: now,
        lines: payLines([{ acc: AUTO_ACCOUNTS.PERLENGKAPAN, cents: cents[k] }], paid[k]),
      });
    });
  });
  logActivity({ action: 'CREATE', entityType: 'BIAYA', entityId: docNos[0], code: docNos[0], details: `Beli perlengkapan: ${lines.map((l) => `${l.name} ${l.qty}`).join(', ')}` });
  return docNos;
}

export type Rest = 'tunggu' | 'uang' | 'rugi';
/** Barang datang. Kalau kurang, sisanya ditunggu, uangnya kembali, atau dicatat rugi. */
export async function receiveSupply(purchaseId: string, got: number, rest: Rest, day: string): Promise<void> {
  if (!isDay(day)) throw new Error('Tanggal belum diisi.');
  if (!Number.isInteger(got) || got < 0) throw new Error('Isi jumlah yang datang.');
  const ref = doc(purchases(), purchaseId), seen = (await getDoc(ref)).data();
  if (!seen) throw new Error('Pembelian ini sudah dihapus.');
  const kurang = (seen.qty || 0) - (seen.qtyReceived || 0) - got, closes = kurang > 0 && rest !== 'tunggu';
  if (!got && !closes) throw new Error('Isi jumlah yang datang.');
  if (kurang < 0) throw new Error('Yang datang lebih banyak dari yang dipesan. Isi sesuai pesanan, lalu tambahkan lebihnya lewat Hitung stok.');
  let itemId: string = seen.itemId || '';
  if (!itemId || !(await getDoc(itemRef(itemId))).exists()) {
    itemId = (await getDocs(items())).docs.find((d) => isFor(seen, { id: d.id, name: d.data().name, categoryId: d.data().categoryId }))?.id || '';
  }
  if (closes) await assertOpen(day);
  const cash = isCard(seen) ? KAS_ACC.card : seen.currency === 'RP' ? KAS_ACC.idr : KAS_ACC.ntd, inv = AUTO_ACCOUNTS.PERLENGKAPAN, loss = AUTO_ACCOUNTS.BEBAN_LAIN_LAIN;
  if (closes) await Promise.all([inv, rest === 'uang' ? cash : loss].map(ensureAutoAccountExists));
  const journalId = closes ? await getNextJournalId(day) : '', now = Timestamp.now();
  await runTransaction(db, async (tx) => {
    const p = (await tx.get(ref)).data();
    if (!p || p.status === 'Diterima' || (p.qtyReceived || 0) !== (seen.qtyReceived || 0)) throw new Error('Pembelian ini baru saja diubah. Coba lagi.');
    const item = itemId ? (await tx.get(itemRef(itemId))).data() : undefined;
    const id = itemId || newId('item'), value = got * (p.pricePerUnitNTD || 0), total = (p.qtyReceived || 0) + got;
    if (!item) tx.set(itemRef(id), { id, categoryId: p.categoryId, name: p.itemName, qty: got, avgPrice: p.pricePerUnitNTD || 0, createdAt: now, updatedAt: now });
    else if (got) addStock(tx, id, item, got, value);
    tx.update(ref, {
      itemId: id, qtyReceived: total, status: total >= p.qty || closes ? 'Diterima' : 'Diterima Sebagian',
      ...(got ? { receipts: [...(p.receipts || []), { id: newId('rc'), date: at(day), qty: got, amountNTD: value }] } : {}),
      ...(closes ? { qtyClosed: kurang, closeOption: rest === 'uang' ? 'cancel' : 'writeoff', journalIds: [...(p.journalIds || (p.journalId ? [p.journalId] : [])), journalId] } : {}), updatedAt: now,
    });
    if (!closes) return;
    // Uang yang dibayar dikurangi nilai yang sudah datang, supaya pembulatan sen tidak menyisakan saldo
    const paidCents = Math.round((p.totalNTD ?? p.qty * p.pricePerUnitNTD) * 100), cents = paidCents - Math.round(total * (p.pricePerUnitNTD || 0) * 100);
    const debit = rest === 'uang' ? cash : loss;
    tx.set(journalRef(journalId), {
      id: journalId, date: at(day), refType: 'Expenses', refId: purchaseId, isAuto: true, createdAt: now,
      description: `${rest === 'uang' ? 'Uang kembali' : 'Barang tidak datang'} - ${p.docNo || ''} - ${p.itemName}, Jumlah: ${kurang} pcs`,
      lines: [
        { account: debit.name, accountCode: debit.code, debit: cents, credit: 0, ...(rest === 'uang' && p.currency === 'RP' ? { originalCurrency: 'IDR', originalDebitIDR: Math.round(kurang * (p.pricePerUnit || 0)), originalCreditIDR: 0 } : {}) },
        { account: inv.name, accountCode: inv.code, debit: 0, credit: cents },
      ],
    });
  });
  logActivity({ action: 'UPDATE', entityType: 'BIAYA', entityId: purchaseId, code: seen.docNo, details: `${seen.itemName} datang ${got}${closes ? `, ${kurang} ${rest === 'uang' ? 'uangnya kembali' : 'dicatat rugi'}` : ''}` });
}

/** Batalkan pembelian: jurnalnya dihapus dan stok yang sudah masuk ditarik lagi */
export async function cancelPurchase(p: any): Promise<void> {
  const ref = doc(purchases(), p.id), journals = (await getDocs(query(collection(db, 'journalEntries'), where('refId', '==', p.id)))).docs;
  if (!journals.length) throw new Error('Jurnal pembelian ini tidak ketemu, jadi tidak bisa dibatalkan dari sini.');
  journals.forEach((j) => assertNotBilled(j.data()));
  await assertOpen(...journals.map((j) => j.data().date));
  await runTransaction(db, async (tx) => {
    const now = (await tx.get(ref)).data();
    if (!now) throw new Error('Pembelian ini sudah dihapus.');
    const got = now.qtyReceived || 0, item = got && now.itemId ? (await tx.get(itemRef(now.itemId))).data() : undefined;
    if (got) {
      if (!item) throw new Error('Barangnya tidak ketemu di daftar stok.');
      if ((item.qty || 0) < got) throw new Error(`Sebagian sudah terpakai: stok tinggal ${item.qty || 0}, pembelian ini ${got}.`);
      const value = (now.receipts || []).reduce((n: number, r: any) => n + (r.amountNTD || 0), 0) || got * (now.pricePerUnitNTD || 0);
      addStock(tx, now.itemId, item, -got, -value);
    }
    tx.delete(ref);
    journals.forEach((j) => tx.delete(j.ref));
  });
  logActivity({ action: 'DELETE', entityType: 'BIAYA', entityId: p.id, code: p.docNo, details: `Pembelian ${p.itemName} ${p.qty} dibatalkan`, sensitive: true });
}

// ===================================================================== Hitung stok dan pengaturan barang
/** `seen` = stok yang dilihat waktu menghitung; ditolak kalau sudah berubah, supaya order yang baru dikirim tidak tertimpa. */
export async function countStock(lines: { itemId: string; seen: number; actual: number }[], day: string): Promise<{ cents: number }> {
  const diff = lines.filter((l) => l.actual !== l.seen);
  if (!diff.length) throw new Error('Tidak ada yang berbeda.');
  if (diff.some((l) => !Number.isInteger(l.actual) || l.actual < 0)) throw new Error('Ada jumlah yang tidak benar.');
  if (!isDay(day)) throw new Error('Tanggal belum diisi.');
  await assertOpen(day);
  const accounts = await kindAccounts(), journalId = await getNextJournalId(day), now = Timestamp.now();
  await ensureAutoAccountExists(AUTO_ACCOUNTS.PERLENGKAPAN);
  for (const code of new Set(accounts.values())) await accountOf(code);
  let cents = 0;
  await runTransaction(db, async (tx) => {
    const snaps = [];
    for (const l of diff) snaps.push(await tx.get(itemRef(l.itemId)));
    const out = diff.map((l, k) => {
      const d = snaps[k].data();
      if (!d) throw new Error('Ada barang yang sudah dihapus. Tutup lalu buka lagi.');
      if ((d.qty || 0) !== l.seen) throw new Error(`Stok ${d.name} baru saja berubah jadi ${d.qty || 0}. Tutup lalu hitung lagi.`);
      const qty = l.actual - l.seen;
      return { itemId: l.itemId, name: d.name as string, qty, cents: Math.round(qty * (d.avgPrice || 0) * 100), account: accounts.get(d.categoryId) || '5220' };
    });
    const body = await expenseLines(countEffect(out));
    cents = out.reduce((n, l) => n + l.cents, 0);
    out.forEach((l, k) => tx.update(itemRef(l.itemId), { qty: diff[k].actual, updatedAt: now }));
    // Tetap ditulis walau nilainya nol, supaya hitungannya muncul di riwayat barang
    tx.set(journalRef(journalId), {
      id: journalId, date: at(day), description: `Hitung stok perlengkapan: ${out.map((l) => `${l.name} ${l.qty > 0 ? '+' : ''}${l.qty}`).join(', ')}`.slice(0, 900),
      refType: 'supplies_count', refId: journalId, isAuto: true, createdAt: now, lines: body, supplyLines: out.map(({ itemId, qty, cents: c }) => ({ itemId, qty, cents: c })),
    });
  });
  logActivity({ action: 'UPDATE', entityType: 'BIAYA', entityId: journalId, details: `Hitung stok perlengkapan, ${diff.length} barang berbeda, ${ntExact(cents)}`, sensitive: true });
  return { cents };
}
export const setMinQty = (id: string, minQty: number) => updateDoc(itemRef(id), { minQty });
export async function deleteSupply(s: Supply): Promise<void> {
  const open = (await getDocs(purchases())).docs.some((d) => isFor(d.data(), s) && d.data().status !== 'Diterima');
  if (open) throw new Error('Masih ada pesanan barang ini yang belum datang.');
  await runTransaction(db, async (tx) => {
    const d = (await tx.get(itemRef(s.id))).data();
    if (d && (d.qty || 0) !== 0) throw new Error('Stoknya belum nol. Betulkan stoknya dulu.');
    tx.delete(itemRef(s.id));
  });
  logActivity({ action: 'DELETE', entityType: 'BIAYA', entityId: s.id, details: `Barang ${s.name} dihapus dari perlengkapan` });
}

/** Aturan isi paket. Order yang dikirim sebelum pertama kali dinyalakan tidak dipotong. `since` dibulatkan ke detik, sama dengan getTimestampMs. */
export async function saveRule(r: Pick<PackRule, 'always' | 'wraps' | 'on'>): Promise<void> {
  const old = readRule((await getDoc(ruleRef())).data());
  await setDoc(ruleRef(), { always: r.always, wraps: r.wraps, on: r.on, since: old?.on && old.since ? old.since : Math.floor(Date.now() / 1000) * 1000, updatedAt: Timestamp.now() });
  logActivity({ action: 'UPDATE', entityType: 'BIAYA', entityId: 'supplyPack', details: r.on ? 'Isi paket disimpan, stok berkurang otomatis' : 'Pengurangan stok otomatis dimatikan' });
}

// ===================================================================== Otomatis waktu order dikirim
/** Jangan memakai ID order sebagai refId: reverseSalesOrderTransaction menghapus semua jurnal dengan refId order. */
export const suppliesRef = (orderId: string) => `PL-${orderId}`;
const SENT = ['confirmed', 'shipped', 'completed', 'returned'];

/** Potong stok untuk satu order, sekali saja. Mengembalikan true kalau dipotong sekarang. */
export async function useSuppliesFor(orderId: string): Promise<boolean> {
  const rule = readRule((await getDoc(ruleRef())).data());
  if (!rule?.on) return false;
  const ref = doc(db, 'salesOrders', orderId), first = (await getDoc(ref)).data() as SalesOrder | undefined;
  const skip = (o?: SalesOrder) => !o || o.isDraft || isSk(o) || !!o.suppliesUsed || !SENT.includes(o.status) || (o.status !== 'confirmed' && getShippedDateMs(o) < rule.since);
  if (skip(first)) return false;
  const closed = await closedPeriods(), sentDay = first!.status === 'confirmed' ? dayKey(Date.now()) : dayKey(getTimestampMs(first!.shippedAt) || Date.now());
  const day = isPeriodClosed(sentDay, closed) ? dayKey(Date.now()) : sentDay;
  if (isPeriodClosed(day, closed)) return false;
  const accounts = await kindAccounts(), journalId = await getNextJournalId(day);
  await ensureAutoAccountExists(AUTO_ACCOUNTS.PERLENGKAPAN);
  for (const code of new Set(accounts.values())) await accountOf(code);
  return runTransaction(db, async (tx) => {
    const o = { ...(await tx.get(ref)).data(), id: orderId } as SalesOrder;
    if (skip(o)) return false;
    const use = packUse(rule, booksInPack(o)), stock = new Map<string, { name: string; qty: number; avg: number; account: string }>(), raw = new Map<string, any>();
    for (const u of use) {
      const d = (await tx.get(itemRef(u.itemId))).data();
      if (d) { raw.set(u.itemId, d); stock.set(u.itemId, { name: d.name, qty: d.qty || 0, avg: d.avgPrice || 0, account: accounts.get(d.categoryId) || '5220' }); }
    }
    const lines = takeFromStock(use, stock), now = Timestamp.now(), effect = new Map<string, number>();
    lines.forEach((l) => effect.set(l.account, (effect.get(l.account) || 0) + l.cents));
    const body = await expenseLines(effect);
    lines.forEach((l) => tx.update(itemRef(l.itemId), { qty: (raw.get(l.itemId).qty || 0) - l.qty, updatedAt: now }));
    // Stok kosong tetap ditandai, supaya order ini tidak memotong stok yang baru dibeli sesudahnya
    tx.update(ref, { suppliesUsed: { at: now, journalId: lines.length ? journalId : '', lines } });
    if (lines.length) tx.set(journalRef(journalId), {
      id: journalId, date: at(day), description: `Perlengkapan order #${String(o.orderCode || '').replace(/^#+/, '')}`, refType: 'supplies_used', refId: suppliesRef(orderId), isAuto: true, createdAt: now,
      orderCode: `#${String(o.orderCode || '').replace(/^#+/, '')}`, lines: body, supplyLines: lines.map((l) => ({ itemId: l.itemId, qty: l.qty, cents: l.cents })),
    });
    return true;
  });
}
/** Order kembali ke Dikemas atau Pending: bahannya dipakai lagi nanti, jadi stok dan jurnalnya dikembalikan */
export async function returnSuppliesOf(orderId: string): Promise<boolean> {
  const ref = doc(db, 'salesOrders', orderId);
  const journals = (await getDocs(query(collection(db, 'journalEntries'), where('refId', '==', suppliesRef(orderId))))).docs;
  if (journals.length) await assertOpen(...journals.map((j) => j.data().date));
  return runTransaction(db, async (tx) => {
    const used = (await tx.get(ref)).data()?.suppliesUsed as SalesOrder['suppliesUsed'];
    if (!used) return false;
    const back: { l: UsedLine; d: any }[] = [];
    for (const l of used.lines || []) { const d = (await tx.get(itemRef(l.itemId))).data(); if (d) back.push({ l, d }); }
    back.forEach(({ l, d }) => addStock(tx, l.itemId, d, l.qty, l.cents / 100));
    tx.update(ref, { suppliesUsed: null });
    journals.forEach((j) => tx.delete(j.ref));
    return true;
  });
}

// Satu per satu supaya pengiriman massal tidak berebut dokumen stok yang sama. Gagal di sini tidak boleh menggagalkan order.
let queue: Promise<unknown> = Promise.resolve();
const enqueue = (work: () => Promise<unknown>, orderId: string) => {
  queue = queue.then(work).catch((e) => console.error('Stok perlengkapan belum diperbarui', orderId, e));
  return queue;
};
export const suppliesShipped = (orderId: string) => enqueue(() => useSuppliesFor(orderId), orderId);
export const suppliesReverted = (orderId: string) => enqueue(() => returnSuppliesOf(orderId), orderId);

/** Susulkan order yang belum terpotong: dikirim lewat LINE, atau aplikasinya ditutup sebelum selesai. */
export async function catchUpSupplies(): Promise<void> {
  const rule = readRule((await getDoc(ruleRef())).data());
  if (!rule?.on) return;
  const from = Math.max(rule.since, Date.now() - 14 * 86_400_000);
  const snap = await getDocs(query(collection(db, 'salesOrders'), where('shippedAt', '>=', Timestamp.fromMillis(from))));
  for (const d of snap.docs) if (!d.data().suppliesUsed && !isSk(d.data() as SalesOrder) && SENT.includes(d.data().status)) void suppliesShipped(d.id);
  await queue;
}
/** Dipakai uji: tunggu antrean kosong */
export const suppliesIdle = () => queue;
