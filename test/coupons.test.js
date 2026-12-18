import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { openDb } from '../server/db.js';
import { discountFor } from '../server/discount.js';
import { createShop } from '../server/shop.js';
import { createVault } from '../server/vault.js';

const ALICE = 10;
const BOB = 20;
const WEB = -5;
const ADMIN = 99;
const DAY = 86_400_000;
const vault = createVault(Buffer.alloc(32, 7).toString('base64'));
let db, shop, clock, ref, other, n;

beforeEach(() => {
  db = openDb(':memory:', vault);
  clock = Date.UTC(2027, 0, 10, 5); // 12 giờ trưa giờ Việt Nam
  n = 0;
  shop = createShop(db, { vault, now: () => clock });
  for (const id of [ALICE, BOB, WEB, ADMIN]) shop.upsertUser({ id, first_name: `U${id}` });
  ref = shop.admin.createProduct(ADMIN, { name: 'Ebook', category: 'Sách', price: 50_000 }).ref;
  shop.admin.addStock(ADMIN, ref, Array.from({ length: 20 }, (_, i) => `A${i}`).join('\n'));
  other = shop.admin.createProduct(ADMIN, { name: 'Khóa học', category: 'Học', price: 20_000 }).ref;
  shop.admin.addStock(ADMIN, other, 'B1\nB2\nB3');
});

const fund = (user, amount) => {
  const { code } = shop.createTopup(user, amount);
  shop.receiveTransfer({ txId: `t${n++}`, amount, content: code });
};
const buy = (user, { qty = 1, coupon, method = 'wallet', expected, product = ref, price = 50_000 } = {}) => shop.checkout(user, {
  ref: product, qty, method, coupon, expected_amount: expected ?? price * qty, idempotency_key: `k${n++}`,
}, { vietqr: true });
const coupon = (body) => shop.admin.createCoupon(ADMIN, { kind: 'percent', value: 10, ...body });
const code = (c) => (err) => err.code === c;

test('tính tiền giảm: phần trăm, trần, số tiền cố định, không bao giờ dưới 1.000đ', () => {
  assert.equal(discountFor({ kind: 'percent', value: 10, min_order: 0 }, 55_555), 5_555);
  assert.equal(discountFor({ kind: 'percent', value: 50, max_discount: 20_000, min_order: 0 }, 100_000), 20_000);
  assert.equal(discountFor({ kind: 'amount', value: 30_000, min_order: 0 }, 100_000), 30_000);
  assert.equal(discountFor({ kind: 'amount', value: 30_000, min_order: 0 }, 5_000), 4_000);
  assert.equal(discountFor({ kind: 'amount', value: 5_000, min_order: 60_000 }, 50_000), 0);
});

test('mua bằng ví có mã: trừ đúng số tiền sau giảm, đơn ghi lại mã', () => {
  coupon({ code: 'giam10' });
  fund(ALICE, 100_000);
  assert.deepEqual({ ...shop.checkCoupon(ALICE, ' Giam10 ', ref) }, { code: 'GIAM10', kind: 'percent', value: 10, max_discount: null, min_order: 0 });
  const order = buy(ALICE, { qty: 2, coupon: 'giam10', expected: 90_000 });
  assert.equal(order.status, 'paid');
  assert.equal(order.amount, 90_000);
  assert.equal(order.discount, 10_000);
  assert.equal(order.coupon, 'GIAM10');
  assert.equal(shop.wallet(ALICE).balance, 10_000);
});

test('tổng tiền phía khách tính sai thì từ chối và báo số đúng', () => {
  coupon({ code: 'GIAM10' });
  fund(ALICE, 100_000);
  assert.throws(() => buy(ALICE, { coupon: 'GIAM10', expected: 50_000 }), (err) => err.code === 'price_changed' && err.extra.amount === 45_000);
  assert.equal(shop.wallet(ALICE).balance, 100_000);
});

test('chuyển khoản có mã: khách chuyển đúng số tiền sau giảm là đủ', () => {
  shop.admin.createCoupon(ADMIN, { code: 'BOT5K', kind: 'amount', value: 5_000 });
  const order = buy(ALICE, { method: 'vietqr', coupon: 'BOT5K', expected: 45_000 });
  assert.equal(order.status, 'pending');
  shop.receiveTransfer({ txId: 'x', amount: 45_000, content: order.code });
  assert.equal(shop.order(ALICE, order.code).status, 'paid');
});

test('mỗi khách dùng một lần; đơn hủy hoặc hết hạn thì trả lượt', () => {
  coupon({ code: 'MOTLAN' });
  const first = buy(ALICE, { method: 'vietqr', coupon: 'MOTLAN', expected: 45_000 });
  assert.throws(() => shop.checkCoupon(ALICE, 'MOTLAN', ref), code('coupon_used'));
  shop.cancelOrder(ALICE, first.code);
  const second = buy(ALICE, { method: 'vietqr', coupon: 'MOTLAN', expected: 45_000 });
  clock += 16 * 60_000; // quá 15 phút giữ hàng
  assert.equal(shop.checkCoupon(ALICE, 'MOTLAN', ref).code, 'MOTLAN');
  assert.equal(shop.order(ALICE, second.code).status, 'expired');
  fund(ALICE, 100_000);
  buy(ALICE, { coupon: 'MOTLAN', expected: 45_000 });
  assert.throws(() => buy(ALICE, { coupon: 'MOTLAN', expected: 45_000 }), code('coupon_used'));
  // Khách khác vẫn dùng được.
  fund(BOB, 100_000);
  assert.equal(buy(BOB, { coupon: 'MOTLAN', expected: 45_000 }).discount, 5_000);
});

test('giới hạn tổng số lượt, tính cả đơn đang chờ', () => {
  coupon({ code: 'HAILUOT', max_uses: 2, per_user: 0 });
  fund(ALICE, 200_000);
  buy(ALICE, { coupon: 'HAILUOT', expected: 45_000 });
  buy(BOB, { method: 'vietqr', coupon: 'HAILUOT', expected: 45_000 });
  assert.throws(() => buy(ALICE, { coupon: 'HAILUOT', expected: 45_000 }), code('coupon_used_up'));
  assert.deepEqual(shop.admin.coupons().map((c) => [c.code, c.uses, c.pending, c.given]), [['HAILUOT', 1, 1, 5_000]]);
});

test('điều kiện của mã: đơn tối thiểu, sản phẩm, hết hạn, tắt, tài khoản web', () => {
  coupon({ code: 'TU100K', min_order: 100_000 });
  assert.throws(() => buy(ALICE, { method: 'vietqr', coupon: 'TU100K', expected: 45_000 }), (err) => err.code === 'coupon_min_order' && err.extra.min === 100_000);
  assert.equal(buy(ALICE, { method: 'vietqr', qty: 2, coupon: 'TU100K', expected: 90_000 }).amount, 90_000);

  coupon({ code: 'CHIEBOOK', product_ref: ref });
  assert.throws(() => shop.checkCoupon(BOB, 'CHIEBOOK', other), code('coupon_product'));

  coupon({ code: 'NGANHAN', expires_at: clock + DAY });
  clock += DAY;
  assert.throws(() => shop.checkCoupon(BOB, 'NGANHAN', ref), code('coupon_invalid'));

  coupon({ code: 'TAT' });
  shop.admin.setCouponActive(ADMIN, 'tat', false);
  assert.throws(() => shop.checkCoupon(BOB, 'TAT', ref), code('coupon_invalid'));
  shop.admin.setCouponActive(ADMIN, 'tat', true);
  assert.equal(shop.checkCoupon(BOB, 'TAT', ref).code, 'TAT');

  assert.throws(() => shop.checkCoupon(WEB, 'TAT', ref), code('coupon_telegram_only'));
  coupon({ code: 'MOI', telegram_only: false });
  assert.equal(shop.checkCoupon(WEB, 'MOI', ref).code, 'MOI');
  assert.throws(() => shop.checkCoupon(BOB, 'KHONGCO', ref), code('coupon_invalid'));
});

test('tạo mã: kiểm tra dữ liệu, không trùng mã, ghi nhật ký', () => {
  assert.throws(() => coupon({ code: 'a b' }), code('invalid_coupon_code'));
  assert.throws(() => coupon({ code: 'TRAM', value: 100 }), code('invalid_coupon_value'));
  assert.throws(() => shop.admin.createCoupon(ADMIN, { code: 'IT', kind: 'amount', value: 500 }), code('invalid_coupon_code'));
  assert.throws(() => shop.admin.createCoupon(ADMIN, { code: 'ITTIEN', kind: 'amount', value: 500 }), code('invalid_coupon_value'));
  assert.throws(() => coupon({ code: 'QUAKHU', expires_at: clock - 1 }), code('invalid_coupon_expiry'));
  coupon({ code: 'TET2027' });
  assert.throws(() => coupon({ code: 'tet2027' }), code('coupon_exists'));
  assert.equal(shop.admin.overview().log[0].action, 'coupon_create');
});

test('hoàn tiền tối đa bằng số tiền khách đã trả sau giảm', () => {
  coupon({ code: 'GIAM10' });
  fund(ALICE, 100_000);
  const order = buy(ALICE, { coupon: 'GIAM10', expected: 45_000 });
  assert.throws(() => shop.admin.refund(ADMIN, order.code, { amount: 50_000, reason: 'lỗi', refunded: 0 }), code('invalid_refund'));
  shop.admin.refund(ADMIN, order.code, { amount: 45_000, reason: 'lỗi', refunded: 0 });
  assert.equal(shop.wallet(ALICE).balance, 100_000);
});

test('cùng một lần bấm mua mà đổi mã thì báo xung đột, không tạo đơn thứ hai', () => {
  coupon({ code: 'GIAM10', per_user: 0 });
  fund(ALICE, 200_000);
  const body = { ref, qty: 1, method: 'wallet', coupon: 'GIAM10', expected_amount: 45_000, idempotency_key: 'same' };
  const first = shop.checkout(ALICE, body, { vietqr: true });
  assert.equal(shop.checkout(ALICE, body, { vietqr: true }).code, first.code);
  assert.throws(() => shop.checkout(ALICE, { ...body, coupon: undefined, expected_amount: 50_000 }, { vietqr: true }), code('idempotency_conflict'));
});

test('thống kê: chia theo ngày giờ Việt Nam, trừ phần hoàn, so với kỳ trước', () => {
  coupon({ code: 'GIAM10', per_user: 0 });
  fund(ALICE, 1_000_000);
  clock -= 10 * DAY; // kỳ trước (30 ngày trước đó)
  clock -= 30 * DAY;
  buy(ALICE);
  clock += 30 * DAY;
  buy(ALICE, { qty: 2 });
  clock += 10 * DAY;
  // 23 giờ 30 giờ Việt Nam hôm qua vẫn tính cho hôm qua.
  clock = Date.UTC(2027, 0, 9, 16, 30);
  buy(ALICE, { coupon: 'GIAM10', expected: 45_000 });
  clock = Date.UTC(2027, 0, 10, 5);
  const o = buy(ALICE, { product: other, price: 20_000 });
  shop.admin.refund(ADMIN, o.code, { amount: 5_000, reason: 'lỗi', refunded: 0 });

  const s = shop.admin.stats(30);
  assert.equal(s.series.length, 30);
  assert.deepEqual(s.series.at(-1), { date: '2027-01-10', orders: 1, revenue: 15_000, discount: 0 });
  assert.deepEqual(s.series.at(-2), { date: '2027-01-09', orders: 1, revenue: 45_000, discount: 5_000 });
  assert.deepEqual(s.series.at(-11), { date: '2026-12-31', orders: 1, revenue: 100_000, discount: 0 });
  assert.deepEqual({ ...s.totals }, { orders: 3, units: 4, revenue: 160_000, refunded: 5_000, discount: 5_000 });
  assert.equal(s.previous.revenue, 50_000);
  assert.deepEqual(s.products.map((p) => [p.name, p.units, p.revenue]), [['Ebook', 3, 145_000], ['Khóa học', 1, 15_000]]);
  assert.deepEqual(s.coupons.map((c) => ({ ...c })), [{ code: 'GIAM10', orders: 1, discount: 5_000, revenue: 45_000 }]);
  assert.equal(shop.admin.stats(12345).days, 30);
  assert.equal(shop.admin.stats(7).series.length, 7);
});

test('quản trị chỉnh số dư: ghi sổ cái, báo khách, từ chối khi số dư vừa đổi', () => {
  const events = [];
  const s = createShop(db, { vault, now: () => clock, onEvent: (type, data) => events.push({ type, ...data }) });
  fund(ALICE, 30_000);
  assert.throws(() => s.admin.adjustBalance(ADMIN, ALICE, { balance: 50_000, current: 30_000, reason: '  ' }), code('invalid_reason'));
  assert.throws(() => s.admin.adjustBalance(ADMIN, ALICE, { balance: 50_000, current: 10_000, reason: 'bù lỗi' }), (err) => err.code === 'balance_changed' && err.extra.balance === 30_000);
  assert.throws(() => s.admin.adjustBalance(ADMIN, ALICE, { balance: 30_000, current: 30_000, reason: 'bù lỗi' }), code('balance_same'));
  assert.throws(() => s.admin.adjustBalance(ADMIN, ALICE, { balance: -1, current: 30_000, reason: 'bù lỗi' }), code('invalid_balance'));

  assert.deepEqual(s.admin.adjustBalance(ADMIN, ALICE, { balance: 50_000, current: 30_000, reason: 'Bù key lỗi' }), { id: ALICE, balance: 50_000, delta: 20_000, notified: true });
  assert.deepEqual({ ...s.wallet(ALICE).history[0] }, { ...s.wallet(ALICE).history[0], delta: 20_000, balance_after: 50_000, reason: 'adjust', ref: 'Bù key lỗi' });
  assert.deepEqual(events.at(-1), { type: 'balance_adjusted', adminId: ADMIN, userId: ALICE, before: 30_000, balance: 50_000, delta: 20_000, reason: 'Bù key lỗi' });
  assert.equal(s.admin.adjustBalance(ADMIN, ALICE, { balance: 0, current: 50_000, reason: 'Trừ nhầm' }).delta, -50_000);
  assert.equal(s.wallet(ALICE).balance, 0);
  assert.equal(s.admin.overview().log[0].action, 'balance_adjust');
  assert.equal(s.admin.adjustBalance(ADMIN, WEB, { balance: 10_000, current: 0, reason: 'Tặng' }).notified, false);
});
