// Endpoint /api/* ERP yang butuh login (import PO, kategori AI, LINE). Dipakai dua tempat:
//   - server.ts (lokal `npm run dev` / Cloud Run lama)
//   - Cloud Function erpApi (functions/index.js), yang dipanggil Firebase Hosting lewat
//     rewrite di firebase.json, supaya fitur ini jalan di web.app tanpa Cloud Run.
// Body sudah di-parse sebelum sampai ke sini (express.json di server.ts, otomatis di Cloud Functions).

import express from 'express';
import { adminAuth, getDb, isAdminConfigured } from './firestore-admin';
import { importPoHandler } from './importPo';
import { categoryAiHandler } from './categoryAi';
import { lineNotifyOrderEndpoint, lineSendTestEndpoint, lineGetRecentUsersEndpoint } from './line';

// Wajib membawa Firebase ID token milik anggota aktif di Manajemen User (/authorizedUsers).
export const requireErpUser: express.RequestHandler = async (req, res, next) => {
  if (!isAdminConfigured()) {
    return res.status(503).json({ error: 'Server belum dikonfigurasi (GOOGLE_APPLICATION_CREDENTIALS).' });
  }
  const match = /^Bearer (.+)$/.exec(req.headers.authorization || '');
  if (!match) return res.status(401).json({ error: 'Silakan login terlebih dahulu.' });
  try {
    const decoded = await adminAuth().verifyIdToken(match[1], true);
    const email = (decoded.email || '').toLowerCase();
    if (!email || !decoded.email_verified) return res.status(403).json({ error: 'Email belum terverifikasi.' });
    const snap = await getDb().doc(`authorizedUsers/${email}`).get();
    const data = snap.data();
    if (!snap.exists || !data || data.status === 'nonaktif' || !['owner', 'staff'].includes(data.role)) {
      return res.status(403).json({ error: 'Akun tidak memiliki akses ERP.' });
    }
    (req as any).erpUser = { uid: decoded.uid, email, role: data.role, permissions: data.permissions || {} };
    next();
  } catch {
    return res.status(401).json({ error: 'Sesi login tidak valid, silakan login ulang.' });
  }
};

export const requireOwner: express.RequestHandler = (req, res, next) =>
  (req as any).erpUser?.role === 'owner' ? next() : res.status(403).json({ error: 'Khusus owner.' });

// Dipasang di bawah /api.
export const erpApiRouter = express.Router();
erpApiRouter.use(requireErpUser);
erpApiRouter.post('/import-po', importPoHandler);
erpApiRouter.post('/category-ai', categoryAiHandler);
erpApiRouter.post('/line/notify-order', lineNotifyOrderEndpoint);
erpApiRouter.post('/line/send-test', requireOwner, lineSendTestEndpoint);
erpApiRouter.get('/line/recent-users', requireOwner, lineGetRecentUsersEndpoint);

// Untuk Cloud Function: Hosting meneruskan path lengkap (/api/import-po, ...).
export const erpApiApp = express();
erpApiApp.use('/api', erpApiRouter);
erpApiApp.use((_req, res) => res.status(404).json({ error: 'Endpoint tidak dikenal.' }));
