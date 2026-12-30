// Uji aturan Firestore untuk promo dengan akun owner dan staff sungguhan di emulator. Jalankan sesudah seed-catalog.ts dan seed-promo.ts.
//   npx tsx scripts/emulator/test-promo-rules.ts
import { initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import { connectFirestoreEmulator, deleteDoc, doc, getDoc, getFirestore, setDoc, updateDoc } from 'firebase/firestore';

const app = initializeApp({ projectId: 'gen-lang-client-0501656267', apiKey: 'emulator' }), auth = getAuth(app), db = getFirestore(app, 'ai-studio-53e52a01-a8d6-4019-9f99-16eb3032e0f7');
connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
connectFirestoreEmulator(db, '127.0.0.1', 8080);
let failed = 0;
const check = async (name: string, ok: boolean, run: () => Promise<unknown>) => { let done = true; try { await run(); } catch (e: any) { done = false; if (e.code !== 'permission-denied') console.log(e.message); } if (done !== ok) failed++; console.log(`${done === ok ? '✓' : '✗'} ${name}`); };
const as = (who: string) => signInWithEmailAndPassword(auth, `${who}@kbi.test`, 'emulator-test-only');
const ref = (id: string) => doc(db, 'promos', id), promo = (lossBooks: number) => ({ name: 'Uji', type: 'cut', stoppedOn: '', lossBooks });

await check('belum masuk: tidak bisa membaca', false, () => getDoc(ref('tier')));
await as('owner');
await check('owner menyimpan promo rugi', true, () => setDoc(ref('uji-rugi'), promo(3)));
await as('staff');
await check('staff membaca', true, () => getDoc(ref('tier')));
await check('staff membuat promo yang untung', true, () => setDoc(ref('uji-untung'), promo(0)));
await check('staff membuat promo rugi ditolak', false, () => setDoc(ref('uji-staff'), promo(1)));
await check('staff mengubah promo jadi rugi ditolak', false, () => updateDoc(ref('uji-untung'), { value: 90, lossBooks: 2 }));
await check('staff mengubah isi promo rugi ditolak', false, () => updateDoc(ref('uji-rugi'), { value: 90 }));
await check('staff menghentikan promo rugi', true, () => updateDoc(ref('uji-rugi'), { stoppedOn: '2026-12-30', updatedAt: 1 }));
await check('staff menjalankan lagi promo rugi ditolak', false, () => updateDoc(ref('uji-rugi'), { stoppedOn: '', updatedAt: 2 }));
await check('staff menghapus', true, async () => { await deleteDoc(ref('uji-untung')); await deleteDoc(ref('uji-rugi')); });
console.log(failed ? `${failed} gagal` : 'Semua lulus');
process.exit(failed ? 1 : 0);
