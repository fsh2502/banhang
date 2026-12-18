import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { after, beforeEach, test } from 'node:test';
import { createApp } from '../server/app.js';
import { openDb } from '../server/db.js';
import { createShop } from '../server/shop.js';
import { createBot } from '../server/telegram.js';
import { createVault } from '../server/vault.js';

const ALICE = 10;
const BOSS = 20;
const PASS = 'ca-phe-sua-da';
const BOT_TOKEN = '123:test';
const vault = createVault(Buffer.alloc(32, 7).toString('base64'));
const servers = [];
after(() => servers.forEach((s) => s.close()));
let db, shop, accounts, events, ref, n;

beforeEach(() => {
  db = openDb(':memory:', vault);
  events = [];
  n = 0;
  shop = createShop(db, { vault, onEvent: (type, data) => events.push({ type, ...data }) });
  accounts = shop.accounts;
  shop.upsertUser({ id: ALICE, first_name: 'Alice' });
  shop.upsertUser({ id: BOSS, first_name: 'Boss' });
  ref = shop.admin.createProduct(BOSS, { name: 'Ebook', category: 'Sách', price: 50_000 }).ref;
  shop.admin.addStock(BOSS, ref, 'A1\nA2\nA3');
});
const code = (c) => (err) => err.code === c;
const fund = (user, amount) => shop.receiveTransfer({ txId: `t${n++}`, amount, content: shop.createTopup(user, amount).code });
const buy = (user, method = 'wallet', key = `k${n++}`) =>
  shop.checkout(user, { ref, qty: 1, method, expected_amount: 50_000, idempotency_key: key }, { vietqr: true });

async function serve() {
  const config = { shopName: 'T', publicUrl: 'https://shop.vn', botToken: BOT_TOKEN, botUsername: 'b', adminIds: new Set([BOSS]), devLogin: false, trustProxy: 'loopback' };
  const server = createApp({ shop, config }).listen(0, '127.0.0.1');
  servers.push(server);
  await new Promise((r) => server.once('listening', r));
  return async (method, path, body, headers = {}) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
      method, headers: { 'Content-Type': 'application/json', ...headers }, body: body && JSON.stringify(body),
    });
    return { status: res.status, body: await res.json(), sid: { Cookie: (res.headers.get('set-cookie') || '').split(';')[0] } };
  };
}
const asTelegram = (id) => {
  const fields = { auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify({ id, first_name: 'T' }) };
  const check = Object.entries(fields).map(([k, v]) => `${k}=${v}`).sort().join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(BOT_TOKEN).digest();
  return { 'X-Telegram-Init-Data': new URLSearchParams({ ...fields, hash: createHmac('sha256', secret).update(check).digest('hex') }).toString() };
};

test('đăng ký và đăng nhập; mật khẩu không nằm trong database', async () => {
  const id = await accounts.register(' Khach_01 ', PASS);
  assert.ok(id < 0);
  assert.equal(await accounts.login('KHACH_01', PASS), id);
  await assert.rejects(accounts.login('khach_01', `${PASS}x`), code('bad_credentials'));
  await assert.rejects(accounts.login('khong_co', PASS), code('bad_credentials'));
  for (const bad of [undefined, null, {}, 1, 'x'.repeat(300)]) await assert.rejects(accounts.login('khach_01', bad), code('bad_credentials'));
  await assert.rejects(accounts.register('khach_01', PASS), code('username_taken'));
  const stored = db.prepare('SELECT password FROM accounts').get().password;
  assert.ok(!stored.includes(PASS) && !stored.includes('$')); // bản băm còn được mã hóa thêm
});

test('hai người đăng ký cùng tên một lúc: chỉ một người được', async () => {
  const results = await Promise.allSettled([accounts.register('cungten', PASS), accounts.register('cungten', `${PASS}2`)]);
  assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users WHERE id < 0').get().n, 1);
});

test('từ chối tên và mật khẩu không đạt', async () => {
  for (const name of ['abcd', 'có_dấu', 'a b c d e', 'x'.repeat(33), 'a<b>cde', '', undefined]) await assert.rejects(accounts.register(name, PASS), code('invalid_username'));
  for (const p of ['ngan', undefined, 'x'.repeat(201)]) await assert.rejects(accounts.register('khach_01', p), code('password_length'));
  for (const p of ['1234567890', 'password123', 'matkhau2024', 'a123456789', 'aaaaaaaaaaaa', 'khach_01_2024', 'iloveyou!!1']) await assert.rejects(accounts.register('khach_01', p), code('password_weak'), p);
});

test('tài khoản web chỉ mua bằng ví', async () => {
  const id = await accounts.register('khach_01', PASS);
  assert.throws(() => buy(id, 'vietqr'), code('wallet_only'));
  fund(id, 50_000);
  assert.deepEqual(buy(id).items, ['A1']);
  assert.match(events.find((e) => e.type === 'order_paid').buyer, /^khach_01 \(tài khoản web\)$/);
});

test('liên kết: gộp ví, đơn, lịch sử và mã nạp vào Telegram', async () => {
  const id = await accounts.register('khach_01', PASS);
  fund(id, 80_000);
  const order = buy(id, 'wallet', 'trung-khoa');
  fund(ALICE, 70_000);
  buy(ALICE, 'wallet', 'trung-khoa');
  const pending = shop.createTopup(id, 30_000).code;
  const session = shop.issueToken('web_session', id);

  const token = shop.issueToken('link', ALICE);
  await assert.rejects(accounts.link(token, 'khach_01', 'sai-mat-khau'), code('bad_credentials')); // gõ sai không mất link
  assert.equal(await accounts.link(token, 'khach_01', PASS), ALICE);

  assert.equal(shop.wallet(ALICE).balance, 50_000);
  assert.equal(shop.wallet(ALICE).history.reduce((sum, h) => sum + h.delta, 0), 50_000);
  assert.deepEqual(shop.order(ALICE, order.code).items, ['A1']);
  assert.equal(shop.orders(ALICE).length, 2);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users WHERE id = ?').get(id).n, 0);
  assert.equal(shop.sessionUser(session), undefined);
  shop.receiveTransfer({ txId: 'muon', amount: 30_000, content: pending }); // tiền về sau khi đã gộp
  assert.equal(shop.wallet(ALICE).balance, 80_000);
  assert.equal(await accounts.login('khach_01', PASS), ALICE);
  buy(ALICE, 'vietqr'); // liên kết rồi thì được trả bằng VietQR

  await assert.rejects(accounts.link(token, 'khach_01', PASS), code('login_link_invalid'));
  await assert.rejects(accounts.link(shop.issueToken('link', BOSS), 'khach_01', PASS), code('already_linked'));
  await accounts.register('khach_02', PASS);
  await assert.rejects(accounts.link(shop.issueToken('link', ALICE), 'khach_02', PASS), code('telegram_has_account'));
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('bấm liên kết hai lần cùng lúc không cộng ví hai lần', async () => {
  const id = await accounts.register('khach_01', PASS);
  fund(id, 80_000);
  const tokens = [shop.issueToken('link', ALICE), shop.issueToken('link', BOSS), shop.issueToken('link', ALICE)];
  const results = await Promise.allSettled(tokens.map((t) => accounts.link(t, 'khach_01', PASS)));
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(db.prepare('SELECT SUM(balance) AS n FROM users').get().n, 80_000);
});

test('mỗi loại link chỉ dùng đúng việc của nó', async () => {
  await accounts.register('khach_01', PASS);
  await accounts.link(shop.issueToken('link', ALICE), 'khach_01', PASS);
  const make = { login: shop.issueToken('login', ALICE), link: shop.issueToken('link', ALICE), session: shop.issueToken('session', ALICE) };
  for (const token of Object.values(make)) await assert.rejects(accounts.reset(token, 'mat-khau-moi-1'), code('login_link_invalid'));
  assert.throws(() => shop.useLoginToken(shop.issueToken('reset', ALICE)), code('login_link_invalid'));
  assert.equal(shop.sessionUser(shop.issueToken('reset', ALICE)), undefined);
});

test('đổi và đặt lại mật khẩu thì đăng xuất mọi nơi', async () => {
  const id = await accounts.register('khach_01', PASS);
  const old = shop.issueToken('web_session', id);
  await assert.rejects(accounts.changePassword(id, 'sai', 'mat-khau-moi-1'), code('wrong_password'));
  await accounts.changePassword(id, PASS, 'mat-khau-moi-1');
  assert.equal(shop.sessionUser(old), undefined);
  await assert.rejects(accounts.login('khach_01', PASS), code('bad_credentials'));

  const first = accounts.issueReset(BOSS, String(id));
  const second = accounts.issueReset(BOSS, id);
  await assert.rejects(accounts.reset(first, 'ngan'), code('password_length'));
  assert.equal(await accounts.reset(first, 'mat-khau-moi-2'), id);
  await assert.rejects(accounts.reset(second, 'mat-khau-moi-3'), code('login_link_invalid')); // link còn lại cũng hết tác dụng
  assert.equal(await accounts.login('khach_01', 'mat-khau-moi-2'), id);
  assert.ok(shop.admin.overview().log.some((l) => l.action === 'password_reset' && l.target === 'khach_01'));
  assert.ok(events.some((e) => e.type === 'password_reset_issued'));
});

test('bot không bao giờ nhắn vào ID âm, và chỉ gửi link đúng người', async () => {
  const id = await accounts.register('khach_01', PASS);
  const sent = [];
  const bot = createBot({
    token: 't', publicUrl: 'https://shop.vn', shopName: 'T', adminIds: new Set([BOSS]),
    request: async (url, { body }) => { sent.push(JSON.parse(body)); return { json: async () => ({ ok: true, result: {} }) }; },
  });
  fund(id, 50_000);
  const order = buy(id);
  shop.claimWarranty(id, order.code, 'lỗi');
  shop.admin.refund(BOSS, order.code, { amount: 1000, refunded: 0, reason: 'x' });
  for (const { type, ...data } of events) bot.onEvent(type, data);
  bot.onEvent('password_changed', { userId: id, username: 'khach_01' });
  assert.ok(sent.length > 0 && sent.every((m) => m.chat_id === BOSS));

  const say = async (text) => { sent.length = 0; await bot.onMessage({ chat: { id: ALICE, type: 'private' }, from: { id: ALICE, first_name: 'Alice' }, text }, shop); return sent[0].text; };
  assert.match(await say('/start reset'), /chưa liên kết/);
  const token = /#link=([\w-]+)/.exec(await say('/start link'))[1];
  await accounts.link(token, 'khach_01', PASS);
  assert.match(await say('/start link'), /đã liên kết với tài khoản web "khach_01"/);
  assert.match(await say('/start reset'), /#reset=[\w-]+/);
  assert.match(await say('/start constructor'), /Chào mừng/);
});

test('HTTP: đăng ký, phiên, đổi mật khẩu, đăng xuất', async () => {
  const req = await serve();
  const reg = await req('POST', '/auth/register', { username: 'khach_01', password: PASS });
  const { user } = (await req('GET', '/bootstrap', null, reg.sid)).body;
  assert.deepEqual([user.name, user.web, user.login, user.admin, user.balance], ['khach_01', true, 'khach_01', false, 0]);
  const changed = await req('POST', '/auth/change-password', { current: PASS, password: 'mat-khau-moi-1' }, reg.sid);
  assert.equal(changed.status, 200);
  assert.equal((await req('GET', '/bootstrap', null, reg.sid)).body.user, null);
  assert.equal((await req('GET', '/bootstrap', null, changed.sid)).body.user.login, 'khach_01');
  await req('POST', '/auth/logout', {}, changed.sid);
  assert.equal((await req('GET', '/wallet', null, changed.sid)).status, 401);
  assert.equal((await req('POST', '/auth/change-password', { current: 'x', password: 'mat-khau-moi-1' })).status, 401);
});

test('HTTP: mật khẩu không bao giờ mở được quyền quản trị', async () => {
  const req = await serve();
  await accounts.register('ong_chu', PASS);
  const token = shop.issueToken('link', BOSS);
  const linked = await req('POST', '/auth/telegram', { token, username: 'ong_chu', password: PASS });
  assert.equal((await req('GET', '/admin/overview', null, linked.sid)).status, 200); // link do bot gửi riêng: là phiên Telegram
  const byPassword = await req('POST', '/auth/password', { username: 'ong_chu', password: PASS });
  assert.equal((await req('GET', '/admin/overview', null, byPassword.sid)).status, 403);
  assert.equal((await req('GET', '/bootstrap', null, byPassword.sid)).body.user.admin_needs_telegram, true);
  const changed = await req('POST', '/auth/change-password', { current: PASS, password: 'mat-khau-moi-1' }, byPassword.sid);
  assert.equal((await req('GET', '/admin/overview', null, changed.sid)).status, 403);
  const reset = await req('POST', '/auth/reset', { token: shop.issueToken('reset', BOSS), password: 'mat-khau-moi-2' });
  assert.equal((await req('GET', '/admin/overview', null, reset.sid)).status, 403);
});

test('HTTP: quản trị tra tài khoản và cấp link, khách thì không', async () => {
  const req = await serve();
  const id = await accounts.register('khach_01', PASS);
  fund(id, 20_000);
  for (const [m, p] of [['GET', '/admin/users'], ['GET', `/admin/users/${id}`], ['DELETE', `/admin/users/${id}`],
    ...['block', 'unblock', 'reset'].map((a) => ['POST', `/admin/users/${id}/${a}`])]) {
    assert.equal((await req(m, p, m === 'GET' ? null : {}, asTelegram(ALICE))).status, 403);
  }
  const found = (await req('GET', `/admin/users/${id}`, null, asTelegram(BOSS))).body;
  assert.deepEqual([found.login, found.balance, found.topups.length, found.history.length, 'password' in found], ['khach_01', 20_000, 1, 1, false]);
  assert.match((await req('POST', `/admin/users/${id}/reset`, {}, asTelegram(BOSS))).body.link, /^https:\/\/shop\.vn\/#reset=/);
  for (const [m, p] of [['GET', '/admin/users/999'], ['GET', '/admin/users/abc'], ['POST', `/admin/users/${ALICE}/reset`]]) {
    assert.equal((await req(m, p, m === 'GET' ? null : {}, asTelegram(BOSS))).status, 404, p);
  }
});

test('danh sách khách: tìm không dấu, theo mã đơn và mã nạp, lọc, sắp xếp, chia trang', async () => {
  shop.upsertUser({ id: 11, first_name: 'Đặng Trường', username: 'truong_dz' });
  const id = await accounts.register('khach_01', PASS);
  fund(id, 90_000);
  const order = buy(id);
  const topup = shop.createTopup(ALICE, 10_000).code;
  const ids = (options) => shop.users.list(options).users.map((u) => u.id);
  assert.deepEqual(ids({ q: 'dang truong' }), [11]);
  assert.deepEqual(ids({ q: '@Truong_dz' }), [11]);
  assert.deepEqual(ids({ q: ' KHACH_01 ' }), [id]);
  assert.deepEqual(ids({ q: order.code.toLowerCase() }), [id]);
  assert.deepEqual(ids({ q: topup }), [ALICE]);
  assert.deepEqual(ids({ q: 'không có ai' }), []);
  assert.deepEqual(ids({ filter: 'web' }), [id]);
  assert.equal(ids({ filter: 'telegram' }).length, 3);
  assert.equal(ids({ sort: 'balance' })[0], id);
  const all = shop.users.list({ filter: 'constructor', sort: '__proto__', page: 'x' });
  assert.deepEqual([all.total, all.balance, all.page], [4, 40_000, 0]);
  const [web] = shop.users.list({ filter: 'web' }).users;
  assert.deepEqual([web.paid, web.spent], [1, 50_000]);
  for (let i = 0; i < 40; i++) shop.upsertUser({ id: 1000 + i, first_name: 'K' });
  assert.deepEqual([shop.users.list({ page: 1 }).users.length, shop.users.list({ page: 99 }).page], [14, 1]);
});

test('khóa tài khoản: đăng xuất, không dùng được, tiền về vẫn vào ví', async () => {
  const req = await serve();
  const id = await accounts.register('khach_01', PASS);
  const web = await req('POST', '/auth/password', { username: 'khach_01', password: PASS });
  const topup = shop.createTopup(id, 50_000).code;
  const boss = asTelegram(BOSS);
  assert.equal((await req('POST', `/admin/users/${id}/block`, { reason: ' ' }, boss)).status, 400);
  for (const target of [id, ALICE]) {
    assert.equal((await req('POST', `/admin/users/${target}/block`, { reason: 'Gian lận' }, boss)).status, 200);
  }
  assert.equal((await req('POST', `/admin/users/${BOSS}/block`, { reason: 'x' }, boss)).body.error, 'cannot_block_admin');

  assert.equal((await req('GET', '/wallet', null, web.sid)).status, 401);
  const denied = await req('POST', '/auth/password', { username: 'khach_01', password: PASS });
  assert.deepEqual([denied.status, denied.body.error, denied.body.reason], [403, 'account_blocked', 'Gian lận']);
  assert.equal((await req('POST', '/auth/password', { username: 'khach_01', password: 'sai' })).body.error, 'bad_credentials');
  await assert.rejects(accounts.link(shop.issueToken('link', BOSS), 'khach_01', PASS), code('account_blocked'));
  // Mini App luôn tự đăng nhập lại, nên phải chặn ở từng yêu cầu.
  for (const [m, p] of [['GET', '/orders'], ['POST', '/checkout'], ['POST', '/topups'], ['GET', '/admin/overview']]) {
    assert.equal((await req(m, p, m === 'GET' ? null : {}, asTelegram(ALICE))).body.error, 'account_blocked', p);
  }
  const boot = (await req('GET', '/bootstrap', null, asTelegram(ALICE))).body;
  assert.deepEqual([boot.user, boot.blocked], [null, { reason: 'Gian lận' }]);

  shop.receiveTransfer({ txId: 'x', amount: 50_000, content: topup });
  assert.equal(shop.wallet(id).balance, 50_000);
  assert.equal((await req('POST', `/admin/users/${id}/unblock`, {}, boss)).status, 200);
  assert.equal(await accounts.login('khach_01', PASS), id);
  const { log } = shop.admin.overview();
  assert.ok(['user_block', 'user_unblock'].every((a) => log.some((l) => l.action === a)));
});

test('link cấp trước khi khóa không dùng được nữa', async () => {
  const id = await accounts.register('khach_01', PASS);
  const reset = accounts.issueReset(BOSS, id);
  const login = shop.issueToken('login', ALICE);
  shop.users.block(BOSS, id, 'x');
  shop.users.block(BOSS, ALICE, 'x');
  await assert.rejects(accounts.reset(reset, 'mat-khau-moi-1'), code('login_link_invalid'));
  assert.throws(() => shop.useLoginToken(login), code('login_link_invalid'));
});

test('bot: khách bị khóa không lấy được link hay menu', async () => {
  const sent = [];
  const bot = createBot({
    token: 't', publicUrl: 'https://shop.vn', shopName: 'T', adminIds: new Set([BOSS]),
    request: async (url, { body }) => { sent.push(JSON.parse(body)); return { json: async () => ({ ok: true, result: {} }) }; },
  });
  shop.users.block(BOSS, ALICE, '<b>spam');
  const from = { id: ALICE, first_name: 'Alice' };
  const chat = { id: ALICE, type: 'private' };
  for (const text of ['/start', '/login', '/start reset', '/start link', '/sodu']) await bot.onMessage({ chat, from, text }, shop);
  await bot.onButton({ id: 'q', data: 'orders', from, message: { chat, text: 'x', message_id: 1 } }, shop);
  const replies = sent.filter((m) => m.text);
  assert.equal(replies.length, 6);
  assert.ok(replies.every((m) => m.text.includes('đang bị khóa') && m.text.includes('&lt;b&gt;spam') && !m.text.includes('#')));
});

test('chỉ xóa được tài khoản web chưa có giao dịch', async () => {
  const empty = await accounts.register('rac_01', PASS);
  const used = await accounts.register('khach_01', PASS);
  shop.createTopup(used, 10_000);
  shop.users.remove(BOSS, empty);
  await assert.rejects(accounts.login('rac_01', PASS), code('bad_credentials'));
  for (const id of [used, ALICE]) assert.throws(() => shop.users.remove(BOSS, id), code('user_not_empty'));
  assert.throws(() => shop.users.remove(BOSS, empty), code('not_found'));
});

test('HTTP: dò mật khẩu và đăng ký hàng loạt bị chặn', async () => {
  await accounts.register('khach_01', PASS);
  let req = await serve();
  const from = (i) => ({ 'X-Forwarded-For': `1.2.3.${i}` });
  const tries = [];
  for (let i = 0; i < 12; i++) tries.push((await req('POST', '/auth/password', { username: i % 2 ? 'khach_01' : ' KHACH_01', password: 'sai-mat-khau' }, from(1))).status);
  assert.deepEqual([tries.filter((s) => s === 401).length, tries.at(-1)], [10, 429]);
  assert.equal((await req('POST', '/auth/password', { username: 'khach_01', password: PASS }, from(2))).status, 200); // người khác không bị khóa lây

  req = await serve();
  const made = [];
  for (let i = 0; i < 17; i++) made.push((await req('POST', '/auth/register', { username: `hang_loat_${i}`, password: 'ngan' }, from(3))).status);
  assert.equal(made.filter((s) => s === 429).length, 2);
});
