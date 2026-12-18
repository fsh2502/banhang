import { createHash, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { DEV_USER } from './config.js';
import { createLimiter, ipKey } from './limiter.js';
import { HOLD_MAX_QTY, MIN_TOPUP, ShopError } from './shop.js';
import { verifyInitData } from './telegram.js';
import { paymentInfo } from './vietqr.js';

const DIST = fileURLToPath(new URL('../web/dist', import.meta.url));
const SESSION_MS = 30 * 86_400_000;
const CSP = [
  "default-src 'self'",
  "script-src 'self' https://telegram.org",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self' https://telegram.org https://*.telegram.org",
].join('; ');

const digest = (s) => createHash('sha256').update(s).digest();
const sameSecret = (a, b) => timingSafeEqual(digest(a), digest(b));
const readCookie = (req) => /(?:^|;\s*)sid=([\w-]+)/.exec(req.get('cookie') || '')?.[1];

export function createApp({ shop, config, backups, sender }) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);
  app.use((req, res, next) => {
    res.set({ 'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin' });
    if (config.live) res.set('Strict-Transport-Security', 'max-age=31536000');
    next();
  });

  const api = express.Router();
  app.use('/api', api);
  const isWrite = (req) => !['GET', 'HEAD'].includes(req.method);
  const limit = (limiter, key) => {
    const wait = limiter(key);
    if (wait) throw new ShopError('rate_limited', 429, { retry_after: wait });
  };
  const smallJson = express.json({ limit: '32kb' });
  const stockJson = express.json({ limit: '9mb' });

  api.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    // Đăng nhập thử chỉ dành cho người ngồi tại máy: chặn khi đi qua ngrok, cloudflared, reverse proxy hay tên miền lạ.
    if (config.devLogin) {
      const proxied = ['x-forwarded-for', 'x-forwarded-host', 'forwarded', 'cf-ray'].some((h) => req.get(h));
      const host = (req.get('host') || '').replace(/:\d+$/, '');
      if (proxied || !['localhost', '127.0.0.1'].includes(host)) throw new ShopError('dev_login_local_only', 403);
    }
    // Chỉ nhận JSON: form từ trang khác không gửi được kiểu này (chống CSRF).
    if (isWrite(req) && !req.is('application/json')) throw new ShopError('json_required', 415);
    next();
  });

  // SePay gọi vào đây khi có tiền về. Đặt trước giới hạn tần suất để không bỏ lỡ giao dịch nào.
  api.post('/webhooks/sepay', (req, res, next) => {
    if (!config.sepayKey) throw new ShopError('webhook_disabled', 503);
    if (!sameSecret(req.get('authorization') || '', `Apikey ${config.sepayKey}`)) throw new ShopError('unauthorized', 401);
    next();
  }, smallJson, (req, res) => {
    const { id, transferType, transferAmount, content, accountNumber, subAccount } = req.body ?? {};
    if (id == null) throw new ShopError('invalid_transaction');
    const ours = !config.bank || [accountNumber, subAccount].some((a) => String(a ?? '') === config.bank.account);
    if (transferType === 'in' && ours) {
      shop.receiveTransfer({ txId: `sepay:${id}`, amount: transferAmount, content: String(content ?? '') });
    }
    res.json({ success: true });
  });

  const startSession = (res, userId, kind = 'session') => res.cookie('sid', shop.issueToken(kind, userId), {
    httpOnly: true, sameSite: 'lax', secure: config.publicUrl.startsWith('https://'), maxAge: SESSION_MS, path: '/',
  });

  const perIp = createLimiter(600, 60_000);
  const loginPerIp = createLimiter(20, 60_000);
  const writesPerUser = createLimiter(30, 60_000);
  const topupsPerUser = createLimiter(10, 10 * 60_000);
  // Chặn dò mã giảm giá bằng cách thử liên tục.
  const couponsPerUser = createLimiter(20, 10 * 60_000);
  const registerPerIp = createLimiter(15, 3600_000);
  const passwordPerIp = createLimiter(30, 15 * 60_000);
  const passwordPerAccountIp = createLimiter(10, 15 * 60_000);
  const passwordPerAccount = createLimiter(60, 3600_000);
  /** Chặn dò mật khẩu theo nơi gửi, và theo từng tài khoản để đổi IP liên tục cũng không qua được. */
  const limitPassword = (req, username) => {
    const ip = ipKey(req.ip);
    const name = shop.accounts.normalize(username).slice(0, 32);
    limit(passwordPerIp, ip);
    limit(passwordPerAccountIp, `${name} ${ip}`);
    limit(passwordPerAccount, name);
  };

  api.use((req, res, next) => {
    limit(perIp, ipKey(req.ip));
    const tgUser = verifyInitData(req.get('x-telegram-init-data'), config.botToken);
    const sid = readCookie(req);
    if (tgUser) req.user = shop.upsertUser(tgUser);
    else if (sid) req.user = shop.sessionUser(sid);
    // Quản trị viên không bao giờ bị khóa, để không tự nhốt mình ở ngoài.
    if (req.user?.blocked && !config.adminIds.has(req.user.id)) {
      req.blocked = { reason: req.user.block_reason };
      req.user = undefined;
    }
    req.isAdmin = !!req.user && req.user.session !== 'web_session' && config.adminIds.has(req.user.id);
    if (isWrite(req) && req.path.startsWith('/auth/')) limit(loginPerIp, ipKey(req.ip));
    else if (isWrite(req) && req.user && !req.isAdmin) limit(writesPerUser, req.user.id);
    next();
  });
  // Chỉ quản trị nhập kho mới được gửi dữ liệu lớn.
  api.use((req, res, next) => {
    const bulk = req.isAdmin && /^\/admin\/products\/[^/]+\/stock(?:\/price)?$/.test(req.path);
    (bulk ? stockJson : smallJson)(req, res, next);
  });
  api.use((req, res, next) => {
    req.body ??= {};
    next();
  });

  // ---- Công khai ----
  api.get('/bootstrap', (req, res) => {
    const { user } = req;
    res.json({
      shop_name: config.shopName,
      bot_username: config.botUsername,
      dev_login: config.devLogin,
      bank_enabled: !!config.bank,
      min_topup: MIN_TOPUP,
      hold_max: HOLD_MAX_QTY,
      products: shop.products(),
      recent: shop.recent(),
      blocked: req.blocked ?? null,
      user: user ? {
        id: user.id, name: user.first_name || user.username, balance: user.balance, admin: req.isAdmin,
        web: user.id < 0, // chưa liên kết Telegram
        login: shop.accounts.usernameOf(user.id),
        admin_needs_telegram: !req.isAdmin && config.adminIds.has(user.id),
      } : null,
    });
  });
  api.get('/products/:ref/units', (req, res) => res.json(shop.units(req.params.ref, req.query)));
  api.get('/info', (req, res) => res.json(shop.info()));
  api.post('/auth/link/check', (req, res) => {
    const kind = ['link', 'reset'].includes(req.body.kind) ? req.body.kind : 'login';
    const { id, name } = shop.peekToken(kind, req.body.token);
    res.json({ id, name, login: shop.accounts.usernameOf(id) });
  });
  api.post('/auth/register', async (req, res) => {
    limit(registerPerIp, ipKey(req.ip));
    startSession(res, await shop.accounts.register(req.body.username, req.body.password), 'web_session');
    res.json({ ok: true });
  });
  api.post('/auth/password', async (req, res) => {
    limitPassword(req, req.body.username);
    startSession(res, await shop.accounts.login(req.body.username, req.body.password), 'web_session');
    res.json({ ok: true });
  });
  api.post('/auth/reset', async (req, res) => {
    startSession(res, await shop.accounts.reset(req.body.token, req.body.password), 'web_session');
    res.json({ ok: true });
  });
  // Link này do bot gửi riêng cho chủ Telegram, nên sau khi gộp thì phiên được tính là phiên Telegram.
  api.post('/auth/telegram', async (req, res) => {
    limitPassword(req, req.body.username);
    startSession(res, await shop.accounts.link(req.body.token, req.body.username, req.body.password));
    res.json({ ok: true });
  });
  api.post('/auth/link', (req, res) => {
    startSession(res, shop.useLoginToken(req.body.token));
    res.json({ ok: true });
  });
  api.post('/auth/dev', (req, res) => {
    if (!config.devLogin) throw new ShopError('not_found', 404);
    startSession(res, shop.upsertUser(DEV_USER).id);
    res.json({ ok: true });
  });
  api.post('/auth/logout', (req, res) => {
    const sid = readCookie(req);
    if (sid) shop.endSession(sid);
    res.clearCookie('sid', { path: '/' }).json({ ok: true });
  });

  // ---- Cần đăng nhập ----
  api.use((req, res, next) => {
    if (req.blocked) throw new ShopError('account_blocked', 403, req.blocked);
    if (!req.user) throw new ShopError('unauthorized', 401);
    next();
  });
  const orderView = async (order) => ({
    ...order,
    payment: order.status === 'pending' && config.bank ? await paymentInfo(config.bank, order.amount, order.code) : null,
  });
  api.post('/checkout', async (req, res) => {
    res.json(await orderView(shop.checkout(req.user.id, req.body, { vietqr: !!config.bank })));
  });
  api.get('/orders', (req, res) => res.json(shop.orders(req.user.id)));
  api.get('/orders/:code', async (req, res) => res.json(await orderView(shop.order(req.user.id, req.params.code))));
  api.post('/orders/:code/cancel', async (req, res) => res.json(await orderView(shop.cancelOrder(req.user.id, req.params.code))));
  api.post('/orders/:code/warranty', async (req, res) => {
    res.json(await orderView(shop.claimWarranty(req.user.id, req.params.code, req.body.message)));
  });
  api.post('/auth/change-password', async (req, res) => {
    limitPassword(req, shop.accounts.usernameOf(req.user.id));
    await shop.accounts.changePassword(req.user.id, req.body.current, req.body.password);
    startSession(res, req.user.id, req.user.session === 'web_session' ? 'web_session' : 'session');
    res.json({ ok: true });
  });
  api.get('/wallet', (req, res) => res.json(shop.wallet(req.user.id)));
  api.post('/coupons/check', (req, res) => {
    limit(couponsPerUser, req.user.id);
    res.json(shop.checkCoupon(req.user.id, req.body.code, req.body.ref));
  });

  const topupView = async (t) => ({ ...t, payment: await paymentInfo(config.bank, t.amount, t.code) });
  const needBank = (req, res, next) => {
    if (!config.bank) throw new ShopError('method_unavailable', 409);
    next();
  };
  api.post('/topups', needBank, async (req, res) => {
    limit(topupsPerUser, req.user.id);
    res.json(await topupView(shop.createTopup(req.user.id, req.body.amount)));
  });
  api.get('/topups/:code', needBank, async (req, res) => res.json(await topupView(shop.topup(req.user.id, req.params.code))));

  // ---- Quản trị ----
  const admin = express.Router();
  api.use('/admin', (req, res, next) => {
    if (!req.isAdmin) throw new ShopError('forbidden', 403);
    next();
  }, admin);
  admin.get('/overview', (req, res) => res.json({
    ...shop.admin.overview(), info: shop.info(), last_backup: backups?.last() ?? null,
    telegram_backup: sender?.enabled ? config.telegramBackup : 'off',
  }));
  // Gửi ngay bản sao lưu mới nhất qua Telegram, để thử sau khi cài đặt hoặc lấy bản khi cần.
  admin.post('/backup/send', async (req, res) => {
    if (!sender?.enabled) throw new ShopError('backup_telegram_off', 409);
    const result = await sender.send({ force: true });
    if (result.reason === 'no_backup') throw new ShopError('no_backup', 409);
    if (!result.sent) throw new ShopError('backup_send_failed', 502, { reason: result.reason });
    shop.admin.logAction(req.user.id, 'backup_send', result.label, result.plain ? 'bản mã hóa và bản giải mã' : 'bản mã hóa');
    res.json(result);
  });
  admin.put('/info', (req, res) => res.json(shop.admin.saveInfo(req.user.id, req.body)));
  admin.get('/stats', (req, res) => res.json(shop.admin.stats(Number(req.query.days))));
  admin.get('/coupons', (req, res) => res.json(shop.admin.coupons()));
  admin.post('/coupons', (req, res) => res.json(shop.admin.createCoupon(req.user.id, req.body)));
  admin.post('/coupons/:code/active', (req, res) => res.json(shop.admin.setCouponActive(req.user.id, req.params.code, req.body.active === true)));
  admin.post('/orders/:code/refund', (req, res) => res.json(shop.admin.refund(req.user.id, req.params.code, req.body)));
  admin.post('/products', (req, res) => res.json(shop.admin.createProduct(req.user.id, req.body)));
  admin.put('/products/:ref', (req, res) => res.json(shop.admin.updateProduct(req.user.id, req.params.ref, req.body)));
  admin.post('/products/:ref/stock', (req, res) => res.json(shop.admin.addStock(req.user.id, req.params.ref, req.body.lines)));
  admin.delete('/products/:ref', (req, res) => res.json(shop.admin.deleteProduct(req.user.id, req.params.ref)));
  admin.get('/products/:ref/stock', (req, res) => res.json(shop.admin.listStock(req.user.id, req.params.ref, req.query.sold === '1')));
  admin.post('/products/:ref/stock/price', (req, res) => res.json(shop.admin.priceStock(req.user.id, req.params.ref, req.body)));
  admin.put('/products/:ref/stock/:id', (req, res) => res.json(shop.admin.updateStock(req.user.id, req.params.ref, req.params.id, req.body.content)));
  admin.delete('/products/:ref/stock', (req, res) => res.json(shop.admin.deleteStock(req.user.id, req.params.ref, req.body.ids)));
  admin.post('/orders/:code/warranty', (req, res) => res.json(shop.admin.resolveWarranty(req.user.id, req.params.code, req.body.reply)));
  const isAdminId = (id) => config.adminIds.has(Number(id));
  admin.get('/users', (req, res) => res.json(shop.users.list(req.query)));
  admin.get('/users/:id', (req, res) => res.json({ ...shop.users.detail(req.params.id), admin: isAdminId(req.params.id) }));
  admin.delete('/users/:id', (req, res) => res.json(shop.users.remove(req.user.id, req.params.id)));
  admin.post('/users/:id/block', (req, res) => {
    if (isAdminId(req.params.id)) throw new ShopError('cannot_block_admin', 409);
    res.json(shop.users.block(req.user.id, req.params.id, req.body.reason));
  });
  admin.post('/users/:id/balance', (req, res) => {
    const result = shop.admin.adjustBalance(req.user.id, req.params.id, req.body);
    // Không có bot thì không ai được báo, kể cả khách có Telegram.
    res.json({ ...result, notified: result.notified && !!config.botToken });
  });
  admin.post('/users/:id/unblock', (req, res) => res.json(shop.users.unblock(req.user.id, req.params.id)));
  admin.post('/users/:id/reset', (req, res) => {
    res.json({ link: `${config.publicUrl}/#reset=${shop.accounts.issueReset(req.user.id, req.params.id)}` });
  });
  admin.post('/transfers', (req, res) => {
    const { code, amount, tx_ref: txRef } = req.body;
    res.json(shop.admin.recordTransfer(req.user.id, { code, amount, txRef }));
  });

  api.use(() => { throw new ShopError('not_found', 404); });

  app.use('/assets', express.static(`${DIST}/assets`, { immutable: true, maxAge: '1y' }));
  app.use(express.static(DIST));

  app.use((err, req, res, next) => {
    if (err instanceof ShopError) {
      if (err.extra.retry_after) res.set('Retry-After', String(err.extra.retry_after));
      return res.status(err.status).json({ error: err.code, ...err.extra });
    }
    if (err.status >= 400 && err.status < 500) return res.status(err.status).json({ error: 'invalid_request' });
    console.error(err);
    res.status(500).json({ error: 'internal_error' });
  });
  return app;
}
