// Claude Duet: menyimpan draft yang sudah disetujui, satu transaksi per draft.
import { db } from './duet-data';
import { Timestamp } from './firestore-admin';
import { cancelJob, editJob, type CancelDraft, type EditDraft } from './duet-change';
import { checkJob, moveJob, type CheckDraft, type MoveDraft } from './duet-kas';
import { equityJob, type EquityDraft } from './duet-modal';
import { adJob, bebanJob, closedText, isClosed, journalRef, ongkirJob, salaryJob, type AdDraft, type BebanDraft, type Job, type OngkirDraft, type SalaryDraft } from './duet-posting';
import { receiveJob, type ReceiveDraft } from './duet-terima';
import { loanJob, payDebtJob, type LoanDraft, type PayDraft } from './duet-utang';

const DRAFT_HOURS = 24;
const again = (stored: any) => `Draft ini sudah pernah disimpan, jadi tidak diulang. ${stored.hasil || `Jurnal ${stored.journalId}.`}`;

function jobOf(d: BebanDraft | AdDraft | SalaryDraft | OngkirDraft | EquityDraft | MoveDraft | CheckDraft | LoanDraft | PayDraft | ReceiveDraft | EditDraft | CancelDraft, id: string): Job | Promise<Job> {
  switch (d.jenis) {
    case 'iklan': return adJob(d, id);
    case 'gaji': return salaryJob(d);
    case 'ongkir': return ongkirJob(d);
    case 'prive': case 'setoran': return equityJob(d);
    case 'pindah': return moveJob(d);
    case 'cocok': return checkJob(d);
    case 'pinjam': return loanJob(d);
    case 'bayar': return payDebtJob(d);
    case 'terima': return receiveJob(d);
    case 'ubah': return editJob(d);
    case 'batal': return cancelJob(d);
    default: return bebanJob(d); // draft dari versi pertama tidak punya jenis; semuanya Beban Lainnya
  }
}

export async function saveDraft(a: any): Promise<string> {
  const id = String(a.draft_id || '');
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error('draft_id tidak benar. Buat draftnya dulu.');
  const draftRef = db().doc(`duetDrafts/${id}`), first = (await draftRef.get()).data();
  if (!first) throw new Error('Draft tidak ditemukan. Buat draftnya lagi.');
  if (first.status === 'posted') return again(first);
  if (Date.now() - first.createdAt.toMillis() > DRAFT_HOURS * 3_600_000) throw new Error(`Draft ini lebih dari ${DRAFT_HOURS} jam. Buat draftnya lagi.`);
  const job = await jobOf(first.draft, id);
  const codes = job.accounts.length ? (await db().collection('coa').where('code', 'in', job.accounts).get()).docs.map((x) => String(x.data().code)) : [], lost = job.accounts.find((c) => !codes.includes(c));
  if (lost) throw new Error(`Akun ${lost} belum ada di Bagan Akun ERP.`);
  const months = [...new Set(job.days.map((d) => d.slice(0, 7)))];
  return db().runTransaction(async (tx) => {
    const stored = (await tx.get(draftRef)).data();
    if (stored?.status === 'posted') return again(stored);
    for (const ym of months) if (isClosed((await tx.get(db().doc(`periodClosings/${ym}`))).data())) throw new Error(closedText(ym));
    for (const j of job.journals) if ((await tx.get(journalRef(j))).exists) throw new Error(`Nomor jurnal ${j} sudah dipakai. Coba simpan sekali lagi.`);
    const write = await job.run(tx), now = Timestamp.now(), hasil = `${job.head || 'Tersimpan'}: ${job.text}`;
    write(now);
    for (const log of [job.log].flat()) tx.set(db().collection('userActivities').doc(), { timestamp: now, userEmail: 'claude-duet', userDisplayName: 'Claude Duet', userRole: 'staff', action: 'CREATE', ...log });
    tx.update(draftRef, { status: 'posted', postedAt: now, hasil, ...(job.payId ? { payId: job.payId } : {}) });
    return hasil;
  });
}
