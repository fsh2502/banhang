import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, test } from 'node:test';
import { createApp } from '../server/app.js';
import { createBackups, restoreBackup } from '../server/backup.js';
import { loadConfig } from '../server/config.js';
import { openDb } from '../server/db.js';
import { createLimiter, ipKey } from '../server/limiter.js';
import { createShop } from '../server/shop.js';
import { createBot, verifyInitData } from '../server/telegram.js';
import { createVault } from '../server/vault.js';
import { crc16, vietQrPayload } from '../server/vietqr.js';

const ALICE = 10;
const BOB = 20;
const DAY = 86_400_000;
const KEY = Buffer.alloc(32, 7).toString('base64');
const vault = createVault(KEY);
let db, shop, clock, events, ref, n;

beforeEach(() => {
  db = openDb(':memory:', vault);
  clock = 1_800_000_000_000;
  events = [];
  n = 0;
  shop = createShop(db, { vault, now: () => clock, onEvent: (type, data) => events.push({ type, ...data }) });
  shop.upsertUser({ id: ALICE, first_name: 'Alice' });
  shop.upsertUser({ id: BOB, first_name: 'Bob' });
  ref = shop.admin.createProduct(BOB, { name: 'Ebook', category: 'Sách', price: 50_000 }).ref;
  shop.admin.addStock(BOB, ref, 'A1\nA2\n\nA3');
});

const buy = (user, method, extra = {}) => shop.checkout(user, {
  ref, qty: 1, method, expected_amount: 50_000 * (extra.qty ?? 1), idempotency_key: `k${n++}`, ...extra,
}, { vietqr: true });
const pay = (content, amount, txId = `t${n++}`) => shop.receiveTransfer({ txId, amount, content });
const fund = (user, amount) => pay(shop.createTopup(user, amount).code, amount);
const balance = (user) => shop.wallet(user).balance;
const stock = () => shop.products()[0].stock;
const code = (c) => (err) => err.code === c;

test('mua bằng ví: trừ tiền, giao đúng hàng, ghi sổ cái', () => {
  fund(ALICE, 120_000);
  const order = buy(ALICE, 'wallet', { qty: 2 });
  assert.equal(order.status, 'paid');
  assert.deepEqual(order.items, ['A1', 'A2']);
  assert.equal(balance(ALICE), 20_000);
  assert.equal(stock(), 1);
  assert.deepEqual(shop.wallet(ALICE).history.map((h) => h.delta), [-100_000, 120_000]);
});

test('không đủ tiền thì không đổi gì', () => {
  fund(ALICE, 10_000);
  assert.throws(() => buy(ALICE, 'wallet'), code('insufficient_balance'));
  assert.equal(balance(ALICE), 10_000);
  assert.equal(stock(), 3);
  assert.equal(shop.orders(ALICE).length, 0);
});

test('gửi lại cùng khóa không mua hai lần', () => {
  fund(ALICE, 200_000);
  const a = buy(ALICE, 'wallet', { idempotency_key: 'same' });
  const b = buy(ALICE, 'wallet', { idempotency_key: 'same' });
  assert.equal(a.code, b.code);
  assert.equal(balance(ALICE), 150_000);
  assert.throws(() => buy(ALICE, 'wallet', { idempotency_key: 'same', qty: 2 }), code('idempotency_conflict'));
});

test('giá đổi, hết hàng và số lượng sai đều bị từ chối', () => {
  fund(ALICE, 500_000);
  assert.throws(() => buy(ALICE, 'wallet', { expected_amount: 1 }), code('price_changed'));
  assert.throws(() => buy(ALICE, 'wallet', { qty: 4 }), code('out_of_stock'));
  for (const qty of [0, -1, 1.5, '1', null]) {
    assert.throws(() => buy(ALICE, 'wallet', { qty }), code('invalid_qty'));
  }
  assert.equal(balance(ALICE), 500_000);
});

test('VietQR: giữ hàng, ẩn nội dung cho tới khi tiền về', () => {
  const order = buy(ALICE, 'vietqr');
  assert.equal(order.status, 'pending');
  assert.deepEqual(order.items, []);
  assert.equal(stock(), 2);
  assert.throws(() => buy(ALICE, 'vietqr'), code('pending_payment'));

  // Ngân hàng hay chèn chữ dính liền và đổi sang chữ thường.
  assert.equal(pay(`mbvcb.123.${order.code.toLowerCase()}ft99`, 50_000).outcome, 'order_paid');
  assert.deepEqual(shop.order(ALICE, order.code).items, ['A1']);
  assert.ok(events.some((e) => e.type === 'order_paid' && e.code === order.code));
});

test('một giao dịch ngân hàng chỉ được tính một lần', () => {
  const { code: topup } = shop.createTopup(ALICE, 100_000);
  pay(topup, 100_000, 'bank-1');
  assert.equal(pay(topup, 100_000, 'bank-1').duplicate, true);
  assert.equal(balance(ALICE), 100_000);
});

test('chuyển thiếu vào ví, chuyển thừa hoàn phần dư vào ví', () => {
  const order = buy(ALICE, 'vietqr');
  pay(order.code, 30_000);
  assert.equal(shop.order(ALICE, order.code).status, 'pending');
  assert.equal(balance(ALICE), 30_000);
  pay(order.code, 70_000);
  assert.equal(shop.order(ALICE, order.code).status, 'paid');
  assert.equal(balance(ALICE), 50_000);
});

test('đơn hết hạn trả hàng về kho; tiền đến muộn vào ví', () => {
  const order = buy(ALICE, 'vietqr');
  clock += 16 * 60_000;
  assert.equal(shop.order(ALICE, order.code).status, 'expired');
  assert.equal(stock(), 3);
  assert.equal(pay(order.code, 50_000).outcome, 'wallet_credited');
  assert.equal(balance(ALICE), 50_000);
});

test('hủy đơn chờ; không hủy được đơn đã trả tiền', () => {
  const order = buy(ALICE, 'vietqr');
  assert.equal(shop.cancelOrder(ALICE, order.code).status, 'cancelled');
  assert.equal(stock(), 3);
  fund(ALICE, 50_000);
  const paid = buy(ALICE, 'wallet');
  assert.throws(() => shop.cancelOrder(ALICE, paid.code), code('not_cancellable'));
});

test('khách khác không xem hay đụng được vào đơn', () => {
  fund(ALICE, 50_000);
  const order = buy(ALICE, 'wallet');
  assert.throws(() => shop.order(BOB, order.code), code('not_found'));
  assert.throws(() => shop.claimWarranty(BOB, order.code, 'x'), code('not_found'));
});

test('bảo hành: gửi, trả lời, gửi lại', () => {
  fund(ALICE, 50_000);
  const order = buy(ALICE, 'wallet');
  shop.claimWarranty(ALICE, order.code, 'File lỗi');
  assert.throws(() => shop.claimWarranty(ALICE, order.code, 'x'), code('warranty_open'));
  shop.admin.resolveWarranty(BOB, order.code, 'Đã gửi lại');
  assert.equal(shop.order(ALICE, order.code).warranty_reply, 'Đã gửi lại');
  assert.equal(shop.claimWarranty(ALICE, order.code, 'Vẫn lỗi').warranty_status, 'open');
});

test('tiền không rõ mã được lưu lại và báo quản trị', () => {
  assert.equal(pay('chuyen tien', 50_000).outcome, 'unmatched');
  assert.equal(shop.admin.overview().transfers.length, 1);
  assert.ok(events.some((e) => e.type === 'transfer_unmatched'));
});

test('link đăng nhập dùng một lần và có hạn', () => {
  const token = shop.issueToken('login', ALICE);
  assert.equal(shop.sessionUser(token), undefined);
  assert.equal(shop.useLoginToken(token), ALICE);
  assert.throws(() => shop.useLoginToken(token), code('login_link_invalid'));
  const late = shop.issueToken('login', ALICE);
  clock += 6 * 60_000;
  assert.throws(() => shop.useLoginToken(late), code('login_link_invalid'));
});

const BOT_TOKEN = '123:test';
function sign(fields) {
  const check = Object.entries(fields).map(([k, v]) => `${k}=${v}`).sort().join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(BOT_TOKEN).digest();
  return new URLSearchParams({ ...fields, hash: createHmac('sha256', secret).update(check).digest('hex') }).toString();
}
const initData = (id, at = Date.now()) =>
  sign({ auth_date: String(Math.floor(at / 1000)), query_id: 'q', user: JSON.stringify({ id, first_name: 'Tên có dấu' }) });

test('initData: nhận chữ ký đúng, từ chối sửa đổi và dữ liệu cũ', () => {
  assert.equal(verifyInitData(initData(ALICE), BOT_TOKEN).id, ALICE);
  assert.equal(verifyInitData(initData(ALICE).replace('%22id%22%3A10', '%22id%22%3A20'), BOT_TOKEN), null);
  assert.equal(verifyInitData(initData(ALICE), 'khac'), null);
  assert.equal(verifyInitData(initData(ALICE, Date.now() - 25 * 3600_000), BOT_TOKEN), null);
  assert.equal(verifyInitData('hash=zz', BOT_TOKEN), null);
});

test('VietQR: CRC và cấu trúc', () => {
  assert.equal(crc16('123456789'), '29B1'); // giá trị kiểm tra chuẩn của CRC-16/CCITT-FALSE
  const payload = vietQrPayload({ bin: '970436', account: '0123456789', amount: 50_000, memo: 'DHABCDEFGH' });
  assert.ok(payload.startsWith('00020101021238540010A00000072701240006970436011001234567890208QRIBFTTA'));
  assert.ok(payload.includes('5303704540550000' + '5802VN' + '62140810DHABCDEFGH' + '6304'));
});

// ---- Hoàn tiền, báo hết hàng, chính sách, sao lưu ----
test('hoàn tiền: một phần rồi phần còn lại, không vượt quá giá đơn', () => {
  fund(ALICE, 50_000);
  const { code: dh } = buy(ALICE, 'wallet');
  const refund = (amount, refunded, reason = 'Hàng lỗi') => shop.admin.refund(BOB, dh, { amount, refunded, reason });
  shop.claimWarranty(ALICE, dh, 'lỗi');
  refund(20_000, 0);
  assert.equal(balance(ALICE), 20_000);
  const order = shop.order(ALICE, dh);
  assert.deepEqual([order.refunded, order.warranty_status], [20_000, 'resolved']);
  assert.match(order.warranty_reply, /20\.000đ.*Hàng lỗi/);
  assert.throws(() => refund(20_000, 0), code('refund_changed')); // bấm đúp
  assert.throws(() => refund(30_001, 20_000), code('invalid_refund'));
  for (const bad of [0, -5, 1.5, '10']) assert.throws(() => refund(bad, 20_000), code('invalid_refund'));
  assert.throws(() => refund(1, 20_000, ' '), code('invalid_reason'));
  refund(30_000, 20_000);
  assert.equal(balance(ALICE), 50_000);
  assert.throws(() => shop.claimWarranty(ALICE, dh, 'x'), code('not_claimable'));
  const { revenue, log } = shop.admin.overview();
  assert.deepEqual([revenue.total, revenue.refunded], [0, 50_000]);
  assert.equal(log.filter((l) => l.action === 'refund').length, 2);
});

test('không hoàn tiền cho đơn chưa trả', () => {
  const order = buy(ALICE, 'vietqr');
  assert.throws(() => shop.admin.refund(BOB, order.code, { amount: 1, refunded: 0, reason: 'x' }), code('not_found'));
  assert.equal(balance(ALICE), 0);
});

test('báo sắp hết hàng đúng một lần khi qua ngưỡng, và khi bán hết', () => {
  const low = () => events.filter((e) => e.type === 'stock_low').map((e) => e.left);
  shop.admin.addStock(BOB, ref, 'A4\nA5'); // kho 5, ngưỡng 3
  fund(ALICE, 500_000);
  shop.cancelOrder(ALICE, buy(ALICE, 'vietqr', { qty: 5 }).code); // đơn bị bỏ không gây báo
  buy(ALICE, 'wallet');
  assert.deepEqual(low(), []);
  pay(buy(ALICE, 'vietqr').code, 50_000);
  assert.deepEqual(low(), [3]);
  buy(ALICE, 'wallet');
  assert.deepEqual(low(), [3]);
  buy(ALICE, 'wallet', { qty: 2 });
  assert.deepEqual(low(), [3, 0]);
});

test('ngưỡng 0 thì không báo', () => {
  shop.admin.updateProduct(BOB, ref, { name: 'Ebook', category: 'Sách', price: 50_000, low_stock: 0 });
  fund(ALICE, 150_000);
  buy(ALICE, 'wallet', { qty: 3 });
  assert.equal(events.some((e) => e.type === 'stock_low'), false);
});

test('chính sách và liên hệ', () => {
  assert.equal(shop.info().policy, '');
  shop.admin.saveInfo(BOB, { telegram: '@ho_tro', contact: '8h–22h', policy: 'Bảo hành 7 ngày' });
  const info = shop.info();
  assert.deepEqual([info.telegram, info.contact, info.policy, info.retention_days], ['ho_tro', '8h–22h', 'Bảo hành 7 ngày', 30]);
  assert.throws(() => shop.admin.saveInfo(BOB, { telegram: 'a/../b?x' }), code('invalid_telegram'));
});

test('sao lưu: mỗi 6 giờ một bản theo giờ Việt Nam, mã hóa, giữ đúng số ngày, khôi phục được', () => {
  const dir = mkdtempSync(join(tmpdir(), 'shop-'));
  const vn = (d, h) => new Date(Date.UTC(2026, 0, d, h - 7)); // h giờ ngày d, giờ Việt Nam
  try {
    fund(ALICE, 70_000);
    // Bản theo ngày của phiên bản cũ vẫn được nhận ra và xếp trước các bản có giờ cùng ngày.
    writeFileSync(join(dir, 'shop-2026-01-30.db.enc'), 'ban cu');
    let at = vn(30, 5);
    const backups = createBackups({ db, vault, dir, keep: 1, now: () => at });
    assert.equal(backups.last(), '30/01/2026');
    assert.equal(backups.run(), 'shop-2026-01-30-00h.db.enc');
    assert.equal(backups.run(), null, 'cùng khung giờ thì không tạo thêm');
    at = vn(30, 6);
    assert.equal(backups.run(), 'shop-2026-01-30-06h.db.enc');
    assert.equal(backups.last(), '06:00 30/01/2026');
    // 23 giờ đêm giờ Việt Nam là 16 giờ UTC: vẫn thuộc ngày 30, khung 18 giờ.
    at = vn(30, 23);
    assert.equal(backups.run(), 'shop-2026-01-30-18h.db.enc');
    writeFileSync(join(dir, 'anh-cua-toi.txt'), 'x');
    for (const h of [0, 7, 13, 19]) { at = vn(31, h); backups.run(); }
    assert.equal(backups.latest().id, '2026-01-31-18h');
    // keep = 1 ngày = 4 bản mới nhất. Chỉ xóa bản sao lưu cũ, không đụng file khác, không để lại file tạm.
    assert.deepEqual(readdirSync(dir).sort(), ['anh-cua-toi.txt', 'shop-2026-01-31-00h.db.enc', 'shop-2026-01-31-06h.db.enc',
      'shop-2026-01-31-12h.db.enc', 'shop-2026-01-31-18h.db.enc']);

    const file = join(dir, 'shop-2026-01-31-18h.db.enc');
    assert.ok(!readFileSync(file).includes('SQLite format'));
    const output = join(dir, 'out.db');
    const wrong = createVault(Buffer.alloc(32, 8).toString('base64'));
    assert.throws(() => restoreBackup({ vault: wrong, file, output }), /DATA_KEY/);
    restoreBackup({ vault, file, output });
    const db2 = openDb(output, vault);
    const copy = createShop(db2, { vault });
    assert.equal(copy.wallet(ALICE).balance, 70_000);
    db2.close();
    assert.throws(() => restoreBackup({ vault, file, output }), { code: 'EEXIST' });
    assert.equal(createBackups({ db, vault, dir: join(dir, 'tat'), keep: 0 }).run(), null);
    // Sao lưu mỗi 12 giờ thì chỉ có khung 00h và 12h.
    const half = createBackups({ db, vault, dir: join(dir, 'nua-ngay'), keep: 1, everyHours: 12, now: () => vn(31, 19) });
    assert.equal(half.run(), 'shop-2026-01-31-12h.db.enc');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- Quản lý kho ----
test('kho: xem, sửa, xóa hàng chưa bán; hàng đã bán và đang giữ thì không đụng tới', () => {
  const list = (sold) => shop.admin.listStock(BOB, ref, sold);
  fund(ALICE, 50_000);
  const paid = buy(ALICE, 'wallet'); // A1
  const held = buy(ALICE, 'vietqr'); // A2
  assert.deepEqual(list().map((u) => [u.content, u.order_code]), [['A3', null], ['A2', held.code]]);
  const [soldUnit] = list(true);
  assert.deepEqual([soldUnit.content, soldUnit.order_code], ['A1', paid.code]);

  const [a3, a2] = list();
  shop.admin.updateStock(BOB, ref, String(a3.id), ' A3 mới ');
  assert.equal(list()[0].content, 'A3 mới');
  assert.ok(!db.prepare('SELECT content FROM stock WHERE id = ?').get(a3.id).content.includes('A3'));
  for (const id of [a2.id, soldUnit.id]) assert.throws(() => shop.admin.updateStock(BOB, ref, id, 'x'), code('stock_taken'));
  assert.throws(() => shop.admin.updateStock(BOB, ref, a3.id, '  '), code('invalid_stock'));
  assert.throws(() => shop.admin.updateStock(BOB, ref, 'x', 'y'), code('not_found'));

  // Không sửa hay xóa được hàng của sản phẩm khác.
  const other = shop.admin.createProduct(BOB, { name: 'Khác', category: 'X', price: 1000 }).ref;
  assert.throws(() => shop.admin.updateStock(BOB, other, a3.id, 'x'), code('not_found'));
  assert.deepEqual(shop.admin.deleteStock(BOB, other, [a3.id]), { deleted: 0, skipped: 1 });

  assert.deepEqual(shop.admin.deleteStock(BOB, ref, [a3.id, a3.id, a2.id, soldUnit.id]), { deleted: 1, skipped: 2 });
  assert.equal(stock(), 0);
  assert.deepEqual(shop.order(ALICE, paid.code).items, ['A1']);
  pay(held.code, 50_000);
  assert.deepEqual(shop.order(ALICE, held.code).items, ['A2']);
  for (const bad of [undefined, [], ['1'], 'all']) assert.throws(() => shop.admin.deleteStock(BOB, ref, bad), code('invalid_stock'));

  // Nhật ký có đủ thao tác, xem nhiều lần chỉ ghi một dòng, không lộ nội dung.
  const { log } = shop.admin.overview();
  assert.equal(log.filter((l) => l.action === 'stock_view').length, 1);
  assert.ok(log.some((l) => l.action === 'stock_update') && log.some((l) => l.action === 'stock_delete'));
  assert.ok(!JSON.stringify(log).includes('A3'));
});

test('xóa sản phẩm: chờ đơn treo, xóa hàng chưa bán, giữ đơn cũ', () => {
  fund(ALICE, 50_000);
  const paid = buy(ALICE, 'wallet');
  buy(ALICE, 'vietqr');
  assert.throws(() => shop.admin.deleteProduct(BOB, ref), code('product_pending'));
  clock += 16 * 60_000;
  assert.deepEqual(shop.admin.deleteProduct(BOB, ref), { deleted: 2 });
  assert.equal(shop.products().length, 0);
  assert.equal(shop.admin.overview().products.length, 0);
  assert.deepEqual(shop.order(ALICE, paid.code).items, ['A1']);
  shop.claimWarranty(ALICE, paid.code, 'lỗi');
  assert.throws(() => buy(ALICE, 'wallet'), code('not_found'));
  for (const act of [() => shop.admin.deleteProduct(BOB, ref), () => shop.admin.addStock(BOB, ref, 'x'), () => shop.admin.listStock(BOB, ref),
    () => shop.admin.updateProduct(BOB, ref, { name: 'E', category: 'S', price: 1000, active: true })]) assert.throws(act, code('not_found'));
});

// ---- Bot ----
function fakeBot(options = {}) {
  const sent = [];
  const bot = createBot({
    token: 't', publicUrl: 'https://shop.vn', shopName: 'Test', adminIds: new Set([BOB]), ...options,
    request: async (url, { body }) => {
      sent.push({ method: url.split('/').pop(), ...(body instanceof FormData ? Object.fromEntries(body) : JSON.parse(body)) }); return { json: async () => ({ ok: true, result: {} }) }; },
  });
  const say = async (text, from = { id: ALICE, first_name: 'Alice' }, type = 'private') => {
    sent.length = 0;
    await bot.onMessage({ chat: { id: from.id, type }, from, text }, shop);
    return sent[0]?.text;
  };
  const press = async (data, message = { text: 'menu', message_id: 5 }, from = { id: ALICE, first_name: 'Alice' }) => {
    sent.length = 0;
    await bot.onButton({ id: 'q', data, from, message: { chat: { id: from.id, type: 'private' }, ...message } }, shop);
    return sent.find((m) => m.method !== 'answerCallbackQuery');
  };
  return { bot, sent, say, press };
}
const buttons = (m) => (m.reply_markup?.inline_keyboard ?? []).flat();

test('bot: số dư và đơn hàng chỉ của người hỏi, không lộ nội dung hàng', async () => {
  fund(ALICE, 80_000);
  const order = buy(ALICE, 'wallet');
  const { say, sent } = fakeBot();
  assert.match(await say('/sodu'), /30\.000đ/);
  assert.match(await say('/SoDu@shop_bot'), /30\.000đ/);
  assert.match(await say('/sodu', { id: BOB, first_name: 'Bob' }), />0đ/);
  assert.match(await say('/sodu', { id: 999, first_name: 'Mới' }), />0đ/);
  const text = await say('/donhang');
  assert.ok(text.includes(order.code) && text.includes('hoàn tất') && !text.includes('A1'));
  assert.equal(buttons(sent[0])[0].web_app.url, `https://shop.vn/?go=orders/${order.code}`);
  assert.match(await say('/donhang', { id: BOB, first_name: 'Bob' }), /chưa có đơn/);
  assert.equal(await say('/sodu', undefined, 'group'), undefined);
});

test('bot: tin nhắn lạ được hướng dẫn, nhưng không lặp lại liên tục', async () => {
  shop.admin.saveInfo(BOB, { telegram: 'ho_tro' });
  const { say } = fakeBot();
  assert.match(await say('alo shop ơi'), /@ho_tro/);
  assert.equal(await say('có ai không'), undefined);
  assert.equal(await say(undefined), undefined); // ảnh, nhãn dán
  assert.match(await say('/start'), /Chào mừng/);
});

test('bot: /start hiện bàn phím dưới và menu', async () => {
  const { say, sent } = fakeBot();
  await say('/start', { id: ALICE, first_name: '<b>Al&' });
  assert.deepEqual(sent[0].reply_markup.keyboard.flat(), ['🏠 Về menu', '🛍 Sản phẩm', '💬 Liên hệ admin', '🌐 Mở web']);
  assert.ok(sent[1].text.includes('&lt;b&gt;Al&amp;')); // tên khách không chèn được định dạng
  assert.deepEqual(buttons(sent[1]).map((b) => b.callback_data ?? b.web_app.url), ['products', 'orders', 'topup', 'me', 'https://shop.vn', 'contact']);
  assert.match(await say('🛍 Sản phẩm'), /Sản phẩm/);
  assert.match(await say('🌐 Mở web'), /#login=/);
  assert.match(await say('constructor'), /trả lời tự động/);
  // Chạy thử không có https: không được gửi nút mà Telegram sẽ từ chối.
  const local = fakeBot({ publicUrl: 'http://localhost:3000' });
  for (const text of ['/start', '/sanpham', '/donhang', '/sodu', '/naptien']) {
    await local.say(text);
    assert.ok(!JSON.stringify(local.sent).includes('web_app'), text);
  }
});

test('bot: bấm nút thì sửa tin cũ, sản phẩm chia trang và ẩn món hết hàng', async () => {
  for (let i = 0; i < 9; i++) shop.admin.addStock(BOB, shop.admin.createProduct(BOB, { name: `SP${i}`, category: 'X', price: 1000 }).ref, 'x');
  shop.admin.createProduct(BOB, { name: 'Hết', category: 'X', price: 1000 });
  const { press } = fakeBot();
  const one = await press('products');
  assert.deepEqual([one.method, one.message_id], ['editMessageText', 5]);
  assert.equal(buttons(one).filter((b) => b.web_app).length, 8);
  const two = await press('products:1');
  assert.equal(buttons(two).filter((b) => b.web_app).length, 2);
  assert.ok(!JSON.stringify([one, two]).includes('Hết'));
  assert.match((await press('products:999')).text, /trang 2\/2/);
  assert.equal((await press('menu', {})).method, 'sendMessage'); // bấm từ tin có ảnh QR
  for (const bad of ['toString', '__proto__', 'x', undefined]) assert.equal(await press(bad), undefined);
});

test('bot: nạp tiền gửi mã QR, tiền về đúng ví', async () => {
  const bank = { bin: '970436', name: 'VCB', account: '123456', holder: 'A & B' };
  const { press } = fakeBot({ bank });
  const photo = await press('topup:100000');
  assert.equal(photo.method, 'sendPhoto');
  assert.equal(photo.photo.type, 'image/png');
  assert.ok(photo.caption.includes('A &amp; B') && photo.caption.includes('<code>123456</code>'));
  pay(/NAP\w{8}/.exec(photo.caption)[0], 100_000);
  assert.equal(balance(ALICE), 100_000);
  for (const bad of ['topup:1', 'topup:-5', 'topup:abc', 'topup:1e99']) assert.equal(await press(bad), undefined, bad);
  assert.match((await fakeBot().press('topup')).text, /chưa mở/);
  assert.equal(await fakeBot().press('topup:100000'), undefined);
});

test('bot: báo đơn mới cho quản trị', () => {
  fund(ALICE, 100_000);
  const order = buy(ALICE, 'wallet', { qty: 2 });
  const { bot, sent } = fakeBot();
  const event = events.find((e) => e.type === 'order_paid');
  bot.onEvent('order_paid', event);
  const admin = sent.find((m) => m.chat_id === BOB).text;
  for (const part of [order.code, 'Ebook × 2', '100.000đ', 'Alice']) assert.ok(admin.includes(part), part);
  assert.ok(!JSON.stringify(sent).includes('A1'));
});

// ---- Bảo mật ----
test('kho và bảo hành được mã hóa trong database', () => {
  fund(ALICE, 50_000);
  const order = buy(ALICE, 'wallet');
  shop.claimWarranty(ALICE, order.code, 'mat khau sai');
  shop.admin.resolveWarranty(BOB, order.code, 'hang thay the');
  const raw = JSON.stringify([db.prepare('SELECT content FROM stock').all(), db.prepare('SELECT * FROM orders').all()]);
  for (const secret of ['A1', 'A2', 'mat khau sai', 'hang thay the']) assert.ok(!raw.includes(`"${secret}"`));
  const view = shop.order(ALICE, order.code);
  assert.deepEqual([view.items, view.warranty_message, view.warranty_reply], [['A1'], 'mat khau sai', 'hang thay the']);
});

test('vault: sai khóa, sai chỗ hoặc bị sửa đều không mở được', () => {
  const sealed = vault.seal('bí mật', 'stock:1');
  assert.equal(vault.open(sealed, 'stock:1'), 'bí mật');
  assert.notEqual(vault.seal('bí mật', 'stock:1'), sealed);
  assert.throws(() => vault.open(sealed, 'stock:2'));
  assert.throws(() => createVault(Buffer.alloc(32, 8).toString('base64')).open(sealed, 'stock:1'));
  const bytes = Buffer.from(sealed, 'base64');
  bytes[bytes.length - 1] ^= 1;
  assert.throws(() => vault.open(bytes.toString('base64'), 'stock:1'));
  assert.throws(() => createVault('ngan'), /DATA_KEY/);
});

test('nội dung hàng bị xóa sau 30 ngày, trừ khi bảo hành còn mở', () => {
  fund(ALICE, 100_000);
  const a = buy(ALICE, 'wallet');
  const b = buy(ALICE, 'wallet');
  shop.claimWarranty(ALICE, b.code, 'lỗi');
  clock += 30 * DAY - 1;
  assert.equal(shop.purge(), 0);
  clock += 1;
  assert.equal(shop.purge(), 1);
  assert.equal(shop.purge(), 0);
  const old = shop.order(ALICE, a.code);
  assert.deepEqual([old.items, old.purged, old.status], [[], true, 'paid']);
  assert.deepEqual(shop.order(ALICE, b.code).items, ['A2']);
  // Trả lời bảo hành thì tính lại 30 ngày từ lúc trả lời.
  shop.admin.resolveWarranty(BOB, b.code, 'hàng mới');
  assert.equal(shop.purge(), 0);
  clock += 30 * DAY;
  assert.equal(shop.purge(), 1);
  assert.equal(shop.order(ALICE, b.code).warranty_reply, null);
  assert.equal(stock(), 1); // hàng chưa bán không bị đụng tới
});

test('không giữ được cả kho bằng đơn chưa trả tiền', () => {
  shop.admin.addStock(BOB, ref, Array(20).fill('x').join('\n'));
  assert.throws(() => buy(ALICE, 'vietqr', { qty: 6 }), code('hold_limit'));
  for (let i = 0; i < 3; i++) shop.cancelOrder(ALICE, buy(ALICE, 'vietqr').code);
  assert.throws(() => buy(ALICE, 'vietqr'), code('too_many_unpaid'));
  fund(ALICE, 300_000);
  assert.equal(buy(ALICE, 'wallet', { qty: 6 }).status, 'paid');
  clock += DAY + 1;
  assert.equal(buy(ALICE, 'vietqr').status, 'pending');
});

test('nhật ký quản trị ghi ai làm gì, và báo khi cộng tiền tay', () => {
  shop.admin.updateProduct(BOB, ref, { name: 'Ebook', category: 'Sách', price: 60_000 });
  const { code: nap } = shop.createTopup(ALICE, 50_000);
  const entry = { code: nap, amount: 50_000, txRef: 'FT1' };
  shop.admin.recordTransfer(BOB, entry);
  assert.equal(shop.admin.recordTransfer(BOB, entry).duplicate, true);
  assert.equal(balance(ALICE), 50_000);
  const { log } = shop.admin.overview();
  assert.deepEqual(log.map((l) => l.action), ['manual_transfer', 'product_update', 'stock_add', 'product_create']);
  assert.ok(log.every((l) => l.admin_id === BOB));
  assert.equal(log[1].detail, 'giá: 50000 → 60000');
  assert.equal(events.filter((e) => e.type === 'manual_transfer').length, 1);
});

test('cấu hình nguy hiểm không được khởi động', () => {
  const good = { PUBLIC_URL: 'https://shop.vn', DATA_KEY: KEY, SEPAY_API_KEY: 'a'.repeat(64) };
  const problems = (env) => loadConfig({ ...good, ...env }).problems.length;
  assert.equal(problems({}), 0);
  assert.equal(problems({ DEV_LOGIN: '1' }), 1);
  assert.equal(problems({ SEPAY_API_KEY: 'thu-nghiem' }), 1);
  assert.equal(problems({ DATA_KEY: '' }), 1);
  assert.equal(problems({ RETENTION_DAYS: 'abc' }), 1);
  assert.equal(problems({ PUBLIC_URL: 'http://shop.vn', NODE_ENV: 'production' }), 1);
  assert.equal(problems({ PUBLIC_URL: 'http://localhost:3000', DEV_LOGIN: '1', SEPAY_API_KEY: 'x' }), 0);
});

test('bộ giới hạn tần suất', () => {
  let t = 1000;
  const hit = createLimiter(2, 60_000, () => t);
  assert.deepEqual([hit('a'), hit('a'), hit('b')], [0, 0, 0]);
  assert.ok(hit('a') > 0);
  t += 60_000;
  assert.equal(hit('a'), 0);
  assert.equal(ipKey('::ffff:1.2.3.4'), '1.2.3.4');
  assert.equal(ipKey('2001:db8:1:2:a:b:c:d'), ipKey('2001:db8:1:2::9'));
  assert.notEqual(ipKey('2001:db8:1:2::9'), ipKey('2001:db8:1:3::9'));
});

// ---- Qua HTTP ----
const servers = [];
after(() => servers.forEach((s) => s.close()));
async function serve(overrides = {}) {
  const config = {
    shopName: 'Test', publicUrl: 'http://x', botToken: BOT_TOKEN, botUsername: 'b', adminIds: new Set([BOB]), devLogin: false,
    bank: { bin: '970436', name: 'VCB', account: '0123456789', holder: 'TEST' }, sepayKey: 'secret', trustProxy: 'loopback', ...overrides,
  };
  const server = createApp({ shop, config }).listen(0, '127.0.0.1');
  servers.push(server);
  await new Promise((r) => server.once('listening', r));
  return async (method, path, body, headers = {}) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
      method, headers: { 'Content-Type': 'application/json', ...headers }, body: body && JSON.stringify(body),
    });
    return { status: res.status, body: await res.json(), cookie: res.headers.get('set-cookie') };
  };
}
const as = (id) => ({ 'X-Telegram-Init-Data': initData(id) });

test('HTTP: phân quyền khách, người mua, quản trị', async () => {
  const req = await serve();
  assert.equal((await req('GET', '/bootstrap')).body.user, null);
  for (const path of ['/orders', '/wallet', '/admin/overview']) assert.equal((await req('GET', path)).status, 401);
  assert.equal((await req('GET', '/admin/overview', null, as(ALICE))).status, 403);
  assert.equal((await req('POST', '/admin/transfers', { tx_ref: '1', amount: 1, code: 'x' }, as(ALICE))).status, 403);
  assert.equal((await req('GET', '/admin/overview', null, as(BOB))).status, 200);
  for (const [method, path] of [['GET', '/stock'], ['PUT', '/stock/1'], ['DELETE', '/stock'], ['DELETE', '']]) {
    assert.equal((await req(method, `/admin/products/${ref}${path}`, method === 'GET' ? null : {}, as(ALICE))).status, 403);
  }
  const units = (await req('GET', `/admin/products/${ref}/stock`, null, as(BOB))).body;
  assert.deepEqual(units.map((u) => u.content), ['A3', 'A2', 'A1']);
  assert.equal((await req('PUT', `/admin/products/${ref}/stock/${units[0].id}`, { content: 'Z' }, as(BOB))).status, 200);
  assert.deepEqual((await req('DELETE', `/admin/products/${ref}/stock`, { ids: [units[1].id] }, as(BOB))).body, { deleted: 1, skipped: 0 });
  assert.equal((await req('POST', '/auth/dev', {})).status, 404);
  assert.equal((await req('POST', '/checkout', undefined, { ...as(ALICE), 'Content-Type': 'text/plain' })).status, 415);
});

test('HTTP: mua VietQR rồi SePay báo tiền về', async () => {
  const req = await serve();
  const { body: order } = await req('POST', '/checkout',
    { ref, qty: 1, method: 'vietqr', expected_amount: 50_000, idempotency_key: 'h1' }, as(ALICE));
  assert.match(order.payment.qr, /^data:image\/png;base64,/);

  const hook = { id: 7, transferType: 'in', transferAmount: 50_000, accountNumber: '0123456789', content: order.code };
  const key = { Authorization: 'Apikey secret' };
  assert.equal((await req('POST', '/webhooks/sepay', hook)).status, 401);
  assert.equal((await req('POST', '/webhooks/sepay', hook, { Authorization: 'Apikey sai' })).status, 401);
  await req('POST', '/webhooks/sepay', { ...hook, id: 5, transferType: 'out' }, key);
  await req('POST', '/webhooks/sepay', { ...hook, id: 6, accountNumber: '999' }, key);
  assert.equal((await req('GET', `/orders/${order.code}`, null, as(ALICE))).body.status, 'pending');

  assert.deepEqual((await req('POST', '/webhooks/sepay', hook, key)).body, { success: true });
  await req('POST', '/webhooks/sepay', hook, key);
  const { body: paid } = await req('GET', `/orders/${order.code}`, null, as(ALICE));
  assert.equal(paid.status, 'paid');
  assert.deepEqual(paid.items, ['A1']);
  assert.equal(balance(ALICE), 0);
  assert.equal((await req('GET', `/orders/${order.code}`, null, as(BOB))).status, 404);
});

test('HTTP: đăng nhập bằng link rồi đăng xuất', async () => {
  // Phiên đăng nhập dùng đồng hồ của shop, đặt về giờ thật cho phần này.
  clock = Date.now();
  const req = await serve();
  const token = shop.issueToken('login', ALICE);
  // Xem link thuộc về ai thì chưa đăng nhập và chưa làm mất link.
  const check = await req('POST', '/auth/link/check', { token });
  assert.deepEqual([check.body, check.cookie], [{ id: ALICE, name: 'Alice', login: null }, null]);
  assert.equal((await req('POST', '/auth/link/check', { token: 'sai' })).status, 401);
  const { status, cookie } = await req('POST', '/auth/link', { token });
  assert.equal(status, 200);
  assert.match(cookie, /HttpOnly/);
  const sid = { Cookie: cookie.split(';')[0] };
  assert.equal((await req('GET', '/bootstrap', null, sid)).body.user.id, ALICE);
  await req('POST', '/auth/logout', {}, sid);
  assert.equal((await req('GET', '/bootstrap', null, sid)).body.user, null);
});

test('HTTP: đăng nhập thử không dùng được qua proxy hay tên miền lạ', async () => {
  const req = await serve({ devLogin: true });
  assert.equal((await req('POST', '/auth/dev', {})).status, 200);
  for (const h of [{ 'X-Forwarded-For': '1.2.3.4' }, { 'CF-Ray': 'x' }]) {
    assert.equal((await req('POST', '/auth/dev', {}, h)).status, 403);
    assert.equal((await req('GET', '/bootstrap', null, h)).status, 403);
  }
});

test('HTTP: giới hạn tần suất theo tài khoản và theo IP', async () => {
  const req = await serve();
  const topups = [];
  for (let i = 0; i < 11; i++) topups.push((await req('POST', '/topups', { amount: 10_000 }, as(ALICE))).status);
  assert.deepEqual(topups, [...Array(10).fill(200), 429]);
  const logins = [];
  for (let i = 0; i < 21; i++) logins.push((await req('POST', '/auth/link', { token: 'x' }, { 'X-Forwarded-For': '9.9.9.9' })).status);
  assert.equal(logins.at(-1), 429);
  assert.equal((await req('POST', '/auth/link', { token: 'x' }, { 'X-Forwarded-For': '8.8.8.8' })).status, 401);
});

test('HTTP: hoàn tiền và sửa chính sách chỉ dành cho quản trị', async () => {
  const req = await serve();
  fund(ALICE, 50_000);
  const { code: dh } = buy(ALICE, 'wallet');
  const body = { amount: 50_000, refunded: 0, reason: 'x' };
  assert.equal((await req('POST', `/admin/orders/${dh}/refund`, body, as(ALICE))).status, 403);
  assert.equal((await req('PUT', '/admin/info', { policy: 'x' }, as(ALICE))).status, 403);
  assert.equal(balance(ALICE), 0);
  assert.deepEqual((await req('POST', `/admin/orders/${dh}/refund`, body, as(BOB))).body, { code: dh, refunded: 50_000 });
  assert.equal((await req('PUT', '/admin/info', { policy: 'Công khai' }, as(BOB))).status, 200);
  assert.equal((await req('GET', '/info')).body.policy, 'Công khai');
});

test('HTTP: chỉ quản trị gửi được dữ liệu lớn', async () => {
  const req = await serve();
  const lines = 'x'.repeat(100_000);
  assert.equal((await req('POST', `/admin/products/${ref}/stock`, { lines }, as(ALICE))).status, 413);
  assert.equal((await req('POST', `/admin/products/${ref}/stock`, { lines }, as(BOB))).status, 200);
});
