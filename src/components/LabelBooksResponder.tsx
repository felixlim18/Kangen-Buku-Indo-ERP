import { useEffect } from 'react';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { LABEL_BOOK_STATUSES, publishLabelBooks } from '../lib/auto-ship';
import type { SalesOrder } from '../types';

/**
 * Halaman label extension KBI Auto 出貨 meminta judul buku (KBI_NEED_BOOKS) setiap kali dibuka. Dijawab dari halaman ERP
 * mana pun, jadi label tetap berjudul walau Sales Orders / modal Proses Massal tidak sedang dibuka.
 */
export const LabelBooksResponder = () => {
  useEffect(() => {
    const onMessage = async (event: MessageEvent) => {
      if (event.source !== window || event.data?.source !== 'kbi-ext' || event.data.type !== 'KBI_NEED_BOOKS') return;
      try {
        const snap = await getDocs(query(collection(db, 'salesOrders'), where('status', 'in', LABEL_BOOK_STATUSES)));
        publishLabelBooks(snap.docs.map(d => ({ id: d.id, ...d.data() }) as SalesOrder));
      } catch (err) {
        console.warn('Judul buku untuk label gagal diambil:', err);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);
  return null;
};
