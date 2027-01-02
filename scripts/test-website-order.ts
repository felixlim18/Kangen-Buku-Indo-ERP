// npx tsx scripts/test-website-order.ts
import assert from 'node:assert/strict';
import type { Book, SalesOrder } from '../src/types';
import { iopenStore } from '../src/lib/iopen-order';
import { buildWebDraft, cancelNotDelete, matchWebBook, readWebOrder, shouldCancelWeb, webCancelEffect, webIdsToLearn, webNotice } from '../src/lib/website-order';

const book = (id: string, over: Partial<Book> = {}) => ({ id, bookName: `Buku ${id}`, websiteId: '', isActive: true, ...over } as Book);
const line = (over = {}) => ({ name: 'Buku a', qty: 2, subtotal: 600, productId: 11, variationId: 0, sku: '', ...over });
const raw = (over: any = {}) => ({ id: 14301, number: '14301', createdAt: 1767300000, name: ' Ana  Lim ', phone: '+886 912 345 678', whatsapp: '', via: '711', store: '新中壢', storeNo: '123456', address: '', payment: 'cod', lines: [line()], discount: 0, coupons: [], total: 600, ...over });
const draft = (over: any = {}, books = [book('a')], couriers = ['7-Eleven', 'FamilyMart']) => buildWebDraft(readWebOrder(raw(over)), books, () => 12000, couriers);

// COD ke 7-Eleven
{
  const d = draft();
  assert.deepEqual([d.status, d.isDraft, d.platformChannel, d.buyerType, d.paymentMethod, d.orderNumber, d.orderType], ['draft', true, 'Website', 'langsung', 'COD', '', '']);
  assert.deepEqual([d.customerName, d.phoneNumber, d.pickupLogistics, d.pickupDetails], ['Ana Lim', '0912345678', '7-Eleven', '新中壢 (123456)']);
  assert.deepEqual(iopenStore(d.pickupDetails), { id: '123456', names: ['新中壢'] });
  assert.deepEqual([d.items[0].bookId, d.items[0].unitPrice, d.items[0].lineTotal, d.items[0].cogsSnapshot, d.subtotal, d.totalPrice, d.customerNote], ['a', 30000, 60000, 12000, 60000, 60000, '']);
  assert.deepEqual(d.websiteOrder, { id: 14301, number: '14301' });
}
// Transfer, tujuan lain, WhatsApp, dan nama pengiriman dari Pengaturan
assert.equal(draft({ payment: 'bacs' }).paymentMethod, 'Transfer');
assert.deepEqual((({ pickupLogistics, pickupDetails }) => [pickupLogistics, pickupDetails])(draft({ via: 'fm', store: '', storeNo: '012345' }, undefined, ['全家 Family Mart'])), ['全家 Family Mart', '012345']);
assert.deepEqual((({ pickupLogistics, pickupDetails }) => [pickupLogistics, pickupDetails])(draft({ via: 'rumah', address: '桃園市中壢區中正路1號' })), ['Rumah (宅配)', '桃園市中壢區中正路1號']);
assert.equal(draft({ whatsapp: '0912' }).customerNote, 'WhatsApp: 0912');
// Promo, dan selisih total yang ditulis
{
  const d = draft({ discount: 50, coupons: ['hemat50'], total: 550 });
  assert.deepEqual([d.discount, d.totalPrice, d.discountNote, d.customerNote], [5000, 55000, 'Promo website: hemat50', '']);
  assert.match(draft({ total: 590 }).customerNote, /\[Website\] Total website NT\$ 590/);
  assert.match(draft({ lines: [line({ qty: 3, subtotal: 100 })], total: 100 }).customerNote, /dibulatkan/);
}
// Pencocokan buku
{
  const v = line({ name: 'Kaus - Biru', productId: 11, variationId: 99 });
  assert.equal(matchWebBook(v, [book('induk', { websiteId: '11' })]), null, 'ID induk tidak cukup untuk variasi');
  assert.equal(matchWebBook(v, [book('biru', { websiteId: '99' })])?.id, 'biru');
  assert.equal(matchWebBook(line({ sku: 'KBI-7' }), [book('x', { websiteId: 'KBI-7' })])?.id, 'x');
  assert.equal(matchWebBook(line({ name: 'Buku' }), [book('a')]), null, 'judul mirip tidak ditebak');
  assert.equal(matchWebBook(line(), [book('1', { bookName: 'Buku a' }), book('2', { bookName: 'BUKU A' })]), null);
  assert.equal(matchWebBook(line(), [book('a', { isActive: false })]), null);
  const d = draft({ lines: [v], total: 600 }, [book('z')]);
  assert.deepEqual([d.items[0].bookId, d.items[0].bookName, d.items[0].websiteProductId], ['unknown', 'Kaus - Biru', '99']);
  const items = [{ ...d.items[0], bookId: 'z' }];
  assert.deepEqual(webIdsToLearn(items, [book('z')]), [{ bookId: 'z', websiteId: '99' }]);
  assert.deepEqual(webIdsToLearn(items, [book('z', { websiteId: '5' })]), []);
  assert.deepEqual(webIdsToLearn(items, [book('z'), book('y', { websiteId: '99' })]), []);
}
// Kiriman yang tidak sah
for (const bad of [{ id: 0 }, { via: 'x' }, { payment: 'paypal' }, { lines: [] }, { lines: [line({ qty: 0 })] }, { total: -1 }, { total: 'x' }]) assert.throws(() => readWebOrder(raw(bad)));
// Batal dari website
assert.equal(webCancelEffect({ status: 'draft', isDraft: true }), 'cancel');
assert.equal(webCancelEffect({ status: 'draft', isDraft: true, amountPaid: 100 }), 'warn');
assert.equal(webCancelEffect({ status: 'draft', isDraft: false }), 'warn');
assert.equal(webCancelEffect({ status: 'packed' }), 'warn');
assert.equal(webCancelEffect({ status: 'cancelled' }), 'none');
// Batal dari ERP
{
  const at = (n: number) => ({ toMillis: () => n }), w = { id: 1, number: '1' };
  const o = (status: string, websiteOrder: any = w) => ({ status, websiteOrder });
  assert.equal(shouldCancelWeb(o('draft'), o('cancelled')), true);
  assert.equal(shouldCancelWeb(o('packed'), o('cancelled')), true);
  assert.equal(shouldCancelWeb(o('returned'), o('cancelled')), false);
  assert.equal(shouldCancelWeb(o('cancelled'), o('cancelled', { ...w, cancelSync: 'done' })), false);
  assert.equal(shouldCancelWeb(o('cancelled'), o('cancelled', { ...w, cancelRetryAt: at(5) })), true);
  assert.equal(shouldCancelWeb(o('draft'), o('cancelled', { ...w, cancelledBy: 'website' })), false);
  assert.equal(shouldCancelWeb(o('draft', undefined), { status: 'cancelled' }), false);
  const s = (status: any, x = {}) => webNotice({ status, websiteOrder: { ...w, ...x } } as SalesOrder);
  assert.equal(s('draft'), null);
  assert.equal(s('packed', { cancelledBy: 'website' })?.tone, 'red');
  assert.equal(s('draft', { cancelSync: 'done' })?.tone, 'red');
  assert.equal(s('cancelled', { cancelSync: 'failed' })?.retry, true);
  assert.equal(s('cancelled', { cancelSync: 'done' })?.tone, 'soft');
  assert.equal(cancelNotDelete({ status: 'draft', websiteOrder: w }), true);
  assert.equal(cancelNotDelete({ status: 'draft' }), false);
}
console.log('✓ website-order');
// Di layar Sales Orders
{
  const { groupOrders, matchesSearch, buildPendingQueue } = await import('../src/lib/sales-queue');
  const { menuActions, rowText, orderFacts } = await import('../src/lib/sales-row-view');
  const at = { seconds: 1767300000, toMillis: () => 1767300000000 };
  const so = (over = {}) => ({ id: 'web_14301', orderCode: '#S270102001', createdAt: at, orderDate: at, ...draft(), ...over } as unknown as SalesOrder);
  const row = (o: SalesOrder, group: any) => ({ order: o, group }) as any;
  const keys = (o: SalesOrder) => menuActions(row(o, 'draft'), { canEdit: true }).map((a) => a.key);
  assert.ok(keys(so()).includes('cancelWeb') && !keys(so()).includes('remove'));
  assert.ok(keys(so({ websiteOrder: undefined })).includes('remove'));
  assert.equal(rowText(row(so(), 'draft'), { courier: '', unpaidTransfer: false, canViewAmount: true } as any).channel, 'Orderan Website');
  assert.equal(rowText(row(so({ isDraft: false, websiteOrder: { id: 1, number: '1', cancelledBy: 'website' } }), 'wait'), { courier: '', unpaidTransfer: false, canViewAmount: true } as any).info, 'Batal di website');
  assert.ok(matchesSearch(so(), '#14301') && matchesSearch(so(), '14301'));
  assert.equal(orderFacts(row(so(), 'draft'), '').find((f) => f.label === 'No. website')?.value, '#14301');
  const o = so({ status: 'cancelled' });
  assert.equal(groupOrders([o], buildPendingQueue([o], { stockOf: () => 0 } as any)).cancel.length, 1, 'draft yang batal pindah ke Dibatalkan');
  console.log('✓ layar Sales Orders');
}
