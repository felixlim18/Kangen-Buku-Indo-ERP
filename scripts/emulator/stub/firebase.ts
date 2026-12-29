// Pengganti src/lib/firebase.ts untuk uji Node: hanya ke Firestore Emulator di FIRESTORE_TEST_PORT dengan proyek demo-*.
// Proyek demo-* tidak pernah tersambung ke Firebase sungguhan, jadi uji ini tidak bisa menyentuh produksi.
import { initializeApp } from 'firebase/app';
import { connectFirestoreEmulator, getFirestore } from 'firebase/firestore';

const port = Number(process.env.FIRESTORE_TEST_PORT);
if (!port || port === 8080) throw new Error('FIRESTORE_TEST_PORT wajib diisi dan bukan 8080 (emulator Felix)');

import { getApps } from 'firebase/app';
if (getApps().length) throw new Error('Firebase lain sudah dimuat sebelum stub; berhenti');
// Nama proyek lain (tetap demo-*) memberi database terpisah, supaya beberapa uji bisa berjalan bersamaan
const projectId = process.env.FIRESTORE_TEST_PROJECT || 'demo-kbi-test';
if (!projectId.startsWith('demo-')) throw new Error('FIRESTORE_TEST_PROJECT harus diawali demo-');
const app = initializeApp({ projectId, apiKey: 'demo' });
export const db = getFirestore(app);
connectFirestoreEmulator(db, '127.0.0.1', port);
export const USE_EMULATOR = true;
export const auth = { currentUser: null } as any;
export const storage = null as any;

export enum OperationType { CREATE = 'create', UPDATE = 'update', DELETE = 'delete', LIST = 'list', GET = 'get', WRITE = 'write' }
export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  console.warn(`[firestore ${operationType} ${path}]`, error instanceof Error ? error.message : error);
}
