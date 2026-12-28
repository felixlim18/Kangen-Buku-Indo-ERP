// Sambungan ERP untuk Claude Duet: server MCP kecil (Streamable HTTP, tanpa sesi) di POST /api/duet/mcp.
//
// Membaca: duet-check.ts. Mencatat: duet-posting.ts, selalu dua langkah (draft, lalu simpan sesudah pengguna setuju).
// Kuncinya DUET_API_KEY, dikirim Claude sebagai "Authorization: Bearer ...". Pembuatannya: npm run duet:setup.
import crypto from 'node:crypto';
import express from 'express';
import { BEBAN_KIND } from '../lib/expense-list';
import { ongkirText, pendingText } from './duet-check';
import { KINDS, prepareAd, prepareBeban, prepareOngkir, prepareSalary, saveDraft } from './duet-posting';

const text = (description: string) => ({ type: 'string', description }), object = (required: string[], properties: Record<string, unknown>) => ({ type: 'object', additionalProperties: false, required, properties });
const DAY = text('Tanggal dibayar, YYYY-MM-DD. Kosong = hari ini di Taiwan.');
const MONEY = {
  mata_uang: { type: 'string', enum: ['NTD', 'IDR'], description: 'NTD dibayar dari Cash NT$, IDR dari Cash Rupiah.' }, jumlah: { type: 'number', description: 'Angka tanpa pemisah ribuan.' },
  kurs: { type: 'number', description: 'Rp per NT$ 1, hanya untuk IDR dan hanya kalau disebut. Kosong = kurs ERP.' },
};
const FROM = { type: 'string', enum: ['NTD', 'IDR'], description: 'Kas yang dipakai: NTD = Cash NT$, IDR = Cash Rupiah. Tanyakan kalau tidak disebut.' };
const READ = { readOnlyHint: true, openWorldHint: false }, DRAFT = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
const NOT_YET = 'BELUM masuk pembukuan. Jangan mengarang angka: tanyakan yang tidak disebut.';

const TOOLS = [
  {
    name: 'cek_belum_diisi', title: 'Cek isian ERP yang belum lengkap', annotations: READ, run: (a: any) => pendingText(a.bulan),
    description: 'Lihat isian bulanan ERP KangenBukuIndo yang sudah dan belum lengkap: iklan, beban rutin, gaji, ongkir, penyusutan, cocokkan saldo, dan tutup periode. Hanya membaca.',
    inputSchema: object([], { bulan: text('YYYY-MM. Kosong = bulan ini.') }),
  },
  {
    name: 'daftar_ongkir', title: 'Lihat ongkir yang belum dibayar', annotations: READ, run: () => ongkirText(),
    description: 'Daftar order transfer yang sudah dikirim dan ongkirnya belum dicatat, dengan kode ordernya. Hanya membaca.', inputSchema: object([], {}),
  },
  {
    name: 'siapkan_beban', title: 'Siapkan draft beban', annotations: DRAFT, run: prepareBeban,
    description: `Siapkan draft satu pengeluaran kecil untuk Beban Lainnya, misalnya internet, listrik, sewa, admin bank, pajak, atau sumbangan. ${NOT_YET} JANGAN dipakai untuk iklan, gaji, ongkir, Freight In, komisi, cicilan, atau stok buku.`,
    inputSchema: object(['keterangan', 'kategori', 'mata_uang', 'jumlah'], {
      tanggal: DAY, keterangan: text('Untuk apa, singkat. Untuk beban rutin pakai nama yang persis sama dengan di cek_belum_diisi.'), kategori: { type: 'string', enum: KINDS, description: KINDS.map((k) => `${k} = ${BEBAN_KIND[k]}`).join(', ') }, ...MONEY,
    }),
  },
  {
    name: 'siapkan_iklan', title: 'Siapkan draft belanja iklan', annotations: DRAFT, run: prepareAd,
    description: `Siapkan draft satu belanja iklan, misalnya top up Meta Ads atau Shopee Ads. ${NOT_YET}`,
    inputSchema: object(['sumber', 'mata_uang', 'jumlah'], { tanggal: DAY, sumber: text('Nama sumber iklan seperti di Pengaturan ERP, misalnya Meta Ads. Iklan Facebook dan Instagram = Meta Ads. Kalau tidak cocok, alat ini menyebutkan pilihannya.'), ...MONEY, catatan: text('Boleh kosong.') }),
  },
  {
    name: 'siapkan_gaji', title: 'Siapkan draft gaji', annotations: DRAFT, run: prepareSalary,
    description: `Siapkan draft gaji tetap satu bulan yang memang sudah dibayar. Nominalnya diambil dari menu Gaji ERP dan tidak ditampilkan; jangan menanyakan nominalnya. ${NOT_YET}`,
    inputSchema: object(['bulan', 'dibayar_dari'], { bulan: text('Bulan gaji, YYYY-MM.'), dibayar_dari: FROM, karyawan: { type: 'array', items: { type: 'string' }, description: 'Nama, hanya kalau disebut. Kosong = semua yang belum dicatat di bulan itu.' } }),
  },
  {
    name: 'siapkan_ongkir', title: 'Siapkan draft ongkir', annotations: DRAFT, run: prepareOngkir,
    description: `Siapkan draft ongkir untuk satu atau banyak order di daftar_ongkir. ${NOT_YET}`,
    inputSchema: object(['order', 'dibayar_dari'], {
      tanggal: DAY, dibayar_dari: FROM, order: { type: 'array', minItems: 1, maxItems: 100, items: object(['kode', 'jumlah_ntd'], { kode: text('Kode order lengkap, misalnya #S261228011.'), jumlah_ntd: { type: 'number', description: 'Ongkir dalam NT$. 0 = tanpa ongkir.' } }) },
    }),
  },
  {
    name: 'simpan_draft', title: 'Simpan draft ke pembukuan', annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false }, run: saveDraft,
    description: 'Simpan satu draft dari siapkan_beban, siapkan_iklan, siapkan_gaji, atau siapkan_ongkir ke pembukuan dan potong kas. Panggil HANYA sesudah pengguna melihat draft itu dan menyetujuinya di percakapan ini. Draft yang sama tidak akan tercatat dua kali.',
    inputSchema: object(['draft_id'], { draft_id: text('Dari draft yang disetujui.') }),
  },
];
const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'];

async function answer(m: any): Promise<any> {
  if (!m || m.jsonrpc !== '2.0' || typeof m.method !== 'string') return { jsonrpc: '2.0', id: m?.id ?? null, error: { code: -32600, message: 'Invalid Request' } };
  if (m.id === undefined || m.id === null) return null; // notifikasi: tidak dijawab
  const ok = (result: any) => ({ jsonrpc: '2.0', id: m.id, result }), bad = (code: number, message: string) => ({ jsonrpc: '2.0', id: m.id, error: { code, message } });
  if (m.method === 'initialize') return ok({
    protocolVersion: VERSIONS.includes(m.params?.protocolVersion) ? m.params.protocolVersion : VERSIONS[0], capabilities: { tools: {} }, serverInfo: { name: 'kangenbukuindo-erp', title: 'ERP KangenBukuIndo', version: '0.2.0' },
    instructions: 'Pembukuan toko buku KangenBukuIndo di Taiwan. Jawab dalam Bahasa Indonesia yang sederhana. Tampilkan draft dan tunggu persetujuan sebelum menyimpan apa pun.',
  });
  if (m.method === 'ping') return ok({});
  if (m.method === 'tools/list') return ok({ tools: TOOLS.map(({ run: _run, ...t }) => t) });
  if (m.method !== 'tools/call') return bad(-32601, 'Method not found');
  const tool = TOOLS.find((t) => t.name === m.params?.name);
  if (!tool) return bad(-32602, 'Alat tidak dikenal. Muat ulang daftar alatnya.');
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
