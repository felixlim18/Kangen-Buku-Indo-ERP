// Double Entry menulis ke Firestore: akun, jurnal manual, dan tutup periode. Hitungannya di double-entry.ts.
// Semua melempar Error berbahasa Indonesia; layar yang menampilkannya. Tiap simpanan membaca ulang dokumennya di dalam transaksi.
import { collection, deleteField, doc, getDocs, query, runTransaction, Timestamp, where, type Transaction } from 'firebase/firestore';
import { db } from './firebase';
import { books, type Entry } from './accounting';
import { logActivity } from './activity-logger';
import { dateOf, monthEnd } from './bank-kas';
import { canDelete, closeMonths, DIGITS, draftProblem, fxLines, isBalanced, isLocked, isManual, inMonth, kindFor, linesFrom, nextToClose, type Account, type AccountDraft, type Draft } from './double-entry';
import { ntExact } from './expense-list';
import { at, assertOpen, closedPeriods } from './expense-posting';
import { AUTO_ACCOUNTS, ensureAutoAccountExists } from './journalAuto';
import { getNextJournalId } from './journalUtils';
import { fetchCurrentExchangeRate, getMonthlyRateIdrPerNtd } from './period-closing-utils';
import { monthName, shiftMonth } from './report';

export interface Who { email: string; name: string }
const CHANGED = 'Datanya baru saja berubah. Coba sekali lagi.';
const journalRef = (id: string) => doc(db, 'journalEntries', id);
const all = async (name: string): Promise<any[]> => (await getDocs(collection(db, name))).docs.map((d) => ({ ...d.data(), id: d.id }));

// ===================================================================== Akun
export async function addAccount(d: AccountDraft): Promise<void> {
  const ref = doc(db, 'coa', d.code), name = d.name.trim();
  if (!name || !/^\d{4}$/.test(d.code) || !DIGITS[d.side].includes(d.code[0])) throw new Error('Nama atau kode akunnya belum benar.');
  if (!(await getDocs(query(collection(db, 'coa'), where('code', '==', d.code)))).empty) throw new Error(`Kode ${d.code} baru saja dipakai akun lain.`);
  await runTransaction(db, async (tx) => {
    if ((await tx.get(ref)).exists()) throw new Error(`Kode ${d.code} baru saja dipakai akun lain.`);
    tx.set(ref, { id: ref.id, code: d.code, name, type: d.side, subType: d.kind, parentAccount: d.parent, isActive: true, createdAt: Timestamp.now() });
  });
  logActivity({ action: 'CREATE', entityType: 'JURNAL', entityId: ref.id, code: d.code, details: `Akun ${d.code} ${name} ditambahkan` });
}
/**
 * Ubah akun. Jurnal menyimpan kode akun, jadi jurnal lama tidak perlu ditulis ulang. `name` di COA hanya ikut diganti kalau tidak ada
 * jurnal lama tanpa kode yang mencarinya lewat nama (`byName`); selain itu nama barunya disimpan di `label`.
 */
export async function editAccount(a: Account, d: AccountDraft, all_: Account[], byName: boolean): Promise<void> {
  if (!a.doc) throw new Error('Akun ini belum ada di bagan akun.');
  const name = d.name.trim(), old = a.doc, ref = doc(db, 'coa', old.id), locked = isLocked(a), keepName = a.auto || byName;
  if (!name) throw new Error('Isi nama akunnya dulu.');
  if (locked && (d.code !== a.code || d.side !== a.side)) throw new Error('Kode dan kelompok akun ini dikunci karena sudah dipakai di jurnal.');
  if (d.code !== a.code && !(await getDocs(query(collection(db, 'coa'), where('code', '==', d.code)))).empty) throw new Error(`Kode ${d.code} baru saja dipakai akun lain.`);
  const kids = all_.filter((x) => x.parent === a.code && x.doc);
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists() || String(snap.data().code || '').trim() !== a.code) throw new Error(CHANGED);
    tx.update(ref, {
      ...(d.code !== a.code ? { code: d.code } : {}), ...(d.side !== a.side ? { type: d.side } : {}),
      ...(d.kind !== kindFor(a.side, old.subType || '', a.code) || d.side !== a.side ? { subType: d.kind } : {}),
      ...(d.parent !== a.parent ? { parentAccount: d.parent } : {}),
      ...(name === a.name ? {} : keepName ? { label: name } : { name, label: deleteField() }), updatedAt: Timestamp.now(),
    });
    // Akun bagiannya dulu menunjuk induknya lewat nama; ditulis ulang memakai kode supaya tidak putus
    for (const k of kids) tx.update(doc(db, 'coa', k.doc!.id), { parentAccount: d.code });
  });
  logActivity({ action: 'UPDATE', entityType: 'JURNAL', entityId: ref.id, code: d.code, details: `Akun ${d.code} ${name} diubah`, before: `${a.code} ${a.name}, ${a.kind}`, after: `${d.code} ${name}, ${d.kind}` });
}
export async function deleteAccount(a: Account): Promise<void> {
  if (!canDelete(a)) throw new Error('Akun ini sudah dipakai, jadi tidak bisa dihapus.');
  const ref = doc(db, 'coa', a.doc!.id);
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists() || String(snap.data().code || '').trim() !== a.code) throw new Error(CHANGED);
    tx.delete(ref);
  });
  logActivity({ action: 'DELETE', entityType: 'JURNAL', entityId: ref.id, code: a.code, details: `Akun ${a.code} ${a.name} dihapus`, sensitive: true });
}

// ===================================================================== Jurnal manual
const sumText = (lines: any[]) => lines.map((l) => `${l.account} ${l.debit ? 'debit' : 'kredit'} ${ntExact(l.debit || l.credit || 0)}`).join('; ');
const audit = (tx: Transaction, action: 'EDIT' | 'DELETE', id: string, before: any, after: any, who: Who) => {
  const ref = doc(collection(db, 'auditLog'));
  tx.set(ref, { id: ref.id, timestamp: Timestamp.now(), userEmail: who.email, userDisplayName: who.name, action, journalId: id, before, after });
};
/** Jurnal manual yang masih sama dengan yang dibuka di layar. Jurnal otomatis tidak pernah boleh lewat sini. */
const reread = async (tx: Transaction, e: Entry): Promise<any> => {
  const data = (await tx.get(journalRef(e.id))).data();
  if (!data) throw new Error('Jurnal ini sudah dihapus.');
  if (!isManual({ refType: String(data.refType || ''), journal: data })) throw new Error('Jurnal ini dibuat otomatis. Betulkan di menu asalnya.');
  const total = (j: any) => JSON.stringify([dateOf(j.date), j.description, (j.lines || []).map((l: any) => [l.accountCode || '', l.debit || 0, l.credit || 0])]);
  if (total(data) !== total(e.journal)) throw new Error('Jurnal ini baru saja diubah orang lain. Tutup jendelanya, lalu buka lagi.');
  return data;
};
const check = (d: Draft, today: string, closed: string[], was?: Draft) => { const p = draftProblem(d, { today, closed, was }); if (p) throw new Error(p.text); };

export async function addJournal(d: Draft, today: string, name: (code: string) => string, who: Who): Promise<string> {
  check(d, today, await closedPeriods());
  const id = await getNextJournalId(d.day), ref = journalRef(id), lines = linesFrom(d, name);
  await runTransaction(db, async (tx) => {
    if ((await tx.get(ref)).exists()) throw new Error(`Nomor jurnal ${id} sudah dipakai. Coba sekali lagi.`);
    tx.set(ref, { id, date: at(d.day), description: d.title.trim(), refType: 'Manual', refId: '', lines, ...(d.cur === 'idr' ? { fxRateUsed: d.rate } : {}), createdAt: Timestamp.now(), createdBy: who.email, createdByName: who.name });
  });
  logActivity({ action: 'CREATE', entityType: 'JURNAL', entityId: id, code: id, details: `Jurnal manual dibuat: ${d.title.trim()}`, after: sumText(lines), sensitive: true });
  return id;
}
/** Hanya keterangan, tanggal, dan barisnya yang ditulis; asal jurnalnya tidak disentuh */
export async function editJournal(e: Entry, d: Draft, was: Draft, today: string, name: (code: string) => string, who: Who): Promise<void> {
  check(d, today, await closedPeriods(), was);
  const lines = linesFrom(d, name, was), ref = journalRef(e.id);
  await runTransaction(db, async (tx) => {
    const before = await reread(tx, e), next = { description: d.title.trim(), lines, ...(d.day !== was.day ? { date: at(d.day) } : {}) };
    tx.update(ref, { ...next, ...(d.cur === 'idr' ? { fxRateUsed: d.rate } : before.fxRateUsed !== undefined && was.cur === 'idr' ? { fxRateUsed: deleteField() } : {}), updatedAt: Timestamp.now(), updatedBy: who.email });
    audit(tx, 'EDIT', e.id, before, { ...before, ...next }, who);
  });
  logActivity({ action: 'UPDATE', entityType: 'JURNAL', entityId: e.id, code: e.id, details: `Jurnal diubah: ${d.title.trim()}`, before: `${was.day}, ${sumText(e.journal.lines)}`, after: `${d.day}, ${sumText(lines)}`, sensitive: true });
}
export async function deleteJournal(e: Entry, who: Who): Promise<void> {
  await assertOpen(e.day);
  await runTransaction(db, async (tx) => {
    const before = await reread(tx, e);
    tx.delete(journalRef(e.id));
    audit(tx, 'DELETE', e.id, before, null, who);
  });
  logActivity({ action: 'DELETE', entityType: 'JURNAL', entityId: e.id, code: e.id, details: `Jurnal dihapus: ${e.title}`, before: sumText(e.journal.lines), sensitive: true });
}

// ===================================================================== Tutup periode
/** Kurs yang paling dekat dengan akhir bulan `ym`. Kurs bulanan diambil di awal bulan, jadi yang dipakai kurs bulan berikutnya. */
export async function closingRate(ym: string, today: string): Promise<{ rate: number; from: string }> {
  const next = shiftMonth(ym, 1), after = next === today.slice(0, 7) ? await fetchCurrentExchangeRate() : await getMonthlyRateIdrPerNtd(`${next}-01`);
  if (after) return { rate: after, from: next };
  const own = await getMonthlyRateIdrPerNtd(`${ym}-01`);
  return own ? { rate: own, from: ym } : { rate: 0, from: '' };
}
/** Tutup satu bulan: jurnalnya terkunci dan nilai kas serta utang Rupiah disamakan dengan kurs akhir bulan. Semua dihitung ulang dari data terbaru. */
export async function closePeriod(ym: string, rate: number, today: string, who: Who): Promise<{ gain: number }> {
  if (!(rate > 0)) throw new Error('Isi kurs akhir bulannya dulu.');
  if (ym >= today.slice(0, 7)) throw new Error(`${monthName(ym)} masih berjalan, jadi belum bisa ditutup.`);
  const [journals, coa, closings] = await Promise.all([all('journalEntries'), all('coa'), all('periodClosings')]), b = books(journals, coa), next = nextToClose(closeMonths(b, closings, today));
  if (next !== ym) throw new Error(next && next < ym ? `Tutup ${monthName(next)} dulu.` : `${monthName(ym)} sudah ditutup.`);
  const month = inMonth(b, ym), broken = month.filter((e) => !isBalanced(e));
  if (broken.length) throw new Error(`Jurnal ${broken[0].id} tidak seimbang. Betulkan dulu.`);
  const KURS = AUTO_ACCOUNTS.LABA_RUGI_SELISIH_KURS, { lines, gain } = fxLines(journals, ym, rate, (code) => String(b.accounts.get(code)?.name || (code === KURS.code ? KURS.name : code))), end = monthEnd(ym);
  if (gain) await ensureAutoAccountExists(KURS);
  const fxId = lines.length ? await getNextJournalId(end) : '', ref = doc(db, 'periodClosings', ym), now = Timestamp.now();
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref), taken = fxId ? await tx.get(journalRef(fxId)) : null;
    if (snap.data()?.status === 'Ditutup') throw new Error(`${monthName(ym)} sudah ditutup.`);
    if (taken?.exists()) throw new Error(`Nomor jurnal ${fxId} sudah dipakai. Coba sekali lagi.`);
    if (fxId) tx.set(journalRef(fxId), {
      id: fxId, date: at(end), description: `Penyesuaian kurs akhir ${monthName(ym)}, kurs ${rate} Rp/NT$`, refType: 'System', refId: 'Revaluation', isFxRevaluation: true, isAuto: true, fxRateUsed: rate, createdAt: now, createdBy: who.email,
      lines: lines.map((l) => ({ account: l.name, accountCode: l.code, debit: l.debit, credit: l.credit })),
    });
    tx.set(ref, { id: ym, period: monthName(ym), status: 'Ditutup', totalEntries: month.length + (fxId ? 1 : 0), rateIdrPerNtd: rate, closedAt: now, closedBy: who.email, ...(fxId ? { fxJournalId: fxId } : {}) });
  });
  logActivity({ action: 'STATUS', entityType: 'JURNAL', entityId: ym, details: `Buku ${monthName(ym)} ditutup, ${month.length} jurnal, kurs ${rate}`, sensitive: true });
  return { gain };
}
/** Buka lagi bulan tertutup yang paling baru. Jurnal penyesuaian kursnya dihapus dan dibuat ulang waktu ditutup lagi. */
export async function reopenPeriod(ym: string): Promise<void> {
  const [closings, fx] = await Promise.all([all('periodClosings'), getDocs(query(collection(db, 'journalEntries'), where('isFxRevaluation', '==', true)))]);
  const last = closings.filter((c) => c.status === 'Ditutup').map((c) => c.id).sort().pop();
  if (last !== ym) throw new Error(last && last > ym ? `Buka ${monthName(last)} dulu.` : `${monthName(ym)} tidak sedang ditutup.`);
  const mine = fx.docs.filter((d) => dateOf(d.data().date).startsWith(ym)).map((d) => d.id), ref = doc(db, 'periodClosings', ym);
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref), linked = String(snap.data()?.fxJournalId || '');
    if (snap.data()?.status !== 'Ditutup') throw new Error(CHANGED);
    for (const id of new Set([...mine, ...(linked ? [linked] : [])])) tx.delete(journalRef(id));
    tx.delete(ref);
  });
  logActivity({ action: 'STATUS', entityType: 'JURNAL', entityId: ym, details: `Buku ${monthName(ym)} dibuka kembali`, sensitive: true });
}
