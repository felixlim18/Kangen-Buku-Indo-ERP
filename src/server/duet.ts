// Sambungan ERP untuk Claude Duet: server MCP kecil (Streamable HTTP, tanpa sesi) di POST /api/duet/mcp.
//
// Tiga alat saja: melihat isian bulanan yang belum lengkap, menyiapkan Beban Lainnya, dan menyimpannya.
// Menyimpan selalu dua langkah. siapkan_beban hanya membuat draft (duetDrafts/{id}, tidak masuk pembukuan);
// simpan_beban menulis bebanLainnya + journalEntries dengan bentuk yang sama seperti saveBeban di
// src/lib/expense-posting.ts (modul itu memakai SDK klien, jadi tidak bisa dipakai di sini).
//
// Kuncinya DUET_API_KEY, dikirim Claude sebagai "Authorization: Bearer ...". Pembuatannya: npm run duet:setup.

import crypto from 'node:crypto';
import express from 'express';
import { getDb, getNextJournalId, Timestamp } from './firestore-admin';
import { monthEnd } from '../lib/accounting';
import { allDue, idleText, readItems } from '../lib/assets';
import { checkRows, dateOf, type Kas } from '../lib/bank-kas';
import { toLocalDateStr } from '../lib/date-utils';
import { adMonths, BEBAN_KIND, beban, isDay, monthlyRows, ntExact, rpText, type Monthly } from '../lib/expense-list';
import { dueMonths, records, staffList, yearMonths } from '../lib/payroll';
import { monthName, shiftMonth } from '../lib/report';

const db = () => getDb();
const all = async (name: string): Promise<any[]> => (await db().collection(name).get()).docs.map((d) => ({ ...d.data(), id: d.id }));

// Sama dengan AUTO_ACCOUNTS di src/lib/journalAuto.ts
const ACC_BEBAN = { code: '5500', name: 'Beban Lain-lain' };
const ACC_KAS: Record<Kas, { code: string; name: string }> = { ntd: { code: '1101', name: 'Cash: NTD' }, idr: { code: '1102', name: 'Cash: Rupiah' } };
// Piutang tak tertagih dicatat dari Piutang Usaha, bukan dari sini
const KINDS = Object.keys(BEBAN_KIND).filter((k) => k !== 'piutang');
const DRAFT_HOURS = 24;

// ===================================================================== Yang belum diisi
type Status = 'SELESAI' | 'BELUM' | 'TANYAKAN' | 'BELUM WAKTUNYA' | 'TIDAK ADA';
const line = (status: Status, name: string, text: string) => `[${status}] ${name}: ${text}`;

async function adsLine(ym: string, today: string, noAds: string[]): Promise<string> {
  const ads = await all('adsPurchases'), name = 'Iklan (menu Expenses, Iklan)';
  const spent = adMonths(ads, [], [], noAds, today).find((m) => m.ym === ym);
  if (spent?.spend) return line('SELESAI', name, `tercatat ${ntExact(spent.spend)} dari ${spent.buys.length} belanja. Pastikan tidak ada yang tertinggal.`);
  if (noAds.includes(ym)) return line('SELESAI', name, 'ditandai memang tidak beriklan.');
  // Order dibaca hanya kalau belanjanya kosong
  const sources = (await all('categories')).filter((c) => String(c.id).startsWith('config_type_') && c.name).map((c) => String(c.name).trim());
  const names = [...new Set([...sources, ...ads.map((a) => String(a.platform || '')).filter(Boolean)])], orders: any[] = [];
  for (let i = 0; i < names.length; i += 30) orders.push(...(await db().collection('salesOrders').where('orderType', 'in', names.slice(i, i + 30)).get()).docs.map((d) => ({ ...d.data(), id: d.id })));
  const n = adMonths(ads, orders, sources, noAds, today).find((m) => m.ym === ym)?.orders || 0;
  return n ? line('BELUM', name, `ada ${n} order dari iklan, tapi belanjanya belum dicatat.`) : line('TANYAKAN', name, 'belum ada belanja dan belum ada order dari iklan. Tanyakan apakah memang tidak beriklan.');
}

async function salaryLine(ym: string, today: string): Promise<string> {
  const docs = await all('payroll'), staff = staffList(docs), recs = records(docs), name = 'Gaji (menu Accounting, Gaji)';
  if (!staff.length) return line('TIDAK ADA', name, 'belum ada karyawan.');
  // Nominal gaji sengaja tidak pernah dikirim keluar
  const late = [...new Set(dueMonths(staff, recs, today).map((d) => d.ym))].filter((m) => m !== ym).map(monthName);
  const more = late.length ? ` Bulan lain yang belum dibayar: ${late.join(', ')}.` : '';
  const states = staff.map((s) => yearMonths(s, recs, Number(ym.slice(0, 4)), today)[Number(ym.slice(5)) - 1].state);
  const open = states.filter((s) => s === 'due' || s === 'now').length;
  if (!open) return line(more ? 'BELUM' : 'SELESAI', name, `${monthName(ym)} sudah beres.${more}`);
  const early = ym === today.slice(0, 7) && Number(today.slice(8)) < 28 && !more;
  return line(early ? 'BELUM WAKTUNYA' : 'BELUM', name, `${open} dari ${staff.length} karyawan belum dicatat untuk ${monthName(ym)}.${more}`);
}

async function assetLine(today: string, closed: string[]): Promise<string> {
  const [assets, prepaid] = await Promise.all([all('fixedAssets'), all('amortizations')]);
  const items = readItems(assets, prepaid), due = allDue(items, today, closed), name = 'Penyusutan dan amortisasi (menu Aset & Amortisasi)';
  if (due.count) return line('BELUM', name, `${due.count} beban siap dicatat, ${ntExact(due.cents)}, ${due.from === due.to ? monthName(due.from) : `${monthName(due.from)} sampai ${monthName(due.to)}`}.`);
  return items.some((i) => !i.ended) ? line('SELESAI', name, idleText(items, today) || 'tidak ada yang perlu dicatat.') : line('TIDAK ADA', name, 'tidak ada aset atau langganan.');
}

async function cashLines(today: string): Promise<string[]> {
  const rows = checkRows(await all('bankReconciliations'));
  return ([['ntd', 'Kas NTD'], ['idr', 'Kas Rupiah']] as [Kas, string][]).map(([kas, title]) => {
    const last = rows.find((r) => r.kas === kas)?.date, ago = last ? Math.round((Date.parse(today) - Date.parse(last)) / 86_400_000) : 0, name = `Cocokkan saldo ${title} (menu Bank & Kas)`;
    if (!last) return line('BELUM', name, 'belum pernah dicocokkan.');
    return line(ago > 30 ? 'BELUM' : 'SELESAI', name, `terakhir ${last}, ${ago} hari lalu.`);
  });
}

async function closingLine(today: string, closed: string[]): Promise<string> {
  const name = 'Tutup Periode (menu Double Entry, Tutup Periode)', now = today.slice(0, 7);
  const first = dateOf((await db().collection('journalEntries').orderBy('date').limit(1).get()).docs[0]?.data().date).slice(0, 7), open: string[] = [];
  if (first) for (let m = first; m < now; m = shiftMonth(m, 1)) if (!closed.includes(m)) open.push(m);
  return open.length ? line('BELUM', name, `tutup berurutan: ${open.map(monthName).join(', ')}. Ditekan sendiri di ERP, sesudah isian lain beres.`) : line('SELESAI', name, `semua bulan lalu sudah ditutup. ${monthName(now)} bisa ditutup mulai 1 ${monthName(shiftMonth(now, 1))}.`);
}

export async function pendingText(month?: string): Promise<string> {
  const today = toLocalDateStr(), now = today.slice(0, 7), ym = month || now;
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(ym)) throw new Error('Bulan ditulis YYYY-MM, misalnya 2026-12.');
  if (ym > now) throw new Error(`${monthName(ym)} belum berjalan.`);
  const [closings, settings, list] = await Promise.all([all('periodClosings'), db().doc('settings/expenses').get(), all('bebanLainnya')]);
  const closed = closings.filter((c) => c.status === 'Ditutup').map((c) => c.id), { monthly = [], noAds = [] } = (settings.data() || {}) as { monthly?: Monthly[]; noAds?: string[] };
  const routine = monthlyRows(monthly, list, ym === now ? today : monthEnd(ym)).map((m) => line(m.done ? 'SELESAI' : m.late ? 'BELUM' : 'BELUM WAKTUNYA', `Beban rutin ${m.what}`,
    m.done ? 'sudah dicatat.' : `${m.kas === 'idr' ? rpText(m.amount) : ntExact(m.amount * 100)} dari ${m.kas === 'idr' ? 'Cash Rupiah' : 'Cash NT$'}, biasanya tanggal ${m.day}, kategori ${m.kind}. Bisa dicatat lewat siapkan_beban.`));
  const rows = [
    await adsLine(ym, today, noAds), ...(routine.length ? routine : [line('TIDAK ADA', 'Beban rutin', 'belum ada pengingat tiap bulan di menu Beban Lainnya. Tanyakan apakah ada internet, sewa, atau pajak yang belum dicatat.')]),
    await salaryLine(ym, today), await assetLine(today, closed), ...(await cashLines(today)), await closingLine(today, closed),
  ];
  return [`Isian ERP ${monthName(ym)}, dicek ${today}${closed.includes(ym) ? '. Bulan ini SUDAH DITUTUP, jadi tidak bisa diisi lagi' : ''}.`, ...rows].join('\n');
}

// ===================================================================== Beban Lainnya
interface Draft { tanggal: string; keterangan: string; kategori: string; kas: Kas; jumlah: number; kurs: number; cents: number; monthlyId: string }

/** Pengeluaran yang punya menunya sendiri. Kalau masuk Beban Lainnya, laporannya salah kelompok. */
const ELSEWHERE: [RegExp, string][] = [
  [/\b(iklan|ads?|adsense|boost)\b/i, 'Expenses, Iklan'], [/\b(gaji|payroll|salary)\b/i, 'Accounting, Gaji'], [/\b(ongkir|ongkos kirim)\b/i, 'Expenses, Ongkir Transfer'],
  [/\b(freight|forwarder|kargo|cargo)\b/i, 'Freight In'], [/\bkomisi\b/i, 'Partner'], [/\b(cicilan|pinjaman|utang|hutang)\b/i, 'Accounting, Utang'], [/\b(prive|setoran modal)\b/i, 'Accounting, Modal'],
];

/** Rp per NT$ 1: kurs bulan transaksinya, lalu kurs bulan ini, lalu kurs hari ini. Tidak pernah menebak. */
async function rateFor(day: string, today: string): Promise<number> {
  for (const ym of new Set([day.slice(0, 7), today.slice(0, 7)])) {
    const rate = Number((await db().doc(`fxRates/${ym}`).get()).data()?.rateIdrPerNtd);
    if (rate > 0) return rate;
  }
  try {
    const rate = Number((await (await fetch('https://api.exchangerate-api.com/v4/latest/TWD', { signal: AbortSignal.timeout(5000) })).json())?.rates?.IDR);
    if (rate > 0) return rate;
  } catch (e) { console.warn('Kurs tidak terbaca:', e); }
  throw new Error('Kurs belum terbaca. Tanyakan kursnya (Rp per NT$ 1), lalu isi "kurs".');
}
const closedText = (day: string) => `Buku ${monthName(day.slice(0, 7))} sudah ditutup, jadi tidak bisa dicatat di bulan itu.`;
const isClosed = (data: any) => data?.status === 'Ditutup';
const money = (kas: Kas, n: number) => (kas === 'idr' ? rpText(n) : ntExact(Math.round(n * 100)));

export async function prepareBeban(a: any): Promise<string> {
  const today = toLocalDateStr(), tanggal = String(a.tanggal || today), keterangan = String(a.keterangan || '').trim().slice(0, 200), kategori = String(a.kategori || ''), jumlah = Number(a.jumlah);
  if (!isDay(tanggal) || toLocalDateStr(new Date(`${tanggal}T12:00:00`)) !== tanggal) throw new Error('Tanggal tidak benar. Tulis YYYY-MM-DD.');
  if (tanggal > today) throw new Error(`Tanggal ${tanggal} belum lewat. Hari ini ${today}.`);
  if (!keterangan) throw new Error('Tulis untuk apa pengeluarannya.');
  if (!KINDS.includes(kategori)) throw new Error(`Kategori harus salah satu dari: ${KINDS.join(', ')}.`);
  if (a.mata_uang !== 'NTD' && a.mata_uang !== 'IDR') throw new Error('Mata uang harus NTD atau IDR. Tanyakan kalau tidak disebut.');
  const kas: Kas = a.mata_uang === 'IDR' ? 'idr' : 'ntd';
  if (!Number.isFinite(jumlah) || jumlah <= 0) throw new Error('Jumlah harus angka lebih dari 0.');
  if (Math.abs(jumlah * (kas === 'idr' ? 1 : 100) - Math.round(jumlah * (kas === 'idr' ? 1 : 100))) > 1e-6) throw new Error(kas === 'idr' ? 'Rupiah harus angka bulat.' : 'NT$ paling banyak dua angka di belakang koma.');
  const other = ELSEWHERE.find(([re]) => re.test(keterangan));
  if (other) throw new Error(`"${keterangan}" bukan Beban Lainnya. Tempatnya di menu ${other[1]}, dan sambungan ini belum bisa mencatat ke sana. Minta Felix mengisinya di ERP.`);
  if (isClosed((await db().doc(`periodClosings/${tanggal.slice(0, 7)}`).get()).data())) throw new Error(closedText(tanggal));

  const kurs = kas === 'idr' ? (a.kurs === undefined ? await rateFor(tanggal, today) : Number(a.kurs)) : 0;
  if (kas === 'idr' && !(kurs >= 100 && kurs <= 2000)) throw new Error('Kurs tidak wajar. Isi Rp per NT$ 1, misalnya 520.');
  const cents = Math.round((kas === 'idr' ? jumlah / kurs : jumlah) * 100);
  if (!(cents > 0)) throw new Error('Jumlahnya terlalu kecil.');

  const same = (x: string, y: string) => x.trim().toLowerCase() === y.trim().toLowerCase();
  const [settings, month] = await Promise.all([
    db().doc('settings/expenses').get(), db().collection('bebanLainnya').where('tanggal', '>=', `${tanggal.slice(0, 7)}-01`).where('tanggal', '<=', `${tanggal.slice(0, 7)}-31`).get(),
  ]);
  const reminder = ((settings.data()?.monthly || []) as Monthly[]).find((m) => same(m.what, keterangan));
  const twins = month.docs.map((d) => beban({ ...d.data(), id: d.id })).filter((b) => same(b.what, keterangan) || (b.date === tanggal && b.kas === kas && b.amount === jumlah));

  const draft: Draft = { tanggal, keterangan, kategori, kas, jumlah, kurs, cents, monthlyId: reminder?.id || '' }, id = crypto.randomUUID();
  await db().doc(`duetDrafts/${id}`).set({ status: 'pending', draft, createdAt: Timestamp.now() });
  return [
    'DRAFT, belum masuk pembukuan. Tunjukkan ke Felix dan tunggu persetujuannya sebelum memanggil simpan_beban.', `draft_id: ${id}`, `Tanggal: ${tanggal}`, `Untuk: ${keterangan}`, `Kategori: ${BEBAN_KIND[kategori]}`,
    `Jumlah: ${money(kas, jumlah)}${kas === 'idr' ? `, dicatat ${ntExact(cents)} (kurs Rp ${kurs.toLocaleString('en-US', { maximumFractionDigits: 2 })})` : ''}`, `Dibayar dari: ${ACC_KAS[kas].name}`,
    ...(twins.length ? [`PERINGATAN, mungkin sudah pernah dicatat: ${twins.slice(0, 3).map((b) => `${b.date} ${b.what} ${money(b.kas, b.amount)}`).join('; ')}. Tanyakan dulu.`] : []),
  ].join('\n');
}

export async function saveDraft(a: any): Promise<string> {
  const id = String(a.draft_id || '');
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error('draft_id tidak benar. Panggil siapkan_beban dulu.');
  const draftRef = db().doc(`duetDrafts/${id}`), stored = (await draftRef.get()).data();
  if (!stored) throw new Error('Draft tidak ditemukan. Panggil siapkan_beban lagi.');
  const d = stored.draft as Draft, done = (journalId: string) => `Tersimpan: ${d.keterangan}, ${money(d.kas, d.jumlah)}, ${d.tanggal}. Jurnal ${journalId}. Kalau salah, hapus di menu Expenses, Beban Lainnya.`;
  if (stored.status === 'posted') return `Draft ini sudah pernah disimpan, jadi tidak dicatat dua kali. ${done(stored.journalId)}`;
  if (Date.now() - stored.createdAt.toMillis() > DRAFT_HOURS * 3_600_000) throw new Error(`Draft ini lebih dari ${DRAFT_HOURS} jam. Panggil siapkan_beban lagi.`);
  const cash = ACC_KAS[d.kas], codes = (await db().collection('coa').where('code', 'in', [ACC_BEBAN.code, cash.code]).get()).docs.map((x) => String(x.data().code));
  const lost = [ACC_BEBAN.code, cash.code].find((c) => !codes.includes(c));
  if (lost) throw new Error(`Akun ${lost} belum ada di Bagan Akun ERP.`);

  const journalId = await getNextJournalId(`${d.tanggal}T12:00:00`), journalRef = db().doc(`journalEntries/${journalId}`), bebanRef = db().collection('bebanLainnya').doc();
  const already = await db().runTransaction(async (tx) => {
    const [draft, period, taken] = await Promise.all([tx.get(draftRef), tx.get(db().doc(`periodClosings/${d.tanggal.slice(0, 7)}`)), tx.get(journalRef)]);
    if (draft.data()?.status === 'posted') return String(draft.data()!.journalId);
    if (isClosed(period.data())) throw new Error(closedText(d.tanggal));
    if (taken.exists) throw new Error(`Nomor jurnal ${journalId} sudah dipakai. Coba simpan sekali lagi.`);
    const now = Timestamp.now(), source = { createdVia: 'claude_duet' };
    tx.set(bebanRef, {
      tanggal: d.tanggal, kategori: d.kategori, keterangan: d.keterangan, dibayarViaCode: cash.code, dibayarViaName: cash.name, currency: d.kas === 'idr' ? 'IDR' : 'NTD',
      amount: d.jumlah, amountNTD: d.cents, exchangeRate: d.kas === 'idr' ? 1 / d.kurs : 1, journalId, ...(d.monthlyId ? { monthlyId: d.monthlyId } : {}), createdAt: now, ...source,
    });
    tx.set(journalRef, {
      id: journalId, date: Timestamp.fromDate(new Date(`${d.tanggal}T12:00:00`)), description: `Beban Lain-lain (${BEBAN_KIND[d.kategori]}): ${d.keterangan}`, refType: 'beban_lainnya', refId: bebanRef.id, updatedAt: now, createdAt: now, ...source,
      lines: [
        { account: ACC_BEBAN.name, accountCode: ACC_BEBAN.code, debit: d.cents, credit: 0 },
        { account: cash.name, accountCode: cash.code, debit: 0, credit: d.cents, ...(d.kas === 'idr' ? { originalCurrency: 'IDR', originalDebitIDR: 0, originalCreditIDR: Math.round(d.jumlah) } : {}) },
      ],
    });
    tx.set(db().collection('userActivities').doc(), {
      timestamp: now, userEmail: 'claude-duet', userDisplayName: 'Claude Duet', userRole: 'staff', action: 'CREATE', entityType: 'BIAYA', entityId: bebanRef.id, details: `${d.keterangan}, ${money(d.kas, d.jumlah)}`,
    });
    tx.update(draftRef, { status: 'posted', postedAt: now, journalId, bebanId: bebanRef.id });
    return '';
  });
  return already ? `Draft ini sudah pernah disimpan, jadi tidak dicatat dua kali. ${done(already)}` : done(journalId);
}

// ===================================================================== MCP
const TOOLS = [
  {
    name: 'cek_belum_diisi', title: 'Cek isian ERP yang belum lengkap',
    description: 'Lihat isian bulanan ERP KangenBukuIndo yang sudah dan belum lengkap: iklan, beban rutin, gaji, penyusutan, cocokkan saldo, dan tutup periode. Hanya membaca.',
    inputSchema: { type: 'object', properties: { bulan: { type: 'string', description: 'YYYY-MM. Kosong = bulan ini.' } }, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false }, run: (a: any) => pendingText(a.bulan),
  },
  {
    name: 'siapkan_beban', title: 'Siapkan draft beban',
    description: 'Siapkan draft satu pengeluaran kecil untuk Beban Lainnya, misalnya internet, listrik, sewa, admin bank, pajak, atau sumbangan. BELUM masuk pembukuan. JANGAN dipakai untuk iklan, gaji, ongkir, Freight In, komisi, cicilan, atau stok buku. Jangan mengarang angka: tanyakan kalau jumlah atau mata uangnya tidak disebut.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['keterangan', 'kategori', 'mata_uang', 'jumlah'],
      properties: {
        tanggal: { type: 'string', description: 'Tanggal dibayar, YYYY-MM-DD. Kosong = hari ini di Taiwan.' }, keterangan: { type: 'string', description: 'Untuk apa, singkat. Untuk beban rutin pakai nama yang persis sama dengan di cek_belum_diisi.' },
        kategori: { type: 'string', enum: KINDS, description: KINDS.map((k) => `${k} = ${BEBAN_KIND[k]}`).join(', ') }, mata_uang: { type: 'string', enum: ['NTD', 'IDR'], description: 'NTD dibayar dari Cash NT$, IDR dari Cash Rupiah.' },
        jumlah: { type: 'number', description: 'Angka tanpa pemisah ribuan.' }, kurs: { type: 'number', description: 'Rp per NT$ 1, hanya untuk IDR dan hanya kalau disebut. Kosong = kurs ERP.' },
      },
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }, run: prepareBeban,
  },
  {
    name: 'simpan_beban', title: 'Simpan beban ke pembukuan',
    description: 'Simpan draft dari siapkan_beban ke pembukuan dan potong kas. Panggil HANYA sesudah pengguna melihat draft itu dan menyetujuinya di percakapan ini. Draft yang sama tidak akan tercatat dua kali.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['draft_id'], properties: { draft_id: { type: 'string' } } },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false }, run: saveDraft,
  },
];
const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'];

async function answer(m: any): Promise<any> {
  if (!m || m.jsonrpc !== '2.0' || typeof m.method !== 'string') return { jsonrpc: '2.0', id: m?.id ?? null, error: { code: -32600, message: 'Invalid Request' } };
  if (m.id === undefined || m.id === null) return null; // notifikasi: tidak dijawab
  const ok = (result: any) => ({ jsonrpc: '2.0', id: m.id, result }), bad = (code: number, message: string) => ({ jsonrpc: '2.0', id: m.id, error: { code, message } });
  if (m.method === 'initialize') return ok({
    protocolVersion: VERSIONS.includes(m.params?.protocolVersion) ? m.params.protocolVersion : VERSIONS[0], capabilities: { tools: {} }, serverInfo: { name: 'kangenbukuindo-erp', title: 'ERP KangenBukuIndo', version: '0.1.0' },
    instructions: 'Pembukuan toko buku KangenBukuIndo di Taiwan. Jawab dalam Bahasa Indonesia yang sederhana. Tampilkan draft dan tunggu persetujuan sebelum menyimpan apa pun.',
  });
  if (m.method === 'ping') return ok({});
  if (m.method === 'tools/list') return ok({ tools: TOOLS.map(({ run: _run, ...t }) => t) });
  if (m.method !== 'tools/call') return bad(-32601, 'Method not found');
  const tool = TOOLS.find((t) => t.name === m.params?.name);
  if (!tool) return bad(-32602, 'Alat tidak dikenal');
  try {
    return ok({ content: [{ type: 'text', text: await tool.run(m.params.arguments || {}) }] });
  } catch (e: any) {
    // Pesan aturan ditulis sendiri dan aman ditampilkan; galat Firestore (punya code) tidak dibocorkan
    if (e?.code !== undefined) console.error(`duet ${tool.name}:`, e);
    return ok({ content: [{ type: 'text', text: e?.code !== undefined ? 'ERP sedang bermasalah. Belum tentu tersimpan: cek dulu di ERP sebelum mencoba lagi.' : e.message }], isError: true });
  }
}

const sha = (s: string) => crypto.createHash('sha256').update(s).digest();
const allowed = (header = ''): boolean => {
  const key = (process.env.DUET_API_KEY || '').trim();
  return key.length >= 32 && crypto.timingSafeEqual(sha(header), sha(`Bearer ${key}`));
};

export const duetApp = express();
duetApp.disable('x-powered-by');
duetApp.use('/api/duet/mcp', async (req, res) => {
  if (!allowed(req.headers.authorization)) return res.status(401).json({ error: 'Kunci tidak benar.' });
  if (req.method !== 'POST') return res.status(405).set('Allow', 'POST').json({ error: 'Hanya POST.' });
  // Server Google memakai UTC. Hitungan tanggal di src/lib mengikuti jam setempat, jadi disamakan dengan Taiwan.
  // Hanya proses fungsi duetMcp yang sampai ke baris ini.
  process.env.TZ = 'Asia/Taipei';
  const body = req.body, many = Array.isArray(body), out: any[] = [];
  for (const m of (many ? body : [body]).slice(0, 20)) { const r = await answer(m); if (r) out.push(r); }
  return out.length ? res.json(many ? out : out[0]) : res.status(202).end();
});
duetApp.use((_req, res) => res.status(404).json({ error: 'Endpoint tidak dikenal.' }));
