// Ganti src/lib/firebase.ts dengan stub/firebase.ts, dari mana pun diimpor (dipakai lewat stub/register.mjs).
// Dicek dari file hasil resolve, jadi src/lib/firebase.ts asli (berisi konfigurasi produksi) tidak pernah dimuat.
const STUB = new URL('./firebase.ts', import.meta.url).href;
export async function resolve(specifier, context, next) {
  const result = await next(specifier, context);
  if (/\/src\/lib\/firebase\.ts$/.test(new URL(result.url).pathname)) return next(STUB, context);
  return result;
}
