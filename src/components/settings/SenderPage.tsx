// Pengaturan > Pengirim resi (khusus owner): data pengirim di resi 7-ELEVEN dan FamilyMart untuk order yang bukan COD.
import React, { useEffect, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { EMPTY_SENDER, senderProblem, TRANSFER_SENDER_DOC, type TransferSender } from '../../lib/transfer-resi';
import type { Run } from './parts';

const FIELDS: { key: keyof TransferSender; label: string; hint?: string; type?: string }[] = [
  { key: 'name', label: 'Nama pengirim', hint: 'Harus sama dengan kartu identitas, 2 sampai 4 huruf. Dipakai kalau paket harus diambil kembali.' },
  { key: 'phone', label: 'HP pengirim', type: 'tel' },
  { key: 'email', label: 'Email', type: 'email', hint: 'Dipakai 7-ELEVEN untuk kabar paket bermasalah, juga untuk kolom email penerima.' },
  { key: 'sevenStore', label: 'Nomor toko retur 7-ELEVEN' },
  { key: 'familyStore', label: 'Nomor toko retur FamilyMart' },
];

export const SenderPage: React.FC<{ save: (s: TransferSender) => Promise<void>; run: Run; warn: (text: string) => void }> = ({ save, run, warn }) => {
  const [saved, setSaved] = useState<TransferSender | null>(null);
  const [edits, setEdits] = useState<Partial<TransferSender>>({});
  const [saving, setSaving] = useState(false);
  useEffect(() => onSnapshot(doc(db, 'settings', TRANSFER_SENDER_DOC), (snap) => {
    const d = snap.data() || {};
    setSaved(Object.fromEntries(FIELDS.map(({ key }) => [key, String(d[key] || '')])) as unknown as TransferSender);
  }, (err) => console.warn('Pengirim resi:', err)), []);

  const value = { ...EMPTY_SENDER, ...saved, ...edits };
  const dirty = !!saved && FIELDS.some(({ key }) => value[key] !== saved[key]);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const next = Object.fromEntries(FIELDS.map(({ key }) => [key, value[key].trim()])) as unknown as TransferSender;
    const problem = senderProblem(next);
    if (problem) return warn(`${problem}.`);
    const before = saved!;
    setSaving(true);
    if (await run('Pengirim resi disimpan', () => save(next), () => () => save(before))) setEdits({});
    setSaving(false);
  };
  return (
    <section className="kbi-set-card">
      <div className="kbi-set-head"><div><h2>Pengirim resi</h2><p className="kbi-set-soft">Dipakai tombol Ambil untuk membuat resi 7-ELEVEN dan FamilyMart yang bukan COD.</p></div></div>
      <form className="kbi-set-form kbi-set-form--narrow" onSubmit={submit}>
        {FIELDS.map(({ key, label, hint, type }) => (
          <div key={key}>
            <label className="kbi-set-lab" htmlFor={`sender-${key}`}>{label}</label>
            <input id={`sender-${key}`} className="kbi-set-in" type={type || 'text'} inputMode={key.endsWith('Store') ? 'numeric' : undefined} disabled={!saved} value={value[key]} onChange={(e) => setEdits({ ...edits, [key]: e.target.value })} />
            {hint && <p className="kbi-set-hint">{hint}</p>}
          </div>
        ))}
        <div className="kbi-set-acts"><button type="submit" className="kbi-sd-btn kbi-sd-btn--solid" disabled={!dirty || saving}>{saving ? 'Menyimpan…' : 'Simpan'}</button></div>
      </form>
    </section>
  );
};
