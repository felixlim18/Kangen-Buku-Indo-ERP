// Isi Firestore EMULATOR dengan contoh catatan Felix dan Admin (tanpa data produksi).
// Menolak berjalan tanpa emulator. Akun uji: owner@kbi.test dan staff@kbi.test (sandi: emulator-test-only).
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 npx tsx scripts/emulator/seed-notes.ts
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';

if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) { console.error('BERHENTI: bukan emulator'); process.exit(1); }
const app = initializeApp({ projectId: 'gen-lang-client-0501656267' });
const db = getFirestore(app, 'ai-studio-53e52a01-a8d6-4019-9f99-16eb3032e0f7');
const ts = (d: string) => Timestamp.fromDate(new Date(d));

(async () => {
  const b = db.batch();
  const user = (email: string, role: string, displayName: string, permissions: any) => b.set(db.doc(`authorizedUsers/${email}`), { email, role, displayName, status: 'aktif', permissions });
  user('owner@kbi.test', 'owner', 'Owner Uji', {});
  user('staff@kbi.test', 'staff', 'Admin Uji', { dashboard: true, sales: true });
  user('staff2@kbi.test', 'staff', 'Admin Tanpa Dashboard', { sales: true });
  const note = (id: string, who: string, txt: string, day: string, x: any = {}) => b.set(db.doc(`dashboardNotes/${id}`), { txt, who, authorName: who === 'felix' ? 'Owner Uji' : 'Admin Uji', when: 'contoh', pin: false, read: false, createdAt: ts(day), ...x });
  // Tanpa `to` = bentuk catatan lama
  note('n-lama-1', 'felix', 'Cek sisa bubble wrap. Kalau tinggal 2 roll, pesan lagi.', '2026-12-22T09:00:00', { pin: true });
  note('n-lama-2', 'admin', 'Tinta printer label hampir habis. Boleh saya beli hari ini?', '2026-12-22T10:00:00');
  for (let k = 1; k <= 5; k++) note(`n-beres-${k}`, 'felix', `Catatan lama nomor ${k} yang sudah dibaca`, `2026-12-1${k}T09:00:00`, { read: true });
  note('n-baru-1', 'felix', 'Kiriman supplier datang besok siang. Tolong hitung jumlah bukunya dulu sebelum ditaruh di rak.', '2026-12-23T09:00:00', { to: 'admin' });
  await b.commit();
  const auth = getAuth(app);
  for (const email of ['owner@kbi.test', 'staff@kbi.test', 'staff2@kbi.test']) {
    try { await auth.getUserByEmail(email); } catch { await auth.createUser({ email, emailVerified: true, password: 'emulator-test-only' }); }
  }
  console.log('Catatan contoh dimuat. Akun: owner@kbi.test / staff@kbi.test / staff2@kbi.test');
  process.exit(0);
})();
