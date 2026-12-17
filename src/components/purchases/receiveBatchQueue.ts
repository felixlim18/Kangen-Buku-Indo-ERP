import { useSyncExternalStore } from 'react';

// Antrean "Terima Barang" yang berjalan di latar belakang. Setiap tekan "Terima" di modal
// desktop membuat satu batch; batch diproses berurutan (satu PO per satu waktu) supaya
// tulisan stok & jurnal tidak saling bertabrakan. Disimpan di tingkat modul, bukan state
// komponen, supaya tetap berjalan dan tetap terlihat walau modal ditutup atau operator
// pindah menu. Hanya berhenti kalau halaman di-refresh / ditutup.

export type BatchItemStatus = 'waiting' | 'saving' | 'saved' | 'failed' | 'skipped' | 'returned';
export type BatchStatus = 'waiting' | 'running' | 'done' | 'stopped';

export interface ReceiveBatchItem {
  entry: any;
  status: BatchItemStatus;
  reason?: string;
}

export interface ReceiveBatch {
  id: string;
  no: number;
  createdAt: number;
  status: BatchStatus;
  stopRequested: boolean;
  items: ReceiveBatchItem[];
}

export type SaveEntryFn = (entry: any) => Promise<{ ok: boolean; reason?: string }>;

let batches: ReceiveBatch[] = [];
let counter = 0;
let running = false;
let saveFn: SaveEntryFn | null = null;
let onFinished: ((batch: ReceiveBatch) => void) | null = null;
const listeners = new Set<() => void>();

const emit = () => listeners.forEach(l => l());
const setBatches = (next: ReceiveBatch[]) => { batches = next; emit(); };
const patchBatch = (id: string, fn: (b: ReceiveBatch) => ReceiveBatch) =>
  setBatches(batches.map(b => (b.id === id ? fn(b) : b)));
const patchItem = (id: string, idx: number, patch: Partial<ReceiveBatchItem>) =>
  patchBatch(id, b => ({ ...b, items: b.items.map((it, i) => (i === idx ? { ...it, ...patch } : it)) }));

const finish = (id: string, status: BatchStatus) => {
  patchBatch(id, b => ({
    ...b,
    status,
    stopRequested: false,
    items: status === 'stopped' ? b.items.map(it => (it.status === 'waiting' ? { ...it, status: 'skipped' } : it)) : b.items,
  }));
  const done = batches.find(b => b.id === id);
  if (done) onFinished?.(done);
};

async function run() {
  if (running) return;
  running = true;
  try {
    for (;;) {
      const batch = batches.find(b => b.status === 'running') || batches.find(b => b.status === 'waiting');
      if (!batch) break;
      if (batch.stopRequested) { finish(batch.id, 'stopped'); continue; }
      patchBatch(batch.id, b => ({ ...b, status: 'running' }));
      for (;;) {
        const cur = batches.find(b => b.id === batch.id);
        if (!cur) break;
        if (cur.stopRequested) { finish(cur.id, 'stopped'); break; }
        const idx = cur.items.findIndex(it => it.status === 'waiting');
        if (idx < 0) { finish(cur.id, 'done'); break; }
        patchItem(cur.id, idx, { status: 'saving', reason: undefined });
        let result: { ok: boolean; reason?: string };
        try {
          result = saveFn ? await saveFn(cur.items[idx].entry) : { ok: false, reason: 'Penyimpan belum siap. Muat ulang halaman.' };
        } catch (err: any) {
          result = { ok: false, reason: err?.message || String(err) };
        }
        patchItem(cur.id, idx, result.ok ? { status: 'saved' } : { status: 'failed', reason: result.reason });
      }
    }
  } finally {
    running = false;
  }
}

export const receiveBatchQueue = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  getSnapshot: () => batches,
  /** Selalu pasang fungsi simpan terbaru dari komponen (data user dsb. paling baru). */
  setSaveFn(fn: SaveEntryFn) { saveFn = fn; },
  setOnFinished(fn: ((batch: ReceiveBatch) => void) | null) { onFinished = fn; },
  isActive: () => batches.some(b => b.status === 'waiting' || b.status === 'running'),
  enqueue(entries: any[]): ReceiveBatch {
    counter += 1;
    const batch: ReceiveBatch = {
      id: `batch-${Date.now()}-${counter}`,
      no: counter,
      createdAt: Date.now(),
      status: 'waiting',
      stopRequested: false,
      items: entries.map(entry => ({ entry, status: 'waiting' })),
    };
    setBatches([batch, ...batches]);
    void run();
    return batch;
  },
  /** Stop: PO yang sedang disimpan diselesaikan dulu, sisanya ditandai "Tidak diproses". */
  requestStop(id: string) {
    const b = batches.find(x => x.id === id);
    if (!b) return;
    if (b.status === 'waiting') { finish(id, 'stopped'); return; }
    if (b.status === 'running') patchBatch(id, x => ({ ...x, stopRequested: true }));
  },
  /** Lanjutkan batch yang dihentikan / coba lagi PO yang gagal. */
  resume(id: string) {
    patchBatch(id, b => ({
      ...b,
      status: 'waiting',
      stopRequested: false,
      items: b.items.map(it => (it.status === 'skipped' || it.status === 'failed' ? { ...it, status: 'waiting', reason: undefined } : it)),
    }));
    void run();
  },
  /** Keluarkan PO yang tidak diproses / gagal dari batch supaya bisa dimasukkan lagi ke daftar scan. */
  takeBack(id: string): ReceiveBatchItem[] {
    const b = batches.find(x => x.id === id);
    if (!b || b.status === 'running' || b.status === 'waiting') return [];
    const taken = b.items.filter(it => it.status === 'skipped' || it.status === 'failed');
    patchBatch(id, x => ({
      ...x,
      items: x.items.map(it => (it.status === 'skipped' || it.status === 'failed' ? { ...it, status: 'returned' } : it)),
    }));
    return taken;
  },
  dismiss(id: string) {
    setBatches(batches.filter(b => b.id !== id || b.status === 'running' || b.status === 'waiting'));
  },
  /** PO yang masih menunggu, sedang disimpan, atau sudah tersimpan lewat antrean ini. */
  findPo(poId: string): { no: number; status: BatchItemStatus } | null {
    for (const b of batches) {
      const it = b.items.find(i => i.entry?.id === poId && (i.status === 'waiting' || i.status === 'saving' || i.status === 'saved'));
      if (it) return { no: b.no, status: it.status };
    }
    return null;
  },
};

export const useReceiveBatches = () =>
  useSyncExternalStore(receiveBatchQueue.subscribe, receiveBatchQueue.getSnapshot, receiveBatchQueue.getSnapshot);
