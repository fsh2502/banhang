import { createHash, randomBytes, randomInt } from 'node:crypto';
import { createAccounts } from './accounts.js';
import { createCoupons } from './coupons.js';
import { normalizeCoupon } from './discount.js';
import { ShopError } from './errors.js';
import { fold, MAX_PRICE, MIN_PRICE, parseUnitLine, parseUnitLines } from './unitline.js';
import { salesStats } from './stats.js';
import { createUsers } from './users.js';
import { stockContext, warrantyContext } from './vault.js';

export { ShopError };

const DAY = 86_400_000;
const HOLD_MS = 15 * 60_000;
const MAX_QTY = 100;
// Đơn chuyển khoản giữ hàng khi chưa trả tiền, nên bị giới hạn chặt hơn đơn trả bằng ví.
export const HOLD_MAX_QTY = 5;
const UNPAID_PER_DAY = 3;
const MAX_AMOUNT = MAX_PRICE;
const MAX_BALANCE = 1_000_000_000;
const UNITS_PER_PAGE = 30;
const MAX_FACETS = 12;
const SOLD_LIST_MAX = 500;
const MAX_UPLOAD = 2_000_000; // số ký tự mỗi lần nhập kho, khoảng 40.000 dòng
export const MIN_TOPUP = 10_000;
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
// session: đăng nhập qua Telegram. web_session: đăng nhập bằng mật khẩu, không bao giờ có quyền quản trị.
const TTL = { session: 30 * DAY, web_session: 30 * DAY, login: 5 * 60_000, link: 10 * 60_000, reset: 60 * 60_000 };

const makeCode = (prefix, length) =>
  prefix + Array.from({ length }, () => CODE_CHARS[randomInt(CODE_CHARS.length)]).join('');
const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const mask = (name) => (name ? `${[...name][0]}***` : 'Khách');

function int(value, min, max, code) {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new ShopError(code);
  return value;
}
function text(value, max, code, { optional = false } = {}) {
  const s = typeof value === 'string' ? value.trim() : '';
  if ((!s && !optional) || s.length > max) throw new ShopError(code);
  return s;
}

/**
 * Toàn bộ nghiệp vụ của shop. node:sqlite chạy đồng bộ nên mỗi giao dịch ở đây
 * là nguyên khối: không có yêu cầu nào khác chen vào giữa.
 * onEvent(type, data) được gọi sau khi dữ liệu đã ghi xong.
 * Nội dung hàng và bảo hành luôn được mã hóa bằng vault trước khi ghi xuống.
 */
export function createShop(db, { vault, retentionDays = 30, now = Date.now, onEvent = () => {} }) {
  const get = (sql, ...a) => db.prepare(sql).get(...a);
  const all = (sql, ...a) => db.prepare(sql).all(...a);
  const run = (sql, ...a) => db.prepare(sql).run(...a);

  function tx(fn) {
    const events = [];
    let result;
    db.exec('BEGIN IMMEDIATE');
    try {
      result = fn((type, data) => events.push([type, data]));
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    for (const [type, data] of events) onEvent(type, data);
    return result;
  }

  function changeBalance(userId, delta, reason, ref) {
    const balance = get('SELECT balance FROM users WHERE id = ?', userId).balance + delta;
    if (balance < 0) throw new ShopError('insufficient_balance', 409);
    run('UPDATE users SET balance = ? WHERE id = ?', balance, userId);
    run('INSERT INTO ledger (user_id, delta, balance_after, reason, ref, created_at) VALUES (?,?,?,?,?,?)',
      userId, delta, balance, reason, ref, now());
  }

  function release(order, status) {
    run('UPDATE stock SET order_id = NULL WHERE order_id = ?', order.id);
    run('UPDATE orders SET status = ? WHERE id = ?', status, order.id);
  }
  function expireDue() {
    for (const o of all(`SELECT id FROM orders WHERE status = 'pending' AND expires_at <= ?`, now())) release(o, 'expired');
  }

  const ownOrder = (userId, code) => {
    const order = get('SELECT * FROM orders WHERE code = ? AND user_id = ?', String(code), userId);
    if (!order) throw new ShopError('not_found', 404);
    return order;
  };
  const orderSummary = (o) => ({
    code: o.code, product: o.product_name, qty: o.qty, amount: o.amount, method: o.method, status: o.status,
    created_at: o.created_at, expires_at: o.expires_at, warranty_status: o.warranty_status, refunded: o.refunded,
    discount: o.discount, coupon: o.coupon_code,
  });
  const warrantyTexts = (o) => {
    const open = (sealed) => (sealed == null ? null : vault.open(sealed, warrantyContext(o.code)));
    return { warranty_message: open(o.warranty_message), warranty_reply: open(o.warranty_reply) };
  };
  const orderDetail = (o) => ({
    ...orderSummary(o),
    ...warrantyTexts(o),
    items: o.status === 'paid' && !o.purged_at
      ? all('SELECT content FROM stock WHERE order_id = ? ORDER BY id', o.id).map((s) => vault.open(s.content, stockContext(o.product_id)))
      : [],
    // Các món khách đã chọn, để xem lại được cả khi đơn còn chờ trả tiền.
    picks: all('SELECT label, price FROM stock WHERE order_id = ? AND label IS NOT NULL ORDER BY id', o.id),
    purged: !!o.purged_at,
    purge_at: o.status === 'paid' && retentionDays ? Math.max(o.paid_at, o.warranty_at ?? 0) + retentionDays * DAY : null,
  });
  const PRODUCT_SQL = `SELECT p.*, f.stock, f.price_from, f.price_to FROM (
      SELECT p.id, COUNT(s.id) AS stock, MIN(COALESCE(s.price, p.price)) AS price_from, MAX(COALESCE(s.price, p.price)) AS price_to
      FROM products p LEFT JOIN stock s ON s.product_id = p.id AND s.order_id IS NULL GROUP BY p.id
    ) f JOIN products p ON p.id = f.id`;

  function productInput(body) {
    return [
      text(body.name, 120, 'invalid_name'),
      text(body.category, 60, 'invalid_category'),
      text(body.description, 4000, 'invalid_description', { optional: true }),
      text(body.icon, 16, 'invalid_icon', { optional: true }) || '📦',
      int(body.price, MIN_PRICE, MAX_AMOUNT, 'invalid_price'),
      body.active === false ? 0 : 1,
      int(body.low_stock ?? 3, 0, 10_000, 'invalid_low_stock'),
      body.by_unit === true ? 1 : 0,
    ];
  }

  /** Gọi ngay khi một đơn vừa được trả tiền. */
  function sold(emit, order) {
    const buyer = get('SELECT first_name, username FROM users WHERE id = ?', order.user_id);
    emit('order_paid', {
      userId: order.user_id, code: order.code, product: order.product_name, qty: order.qty, amount: order.amount, method: order.method,
      discount: order.discount, coupon: order.coupon_code,
      buyer: [buyer.first_name, buyer.username && `@${buyer.username}`].concat(order.user_id < 0 ? '(tài khoản web)' : []).filter(Boolean).join(' ') || String(order.user_id),
    });
    const { name, low_stock: low } = get('SELECT name, low_stock FROM products WHERE id = ?', order.product_id);
    if (!low) return;
    // Tính cả hàng đang giữ cho đơn chưa trả tiền, để đơn bị bỏ không gây báo nhầm.
    const left = get(`SELECT COUNT(*) AS n FROM stock s LEFT JOIN orders o ON o.id = s.order_id
                      WHERE s.product_id = ? AND (s.order_id IS NULL OR o.status = 'pending')`, order.product_id).n;
    if (left === 0 || (left <= low && left + order.qty > low)) emit('stock_low', { product: name, left });
  }

  /**
   * Xử lý một khoản tiền vào. Tiền có mã hợp lệ không bao giờ bị mất: nếu không
   * khớp được với đơn đang chờ (thiếu tiền, đơn đã hủy/hết hạn) thì cộng vào ví.
   */
  function applyTransfer(emit, { txId, amount, content }) {
    int(amount, 1, Number.MAX_SAFE_INTEGER, 'invalid_amount');
    const seen = get('SELECT matched_code, outcome FROM bank_tx WHERE tx_id = ?', txId);
    if (seen) return { ...seen, duplicate: true };

    // Ngân hàng có thể dính thêm ký tự vào nội dung, nên xét mọi vị trí rồi tra trong CSDL.
    const codes = [...content.toUpperCase().matchAll(/(?=(DH[A-Z0-9]{8}))|(?=(NAP[A-Z0-9]{8}))/g)].map((m) => m[1] || m[2]);
    let outcome = 'unmatched';
    let matched = null;
    for (const code of codes) {
      const order = get('SELECT * FROM orders WHERE code = ?', code);
      const topup = order ? null : get('SELECT * FROM topups WHERE code = ?', code);
      if (!order && !topup) continue;
      matched = code;
      if (order?.status === 'pending' && amount >= order.amount) {
        run(`UPDATE orders SET status = 'paid', paid_at = ? WHERE id = ?`, now(), order.id);
        if (amount > order.amount) changeBalance(order.user_id, amount - order.amount, 'overpaid', code);
        sold(emit, order);
        outcome = 'order_paid';
      } else {
        const userId = (order || topup).user_id;
        changeBalance(userId, amount, topup ? 'topup' : 'unapplied_transfer', code);
        if (topup) run('UPDATE topups SET received = received + ? WHERE id = ?', amount, topup.id);
        emit('wallet_credited', { userId, amount, code });
        outcome = 'wallet_credited';
      }
      break;
    }
    run('INSERT INTO bank_tx (tx_id, amount, content, matched_code, outcome, created_at) VALUES (?,?,?,?,?,?)',
      txId, amount, content.slice(0, 500), matched, outcome, now());
    if (!matched) emit('transfer_unmatched', { amount, content: content.slice(0, 500) });
    return { matched_code: matched, outcome };
  }

  function unitIds(ids) {
    if (!Array.isArray(ids) || !ids.length || !ids.every(Number.isSafeInteger)) throw new ShopError('invalid_stock');
    return new Set(ids);
  }
  const liveProduct = (ref) => {
    const product = get('SELECT * FROM products WHERE ref = ? AND deleted = 0', String(ref));
    if (!product) throw new ShopError('not_found', 404);
    return product;
  };

  const logAdmin = (adminId, action, target, detail = '') =>
    run('INSERT INTO admin_log (admin_id, action, target, detail, created_at) VALUES (?,?,?,?,?)', adminId, action, target, detail, now());

  const tokens = {
    issue(kind, userId) {
      const token = randomBytes(32).toString('base64url');
      run('DELETE FROM tokens WHERE expires_at <= ?', now());
      run('INSERT INTO tokens (hash, kind, user_id, expires_at) VALUES (?,?,?,?)', sha256(token), kind, userId, now() + TTL[kind]);
      return token;
    },
    /** Cho biết link thuộc về ai mà chưa dùng nó, để người mở xác nhận trước. */
    peek(kind, token) {
      const user = get(`SELECT u.id, u.first_name, u.username FROM tokens t JOIN users u ON u.id = t.user_id
                        WHERE t.hash = ? AND t.kind = ? AND t.expires_at > ?`, sha256(String(token)), kind, now());
      if (!user) throw new ShopError('login_link_invalid', 401);
      return { id: user.id, name: user.first_name || user.username };
    },
    /** Link chỉ dùng được một lần. */
    take(kind, token) {
      const row = get('DELETE FROM tokens WHERE hash = ? AND kind = ? RETURNING user_id, expires_at', sha256(String(token)), kind);
      if (!row || row.expires_at <= now()) throw new ShopError('login_link_invalid', 401);
      return row.user_id;
    },
    clear: (userId) => run('DELETE FROM tokens WHERE user_id = ?', userId),
  };
  const coupons = createCoupons({ get, all, run, tx, now, logAdmin });

  return {
    // ---- Tài khoản ----
    accounts: createAccounts({ get, run, tx, vault, now, tokens, logAdmin }),
    users: createUsers({ get, all, run, tx, now, tokens, logAdmin, orderSummary }),
    upsertUser({ id, first_name = '', username = '' }) {
      run(`INSERT INTO users (id, first_name, username, created_at) VALUES (?,?,?,?)
           ON CONFLICT (id) DO UPDATE SET first_name = excluded.first_name, username = excluded.username`,
        id, first_name, username, now());
      return get('SELECT * FROM users WHERE id = ?', id);
    },
    issueToken: tokens.issue,
    peekToken: tokens.peek,
    useLoginToken: (token) => tokens.take('login', token),
    /** Người dùng của phiên, kèm `session` là loại phiên. */
    sessionUser(token) {
      return get(`SELECT u.*, t.kind AS session FROM tokens t JOIN users u ON u.id = t.user_id
                  WHERE t.hash = ? AND t.kind IN ('session', 'web_session') AND t.expires_at > ?`, sha256(token), now());
    },
    endSession: (token) => run(`DELETE FROM tokens WHERE hash = ? AND kind IN ('session', 'web_session')`, sha256(token)),

    // ---- Cửa hàng ----
    products: () => all(`${PRODUCT_SQL} WHERE p.active = 1 ORDER BY (stock = 0), p.category, p.id DESC`)
      .map(({ ref, name, category, description, icon, price, stock, by_unit: byUnit, price_from: from, price_to: to }) => ({
        ref, name, category, description, icon, stock, by_unit: !!byUnit,
        price: byUnit ? from ?? price : price, // giá thấp nhất đang có
        price_to: byUnit ? to ?? price : price,
      })),
    /** Các món còn hàng của sản phẩm cho chọn từng món. Chỉ trả về phần công khai, không bao giờ có nội dung hàng. */
    units(ref, query = {}) {
      const product = get('SELECT id, price FROM products WHERE ref = ? AND active = 1 AND by_unit = 1', String(ref));
      if (!product) throw new ShopError('not_found', 404);
      const str = (v) => (typeof v === 'string' ? v : '');
      const num = (v, otherwise) => (/^\d{1,12}$/.test(str(v)) ? Number(v) : otherwise);
      const label = str(query.label);
      const where = `FROM stock WHERE product_id = :id AND order_id IS NULL AND instr(COALESCE(label_key, ''), :q) > 0
        AND (:label = '' OR label = :label) AND COALESCE(price, :base) BETWEEN :low AND :high`;
      const args = { id: product.id, base: product.price, q: fold(str(query.q)).trim(), label, low: num(query.from, 0), high: num(query.to, MAX_PRICE) };
      // instr với chuỗi rỗng luôn bằng 1, nên không gõ gì thì ra tất cả.
      const { found } = get(`SELECT COUNT(*) AS found ${where}`, args);
      const pages = Math.max(1, Math.ceil(found / UNITS_PER_PAGE));
      const page = Math.min(num(query.page, 0), pages - 1);
      const order = { price: 'cost, id', expensive: 'cost DESC, id', new: 'id DESC' }[['expensive', 'new'].includes(query.sort) ? query.sort : 'price'];
      const facets = all(`SELECT label, COUNT(*) AS count FROM stock WHERE product_id = ? AND order_id IS NULL AND label IS NOT NULL
                          GROUP BY label ORDER BY count DESC, label LIMIT ?`, product.id, MAX_FACETS + 1);
      return {
        units: all(`SELECT ref, label, COALESCE(price, :base) AS price, COALESCE(price, :base) AS cost ${where} ORDER BY ${order} LIMIT :limit OFFSET :skip`,
          { ...args, limit: UNITS_PER_PAGE, skip: page * UNITS_PER_PAGE }).map(({ cost, ...unit }) => unit),
        found, page, pages,
        facets: facets.length > 1 && facets.length <= MAX_FACETS ? facets.sort((a, b) => a.label.localeCompare(b.label, 'vi', { numeric: true })) : [], // quá nhiều giá trị thì để khách gõ tìm
      };
    },
    info: () => ({
      ...JSON.parse(get(`SELECT value FROM meta WHERE key = 'info'`)?.value ?? '{"telegram":"","contact":"","policy":""}'),
      hold_minutes: HOLD_MS / 60_000,
      retention_days: retentionDays,
    }),
    recent: () => all(`SELECT o.product_name, o.paid_at, u.first_name FROM orders o JOIN users u ON u.id = o.user_id
                       WHERE o.status = 'paid' ORDER BY o.paid_at DESC LIMIT 5`)
      .map((r) => ({ buyer: mask(r.first_name), product: r.product_name, at: r.paid_at })),

    checkout(userId, body, { vietqr }) {
      const ref = text(body.ref, 20, 'invalid_product');
      const picked = Array.isArray(body.units) ? [...new Set(body.units.map(String))] : null;
      const qty = int(picked ? picked.length : body.qty, 1, MAX_QTY, 'invalid_qty');
      const key = text(body.idempotency_key, 80, 'invalid_idempotency_key');
      const couponCode = normalizeCoupon(body.coupon) || null;
      const { method } = body;
      if (method !== 'wallet' && method !== 'vietqr') throw new ShopError('invalid_method');
      // Tài khoản web tạo được hàng loạt, nên không được giữ hàng khi chưa trả tiền.
      if (method === 'vietqr' && userId < 0) throw new ShopError('wallet_only', 403);
      if (method === 'vietqr' && !vietqr) throw new ShopError('method_unavailable', 409);

      return tx((emit) => {
        const same = get(`SELECT o.*, p.ref FROM orders o JOIN products p ON p.id = o.product_id
                          WHERE o.user_id = ? AND o.idem_key = ?`, userId, key);
        if (same) {
          if (same.ref !== ref || same.qty !== qty || same.method !== method || same.coupon_code !== couponCode) throw new ShopError('idempotency_conflict', 409);
          return orderDetail(same);
        }
        expireDue();
        const product = get('SELECT * FROM products WHERE ref = ? AND active = 1', ref);
        if (!product) throw new ShopError('not_found', 404);
        // Trang cũ còn mở từ trước khi sản phẩm đổi cách bán thì phải tải lại.
        if (!!picked !== !!product.by_unit) throw new ShopError('product_changed', 409);
        const units = picked
          ? picked.map((unitRef) => get(`SELECT id, ref, COALESCE(price, ?) AS price FROM stock
                                         WHERE ref = ? AND product_id = ? AND order_id IS NULL`, product.price, unitRef, product.id)).filter(Boolean)
          : all('SELECT id FROM stock WHERE product_id = ? AND order_id IS NULL ORDER BY id LIMIT ?', product.id, qty);
        // Báo lại những món còn mua được cùng giá hiện tại, để giao diện sửa lại lựa chọn.
        const available = picked ? { units: units.map((u) => ({ ref: u.ref, price: u.price })) } : {};
        if (picked && units.length < qty) throw new ShopError('unit_taken', 409, available);
        const subtotal = picked ? units.reduce((sum, u) => sum + u.price, 0) : product.price * qty;
        if (subtotal > MAX_AMOUNT) throw new ShopError('invalid_qty');
        const { coupon = null, discount = 0 } = couponCode ? coupons.apply(userId, couponCode, product, subtotal) : {};
        const amount = subtotal - discount;
        if (body.expected_amount !== amount) throw new ShopError('price_changed', 409, { amount, ...available });
        // Mỗi khách chỉ có một đơn chờ chuyển khoản, để không ai giữ hết hàng.
        if (method === 'vietqr') {
          const pending = get(`SELECT code FROM orders WHERE user_id = ? AND status = 'pending'`, userId);
          if (pending) throw new ShopError('pending_payment', 409, { order_code: pending.code });
          if (qty > HOLD_MAX_QTY) throw new ShopError('hold_limit', 409, { max: HOLD_MAX_QTY });
          const unpaid = get(`SELECT COUNT(*) AS n FROM orders
                              WHERE user_id = ? AND status IN ('cancelled','expired') AND created_at > ?`, userId, now() - DAY).n;
          if (unpaid >= UNPAID_PER_DAY) throw new ShopError('too_many_unpaid', 429);
        }
        if (units.length < qty) throw new ShopError('out_of_stock', 409);

        const paid = method === 'wallet';
        const code = makeCode('DH', 8);
        const { lastInsertRowid: id } = run(
          `INSERT INTO orders (code, user_id, product_id, product_name, qty, amount, method, status, idem_key, created_at, expires_at, paid_at,
                               coupon_id, coupon_code, discount)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          code, userId, product.id, product.name, qty, amount, method, paid ? 'paid' : 'pending', key, now(),
          paid ? null : now() + HOLD_MS, paid ? now() : null, coupon?.id ?? null, coupon?.code ?? null, discount);
        for (const u of units) run('UPDATE stock SET order_id = ? WHERE id = ?', id, u.id);
        const order = get('SELECT * FROM orders WHERE id = ?', id);
        if (paid) {
          changeBalance(userId, -amount, 'purchase', code);
          sold(emit, order);
        }
        return orderDetail(order);
      });
    },

    /** Khách xem trước mã giảm giá cho một sản phẩm. */
    checkCoupon: (userId, code, productRef) => tx(() => {
      expireDue(); // đơn chờ đã quá hạn phải trả lượt dùng mã trước khi đếm
      return coupons.check(userId, code, productRef);
    }),

    orders: (userId) => all('SELECT * FROM orders WHERE user_id = ? ORDER BY id DESC LIMIT 100', userId).map(orderSummary),
    order(userId, code) {
      tx(expireDue);
      return orderDetail(ownOrder(userId, code));
    },
    cancelOrder: (userId, code) => tx(() => {
      const order = ownOrder(userId, code);
      if (order.status !== 'pending') throw new ShopError('not_cancellable', 409);
      release(order, 'cancelled');
      return orderDetail(ownOrder(userId, code));
    }),
    claimWarranty(userId, code, message) {
      const msg = text(message, 1000, 'invalid_message');
      return tx((emit) => {
        const order = ownOrder(userId, code);
        if (order.status !== 'paid' || order.refunded >= order.amount) throw new ShopError('not_claimable', 409);
        if (order.warranty_status === 'open') throw new ShopError('warranty_open', 409);
        run(`UPDATE orders SET warranty_status = 'open', warranty_message = ?, warranty_reply = NULL, warranty_at = ? WHERE id = ?`,
          vault.seal(msg, warrantyContext(order.code)), now(), order.id);
        emit('warranty_opened', { code: order.code });
        return orderDetail(ownOrder(userId, code));
      });
    },

    // ---- Ví và chuyển khoản ----
    wallet: (userId) => ({
      balance: get('SELECT balance FROM users WHERE id = ?', userId).balance,
      history: all('SELECT id, delta, balance_after, reason, ref, created_at FROM ledger WHERE user_id = ? ORDER BY id DESC LIMIT 50', userId),
    }),
    createTopup(userId, amount) {
      int(amount, MIN_TOPUP, MAX_AMOUNT, 'invalid_amount');
      const code = makeCode('NAP', 8);
      run('INSERT INTO topups (code, user_id, amount, created_at) VALUES (?,?,?,?)', code, userId, amount, now());
      return { code, amount, received: 0 };
    },
    topup(userId, code) {
      const t = get('SELECT code, amount, received FROM topups WHERE code = ? AND user_id = ?', String(code), userId);
      if (!t) throw new ShopError('not_found', 404);
      return t;
    },

    receiveTransfer: (transfer) => tx((emit) => applyTransfer(emit, transfer)),
    expire: () => tx(expireDue),

    /** Xóa hẳn nội dung hàng và bảo hành của đơn cũ. Trả về số đơn đã xóa. */
    purge() {
      if (!retentionDays) return 0;
      const count = tx(() => {
        const due = all(`SELECT id FROM orders WHERE status = 'paid' AND warranty_status IS NOT 'open'
                           AND MAX(paid_at, COALESCE(warranty_at, 0)) <= ?
                           AND (purged_at IS NULL OR purged_at < warranty_at)`, now() - retentionDays * DAY);
        for (const { id } of due) {
          run(`UPDATE stock SET content = '' WHERE order_id = ?`, id);
          run('UPDATE orders SET warranty_message = NULL, warranty_reply = NULL, purged_at = ? WHERE id = ?', now(), id);
        }
        return due.length;
      });
      // WAL còn giữ trang cũ cho tới khi được dồn vào file chính.
      if (count) db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      return count;
    },

    // ---- Quản trị ----
    admin: {
      overview: () => ({
        products: all(`${PRODUCT_SQL} WHERE p.deleted = 0 ORDER BY p.active DESC, p.id DESC`),
        orders: all(`SELECT o.*, u.first_name, u.username FROM orders o JOIN users u ON u.id = o.user_id
                     ORDER BY (o.warranty_status IS 'open') DESC, o.id DESC LIMIT 100`)
          .map((o) => ({
            ...orderSummary(o), user_id: o.user_id, buyer: o.first_name, username: o.username,
            ...warrantyTexts(o),
          })),
        log: all(`SELECT l.id, l.admin_id, u.first_name AS admin, l.action, l.target, l.detail, l.created_at
                  FROM admin_log l JOIN users u ON u.id = l.admin_id ORDER BY l.id DESC LIMIT 200`),
        transfers: all('SELECT * FROM bank_tx ORDER BY created_at DESC LIMIT 50'),
        revenue: get(`SELECT COALESCE(SUM(amount - refunded), 0) AS total, COALESCE(SUM(refunded), 0) AS refunded, COUNT(*) AS count
                      FROM orders WHERE status = 'paid'`),
      }),
      stats: (days) => salesStats({ get, all, now }, days),
      logAction: (adminId, action, target, detail) => logAdmin(adminId, action, target, detail),
      /**
       * Đặt số dư ví của khách thành một số mới. `current` là số dư quản trị viên đang nhìn thấy:
       * nếu tiền vừa về hoặc khách vừa mua trong lúc đó thì từ chối, để không xóa mất khoản ấy.
       * Lý do được lưu vào sổ cái và gửi cho khách.
       */
      adjustBalance(adminId, id, body) {
        const reason = text(body.reason, 200, 'invalid_reason');
        const target = int(body.balance, 0, MAX_BALANCE, 'invalid_balance');
        return tx((emit) => {
          const user = get('SELECT id, balance, first_name, username FROM users WHERE id = ?', Number(id));
          if (!user) throw new ShopError('not_found', 404);
          if (body.current !== user.balance) throw new ShopError('balance_changed', 409, { balance: user.balance });
          const delta = target - user.balance;
          if (!delta) throw new ShopError('balance_same');
          changeBalance(user.id, delta, 'adjust', reason);
          const sign = delta > 0 ? '+' : '';
          logAdmin(adminId, 'balance_adjust', `${user.first_name || user.username || 'Khách'} (ID ${user.id})`,
            `${user.balance}đ → ${target}đ (${sign}${delta}đ), lý do: ${reason}`);
          emit('balance_adjusted', { adminId, userId: user.id, before: user.balance, balance: target, delta, reason });
          return { id: user.id, balance: target, delta, notified: user.id > 0 };
        });
      },
      coupons: () => {
        tx(expireDue);
        return coupons.admin.list();
      },
      createCoupon: coupons.admin.create,
      setCouponActive: coupons.admin.setActive,
      saveInfo: (adminId, body) => tx(() => {
        const telegram = text(body.telegram, 33, 'invalid_telegram', { optional: true }).replace(/^@/, '');
        if (telegram && !/^\w{5,32}$/.test(telegram)) throw new ShopError('invalid_telegram');
        const info = {
          telegram,
          contact: text(body.contact, 500, 'invalid_contact', { optional: true }),
          policy: text(body.policy, 10_000, 'invalid_policy', { optional: true }),
        };
        run(`INSERT INTO meta (key, value) VALUES ('info', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`, JSON.stringify(info));
        logAdmin(adminId, 'info_update', 'Chính sách & liên hệ');
        return info;
      }),
      /**
       * Hoàn tiền vào ví, một phần hoặc toàn bộ. `refunded` là tổng đã hoàn mà quản trị viên
       * đang nhìn thấy: bấm đúp hay hai người cùng hoàn thì lần sau bị từ chối.
       */
      refund(adminId, code, body) {
        const reason = text(body.reason, 1000, 'invalid_reason');
        return tx((emit) => {
          const order = get(`SELECT * FROM orders WHERE code = ? AND status = 'paid'`, String(code));
          if (!order) throw new ShopError('not_found', 404);
          if (body.refunded !== order.refunded) throw new ShopError('refund_changed', 409);
          const amount = int(body.amount, 1, order.amount - order.refunded, 'invalid_refund');
          changeBalance(order.user_id, amount, 'refund', order.code);
          run('UPDATE orders SET refunded = refunded + ? WHERE id = ?', amount, order.id);
          if (order.warranty_status === 'open') {
            run(`UPDATE orders SET warranty_status = 'resolved', warranty_reply = ?, warranty_at = ? WHERE id = ?`,
              vault.seal(`Đã hoàn ${amount.toLocaleString('vi-VN')}đ vào ví. ${reason}`, warrantyContext(order.code)), now(), order.id);
          }
          logAdmin(adminId, 'refund', order.code, `${amount}đ, lý do: ${reason}`);
          emit('order_refunded', { adminId, userId: order.user_id, code: order.code, amount, reason });
          return { code: order.code, refunded: order.refunded + amount };
        });
      },
      // adminId = null khi chạy từ dòng lệnh (seed), lúc đó không ghi nhật ký.
      createProduct: (adminId, body) => tx(() => {
        const ref = makeCode('P', 6);
        const fields = productInput(body);
        run('INSERT INTO products (name, category, description, icon, price, active, low_stock, by_unit, ref, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
          ...fields, ref, now());
        if (adminId) logAdmin(adminId, 'product_create', ref, `${fields[0]}, giá ${fields[4]}`);
        return { ref };
      }),
      updateProduct: (adminId, ref, body) => tx(() => {
        const old = liveProduct(ref);
        const fields = productInput(body);
        // Tắt giá riêng khi kho còn món có giá riêng thì món đắt sẽ bị bán theo giá chung.
        if (old.by_unit && body.by_unit !== true && get(`SELECT 1 FROM stock s LEFT JOIN orders o ON o.id = s.order_id
          WHERE s.product_id = ? AND s.price IS NOT NULL AND (s.order_id IS NULL OR o.status = 'pending') LIMIT 1`, old.id)) throw new ShopError('by_unit_in_use', 409);
        run('UPDATE products SET name=?, category=?, description=?, icon=?, price=?, active=?, low_stock=?, by_unit=? WHERE ref = ?', ...fields, String(ref));
        // Cùng thứ tự với productInput.
        const labels = {
          name: 'tên', category: 'danh mục', description: 'mô tả', icon: 'biểu tượng', price: 'giá', active: 'đang bán', low_stock: 'ngưỡng báo hết hàng', by_unit: 'khách chọn từng món',
        };
        const changes = Object.keys(labels).flatMap((key, i) => {
          if (old[key] === fields[i]) return [];
          return key === 'description' ? ['đổi mô tả'] : [`${labels[key]}: ${old[key]} → ${fields[i]}`];
        });
        if (changes.length) logAdmin(adminId, 'product_update', String(ref), changes.join('; '));
        return { ref };
      }),
      /** Ghi nhận tay một khoản chuyển khoản; txRef chống ghi trùng. */
      recordTransfer(adminId, { code, amount, txRef }) {
        const ref = text(txRef, 100, 'invalid_transaction');
        const content = text(code, 100, 'invalid_transaction');
        return tx((emit) => {
          const result = applyTransfer(emit, { txId: `manual:${ref}`, amount, content });
          if (!result.duplicate) {
            logAdmin(adminId, 'manual_transfer', result.matched_code || content, `${amount}đ, giao dịch ${ref}, kết quả ${result.outcome}`);
            emit('manual_transfer', { adminId, amount, code: result.matched_code || content });
          }
          return result;
        });
      },
      addStock(adminId, ref, lines) {
        const body = text(lines, MAX_UPLOAD, 'invalid_stock');
        return tx(() => {
          const product = liveProduct(ref);
          let items;
          if (product.by_unit) {
            const { units, errors } = parseUnitLines(body);
            // Sai một dòng thì không nhập dòng nào, để không phải dò xem dòng nào đã vào kho.
            if (errors.length) throw new ShopError('bad_lines', 400, { count: errors.length, lines: errors.slice(0, 20) });
            items = units;
          } else {
            items = body.split(/\r?\n/).map((s) => s.trim()).filter(Boolean).map((content) => ({ content }));
          }
          const insert = db.prepare('INSERT INTO stock (product_id, content, created_at, ref, label, label_key, price) VALUES (?,?,?,?,?,?,?)');
          for (const { content, label = null, price = null } of items) {
            insert.run(product.id, vault.seal(content, stockContext(product.id)), now(), makeCode('U', 10), label, label && fold(label), price);
          }
          if (adminId) logAdmin(adminId, 'stock_add', String(ref), `${items.length} đơn vị`);
          return { added: items.length };
        });
      },
      /** Xem lại nội dung kho. Mỗi lần mở được ghi nhật ký, nhưng tải lại trong 10 phút thì không ghi thêm. */
      listStock: (adminId, ref, sold = false) => tx(() => {
        const product = liveProduct(ref);
        const rows = all(`SELECT s.id, s.content, s.label, s.price, s.created_at, o.code AS order_code, o.paid_at FROM stock s LEFT JOIN orders o ON o.id = s.order_id
                          WHERE s.product_id = ? AND (o.status IS 'paid') = ? ORDER BY s.id DESC LIMIT ?`,
        product.id, sold ? 1 : 0, sold ? SOLD_LIST_MAX : -1);
        const recent = get(`SELECT 1 FROM admin_log WHERE admin_id = ? AND action = 'stock_view' AND target = ? AND created_at > ?`,
          adminId, product.ref, now() - 10 * 60_000);
        if (!recent) logAdmin(adminId, 'stock_view', product.ref, product.name);
        return rows.map(({ content, ...row }) => ({
          ...row,
          content: content ? vault.open(content, stockContext(product.id)) : null, // null: đã xóa theo hạn lưu
        }));
      }),
      updateStock(adminId, ref, id, body) {
        const content = text(body, 10_000, 'invalid_stock');
        return tx(() => {
          const product = liveProduct(ref);
          const unit = get('SELECT id, order_id FROM stock WHERE id = ? AND product_id = ?', Number(id), product.id);
          if (!unit) throw new ShopError('not_found', 404);
          if (unit.order_id) throw new ShopError('stock_taken', 409);
          // Sản phẩm chọn từng món thì sửa cả dòng theo đúng định dạng lúc nhập.
          const { error, ...fields } = product.by_unit ? parseUnitLine(content) : { content };
          if (error) throw new ShopError('bad_lines', 400, { count: 1, lines: [{ line: 1, error }] });
          run('UPDATE stock SET content = ?, label = ?, label_key = ?, price = ? WHERE id = ?',
            vault.seal(fields.content, stockContext(product.id)), fields.label ?? null, fields.label ? fold(fields.label) : null, fields.price ?? null, unit.id);
          logAdmin(adminId, 'stock_update', product.ref, `${product.name}, mã kho ${unit.id}`);
          return { id: unit.id };
        });
      },
      /** Đổi giá nhiều món một lúc. Món vừa được mua hoặc đang giữ cho một đơn thì bỏ qua. */
      priceStock(adminId, ref, body) {
        const wanted = unitIds(body.ids);
        const price = int(body.price, MIN_PRICE, MAX_AMOUNT, 'invalid_price');
        return tx(() => {
          const product = liveProduct(ref);
          if (!product.by_unit) throw new ShopError('product_changed', 409);
          let changed = 0;
          for (const id of wanted) {
            changed += run('UPDATE stock SET price = ? WHERE id = ? AND product_id = ? AND order_id IS NULL', price, id, product.id).changes;
          }
          if (changed) logAdmin(adminId, 'stock_price', product.ref, `${product.name}, ${changed} đơn vị thành ${price}đ`);
          return { changed, skipped: wanted.size - changed };
        });
      },
      /** Xóa hàng chưa bán. Món vừa được mua hoặc đang giữ cho một đơn thì bỏ qua. */
      deleteStock(adminId, ref, ids) {
        const wanted = unitIds(ids);
        return tx(() => {
          const product = liveProduct(ref);
          let deleted = 0;
          for (const id of wanted) {
            deleted += run('DELETE FROM stock WHERE id = ? AND product_id = ? AND order_id IS NULL', id, product.id).changes;
          }
          if (deleted) logAdmin(adminId, 'stock_delete', product.ref, `${product.name}, ${deleted} đơn vị`);
          return { deleted, skipped: wanted.size - deleted };
        });
      },
      /** Xóa sản phẩm và hàng chưa bán. Đơn cũ và hàng khách đã mua vẫn giữ nguyên. */
      deleteProduct: (adminId, ref) => tx(() => {
        expireDue();
        const product = liveProduct(ref);
        if (get(`SELECT 1 FROM orders WHERE product_id = ? AND status = 'pending'`, product.id)) throw new ShopError('product_pending', 409);
        const deleted = run('DELETE FROM stock WHERE product_id = ? AND order_id IS NULL', product.id).changes;
        run('UPDATE products SET deleted = 1, active = 0 WHERE id = ?', product.id);
        logAdmin(adminId, 'product_delete', product.ref, `${product.name}, kèm ${deleted} đơn vị chưa bán`);
        return { deleted };
      }),
      resolveWarranty(adminId, code, reply) {
        const msg = text(reply, 4000, 'invalid_message');
        return tx((emit) => {
          const order = get(`SELECT * FROM orders WHERE code = ? AND warranty_status = 'open'`, String(code));
          if (!order) throw new ShopError('not_found', 404);
          run(`UPDATE orders SET warranty_status = 'resolved', warranty_reply = ?, warranty_at = ? WHERE id = ?`,
            vault.seal(msg, warrantyContext(order.code)), now(), order.id);
          logAdmin(adminId, 'warranty_reply', order.code);
          emit('warranty_resolved', { userId: order.user_id, code: order.code });
          return { code: order.code };
        });
      },
    },
  };
}
