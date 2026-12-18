import { randomInt } from 'node:crypto';
import { ShopError } from './errors.js';
import { checkPassword, hashPassword, verifyPassword } from './password.js';

const context = (username) => `password:${username}`;
const normalize = (username) => (typeof username === 'string' ? username.trim().toLowerCase() : '');

/**
 * Tài khoản web (tên đăng nhập + mật khẩu). Khách chưa có Telegram mang ID âm, nên không
 * bao giờ trùng với Telegram ID. Khi liên kết, mọi thứ của họ được gộp vào người dùng Telegram
 * và tên đăng nhập từ đó trỏ tới người dùng ấy: mỗi khách chỉ còn một ví.
 */
export function createAccounts({ get, run, tx, vault, now, tokens, logAdmin }) {
  const find = (username) => get('SELECT * FROM accounts WHERE username = ?', username);
  const usernameOf = (userId) => get('SELECT username FROM accounts WHERE user_id = ?', userId)?.username ?? null;
  const savePassword = (username, hashed) =>
    run('UPDATE accounts SET password = ? WHERE username = ?', vault.seal(hashed, context(username)), username);

  async function login(username, password) {
    const account = find(normalize(username));
    const ok = await verifyPassword(password, account && vault.open(account.password, context(account.username)));
    if (!ok) throw new ShopError('bad_credentials', 401);
    // Chỉ báo bị khóa khi đã đúng mật khẩu, để người lạ không dò ra được.
    const user = get('SELECT blocked, block_reason FROM users WHERE id = ?', account.user_id);
    if (user?.blocked) throw new ShopError('account_blocked', 403, { reason: user.block_reason });
    return account.user_id;
  }

  return {
    normalize,
    usernameOf,
    login,

    async register(username, password) {
      const name = normalize(username);
      if (!/^[a-z0-9_]{5,32}$/.test(name)) throw new ShopError('invalid_username');
      checkPassword(password, name);
      if (find(name)) throw new ShopError('username_taken', 409);
      const hashed = await hashPassword(password);
      return tx(() => {
        if (find(name)) throw new ShopError('username_taken', 409); // có người vừa lấy tên này trong lúc băm
        let id;
        do id = -randomInt(1e9, 1e12); while (get('SELECT 1 FROM users WHERE id = ?', id));
        run('INSERT INTO users (id, first_name, created_at) VALUES (?,?,?)', id, name, now());
        run('INSERT INTO accounts (username, user_id, password, created_at) VALUES (?,?,?,?)',
          name, id, vault.seal(hashed, context(name)), now());
        return id;
      });
    },

    async changePassword(userId, current, password) {
      const name = usernameOf(userId);
      if (!name) throw new ShopError('not_found', 404);
      checkPassword(password, name);
      await login(name, current).catch((err) => { throw err.code === 'bad_credentials' ? new ShopError('wrong_password', 403) : err; });
      const hashed = await hashPassword(password);
      tx((emit) => {
        savePassword(name, hashed);
        tokens.clear(userId);
        emit('password_changed', { userId, username: name });
      });
    },

    /** Đặt lại mật khẩu bằng link một lần do bot hoặc quản trị cấp. */
    async reset(token, password) {
      const name = usernameOf(tokens.peek('reset', token).id);
      if (!name) throw new ShopError('login_link_invalid', 401);
      checkPassword(password, name);
      const hashed = await hashPassword(password);
      return tx((emit) => {
        const userId = tokens.take('reset', token);
        savePassword(name, hashed);
        tokens.clear(userId);
        emit('password_changed', { userId, username: name });
        return userId;
      });
    },

    /**
     * Gộp tài khoản web vào người dùng Telegram. Cần cả link mà bot gửi riêng cho chủ Telegram
     * lẫn mật khẩu web, nên chỉ người giữ được cả hai mới gộp được.
     */
    async link(token, username, password) {
      tokens.peek('link', token);
      const webId = await login(username, password);
      if (webId > 0) throw new ShopError('already_linked', 409);
      return tx((emit) => {
        const userId = tokens.take('link', token);
        if (usernameOf(userId)) throw new ShopError('telegram_has_account', 409);
        const web = get('SELECT balance FROM users WHERE id = ?', webId);
        const name = usernameOf(webId);
        if (!web || !name) throw new ShopError('already_linked', 409); // vừa được gộp ở nơi khác
        // idem_key chỉ cần khác nhau trong cùng một người, nên thêm đuôi để không đụng đơn sẵn có.
        run(`UPDATE orders SET user_id = ?, idem_key = idem_key || ? WHERE user_id = ?`, userId, `:${webId}`, webId);
        run('UPDATE topups SET user_id = ? WHERE user_id = ?', userId, webId);
        run('UPDATE ledger SET user_id = ? WHERE user_id = ?', userId, webId);
        run('UPDATE accounts SET user_id = ? WHERE user_id = ?', userId, webId);
        run('UPDATE users SET balance = balance + ? WHERE id = ?', web.balance, userId);
        tokens.clear(webId);
        run('DELETE FROM users WHERE id = ?', webId);
        emit('account_linked', { userId, username: name });
        return userId;
      });
    },

    /** Quản trị cấp link đặt lại mật khẩu cho khách. */
    issueReset: (adminId, userId) => tx((emit) => {
      const id = Number(userId);
      const name = usernameOf(id);
      if (!name) throw new ShopError('not_found', 404);
      logAdmin(adminId, 'password_reset', name);
      emit('password_reset_issued', { adminId, username: name });
      return tokens.issue('reset', id);
    }),
  };
}
