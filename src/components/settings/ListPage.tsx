// Pengaturan > satu daftar pilihan: tabel dengan jumlah pemakaian, dan panel untuk menambah atau mengubah.
import React, { useEffect, useRef, useState } from 'react';
import { sidePanel } from '../../lib/side-panel';
import { GripVertical } from 'lucide-react';
import { channelKind, COLORS, feeIsOn, isNameLocked, itemProblem, knownBy, LISTS, normalizePlatform, type Currency, type ListId, type ListItem, type Lists, type OrderKind } from '../../lib/settings-lists';
import { addItem, patchItem, removeItem, reorderItems, saveItem } from '../../lib/settings-store';
import type { Ask } from '../sales/desktop/parts';
import { Segments, Switch, type Run } from './parts';

/** Jumlah pemakaian per ID item: kosong = sedang dihitung, null = gagal dihitung */
export type Usage = Record<string, number | null | undefined>;

const PLATFORM_SWITCHES = [['isCod', 'COD'], ['isTransfer', 'Transfer'], ['feeOn', 'Biaya']] as const;
/** Potongan yang sudah dicatat sendiri saat uangnya cair, supaya tidak ikut dimasukkan ke nominal */
const FEE_NOTE: Record<string, string> = {
  IopenMall: 'Potongan 2,5% dari iOPEN tidak perlu dimasukkan, dicatat sendiri saat uangnya cair.',
  FamiStore: 'Ongkir dan biaya transfer FamiStore dicatat sendiri saat uangnya cair. Yang sudah masuk biaya ini tidak dicatat dua kali.',
};

export const ListPage: React.FC<{
  list: ListId;
  lists: Lists;
  ready: boolean;
  usage: Usage;
  /** Item yang panelnya langsung dibuka (dari hasil pencarian) */
  openId?: string;
  run: Run;
  ask: (a: Ask) => void;
}> = ({ list, lists, ready, usage, openId, run, ask }) => {
  const def = LISTS[list], items = lists[list];
  const full = (x: ListItem): ListItem => (list === 'platform' ? { ...x, isCod: x.isCod !== false, isTransfer: x.isTransfer !== false, feeOn: feeIsOn(x) } : x);
  const found = openId ? items.find((x) => x.id === openId) : undefined;
  const [draft, setDraft] = useState<ListItem | null>(found ? full(found) : null);
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null);
  const box = useRef<HTMLDivElement>(null), panel = useRef<HTMLElement>(null);
  const draftId = draft?.id;
  useEffect(() => { if (draftId === undefined) return undefined; panel.current?.scrollIntoView({ block: 'nearest' }); return sidePanel(panel.current); }, [draftId]);

  const countText = (x: ListItem) => {
    const n = usage[x.id];
    return n === undefined ? '…' : n === null ? '' : n ? `${n.toLocaleString('en-US')} ${def.unit}` : 'Belum dipakai';
  };
  const patch = (x: ListItem, next: Partial<ListItem>, done: string) => {
    if (draft?.id === x.id) setDraft({ ...draft, ...next });
    return run(done, () => patchItem(list, x, next), (undo) => undo);
  };
  const move = async (from: number, to: number) => {
    if (from === to || to < 0 || to >= items.length) return;
    const next = [...items];
    next.splice(to, 0, ...next.splice(from, 1));
    await run('Urutan disimpan', () => reorderItems(list, next), (undo) => undo);
    box.current?.querySelector<HTMLElement>(`[data-grip="${CSS.escape(items[from].id)}"]`)?.focus();
  };
  const overAt = (y: number, from: number) =>
    (Array.from(box.current!.querySelectorAll('[data-row]')) as HTMLElement[]).filter((r, i) => { const b = r.getBoundingClientRect(); return i !== from && b.top + b.height / 2 < y; }).length;

  /* ----- Panel ----- */
  const old = draft ? items.find((x) => x.id === draft.id) || null : null;
  const used = old ? usage[old.id] : 0;
  const set = (next: Partial<ListItem>) => setDraft({ ...draft!, ...next });
  const problem = draft && itemProblem(list, old, draft, items, used ?? undefined);
  const noFee = list === 'platform' && !!draft?.feeOn && !draft.adminFee;
  const renamed = !!(draft && old && draft.name.trim() && draft.name.trim() !== old.name);
  const known = renamed ? knownBy(list, old!.name) : null;
  const locked = !!old && isNameLocked(list, old.name);

  const save = async () => {
    const x = { ...draft!, name: draft!.name.trim() };
    setBusy(true);
    const ok = old
      ? await run((r) => (r.moved ? `${x.name} disimpan, ${r.moved} catatan lama ikut berganti nama` : `Perubahan ${x.name} disimpan`), () => saveItem(list, old, x, lists), (r) => r.undo)
      : await run(`${x.name} ditambahkan`, () => addItem(list, x, lists), (undo) => undo);
    setBusy(false);
    if (ok) setDraft(null);
  };
  const drop = async () => {
    if (!old) return;
    if (old.hidden) { if (await run(`${old.name} tampil lagi di form`, () => patchItem(list, old, { hidden: false }), (u) => u)) setDraft(null); return; }
    if (used === 0) { if (await run(`${old.name} dihapus`, () => removeItem(list, old), (u) => u)) setDraft(null); return; }
    ask({
      title: `Sembunyikan ${old.name}?`,
      body: `Tidak bisa dipilih lagi di form baru. ${used ? `${used.toLocaleString('en-US')} ${def.unit}` : 'Data'} lama dan laporannya tetap memakai nama ini.`,
      yes: 'Sembunyikan',
      run: async () => { if (await run(`${old.name} disembunyikan`, () => patchItem(list, old, { hidden: true }), (u) => u)) setDraft(null); },
    });
  };
  const add = () => setDraft({ id: '', name: '', color: COLORS[0][1], ...(list === 'channel' ? { orderCategory: 'Direct Order' } : list === 'belanja' ? { currency: 'IDR' } : list === 'platform' ? { isCod: true, isTransfer: true } : {}) });
  const currencyLocked = !!old && used !== 0;
  const only = draft?.platforms || [];

  return (
    <div className="kbi-set-split" data-open={!!draft || undefined}>
      <section className="kbi-set-card">
        <div className="kbi-set-head">
          <div><h2>{def.title}</h2><p className="kbi-set-soft">{def.about}</p></div>
          <button type="button" className="kbi-sd-btn kbi-sd-btn--big" onClick={add}>{def.addLabel}</button>
        </div>
        <div ref={box} className="kbi-set-rows" data-kind={list}>
          {list === 'platform' && !!items.length && (
            <div className="kbi-set-row kbi-set-row--head" aria-hidden="true"><i /><i /><span>Nama</span><span className="kbi-set-sws">{PLATFORM_SWITCHES.map(([k, t]) => <span key={k}>{t}</span>)}</span><span className="kbi-set-used">Dipakai</span><i /></div>
          )}
          {ready && !items.length && <p className="kbi-set-none">Belum ada isinya. Tambahkan yang pertama.</p>}
          {items.map((raw, i) => {
            const x = full(raw);
            const tag = list === 'channel' ? channelKind(x) : list === 'belanja' ? x.currency : list === 'logistik' ? (x.platforms?.length ? `Hanya ${x.platforms.join(', ')}` : 'Semua platform') : '';
            const sub = x.hidden ? 'Disembunyikan dari form' : list === 'platform' && x.feeOn ? `Biaya NT$ ${x.adminFee} per order` : '';
            return (
              <div key={x.id} data-row className="kbi-set-row" data-on={draft?.id === x.id || undefined} data-off={x.hidden || undefined}
                data-drop={drag && drag.to !== drag.from && drag.to === i ? (drag.to < drag.from ? 'above' : 'below') : undefined} data-held={drag?.from === i || undefined}>
                <button type="button" className="kbi-set-grip" data-grip={x.id} aria-label={`Geser ${x.name}. Pakai panah atas dan bawah`}
                  onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); setDrag({ from: i, to: i }); }}
                  onPointerMove={(e) => { if (drag) setDrag({ from: drag.from, to: overAt(e.clientY, drag.from) }); }}
                  onPointerUp={() => { if (drag) { setDrag(null); move(drag.from, drag.to); } }}
                  onPointerCancel={() => setDrag(null)}
                  onKeyDown={(e) => { const by = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0; if (by) { e.preventDefault(); move(i, i + by); } }}
                ><GripVertical size={16} aria-hidden="true" /></button>
                <span className="kbi-set-dot" style={{ background: x.color || COLORS[0][1] }} />
                <span className="kbi-set-name"><b>{x.name}</b>{sub && <span className="kbi-set-soft">{sub}</span>}</span>
                <span className="kbi-set-mid">
                  {list === 'platform'
                    ? <span className="kbi-set-sws">{PLATFORM_SWITCHES.map(([k, t]) => (
                      <span key={k}><small>{t}</small><Switch on={!!x[k]} label={`${t} untuk ${x.name}`} onChange={() => (k === 'feeOn' && !x.feeOn && !x.adminFee ? setDraft({ ...x, feeOn: true }) : patch(x, { [k]: !x[k] }, `${t} untuk ${x.name} ${x[k] ? 'dimatikan' : 'dinyalakan'}`))} /></span>
                    ))}</span>
                    : tag}
                </span>
                <span className="kbi-set-used kbi-sd-num">{countText(x)}</span>
                <button type="button" className="kbi-set-link" aria-label={`Ubah ${x.name}${tag ? `, ${tag}` : ''}`} onClick={() => setDraft(x)}>Ubah</button>
              </div>
            );
          })}
        </div>
      </section>

      {draft && (
        <section ref={panel} className="kbi-set-card kbi-set-panel kbi-set-side" aria-label={old ? `Ubah ${old.name}` : `Tambah ${def.one}`}>
          <div className="kbi-set-head"><h3>{old ? `Ubah ${old.name}` : `Tambah ${def.one}`}</h3><button type="button" className="kbi-set-link" onClick={() => setDraft(null)}>Tutup</button></div>
          <form key={draft.id} className="kbi-set-pan" onSubmit={(e) => { e.preventDefault(); if (!problem && !noFee && !busy) save(); }}>
            <div>
              <label className="kbi-set-lab" htmlFor="set-item-name">Nama</label>
              <input id="set-item-name" className="kbi-set-in" value={draft.name} disabled={locked} autoFocus={!old} autoComplete="off" onChange={(e) => set({ name: e.target.value })} />
              {locked ? <p className="kbi-set-hint">Nama ini dipakai untuk melaporkan pembelian ke Meta, jadi tidak bisa diganti.</p>
                : problem && draft.name.trim() ? <p className="kbi-set-hint" data-tone="red" role="alert">{problem}</p>
                  : renamed && !!used && list !== 'belanja' && <p className="kbi-set-hint">{used.toLocaleString('en-US')} {def.unit} lama ikut memakai nama baru.</p>}
            </div>
            {known && !problem && <p className="kbi-set-note">Nama {old!.name} dikenali oleh {known}. Kalau diganti, bagian itu bisa berhenti mengenali ordernya.</p>}
            {list === 'channel' && (
              <div>
                <span className="kbi-set-lab">Jenis order</span>
                <Segments<OrderKind> value={channelKind(draft)} label="Jenis order" options={[['Direct Order', 'Direct Order'], ['Marketplace', 'Marketplace'], ['Reseller', 'Reseller']]} onPick={(orderCategory) => set({ orderCategory })} />
                <p className="kbi-set-hint">Muncul di form order hanya untuk jenis ini.</p>
              </div>
            )}
            {list === 'belanja' && (
              <div>
                <span className="kbi-set-lab">Mata uang</span>
                <Segments<Currency> value={draft.currency || 'IDR'} label="Mata uang" disabled={currencyLocked} options={[['IDR', 'IDR'], ['NTD', 'NTD'], ['USD', 'USD']]} onPick={(currency) => set({ currency })} />
                <p className="kbi-set-hint">{currencyLocked ? `Terkunci karena sudah dipakai${used ? ` ${used} PO` : ''}. Mengubahnya akan mengacaukan nilai PO lama.` : 'Tidak bisa diubah setelah dipakai di PO.'}</p>
              </div>
            )}
            {list === 'platform' && (
              <div>
                <span className="kbi-set-lab">Yang berlaku di platform ini</span>
                {PLATFORM_SWITCHES.map(([k, name]) => [k, k === 'feeOn' ? 'Biaya platform' : name] as const).map(([k, t]) => (
                  <div key={k} className="kbi-set-opt"><span>{t}</span><Switch on={!!draft[k]} label={t} onChange={() => set({ [k]: !draft[k] })} /></div>
                ))}
              </div>
            )}
            {list === 'platform' && draft.feeOn && (
              <div>
                <label className="kbi-set-lab" htmlFor="set-item-fee">Biaya per order (NT$)</label>
                <input id="set-item-fee" className="kbi-set-in kbi-sd-num" inputMode="numeric" value={draft.adminFee || ''} placeholder="0" autoFocus={noFee && !!old} onChange={(e) => set({ adminFee: Number(e.target.value.replace(/\D/g, '')) || 0 })} />
                <p className="kbi-set-hint">{noFee ? 'Isi nominalnya dulu. ' : ''}Terisi otomatis di SO baru dan bisa diubah di tiap SO. SO lama tidak berubah.</p>
                {FEE_NOTE[normalizePlatform(draft.name)] && <p className="kbi-set-hint">{FEE_NOTE[normalizePlatform(draft.name)]}</p>}
              </div>
            )}
            {list === 'logistik' && (
              <div>
                <span className="kbi-set-lab">Platform yang boleh memakainya</span>
                {lists.platform.filter((p) => !p.hidden || only.includes(p.name)).map((p) => (
                  <div key={p.id} className="kbi-set-opt"><span>{p.name}</span><Switch on={only.includes(p.name)} label={p.name} onChange={() => set({ platforms: only.includes(p.name) ? only.filter((n) => n !== p.name) : [...only, p.name] })} /></div>
                ))}
                <p className="kbi-set-hint">{only.length ? 'Hanya platform yang dinyalakan.' : 'Semua mati berarti berlaku untuk semua platform.'}</p>
              </div>
            )}
            <div>
              <span className="kbi-set-lab">Warna di daftar dan grafik</span>
              <div className="kbi-set-hues">{COLORS.map(([t, c]) => <button key={c} type="button" aria-label={t} aria-pressed={(draft.color || COLORS[0][1]).toUpperCase() === c} onClick={() => set({ color: c })}><i style={{ background: c }} /></button>)}</div>
            </div>
            <div className="kbi-set-acts">
              {old && <button type="button" className="kbi-set-link" data-tone={old.hidden ? undefined : 'red'} disabled={busy} onClick={drop}>{old.hidden ? 'Tampilkan lagi' : used === 0 ? 'Hapus' : 'Sembunyikan'}</button>}
              <button type="submit" className="kbi-sd-btn kbi-sd-btn--big kbi-sd-btn--solid" disabled={!!problem || noFee || busy}>{busy ? 'Menyimpan…' : 'Simpan'}</button>
            </div>
          </form>
        </section>
      )}
    </div>
  );
};
