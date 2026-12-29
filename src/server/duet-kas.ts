// Claude Duet: pindah uang antar kas dan cocokkan saldo rekening. Bentuknya sama dengan postTransfer dan saveCheck
// (src/lib/bank-kas-posting.ts); dijaga oleh scripts/emulator/test-duet-kas.ts.
//
// Cocokkan saldo di sini hanya mencatat hasilnya. Jurnal penyesuaian untuk selisihnya tetap dibuat pemilik di layar ERP.
import { all, db } from './duet-data';
import { Timestamp } from './firestore-admin';
import { ACC, ACC_KAS, at, journalId, journalRef, keepDraft, line, money, parseDay, rateFor, readDay, readKas, tooFine, twinText, VIA, type Job } from './duet-posting';
import { cash } from './duet-read';
import { balanceAt, bankKas, dateOf, own, type Kas } from '../lib/bank-kas';
import { toLocalDateStr } from '../lib/date-utils';
import { rpText } from '../lib/expense-list';

export const KAS_NAME: Record<Kas, string> = { ntd: 'Kas NTD', idr: 'Kas Rupiah' };
/** Sen NT$ atau Rupiah utuh menjadi teks */
export const unitText = (kas: Kas, v: number) => (v < 0 ? '−' : '') + money(kas, Math.abs(kas === 'idr' ? v : v / 100));
const readUnit = (kas: Kas, v: any, what: string, minus = false): number => {
  if (typeof v !== 'number' || !Number.isFinite(v) || (!minus && v < 0)) throw new Error(`${what} harus angka${minus ? '' : ' dan tidak boleh minus'}. Tanyakan kalau tidak disebut.`);
  if (tooFine(v, kas === 'idr' ? 1 : 100)) throw new Error(kas === 'idr' ? `${what} dalam Rupiah harus bulat.` : `${what} paling banyak dua angka di belakang koma.`);
  return Math.round(v * (kas === 'idr' ? 1 : 100));
};

// ===================================================================== Pindah kas
/** out, got, fee: sen NT$ atau Rupiah utuh, sesuai kasnya */
export interface MoveDraft { jenis: 'pindah'; tanggal: string; dari: Kas; out: number; got: number; fee: number; catatan: string }
const moveOf = (d: Pick<MoveDraft, 'dari' | 'out' | 'got'>) => {
  const ntd = d.dari === 'ntd' ? d.out : d.got, rupiah = d.dari === 'ntd' ? d.got : d.out;
  return { ntd, rupiah, rate: rupiah / (ntd / 100), what: d.dari === 'ntd' ? 'Tukar NTD ke Rupiah' : 'Tukar Rupiah ke NTD', ke: (d.dari === 'ntd' ? 'idr' : 'ntd') as Kas };
};
export async function prepareMove(a: any): Promise<string> {
  const today = toLocalDateStr(), dari = readKas(a.dari), ke: Kas = dari === 'ntd' ? 'idr' : 'ntd', tanggal = await readDay(a.tanggal, today);
  const out = readUnit(dari, a.dikirim, 'Jumlah yang dikirim'), got = readUnit(ke, a.diterima, 'Jumlah yang diterima'), fee = a.biaya === undefined ? 0 : readUnit(dari, a.biaya, 'Biaya'), catatan = String(a.catatan || '').trim().slice(0, 200);
  if (!out || !got) throw new Error('Jumlah yang dikirim dan yang diterima harus lebih dari 0.');
  const m = moveOf({ dari, out, got });
  if (!(m.rate >= 100 && m.rate <= 2000)) throw new Error(`Kursnya jadi Rp ${m.rate.toFixed(2)} per NT$ 1, tidak wajar. Cek lagi jumlah yang dikirim dan diterima.`);
  const [c, rate] = await Promise.all([cash(today), rateFor(today, today).catch(() => 0)]), off = rate ? ((m.rate - rate) / rate) * 100 : 0, left = balanceAt(c.lines, dari, today).own - out - fee;
  const twins = c.lines.filter((l) => l.date === tanggal && l.kas === dari && l.journal.refType === 'Transfer Valas' && own(l) === -(out + fee));
  return keepDraft<MoveDraft>({ jenis: 'pindah', tanggal, dari, out, got, fee, catatan }, [
    `Masuk ke: Bank & Kas, ${m.what}`, `Tanggal: ${tanggal}`, `Dikirim dari ${KAS_NAME[dari]}: ${unitText(dari, out)}`, `Diterima di ${KAS_NAME[ke]}: ${unitText(ke, got)}`, `Kurs yang dipakai: 1 NT$ = Rp ${m.rate.toFixed(2)}${rate ? ` (kurs ERP Rp ${rate.toFixed(2)})` : ''}`,
    `Biaya: ${fee ? `${unitText(dari, fee)}, dicatat ke Beban Lain-lain` : 'tidak ada'}`, `Catatan: ${catatan || '(kosong)'}`,
    ...(Math.abs(off) > 3 ? [`PERINGATAN: kursnya beda ${off.toFixed(1)}% dari kurs ERP. Tanyakan apakah jumlahnya benar.`] : []), ...(left < 0 ? [`PERINGATAN: saldo ${KAS_NAME[dari]} di buku jadi ${unitText(dari, left)}.`] : []), ...twinText(twins.map((l) => `${l.date} ${l.title}`)),
  ]);
}
export async function moveJob(d: MoveDraft): Promise<Job> {
  const m = moveOf(d), id = await journalId(d.tanggal), feeCents = d.dari === 'ntd' ? d.fee : Math.round((d.fee / m.rate) * 100), beban = d.fee ? [line(ACC.beban, 'debit', feeCents)] : [];
  const lines = d.dari === 'ntd' ? [line(ACC_KAS.idr, 'debit', m.ntd, m.rupiah), ...beban, line(ACC_KAS.ntd, 'credit', m.ntd + d.fee)] : [line(ACC_KAS.ntd, 'debit', m.ntd), ...beban, line(ACC_KAS.idr, 'credit', m.ntd + feeCents, m.rupiah + d.fee)];
  return {
    days: [d.tanggal], journals: [id], accounts: [ACC_KAS.ntd.code, ACC_KAS.idr.code, ...(d.fee ? [ACC.beban.code] : [])], text: `${m.what}, ${unitText(d.dari, d.out)} menjadi ${unitText(m.ke, d.got)}, ${d.tanggal}. Jurnal ${id}. Kalau salah, batalkan dengan siapkan_batal.`,
    log: { entityType: 'BANK_KAS', entityId: id, code: id, details: `${m.what}: NT$ ${(m.ntd / 100).toFixed(2)} = ${rpText(m.rupiah)}` },
    run: async (tx) => (now) => {
      tx.set(journalRef(id), { id, date: at(d.tanggal), description: `${d.catatan || m.what} (kurs 1 NTD = Rp ${m.rate.toFixed(2)})`, lines, refType: 'Transfer Valas', refId: `TRF-${now.toMillis()}`, fxRateUsed: m.rate, createdAt: now, createdBy: 'Claude Duet', createdVia: VIA });
    },
  };
}

// ===================================================================== Cocokkan saldo
export interface CheckDraft { jenis: 'cocok'; tanggal: string; kas: Kas; banks: { id: string; name: string; value: number }[]; book: number; catatan: string }
const bookAt = async (kas: Kas, day: string): Promise<number> => balanceAt((await cash(toLocalDateStr())).lines, kas, day).own;
const diffText = (kas: Kas, diff: number) => (diff ? `rekening ${diff > 0 ? 'lebih' : 'kurang'} ${unitText(kas, Math.abs(diff))} dari buku` : 'cocok');
export async function prepareCheck(a: any): Promise<string> {
  const today = toLocalDateStr(), kas = readKas(a.kas), tanggal = parseDay(a.tanggal, today), catatan = String(a.catatan || '').trim().slice(0, 200), given: any[] = Array.isArray(a.rekening) ? a.rekening : [];
  const c = await cash(today), live = c.banks.filter((b) => b.isActive !== false && bankKas(b) === kas), names = live.map((b) => b.bankName).join(', '), low = (v: any) => String(v || '').trim().toLowerCase(), banks: CheckDraft['banks'] = [];
  if (!live.length) throw new Error(`Belum ada rekening ${KAS_NAME[kas]} di ERP. Minta pengguna menambahkannya di menu Bank & Kas.`);
  for (const g of given) {
    const want = low(g?.nama), exact = live.filter((b) => low(b.bankName) === want), hit = exact.length || !want ? exact : live.filter((b) => low(b.bankName).includes(want));
    if (hit.length !== 1) throw new Error(hit.length ? `Ada ${hit.length} rekening yang cocok dengan "${g.nama}": ${hit.map((b) => b.bankName).join(', ')}. Tanyakan yang mana.` : `Rekening "${g?.nama ?? ''}" tidak ada. Pilihannya: ${names}.`);
    if (banks.some((b) => b.id === hit[0].id)) throw new Error(`Rekening "${hit[0].bankName}" ditulis dua kali.`);
    banks.push({ id: hit[0].id, name: hit[0].bankName, value: readUnit(kas, g.saldo, `Saldo ${hit[0].bankName}`, true) });
  }
  // Rekening yang terlewat membuat selisihnya menyesatkan
  const lost = live.filter((b) => !banks.some((x) => x.id === b.id));
  if (lost.length) throw new Error(`Saldo ${KAS_NAME[kas]} dijumlah dari semua rekening. Tanyakan juga saldo: ${lost.map((b) => b.bankName).join(', ')}. Isi 0 kalau kosong.`);
  const book = balanceAt(c.lines, kas, tanggal).own, total = banks.reduce((n, b) => n + b.value, 0), had = c.checks.filter((r) => r.kas === kas && r.date === tanggal);
  return keepDraft<CheckDraft>({ jenis: 'cocok', tanggal, kas, banks, book, catatan }, [
    `Masuk ke: Bank & Kas, Cocokkan saldo ${KAS_NAME[kas]}`, `Saldo per tanggal: ${tanggal}`, ...banks.map((b) => `${b.name}: ${unitText(kas, b.value)}`), `Jumlah semua rekening: ${unitText(kas, total)}`, `Saldo di buku: ${unitText(kas, book)}`, `Hasil: ${diffText(kas, total - book)}`, `Catatan: ${catatan || '(kosong)'}`,
    ...(total !== book ? ['Buku TIDAK berubah. Cari dulu transaksi yang belum dicatat. Jurnal penyesuaian hanya dibuat pemilik di ERP, menu Bank & Kas.'] : []), ...(had.length ? [`PERINGATAN: ${KAS_NAME[kas]} per ${tanggal} sudah pernah dicocokkan (${diffText(kas, had[0].diff)}). Tanyakan apakah mau dicatat lagi.`] : []),
  ], 'DRAFT, belum disimpan.');
}
export async function checkJob(d: CheckDraft): Promise<Job> {
  if ((await bookAt(d.kas, d.tanggal)) !== d.book) throw new Error('Saldo di buku berubah sejak draft dibuat. Buat draftnya lagi supaya pengguna melihat selisih yang terbaru.');
  const total = d.banks.reduce((n, b) => n + b.value, 0), diff = total - d.book, unit = d.kas === 'ntd' ? 100 : 1, id = `rec-${Date.now()}`, ref = db().doc(`bankReconciliations/${id}`);
  return {
    days: [], journals: [], accounts: [], text: `cocokkan saldo ${KAS_NAME[d.kas]} per ${d.tanggal}, ${diffText(d.kas, diff)}. Nomor ${id.toUpperCase()}.`,
    log: { entityType: 'BANK_KAS', entityId: id, details: `Cocokkan saldo ${KAS_NAME[d.kas]}: ${diff ? `selisih ${diff / unit}` : 'cocok'}` },
    run: async (tx) => (now) => {
      tx.create(ref, {
        id, reconciliationDate: d.tanggal, accountCode: ACC_KAS[d.kas].code, currency: d.kas === 'ntd' ? 'NTD' : 'IDR', bankName: d.banks.map((b) => b.name).join(', '), banks: d.banks.map((b) => ({ ...b, value: b.value / unit })),
        bankStatementBalance: total / unit, bookBalance: d.book / unit, difference: diff / unit, status: diff ? 'Discrepancy' : 'Matched', notes: d.catatan, performedBy: 'Claude Duet', createdAt: now, createdVia: VIA,
      });
    },
  };
}
