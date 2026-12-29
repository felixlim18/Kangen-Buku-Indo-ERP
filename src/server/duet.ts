// Sambungan ERP untuk Claude Duet: server MCP kecil (Streamable HTTP, tanpa sesi) di POST /api/duet/mcp.
//
// Membaca: duet-read.ts (seluruh ERP) dan duet-check.ts (isian bulanan). Mencatat: duet-posting.ts, duet-modal.ts, duet-utang.ts, duet-terima.ts, dan duet-kas.ts. Mengubah dan membatalkan catatan buatan Duet: duet-change.ts.
// Yang menulis selalu dua langkah: draft, lalu simpan (duet-save.ts) sesudah pengguna setuju.
// Kuncinya DUET_API_KEY, dikirim Claude sebagai "Authorization: Bearer ...". Pembuatannya: npm run duet:setup.
import crypto from 'node:crypto';
import express from 'express';
import { BEBAN_KIND } from '../lib/expense-list';
import { ongkirText, pendingText } from './duet-check';
import { madeText, prepareCancel, prepareEdit } from './duet-change';
import { prepareCheck, prepareMove } from './duet-kas';
import { prepareEquity } from './duet-modal';
import { KINDS, prepareAd, prepareBeban, prepareOngkir, prepareSalary } from './duet-posting';
import { readErp, SECTIONS } from './duet-read';
import { saveDraft } from './duet-save';
import { prepareReceive } from './duet-terima';
import { prepareDebt } from './duet-utang';

const text = (description: string) => ({ type: 'string', description }), object = (required: string[], properties: Record<string, unknown>) => ({ type: 'object', additionalProperties: false, required, properties });
const DAY = text('Tanggal dibayar, YYYY-MM-DD. Kosong = hari ini di Taiwan.');
const MONEY = {
  mata_uang: { type: 'string', enum: ['NTD', 'IDR'], description: 'NTD dibayar dari Cash NT$, IDR dari Cash Rupiah.' }, jumlah: { type: 'number', description: 'Angka tanpa pemisah ribuan.' },
  kurs: { type: 'number', description: 'Rp per NT$ 1, hanya untuk IDR dan hanya kalau disebut. Kosong = kurs ERP.' },
};
const FROM = { type: 'string', enum: ['NTD', 'IDR'], description: 'Kas yang dipakai: NTD = Cash NT$, IDR = Cash Rupiah. Tanyakan kalau tidak disebut.' };
const READ = { readOnlyHint: true, openWorldHint: false }, DRAFT = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
const NOMOR = text('Nomor dari daftar_catatan: JU... (jurnal), AD... (iklan), OKB... (ongkir), PY... (pinjaman), atau REC-... (cocokkan saldo).');
const KATEGORI = { type: 'string', enum: KINDS, description: KINDS.map((k) => `${k} = ${BEBAN_KIND[k]}`).join(', ') };
const NOT_YET = 'BELUM masuk pembukuan. Jangan mengarang angka: tanyakan yang tidak disebut.';

const TOOLS = [
  {
    name: 'lihat_erp', title: 'Lihat data ERP', annotations: READ, run: readErp,
    description: `Baca data ERP KangenBukuIndo, angkanya sama dengan layar ERP. Hanya membaca. Mulai dari ringkasan kalau tidak jelas bagian mana. Bagian: ${Object.entries(SECTIONS).map(([k, s]) => `${k} = ${s.about}`).join('; ')}.`,
    inputSchema: object(['bagian'], { bagian: { type: 'string', enum: Object.keys(SECTIONS), description: 'Bagian ERP yang dibaca.' }, bulan: text('YYYY-MM. Kosong = bulan ini, atau semua waktu kalau mencari order, jurnal, pembelian, atau transaksi kas.'), cari: text('Kata yang dicari, arti menurut bagiannya. Kosong = semua.') }),
  },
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
    description: `Siapkan draft satu pengeluaran kecil untuk Beban Lainnya, misalnya internet, listrik, sewa, admin bank, pajak, atau sumbangan. ${NOT_YET} JANGAN dipakai untuk iklan, gaji, ongkir, prive, Freight In, komisi, cicilan, atau stok buku.`,
    inputSchema: object(['keterangan', 'kategori', 'mata_uang', 'jumlah'], {
      tanggal: DAY, keterangan: text('Untuk apa, singkat. Untuk beban rutin pakai nama yang persis sama dengan di cek_belum_diisi.'), kategori: KATEGORI, ...MONEY,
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
    name: 'siapkan_modal', title: 'Siapkan draft prive atau setoran modal', annotations: DRAFT, run: prepareEquity,
    description: `Siapkan draft prive (Felix mengambil uang usaha untuk keperluan pribadi) atau setoran modal (Felix menambah uang ke usaha dan tidak minta dikembalikan). ${NOT_YET} Kalau pengguna hanya bilang "ambil uang" atau "masukkan uang", TANYAKAN dulu: uang keluar bisa berarti prive, beban toko, atau bayar utang; uang masuk bisa berarti setoran modal atau pinjaman. Pinjaman dan pembayaran utang memakai siapkan_utang.`,
    inputSchema: object(['jenis', 'mata_uang', 'jumlah'], {
      jenis: { type: 'string', enum: ['prive', 'setoran'], description: 'prive = uang usaha diambil pemilik. setoran = uang pemilik masuk ke usaha.' }, tanggal: text('Tanggal uangnya diambil atau disetor, YYYY-MM-DD. Kosong = hari ini di Taiwan.'),
      ...MONEY, mata_uang: { ...MONEY.mata_uang, description: 'Kas yang berubah: NTD = Cash NT$, IDR = Cash Rupiah. Tanyakan kalau tidak disebut.' }, catatan: text('Boleh kosong.'),
    }),
  },
  {
    name: 'siapkan_utang', title: 'Siapkan draft pinjaman atau bayar utang', annotations: DRAFT, run: prepareDebt,
    description: `Siapkan draft pinjaman baru yang uangnya masuk ke usaha, atau pembayaran utang: pinjaman (misalnya ke Felix) atau PO yang belum dibayar. Sisa utangnya bisa dilihat di lihat_erp bagian utang. ${NOT_YET} Pembayaran dibagi ke utang terlama dulu; tunjukkan pembagiannya. Uang pemilik yang tidak minta dikembalikan = siapkan_modal.`,
    inputSchema: object(['jenis', 'mata_uang', 'jumlah'], {
      jenis: { type: 'string', enum: ['pinjam', 'bayar'], description: 'pinjam = pinjaman masuk ke kas. bayar = kas keluar untuk melunasi utang.' }, siapa: text('Nama yang meminjamkan atau yang dibayar. Wajib untuk pinjam.'), kode: text('Hanya bayar, kalau pengguna menunjuk satu utang: kode PY... atau PO...'),
      tanggal: text('Tanggal uangnya masuk atau dibayar, YYYY-MM-DD. Kosong = hari ini di Taiwan.'), ...MONEY, mata_uang: { ...MONEY.mata_uang, description: 'Kas yang berubah: NTD = Cash NT$, IDR = Cash Rupiah. Tanyakan kalau tidak disebut.' },
      kurs: { type: 'number', description: 'Rp per NT$ 1, hanya kalau Rupiah terlibat dan hanya kalau disebut. Kosong = kurs ERP.' }, catatan: text('Boleh kosong.'),
    }),
  },
  {
    name: 'siapkan_transfer', title: 'Siapkan draft transfer masuk dari pembeli', annotations: DRAFT, run: prepareReceive,
    description: `Siapkan draft uang transfer pembeli yang sudah masuk, untuk satu atau banyak order. Kode order dan sisa tagihannya ada di lihat_erp bagian transfer. Kalau pengguna hanya menyebut nama dan ordernya lebih dari satu, tanyakan yang mana. ${NOT_YET} Bukan untuk COD, Shopee, atau pengembalian uang ke pembeli: itu diisi di ERP.`,
    inputSchema: object(['order', 'masuk_ke'], {
      masuk_ke: { type: 'string', enum: ['NTD', 'IDR'], description: 'Kas yang menerima: NTD = rekening Taiwan, IDR = rekening Indonesia. Tanyakan kalau tidak disebut.' }, tanggal: text('Tanggal uangnya masuk, YYYY-MM-DD. Kosong = hari ini di Taiwan.'),
      order: { type: 'array', minItems: 1, maxItems: 50, items: object(['kode', 'jumlah'], {
        kode: text('Kode order lengkap, misalnya #S261228011.'), jumlah: { type: 'number', description: 'Uang yang benar-benar masuk, dalam mata uang masuk_ke.' }, anggap_lunas: { type: 'boolean', description: 'true HANYA kalau pengguna bilang kekurangannya diikhlaskan. Kosong = sisanya tetap ditagih.' },
      }) }, kurs: { type: 'number', description: 'Rp per NT$ 1, hanya untuk IDR dan hanya kalau disebut. Kosong = kurs ERP.' }, catatan: text('Misalnya 5 digit akhir rekening pengirim. Boleh kosong.'),
    }),
  },
  {
    name: 'siapkan_pindah_kas', title: 'Siapkan draft pindah uang antar kas', annotations: DRAFT, run: prepareMove,
    description: `Siapkan draft tukar uang dari Kas NTD ke Kas Rupiah atau sebaliknya. ${NOT_YET} Jumlah yang diterima harus dari pengguna, jangan dihitung sendiri dari kurs. Pindah antar rekening dengan mata uang yang sama tidak perlu dicatat karena saldo bukunya tidak berubah.`,
    inputSchema: object(['dari', 'dikirim', 'diterima'], {
      dari: { type: 'string', enum: ['NTD', 'IDR'], description: 'Kas asal. Tujuannya otomatis kas yang satunya.' }, dikirim: { type: 'number', description: 'Jumlah keluar dari kas asal, di luar biaya.' }, diterima: { type: 'number', description: 'Jumlah yang sampai di kas tujuan, dalam mata uang kas tujuan.' },
      biaya: { type: 'number', description: 'Biaya transfer dalam mata uang kas asal. Kosong = tidak ada.' }, tanggal: text('YYYY-MM-DD. Kosong = hari ini di Taiwan.'), catatan: text('Misalnya tukar di Wise. Boleh kosong.'),
    }),
  },
  {
    name: 'siapkan_cocokkan_saldo', title: 'Siapkan draft cocokkan saldo', annotations: DRAFT, run: prepareCheck,
    description: 'Bandingkan saldo rekening di m-banking dengan saldo buku, lalu siapkan catatan hasilnya. Tidak mengubah buku, walaupun ada selisih. Butuh saldo SEMUA rekening di kas itu; nama rekeningnya ada di lihat_erp bagian bank_kas. Jangan mengarang saldo.',
    inputSchema: object(['kas', 'rekening'], {
      kas: { type: 'string', enum: ['NTD', 'IDR'], description: 'NTD = Kas NTD, IDR = Kas Rupiah.' }, tanggal: text('Saldo per tanggal, YYYY-MM-DD. Kosong = hari ini di Taiwan.'),
      rekening: { type: 'array', minItems: 1, items: object(['nama', 'saldo'], { nama: text('Nama rekening seperti di ERP.'), saldo: { type: 'number', description: 'Saldo di m-banking.' } }) }, catatan: text('Boleh kosong.'),
    }),
  },
  {
    name: 'daftar_catatan', title: 'Lihat catatan buatan Duet', annotations: READ, run: madeText,
    description: 'Daftar catatan yang dibuat lewat Duet dalam satu bulan, dengan nomornya. Hanya catatan ini yang bisa diubah atau dibatalkan. Hanya membaca.',
    inputSchema: object([], { bulan: text('YYYY-MM. Kosong = bulan ini.'), karyawan: text('Nama, hanya untuk mencari gaji satu orang.') }),
  },
  {
    name: 'siapkan_ubah', title: 'Siapkan draft perubahan', annotations: DRAFT, run: prepareEdit,
    description: 'Siapkan perubahan satu catatan Beban Lainnya, iklan, prive, atau setoran modal buatan Duet yang sudah tersimpan. Isi hanya bagian yang diubah. Tunjukkan SEBELUM dan SESUDAH ke pengguna. BELUM mengubah pembukuan. Yang lain tidak bisa diubah: batalkan lalu catat ulang. Begitu juga prive yang seharusnya setoran, atau sebaliknya.',
    inputSchema: object(['nomor'], { nomor: NOMOR, tanggal: text('Tanggal dibayar yang baru, YYYY-MM-DD.'), keterangan: text('Hanya beban.'), kategori: { ...KATEGORI, description: `Hanya beban. ${KATEGORI.description}` }, sumber: text('Hanya iklan.'), catatan: text('Hanya iklan, prive, dan setoran modal. Teks kosong = hapus catatannya.'), ...MONEY }),
  },
  {
    name: 'siapkan_batal', title: 'Siapkan draft pembatalan', annotations: DRAFT, run: prepareCancel,
    description: 'Siapkan pembatalan satu catatan buatan Duet: beban, iklan, gaji, ongkir, prive, setoran modal, pinjaman, pembayaran utang, transfer pembeli, pindah kas, atau cocokkan saldo. BELUM membatalkan apa pun. Kalau pengguna tidak menyebut catatan yang mana dengan jelas, tanyakan dulu.',
    inputSchema: object(['nomor'], { nomor: NOMOR }),
  },
  {
    name: 'simpan_draft', title: 'Simpan draft ke pembukuan', annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false }, run: saveDraft,
    description: 'Jalankan satu draft dari alat siapkan_*: mencatat, mengubah, atau membatalkan di pembukuan. Panggil HANYA sesudah pengguna melihat draft itu dan menyetujuinya di percakapan ini. Draft yang sama tidak akan dijalankan dua kali.',
    inputSchema: object(['draft_id'], { draft_id: text('Dari draft yang disetujui.') }),
  },
];
const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'];

async function answer(m: any): Promise<any> {
  if (!m || m.jsonrpc !== '2.0' || typeof m.method !== 'string') return { jsonrpc: '2.0', id: m?.id ?? null, error: { code: -32600, message: 'Invalid Request' } };
  if (m.id === undefined || m.id === null) return null; // notifikasi: tidak dijawab
  const ok = (result: any) => ({ jsonrpc: '2.0', id: m.id, result }), bad = (code: number, message: string) => ({ jsonrpc: '2.0', id: m.id, error: { code, message } });
  if (m.method === 'initialize') return ok({
    protocolVersion: VERSIONS.includes(m.params?.protocolVersion) ? m.params.protocolVersion : VERSIONS[0], capabilities: { tools: {} }, serverInfo: { name: 'kangenbukuindo-erp', title: 'ERP KangenBukuIndo', version: '0.6.0' },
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
