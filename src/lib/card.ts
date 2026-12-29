// Kartu kredit: apa saja yang dibeli dengan kartu, tagihan bank per bulan, dan hitungan waktu mencocokkannya.
// Tidak menyentuh Firestore (pencatatannya di card-posting.ts). Semua uang dalam sen NT$ kecuali disebut Rupiah.
// Daftarnya dibaca dari jurnal akun 2103, jadi jumlahnya selalu sama dengan utang kartu di Neraca.
import type { Books, Entry } from './accounting';
import { dateOf } from './bank-kas';
import { monthName } from './report';

export const CARD_CODE = '2103';
/** Jurnal milik tagihan itu sendiri, bukan belanja */
export const BILL_REF = 'card_bill', CARD_PAY_REF = 'card_payment';

export interface CardItem {
  journalId: string;
  /** Dokumen asalnya: PO, belanja iklan, beban, dan lainnya */
  ref: string;
  poId: string;
  title: string;
  code: string;
  day: string;
  /** Plus = menambah utang, minus = refund */
  cents: number;
  /** Harga dalam Rupiah kalau dibeli dalam Rupiah */
  idr: number;
}
export interface CardBill {
  /** YYYY-MM dari tanggal cetaknya: satu tagihan per bulan */
  id: string;
  cut: string; due: string;
  total: number; own: number; fee: number; est: number; gap: number;
  items: CardItem[];
  /** Jurnal biaya luar negeri dan selisih kurs; kosong kalau keduanya 0 */
  journalId: string;
  paid?: { day: string; journalId: string; priveId: string; priveJournalId: string } | null;
}
export const billName = (id: string): string => monthName(id);
/** Utang usaha ke bank untuk tagihan ini. Belanja pribadi bukan utang usaha. */
export const billDebt = (b: Pick<CardBill, 'total' | 'own'>): number => b.total - b.own;
export const billOfPo = (bills: CardBill[], poId: string): CardBill | undefined => bills.find((b) => b.items.some((i) => i.poId === poId && i.cents > 0));

const cardNet = (e: Entry) => e.lines.reduce((n, l) => n + (l.code === CARD_CODE ? l.net : 0), 0);
const isBillEntry = (e: Entry) => e.refType === BILL_REF || e.refType === CARD_PAY_REF;

export interface CardBook {
  /** Saldo akun 2103 */
  owed: number;
  /** Belum masuk tagihan mana pun, terlama di atas */
  open: CardItem[];
  openCents: number;
  /** Terbaru di atas */
  bills: CardBill[];
  /** Tagihan yang belum dibayar, terlama di atas */
  due: CardBill[];
}
export const cardBook = (b: Books, pos: any[], bills: CardBill[]): CardBook => {
  const byId = new Map(pos.map((p) => [p.id, p])), byCode = new Map(pos.map((p) => [String(p.purchaseCode || ''), p])), open: CardItem[] = [];
  let owed = 0;
  for (const e of b.entries) {
    const net = cardNet(e);
    if (!net) continue;
    owed -= net;
    if (isBillEntry(e) || e.journal.cardBill) continue;
    const po = byId.get(e.journal.sourceId) || byCode.get(e.refId), order = !!po && net < 0;
    open.push({
      journalId: e.id, ref: e.refId, poId: po?.id || '', title: po ? `${net > 0 ? 'Refund ' : ''}${po.bookName || po.purchaseCode}` : e.title, code: po?.purchaseCode || '',
      day: (order && dateOf(po.purchaseDate)) || e.day, cents: -net, idr: Math.abs(e.lines.reduce((n, l) => n + (l.code === CARD_CODE ? 0 : l.idr), 0)) * (net > 0 ? -1 : 1),
    });
  }
  open.sort((x, y) => x.day.localeCompare(y.day) || x.code.localeCompare(y.code) || x.journalId.localeCompare(y.journalId));
  const sorted = [...bills].sort((x, y) => y.id.localeCompare(x.id));
  return { owed, open, openCents: open.reduce((n, i) => n + i.cents, 0), bills: sorted, due: sorted.filter((x) => !x.paid).reverse() };
};

export interface DayGroup { day: string; items: CardItem[]; cents: number; idr: number }
export const byDay = (items: CardItem[]): DayGroup[] => {
  const out: DayGroup[] = [];
  for (const i of items) {
    let g = out.find((x) => x.day === i.day);
    if (!g) out.push((g = { day: i.day, items: [], cents: 0, idr: 0 }));
    g.items.push(i); g.cents += i.cents; g.idr += i.idr;
  }
  return out;
};

export interface BillInput { cut: string; due: string; total: number; fee: number; own: number; items: CardItem[] }
export interface BillCalc {
  /** Jumlah yang dicatat waktu membeli */
  est: number;
  /** Yang benar-benar ditagih bank untuk belanja yang dicentang */
  real: number;
  /** Plus = bank menagih lebih besar dari yang dicatat (rugi kurs) */
  gap: number;
  debt: number;
  /** Rp per NT$ 1 yang dipakai bank; 0 = tidak ada belanja Rupiah */
  bankRate: number;
  bookRate: number;
  /** Selisihnya tidak wajar: lebih dari 3% */
  wide: boolean;
  /** Kenapa belum bisa disimpan; kosong = siap */
  stop: string;
}
const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const calcBill = (v: BillInput): BillCalc => {
  const est = v.items.reduce((n, i) => n + i.cents, 0), debt = v.total - v.own, real = debt - v.fee, gap = real - est;
  const rp = v.items.filter((i) => i.idr), idr = rp.reduce((n, i) => n + i.idr, 0), rpCents = rp.reduce((n, i) => n + i.cents, 0), ok = idr > 0 && rpCents > 0 && rpCents + gap > 0;
  const stop = !DAY.test(v.cut) || !DAY.test(v.due) ? 'Isi kedua tanggalnya' : v.due < v.cut ? 'Jatuh temponya lebih awal dari tanggal cetak' : !v.items.length ? 'Centang belanja yang ada di tagihan'
    : !(v.total > 0) ? 'Isi total tagihannya' : v.fee < 0 || v.own < 0 ? 'Angkanya tidak boleh minus' : real <= 0 ? 'Biaya dan belanja pribadi sama atau lebih besar dari total tagihan' : '';
  return { est, real, gap, debt, bankRate: ok ? idr / ((rpCents + gap) / 100) : 0, bookRate: ok ? idr / (rpCents / 100) : 0, wide: !stop && Math.abs(gap) > 500 && Math.abs(gap) > Math.abs(est) * 0.03, stop };
};
