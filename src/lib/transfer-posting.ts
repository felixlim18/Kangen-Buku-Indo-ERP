// Menulis Penerimaan Transfer ke Firestore: terima transfer (satu atau banyak), hapus penerimaan yang salah catat,
// kembalikan uang ke pembeli, dan pindahkan uang ke SO lain. Order, jurnal, dan arus kas selalu dalam satu transaksi;
// pembatalan SO ikut di transaksi yang sama lewat reverseSalesOrderTransaction. Hitungannya di transfer-income.ts.
import { collection, doc, getDocs, query, runTransaction, Timestamp, where, type DocumentSnapshot, type QueryDocumentSnapshot } from 'firebase/firestore';
import { db } from './firebase';
import { AUTO_ACCOUNTS, ensureAutoAccountExists } from './journalAuto';
import { getNextJournalIds } from './journalUtils';
import { isPeriodClosed } from './period-closing-utils';
import { logActivity } from './activity-logger';
import { reverseSalesOrderTransaction, type CancelMoneyStep } from './db-helpers';
import {
  fromJournal, fromSalesOrder, isBalanced, ntd, PAY_REF, REFUND_REF, receiveLines, reverseLines, rupiah, ROUNDING,
  type Cash, type ReceivePlan, type TransferOrder,
} from './transfer-income';

const at = (day: string) => Timestamp.fromDate(new Date(day));
const assertOpen = (day: string, closed: string[]) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error('Tanggal belum diisi.');
  if (isPeriodClosed(day, closed)) throw new Error(`Periode ${day.slice(0, 7)} sudah ditutup. Pilih tanggal lain.`);
};
const cashAccount = (c: Cash) => (c === '1102' ? AUTO_ACCOUNTS.CASH_RUPIAH : AUTO_ACCOUNTS.CASH_NTD);
const ensureAccounts = async (codes: Cash[], beban: boolean) => {
  await ensureAutoAccountExists(AUTO_ACCOUNTS.PENDAPATAN_DITERIMA_DI_MUKA);
  for (const c of new Set(codes)) await ensureAutoAccountExists(cashAccount(c));
  if (beban) await ensureAutoAccountExists(AUTO_ACCOUNTS.BEBAN_LAIN_LAIN);
};
/** Status bayar order sesudah `paid` berubah */
const payFields = (paid: number, total: number) => {
  const done = paid >= total - ROUNDING;
  return { amountPaid: Math.max(0, paid), paymentStatus: done ? 'paid' : paid > 0 ? 'partial' : 'unpaid', isUnpaid: !done, updatedAt: Timestamp.now() };
};

export interface ReceiveOptions { date: string; cash: Cash; rate: number; note?: string; closedPeriods: string[] }
export interface ReceiveItem { t: TransferOrder; plan: ReceivePlan }

/** Terima transfer untuk satu atau banyak order sekaligus. Satu gagal berarti semuanya tidak jadi. */
export async function receiveTransfers(items: ReceiveItem[], o: ReceiveOptions): Promise<string[]> {
  if (!items.length) throw new Error('Belum ada order yang dipilih.');
  assertOpen(o.date, o.closedPeriods);
  if (o.cash === '1102' && !(o.rate > 0)) throw new Error('Kurs rupiah belum ada.');
  const all = items.map(({ t, plan }) => ({ t, plan, lines: receiveLines(plan, o.cash) }));
  for (const { t, plan, lines } of all) {
    if (!(plan.cashCents > 0)) throw new Error(`${t.code}: jumlahnya belum diisi.`);
    if (!isBalanced(lines)) throw new Error(`${t.code}: jurnalnya tidak seimbang, tidak dicatat.`);
  }
  await ensureAccounts([o.cash], all.some(({ plan }) => plan.gap !== 0));
  const ids = await getNextJournalIds(o.date, all.length);
  const note = o.note?.trim() || '';

  await runTransaction(db, async (tx) => {
    const snaps: DocumentSnapshot[] = [];
    for (const { t } of all) snaps.push(await tx.get(doc(db, 'salesOrders', t.id)));
    all.forEach(({ t, plan, lines }, i) => {
      const data = snaps[i].data(), jid = ids[i];
      if (!data) throw new Error(`${t.code} tidak ditemukan.`);
      if (['completed', 'cancelled', 'returned'].includes(data.status)) throw new Error(`${t.code} sudah ${data.status === 'completed' ? 'Selesai; terima pelunasannya di Piutang Usaha' : 'dibatalkan atau Return'}.`);
      const cur = data.amountPaid || 0;
      if (Math.abs(cur - t.paid) > ROUNDING) throw new Error(`${t.code} baru saja menerima pembayaran dari perangkat lain. Tutup jendela ini dan coba lagi.`);
      // Transfer + COD: yang boleh masuk di sini hanya DP-nya, sisanya ditagih waktu paket diambil
      const bill = fromSalesOrder({ ...(data as any), id: t.id }).total;
      if (cur + plan.credited > bill + 10) throw new Error(`${t.code}: sisa tagihannya hanya ${ntd(Math.max(0, bill - cur))}. Tidak dicatat.`);
      const stamp = Timestamp.now();
      const desc = `${t.code} - Pendapatan Diterima di Muka${plan.leftAfter > 0 ? ' (Sebagian)' : cur > 0 ? ' (Sisa)' : ''}`;
      tx.set(doc(db, 'journalEntries', jid), {
        id: jid, date: at(o.date), description: desc, refType: PAY_REF, refId: t.id, isAuto: true, createdAt: stamp, lines,
        ...(o.cash === '1102' ? { exchangeRate: o.rate } : {}), ...(note ? { transferNote: note } : {}),
      });
      const cfId = doc(collection(db, 'cashFlow')).id;
      tx.set(doc(db, 'cashFlow', cfId), {
        id: cfId, date: at(o.date), ledger: o.cash === '1102' ? 'IDR' : 'NTD', direction: 'inflow', amount: o.cash === '1102' ? plan.rp : plan.cashCents,
        notes: desc, category: 'operating', accountCode: o.cash, refId: t.id, journalId: jid,
      });
      tx.update(snaps[i].ref, payFields(cur + plan.credited, data.totalPrice || 0));
    });
  });
  all.forEach(({ t, plan }, i) => logActivity({
    action: 'CREATE', entityType: 'BANK_KAS', entityId: t.id, code: t.code,
    details: `Transfer diterima · ${t.name}${plan.gap ? ` · selisih ${ntd(Math.abs(plan.gap))} ke Beban Lain-lain` : ''} (${ids[i]})`,
    after: o.cash === '1102' ? rupiah(plan.rp) : ntd(plan.cashCents),
  }));
  return ids;
}

/** Jurnal penerimaan order ini, terbaru di belakang */
const paymentDocs = async (orderId: string) =>
  (await getDocs(query(collection(db, 'journalEntries'), where('refId', '==', orderId), where('refType', '==', PAY_REF)))).docs;

/** Arus kas milik jurnal ini. Arus kas lama belum menyimpan nomor jurnalnya: dicocokkan dari catatan dan tanggalnya. */
const cashOf = (flows: QueryDocumentSnapshot[], j: QueryDocumentSnapshot | DocumentSnapshot, many: boolean) => {
  const d: any = j.data() || {};
  const own = flows.filter((c) => c.data().direction === 'inflow');
  return own.find((c) => c.data().journalId === j.id)
    || own.find((c) => !c.data().journalId && c.data().notes === d.description && c.data().date?.seconds === d.date?.seconds)
    || (!many && own.filter((c) => !c.data().journalId).length === 1 ? own.find((c) => !c.data().journalId) : undefined);
};

/** Hapus satu penerimaan yang salah catat: jurnal dan arus kasnya dihapus, SO tidak dibatalkan. */
export async function deletePayment(t: TransferOrder, journalId: string, closedPeriods: string[]): Promise<void> {
  const flows = (await getDocs(query(collection(db, 'cashFlow'), where('refId', '==', t.id)))).docs;
  const pays = await paymentDocs(t.id);
  const target = pays.find((d) => d.id === journalId);
  if (!target) throw new Error('Penerimaan ini sudah tidak ada.');
  const flow = cashOf(flows, target, pays.length > 1);
  await runTransaction(db, async (tx) => {
    const oRef = doc(db, 'salesOrders', t.id), jRef = doc(db, 'journalEntries', journalId);
    const [oSnap, jSnap] = [await tx.get(oRef), await tx.get(jRef)];
    if (!oSnap.exists()) throw new Error(`${t.code} tidak ditemukan.`);
    if (!jSnap.exists()) throw new Error('Penerimaan ini sudah dihapus.');
    const j = jSnap.data(), p = fromJournal(jSnap.id, j), data = oSnap.data();
    if (!p || p.kind !== 'in' || p.orderId !== t.id) throw new Error('Catatan ini tidak bisa dihapus dari sini.');
    if (p.refundedBy) throw new Error('Uang ini sudah dikembalikan ke pembeli, jadi tidak bisa dihapus.');
    if (['completed', 'cancelled'].includes(data.status)) throw new Error(`${t.code} sudah ${data.status === 'completed' ? 'Selesai' : 'dibatalkan'}.`);
    if (isPeriodClosed(j.date?.toDate?.() || j.date, closedPeriods)) throw new Error(`Jurnal ${journalId} ada di periode yang sudah ditutup.`);
    tx.delete(jRef);
    if (flow) tx.delete(flow.ref);
    tx.update(oRef, payFields((data.amountPaid || 0) - p.credited, data.totalPrice || 0));
  });
  logActivity({ action: 'DELETE', entityType: 'BANK_KAS', entityId: t.id, code: t.code, details: `Penerimaan transfer dihapus (salah catat, ${journalId}) · ${t.name}`, sensitive: true });
}

export interface RefundOptions { date: string; note: string; closedPeriods: string[]; uid: string }

/**
 * Kembalikan semua uang yang sudah masuk ke pembeli. Jurnalnya kebalikan persis jurnal penerimaan (per akun kas),
 * jadi selisih pembulatan di 5500 ikut kembali. SO ikut dibatalkan (buku kembali ke stok), kecuali order Return:
 * barangnya diurus lewat "Sudah diambil".
 */
export async function refundOrder(t: TransferOrder, o: RefundOptions): Promise<string[]> {
  const note = o.note.trim();
  if (!note) throw new Error('Catatan pembatalan belum diisi.');
  assertOpen(o.date, o.closedPeriods);
  if (t.status === 'shipped') throw new Error(`${t.code} sudah dikirim. Proses Return dulu di Sales Orders.`);
  if (['completed', 'cancelled'].includes(t.status)) throw new Error(`${t.code} sudah ${t.status === 'completed' ? 'Selesai' : 'dibatalkan'}.`);
  const pays = (await paymentDocs(t.id)).filter((d) => !d.data().refundedBy);
  if (!pays.length) throw new Error(`Tidak ada uang masuk yang tercatat untuk ${t.code}.`);
  const byCash = new Map<Cash, QueryDocumentSnapshot[]>();
  for (const d of pays) {
    const c = fromJournal(d.id, d.data())!.cash;
    byCash.set(c, [...(byCash.get(c) || []), d]);
  }
  const groups = [...byCash.entries()].map(([cash, docs]) => ({ cash, docs, lines: reverseLines(docs.map((d) => d.data() as any)) }));
  for (const g of groups) if (!isBalanced(g.lines)) throw new Error('Jurnal pengembaliannya tidak seimbang, tidak dicatat.');
  await ensureAccounts(groups.map((g) => g.cash), groups.some((g) => g.lines.some((l) => l.accountCode === '5500')));
  const ids = await getNextJournalIds(o.date, groups.length);
  const credited = pays.reduce((a, d) => a + fromJournal(d.id, d.data())!.credited, 0);

  const money: CancelMoneyStep = {
    refs: pays.map((d) => d.ref),
    apply: (tx, order, snaps) => {
      if (snaps.some((s) => !s.exists() || s.data()?.refundedBy)) throw new Error('Uang order ini baru saja berubah di perangkat lain. Coba lagi.');
      const cur = (order as any).amountPaid || 0;
      if (Math.abs(cur - credited) > 10) throw new Error(`${t.code}: uang masuk tercatat ${ntd(credited)}, tapi order mencatat ${ntd(cur)}. Cek dulu di Jurnal Umum.`);
      const stamp = Timestamp.now();
      groups.forEach((g, i) => {
        const jid = ids[i], outCash = g.lines.find((l) => l.accountCode === g.cash)!;
        tx.set(doc(db, 'journalEntries', jid), {
          id: jid, date: at(o.date), description: `${t.code} - Uang dikembalikan ke pembeli (${note})`, refType: REFUND_REF, refId: t.id, isAuto: true, createdAt: stamp,
          lines: g.lines, transferNote: note, refundOf: g.docs.map((d) => d.id),
        });
        const cfId = doc(collection(db, 'cashFlow')).id;
        tx.set(doc(db, 'cashFlow', cfId), {
          id: cfId, date: at(o.date), ledger: g.cash === '1102' ? 'IDR' : 'NTD', direction: 'outflow', amount: g.cash === '1102' ? outCash.originalCreditIDR || 0 : outCash.credit,
          notes: `${t.code} - Uang dikembalikan ke pembeli`, category: 'operating', accountCode: g.cash, refId: t.id, journalId: jid,
        });
        for (const d of g.docs) tx.update(d.ref, { refundedBy: jid });
      });
      tx.update(doc(db, 'salesOrders', t.id), { ...payFields(0, (order as any).totalPrice || 0), refundNote: note, refundedAt: stamp, refundedAmount: credited });
    },
  };
  if (t.status === 'returned') {
    await runTransaction(db, async (tx) => {
      const oSnap = await tx.get(doc(db, 'salesOrders', t.id));
      const snaps: DocumentSnapshot[] = [];
      for (const r of money.refs) snaps.push(await tx.get(r));
      if (!oSnap.exists()) throw new Error(`${t.code} tidak ditemukan.`);
      money.apply(tx, oSnap.data() as any, snaps);
    });
  } else {
    await reverseSalesOrderTransaction(t.id, o.uid, 'cancelled', 'stock', money);
  }
  logActivity({
    action: 'UPDATE', entityType: 'BANK_KAS', entityId: t.id, code: t.code, sensitive: true,
    details: `Uang dikembalikan ke pembeli${t.status === 'returned' ? '' : ', SO dibatalkan'} · ${t.name} (${note})`, before: ntd(credited),
  });
  return ids;
}

/** Pembeli ganti order: uang yang sudah masuk pindah ke SO lain miliknya, SO lama dibatalkan. Kas tidak berubah. */
export async function moveToOrder(t: TransferOrder, target: TransferOrder, o: { note: string; uid: string }): Promise<void> {
  const note = o.note.trim();
  if (!note) throw new Error('Catatan pembatalan belum diisi.');
  if (!['draft', 'confirmed', 'packed'].includes(t.status)) throw new Error(`${t.code} tidak bisa dibatalkan dari sini.`);
  const pays = (await paymentDocs(t.id)).filter((d) => !d.data().refundedBy);
  if (!pays.length) throw new Error(`Tidak ada uang masuk yang tercatat untuk ${t.code}.`);
  const flows = (await getDocs(query(collection(db, 'cashFlow'), where('refId', '==', t.id)))).docs;
  const flowOf = pays.map((d) => cashOf(flows, d, pays.length > 1));
  const credited = pays.reduce((a, d) => a + fromJournal(d.id, d.data())!.credited, 0);
  const tRef = doc(db, 'salesOrders', target.id);

  await reverseSalesOrderTransaction(t.id, o.uid, 'cancelled', 'stock', {
    refs: [tRef, ...pays.map((d) => d.ref)],
    apply: (tx, order, [tSnap, ...snaps]) => {
      const goal = tSnap.data();
      if (!goal) throw new Error(`${target.code} tidak ditemukan.`);
      if (['completed', 'cancelled', 'returned'].includes(goal.status)) throw new Error(`${target.code} sudah tidak bisa menerima uang.`);
      if (snaps.some((s) => !s.exists() || s.data()?.refundedBy || s.data()?.refId !== t.id)) throw new Error('Uang order ini baru saja berubah di perangkat lain. Coba lagi.');
      const cur = (order as any).amountPaid || 0;
      if (Math.abs(cur - credited) > 10) throw new Error(`${t.code}: uang masuk tercatat ${ntd(credited)}, tapi order mencatat ${ntd(cur)}. Cek dulu di Jurnal Umum.`);
      const goalPaid = (goal.amountPaid || 0) + credited;
      if (goalPaid > fromSalesOrder({ ...(goal as any), id: target.id }).total + 10) throw new Error(`Uangnya (${ntd(credited)}) lebih besar dari sisa tagihan ${target.code}. Tambah bukunya dulu, atau kembalikan uangnya.`);
      pays.forEach((d, i) => {
        // Keterangan diawali kode SO tujuan, supaya jurnal dan arus kas terbaca milik SO itu
        const description = `${String((d.data() as any).description || '').split(t.code).join(target.code)} (pindah dari ${t.code})`;
        tx.update(d.ref, { refId: target.id, description, movedFrom: { orderId: t.id, code: t.code, note } });
        if (flowOf[i]) tx.update(flowOf[i]!.ref, { refId: target.id, journalId: d.id, notes: description });
      });
      tx.update(tRef, payFields(goalPaid, goal.totalPrice || 0));
      tx.update(doc(db, 'salesOrders', t.id), { ...payFields(0, (order as any).totalPrice || 0), refundNote: `${note}, uang pindah ke ${target.code}`, movedTo: target.id });
    },
  });
  logActivity({ action: 'UPDATE', entityType: 'BANK_KAS', entityId: t.id, code: t.code, sensitive: true, details: `Uang pindah ke ${target.code}, SO dibatalkan · ${t.name} (${note})`, before: ntd(credited) });
}

