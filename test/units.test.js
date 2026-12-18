import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { createApp } from '../server/app.js';
import { openDb } from '../server/db.js';
import { createShop } from '../server/shop.js';
import { parsePrice, parseUnitLine, parseUnitLines } from '../server/unitline.js';
import { createVault } from '../server/vault.js';

const ALICE = 10;
const BOB = 11;
const BOSS = 20;
const vault = createVault(Buffer.alloc(32, 7).toString('base64'));
const servers = [];
after(() => servers.forEach((s) => s.close()));
let db, shop, ref, n;

const LINES = `u1|p1|2021|50000
u2|p2|2022|70.000
u3|p3|2022|120k
u4|p4|Hà Nội|50000`;
const product = { name: 'Acc', category: 'TikTok', price: 5000, by_unit: true };

beforeEach(() => {
  db = openDb(':memory:', vault);
  n = 0;
  shop = createShop(db, { vault });
  for (const id of [ALICE, BOB, BOSS]) shop.upsertUser({ id, first_name: 'K' });
  ref = shop.admin.createProduct(BOSS, product).ref;
  shop.admin.addStock(BOSS, ref, LINES);
});
const code = (c) => (err) => err.code === c;
const fund = (user, amount) => shop.receiveTransfer({ txId: `t${n++}`, amount, content: shop.createTopup(user, amount).code });
const labels = (query) => shop.units(ref, query).units.map((u) => u.label);
const find = (label) => shop.units(ref, { label }).units;
const buy = (user, units, amount, method = 'wallet') => shop.checkout(user, {
  ref, units: units.map((u) => u.ref ?? u), method, expected_amount: amount ?? units.reduce((s, u) => s + u.price, 0), idempotency_key: `k${n++}`,
}, { vietqr: true });

test('đọc giá viết theo nhiều kiểu', () => {
  const good = { 50000: 50000, '50.000': 50000, '50,000đ': 50000, '1.250.000 VND': 1250000, '50k': 50000, '1.5K': 1500, '12,5k': 12500, ' 70000 ': 70000 };
  for (const [text, price] of Object.entries(good)) assert.equal(parsePrice(text), price, text);
  for (const bad of ['', 'abc', '-5000', '50.00', '1e9', '50k k', '5.0000', '٥٠٠٠']) assert.equal(parsePrice(bad), null, bad);
});

test('đọc dòng hàng: áp chót là thông tin tìm kiếm, cuối là giá', () => {
  assert.deepEqual(parseUnitLine('a|b|333|50000'), { content: 'a|b|333', label: '333', price: 50000 });
  assert.deepEqual(parseUnitLine(' a | b | mail | 2fa | 333 | 50k '), { content: 'a|b|mail|2fa|333', label: '333', price: 50000 });
  const errors = { 'a|b': 'fields', '|x|1|5000': 'fields', 'a||5000': 'label', [`a|${'x'.repeat(61)}|5000`]: 'label_long', 'a|b|c': 'price', 'a|b|444': 'price_range', 'a|b|9999999999': 'price_range' };
  for (const [line, error] of Object.entries(errors)) assert.equal(parseUnitLine(line).error, error, line);
  assert.deepEqual(parseUnitLines('a|1|5000\r\n\r\nsai\r\nb|2|5000').errors, [{ line: 3, error: 'fields' }]);
});

test('sai một dòng thì không nhập dòng nào', () => {
  assert.throws(() => shop.admin.addStock(BOSS, ref, 'a|b|1|5000\na|b|1|xx'), (e) => e.code === 'bad_lines' && e.extra.count === 1 && e.extra.lines[0].line === 2);
  assert.equal(shop.units(ref).found, 4);
});

test('khách tìm không dấu, lọc theo thông tin và giá, sắp xếp', () => {
  assert.deepEqual(labels({ q: 'ha noi' }), ['Hà Nội']);
  assert.deepEqual(labels({ q: '202' }), ['2021', '2022', '2022']);
  assert.deepEqual(labels({ label: '2022' }), ['2022', '2022']);
  assert.deepEqual(shop.units(ref, { from: '60000', to: '100000' }).units.map((u) => u.price), [70000]);
  assert.deepEqual(shop.units(ref, { sort: 'expensive' }).units.map((u) => u.price), [120000, 70000, 50000, 50000]);
  assert.deepEqual(shop.units(ref).facets.map((f) => [f.label, f.count]), [['2021', 1], ['2022', 2], ['Hà Nội', 1]]);
  const [p] = shop.products();
  assert.deepEqual([p.by_unit, p.price, p.price_to, p.stock], [true, 50000, 120000, 4]);
  // Ký tự đặc biệt của SQL chỉ là chữ thường, tham số lạ không gây lỗi.
  for (const q of ['%', '_', "' OR 1=1 --"]) assert.equal(shop.units(ref, { q }).found, 0, q);
  assert.equal(shop.units(ref, { q: ['a'], label: { x: 1 }, from: 'abc', to: '-1', sort: 'constructor', page: '999' }).found, 4);
});

test('trang công khai không lộ nội dung hàng', () => {
  const all = JSON.stringify([shop.units(ref), shop.products()]);
  for (const secret of ['u1', 'p1', 'u3']) assert.ok(!all.includes(secret), secret);
  assert.deepEqual(Object.keys(shop.units(ref).units[0]).sort(), ['label', 'price', 'ref']);
});

test('mua đúng món đã chọn, đúng giá từng món', () => {
  fund(ALICE, 200_000);
  const [cheap, dear] = find('2022');
  const [other] = find('2021');
  const order = buy(ALICE, [dear, other]);
  assert.equal(order.amount, 170_000);
  assert.deepEqual(order.items, ['u1|p1|2021', 'u3|p3|2022']);
  assert.deepEqual(order.picks.map((p) => p.price).sort((a, b) => a - b), [50_000, 120_000]);
  assert.equal(shop.wallet(ALICE).balance, 30_000);
  assert.deepEqual(find('2022').map((u) => u.ref), [cheap.ref]);
});

test('không mua được món đã có người mua, và được báo món nào còn', () => {
  fund(ALICE, 100_000);
  fund(BOB, 500_000);
  const [a, b] = find('2022');
  buy(ALICE, [a]);
  assert.throws(() => buy(BOB, [a, b]), (e) => e.code === 'unit_taken' && e.extra.units.length === 1 && e.extra.units[0].ref === b.ref);
  assert.equal(shop.wallet(BOB).balance, 500_000);
});

test('sửa giá gửi lên, trộn sản phẩm, gửi mã lạ đều không được', () => {
  fund(ALICE, 500_000);
  const [a] = find('2021');
  assert.throws(() => buy(ALICE, [a], 1000), code('price_changed'));
  assert.throws(() => buy(ALICE, [a, a], 100_000), code('price_changed')); // trùng món chỉ tính một lần
  assert.throws(() => buy(ALICE, ['khong-co'], 0), code('unit_taken'));
  assert.throws(() => buy(ALICE, [], 0), code('invalid_qty'));
  const other = shop.admin.createProduct(BOSS, { ...product, name: 'Khác' }).ref;
  shop.admin.addStock(BOSS, other, 'x|y|1|1000');
  const [foreign] = shop.units(other).units;
  assert.throws(() => buy(ALICE, [foreign]), code('unit_taken'));
  // Không chọn món thì không được mua theo giá chung.
  const plain = { ref, qty: 1, method: 'wallet', expected_amount: 5000, idempotency_key: 'x' };
  assert.throws(() => shop.checkout(ALICE, plain, { vietqr: true }), code('product_changed'));
  const normal = shop.admin.createProduct(BOSS, { name: 'Thường', category: 'X', price: 1000 }).ref;
  shop.admin.addStock(BOSS, normal, 'a|b|c|5000');
  assert.throws(() => shop.checkout(ALICE, { ...plain, ref: normal, units: [a.ref] }, { vietqr: true }), code('product_changed'));
  assert.throws(() => shop.units(normal), code('not_found'));
  assert.equal(shop.wallet(ALICE).balance, 500_000);
});

test('đơn VietQR giữ đúng món, hủy thì trả lại, tối đa 5 món', () => {
  const [a] = find('2021');
  const order = buy(ALICE, [a], undefined, 'vietqr');
  assert.deepEqual([order.items, order.picks.map((p) => ({ ...p }))], [[], [{ label: '2021', price: 50_000 }]]); // chưa trả tiền thì chưa thấy hàng
  assert.equal(find('2021').length, 0);
  shop.cancelOrder(ALICE, order.code);
  assert.equal(find('2021')[0].ref, a.ref);
  shop.admin.addStock(BOSS, ref, 'a|1|1000\nb|1|1000\nc|1|1000');
  assert.throws(() => buy(ALICE, shop.units(ref).units.slice(0, 6), undefined, 'vietqr'), code('hold_limit'));
});

test('quản trị: sửa cả dòng, đổi giá hàng loạt, không đụng món đã bán', () => {
  fund(ALICE, 50_000);
  buy(ALICE, find('2021'));
  const list = shop.admin.listStock(BOSS, ref);
  assert.deepEqual([list.length, list.at(-1).label, list.at(-1).price, list.at(-1).content], [3, '2022', 70_000, 'u2|p2|2022']);
  const [sold] = shop.admin.listStock(BOSS, ref, true);
  assert.deepEqual(shop.admin.priceStock(BOSS, ref, { ids: [...list.map((u) => u.id), sold.id], price: 99_000 }), { changed: 3, skipped: 1 });
  assert.ok(shop.units(ref).units.every((u) => u.price === 99_000));
  shop.admin.updateStock(BOSS, ref, list[0].id, 'moi|mk|Đà Nẵng|30k');
  assert.deepEqual(shop.units(ref, { q: 'da nang' }).units.map((u) => u.price), [30_000]);
  assert.throws(() => shop.admin.updateStock(BOSS, ref, list[0].id, 'thieu gia'), code('bad_lines'));
  assert.throws(() => shop.admin.priceStock(BOSS, ref, { ids: [list[0].id], price: 10 }), code('invalid_price'));
});

test('bật tắt kiểu bán không làm bán nhầm giá', () => {
  // Đang có món giá riêng thì không tắt được, kể cả khi món đó đang giữ cho một đơn.
  assert.throws(() => shop.admin.updateProduct(BOSS, ref, { ...product, by_unit: false }), code('by_unit_in_use'));
  const rest = shop.admin.listStock(BOSS, ref);
  const held = buy(ALICE, find('2021'), undefined, 'vietqr');
  shop.admin.deleteStock(BOSS, ref, rest.map((u) => u.id));
  assert.throws(() => shop.admin.updateProduct(BOSS, ref, { ...product, by_unit: false }), code('by_unit_in_use'));
  shop.receiveTransfer({ txId: 'z', amount: 50_000, content: held.code });
  shop.admin.updateProduct(BOSS, ref, { ...product, by_unit: false });
  assert.equal(shop.products()[0].by_unit, false);

  // Sản phẩm cũ chuyển sang: hàng sẵn có bán theo giá chung và không tự công khai nội dung.
  const old = shop.admin.createProduct(BOSS, { name: 'Cũ', category: 'X', price: 5000 }).ref;
  shop.admin.addStock(BOSS, old, 'tk|mk|bimat|99999');
  shop.admin.updateProduct(BOSS, old, { ...product, name: 'Cũ' });
  const [unit] = shop.units(old).units;
  assert.deepEqual([unit.label, unit.price], [null, 5000]);
});

test('nhập 20.000 dòng và tìm trong đó', () => {
  const big = shop.admin.createProduct(BOSS, { ...product, name: 'Lớn' }).ref;
  const lines = Array.from({ length: 20_000 }, (_, i) => `user${i}|matkhau${i}|${i}|${1000 + (i % 50) * 1000}`).join('\n');
  let t = performance.now();
  assert.deepEqual(shop.admin.addStock(BOSS, big, lines), { added: 20_000 });
  const added = performance.now() - t;
  t = performance.now();
  assert.ok(shop.units(big, { q: '1999' }).found > 0);
  const searched = performance.now() - t;
  console.log(`# nhập ${Math.round(added)}ms, tìm ${Math.round(searched)}ms`);
  assert.deepEqual(shop.units(big).facets, []);
});

test('HTTP: tìm món công khai, đổi giá thì chỉ quản trị', async () => {
  const config = { shopName: 'T', publicUrl: 'http://x', botToken: '', adminIds: new Set([BOSS]), trustProxy: 'loopback' };
  const server = createApp({ shop, config }).listen(0, '127.0.0.1');
  servers.push(server);
  await new Promise((r) => server.once('listening', r));
  const url = `http://127.0.0.1:${server.address().port}/api`;
  const cookie = (id) => ({ Cookie: `sid=${shop.issueToken('session', id)}`, 'Content-Type': 'application/json' });
  const open = await (await fetch(`${url}/products/${ref}/units?q=2022&sort=expensive`)).json();
  assert.deepEqual([open.found, open.units[0].price], [2, 120_000]);
  const price = (headers) => fetch(`${url}/admin/products/${ref}/stock/price`, { method: 'POST', headers, body: JSON.stringify({ ids: [1], price: 2000 }) });
  assert.equal((await price(cookie(ALICE))).status, 403);
  assert.equal((await price(cookie(BOSS))).status, 200);
});
