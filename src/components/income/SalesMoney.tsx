// Jendela Penerimaan Transfer yang dibuka dari Sales Orders: terima transfer, dan batalkan order yang sudah dibayar
// (kembalikan uang atau pindah ke SO lain). Kurs dan tutup buku baru dimuat saat jendelanya dibuka.
import React, { useMemo } from 'react';
import type { SalesOrder } from '../../types';
import { dpOf } from '../../lib/dp';
import { fromSalesOrder } from '../../lib/transfer-income';
import { ReceiveWindow, RefundWindow } from './IncomeWindows';
import { useIncomeEnv } from './useIncomeEnv';

export type SalesMoneyKind = 'terima' | 'batal';

export const SalesMoney: React.FC<{
  kind: SalesMoneyKind; order: SalesOrder; orders: SalesOrder[]; onDone: (text: string) => void; onClose: () => void; after?: (leftAfter: number) => string | undefined;
}> = ({ kind, order, orders, onDone, onClose, after }) => {
  const env = useIncomeEnv();
  const t = useMemo(() => fromSalesOrder(order), [order]);
  const others = useMemo(() => (kind === 'batal' ? orders.filter((o) => o.paymentMethod === 'Transfer' || dpOf(o) > 0).map(fromSalesOrder) : []), [kind, orders]);
  if (!env.ready) return null;
  return kind === 'terima'
    ? <ReceiveWindow t={t} env={env} onDone={onDone} onClose={onClose} after={after} />
    : <RefundWindow t={t} env={env} others={others} fromSales={t.status !== 'returned'} onDone={onDone} onClose={onClose} />;
};
