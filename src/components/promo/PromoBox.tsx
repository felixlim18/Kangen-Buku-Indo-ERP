// Kotak promo di bawah daftar buku pada form order, dipakai form desktop dan HP. Hitungannya dari choosePromo (lib/promo.ts).
import React, { useState } from 'react';
import { Tag } from 'lucide-react';
import { nt } from '../../lib/expense-list';
import { ruleText, type PromoChoice, type PromoPick } from '../../lib/promo';
import './Promo.css';

export interface PromoBoxProps {
  choice: PromoChoice;
  pick: PromoPick;
  setPick: (p: PromoPick) => void;
  /** Promo yang tersimpan di order ini */
  savedId: string;
  savedName: string;
  /** Harga terkunci: hanya ditampilkan */
  fixed: boolean;
  titleOf: (id: string) => string;
  /** Tambah buku yang kurang (isi paket atau hadiah) */
  onAdd: (bookId: string) => void;
}

export const PromoBox: React.FC<PromoBoxProps> = ({ choice, pick, setPick, savedId, savedName, fixed, titleOf, onAdd }) => {
  const [open, setOpen] = useState(false);
  const { applied, offers, change, tip, add, blocked } = choice;
  if (fixed ? !applied : !offers.length && !savedId) return null;
  const mine = offers.find((o) => o.promo.id === applied?.id);
  const rows = [
    // Promonya sudah lewat atau dihentikan, tapi order ini boleh tetap memakainya
    ...(savedId && !offers.some((o) => o.promo.id === savedId) ? [{ id: savedId, name: savedName, cents: applied?.id === savedId ? applied.cents : change ? change.to : 0, sub: 'Tersimpan di order ini', free: true }] : []),
    ...offers.map((o) => { const own = o.promo.id === savedId, cents = own && applied?.id === savedId ? applied!.cents : o.cents; return { id: o.promo.id, name: o.promo.name, cents, sub: cents ? ruleText(o.promo, titleOf) : o.why, free: own }; }),
  ];
  const take = (id: PromoPick) => { setPick(id); setOpen(false); };
  return (
    <div className="kbi-sd-theme kbi-pm-box" data-none={!applied || undefined}>
      <div className="kbi-pm-box__top">
        <Tag size={17} aria-hidden="true" />
        <span role="status">{applied ? <><b>{applied.name}</b>{mine && <span className="kbi-sd-sub">{ruleText(mine.promo, titleOf)}</span>}</> : <b>{pick === 'none' ? 'Tanpa promo' : 'Tidak memakai promo'}</b>}</span>
        {applied && <b className="kbi-sd-num">{nt(-applied.cents)}</b>}
        {!fixed && <button type="button" className="kbi-sd-link" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Tutup' : applied ? 'Ganti' : 'Pilih promo'}</button>}
      </div>
      {!fixed && change && !open && <p className="kbi-pm-tip" data-tone="amber"><span>{change.to ? `Potongannya berubah dari ${nt(change.from)} jadi ${nt(change.to)}.` : `Promo ${change.name} (${nt(change.from)}) lepas dari order ini${change.why && change.why !== tip ? `: ${change.why.charAt(0).toLowerCase()}${change.why.slice(1)}` : ''}.`}</span></p>}
      {!fixed && !open && tip && <p className="kbi-pm-tip"><span>{tip}</span>{add && <button type="button" className="kbi-sd-link" onClick={() => onAdd(add)}>Tambahkan</button>}</p>}
      {!fixed && !open && !tip && blocked && <p className="kbi-pm-tip"><span>{blocked}</span></p>}
      {!fixed && open && (
        <div className="kbi-pm-opts" role="radiogroup" aria-label="Pilih promo">
          {rows.map((r) => (
            <button key={r.id} type="button" role="radio" aria-checked={applied?.id === r.id} disabled={!r.cents && !r.free} onClick={() => take(r.id)}>
              <i aria-hidden="true" /><span><b>{r.name}</b><span className="kbi-sd-sub">{r.sub}</span></span>{r.cents > 0 && <b className="kbi-sd-num">{nt(-r.cents)}</b>}
            </button>
          ))}
          <button type="button" role="radio" aria-checked={!applied} onClick={() => take('none')}><i aria-hidden="true" /><span><b>Tanpa promo</b></span></button>
        </div>
      )}
    </div>
  );
};
