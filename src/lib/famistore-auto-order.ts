// Order FamiStore sisi ERP. Aturan data ada di famistore-order.ts; alur di situs ada di extension
// (famistore-order-bg.js); penguncian SO dan pencatatan hasil ada di auto-order.ts.
import { createAutoOrder } from './auto-order';
import { ackFamistoreResult, requestFamiStore, requestFamistoreOrder, type IopenOrderResult } from './auto-ship';
import { buildFamiImportFile, buildFamiOrderData, isFamistoreManualCandidate, isFamistoreOrderCandidate, withFamiStore, type FamiOrderData } from './famistore-order';
import { loadXLSX } from './lazy-libs';

const request = async (soId: string, data: FamiOrderData, opts: { dryRun?: boolean; onProgress?: (t: string) => void }): Promise<IopenOrderResult> => {
  let req, file: string, address = '';
  try {
    const store = await requestFamiStore(data.store, opts.onProgress);
    address = store.address || '';
    req = withFamiStore(data, store);
    file = buildFamiImportFile(await loadXLSX(), req);
  } catch (err: any) {
    // Belum ada yang dikirim ke FamiStore: pasti gagal, bukan "perlu dicek"
    return { ok: false, state: 'failed', error: err.message };
  }
  const result = await requestFamistoreOrder(soId, req, file, opts);
  return { ...result, items: [req.product], preview: { name: req.name, phone: req.phone, store: `${req.storeName} ${req.storeId}`, address, total: req.amount } };
};

export const famistoreAuto = createAutoOrder({
  name: 'FamiStore',
  field: 'famiAutoOrder',
  needs: 'Direct Order, Platform Order FamiStore, FamilyMart, COD',
  isCandidate: isFamistoreOrderCandidate,
  isManualCandidate: isFamistoreManualCandidate,
  build: buildFamiOrderData,
  request,
  ack: ackFamistoreResult,
});
