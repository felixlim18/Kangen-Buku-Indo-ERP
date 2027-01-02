// Claude Duet, bagian membaca seluruh ERP: satu alat (lihat_erp) dengan banyak bagian. Tidak menulis apa pun.
//
// Angkanya dihitung oleh modul yang sama dengan layar ERP (src/lib/*), jadi tidak ada rumus kedua di sini; berkas ini hanya
// memuat data dan menuliskannya sebagai teks. Telepon, alamat, foto alamat, dan nomor rekening tidak pernah ikut dikirim.
import { all, db } from './duet-data';
import { rateFor } from './duet-posting';
import { books, equityMonths, nt0, statements, type Report } from '../lib/accounting';
import { isDone as assetDone, readItems } from '../lib/assets';
import { balanceAt, cashCheck, cashLines, checkRows, dateOf, KIND_LABEL, lastBankValues, bankKas, monthEnd, monthKas, own, revalMonths, type CashCheck, type CashCodes, type Kas, type Kind } from '../lib/bank-kas';
import { toLocalDateStr } from '../lib/date-utils';
import { billDebt, billName, cardBook, type CardBill } from '../lib/card';
import { debtList, type Debt } from '../lib/debts';
import { codBillOf, dpOf, payMethodText } from '../lib/dp';
import { FALLBACK_IDR_PER_NTD } from '../lib/exchangeRateConstants';
import { adBuy, beban, BEBAN_KIND, ntExact, rpText } from '../lib/expense-list';
import { buildFreightViews, FREIGHT_LABEL, FREIGHT_STAGES, matchesFreight } from '../lib/freight-list';
import { getAllBooksStockData } from '../lib/inventory-utils';
import { NOTE_NAME, openNotesFor } from '../lib/notes';
import { getOrderDateMs, getTimestampMs } from '../lib/order-dates';
import { partnerViews } from '../lib/partner-commission';
import { dueMonths, records, staffList } from '../lib/payroll';
import { sanitizePurchaseOrders } from '../lib/purchase-codes';
import { boughtMs, isUnpaid, lateOf, poCode, poCurrency, poItems, poLabel, poLeft, poPaid, poPcs, poResi, poTitles, RUNNING, stageOf, STAGE_LABEL } from '../lib/purchase-list';
import { fromManual, fromOrder, isOpen, isReceivableOrder, kindOf as receivableKind, leftOf, matches as matchesReceivable, rowText, sortOpen, type Receivable } from '../lib/receivables';
import { adsOf, channelOf, groupOf, isBatal, monthName, nominalOf, ongkirBySo, ordersIn, periodOf, splitEmpty, statusOf, topBooks, totalsOf } from '../lib/report';
import { displayCode, displayName } from '../lib/sales-row-view';
import { bySold, byShort, byValue, matchesTitle, soldCounts, stockRows, WAIT_LABEL, waitersOfBook, type StockRow } from '../lib/stock-list';
import { supplies, waitingPurchases } from '../lib/supplies';
import { fromJournal, fromSalesOrder, isOwing, leftOf as transferLeft, statusText, type Payment } from '../lib/transfer-income';
import type { SalesOrder } from '../types';

const MAX = 40;
interface Ask { ym: string; /** Bulan ditulis pengguna, bukan bawaan */ picked: boolean; cari: string; today: string; upto: string }
const day = (ms: number) => (ms ? toLocalDateStr(new Date(ms)) : '');
const money = (kas: Kas, v: number) => (kas === 'idr' ? rpText(v) : ntExact(v));
const KAS_NAME: Record<Kas, string> = { ntd: 'Kas NTD', idr: 'Kas Rupiah' };
const has = (q: string, ...texts: unknown[]) => { const t = texts.map((x) => String(x ?? '').toLowerCase()).join(' '); return q.toLowerCase().replace(/#/g, '').split(/\s+/).every((w) => t.includes(w)); };
/** Daftar yang dipotong selalu menyebutkan berapa yang tidak tampil */
const list = <T>(rows: T[], line: (x: T) => string, max = MAX): string[] => [...rows.slice(0, max).map((x) => `- ${line(x)}`), ...(rows.length > max ? [`(${rows.length - max} lagi tidak ditampilkan; persempit dengan cari atau bulan)`] : [])];
const none = (rows: string[], text: string) => (rows.length ? rows : [text]);
const parts = (...x: (string | false | undefined | null | 0)[]) => x.filter(Boolean).join(', ');
const sum = <T>(rows: T[], f: (x: T) => number) => rows.reduce((n, x) => n + f(x), 0);

// ===================================================================== Bank & Kas
export async function cash(today: string) {
  const [journals, coa, banks, recs, logs] = await Promise.all([all('journalEntries'), all('coa'), all('bankAccounts'), all('bankReconciliations'), all('revaluasiKursLogs')]);
  const code = (key: string, def: string) => String((coa.find((a) => a.systemKey === key) || coa.find((a) => String(a.code) === def))?.code || def);
  const codes: CashCodes = { ntd: code('cash_ntd', '1101'), idr: code('cash_idr', '1102') };
  const fx = await rateFor(today, today).catch(() => FALLBACK_IDR_PER_NTD);
  return { journals, banks, codes, logs, checks: checkRows(recs), lines: cashLines(journals, fx, codes) };
}
const checkText = (kas: Kas, c: CashCheck, upto: string): string => {
  if (!c.date) return 'Belum pernah dicocokkan.';
  if (c.diff === undefined) return `Terakhir dicocokkan ${c.date}, belum lengkap: saldo ${c.missing.join(', ')} belum pernah diisi.`;
  return `Terakhir dicocokkan ${c.date}: jumlah semua rekening ${money(kas, c.total)}, selisih dengan buku per ${upto} ${money(kas, c.diff)}${c.since ? `. Ada ${c.since} transaksi sesudah dicocokkan${c.matched ? ', waktu dicocokkan sama' : ''}` : ''}.`;
};
async function bankKasText({ ym, picked, cari, today, upto }: Ask): Promise<string[]> {
  const c = await cash(today), out: string[] = [];
  for (const kas of ['ntd', 'idr'] as Kas[]) {
    const m = monthKas(c.lines, kas, ym, upto), check = cashCheck(c.lines, c.checks, c.banks, kas, upto);
    out.push(`${KAS_NAME[kas]}: saldo ${money(kas, m.end)} per ${upto}${kas === 'idr' ? ` (nilai di buku ${ntExact(m.endNtdBook)})` : ''}. ${monthName(ym)}: awal ${money(kas, m.open)}, masuk ${money(kas, m.in)}, keluar ${money(kas, m.out)}, ${m.count} transaksi.`,
      `  ${checkText(kas, check, upto)}`);
  }
  const values = lastBankValues(c.checks, c.banks), live = c.banks.filter((b) => b.isActive !== false);
  if (live.length) out.push('Rekening, menurut pencocokan terakhir (bukan saldo langsung dari bank):', ...live.map((b) => { const v = values[b.id]; return `- ${b.bankName}: ${v ? `${money(bankKas(b), v.value)}${v.date ? ` per ${v.date}` : ''}` : 'belum pernah diisi'}`; }));
  const todo = revalMonths(c.journals, c.lines, today, c.logs, c.codes).filter((r) => r.state === 'todo' || r.state === 'half');
  if (todo.length) out.push(`Revaluasi kurs yang belum lengkap: ${todo.map((r) => monthName(r.ym)).join(', ')}.`);
  const rows = c.lines.filter((l) => (cari && !picked ? l.date <= today : l.date.startsWith(ym) && l.date <= upto) && (!cari || has(cari, l.title, l.ref, l.journalId, KIND_LABEL[l.kind], KAS_NAME[l.kas])));
  if (!cari) for (const kas of ['ntd', 'idr'] as Kas[]) {
    const by = new Map<Kind, number>();
    for (const l of rows) if (l.kas === kas && l.kind !== 'kurs') by.set(l.kind, (by.get(l.kind) || 0) + own(l));
    if (by.size) out.push(`${KAS_NAME[kas]} menurut jenis (masuk dikurangi keluar): ${[...by].map(([k, v]) => `${KIND_LABEL[k]} ${money(kas, v)}`).join('; ')}.`);
  }
  return [...out, `Transaksi${cari ? ` yang cocok dengan "${cari}"` : ` ${monthName(ym)}`}, terbaru di atas:`, ...none(list(rows, (l) => `${l.date}, ${KAS_NAME[l.kas]}, ${own(l) > 0 ? 'masuk' : 'keluar'} ${money(l.kas, Math.abs(own(l) || l.ntd))}, ${KIND_LABEL[l.kind]}, ${l.title} (${l.journalId})`), 'Tidak ada.')];
}

// ===================================================================== Laporan keuangan
export async function ledger(today: string) {
  const [journals, coa, loans, pos] = await Promise.all([all('journalEntries'), all('coa'), all('loans'), all('purchaseOrders')]), b = books(journals, coa);
  return { b, loans, debts: debtList(loans, pos, b), today };
}
const reportText = (which: 'lr' | 'nr' | 'ks', title: string) => async ({ ym, cari, today }: Ask): Promise<string[]> => {
  const [led, settings] = await Promise.all([ledger(today), db().doc('settings/expenses').get()]), who = new Map<string, string>(led.loans.map((l) => [l.id, String(l.creditorName || '')]));
  const st = statements({ b: led.b, ym, today, loanWho: (id) => who.get(id), noAds: settings.data()?.noAds || [] }), rep: Report = st[which], out: string[] = [];
  const compare = which === 'nr' ? `per ${st.cur.to}, dibanding ${st.prev.to}` : `${st.cur.from} sampai ${st.cur.to}, dibanding ${monthName(st.prev.ym)}${st.cur.running ? ' sebulan penuh' : ''}`;
  if (cari) {
    const hit = rep.sections.flatMap((s) => s.rows).filter((r) => has(cari, r.t));
    if (!hit.length) return [`Tidak ada baris "${cari}" di ${title} ${monthName(ym)}. Lihat tanpa cari untuk nama barisnya.`];
    for (const r of hit.slice(0, 5)) { const items = r.items?.() || []; out.push(`${r.t}: ${nt0(r.a)}, sebelumnya ${nt0(r.b)}.${r.missA ? ' BELUM DICATAT bulan ini.' : ''} ${r.lt || 'Isinya'}:`, ...none(list(items, (i) => parts(i.s, i.t, ntExact(i.cents))), 'Tidak ada.')); }
    return [`${title} ${monthName(ym)}, ${compare}.`, ...out];
  }
  for (const s of rep.sections) out.push(s.title.toUpperCase(), ...s.rows.map((r) => `- ${r.t}: ${r.missA ? 'BELUM DICATAT' : nt0(r.a)} | ${r.missB ? 'belum dicatat' : nt0(r.b)}`), ...s.sums.map((x) => `= ${x.t}: ${nt0(x.a)} | ${nt0(x.b)}${x.sub ? ` (${x.sub})` : ''}`));
  return [`${title} ${monthName(ym)}, ${compare}. Kolom: periode ini | pembanding.`, ...(rep.note ? [`Perhatikan: ${rep.note}`] : []), ...out, ...(st.broken.length ? [`Jurnal yang debit dan kreditnya tidak sama: ${st.broken.slice(0, 10).join(', ')}.`] : [])];
};
async function modalText({ ym, today }: Ask): Promise<string[]> {
  const [led, prives, setorans] = await Promise.all([ledger(today), all('prive'), all('setoranModal')]), months = equityMonths(led.b, today, prives, setorans), m = months.find((x) => x.ym === ym);
  if (!m) return [`Belum ada pembukuan di ${monthName(ym)}.`];
  return [
    `Modal ${m.name}: awal ${nt0(m.start)}, laba bersih ${nt0(m.laba)}, setoran ${nt0(m.setoran)}, prive ${nt0(m.prive)}${m.lain ? `, perubahan lain ${nt0(m.lain)}` : ''}, akhir ${nt0(m.end)}.`,
    ...list(m.items, (i) => parts(i.day, i.kind === 'prive' ? 'Prive' : i.kind === 'setoran' ? 'Setoran modal' : 'Lain', ntExact(i.cents), i.idr ? rpText(i.idr) : '', i.note, i.journalId)),
    'Bulan lain:', ...months.slice(0, 12).map((x) => `- ${x.name}: laba ${nt0(x.laba)}, prive ${nt0(x.prive)}, akhir ${nt0(x.end)}`),
  ];
}
const debtLeft = (d: Debt) => (d.cur === 'idr' ? `${rpText(d.leftIdr)} (di buku ${ntExact(d.left)})` : ntExact(d.left));
async function utangText({ cari, today }: Ask): Promise<string[]> {
  const [{ debts, b }, pos, bills] = await Promise.all([ledger(today), all('purchaseOrders'), all('cardBills')]), card = cardBook(b, pos, bills as CardBill[]), rows = debts.filter((d) => (cari ? has(cari, d.who, d.code, d.note) : d.open)), open = debts.filter((d) => d.open);
  return [
    `Utang yang belum lunas: ${open.length}, sisa ${ntExact(sum(open, (d) => d.left))} menurut buku. Pinjaman ${ntExact(sum(open.filter((d) => d.kind === 'loan'), (d) => d.left))}, pembelian ${ntExact(sum(open.filter((d) => d.kind === 'po'), (d) => d.left))}.`,
    ...none(list(rows, (d) => parts(d.day, d.kind === 'loan' ? 'Pinjaman' : 'Pembelian', d.code, d.who, d.open ? `sisa ${debtLeft(d)}` : 'lunas', d.due && `jatuh tempo ${d.due}`, d.pays.length > 0 && `${d.pays.length} kali dibayar`, d.note)), cari ? 'Tidak ada yang cocok.' : 'Tidak ada utang.'),
    ...(card.owed || card.open.length ? [`Utang kartu kredit: ${ntExact(card.owed)}. Belum masuk tagihan: ${card.open.length} belanja, ${ntExact(card.openCents)}.`, ...list(card.due, (x) => parts(`Tagihan ${billName(x.id)}`, ntExact(billDebt(x)), `jatuh tempo ${x.due}`))] : []),
  ];
}
async function jurnalText({ ym, picked, cari, today }: Ask): Promise<string[]> {
  const { b } = await ledger(today), name = (code: string) => { const a = b.accounts.get(code); return a?.label || a?.name || code; };
  const rows = b.entries.filter((e) => (cari && !picked ? true : e.day.startsWith(ym)) && (!cari || has(cari, e.id, e.title, e.refId, e.refType, ...e.lines.map((l) => `${l.code} ${name(l.code)}`))));
  return [`${rows.length} jurnal${cari ? ` cocok dengan "${cari}"` : ''}${cari && !picked ? '' : ` di ${monthName(ym)}`}, terbaru di atas.`, ...list(rows, (e) => `${e.id}, ${e.day}, ${e.title}: ${e.lines.map((l) => `${l.net >= 0 ? 'D' : 'K'} ${l.code} ${name(l.code)} ${ntExact(Math.abs(l.net))}`).join('; ')}`, 25)];
}

// ===================================================================== Penjualan
async function penjualanText({ ym, today }: Ask): Promise<string[]> {
  const [orders, ads, entries, categories] = await Promise.all([all('salesOrders'), all('adsPurchases'), all('ongkosKirim'), all('categories')]), p = periodOf({ mode: 'bulan', month: ym, from: '', to: '', year: 0 }, today);
  const names = (prefix: string) => [...new Set(categories.filter((c) => String(c.id).startsWith(prefix) && c.name && !c.hidden).map((c) => String(c.name).trim()))];
  const cur = ordersIn(orders, p.cur, 'order', 'semua'), prev = ordersIn(orders, p.prev, 'order', 'semua'), done = totalsOf(ordersIn(orders, p.cur, 'selesai', 'selesai')), t = totalsOf(cur), pt = totalsOf(prev), s = statusOf(orders, p.cur);
  const channels = splitEmpty(groupOf(cur, prev, channelOf, names('config_channel_'), ongkirBySo(entries, orders))).shown, a = adsOf(ads, cur, p.cur, names('config_type_'));
  return [
    `Penjualan ${p.title}, menurut tanggal order, ${p.prevText}. Order batal dan return tidak dihitung.`,
    `Order: ${t.so} (sebelumnya ${pt.so}). Nominal ${ntExact(t.nominal)} (sebelumnya ${ntExact(pt.nominal)}). Buku terjual ${t.books}.`,
    `Status order yang dipesan: ${s.selesai} selesai, ${s.berjalan} berjalan, ${s.batal} batal atau return.`,
    `Yang SELESAI di periode ini (sama dengan pengakuan pendapatan): ${done.so} order, nominal ${ntExact(done.nominal)}, modal buku ${ntExact(done.hpp)}, laba kotor ${ntExact(done.laba)}, margin ${(done.margin * 100).toFixed(1)}%.`,
    'Per channel:', ...none(list(channels, (r) => `${r.name}: ${r.so} order, ${ntExact(r.nominal)}`), 'Tidak ada.'),
    'Iklan:', ...none(list(a.rows, (r) => parts(`${r.name}: biaya ${ntExact(r.spend)}`, `${r.so} order`, `penjualan ${ntExact(r.nominal)}`, r.roas !== null && `ROAS ${r.roas.toFixed(2)}`)), 'Belum ada biaya iklan yang dicatat.'),
    'Buku terlaris:', ...none(list(topBooks(cur, 10), (r) => `${r.title}: ${r.qty} buku, ${ntExact(r.nominal)}`), 'Tidak ada.'),
  ];
}
const orderStatus = (o: SalesOrder) => statusText(fromSalesOrder(o));
const orderLine = (o: SalesOrder) => parts(displayCode(o), day(getOrderDateMs(o)), displayName(o), o.platformChannel, orderStatus(o), ntExact(nominalOf(o)), payMethodText(o), `${(o.items || []).length} judul`);
async function orderText({ ym, picked, cari }: Ask): Promise<string[]> {
  const orders = (await all('salesOrders') as SalesOrder[]).sort((a, b) => getOrderDateMs(b) - getOrderDateMs(a));
  const rows = orders.filter((o) => (cari && !picked ? true : day(getOrderDateMs(o)).startsWith(ym)) && (!cari || has(cari, o.orderCode, o.orderNumber, o.customerName, o.customerPlatformName, o.shipment?.shippingNumber, o.platformChannel, orderStatus(o), ...(o.items || []).map((i) => i.bookName))));
  if (cari && rows.length && rows.length <= 3) return rows.flatMap((o) => [
    orderLine(o), ...(o.items || []).map((i) => `- ${i.bookName} x${i.qty}${i.isFree ? ', hadiah' : `, ${ntExact(i.lineTotal ?? (i.unitPrice || 0) * i.qty)}`}${i.markedTertinggal ? ', TERTINGGAL' : ''}${i.markedRefund ? ', REFUND' : ''}`),
    `  ${parts(o.orderNumber && `Nomor order ${o.orderNumber}`, o.discount > 0 && `diskon ${ntExact(o.discount)}`, !!o.platformFee && `biaya platform ${ntExact(o.platformFee)}`, `total ${ntExact(o.totalPrice || 0)}`, `sudah dibayar ${ntExact(o.amountPaid || 0)}`, dpOf(o) > 0 && `transfer di muka ${ntExact(dpOf(o))}, tagihan COD ${ntExact(codBillOf(o))}`, o.pickupLogistics && `kirim lewat ${o.pickupLogistics}`, o.shipment?.shippingNumber && `resi ${o.shipment.shippingNumber}`, !!o.shippedAt && `dikirim ${day(getTimestampMs(o.shippedAt) || 0)}`, !!o.completedAt && `selesai ${day(getTimestampMs(o.completedAt) || 0)}`, o.parentOrderCode && `dari ${o.parentOrderCode}`)}`,
  ]);
  const by = new Map<string, number>(); for (const o of rows) by.set(orderStatus(o), (by.get(orderStatus(o)) || 0) + 1);
  return [`${rows.length} order${cari ? ` cocok dengan "${cari}"` : ''}${cari && !picked ? '' : ` di ${monthName(ym)}`}${by.size ? `: ${[...by].map(([k, n]) => `${n} ${k}`).join(', ')}` : ''}. Terbaru di atas.`, ...list(rows, orderLine)];
}
const receivables = async (): Promise<Receivable[]> => { const [orders, manual] = await Promise.all([all('salesOrders'), all('manualReceivables')]); return [...orders.filter(isReceivableOrder).map((o) => fromOrder(o.id, o)), ...manual.map((m) => fromManual(m.id, m))]; };
const KIND_TEXT = { beda: 'Nominal beda dengan platform', sisa: 'Dibayar sebagian', telat: 'Lewat jatuh tempo', tunggu: 'Menunggu', lunas: 'Lunas' };
async function piutangText({ cari, today }: Ask): Promise<string[]> {
  const every = await receivables(), open = every.filter(isOpen).sort(sortOpen), rows = cari ? every.filter((r) => matchesReceivable(r, cari)) : open;
  return [
    `Piutang yang belum diterima: ${open.length}, sisa ${ntExact(sum(open, leftOf))}.`,
    ...(['beda', 'sisa', 'telat', 'tunggu'] as const).flatMap((k) => { const g = open.filter((r) => receivableKind(r, today) === k); return g.length ? [`${KIND_TEXT[k]}: ${g.length}, ${ntExact(sum(g, leftOf))}`] : []; }),
    ...none(list(rows, (r) => { const t = rowText(r, today); return parts(r.code, r.name, r.channel, `total ${ntExact(r.total)}`, `sisa ${ntExact(Math.max(0, leftOf(r)))}`, t.main, t.sub); }), cari ? 'Tidak ada yang cocok.' : 'Tidak ada piutang.'),
  ];
}
async function transferText({ ym, cari, today }: Ask): Promise<string[]> {
  const [orders, journals] = await Promise.all([all('salesOrders'), all('journalEntries')]), t = (orders as SalesOrder[]).map(fromSalesOrder), at = new Map(t.map((x) => [x.id, x]));
  const owing = t.filter(isOwing).filter((x) => !cari || has(cari, x.code, x.name, x.channel, ...x.books)).sort((a, b) => a.orderMs - b.orderMs);
  const pays = journals.map((j) => fromJournal(j.id, j)).filter((p): p is Payment => !!p && p.date.startsWith(ym) && p.date <= today).filter((p) => { const o = at.get(p.orderId); return !cari || has(cari, p.journalId, o?.code, o?.name); }).sort((a, b) => b.date.localeCompare(a.date) || b.createdMs - a.createdMs);
  return [
    `Order transfer yang belum lunas: ${owing.length}, kurang ${ntExact(sum(owing, transferLeft))}. Terlama di atas.`, ...none(list(owing, (x) => parts(x.code, day(x.orderMs), x.name, statusText(x), `kurang ${ntExact(transferLeft(x))} dari ${ntExact(x.total)}`)), 'Tidak ada.'),
    `Uang transfer ${monthName(ym)}: masuk ${ntExact(sum(pays.filter((p) => p.kind === 'in'), (p) => p.cashCents))}, dikembalikan ${ntExact(sum(pays.filter((p) => p.kind === 'out'), (p) => p.cashCents))}.`,
    ...none(list(pays, (p) => parts(p.date, p.kind === 'in' ? 'masuk' : 'dikembalikan', ntExact(p.cashCents), !!p.rp && rpText(p.rp), at.get(p.orderId)?.code, at.get(p.orderId)?.name, p.journalId)), 'Tidak ada.'),
  ];
}

// ===================================================================== Barang
const poMoney = (po: any) => { const cur = poCurrency(po), v = poPaid(po); return cur === 'IDR' ? rpText(v) : cur === 'USD' ? `US$ ${v.toLocaleString('en-US', { maximumFractionDigits: 2 })}` : ntExact(Math.round(v * 100)); };
const poLine = (po: any) => parts(poCode(po), day(boughtMs(po)), po.supplierName, STAGE_LABEL[stageOf(po)], `${poLabel(po)}, ${poPcs(po)} buku`, poLeft(po) > 0 && `${poLeft(po)} belum datang`, poMoney(po), isUnpaid(po) && 'BELUM DIBAYAR', lateOf(po)?.text);
async function pembelianText({ ym, picked, cari }: Ask): Promise<string[]> {
  const pos = sanitizePurchaseOrders(await all('purchaseOrders')).sort((a, b) => boughtMs(b) - boughtMs(a)), open = pos.filter((p) => RUNNING.includes(stageOf(p)));
  const rows = cari ? pos.filter((p) => (!picked || day(boughtMs(p)).startsWith(ym)) && has(cari, poCode(p), p.supplierName, p.supplierOrderNumber, poResi(p), STAGE_LABEL[stageOf(p)], ...poItems(p).map((i) => i.bookName))) : picked ? pos.filter((p) => day(boughtMs(p)).startsWith(ym)) : open;
  const made = pos.filter((p) => stageOf(p) !== 'cancel' && day(boughtMs(p)).startsWith(ym));
  const head = [`PO yang masih berjalan: ${open.length}, ${sum(open, poLeft)} buku belum datang. ${RUNNING.map((s) => `${STAGE_LABEL[s]} ${open.filter((p) => stageOf(p) === s).length}`).join(', ')}.`, `PO dibuat ${monthName(ym)}: ${made.length}, senilai ${ntExact(sum(made, (p) => p.purchasePriceNTD || 0))}.`];
  if (cari && rows.length && rows.length <= 3) return [...head, ...rows.flatMap((p) => [poLine(p), ...poTitles(p).map((i) => `- ${i.bookName}: ${i.qty} dipesan, ${i.qtyReceived} datang, ${ntExact(i.ntdTotal)}`), `  ${parts(p.supplierOrderNumber && `Nomor order ${p.supplierOrderNumber}`, poResi(p) && `resi ${poResi(p)}`)}`.trimEnd()].filter(Boolean))];
  return [...head, ...none(list(rows, poLine), 'Tidak ada yang cocok.')];
}
async function freightText({ cari }: Ask): Promise<string[]> {
  const [recs, pos, journals] = await Promise.all([all('freightIn'), all('purchaseOrders'), all('journalEntries')]), views = buildFreightViews(recs.map((r) => ({ ...r, freightCode: r.freightCode || r.id })), sanitizePurchaseOrders(pos), journals), rows = views.filter((v) => (cari ? matchesFreight(v, cari) : true));
  return [`Freight In: ${FREIGHT_STAGES.map((s) => { const g = views.filter((v) => v.stage === s); return `${FREIGHT_LABEL[s]} ${g.length} (${ntExact(sum(g, (v) => v.cents))})`; }).join(', ')}.`,
    ...none(list([...rows].sort((a, b) => FREIGHT_STAGES.indexOf(a.stage) - FREIGHT_STAGES.indexOf(b.stage) || b.sortMs - a.sortMs), (v) => parts(v.code, FREIGHT_LABEL[v.stage], rpText(v.idr), ntExact(v.cents), `${v.qty} buku`, v.payDate && `dibayar ${v.payDate}`, v.pos.length > 0 && `PO ${v.pos.map((p) => p.code).join(' ')}`, v.warn), 25), 'Tidak ada yang cocok.')];
}
async function stock() {
  const [catalog, inventory, moves, pos, orders, damaged] = await Promise.all([all('catalog'), all('inventory'), all('inventoryLedger'), all('purchaseOrders'), all('salesOrders'), all('damagedStock')]);
  return { catalog, orders: orders as SalesOrder[], rows: stockRows(getAllBooksStockData(catalog, inventory, moves, pos, orders, damaged), inventory, soldCounts(orders)) };
}
const stockLine = (r: StockRow) => parts(`${r.title}: sisa ${r.sisa}`, `di gudang ${r.gudang}`, r.jalan > 0 && `di jalan ${r.jalan}`, r.dipesan > 0 && `dipesan ${r.dipesan}`, `laku 90 hari ${r.laku}`, r.min > 0 && `minimum ${r.min}`, r.beli > 0 && `SARAN BELI ${r.beli}`);
async function stokText({ cari }: Ask): Promise<string[]> {
  const s = await stock(), value = sum(s.rows, (r) => r.modal * r.gudang);
  if (cari) {
    const hit = s.rows.filter((r) => matchesTitle(r.title, cari)).sort(bySold);
    if (hit.length > 5 || !hit.length) return none(list(hit, stockLine), `Tidak ada buku berjudul "${cari}".`);
    return hit.flatMap((r) => {
      const b = s.catalog.find((x) => x.id === r.id) || {}, wait = waitersOfBook(r, s.orders);
      return [stockLine(r), `  ${parts(b.author && `Penulis ${b.author}`, b.shopeePrice > 0 && `harga Shopee ${ntExact(b.shopeePrice)}`, b.generalPrice > 0 && `harga umum ${ntExact(b.generalPrice)}`, b.resellerPrice > 0 && `harga reseller ${ntExact(b.resellerPrice)}`, r.modal > 0 && `modal rata-rata ${ntExact(Math.round(r.modal))}`)}`, ...list(wait, (w) => parts(`menunggu: ${displayCode(w.order)}`, displayName(w.order), `${w.qty} buku`, WAIT_LABEL[w.state]), 15)];
    });
  }
  const buy = s.rows.filter((r) => r.beli > 0).sort(byShort), idle = s.rows.filter((r) => r.diam).sort(byValue);
  return [
    `${s.rows.length} judul. Di gudang ${sum(s.rows, (r) => r.gudang)} buku, perkiraan modal ${ntExact(Math.round(value))} (rata-rata bergerak; angka resmi ada di neraca). Di jalan ${sum(s.rows, (r) => r.jalan)}, dipesan pembeli ${sum(s.rows, (r) => r.dipesan)}.`,
    `Perlu dibeli: ${buy.length} judul.`, ...list(buy, stockLine), `Ada di gudang tapi tidak laku 90 hari: ${idle.length} judul, modal ${ntExact(Math.round(sum(idle, (r) => r.modal * r.gudang)))}.`, ...list(idle, (r) => `${r.title}: ${r.gudang} buku, modal ${ntExact(Math.round(r.modal * r.gudang))}`, 10),
  ];
}
async function perlengkapanText({ cari }: Ask): Promise<string[]> {
  const [items, kinds, buys] = await Promise.all([all('perlengkapanItems'), all('perlengkapanCategories'), all('perlengkapanPurchases')]), s = supplies(items, kinds), rows = s.filter((x) => !cari || has(cari, x.name, x.category)), wait = waitingPurchases(buys);
  return [`Perlengkapan: ${s.length} barang, nilai ${ntExact(Math.round(sum(s, (x) => x.qty * x.avg * 100)))}. Hampir habis: ${s.filter((x) => x.low).map((x) => x.name).join(', ') || 'tidak ada'}.`,
    ...none(list(rows, (x) => parts(`${x.name}: ${x.qty} buah`, x.category, `${ntExact(Math.round(x.avg * 100))} per buah`, x.min > 0 && `batas ${x.min}`, x.low && 'HAMPIR HABIS')), 'Tidak ada yang cocok.'), ...(wait.length ? ['Sudah dibeli, belum datang:', ...list(wait, (w) => parts(w.day, w.docNo, w.name, `${w.left} buah`, ntExact(w.cents)))] : [])];
}
async function asetText({ cari }: Ask): Promise<string[]> {
  const [fixed, prepaid] = await Promise.all([all('fixedAssets'), all('amortizations')]), items = readItems(fixed, prepaid), live = items.filter((i) => !assetDone(i)), rows = cari ? items.filter((i) => has(cari, i.name, i.code)) : live;
  return [`Aset dan langganan yang masih berjalan: ${live.length}, nilai buku ${ntExact(sum(live, (i) => i.value))}.`, ...none(list(rows, (i) => parts(i.name, i.kind === 'aset' ? 'aset' : 'dibayar di muka', i.day, `harga ${ntExact(i.price)}`, `nilai sekarang ${ntExact(i.value)}`, `${i.posted.length} dari ${i.life} bulan dicatat`, !!i.ended && `dilepas ${i.ended!.day}`)), 'Tidak ada.')];
}

// ===================================================================== Beban, orang, dan lainnya
async function bebanText({ ym, cari }: Ask): Promise<string[]> {
  const rows = (await all('bebanLainnya')).map(beban).filter((b) => b.date.startsWith(ym) && (!cari || has(cari, b.what, BEBAN_KIND[b.kind]))).sort((a, b) => b.date.localeCompare(a.date));
  return [`Beban Lainnya ${monthName(ym)}: ${rows.length} catatan, ${ntExact(sum(rows, (b) => b.cents))}.`, ...list(rows, (b) => parts(b.date, b.what, BEBAN_KIND[b.kind], b.kas === 'idr' ? rpText(b.amount) : '', ntExact(b.cents), b.journalId))];
}
async function iklanText({ ym, cari }: Ask): Promise<string[]> {
  const rows = (await all('adsPurchases')).map(adBuy).filter((b) => b.date.startsWith(ym) && (!cari || has(cari, b.platform, b.docNo, b.note))).sort((a, b) => b.date.localeCompare(a.date));
  return [`Iklan ${monthName(ym)}: ${rows.length} belanja, ${ntExact(sum(rows, (b) => b.cents))}.`, ...list(rows, (b) => parts(b.date, b.docNo, b.platform, b.kas === 'idr' ? rpText(b.amount) : '', ntExact(b.cents), b.note)), 'Hasil iklannya (order, ROAS) ada di bagian penjualan.'];
}
async function gajiText({ ym, cari, today }: Ask): Promise<string[]> {
  const docs = await all('payroll'), staff = staffList(docs).filter((s) => !cari || has(cari, s.name)), paid = records(docs).filter((r) => r.ym === ym && (!cari || has(cari, r.name))), due = dueMonths(staff, records(docs), today);
  return ['Daftar karyawan:', ...none(list(staff, (s) => parts(s.name, `${money(s.cur, s.cur === 'idr' ? s.amount : Math.round(s.amount * 100))} per bulan`, s.from && `sejak ${s.from}`, s.until && `sampai ${s.until}`)), 'Tidak ada.'),
    `Dibayar untuk ${monthName(ym)}: ${ntExact(sum(paid, (r) => r.cents))}.`, ...none(list(paid, (r) => parts(r.name, r.kas === 'idr' ? rpText(r.amount) : '', ntExact(r.cents), r.day, r.journalId)), 'Belum ada.'), `Bulan lalu yang belum dibayar: ${due.map((d) => `${d.staff.name} ${monthName(d.ym)}`).join(', ') || 'tidak ada'}.`];
}
async function partnerText({ cari }: Ask): Promise<string[]> {
  const [partners, orders, batches] = await Promise.all([all('partners'), all('salesOrders'), all('paymentBatches')]), views = partnerViews(partners as any, orders as any, batches as any).filter((p) => !cari || has(cari, p.name));
  return [`Komisi partner yang belum dibayar: ${ntExact(sum(views, (p) => p.dueCents))}.`, ...none(list(views, (p) => parts(`${p.name}: belum dibayar ${ntExact(p.dueCents)} dari ${p.due.length} order`, p.rule, `sudah dibayar ${ntExact(p.paidCents)}`, `${p.orders} order selesai, penjualan ${ntExact(p.sales)}`, p.running.length > 0 && `${p.running.length} order masih berjalan`)), 'Tidak ada partner.'),
    ...(cari && views.length === 1 ? ['Order yang komisinya belum dibayar:', ...list(views[0].due, (o) => parts(o.code, day(o.ms), `penjualan ${ntExact(o.sales)}`, `komisi ${ntExact(o.cents)}`))] : [])];
}
async function catatanText(): Promise<string[]> {
  const notes = await all('dashboardNotes');
  return (['felix', 'admin'] as const).flatMap((to) => [`Catatan untuk ${NOTE_NAME[to]} yang belum selesai:`, ...none(list(openNotesFor(notes as any, to), (n) => parts(day(getTimestampMs(n.createdAt) || 0), n.txt)), 'Tidak ada.')]);
}
async function kegiatanText({ ym, picked, cari, today }: Ask): Promise<string[]> {
  const from = new Date(picked ? `${ym}-01T00:00:00` : `${today}T00:00:00`), to = new Date(`${picked ? monthEnd(ym) : today}T23:59:59.999`);
  const rows = (await db().collection('userActivities').where('timestamp', '>=', from).where('timestamp', '<=', to).orderBy('timestamp', 'desc').limit(1000).get()).docs.map((d) => d.data()).filter((a) => !cari || has(cari, a.userDisplayName, a.details, a.code, a.action, a.entityType));
  return [`${rows.length} kegiatan ${picked ? monthName(ym) : `hari ini, ${today}`}${rows.length === 1000 ? ' (dibatasi 1000 terbaru)' : ''}.`, ...list(rows, (a) => { const d = a.timestamp.toDate(); return parts(`${toLocalDateStr(d)} ${d.toTimeString().slice(0, 5)}`, a.userDisplayName, a.action, a.code, a.details, a.sensitive && 'PERLU DICEK'); })];
}
async function ringkasanText(a: Ask): Promise<string[]> {
  const [c, led, rec, orders] = await Promise.all([cash(a.today), ledger(a.today), receivables(), all('salesOrders') as Promise<SalesOrder[]>]);
  const st = statements({ b: led.b, ym: a.ym, today: a.today, loanWho: () => undefined }), open = rec.filter(isOpen), debts = led.debts.filter((d) => d.open), owing = orders.map(fromSalesOrder).filter(isOwing), live = orders.filter((o) => !isBatal(o) && o.status !== 'completed'), by = new Map<string, number>();
  for (const o of live) by.set(orderStatus(o), (by.get(orderStatus(o)) || 0) + 1);
  return [
    ...(['ntd', 'idr'] as Kas[]).map((k) => `${KAS_NAME[k]}: ${money(k, balanceAt(c.lines, k, a.upto).own)} per ${a.upto}`), `Laba bersih ${monthName(a.ym)}${st.cur.running ? ' sampai hari ini' : ''}: ${nt0(st.lr.total.a)} (${st.prev.name} ${nt0(st.lr.total.b)}).${st.lr.note ? ` ${st.lr.note}` : ''}`,
    `Piutang sekarang: ${open.length}, ${ntExact(sum(open, leftOf))}`, `Order transfer belum lunas sekarang: ${owing.length}, ${ntExact(sum(owing, transferLeft))}`, `Utang sekarang: ${debts.length}, ${ntExact(sum(debts, (d) => d.left))}`, `Order yang belum selesai sekarang: ${[...by].map(([k, n]) => `${n} ${k}`).join(', ') || 'tidak ada'}`,
  ];
}

export const SECTIONS: Record<string, { about: string; run: (a: Ask) => Promise<string[]> }> = {
  ringkasan: { about: 'kas, laba, piutang, utang, order berjalan', run: ringkasanText },
  bank_kas: { about: 'saldo Kas NTD dan Rupiah, rekening, uang masuk keluar', run: bankKasText },
  laba_rugi: { about: 'laba rugi; cari = nama baris untuk rinciannya', run: reportText('lr', 'Laba Rugi') }, neraca: { about: 'aset, utang, ekuitas; cari = nama baris', run: reportText('nr', 'Neraca') }, arus_kas: { about: 'arus kas; cari = nama baris', run: reportText('ks', 'Arus Kas') },
  modal: { about: 'modal, setoran, prive', run: modalText }, utang: { about: 'pinjaman dan pembelian belum dibayar', run: utangText }, jurnal: { about: 'jurnal; cari = nomor, akun, atau kata', run: jurnalText },
  penjualan: { about: 'laporan penjualan, channel, iklan, buku terlaris', run: penjualanText }, order: { about: 'Sales Orders; cari = kode, pembeli, buku, resi, atau status', run: orderText },
  piutang: { about: 'uang COD dan platform yang belum diterima', run: piutangText }, transfer: { about: 'order transfer belum lunas dan uang transfer masuk', run: transferText },
  pembelian: { about: 'Purchase Orders; cari = kode, penjual, buku, resi', run: pembelianText }, freight_in: { about: 'kiriman Indonesia ke Taiwan', run: freightText }, stok: { about: 'stok, saran beli, harga; cari = judul buku', run: stokText },
  perlengkapan: { about: 'kardus, plastik, hadiah', run: perlengkapanText }, aset: { about: 'aset tetap dan biaya dibayar di muka', run: asetText }, beban: { about: 'Beban Lainnya', run: bebanText }, iklan: { about: 'belanja iklan', run: iklanText },
  gaji: { about: 'karyawan dan gaji', run: gajiText }, partner: { about: 'partner dan komisinya', run: partnerText }, catatan: { about: 'catatan Felix dan Admin', run: catatanText }, kegiatan: { about: 'siapa melakukan apa, bawaannya hari ini', run: kegiatanText },
};

export async function readErp(a: any): Promise<string> {
  const today = toLocalDateStr(), now = today.slice(0, 7), picked = !!a.bulan, ym = String(a.bulan || now), section = Object.hasOwn(SECTIONS, String(a.bagian)) ? SECTIONS[a.bagian] : null;
  if (!section) throw new Error(`Bagian harus salah satu dari: ${Object.keys(SECTIONS).join(', ')}.`);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(ym)) throw new Error('Bulan ditulis YYYY-MM, misalnya 2026-12.');
  if (ym > now) throw new Error(`${monthName(ym)} belum berjalan.`);
  const rows = await section.run({ ym, picked, cari: String(a.cari || '').trim().slice(0, 100), today, upto: ym === now ? today : monthEnd(ym) });
  return [`Data ERP per ${today}, hanya dibaca.`, ...rows].join('\n');
}
