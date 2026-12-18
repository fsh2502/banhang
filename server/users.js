import { ShopError } from './errors.js';
import { fold } from './unitline.js';

const PER_PAGE = 30;
const FILTERS = {
  web: (u) => u.id < 0,
  telegram: (u) => u.id > 0,
  blocked: (u) => !!u.blocked,
};
const SORTS = {
  new: (a, b) => b.created_at - a.created_at,
  balance: (a, b) => b.balance - a.balance,
  spent: (a, b) => b.spent - a.spent,
};
const USER_SQL = `SELECT u.id, u.first_name, u.username, u.balance, u.created_at, u.blocked, u.block_reason, a.username AS login,
    COALESCE(o.paid, 0) AS paid, COALESCE(o.spent, 0) AS spent
  FROM users u LEFT JOIN accounts a ON a.user_id = u.id
  LEFT JOIN (SELECT user_id, COUNT(*) AS paid, SUM(amount - refunded) AS spent FROM orders WHERE status = 'paid' GROUP BY user_id) o ON o.user_id = u.id`;

/** Quản trị khách hàng: cả người dùng Telegram lẫn tài khoản web. */
export function createUsers({ get, all, run, tx, now, tokens, logAdmin, orderSummary }) {
  const wanted = (id) => {
    const user = Number.isSafeInteger(Number(id)) ? get(`${USER_SQL} WHERE u.id = ?`, Number(id)) : null;
    if (!user) throw new ShopError('not_found', 404);
    return user;
  };
  const label = (u) => `${u.login || u.first_name || 'Khách'} (ID ${u.id})`;

  return {
    list({ q = '', filter = '', sort = 'new', page = 0 } = {}) {
      const users = all(USER_SQL);
      const term = fold(q).trim().replace(/^@/, '');
      // Dán mã đơn hoặc mã nạp thì ra đúng khách của mã đó.
      const code = term.toUpperCase();
      const owner = term && (get('SELECT user_id FROM orders WHERE code = ?', code) ?? get('SELECT user_id FROM topups WHERE code = ?', code))?.user_id;
      const found = users
        .filter(Object.hasOwn(FILTERS, filter) ? FILTERS[filter] : () => true)
        .filter((u) => !term || u.id === owner || [u.first_name, u.username, u.login, u.id].some((v) => fold(v).includes(term)))
        .sort(Object.hasOwn(SORTS, sort) ? SORTS[sort] : SORTS.new);
      const pages = Math.max(1, Math.ceil(found.length / PER_PAGE));
      const at = Math.min(Math.max(Number.parseInt(page, 10) || 0, 0), pages - 1);
      return {
        users: found.slice(at * PER_PAGE, (at + 1) * PER_PAGE),
        found: found.length,
        page: at,
        pages,
        total: users.length,
        balance: users.reduce((sum, u) => sum + u.balance, 0),
      };
    },

    detail(id) {
      const user = wanted(id);
      return {
        ...user,
        orders: all('SELECT * FROM orders WHERE user_id = ? ORDER BY id DESC LIMIT 20', user.id).map(orderSummary),
        topups: all('SELECT code, amount, received, created_at FROM topups WHERE user_id = ? ORDER BY id DESC LIMIT 20', user.id),
        history: all('SELECT id, delta, reason, ref, created_at FROM ledger WHERE user_id = ? ORDER BY id DESC LIMIT 20', user.id),
      };
    },

    /** Khóa: đăng xuất mọi nơi và không dùng shop được nữa. Ví và đơn giữ nguyên, tiền về vẫn được cộng. */
    block(adminId, id, reason) {
      const why = typeof reason === 'string' ? reason.trim() : '';
      if (!why || why.length > 500) throw new ShopError('invalid_block_reason');
      return tx(() => {
        const user = wanted(id);
        run('UPDATE users SET blocked = ?, block_reason = ? WHERE id = ?', now(), why, user.id);
        tokens.clear(user.id);
        logAdmin(adminId, 'user_block', label(user), `lý do: ${why}`);
        return { id: user.id };
      });
    },
    unblock: (adminId, id) => tx(() => {
      const user = wanted(id);
      run(`UPDATE users SET blocked = 0, block_reason = '' WHERE id = ?`, user.id);
      logAdmin(adminId, 'user_unblock', label(user));
      return { id: user.id };
    }),

    /** Chỉ xóa được tài khoản web chưa từng có giao dịch, để sổ sách không bao giờ bị hụt. */
    remove: (adminId, id) => tx(() => {
      const user = wanted(id);
      const used = user.id > 0 || user.balance > 0
        || ['orders', 'topups', 'ledger'].some((table) => get(`SELECT 1 FROM ${table} WHERE user_id = ? LIMIT 1`, user.id));
      if (used) throw new ShopError('user_not_empty', 409);
      tokens.clear(user.id);
      run('DELETE FROM accounts WHERE user_id = ?', user.id);
      run('DELETE FROM users WHERE id = ?', user.id);
      logAdmin(adminId, 'user_delete', label(user));
      return { id: user.id };
    }),
  };
}
