// Peringatan sebelum mengemas order yang memakai buku milik order lebih awal. Dipakai desktop dan HP.
// Aturannya di lib/sales-queue.ts (overtakenBy), teksnya di lib/overtake-view.ts.
import React, { useState } from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';
import type { SalesOrder } from '../../types';
import { getOrderDateMs, shortDate } from '../../lib/order-dates';
import { overtakeView, type OvertakeBook, type OvertakeDeps, type OvertakeSide } from '../../lib/overtake-view';
import { getKemasItems, type Overtaken } from '../../lib/sales-queue';
import { displayName } from '../../lib/sales-row-view';
import { ActionWindow } from './desktop/ActionWindow';
import { Cover } from './desktop/parts';
import './desktop/SalesDesktop.css';
import './desktop/ActionWindows.css';
import './OvertakeWindow.css';

/** Order yang mendahului, dan order lebih awal yang kehabisan buku karenanya */
export interface OvertakeItem {
  order: SalesOrder;
  ahead: Overtaken[];
}

export interface OvertakeEnv extends OvertakeDeps {
  coverOf: (bookId: string) => string;
}

const Books: React.FC<{ books: OvertakeBook[]; coverOf: OvertakeEnv['coverOf'] }> = ({ books, coverOf }) => (
  <ul className="kbi-ahead__books">
    {books.map((b, i) => (
      <li key={`${b.bookId}-${i}`} data-hit={b.hit || undefined}>
        <Cover src={coverOf(b.bookId)} small />
        <span><b>{b.name}</b><em data-tone={b.tone}>{b.state}</em>{b.note && <small>{b.note}</small>}</span>
      </li>
    ))}
  </ul>
);

const Side: React.FC<{ head: string; side: OvertakeSide; early?: boolean; coverOf: OvertakeEnv['coverOf'] }> = ({ head, side, early, coverOf }) => (
  <section className="kbi-ahead__card" data-early={early || undefined}>
    <h3>{head}</h3>
    <div className="kbi-ahead__who"><b>{side.name}</b><b>{side.date}</b></div>
    <div className="kbi-ahead__code"><span>{side.code}</span><span>{side.age}</span></div>
    <Books books={side.books} coverOf={coverOf} />
  </section>
);

/** Satu order: Batal, Tetap kemas, atau kirim sebagian order yang lebih awal dulu */
export const OvertakeWindow: React.FC<OvertakeItem & {
  env: OvertakeEnv; busy?: boolean; onClose: () => void; onConfirm: () => void; onSplit?: (older: SalesOrder) => void;
}> = ({ order, ahead, env, busy = false, onClose, onConfirm, onSplit }) => {
  const v = overtakeView(order, ahead, env);
  return (
    <ActionWindow
      className="kbi-ahead" tone="amber" icon={<AlertTriangle size={19} />} title={v.title} sub={<><strong>{v.lead}</strong> {v.text}</>}
      width={720} busy={busy} onClose={onClose}
      foot={
        <>
          {v.split && onSplit && (
            <button type="button" className="kbi-sd-btn kbi-sd-btn--tint kbi-ahead__split" disabled={busy} onClick={() => onSplit(v.split!.order)}>{v.split.label}</button>
          )}
          <button type="button" className="kbi-sd-btn" disabled={busy} autoFocus onClick={onClose}>Batal</button>
          <button type="button" className="kbi-sd-btn kbi-sd-btn--amber" disabled={busy} onClick={onConfirm}>
            {busy && <Loader2 size={15} className="kbi-sd-spin" aria-hidden="true" />}{v.confirm}
          </button>
        </>
      }
    >
      <div className="kbi-ahead__cols">
        <div>{v.older.map((s) => <Side key={s.order.id} head="Lebih awal, belum dikirim" side={s} early coverOf={env.coverOf} />)}</div>
        <div><Side head="Yang mau dikemas" side={v.mine} coverOf={env.coverOf} /></div>
      </div>
    </ActionWindow>
  );
};

/** Satu order yang mendahului di Kemas semua dan Auto Kemas: hanya ikut dikemas kalau dicentang */
export const OvertakeCheck: React.FC<{ item: OvertakeItem; env: OvertakeEnv; checked: boolean; disabled?: boolean; onChange: (on: boolean) => void }> = ({ item, env, checked, disabled, onChange }) => {
  const v = overtakeView(item.order, item.ahead, env);
  return (
    <section className="kbi-ahead__card" data-early="">
      <label className="kbi-ahead__pick">
        <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
        <span><b>{v.mine.name}, {v.mine.date}</b><small>{v.mine.books.map((b) => b.name).join(', ')}</small></span>
      </label>
      {v.older.map((s) => (
        <div key={s.order.id} className="kbi-ahead__from">
          <p>Mengambil {s.books.filter((b) => b.hit).map((b) => b.title).join(', ')} dari order {s.name}, {s.date}</p>
          <Books books={s.books} coverOf={env.coverOf} />
        </div>
      ))}
    </section>
  );
};

/** Kemas semua: yang mendahului dipisahkan dan tidak ikut kecuali dicentang */
export const OvertakeAllWindow: React.FC<{
  items: OvertakeItem[]; safe: SalesOrder[]; env: OvertakeEnv; onClose: () => void; onConfirm: (orders: SalesOrder[]) => void;
}> = ({ items, safe, env, onClose, onConfirm }) => {
  const [picked, setPicked] = useState<string[]>([]);
  const count = safe.length + picked.length;
  return (
    <ActionWindow
      className="kbi-ahead" tone="amber" icon={<AlertTriangle size={19} />} width={560} onClose={onClose}
      title={`${items.length} dari ${items.length + safe.length} order mendahului order lebih awal`}
      sub="Order itu tidak ikut dikemas, kecuali Anda mencentangnya."
      foot={
        <>
          <button type="button" className="kbi-sd-btn" autoFocus onClick={onClose}>Batal</button>
          <button type="button" className="kbi-sd-btn kbi-sd-btn--solid" disabled={!count} onClick={() => onConfirm([...safe, ...items.filter((i) => picked.includes(i.order.id)).map((i) => i.order)])}>
            {count ? `Kemas ${count} order` : 'Belum ada yang dipilih'}
          </button>
        </>
      }
    >
      {items.map((item) => (
        <OvertakeCheck
          key={item.order.id} item={item} env={env} checked={picked.includes(item.order.id)}
          onChange={(on) => setPicked(on ? [...picked, item.order.id] : picked.filter((id) => id !== item.order.id))}
        />
      ))}
      {safe.length > 0 && (
        <div className="kbi-ahead__safe">
          <h3>{safe.length} order aman dikemas</h3>
          <ul className="kbi-ahead__books">
            {safe.map((o) => {
              const books = getKemasItems(o);
              return (
                <li key={o.id}>
                  <Cover src={books[0]?.bookCover || env.coverOf(books[0]?.bookId || '')} titles={books.length} small />
                  <span><b>{displayName(o)}, {shortDate(getOrderDateMs(o))}</b><small>{books.map((b) => b.bookName).join(', ')}</small></span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </ActionWindow>
  );
};
