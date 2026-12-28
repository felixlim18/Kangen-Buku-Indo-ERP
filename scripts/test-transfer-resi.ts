// Uji aturan resi order yang bukan COD (src/lib/transfer-resi.ts). Jalankan: npx tsx scripts/test-transfer-resi.ts
import assert from 'node:assert/strict';
import { buildTransferResiRequest, familyStore, getTransferResiSite, parcelAmount, senderProblem } from '../src/lib/transfer-resi';

let failed = 0;
const test = (name: string, fn: () => void) => {
  try { fn(); console.log(`✓ ${name}`); } catch (e: any) { failed++; console.log(`✗ ${name}\n  ${e.message}`); }
};
const so = (o: any = {}): any => ({
  id: 'x', orderCode: '#S1', buyerType: 'langsung', paymentMethod: 'Transfer', pickupLogistics: 'FamilyMart', pickupDetails: '全家斗六新光店',
  customerName: 'Budi Santoso', phoneNumber: '0922333444', orderNumber: '', status: 'packed', totalPrice: 53000,
  items: [{ bookId: 'b', bookName: 'Atomic Habit', qty: 1, unitPrice: 53000 }], ...o,
});
const sender = { name: '王小明', phone: '0911222333', email: 'uji@example.com', sevenStore: '185475', familyStore: '024048' };

test('order mana yang dapat tombol Ambil', () => {
  assert.equal(getTransferResiSite(so()), 'family');
  assert.equal(getTransferResiSite(so({ pickupLogistics: '7-Eleven' })), 'seven');
  assert.equal(getTransferResiSite(so({ paymentMethod: 'COD' })), null);
  assert.equal(getTransferResiSite(so({ orderNumber: 'IP2612140093' })), null);
  assert.equal(getTransferResiSite(so({ pickupLogistics: 'Post Office' })), null);
  assert.equal(getTransferResiSite(so({ buyerType: 'marketplace' })), null);
  assert.equal(getTransferResiSite(so({ platformOrder: 'FamiStore' })), null);
});
test('kirim ulang dibuat walau order asalnya COD', () => {
  assert.equal(getTransferResiSite(so({ paymentMethod: 'COD', wrongShipOf: { role: 'ku' }, totalPrice: 0 })), 'family');
  assert.equal(getTransferResiSite(so({ wrongShipOf: { role: 'sk' } })), null);
});
test('nilai paket', () => {
  assert.equal(parcelAmount(so()), 530);
  assert.equal(parcelAmount(so({ totalPrice: 0 })), 530);
  assert.throws(() => parcelAmount(so({ totalPrice: 0, items: [] })), /NT\$ 0/);
  assert.throws(() => parcelAmount(so({ totalPrice: 500100 })), /batas/);
});
test('toko FamilyMart', () => {
  assert.deepEqual(familyStore('全家斗六新光店'), { names: ['斗六新光'] });
  assert.deepEqual(familyStore('019178 全家斗六新光店'), { id: '019178', names: ['斗六新光'] });
  assert.deepEqual(familyStore('[全家斗六新光店](https://www.family.com.tw/x?serid=59178)'), { names: ['斗六新光'] });
  assert.throws(() => familyStore('Taipei'));
});
test('data untuk extension', () => {
  const f = buildTransferResiRequest(so(), sender);
  assert.deepEqual([f.site, f.soCode, f.amount, f.name, f.phone, f.sender.storeId, f.books], ['family', 'S1', 530, 'BUDI', '0922333444', '024048', ['Atomic Habit']]);
  const s = buildTransferResiRequest(so({ pickupLogistics: '7-Eleven', pickupDetails: '旗津門市', customerName: "Budi. S'antoso 2" }), sender);
  assert.deepEqual([s.name, s.store.names, s.sender.storeId], ['Budi S antoso', ['旗津'], '185475']);
  assert.throws(() => buildTransferResiRequest(so(), undefined), /Pengaturan/);
  assert.throws(() => buildTransferResiRequest(so({ phoneNumber: '123' }), sender));
});
test('pengirim', () => {
  assert.equal(senderProblem(sender), '');
  assert.match(senderProblem({ ...sender, familyStore: '1' }, 'family'), /FamilyMart/);
  assert.equal(senderProblem({ ...sender, familyStore: '' }, 'seven'), '');
});
console.log(failed ? `\n${failed} gagal` : '\nSemua lulus');
process.exit(failed ? 1 : 0);
