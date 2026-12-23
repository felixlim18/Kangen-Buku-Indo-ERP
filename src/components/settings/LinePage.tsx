// Pengaturan > Notifikasi LINE (khusus owner): kejadian mana dikabarkan ke siapa, dan sambungannya.
import React, { useEffect, useState } from 'react';
import { sidePanel } from '../../lib/side-panel';
import { collection, onSnapshot } from 'firebase/firestore';
import { apiFetch } from '../../lib/api-fetch';
import { db } from '../../lib/firebase';
import type { LineSettings } from '../../lib/use-settings';
import { Dialog, Switch, type Run } from './parts';

type Flag = 'notifyOwnerNewOrder' | 'notifyReadyToShip' | 'notifyReturn' | 'notifyDailyOrderReport' | 'notifyIopenAutoOrder';
const EVENTS: { flag: Flag; title: string; about: string; sample: string }[] = [
  { flag: 'notifyOwnerNewOrder', title: 'Order baru masuk', about: 'Reseller hanya menerima order Reseller', sample: '📦 SALES ORDER BARU\nNo. Order: #S261214003\nPembeli: Nia Kurnia\nChannel: WhatsApp\nPembayaran: COD\n\n• Laut Bercerita (2x)\n• Laskar Pelangi (1x)\n\n💰 TOTAL: NT$ 1.090' },
  { flag: 'notifyReadyToShip', title: 'Order siap dikirim', about: 'Saat stok cukup, paling banyak sekali sehari per order', sample: 'SO siap dikirim\n#S261214003, Nia Kurnia\n7-Eleven, COD NT$ 1,090\n\nTombol di pesan ini dipakai untuk mengisi nomor order dan resi.' },
  { flag: 'notifyReturn', title: 'Order dikembalikan', about: 'Saat jadi Return, lalu tiap pagi sampai diambil', sample: '↩️ SO dikembalikan\nWhatsApp · Budi\n#S261209011\nResi E80120034415\n\nAda tombol untuk cek status ekspedisi.' },
  { flag: 'notifyDailyOrderReport', title: 'Laporan pagi', about: 'Setiap hari jam 08.00, order kemarin per sumber', sample: '📊 Orderan kemarin · 2026/12/19\n12 orderan\n\nWhatsApp   5\nShopee   4\nInstagram   3' },
  { flag: 'notifyIopenAutoOrder', title: 'Hasil Auto Order iOPEN', about: 'Nomor order yang dibuat, atau alasan gagalnya', sample: '✅ Order iOPEN IP2612140093 dibuat untuk SO #S261214003\nNia Kurnia · Toko 870110 · NT$ 1,090' },
];

interface LineUser { userId: string; displayName?: string; timestamp?: string }
type Who = 'owner' | 'reseller';
const ID_OF = { owner: 'ownerUserId', reseller: 'resellerUserId' } as const;
const TITLE = { owner: 'Owner', reseller: 'Reseller' } as const;
const when = (iso?: string) => (iso ? `Terakhir menulis ${new Date(iso).toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : '');

export const lineProblem = (s: LineSettings): string | null =>
  !s.enabled ? 'Dimatikan. Tidak ada pesan yang dikirim' : !s.channelAccessToken ? 'Token belum diisi, jadi pesan tidak bisa dikirim' : !s.ownerUserId ? 'Penerima Owner belum dipilih' : null;

const PROD_ORIGIN = 'https://gen-lang-client-0501656267.web.app';
/** LINE tidak bisa menjangkau localhost, jadi saat dibuka lokal yang ditampilkan domain Hosting. */
const webhookUrl = () => `${/^(localhost|127\.0\.0\.1|\[::1\])$/.test(window.location.hostname) ? PROD_ORIGIN : window.location.origin.replace(/^http:/, 'https:')}/api/line/webhook`;

export const LinePage: React.FC<{ settings: LineSettings; save: (changes: Partial<LineSettings>) => Promise<void>; run: Run }> = ({ settings: s, save, run }) => {
  const [look, setLook] = useState<Flag>('notifyOwnerNewOrder');
  const [users, setUsers] = useState<LineUser[]>([]);
  const [picking, setPicking] = useState<Who | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [token, setToken] = useState('');
  const [testing, setTesting] = useState<Who | null>(null);

  useEffect(() => onSnapshot(collection(db, 'lineUsers'), (snap) => setUsers(
    snap.docs.map((d) => d.data() as LineUser).filter((u) => u.userId).sort((a, b) => String(b.timestamp || '').localeCompare(String(a.timestamp || '')))
  ), (err) => console.warn('lineUsers:', err)), []);
  // Server mengisi nama profil LINE yang belum tersimpan; hasilnya masuk lewat pendengar di atas
  useEffect(() => { apiFetch('/api/line/recent-users').catch(() => {}); }, []);

  const nameOf = (id: string) => users.find((u) => u.userId === id)?.displayName || `Pengguna LINE, ID berakhiran ${id.slice(-5)}`;
  const set = (changes: Partial<LineSettings>, done: string) => {
    const before = Object.fromEntries(Object.keys(changes).map((k) => [k, s[k as keyof LineSettings] ?? true])) as Partial<LineSettings>;
    return run(done, () => save(changes), () => () => save(before));
  };
  const test = async (who: Who) => {
    setTesting(who);
    await run(`Pesan tes dikirim ke ${nameOf(s[ID_OF[who]])}`, async () => {
      const res = await apiFetch('/api/line/send-test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ targetUserId: s[ID_OF[who]], recipientName: TITLE[who] }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || `server menjawab ${res.status}.`);
    });
    setTesting(null);
  };
  const problem = lineProblem(s);
  const sample = EVENTS.find((e) => e.flag === look)!;

  return (
    <>
      <section className="kbi-set-card">
        <div className="kbi-set-set"><div><h2>Notifikasi LINE</h2><p data-tone={problem ? 'amber' : 'green'}>{problem || 'Aktif dan tersambung'}</p></div><Switch on={s.enabled} label="Semua notifikasi LINE" onChange={() => set({ enabled: !s.enabled }, s.enabled ? 'Semua notifikasi LINE dimatikan' : 'Notifikasi LINE menyala')} /></div>
        {(['owner', 'reseller'] as Who[]).map((who) => (
          <div key={who} className="kbi-set-set kbi-set-set--thin">
            <div><b>{TITLE[who]}</b><p className="kbi-set-soft">{s[ID_OF[who]] ? nameOf(s[ID_OF[who]]) : 'Belum dipilih'}</p></div>
            {!!s[ID_OF[who]] && <button type="button" className="kbi-set-link" disabled={!!testing} aria-label={`Kirim tes ke ${TITLE[who]}`} onClick={() => test(who)}>{testing === who ? 'Mengirim…' : 'Kirim tes'}</button>}
            <button type="button" className="kbi-set-link" aria-label={`${s[ID_OF[who]] ? 'Ganti' : 'Pilih'} penerima ${TITLE[who]}`} onClick={() => setPicking(who)}>{s[ID_OF[who]] ? 'Ganti penerima' : 'Pilih penerima'}</button>
          </div>
        ))}
        <div className="kbi-set-set kbi-set-set--thin">
          <div><b>Sambungan</b><p className="kbi-set-soft">{s.channelAccessToken ? 'Token tersimpan' : 'Token belum diisi'}{users[0]?.timestamp ? `, pesan masuk terakhir ${new Date(users[0].timestamp).toLocaleDateString('id-ID', { day: 'numeric', month: 'long' })}` : ', belum ada pesan masuk'}</p></div>
          <button type="button" className="kbi-set-link" onClick={() => { setToken(''); setConnecting(true); }}>Atur sambungan</button>
        </div>
      </section>

      <div className="kbi-set-split" data-open>
        <section className="kbi-set-card">
          <div className="kbi-set-ev kbi-set-ev--head"><h3>Kirim pesan saat</h3><span>Owner</span><span>Reseller</span></div>
          {EVENTS.map((e) => {
            const on = s[e.flag] ?? true, res = s.notifyResellerNewOrder ?? true;
            return (
              <div key={e.flag} className="kbi-set-ev" data-on={look === e.flag || undefined}>
                <button type="button" className="kbi-set-ev__look" aria-pressed={look === e.flag} onClick={() => setLook(e.flag)}><b>{e.title}</b><span className="kbi-set-soft">{e.about}</span></button>
                <Switch on={on} label={`${e.title} ke Owner`} onChange={() => { setLook(e.flag); set({ [e.flag]: !on }, `${e.title} ${on ? 'dimatikan' : 'dinyalakan'} untuk Owner`); }} />
                {e.flag === 'notifyOwnerNewOrder' ? <Switch on={res} label={`${e.title} ke Reseller`} onChange={() => { setLook(e.flag); set({ notifyResellerNewOrder: !res }, `Order baru ${res ? 'dimatikan' : 'dinyalakan'} untuk Reseller`); }} /> : <i />}
              </div>
            );
          })}
        </section>
        <section ref={sidePanel} className="kbi-set-card kbi-set-chat kbi-set-side">
          <div className="kbi-set-head"><div><h3>Contoh pesan</h3><p className="kbi-set-soft">{sample.title}</p></div></div>
          <div className="kbi-set-chat__bg"><p>{sample.sample}</p></div>
        </section>
      </div>

      {picking && (
        <Dialog title={`Pilih penerima ${TITLE[picking]}`} about='Minta penerima mengirim "Halo" ke akun LINE yang dipakai ERP. Ia lalu muncul di sini.' onClose={() => setPicking(null)}>
          <div className="kbi-set-dlg__list">
            {!users.length && <p className="kbi-set-note">Belum ada yang mengirim pesan ke akun LINE itu.</p>}
            {users.map((u) => (
              <div key={u.userId} className="kbi-set-opt">
                <span><b>{nameOf(u.userId)}</b><span className="kbi-set-soft">{when(u.timestamp)}</span></span>
                {s[ID_OF[picking]] === u.userId
                  ? <span className="kbi-set-soft">Dipakai</span>
                  : <button type="button" className="kbi-sd-btn" onClick={() => { set({ [ID_OF[picking]]: u.userId }, `Penerima ${TITLE[picking]} diganti ke ${nameOf(u.userId)}`); setPicking(null); }}>Pilih</button>}
              </div>
            ))}
          </div>
          <div className="kbi-sd-ask__foot"><button type="button" className="kbi-sd-btn" onClick={() => setPicking(null)}>Tutup</button></div>
        </Dialog>
      )}
      {connecting && (
        <Dialog title="Sambungan LINE" about="Hanya perlu diubah kalau akun LINE diganti. Channel secret disimpan di server dan tidak diubah dari sini." onClose={() => setConnecting(false)}>
          <form className="kbi-set-form" onSubmit={async (e) => { e.preventDefault(); if (!token.trim() || await run('Token LINE disimpan', () => save({ channelAccessToken: token.trim() }))) setConnecting(false); }}>
            <div><label className="kbi-set-lab" htmlFor="set-token">Channel access token</label><input id="set-token" className="kbi-set-in" type="password" autoComplete="off" value={token} placeholder={s.channelAccessToken ? 'Tersimpan. Isi hanya untuk mengganti.' : ''} onChange={(e) => setToken(e.target.value)} /></div>
            <div><label className="kbi-set-lab" htmlFor="set-hook">URL webhook</label><div className="kbi-set-join"><input id="set-hook" className="kbi-set-in" readOnly value={webhookUrl()} onFocus={(e) => e.target.select()} /><button type="button" className="kbi-sd-btn" onClick={() => run('URL webhook disalin', () => navigator.clipboard.writeText(webhookUrl()))}>Salin</button></div></div>
            <details><summary>Pesan tidak masuk?</summary><ol><li>Di LINE Developers, nyalakan Use webhook.</li><li>Di LINE Official Account Manager, matikan Auto-reply messages.</li><li>Kirim "Halo" ke akun LINE itu dari HP penerima.</li></ol></details>
            <div className="kbi-sd-ask__foot"><button type="button" className="kbi-sd-btn" onClick={() => setConnecting(false)}>Batal</button><button type="submit" className="kbi-sd-btn kbi-sd-btn--solid">Simpan</button></div>
          </form>
        </Dialog>
      )}
    </>
  );
};
