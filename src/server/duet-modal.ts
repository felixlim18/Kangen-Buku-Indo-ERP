// Claude Duet, bagian mencatat prive dan setoran modal. Mengubah dan membatalkannya ada di duet-change.ts.
//
// Bentuk dokumen dan jurnalnya sama dengan saveEquity (src/lib/accounting-posting.ts), dan penjagaannya sama dengan jendela "Ambil uang" di
// layar Modal (MoneyWindow.tsx): prive ditolak kalau kasnya tidak cukup. Dijaga oleh scripts/emulator/test-duet.ts.
import type { Transaction } from 'firebase-admin/firestore';
import { all, db } from './duet-data';
import { Timestamp } from './firestore-admin';
import { ACC_KAS, at, journalId, journalRef, keepDraft, line, money, paidLine, readDay, readPaid, twinText, VIA, type Job, type Paid } from './duet-posting';
import { cash, ledger } from './duet-read';
import { PEMILIK } from '../lib/accounting';
import { balanceAt, dateOf, type Kas } from '../lib/bank-kas';
import { toLocalDateStr } from '../lib/date-utils';
import { findAccountByRole } from '../lib/decimal-utils';
import { ntExact } from '../lib/expense-list';

export type Equity = 'prive' | 'setoran';
export interface EquityDraft extends Paid { jenis: Equity; tanggal: string; catatan: string }
// Sama dengan EQUITY di accounting-posting.ts dan AUTO_ACCOUNTS di journalAuto.ts
export const EQUITY = {
  prive: { col: 'prive', refType: 'prive', text: 'Prive Pemilik', short: 'Prive', cash: 'Diambil dari', auto: { code: '3102', name: 'Prive', type: 'Equity', subType: 'Ekuitas Pemilik', accountRole: 'prive', systemKey: 'prive' } },
  setoran: { col: 'setoranModal', refType: 'setoran_modal', text: 'Setoran Modal Tambahan', short: 'Setoran modal', cash: 'Masuk ke', auto: { code: '3101', name: 'Setoran Modal Tambahan', type: 'Equity', subType: 'Ekuitas Pemilik', accountRole: 'setoran_modal', systemKey: 'setoran_modal' } },
} as const;
export const isEquity = (x: string): x is Equity => x === 'prive' || x === 'setoran';

/** Akun modalnya di Bagan Akun. Kalau belum ada, `create` membuatnya bersama jurnalnya, seperti layar ERP. */
export async function equityAccount(kind: Equity): Promise<{ code: string; name: string; codes: string[]; create: (tx: Transaction, now: Timestamp) => void }> {
  const { auto } = EQUITY[kind], found = findAccountByRole(await all('coa'), auto.accountRole), ref = db().doc(`coa/auto_${auto.code}`);
  if (found) return { code: found.code, name: found.name, codes: [found.code], create: () => {} };
  return { code: auto.code, name: auto.name, codes: [], create: (tx, now) => { tx.set(ref, { id: ref.id, ...auto, isActive: true, createdAt: now }); } };
}
export const equityDoc = (d: Paid & { tanggal: string; catatan: string }) => ({
  date: at(d.tanggal), amount: d.jumlah, amountNTD: d.cents, currency: d.kas === 'idr' ? 'IDR' : 'NTD', cashAccountCode: ACC_KAS[d.kas].code, fxRateUsed: d.kas === 'idr' ? d.kurs : 1, description: d.catatan,
});
export const equityJournal = (kind: Equity, acc: { code: string; name: string }, d: Paid & { tanggal: string; catatan: string }) => {
  const kas = ACC_KAS[d.kas], idr = d.kas === 'idr' ? d.jumlah : 0;
  return { date: at(d.tanggal), description: `${EQUITY[kind].text}${d.catatan ? ` — ${d.catatan}` : ''}`, lines: kind === 'prive' ? [line(acc, 'debit', d.cents, idr), line(kas, 'credit', d.cents, idr)] : [line(kas, 'debit', d.cents, idr), line(acc, 'credit', d.cents, idr)] };
};

/** `back` = uang yang kembali dulu ke kas itu, dipakai waktu mengubah prive yang sudah tercatat */
export async function assertCash(p: Paid, today: string, back = 0): Promise<void> {
  const unit = (kas: Kas, n: number) => (kas === 'idr' ? n : Math.round(n * 100)), have = balanceAt((await cash(today)).lines, p.kas, today).own;
  if (unit(p.kas, p.jumlah) > have + unit(p.kas, back)) throw new Error(`Kasnya tidak cukup. Saldo ${ACC_KAS[p.kas].name} sekarang ${money(p.kas, p.kas === 'idr' ? have : have / 100)}.`);
}

export async function prepareEquity(a: any): Promise<string> {
  const jenis = String(a.jenis || ''), today = toLocalDateStr();
  if (!isEquity(jenis)) throw new Error('Jenis harus prive (uang diambil pemilik) atau setoran (uang pemilik masuk). Tanyakan kalau tidak jelas.');
  const k = EQUITY[jenis], tanggal = await readDay(a.tanggal, today), paid = await readPaid(a, tanggal, today), catatan = String(a.catatan || '').trim().slice(0, 200);
  const [rows, led] = await Promise.all([all(k.col), ledger(today), jenis === 'prive' ? assertCash(paid, today) : null]), owed = led.debts.filter((d) => d.open && d.owner);
  const twins = rows.filter((r) => dateOf(r.date) === tanggal && r.currency === (paid.kas === 'idr' ? 'IDR' : 'NTD') && Number(r.amount) === paid.jumlah);
  return keepDraft<EquityDraft>({ jenis, tanggal, catatan, ...paid }, [
    `Masuk ke: Modal, ${k.short}`, `Tanggal: ${tanggal}`, paidLine(paid), `${k.cash}: ${ACC_KAS[paid.kas].name}`, `Catatan: ${catatan || '(kosong)'}`,
    `Akibatnya: kas dan modal ${jenis === 'prive' ? 'berkurang' : 'bertambah'}, laba tidak berubah.`,
    ...(jenis === 'prive' && owed.length ? [`PERHATIAN: usaha masih berutang ke ${PEMILIK}, sisa ${ntExact(owed.reduce((n, d) => n + d.left, 0))}. Tanyakan apakah uang ini pembayaran utang itu. Kalau ya, jangan disimpan; pakai siapkan_utang.`] : []),
    ...twinText(twins.map((r) => `${tanggal} ${k.short} ${money(paid.kas, paid.jumlah)}${r.description ? `, ${r.description}` : ''}`)),
  ]);
}

export async function equityJob(d: EquityDraft): Promise<Job> {
  const k = EQUITY[d.jenis], [acc] = await Promise.all([equityAccount(d.jenis), d.jenis === 'prive' ? assertCash(d, toLocalDateStr()) : null]);
  const id = await journalId(d.tanggal), ref = db().collection(k.col).doc();
  return {
    days: [d.tanggal], journals: [id], accounts: [...acc.codes, ACC_KAS[d.kas].code], text: `${k.short} ${money(d.kas, d.jumlah)}, ${d.tanggal}. Jurnal ${id}. Kalau salah, ubah atau hapus di menu Accounting, Modal.`,
    log: { entityType: 'MODAL', entityId: ref.id, details: `${k.short} ${money(d.kas, d.jumlah)}${d.catatan ? `, ${d.catatan}` : ''}` },
    run: async (tx) => (now) => {
      acc.create(tx, now);
      tx.set(ref, { id: ref.id, ...equityDoc(d), journalId: id, createdAt: now, createdVia: VIA });
      tx.set(journalRef(id), { id, ...equityJournal(d.jenis, acc, d), refType: k.refType, refId: ref.id, createdAt: now, createdVia: VIA });
    },
  };
}
