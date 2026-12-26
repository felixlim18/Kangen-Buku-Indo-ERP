// Tambahan contoh Aset & Amortisasi untuk EMULATOR, dijalankan setelah seed-accounting.ts. Tanggalnya mengikuti hari ini,
// jadi selalu ada satu bulan yang siap dicatat. Menolak berjalan tanpa emulator.
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 npx tsx scripts/emulator/seed-assets.ts
import { initializeApp } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { readyMonth, share } from '../../src/lib/assets';
import { shiftMonth } from '../../src/lib/report';

if (!process.env.FIRESTORE_EMULATOR_HOST) { console.error('BERHENTI: bukan emulator'); process.exit(1); }
const db = getFirestore(initializeApp({ projectId: 'gen-lang-client-0501656267' }), 'ai-studio-53e52a01-a8d6-4019-9f99-16eb3032e0f7');
const ts = (d: string) => Timestamp.fromDate(new Date(`${d}T12:00:00`)), pad = (n: number) => String(n).padStart(2, '0'), d = new Date(), today = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, ready = readyMonth(today);
const NAME: Record<string, string> = { 1101: 'Cash: NTD', 1301: 'Peralatan', 1311: 'Akumulasi Penyusutan - Peralatan', 1400: 'Biaya Dibayar Dimuka', 5201: 'Beban Penyusutan - Peralatan', 5240: 'Beban Amortisasi' };
const batch = db.batch(); let n = 0;
const ju = (day: string, description: string, refType: string, refId: string, dr: string, cr: string, cents: number) => {
  const id = `JU${day.slice(2).replace(/-/g, '')}9${String(++n).padStart(3, '0')}`;
  batch.set(db.doc(`journalEntries/${id}`), { id, date: ts(day), createdAt: ts(day), description, refType, refId, lines: [{ accountCode: dr, account: NAME[dr], debit: cents, credit: 0 }, { accountCode: cr, account: NAME[cr], debit: 0, credit: cents }] });
  return id;
};
/** `ago` = dibeli berapa bulan sebelum bulan siap catat, `left` = berapa bulan terakhir yang belum dicatat */
const add = (kind: 'aset' | 'muka', name: string, ntd: number, life: number, ago: number, left: number) => {
  const A = kind === 'aset', from = shiftMonth(ready, -ago), day = `${from}-12`, code = `${A ? 'AT' : 'AM'}${day.slice(2).replace(/-/g, '').slice(0, A ? 6 : 4)}${A ? '01' : '0001'}`, id = `${kind}-${name.toLowerCase().replace(/\W+/g, '-')}`, posted = [];
  let value = ntd * 100;
  const buy = ju(day, `${code} - ${name}`, A ? 'asset_acquisition' : 'amortization_acquisition', code, A ? '1301' : '1400', '1101', value);
  for (let k = 0; k <= ago - left && k < life; k++) { const ym = shiftMonth(from, k), cents = share(value, 0, life - k); value -= cents; const journalId = ju(`${ym}-28`, `${code} - ${name}, ${ym}`, A ? 'asset_monthly' : 'amortization_monthly', `${code}_${ym}`, A ? '5201' : '5240', A ? '1311' : '1400', cents); posted.push(A ? { period: ym, amount: cents, journalId, postedAt: ts(`${ym}-28`) } : { period: ym, monthNumber: k + 1, amountNTD: cents, journalId, postedAt: ts(`${ym}-28`) }); }
  const both = { id, docCode: code, name, acquisitionDate: day, usefulLifeMonths: life, paidViaAccountCode: '1101', status: 'Berjalan', acquisitionJournalId: buy, notes: '', createdAt: ts(day) };
  batch.set(db.doc(`${A ? 'fixedAssets' : 'amortizations'}/${id}`), A ? { ...both, acquisitionValue: ntd * 100, salvageValue: 0, depreciationStartDate: day, method: 'Garis Lurus', assetAccountCode: '1301', accumulatedAccountCode: '1311', expenseAccountCode: '5201', postedDepreciations: posted }
    : { ...both, nilaiPerolehanNTD: ntd * 100, nilaiPerolehanRaw: ntd, currency: 'NTD', fxRateUsed: 1, startDate: day, prepaidAccountCode: '1400', expenseAccountCode: '5240', postings: posted });
};
(async () => {
  for (const [code, type] of [['1301', 'Assets'], ['1311', 'Assets'], ['5201', 'Expenses'], ['5240', 'Expenses']]) batch.set(db.doc(`coa/${code}`), { id: code, code, name: NAME[code], type, subType: type === 'Assets' ? 'Aset Tidak Lancar' : 'Biaya Umum dan Administrasi', isActive: true });
  add('aset', 'Laptop admin', 28800, 36, 3, 1); add('aset', 'Printer resi', 5400, 36, 3, 1); add('aset', 'Rak buku', 9000, 60, 2, 1); add('muka', 'Claude', 6990, 12, 1, 1); add('muka', 'Domain toko', 600, 3, 3, 0);
  await batch.commit(); console.log(`${n} jurnal aset contoh dimuat`); process.exit(0);
})();
