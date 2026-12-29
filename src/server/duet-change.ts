// Claude Duet, bagian mengubah dan membatalkan. HANYA catatan yang dibuat lewat Duet.
//
// Aturannya sama dengan layar ERP: Beban Lainnya, iklan, prive, dan setoran modal bisa diubah; yang lain hanya bisa
// dibatalkan lalu dicatat ulang.
// Bentuk hasilnya sama dengan saveBeban, saveAd, deleteBeban, deleteAd, cancelOngkir (src/lib/expense-posting.ts) serta saveEquity, deleteEquity, dan
// cancelSalary, deleteLoan, dan cancelDebtPay (src/lib/accounting-posting.ts), dan deletePayment (src/lib/transfer-posting.ts); dijaga oleh
// scripts/emulator/test-duet.ts dan test-duet-kas.ts. Pindah kas dan cocokkan saldo tidak punya tombol hapus di ERP; di sini cukup dihapus.
//
// Tanda buatan Duet dibaca dari jurnalnya (createdVia), bukan dari catatan ongkir: catatan itu tetap ada sesudah pembayarannya
// dibatalkan, dan bisa dibayar lagi dari layar ERP.
import { FieldValue, type DocumentSnapshot } from 'firebase-admin/firestore';
import { db } from './duet-data';
import { Timestamp } from './firestore-admin';
import { KAS_NAME, unitText } from './duet-kas';
import { assertCash, EQUITY, equityAccount, equityDoc, equityJournal, isEquity, type Equity } from './duet-modal';
import { ACC, ACC_KAS, assertOpen, at, checkBeban, journalRef, keepDraft, money, paidLine, payLines, readDay, readPaid, readSource, VIA, type Job, type Paid } from './duet-posting';
import { payFields } from './duet-terima';
import { LOAN_REF, PAY_REFS, readDebt, unpayFields } from './duet-utang';
import { checkRows, dateOf } from '../lib/bank-kas';
import { toLocalDateStr } from '../lib/date-utils';
import { adBuy, BEBAN_KIND, beban, ntExact } from '../lib/expense-list';
import { records, sameName } from '../lib/payroll';
import { monthName } from '../lib/report';
import { fromJournal, fromSalesOrder, PAY_REF, statusText } from '../lib/transfer-income';
import type { SalesOrder } from '../types';

type Jenis = 'beban' | 'iklan' | 'gaji' | 'ongkir' | Equity | Fixed;
/** Jenis uang yang tidak punya form ubah, juga di layar ERP */
type Fixed = 'pindah' | 'cocok' | 'pinjam' | 'bayar' | 'terima';
const AGAIN: Record<string, string> = { gaji: 'siapkan_gaji', ongkir: 'siapkan_ongkir', pindah: 'siapkan_pindah_kas', cocok: 'siapkan_cocokkan_saldo', pinjam: 'siapkan_utang', bayar: 'siapkan_utang', terima: 'siapkan_transfer' };
const MENU: Record<Jenis, string> = { beban: 'Expenses, Beban Lainnya', iklan: 'Expenses, Iklan', gaji: 'Accounting, Gaji', ongkir: 'Expenses, Ongkir Transfer', prive: 'Accounting, Modal', setoran: 'Accounting, Modal', pindah: 'Bank & Kas', cocok: 'Bank & Kas', pinjam: 'Accounting, Utang', bayar: 'Accounting, Utang', terima: 'Penerimaan Transfer' };
const NAMES: Record<Jenis, string> = { beban: 'Beban Lainnya', iklan: 'Iklan', gaji: 'Gaji', ongkir: 'Ongkir Transfer', prive: 'Prive', setoran: 'Setoran modal', pindah: 'Pindah kas', cocok: 'Cocokkan saldo', pinjam: 'Pinjaman', bayar: 'Pembayaran utang', terima: 'Transfer pembeli' };
/** Koleksi catatannya; pindah kas hanya punya jurnal */
const COL: Partial<Record<Jenis, string>> = { beban: 'bebanLainnya', iklan: 'adsPurchases', gaji: 'payroll', ongkir: 'ongkosKirim', prive: EQUITY.prive.col, setoran: EQUITY.setoran.col, pinjam: 'loans' };
const REF: Record<string, Jenis> = { beban_lainnya: 'beban', payroll: 'gaji', [EQUITY.prive.refType]: 'prive', [EQUITY.setoran.refType]: 'setoran', 'Transfer Valas': 'pindah', [LOAN_REF]: 'pinjam', [PAY_REFS[0]]: 'bayar', [PAY_REFS[1]]: 'bayar', [PAY_REF]: 'terima' };

/** Satu catatan: dokumennya (ongkir bisa banyak) dan jurnalnya. Ongkir yang semuanya NT$ 0 dan cocokkan saldo tidak punya jurnal. */
interface Found { jenis: Jenis; docs: DocumentSnapshot[]; journal: DocumentSnapshot | null; day: string }

async function find(input: any): Promise<Found> {
  const nomor = String(input || '').trim().toUpperCase(), lost = () => new Error(`Nomor "${nomor}" tidak ditemukan. Mungkin sudah dibatalkan. Cek dengan daftar_catatan.`);
  const notMine = () => new Error(`"${nomor}" tidak dibuat lewat Duet, jadi tidak bisa diubah atau dibatalkan dari sini. Minta pengguna mengubahnya di ERP.`);
  if (/^REC-\d{6,}$/.test(nomor)) {
    const rec = await db().doc(`bankReconciliations/${nomor.toLowerCase()}`).get();
    if (!rec.exists) throw lost();
    if (rec.data()!.createdVia !== VIA) throw notMine();
    return { jenis: 'cocok', docs: [rec], journal: null, day: rec.data()!.reconciliationDate };
  }
  if (!/^(JU|AD|OKB|PY)\d{6,}$/.test(nomor)) throw new Error('Nomor harus nomor jurnal (JU...), iklan (AD...), pembayaran ongkir (OKB...), pinjaman (PY...), atau cocokkan saldo (REC-...). Ambil dari daftar_catatan.');
  const payments = async (payId: string) => (await db().collection('ongkosKirim').where('payId', '==', payId).get()).docs;
  let journalId = nomor, docs: DocumentSnapshot[] = [];
  if (nomor.startsWith('AD') || nomor.startsWith('PY')) {
    docs = (await (nomor.startsWith('AD') ? db().collection('adsPurchases').where('docNo', '==', nomor) : db().collection('loans').where('loanCode', '==', nomor)).get()).docs;
    if (docs.length !== 1) throw lost();
    journalId = docs[0].data()!.journalId || '';
  } else if (nomor.startsWith('OKB')) {
    docs = await payments(nomor);
    if (!docs.length) throw lost();
    journalId = docs[0].data()!.journalId || '';
    if (!journalId) {
      const mine = await db().collection('duetDrafts').where('payId', '==', nomor).limit(1).get();
      if (mine.empty) throw notMine();
      return { jenis: 'ongkir', docs, journal: null, day: docs[0].data()!.tanggalBayar };
    }
  }
  const journal = journalId ? await journalRef(journalId).get() : null, j = journal?.data();
  if (!journal || !j) throw lost();
  if (j.createdVia !== VIA) throw notMine();
  if (j.cardBill) throw new Error(`${nomor} sudah masuk tagihan kartu kredit, jadi hanya bisa diubah di ERP.`);
  const refId = String(j.refId || ''), jenis: Jenis = REF[j.refType] || (refId.startsWith('OKB') ? 'ongkir' : 'iklan');
  // Utang dan order bukan milik catatan ini, jadi tidak menyimpan nomor jurnalnya
  if (jenis === 'pindah') return { jenis, docs: [], journal, day: dateOf(j.date) };
  if (jenis === 'bayar' || jenis === 'terima') {
    const owner = await db().doc(`${jenis === 'terima' ? 'salesOrders' : j.refType === PAY_REFS[0] ? 'loans' : 'purchaseOrders'}/${refId}`).get();
    if (!owner.exists) throw new Error(`${jenis === 'terima' ? 'Order' : 'Utang'} untuk ${nomor} sudah tidak ada. Minta pengguna mengeceknya di menu ${MENU[jenis]}.`);
    return { jenis, docs: [owner, ...(jenis === 'terima' ? (await db().collection('cashFlow').where('journalId', '==', journalId).get()).docs : [])], journal, day: dateOf(j.date) };
  }
  if (!docs.length) docs = jenis === 'ongkir' ? await payments(refId) : [await db().doc(`${COL[jenis]}/${refId}`).get()];
  if (!docs.length || docs.some((d) => d.data()?.journalId !== journalId)) throw new Error(`Catatan ${nomor} tidak cocok lagi dengan jurnalnya. Minta pengguna mengeceknya di menu ${MENU[jenis]}.`);
  return { jenis, docs, journal, day: dateOf(j.date) };
}

// ===================================================================== Daftar
export async function madeText(a: any): Promise<string> {
  const ym = String(a.bulan || toLocalDateStr().slice(0, 7)), who = String(a.karyawan || '').trim();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(ym)) throw new Error('Bulan harus YYYY-MM.');
  const [journals, drafts, checks, pays] = await Promise.all([
    db().collection('journalEntries').where('createdVia', '==', VIA).get(), db().collection('duetDrafts').where('payId', '>', '').get(), db().collection('bankReconciliations').where('createdVia', '==', VIA).get(), who ? db().collection('payroll').where('period', '>', '').get() : null,
  ]);
  const his = new Set(records((pays?.docs || []).map((d) => ({ ...d.data(), id: d.id }))).filter((r) => sameName(r.name, who)).map((r) => r.id));
  const rows = journals.docs.map((d) => ({ ...(d.data() as any), id: d.id, day: dateOf(d.data().date) })).filter((j) => j.day.startsWith(ym) && (!who || his.has(j.refId))).map((j) => {
    // Nama dan nominal gaji tidak dikirim keluar
    if (j.refType === 'payroll') return { id: j.id, day: j.day, text: `Gaji ${monthName(String(j.refId).slice(5, 12))}${who ? ` ${who}` : ''}` };
    const cash = (j.lines || []).find((l: any) => l.accountCode === ACC_KAS.ntd.code || l.accountCode === ACC_KAS.idr.code);
    return { id: j.id, day: j.day, text: `${j.description}, ${cash?.originalCurrency === 'IDR' ? money('idr', cash.originalDebitIDR || cash.originalCreditIDR) : ntExact(cash?.debit || cash?.credit || 0)}` };
  });
  if (!who) for (const d of drafts.docs) {
    const { payId, draft } = d.data();
    if (draft?.cents === 0 && String(draft.tanggal).startsWith(ym) && !(await db().collection('ongkosKirim').where('payId', '==', payId).limit(1).get()).empty) rows.push({ id: payId, day: draft.tanggal, text: `Ongkir ${draft.rows.length} order, tanpa ongkir` });
  }
  if (!who) for (const r of checkRows(checks.docs.map((d) => ({ ...d.data(), id: d.id })))) if (r.date.startsWith(ym)) rows.push({ id: r.id.toUpperCase(), day: r.date, text: `Cocokkan saldo ${KAS_NAME[r.kas]}, ${r.diff ? `selisih ${unitText(r.kas, r.diff)}` : 'cocok'}` });
  if (!rows.length) return `Tidak ada catatan buatan Duet di ${monthName(ym)}${who ? ` untuk gaji ${who}` : ''}.`;
  rows.sort((x, y) => (y.day + y.id).localeCompare(x.day + x.id));
  return [`${rows.length} catatan buatan Duet di ${monthName(ym)}. Hanya ini yang bisa diubah atau dibatalkan dari sini.`, ...rows.slice(0, 100).map((r) => `${r.id}, ${r.day}, ${r.text}`)].join('\n');
}

// ===================================================================== Draft perubahan
/** Versi dokumen waktu draft dibuat. Kalau sudah berbeda waktu disimpan, draftnya gugur. */
interface Seen { path: string; version: string }
const version = (s: DocumentSnapshot) => (s.updateTime ? `${s.updateTime.seconds}.${s.updateTime.nanoseconds}` : '');
const seenOf = (f: Found): Seen[] => [...f.docs, ...(f.journal ? [f.journal] : [])].map((s) => ({ path: s.ref.path, version: version(s) }));
/** Isi catatan yang bisa diubah. teks = untuk apa (beban) atau sumber (iklan) */
interface Fields extends Paid { tanggal: string; teks: string; kategori: string; catatan: string }
export interface EditDraft { jenis: 'ubah'; apa: 'beban' | 'iklan' | Equity; seen: Seen[]; journalId: string; docNo: string; sebelum: Fields; sesudah: Fields }
export interface CancelDraft { jenis: 'batal'; apa: Jenis; seen: Seen[]; journalId: string; nomor: string; tanggal: string; judul: string }

const fieldsOf = (f: Found): Fields => {
  const raw: any = { ...f.docs[0].data(), id: f.docs[0].id };
  if (isEquity(f.jenis)) {
    const idr = raw.currency === 'IDR', rate = Number(raw.fxRateUsed) || 0;
    return { tanggal: dateOf(raw.date), teks: '', kategori: '', catatan: String(raw.description || ''), kas: idr ? 'idr' : 'ntd', jumlah: Number(raw.amount) || 0, kurs: idr && rate ? (rate < 1 ? 1 / rate : rate) : 0, cents: Number(raw.amountNTD) || 0 };
  }
  const b = f.jenis === 'beban' ? beban(raw) : null, x = b || adBuy(raw);
  if (x.kas === 'card') throw new Error(`Catatan ini dibayar dengan kartu kredit, jadi hanya bisa diubah di ERP, menu ${MENU[f.jenis]}.`);
  return { tanggal: x.date, teks: b ? b.what : (x as any).platform, kategori: b ? b.kind : '', catatan: b ? '' : (x as any).note, kas: x.kas, jumlah: x.amount, kurs: x.rate, cents: x.cents };
};
const show = (apa: Jenis, v: Fields): string[] => [
  `Tanggal: ${v.tanggal}`, ...(apa === 'beban' ? [`Untuk: ${v.teks}`, `Kategori: ${BEBAN_KIND[v.kategori]}`] : [...(apa === 'iklan' ? [`Sumber: ${v.teks}`] : []), `Catatan: ${v.catatan || '(kosong)'}`]), paidLine(v), `${isEquity(apa) ? EQUITY[apa].cash : 'Dibayar dari'}: ${ACC_KAS[v.kas].name}`,
];

export async function prepareEdit(a: any): Promise<string> {
  const f = await find(a.nomor), { jenis } = f, has = (k: string) => a[k] !== undefined;
  if (jenis !== 'beban' && jenis !== 'iklan' && !isEquity(jenis)) throw new Error(`${NAMES[jenis]} tidak bisa diubah, sama seperti di ERP. Batalkan dengan siapkan_batal, lalu catat ulang dengan ${AGAIN[jenis]}.`);
  const wrong = (jenis === 'beban' ? ['sumber', 'catatan'] : jenis === 'iklan' ? ['keterangan', 'kategori'] : ['keterangan', 'kategori', 'sumber']).find(has);
  if (wrong) throw new Error(`${NAMES[jenis]} tidak punya ${wrong}.`);
  const sebelum = fieldsOf(f), today = toLocalDateStr();
  await assertOpen(f.day);
  const tanggal = has('tanggal') ? await readDay(a.tanggal, today) : sebelum.tanggal;
  await assertOpen(tanggal);
  let paid: Paid = { kas: sebelum.kas, jumlah: sebelum.jumlah, kurs: sebelum.kurs, cents: sebelum.cents };
  if (has('mata_uang') || has('jumlah') || has('kurs')) {
    const mata_uang = has('mata_uang') ? a.mata_uang : sebelum.kas === 'idr' ? 'IDR' : 'NTD', moved = mata_uang !== (sebelum.kas === 'idr' ? 'IDR' : 'NTD');
    if (moved && !has('jumlah')) throw new Error('Mata uangnya berganti, jadi jumlah barunya harus disebut. Tanyakan ke pengguna.');
    if (has('kurs') && mata_uang !== 'IDR') throw new Error('Kurs hanya untuk pembayaran dari Rupiah.');
    // Kurs lama dipertahankan selama masih Rupiah, sama dengan form di layar ERP
    paid = await readPaid({ mata_uang, jumlah: has('jumlah') ? a.jumlah : sebelum.jumlah, kurs: has('kurs') ? a.kurs : moved ? undefined : sebelum.kurs || undefined }, tanggal, today);
  }
  const words = (k: string, old: string) => (has(k) ? String(a[k]).trim().slice(0, 200) : old), sesudah: Fields = {
    ...paid, tanggal, teks: jenis === 'beban' ? words('keterangan', sebelum.teks) : has('sumber') ? await readSource(a.sumber) : sebelum.teks, kategori: words('kategori', sebelum.kategori), catatan: words('catatan', sebelum.catatan),
  };
  if (jenis === 'beban' && (has('keterangan') || has('kategori'))) checkBeban(sesudah.teks, sesudah.kategori);
  if (jenis === 'prive' && (paid.kas !== sebelum.kas || paid.jumlah > sebelum.jumlah)) await assertCash(paid, today, paid.kas === sebelum.kas ? sebelum.jumlah : 0);
  const was = show(jenis, sebelum), next = show(jenis, sesudah), changed = next.flatMap((t, i) => (t === was[i] ? [] : [`SEBELUM ${was[i]}\nSESUDAH ${t}`]));
  if (!changed.length) throw new Error('Tidak ada yang berubah. Sebutkan bagian yang mau diubah.');
  const docNo = f.docs[0].data()!.docNo || '';
  return keepDraft<EditDraft>({ jenis: 'ubah', apa: jenis, seen: seenOf(f), journalId: f.journal!.id, docNo, sebelum, sesudah }, [
    `Mengubah: ${NAMES[jenis]} ${docNo || f.journal!.id}`, ...changed, 'Yang tetap:', ...next.filter((t, i) => t === was[i]),
  ], 'DRAFT PERUBAHAN, pembukuan belum berubah.');
}

export async function prepareCancel(a: any): Promise<string> {
  const f = await find(a.nomor), { jenis } = f, d = f.docs[0]?.data() || {}, nomor = jenis === 'ongkir' ? d.payId : jenis === 'cocok' ? f.docs[0].id.toUpperCase() : jenis === 'pinjam' ? d.loanCode : (jenis === 'iklan' && d.docNo) || f.journal!.id;
  if (jenis !== 'cocok') await assertOpen(f.day);
  let judul: string, lines: string[], effect = 'Catatan dan jurnalnya dihapus, uangnya kembali ke kas.';
  if (jenis === 'gaji') {
    judul = `Gaji ${d.payee} ${monthName(d.period)}`;
    lines = [`Karyawan: ${d.payee}`, `Bulan gaji: ${monthName(d.period)}`, 'Nominal: lihat di menu Gaji ERP (tidak ditampilkan di sini)', `Tanggal pembukuan: ${f.day}`];
  } else if (jenis === 'ongkir') {
    const rows = f.docs.map((s) => s.data()!), cents = rows.reduce((n, r) => n + (Number(r.nominalNTDCents) || 0), 0);
    judul = `Pembayaran ongkir ${rows.length} order, ${ntExact(cents)}`;
    lines = [`Tanggal: ${f.day}`, ...rows.map((r) => `#${String(r.sourceOrderNo || r.docNo).replace(/^#+/, '')}: ${r.nominalNTDCents ? ntExact(r.nominalNTDCents) : 'tanpa ongkir'}`), `Total: ${ntExact(cents)}`];
    effect = `${f.journal ? 'Jurnalnya dihapus dan uangnya kembali ke kas. ' : ''}Ordernya kembali ke daftar yang belum dibayar.`;
  } else if (jenis === 'cocok') {
    const [r] = checkRows([{ ...d, id: f.docs[0].id }]);
    judul = `Cocokkan saldo ${KAS_NAME[r.kas]} per ${r.date}`; lines = [`Saldo per tanggal: ${r.date}`, ...r.banks.map((b) => `${b.name}: ${unitText(r.kas, b.value)}`), `Saldo di buku waktu itu: ${unitText(r.kas, r.book)}`]; effect = 'Hasil cocokkan ini dihapus. Buku tidak berubah.';
  } else if (jenis === 'pindah') {
    const j = f.journal!.data()!;
    judul = `Pindah kas ${j.description}`; lines = [`Tanggal: ${f.day}`, j.description, ...j.lines.map((l: any) => `${l.account}: ${l.accountCode === ACC.beban.code ? 'biaya' : l.debit ? 'masuk' : 'keluar'} ${l.originalCurrency === 'IDR' ? money('idr', l.originalDebitIDR || l.originalCreditIDR) : ntExact(l.debit || l.credit)}`)]; effect = 'Jurnalnya dihapus, saldo kedua kas kembali seperti sebelumnya.';
  } else if (jenis === 'pinjam') {
    const debt = readDebt('loan', f.docs[0].id, d), pays = await db().collection('journalEntries').where('refId', '==', f.docs[0].id).where('refType', '==', PAY_REFS[0]).limit(1).get();
    if (debt.paid > 0 || !pays.empty) throw new Error('Pinjaman ini sudah pernah dibayar. Batalkan pembayarannya dulu.');
    judul = `Pinjaman ${d.loanCode} dari ${d.creditorName}`; lines = [`Tanggal: ${f.day}`, `Dari: ${d.creditorName}`, `Jumlah: ${debt.cur === 'idr' ? money('idr', debt.totalIdr) : ntExact(debt.total)}`]; effect = 'Pinjaman dan jurnalnya dihapus, uangnya keluar lagi dari kas.';
  } else if (jenis === 'bayar') {
    const j = f.journal!.data()!, cash = j.lines.find((l: any) => l.accountCode === ACC_KAS.ntd.code || l.accountCode === ACC_KAS.idr.code), paid = cash.originalCurrency === 'IDR' ? money('idr', cash.originalCreditIDR) : ntExact(cash.credit);
    judul = `${j.description}, ${paid}`; lines = [`Tanggal: ${f.day}`, j.description, `Dibayar: ${paid} dari ${cash.account}`]; effect = 'Jurnalnya dihapus, uangnya kembali ke kas, dan utangnya bertambah lagi.';
  } else if (jenis === 'terima') {
    const t = fromSalesOrder({ ...d, id: f.docs[0].id } as SalesOrder), p = fromJournal(f.journal!.id, f.journal!.data());
    if (!p || p.kind !== 'in') throw new Error('Catatan ini tidak bisa dibatalkan dari sini.');
    if (p.refundedBy) throw new Error('Uang ini sudah dikembalikan ke pembeli, jadi tidak bisa dibatalkan.');
    if (['completed', 'cancelled'].includes(t.status)) throw new Error(`Order ${t.code} sudah ${statusText(t)}, jadi penerimaannya tidak bisa dibatalkan.`);
    judul = `Transfer ${t.code}, ${p.rp ? money('idr', p.rp) : ntExact(p.cashCents)}`; lines = [`Order: ${t.code}, ${t.name}`, `Tanggal uang masuk: ${f.day}`, `Uang masuk: ${p.rp ? money('idr', p.rp) : ntExact(p.cashCents)}`]; effect = `Penerimaan dan jurnalnya dihapus. Order tidak dibatalkan, tagihannya naik lagi ${ntExact(p.credited)}.`;
  } else {
    const v = fieldsOf(f);
    judul = `${isEquity(jenis) ? NAMES[jenis] : `${jenis === 'iklan' ? 'Belanja iklan ' : ''}${v.teks}`}, ${money(v.kas, v.jumlah)}`; lines = show(jenis, v);
    if (jenis === 'setoran') effect = 'Catatan dan jurnalnya dihapus, kas dan modal berkurang lagi.';
  }
  return keepDraft<CancelDraft>({ jenis: 'batal', apa: jenis, seen: seenOf(f), journalId: f.journal?.id || '', nomor, tanggal: f.day, judul }, [`Membatalkan: ${NAMES[jenis]} ${nomor}`, ...lines, `Akibatnya: ${effect}`], 'DRAFT PEMBATALAN, pembukuan belum berubah.');
}

// ===================================================================== Simpan
const CHANGED = 'Catatan ini sudah berubah sejak draft dibuat. Buat draftnya lagi supaya pengguna melihat isi yang terbaru.';
/** Membaca ulang semua dokumennya di dalam transaksi; menolak kalau ada yang berubah atau hilang */
const reread = async (tx: FirebaseFirestore.Transaction, seen: Seen[]) => {
  const snaps = await tx.getAll(...seen.map((s) => db().doc(s.path)));
  if (snaps.some((s, i) => !s.exists || version(s) !== seen[i].version)) throw new Error(CHANGED);
  return snaps;
};

async function editEquityJob(d: EditDraft, kind: Equity): Promise<Job> {
  const v = d.sesudah, old = d.sebelum, acc = await equityAccount(kind), ref = db().doc(d.seen[0].path), label = (x: Fields) => `${money(x.kas, x.jumlah)}, ${x.tanggal}${x.catatan ? `, ${x.catatan}` : ''}`;
  return {
    days: [old.tanggal, v.tanggal], journals: [], accounts: [...acc.codes, ACC_KAS[v.kas].code], head: 'Diubah', text: `${NAMES[kind]} ${label(v)}. Sebelumnya ${label(old)}. Jurnal ${d.journalId}.`,
    log: { action: 'UPDATE', entityType: 'MODAL', entityId: ref.id, details: `${NAMES[kind]} ${label(v)} (sebelumnya ${label(old)})`, sensitive: true },
    run: async (tx) => {
      await reread(tx, d.seen);
      return (now) => { acc.create(tx, now); tx.update(ref, { ...equityDoc(v), updatedAt: now }); tx.update(journalRef(d.journalId), { ...equityJournal(kind, acc, v), updatedAt: now }); };
    },
  };
}
export function editJob(d: EditDraft): Job | Promise<Job> {
  if (isEquity(d.apa)) return editEquityJob(d, d.apa);
  const v = d.sesudah, old = d.sebelum, cash = ACC_KAS[v.kas], acc = ACC[d.apa], ref = db().doc(d.seen[0].path), name = d.apa === 'iklan' ? 'Iklan ' : '';
  const label = (x: Fields) => `${x.teks}, ${money(x.kas, x.jumlah)}, ${x.tanggal}`;
  return {
    days: [old.tanggal, v.tanggal], journals: [], accounts: [acc.code, cash.code], head: 'Diubah', text: `${name}${label(v)}. Sebelumnya ${label(old)}. Jurnal ${d.journalId}.`,
    log: { action: 'UPDATE', entityType: 'BIAYA', entityId: ref.id, ...(d.docNo ? { code: d.docNo } : {}), details: `${name}${label(v)} (sebelumnya ${label(old)})` },
    run: async (tx) => {
      await reread(tx, d.seen);
      return (now) => {
        const money = { currency: v.kas === 'idr' ? 'IDR' : 'NTD', amount: v.jumlah, amountNTD: v.cents, exchangeRate: v.kas === 'idr' ? 1 / v.kurs : 1, updatedAt: now };
        tx.update(ref, d.apa === 'beban' ? { tanggal: v.tanggal, kategori: v.kategori, keterangan: v.teks, dibayarViaCode: cash.code, dibayarViaName: cash.name, ...money } : { date: v.tanggal, platform: v.teks, note: v.catatan, paidFrom: v.kas, ...money });
        tx.update(journalRef(d.journalId), { date: at(v.tanggal), description: d.apa === 'beban' ? `Beban Lain-lain (${BEBAN_KIND[v.kategori]}): ${v.teks}` : `${d.docNo} - ${v.teks}`, updatedAt: now, lines: payLines(acc, v) });
      };
    },
  };
}

export function cancelJob(d: CancelDraft): Job {
  const docs = d.seen.filter((s) => !s.path.startsWith('journalEntries/')), entity: Partial<Record<Jenis, string>> = { gaji: 'GAJI', prive: 'MODAL', setoran: 'MODAL', pinjam: 'UTANG', bayar: 'UTANG', pindah: 'BANK_KAS', cocok: 'BANK_KAS', terima: 'BANK_KAS' };
  return {
    days: d.apa === 'cocok' ? [] : [d.tanggal], journals: [], accounts: [], head: 'Dibatalkan', text: `${d.judul}. Nomor ${d.nomor}.`,
    log: { action: 'DELETE', entityType: entity[d.apa] || 'BIAYA', entityId: d.apa === 'ongkir' || !docs.length ? d.nomor : docs[0].path.split('/')[1], ...(['iklan', 'ongkir', 'pindah', 'pinjam', 'bayar', 'terima'].includes(d.apa) ? { code: d.nomor } : {}), details: `${d.judul} dibatalkan`, sensitive: true },
    run: async (tx) => {
      const snaps = await reread(tx, d.seen), journal = snaps.find((s) => s.ref.parent.id === 'journalEntries')?.data();
      return (now: Timestamp) => {
        for (const s of snaps) {
          const col = s.ref.parent.id, data = s.data()!;
          if (d.apa === 'terima' && col === 'salesOrders') tx.update(s.ref, payFields((data.amountPaid || 0) - fromJournal(d.journalId, journal)!.credited, data.totalPrice || 0, now));
          else if (d.apa === 'bayar' && col !== 'journalEntries') tx.update(s.ref, unpayFields(col === 'loans' ? 'loan' : 'po', s.id, data, journal, now));
          else if (d.apa === 'ongkir' && col === COL.ongkir) tx.update(s.ref, { status: 'Belum Dibayar', journalId: '', tanggalBayar: FieldValue.delete(), payId: FieldValue.delete(), updatedAt: now });
          else tx.delete(s.ref);
        }
      };
    },
  };
}
