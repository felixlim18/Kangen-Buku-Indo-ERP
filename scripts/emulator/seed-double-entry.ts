// Tambahan contoh Double Entry untuk EMULATOR, dijalankan setelah seed-accounting.ts: jurnal manual, akun yang tidak dipakai, dan bulan yang
// sudah ditutup. Menolak berjalan tanpa emulator. staff@kbi.test mendapat Double Entry tanpa Tutup Periode.
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 npx tsx scripts/emulator/seed-double-entry.ts
import { initializeApp } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';

if (!process.env.FIRESTORE_EMULATOR_HOST) { console.error('BERHENTI: bukan emulator'); process.exit(1); }
const db = getFirestore(initializeApp({ projectId: 'gen-lang-client-0501656267' }), 'ai-studio-53e52a01-a8d6-4019-9f99-16eb3032e0f7');
const ts = (d: string) => Timestamp.fromDate(new Date(`${d}T12:00:00`)), batch = db.batch();
/** [akun, nama, NT$ (minus = kredit), Rupiah] */
const ju = (id: string, day: string, description: string, lines: [string, string, number, number?][], x: any = {}) => batch.set(db.doc(`journalEntries/${id}`), {
  id, date: ts(day), createdAt: ts(day), description, refType: 'Manual', refId: '', createdBy: 'owner@kbi.test', createdByName: 'Owner Uji', ...x,
  lines: lines.map(([accountCode, account, v, idr]) => ({ accountCode, account, debit: Math.round(Math.max(0, v) * 100), credit: Math.round(Math.max(0, -v) * 100), ...(idr ? { originalCurrency: 'IDR', originalDebitIDR: v > 0 ? idr : 0, originalCreditIDR: v < 0 ? idr : 0 } : {}) })),
});
(async () => {
  ju('JU26121502', '2026-12-15', 'Biaya admin bank', [['5500', 'Beban Lain-lain', 3.2], ['1101', 'Cash: NTD', -3.2]]);
  ju('JU26121102', '2026-12-11', 'Listrik gudang', [['5340', 'Beban Listrik', 1150.36, 646300], ['1102', 'Cash: Rupiah', -1150.36, 646300]], { fxRateUsed: 1 / 561.824 });
  ju('JU26092902', '2026-09-29', 'Koreksi saldo kas', [['1101', 'Cash: NTD', 120.5], ['4104', 'Pendapatan Lain-lain', -120.5]]);
  ju('JU26103199', '2026-10-31', 'Penyesuaian kurs akhir Oktober 2026', [['1102', 'Cash: Rupiah', -73.25], ['2100', 'Utang Usaha', 121.25], ['4210', 'Laba/Rugi Selisih Kurs', -48]], { refType: 'System', refId: 'Revaluation', isFxRevaluation: true });
  for (const [code, name, type, subType, x] of [['5340', 'Beban Listrik', 'Expenses', 'Biaya Umum dan Administrasi'], ['1200', 'Inventory', 'Assets', 'Aset Persediaan'], ['5360', 'Beban Pelatihan', 'Expenses', 'Beban Operasional'], ['2200', 'Utang Bank', 'Liabilities', 'Kewajiban Jangka Panjang']] as any[]) batch.set(db.doc(`coa/${code}`), { id: code, code, name, type, subType, isActive: true, ...x });
  batch.set(db.doc('coa/1201'), { parentAccount: 'Inventory' }, { merge: true });
  for (const m of ['08', '09', '10']) batch.set(db.doc(`periodClosings/2026-${m}`), { id: `2026-${m}`, status: 'Ditutup', rateIdrPerNtd: 560, closedBy: 'owner@kbi.test', closedAt: ts(`2026-${m}-28`), ...(m === '10' ? { fxJournalId: 'JU26103199' } : {}) });
  batch.set(db.doc('authorizedUsers/staff@kbi.test'), { permissions: { financial: true, 'double-entry': true, closing: false } }, { merge: true });
  await batch.commit(); console.log('Contoh Double Entry dimuat'); process.exit(0);
})();
