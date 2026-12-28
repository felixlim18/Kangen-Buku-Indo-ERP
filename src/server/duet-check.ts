// Claude Duet, bagian membaca: isian bulanan yang belum lengkap dan ongkir yang belum dibayar. Tidak menulis apa pun.
import { getDb } from './firestore-admin';
import { monthEnd } from '../lib/accounting';
import { allDue, idleText, readItems } from '../lib/assets';
import { checkRows, dateOf, type Kas } from '../lib/bank-kas';
import { toLocalDateStr } from '../lib/date-utils';
import { adMonths, monthlyRows, ntExact, ongkirOpen, ongkirSince, rpText, type Monthly, type OngkirRow } from '../lib/expense-list';
import { dueMonths, records, staffList, yearMonths } from '../lib/payroll';
import { monthName, shiftMonth } from '../lib/report';

const db = () => getDb();
export const all = async (name: string): Promise<any[]> => (await db().collection(name).get()).docs.map((d) => ({ ...d.data(), id: d.id }));
/** Sumber iklan di Pengaturan yang tidak disembunyikan */
export const adSources = (categories: any[], hidden = false): string[] => categories.filter((c) => String(c.id).startsWith('config_type_') && c.name && (hidden || !c.hidden)).map((c) => String(c.name).trim());

// ===================================================================== Yang belum diisi
type Status = 'SELESAI' | 'BELUM' | 'TANYAKAN' | 'BELUM WAKTUNYA' | 'TIDAK ADA';
const line = (status: Status, name: string, text: string) => `[${status}] ${name}: ${text}`;

async function adsLine(ym: string, today: string, noAds: string[], orders: any[]): Promise<string> {
  const ads = await all('adsPurchases'), name = 'Iklan (menu Expenses, Iklan)';
  const spent = adMonths(ads, [], [], noAds, today).find((m) => m.ym === ym);
  if (spent?.spend) return line('SELESAI', name, `tercatat ${ntExact(spent.spend)} dari ${spent.buys.length} belanja. Pastikan tidak ada yang tertinggal.`);
  if (noAds.includes(ym)) return line('SELESAI', name, 'ditandai memang tidak beriklan.');
  const sources = adSources(await all('categories'), true);
  const n = adMonths(ads, orders, sources, noAds, today).find((m) => m.ym === ym)?.orders || 0;
  return n ? line('BELUM', name, `ada ${n} order dari iklan, tapi belanjanya belum dicatat. Bisa dicatat lewat siapkan_iklan.`) : line('TANYAKAN', name, 'belum ada belanja dan belum ada order dari iklan. Tanyakan apakah memang tidak beriklan.');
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
  return line(early ? 'BELUM WAKTUNYA' : 'BELUM', name, `${open} dari ${staff.length} karyawan belum dicatat untuk ${monthName(ym)}.${more} Bisa dicatat lewat siapkan_gaji.`);
}

/** Ongkir yang belum dibayar, sama dengan daftar di menu Ongkir Transfer */
export async function openOngkir(orders?: any[]): Promise<OngkirRow[]> {
  const [so, entries, config] = await Promise.all([orders || all('salesOrders'), all('ongkosKirim'), db().doc('settings/ongkir_platform_config').get()]);
  return ongkirOpen(so, entries, ongkirSince(config.data()?.platforms, Date.now()));
}
async function ongkirLine(orders: any[]): Promise<string> {
  const rows = await openOngkir(orders), name = 'Ongkir Transfer (menu Expenses, Ongkir Transfer)';
  return rows.length ? line('BELUM', name, `${rows.length} order belum diisi ongkirnya. Lihat dengan daftar_ongkir.`) : line('SELESAI', name, 'tidak ada yang belum dibayar.');
}
const LIST_MAX = 100;
export async function ongkirText(): Promise<string> {
  const rows = await openOngkir();
  if (!rows.length) return 'Tidak ada ongkir yang belum dibayar.';
  // Nama pembeli sengaja tidak dikirim keluar
  return [`${rows.length} order belum diisi ongkirnya${rows.length > LIST_MAX ? `, ${LIST_MAX} terbaru ditampilkan` : ''}. Nominalnya ditanyakan ke pengguna, 0 kalau tanpa ongkir.`,
    ...rows.slice(0, LIST_MAX).map((r) => [r.code, r.ms ? toLocalDateStr(new Date(r.ms)) : '', r.kurir, r.tag || '', r.cents ? `pernah diisi ${ntExact(r.cents)}` : '', r.soId ? '' : 'catatan manual, dibayar di ERP'].filter(Boolean).join(', '))].join('\n');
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
  const [closings, settings, list, orders] = await Promise.all([all('periodClosings'), db().doc('settings/expenses').get(), all('bebanLainnya'), all('salesOrders')]);
  const closed = closings.filter((c) => c.status === 'Ditutup').map((c) => c.id), { monthly = [], noAds = [] } = (settings.data() || {}) as { monthly?: Monthly[]; noAds?: string[] };
  const routine = monthlyRows(monthly, list, ym === now ? today : monthEnd(ym)).map((m) => line(m.done ? 'SELESAI' : m.late ? 'BELUM' : 'BELUM WAKTUNYA', `Beban rutin ${m.what}`,
    m.done ? 'sudah dicatat.' : `${m.kas === 'idr' ? rpText(m.amount) : ntExact(m.amount * 100)} dari ${m.kas === 'idr' ? 'Cash Rupiah' : 'Cash NT$'}, biasanya tanggal ${m.day}, kategori ${m.kind}. Bisa dicatat lewat siapkan_beban.`));
  const rows = [
    await adsLine(ym, today, noAds, orders), ...(routine.length ? routine : [line('TIDAK ADA', 'Beban rutin', 'belum ada pengingat tiap bulan di menu Beban Lainnya. Tanyakan apakah ada internet, sewa, atau pajak yang belum dicatat.')]),
    await salaryLine(ym, today), await ongkirLine(orders), await assetLine(today, closed), ...(await cashLines(today)), await closingLine(today, closed),
  ];
  return [`Isian ERP ${monthName(ym)}, dicek ${today}${closed.includes(ym) ? '. Bulan ini SUDAH DITUTUP, jadi tidak bisa diisi lagi' : ''}.`, ...rows].join('\n');
}

