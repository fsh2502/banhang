import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { stockContext, warrantyContext } from './vault.js';

function migrate(db, vault) {
  const { user_version: version } = db.prepare('PRAGMA user_version').get();
  if (version < 1) migrateTo1(db, vault);
  if (version < 2) {
    // Phiên bản 2: hoàn tiền và ngưỡng báo sắp hết hàng.
    db.exec(`
      BEGIN IMMEDIATE;
      ALTER TABLE orders ADD COLUMN refunded INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE products ADD COLUMN low_stock INTEGER NOT NULL DEFAULT 3;
      PRAGMA user_version = 2;
      COMMIT;
    `);
  }
  if (version < 3) {
    // Phiên bản 3: xóa sản phẩm. Dòng sản phẩm được giữ lại vì đơn cũ còn trỏ tới nó.
    db.exec(`
      BEGIN IMMEDIATE;
      ALTER TABLE products ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0;
      PRAGMA user_version = 3;
      COMMIT;
    `);
  }
  if (version < 4) {
    // Phiên bản 4: tài khoản web. Bảng tokens được tạo lại để bỏ giới hạn loại mã cũ.
    db.exec(`
      BEGIN IMMEDIATE;
      CREATE TABLE accounts (
        username TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL UNIQUE REFERENCES users(id),
        password TEXT NOT NULL,               -- đã băm bằng scrypt rồi mã hóa bằng DATA_KEY
        created_at INTEGER NOT NULL
      );
      CREATE TABLE tokens_new (
        hash TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        user_id INTEGER NOT NULL REFERENCES users(id),
        expires_at INTEGER NOT NULL
      );
      INSERT INTO tokens_new SELECT hash, kind, user_id, expires_at FROM tokens;
      DROP TABLE tokens;
      ALTER TABLE tokens_new RENAME TO tokens;
      PRAGMA user_version = 4;
      COMMIT;
    `);
  }
  if (version < 5) {
    // Phiên bản 5: khóa tài khoản khách. blocked là thời điểm khóa, 0 nếu không khóa.
    db.exec(`
      BEGIN IMMEDIATE;
      ALTER TABLE users ADD COLUMN blocked INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE users ADD COLUMN block_reason TEXT NOT NULL DEFAULT '';
      CREATE INDEX IF NOT EXISTS topups_user ON topups(user_id);
      PRAGMA user_version = 5;
      COMMIT;
    `);
  }
  if (version < 6) {
    // Phiên bản 6: sản phẩm cho khách chọn từng món. label và price là phần công khai nên không mã hóa.
    db.exec(`
      BEGIN IMMEDIATE;
      ALTER TABLE products ADD COLUMN by_unit INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE stock ADD COLUMN ref TEXT;        -- mã công khai để khách chọn đúng món
      ALTER TABLE stock ADD COLUMN label TEXT;      -- thông tin khách tìm kiếm trước khi mua
      ALTER TABLE stock ADD COLUMN label_key TEXT;  -- label đã bỏ dấu, dùng để tìm
      ALTER TABLE stock ADD COLUMN price INTEGER;   -- NULL: bán theo giá chung của sản phẩm
      UPDATE stock SET ref = 'U' || hex(randomblob(6));
      CREATE UNIQUE INDEX stock_ref ON stock(ref);
      PRAGMA user_version = 6;
      COMMIT;
    `);
  }
  if (version < 7) {
    // Phiên bản 7: mã giảm giá. orders.amount vẫn là số tiền khách thật sự trả, đã trừ discount.
    db.exec(`
      BEGIN IMMEDIATE;
      CREATE TABLE coupons (
        id INTEGER PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,                 -- chữ in hoa, không dấu cách
        kind TEXT NOT NULL CHECK (kind IN ('percent','amount')),
        value INTEGER NOT NULL CHECK (value > 0),  -- phần trăm, hoặc số tiền
        max_discount INTEGER,                      -- trần cho loại phần trăm; NULL là không giới hạn
        min_order INTEGER NOT NULL DEFAULT 0,
        product_id INTEGER REFERENCES products(id), -- NULL: mọi sản phẩm
        max_uses INTEGER,                          -- NULL: không giới hạn
        per_user INTEGER NOT NULL DEFAULT 1,       -- 0: không giới hạn
        telegram_only INTEGER NOT NULL DEFAULT 1,
        expires_at INTEGER,
        active INTEGER NOT NULL DEFAULT 1,
        note TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL
      );
      ALTER TABLE orders ADD COLUMN coupon_id INTEGER REFERENCES coupons(id);
      ALTER TABLE orders ADD COLUMN coupon_code TEXT;
      ALTER TABLE orders ADD COLUMN discount INTEGER NOT NULL DEFAULT 0;
      CREATE INDEX orders_coupon ON orders(coupon_id, status);
      CREATE INDEX orders_paid ON orders(status, paid_at);
      PRAGMA user_version = 7;
      COMMIT;
    `);
  }
}

/** Phiên bản 1: mã hóa kho và nội dung bảo hành, thêm nhật ký quản trị và mốc xóa dữ liệu. */
function migrateTo1(db, vault) {
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(`
      ALTER TABLE orders ADD COLUMN warranty_at INTEGER;  -- lần cuối nội dung bảo hành thay đổi
      ALTER TABLE orders ADD COLUMN purged_at INTEGER;    -- lúc xóa nội dung hàng đã giao
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE admin_log (
        id INTEGER PRIMARY KEY,
        admin_id INTEGER NOT NULL REFERENCES users(id),
        action TEXT NOT NULL,
        target TEXT NOT NULL,
        detail TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL
      );
    `);
    const setStock = db.prepare('UPDATE stock SET content = ? WHERE id = ?');
    for (const s of db.prepare('SELECT id, product_id, content FROM stock').all()) {
      setStock.run(vault.seal(s.content, stockContext(s.product_id)), s.id);
    }
    const setWarranty = db.prepare('UPDATE orders SET warranty_message = ?, warranty_reply = ?, warranty_at = paid_at WHERE id = ?');
    for (const o of db.prepare('SELECT id, code, warranty_message AS m, warranty_reply AS r FROM orders WHERE warranty_status IS NOT NULL').all()) {
      const seal = (text) => (text == null ? null : vault.seal(text, warrantyContext(o.code)));
      setWarranty.run(seal(o.m), seal(o.r), o.id);
    }
    db.prepare('INSERT INTO meta VALUES (?, ?)').run('key_check', vault.seal('ok', 'key_check'));
    db.exec('PRAGMA user_version = 1');
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  // Ghi lại cả file để không còn bản chữ thường cũ trong các trang trống và trong WAL.
  db.exec('VACUUM');
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
}

export function openDb(path, vault) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA secure_delete = ON;              -- ghi đè số 0 lên dữ liệu đã xóa
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY,               -- Telegram ID
      first_name TEXT NOT NULL DEFAULT '',
      username TEXT NOT NULL DEFAULT '',
      balance INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0),
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY,
      ref TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      icon TEXT NOT NULL DEFAULT '📦',
      price INTEGER NOT NULL CHECK (price > 0),
      active INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL REFERENCES users(id),
      product_id INTEGER NOT NULL REFERENCES products(id),
      product_name TEXT NOT NULL,
      qty INTEGER NOT NULL CHECK (qty > 0),
      amount INTEGER NOT NULL CHECK (amount > 0),
      method TEXT NOT NULL CHECK (method IN ('wallet','vietqr')),
      status TEXT NOT NULL CHECK (status IN ('pending','paid','cancelled','expired')),
      idem_key TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER,
      paid_at INTEGER,
      warranty_status TEXT CHECK (warranty_status IN ('open','resolved')),
      warranty_message TEXT,
      warranty_reply TEXT,
      UNIQUE (user_id, idem_key)
    );
    CREATE INDEX IF NOT EXISTS orders_status ON orders(status, expires_at);

    -- Mỗi dòng là một đơn vị hàng. order_id khác NULL nghĩa là đã giữ chỗ hoặc đã bán.
    CREATE TABLE IF NOT EXISTS stock (
      id INTEGER PRIMARY KEY,
      product_id INTEGER NOT NULL REFERENCES products(id),
      content TEXT NOT NULL,
      order_id INTEGER REFERENCES orders(id),
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS stock_free ON stock(product_id, order_id);
    CREATE INDEX IF NOT EXISTS stock_order ON stock(order_id);

    CREATE TABLE IF NOT EXISTS topups (
      id INTEGER PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL REFERENCES users(id),
      amount INTEGER NOT NULL,
      received INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    -- Sổ cái: mọi thay đổi số dư đều có một dòng ở đây.
    CREATE TABLE IF NOT EXISTS ledger (
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id),
      delta INTEGER NOT NULL,
      balance_after INTEGER NOT NULL,
      reason TEXT NOT NULL,
      ref TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS ledger_user ON ledger(user_id, id);
    -- tx_id là khóa chính nên một giao dịch ngân hàng không thể được cộng hai lần.
    CREATE TABLE IF NOT EXISTS bank_tx (
      tx_id TEXT PRIMARY KEY,
      amount INTEGER NOT NULL,
      content TEXT NOT NULL,
      matched_code TEXT,
      outcome TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS tokens (
      hash TEXT PRIMARY KEY,
      kind TEXT NOT NULL CHECK (kind IN ('session','login')),
      user_id INTEGER NOT NULL REFERENCES users(id),
      expires_at INTEGER NOT NULL
    );
  `);
  migrate(db, vault);
  try {
    vault.open(db.prepare(`SELECT value FROM meta WHERE key = 'key_check'`).get().value, 'key_check');
  } catch {
    db.close();
    throw new Error('DATA_KEY không khớp với database này. Hãy dùng lại đúng khóa cũ.');
  }
  return db;
}
