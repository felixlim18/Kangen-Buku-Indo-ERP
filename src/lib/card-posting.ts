// Tagihan kartu kredit menulis ke Firestore beserta jurnalnya. Hitungannya di card.ts.
// Tiap jurnal belanja kartu diberi tanda `cardBill` waktu masuk tagihan, jadi satu belanja tidak bisa masuk dua tagihan.
import { collection, deleteField, doc, runTransaction, Timestamp } from 'firebase/firestore';
import { db } from './firebase';
import { EQUITY, line, roleAccount } from './accounting-posting';
import { logActivity } from './activity-logger';
import { BILL_REF, billDebt, billName, calcBill, CARD_CODE, CARD_PAY_REF, type BillInput, type CardBill } from './card';
import { isDay, ntExact } from './expense-list';
import { assertOpen, at } from './expense-posting';
import { AUTO_ACCOUNTS, ensureAutoAccountExists } from './journalAuto';
import { getNextJournalId, getNextJournalIds } from './journalUtils';

const CARD = AUTO_ACCOUNTS.UTANG_KARTU, FX = AUTO_ACCOUNTS.LABA_RUGI_SELISIH_KURS, FEE = AUTO_ACCOUNTS.BEBAN_LAIN_LAIN, CASH = AUTO_ACCOUNTS.CASH_NTD;
const journalRef = (id: string) => doc(db, 'journalEntries', id), billRef = (id: string) => doc(db, 'cardBills', id);
const owedOn = (j: any): number => (j.lines || []).reduce((n: number, l: any) => n + (String(l.accountCode) === CARD_CODE ? (l.credit || 0) - (l.debit || 0) : 0), 0);

/** Simpan hasil mencocokkan: utang kartu di buku disamakan dengan tagihan bank */
export async function saveBill(v: BillInput): Promise<string> {
  const c = calcBill(v), id = v.cut.slice(0, 7), name = billName(id);
  if (c.stop) throw new Error(`${c.stop}.`);
  if (v.items.length > 400) throw new Error('Paling banyak 400 belanja dalam satu tagihan.');
  await assertOpen(v.cut);
  await Promise.all([CARD, FX, FEE].map(ensureAutoAccountExists));
  const move = v.fee + c.gap, journalId = v.fee || c.gap ? await getNextJournalId(v.cut) : '', now = Timestamp.now();
  await runTransaction(db, async (tx) => {
    if ((await tx.get(billRef(id))).exists()) throw new Error(`Tagihan ${name} sudah dicocokkan. Batalkan yang lama dulu kalau mau diulang.`);
    const snaps = [];
    for (const i of v.items) snaps.push(await tx.get(journalRef(i.journalId)));
    snaps.forEach((s, k) => {
      const d = s.data(), i = v.items[k];
      if (!d || owedOn(d) !== i.cents) throw new Error(`${i.title} baru saja diubah. Tutup lalu cocokkan lagi.`);
      if (d.cardBill) throw new Error(`${i.title} sudah masuk tagihan ${billName(d.cardBill)}.`);
    });
    snaps.forEach((s) => tx.update(s.ref, { cardBill: id }));
    tx.set(billRef(id), { id, cut: v.cut, due: v.due, total: v.total, own: v.own, fee: v.fee, est: c.est, gap: c.gap, items: v.items, journalId, paid: null, createdAt: now });
    if (journalId) tx.set(journalRef(journalId), {
      id: journalId, date: at(v.cut), description: `Tagihan kartu kredit ${name}: ${[v.fee ? 'biaya luar negeri' : '', c.gap ? 'selisih kurs' : ''].filter(Boolean).join(' dan ')}`, refType: BILL_REF, refId: id, isAuto: true, createdAt: now,
      lines: [
        ...(v.fee ? [line(FEE, 'debit', v.fee)] : []), ...(c.gap ? [line(FX, c.gap > 0 ? 'debit' : 'credit', Math.abs(c.gap))] : []), ...(move ? [line(CARD, move > 0 ? 'credit' : 'debit', Math.abs(move))] : []),
      ],
    });
  });
  logActivity({ action: 'CREATE', entityType: 'UTANG', entityId: id, details: `Tagihan kartu ${name} dicocokkan, ${ntExact(v.total)}` });
  return id;
}

/** Batalkan pencocokan: belanjanya kembali ke daftar yang belum masuk tagihan */
export async function cancelBill(b: CardBill): Promise<void> {
  await assertOpen(b.cut);
  await runTransaction(db, async (tx) => {
    const now = (await tx.get(billRef(b.id))).data() as CardBill | undefined;
    if (!now) throw new Error('Tagihan ini sudah dibatalkan.');
    if (now.paid) throw new Error('Tagihan ini sudah dibayar. Batalkan pembayarannya dulu.');
    const snaps = [];
    for (const i of now.items) snaps.push(await tx.get(journalRef(i.journalId)));
    snaps.forEach((s) => { if (s.exists()) tx.update(s.ref, { cardBill: deleteField() }); });
    if (now.journalId) tx.delete(journalRef(now.journalId));
    tx.delete(billRef(b.id));
  });
  logActivity({ action: 'DELETE', entityType: 'UTANG', entityId: b.id, details: `Tagihan kartu ${billName(b.id)} dibatalkan, ${ntExact(b.total)}`, sensitive: true });
}

/** Bayar satu tagihan penuh dari Cash NT$. `withOwn` = belanja pribadinya ikut dibayar dari kas usaha, jadi dicatat sebagai prive. */
export async function payBill(b: CardBill, v: { day: string; withOwn: boolean }): Promise<void> {
  if (!isDay(v.day)) throw new Error('Tanggal belum diisi.');
  if (v.day < b.cut) throw new Error('Tanggal bayar lebih awal dari tanggal cetak tagihannya.');
  await assertOpen(v.day);
  const own = v.withOwn ? b.own : 0, debt = billDebt(b), name = billName(b.id), k = EQUITY.prive;
  const [prive] = await Promise.all([own ? roleAccount(k.role, k.auto) : null, ensureAutoAccountExists(CARD), ensureAutoAccountExists(CASH)]);
  const ids = await getNextJournalIds(v.day, own ? 2 : 1), equity = doc(collection(db, k.col)), now = Timestamp.now(), note = `Belanja pribadi di tagihan kartu ${name}`;
  await runTransaction(db, async (tx) => {
    const seen = (await tx.get(billRef(b.id))).data() as CardBill | undefined;
    if (!seen) throw new Error('Tagihan ini sudah dibatalkan.');
    if (seen.paid) throw new Error('Tagihan ini sudah dibayar.');
    if (billDebt(seen) !== debt || seen.own !== b.own) throw new Error('Tagihannya baru saja berubah. Periksa lagi.');
    tx.update(billRef(b.id), { paid: { day: v.day, journalId: ids[0], priveId: own ? equity.id : '', priveJournalId: own ? ids[1] : '' }, updatedAt: now });
    tx.set(journalRef(ids[0]), { id: ids[0], date: at(v.day), description: `Bayar tagihan kartu kredit ${name}`, refType: CARD_PAY_REF, refId: b.id, isAuto: true, createdAt: now, lines: [line(CARD, 'debit', debt), line(CASH, 'credit', debt)] });
    if (!own) return;
    // Bentuknya sama dengan prive yang dicatat di halaman Modal, supaya muncul di sana juga
    tx.set(equity, { id: equity.id, date: at(v.day), amount: own / 100, amountNTD: own, currency: 'NTD', cashAccountCode: CASH.code, fxRateUsed: 1, description: note, journalId: ids[1], createdAt: now });
    tx.set(journalRef(ids[1]), { id: ids[1], date: at(v.day), description: `${k.text} — ${note}`, refType: k.refType, refId: equity.id, cardBill: b.id, createdAt: now, lines: [line(prive!, 'debit', own), line(CASH, 'credit', own)] });
  });
  logActivity({ action: 'CREATE', entityType: 'UTANG', entityId: b.id, details: `Bayar tagihan kartu ${name} ${ntExact(debt + own)}` });
}
export async function cancelBillPay(b: CardBill): Promise<void> {
  if (!b.paid) throw new Error('Tagihan ini belum dibayar.');
  await assertOpen(b.paid.day);
  await runTransaction(db, async (tx) => {
    const p = (await tx.get(billRef(b.id))).data()?.paid as CardBill['paid'];
    if (!p) throw new Error('Pembayaran ini sudah dibatalkan.');
    tx.update(billRef(b.id), { paid: null, updatedAt: Timestamp.now() });
    tx.delete(journalRef(p.journalId));
    if (p.priveId) { tx.delete(doc(db, EQUITY.prive.col, p.priveId)); tx.delete(journalRef(p.priveJournalId)); }
  });
  logActivity({ action: 'DELETE', entityType: 'UTANG', entityId: b.id, details: `Pembayaran tagihan kartu ${billName(b.id)} dibatalkan`, sensitive: true });
}
