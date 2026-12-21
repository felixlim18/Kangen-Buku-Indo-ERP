/** Diisi sebelum pindah ke tab Purchase Orders supaya PO Baru langsung terbuka dengan buku ini. Dihapus setelah dibaca. */
export interface BuyLine { bookId: string; bookName: string; qty: number }
export const purchaseNav: { lines?: BuyLine[] } = {};
