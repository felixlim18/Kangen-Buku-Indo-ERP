// Claude Duet, bagian mengubah dan membatalkan. HANYA catatan yang dibuat lewat Duet.
//
// Aturannya sama dengan layar ERP: Beban Lainnya dan iklan bisa diubah, gaji dan ongkir hanya bisa dibatalkan lalu dicatat ulang.
// Bentuk hasilnya sama dengan saveBeban, saveAd, deleteBeban, deleteAd, cancelOngkir (src/lib/expense-posting.ts) dan cancelSalary
// (src/lib/accounting-posting.ts); dijaga oleh scripts/emulator/test-duet.ts.
//
// Tanda buatan Duet dibaca dari jurnalnya (createdVia), bukan dari catatan ongkir: catatan itu tetap ada sesudah pembayarannya
// dibatalkan, dan bisa dibayar lagi dari layar ERP.
import { FieldValue, type DocumentSnapshot } from 'firebase-admin/firestore';
import { db } from './duet-data';
import { Timestamp } from './firestore-admin';
import { ACC, ACC_KAS, assertOpen, at, checkBeban, journalRef, keepDraft, money, paidLine, payLines, readDay, readPaid, readSource, VIA, type Job, type Paid } from './duet-posting';
import { dateOf } from '../lib/bank-kas';
import { toLocalDateStr } from '../lib/date-utils';
import { adBuy, BEBAN_KIND, beban, ntExact } from '../lib/expense-list';
import { records, sameName } from '../lib/payroll';
import { monthName } from '../lib/report';

type Jenis = 'beban' | 'iklan' | 'gaji' | 'ongkir';
const MENU: Record<Jenis, string> = { beban: 'Expenses, Beban Lainnya', iklan: 'Expenses, Iklan', gaji: 'Accounting, Gaji', ongkir: 'Expenses, Ongkir Transfer' };
const NAMES: Record<Jenis, string> = { beban: 'Beban Lainnya', iklan: 'Iklan', gaji: 'Gaji', ongkir: 'Ongkir Transfer' };
const COL: Record<Jenis, string> = { beban: 'bebanLainnya', iklan: 'adsPurchases', gaji: 'payroll', ongkir: 'ongkosKirim' };

/** Satu catatan: dokumennya (ongkir bisa banyak) dan jurnalnya. Ongkir yang semuanya NT$ 0 tidak punya jurnal. */
interface Found { jenis: Jenis; docs: DocumentSnapshot[]; journal: DocumentSnapshot | null; day: string }

async function find(input: any): Promise<Found> {
  const nomor = String(input || '').trim().toUpperCase(), lost = () => new Error(`Nomor "${nomor}" tidak ditemukan. Mungkin sudah dibatalkan. Cek dengan daftar_catatan.`);
  const notMine = () => new Error(`"${nomor}" tidak dibuat lewat Duet, jadi tidak bisa diubah atau dibatalkan dari sini. Minta pengguna mengubahnya di ERP.`);
  if (!/^(JU|AD|OKB)\d{6,}$/.test(nomor)) throw new Error('Nomor harus nomor jurnal (JU...), iklan (AD...), atau pembayaran ongkir (OKB...). Ambil dari daftar_catatan.');
  const payments = async (payId: string) => (await db().collection('ongkosKirim').where('payId', '==', payId).get()).docs;
  let journalId = nomor, docs: DocumentSnapshot[] = [];
  if (nomor.startsWith('AD')) {
    docs = (await db().collection('adsPurchases').where('docNo', '==', nomor).get()).docs;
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
  const refId = String(j.refId || ''), jenis: Jenis = j.refType === 'beban_lainnya' ? 'beban' : j.refType === 'payroll' ? 'gaji' : refId.startsWith('OKB') ? 'ongkir' : 'iklan';
  if (!docs.length) docs = jenis === 'ongkir' ? await payments(refId) : [await db().doc(`${COL[jenis]}/${refId}`).get()];
  if (!docs.length || docs.some((d) => d.data()?.journalId !== journalId)) throw new Error(`Catatan ${nomor} tidak cocok lagi dengan jurnalnya. Minta pengguna mengeceknya di menu ${MENU[jenis]}.`);
  return { jenis, docs, journal, day: dateOf(j.date) };
}

// ===================================================================== Daftar
export async function madeText(a: any): Promise<string> {
  const ym = String(a.bulan || toLocalDateStr().slice(0, 7)), who = String(a.karyawan || '').trim();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(ym)) throw new Error('Bulan harus YYYY-MM.');
  const [journals, drafts, pays] = await Promise.all([
    db().collection('journalEntries').where('createdVia', '==', VIA).get(), db().collection('duetDrafts').where('payId', '>', '').get(), who ? db().collection('payroll').where('period', '>', '').get() : null,
  ]);
  const his = new Set(records((pays?.docs || []).map((d) => ({ ...d.data(), id: d.id }))).filter((r) => sameName(r.name, who)).map((r) => r.id));
  const rows = journals.docs.map((d) => ({ ...(d.data() as any), id: d.id, day: dateOf(d.data().date) })).filter((j) => j.day.startsWith(ym) && (!who || his.has(j.refId))).map((j) => {
    // Nama dan nominal gaji tidak dikirim keluar
    if (j.refType === 'payroll') return { id: j.id, day: j.day, text: `Gaji ${monthName(String(j.refId).slice(5, 12))}${who ? ` ${who}` : ''}` };
    const cash = (j.lines || []).find((l: any) => l.credit > 0);
    return { id: j.id, day: j.day, text: `${j.description}, ${cash?.originalCurrency === 'IDR' ? money('idr', cash.originalCreditIDR) : ntExact(cash?.credit || 0)}` };
  });
  if (!who) for (const d of drafts.docs) {
    const { payId, draft } = d.data();
    if (draft?.cents === 0 && String(draft.tanggal).startsWith(ym) && !(await db().collection('ongkosKirim').where('payId', '==', payId).limit(1).get()).empty) rows.push({ id: payId, day: draft.tanggal, text: `Ongkir ${draft.rows.length} order, tanpa ongkir` });
  }
  if (!rows.length) return `Tidak ada catatan buatan Duet di ${monthName(ym)}${who ? ` untuk gaji ${who}` : ''}.`;
  rows.sort((x, y) => (y.day + y.id).localeCompare(x.day + x.id));
  return [`${rows.length} catatan buatan Duet di ${monthName(ym)}. Hanya ini yang bisa diubah atau dibatalkan dari sini.`, ...rows.slice(0, 100).map((r) => `${r.id}, ${r.day}, ${r.text}`)].join('\n');
}

// ===================================================================== Draft perubahan
/** Versi dokumen waktu draft dibuat. Kalau sudah berbeda waktu disimpan, draftnya gugur. */
interface Seen { path: string; version: string }
const version = (s: DocumentSnapshot) => (s.updateTime ? `${s.updateTime.seconds}.${s.updateTime.nanoseconds}` : '');
const seenOf = (f: Found): Seen[] => [...f.docs, ...(f.journal ? [f.journal] : [])].map((s) => ({ path: s.ref.path, version: version(s) }));
/** Isi beban atau iklan yang bisa diubah */
interface Fields extends Paid { tanggal: string; teks: string; kategori: string; catatan: string }
export interface EditDraft { jenis: 'ubah'; apa: 'beban' | 'iklan'; seen: Seen[]; journalId: string; docNo: string; sebelum: Fields; sesudah: Fields }
export interface CancelDraft { jenis: 'batal'; apa: Jenis; seen: Seen[]; journalId: string; nomor: string; tanggal: string; judul: string }

const fieldsOf = (f: Found): Fields => {
  const raw = { ...f.docs[0].data(), id: f.docs[0].id }, b = f.jenis === 'beban' ? beban(raw) : null, x = b || adBuy(raw);
  return { tanggal: x.date, teks: b ? b.what : (x as any).platform, kategori: b ? b.kind : '', catatan: b ? '' : (x as any).note, kas: x.kas, jumlah: x.amount, kurs: x.rate, cents: x.cents };
};
const show = (apa: Jenis, v: Fields): string[] => [
  `Tanggal: ${v.tanggal}`, ...(apa === 'beban' ? [`Untuk: ${v.teks}`, `Kategori: ${BEBAN_KIND[v.kategori]}`] : [`Sumber: ${v.teks}`, `Catatan: ${v.catatan || '(kosong)'}`]), paidLine(v), `Dibayar dari: ${ACC_KAS[v.kas].name}`,
];

export async function prepareEdit(a: any): Promise<string> {
  const f = await find(a.nomor), { jenis } = f, has = (k: string) => a[k] !== undefined;
  if (jenis === 'gaji' || jenis === 'ongkir') throw new Error(`${NAMES[jenis]} tidak bisa diubah, sama seperti di ERP. Batalkan dengan siapkan_batal, lalu catat ulang dengan siapkan_${jenis}.`);
  const wrong = (jenis === 'beban' ? ['sumber', 'catatan'] : ['keterangan', 'kategori']).find(has);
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
  const was = show(jenis, sebelum), next = show(jenis, sesudah), changed = next.flatMap((t, i) => (t === was[i] ? [] : [`SEBELUM ${was[i]}\nSESUDAH ${t}`]));
  if (!changed.length) throw new Error('Tidak ada yang berubah. Sebutkan bagian yang mau diubah.');
  const docNo = f.docs[0].data()!.docNo || '';
  return keepDraft<EditDraft>({ jenis: 'ubah', apa: jenis, seen: seenOf(f), journalId: f.journal!.id, docNo, sebelum, sesudah }, [
    `Mengubah: ${NAMES[jenis]} ${docNo || f.journal!.id}`, ...changed, 'Yang tetap:', ...next.filter((t, i) => t === was[i]),
  ], 'DRAFT PERUBAHAN, pembukuan belum berubah.');
}

export async function prepareCancel(a: any): Promise<string> {
  const f = await find(a.nomor), { jenis } = f, d = f.docs[0].data()!, nomor = jenis === 'ongkir' ? d.payId : d.docNo || f.journal!.id;
  await assertOpen(f.day);
  let judul: string, lines: string[], effect = 'Catatan dan jurnalnya dihapus, uangnya kembali ke kas.';
  if (jenis === 'gaji') {
    judul = `Gaji ${d.payee} ${monthName(d.period)}`;
    lines = [`Karyawan: ${d.payee}`, `Bulan gaji: ${monthName(d.period)}`, 'Nominal: lihat di menu Gaji ERP (tidak ditampilkan di sini)', `Tanggal pembukuan: ${f.day}`];
  } else if (jenis === 'ongkir') {
    const rows = f.docs.map((s) => s.data()!), cents = rows.reduce((n, r) => n + (Number(r.nominalNTDCents) || 0), 0);
    judul = `Pembayaran ongkir ${rows.length} order, ${ntExact(cents)}`;
    lines = [`Tanggal: ${f.day}`, ...rows.map((r) => `#${String(r.sourceOrderNo || r.docNo).replace(/^#+/, '')}: ${r.nominalNTDCents ? ntExact(r.nominalNTDCents) : 'tanpa ongkir'}`), `Total: ${ntExact(cents)}`];
    effect = `${f.journal ? 'Jurnalnya dihapus dan uangnya kembali ke kas. ' : ''}Ordernya kembali ke daftar yang belum dibayar.`;
  } else {
    const v = fieldsOf(f);
    judul = `${jenis === 'iklan' ? 'Belanja iklan ' : ''}${v.teks}, ${money(v.kas, v.jumlah)}`; lines = show(jenis, v);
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

export function editJob(d: EditDraft): Job {
  const v = d.sesudah, old = d.sebelum, cash = ACC_KAS[v.kas], acc = ACC[d.apa], ref = db().doc(d.seen[0].path), name = d.apa === 'iklan' ? 'Iklan ' : '';
  const label = (x: Fields) => `${x.teks}, ${money(x.kas, x.jumlah)}, ${x.tanggal}`;
  return {
    days: [old.tanggal, v.tanggal], journals: [], accounts: [acc.code, cash.code], head: 'Diubah', text: `${name}${label(v)}. Sebelumnya ${label(old)}. Jurnal ${d.journalId}.`,
    log: { action: 'UPDATE', entityType: 'BIAYA', entityId: ref.id, ...(d.docNo ? { code: d.docNo } : {}), details: `${name}${label(v)} (sebelumnya ${label(old)})` },
    run: async (tx) => {
      await reread(tx, d.seen);
      return (now) => {
        const money = { currency: v.kas === 'idr' ? 'IDR' : 'NTD', amount: v.jumlah, amountNTD: v.cents, exchangeRate: v.kas === 'idr' ? 1 / v.kurs : 1, updatedAt: now };
        tx.update(ref, d.apa === 'beban' ? { tanggal: v.tanggal, kategori: v.kategori, keterangan: v.teks, dibayarViaCode: cash.code, dibayarViaName: cash.name, ...money } : { date: v.tanggal, platform: v.teks, note: v.catatan, ...money });
        tx.update(journalRef(d.journalId), { date: at(v.tanggal), description: d.apa === 'beban' ? `Beban Lain-lain (${BEBAN_KIND[v.kategori]}): ${v.teks}` : `${d.docNo} - ${v.teks}`, updatedAt: now, lines: payLines(acc, v) });
      };
    },
  };
}

export function cancelJob(d: CancelDraft): Job {
  const docs = d.seen.filter((s) => !s.path.startsWith('journalEntries/'));
  return {
    days: [d.tanggal], journals: [], accounts: [], head: 'Dibatalkan', text: `${d.judul}. Nomor ${d.nomor}.`,
    log: { action: 'DELETE', entityType: d.apa === 'gaji' ? 'GAJI' : 'BIAYA', entityId: d.apa === 'ongkir' ? d.nomor : docs[0].path.split('/')[1], ...(d.apa === 'iklan' || d.apa === 'ongkir' ? { code: d.nomor } : {}), details: `${d.judul} dibatalkan`, sensitive: true },
    run: async (tx) => {
      const snaps = await reread(tx, d.seen);
      return (now: Timestamp) => {
        for (const s of snaps) {
          if (d.apa === 'ongkir' && s.ref.parent.id === COL.ongkir) tx.update(s.ref, { status: 'Belum Dibayar', journalId: '', tanggalBayar: FieldValue.delete(), payId: FieldValue.delete(), updatedAt: now });
          else tx.delete(s.ref);
        }
      };
    },
  };
}
