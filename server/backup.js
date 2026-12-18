import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { gunzipSync, gzipSync } from 'node:zlib';
import { stockContext, warrantyContext } from './vault.js';

// shop-2026-12-18-06h.db.enc: bản lúc 6 giờ sáng (giờ Việt Nam). shop-2026-12-18.db.enc: bản theo ngày của phiên bản cũ.
const NAME = /^shop-(\d{4}-\d{2}-\d{2})(?:-(\d{2})h)?\.db\.enc$/;
const VN = 7 * 3_600_000;
export const BACKUP_HOURS = [1, 2, 3, 4, 6, 8, 12, 24];

function parse(name) {
  const [, day, hour] = NAME.exec(name);
  const date = day.split('-').reverse().join('/');
  return {
    id: hour ? `${day}-${hour}h` : day,
    day,
    label: hour ? `${hour}:00 ${date}` : date,
    // Bản theo ngày cũ xếp trước mọi bản có giờ của cùng ngày.
    sortKey: `${day}T${hour ?? ''}`,
    name,
  };
}
const CONTEXT = 'backup';

function checkDb(path) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const { quick_check: result } = db.prepare('PRAGMA quick_check').get();
    if (result !== 'ok') throw new Error(`Database hỏng: ${result}`);
  } finally {
    db.close();
  }
}

// Bản giải mã đầy đủ phải đi qua một file tạm, vì node:sqlite không dựng được database trong bộ nhớ.
// /dev/shm là ổ RAM trên Linux nên file tạm không chạm tới ổ đĩa.
const PLAIN_PREFIX = 'shop-giai-ma-';
const defaultScratch = () => (existsSync('/dev/shm') ? '/dev/shm' : tmpdir());

/** Ghi đè bằng số 0 rồi xóa, để nội dung không còn đọc lại được từ chỗ file từng nằm. */
function wipe(path) {
  try {
    writeFileSync(path, Buffer.alloc(statSync(path).size));
  } catch {
    // không có file thì thôi
  }
  rmSync(path, { force: true });
}

/** Giải mã mọi ô đang được mã hóa riêng mà trang web hiển thị: nội dung hàng và bảo hành. */
function revealAll(copy, vault) {
  copy.exec('BEGIN');
  try {
    const setStock = copy.prepare('UPDATE stock SET content = ? WHERE id = ?');
    for (const s of copy.prepare(`SELECT id, product_id, content FROM stock WHERE content != ''`).all()) {
      setStock.run(vault.open(s.content, stockContext(s.product_id)), s.id);
    }
    const setWarranty = copy.prepare('UPDATE orders SET warranty_message = ?, warranty_reply = ? WHERE id = ?');
    const open = (sealed, code) => (sealed == null ? null : vault.open(sealed, warrantyContext(code)));
    for (const o of copy.prepare('SELECT id, code, warranty_message, warranty_reply FROM orders WHERE warranty_message IS NOT NULL OR warranty_reply IS NOT NULL').all()) {
      setWarranty.run(open(o.warranty_message, o.code), open(o.warranty_reply, o.code), o.id);
    }
    // Bản này chỉ để xem. Hỏng dấu kiểm khóa để shop từ chối mở nếu ai đó lỡ dùng nó làm database thật.
    copy.prepare(`UPDATE meta SET value = 'ban-giai-ma-chi-de-xem' WHERE key = 'key_check'`).run();
    // Bảng tiện xem: mỗi món hàng kèm sản phẩm, trạng thái và đơn đã mua.
    copy.exec(`CREATE VIEW xem_kho_hang AS
      SELECT p.name AS san_pham, s.id AS ma_kho, s.label AS thong_tin, COALESCE(s.price, p.price) AS gia, s.content AS noi_dung,
             CASE WHEN s.order_id IS NULL THEN 'chưa bán' WHEN o.status = 'paid' THEN 'đã bán' ELSE 'đang giữ cho đơn' END AS trang_thai,
             o.code AS ma_don, datetime(o.paid_at / 1000, 'unixepoch', '+7 hours') AS ngay_ban
      FROM stock s JOIN products p ON p.id = s.product_id LEFT JOIN orders o ON o.id = s.order_id`);
    copy.exec('COMMIT');
  } catch (err) {
    copy.exec('ROLLBACK');
    throw err;
  }
}

/**
 * Sao lưu mỗi `everyHours` giờ (tính theo giờ Việt Nam), nén và mã hóa bằng DATA_KEY.
 * Giữ các bản của `keep` ngày gần nhất; keep = 0 là tắt sao lưu.
 */
export function createBackups({ db, vault, dir, keep, everyHours = 6, now = () => new Date(), scratchDir = defaultScratch() }) {
  const list = () => (existsSync(dir) ? readdirSync(dir).filter((f) => NAME.test(f)).map(parse).sort((a, b) => (a.sortKey < b.sortKey ? -1 : 1)) : []);
  const keepFiles = keep * (24 / everyHours);
  // Dọn file tạm còn sót nếu lần trước máy tắt ngang lúc đang tạo bản giải mã.
  if (existsSync(scratchDir)) {
    for (const f of readdirSync(scratchDir)) if (f.startsWith(PLAIN_PREFIX)) wipe(join(scratchDir, f));
  }
  return {
    /** Thời điểm của bản mới nhất để hiển thị, ví dụ "06:00 18/12/2026", hoặc null. */
    last: () => list().at(-1)?.label ?? null,
    /** Bản mới nhất: mã (ngày-giờ), nhãn, tên và đường dẫn file, hoặc null. */
    latest() {
      const b = list().at(-1);
      return b ? { ...b, file: join(dir, b.name) } : null;
    },
    /**
     * Bản giải mã đầy đủ của một bản sao lưu, trả về dạng bytes: mọi thứ trang web hiển thị đều đọc được,
     * kể cả nội dung hàng và bảo hành. Mật khẩu khách vẫn là mã băm đã mã hóa, vì không ai xem được mật khẩu, kể cả trên web.
     * File tạm luôn bị ghi đè bằng số 0 rồi xóa trước khi hàm này trả về, kể cả khi có lỗi.
     */
    plainCopy(file) {
      const path = join(scratchDir, `${PLAIN_PREFIX}${randomBytes(8).toString('hex')}.db`);
      const data = decryptBackup(vault, readFileSync(file));
      try {
        writeFileSync(path, data, { flag: 'wx', mode: 0o600 });
        data.fill(0);
        const copy = new DatabaseSync(path);
        try {
          // Nhật ký giao dịch và bảng tạm nằm trong bộ nhớ: không sinh thêm file nào cạnh file tạm.
          copy.exec('PRAGMA journal_mode = MEMORY; PRAGMA temp_store = MEMORY; PRAGMA secure_delete = ON;');
          revealAll(copy, vault);
        } finally {
          copy.close();
        }
        return readFileSync(path);
      } finally {
        data.fill(0);
        wipe(path);
        wipe(`${path}-journal`);
      }
    },
    /** Tạo bản của khung giờ hiện tại nếu chưa có. Trả về tên file, hoặc null nếu không cần làm gì. */
    run() {
      if (!keep) return null;
      const vn = new Date(now().getTime() + VN); // đọc bằng getUTC… là ra giờ Việt Nam
      const day = vn.toISOString().slice(0, 10);
      const hour = String(Math.floor(vn.getUTCHours() / everyHours) * everyHours).padStart(2, '0');
      const name = `shop-${day}-${hour}h.db.enc`;
      const target = join(dir, name);
      if (existsSync(target)) return null;
      mkdirSync(dir, { recursive: true });
      const raw = join(dir, 'tam-thoi.db');
      const partial = join(dir, 'tam-thoi.enc');
      try {
        rmSync(raw, { force: true });
        db.prepare('VACUUM INTO ?').run(raw);
        checkDb(raw);
        // Đổi tên ở bước cuối để không bao giờ có bản sao lưu dở dang.
        writeFileSync(partial, vault.sealBytes(gzipSync(readFileSync(raw)), CONTEXT));
        renameSync(partial, target);
      } finally {
        rmSync(raw, { force: true });
        rmSync(partial, { force: true });
      }
      for (const old of list().slice(0, -keepFiles)) rmSync(join(dir, old.name));
      return name;
    },
  };
}

/** Nội dung file database của một bản sao lưu đã mã hóa. */
function decryptBackup(vault, bytes) {
  try {
    return gunzipSync(vault.openBytes(bytes, CONTEXT));
  } catch {
    throw new Error('Không mở được bản sao lưu: file hỏng hoặc DATA_KEY không đúng.');
  }
}

/** Giải mã một bản sao lưu ra file mới. Không bao giờ ghi đè file có sẵn. */
export function restoreBackup({ vault, file, output }) {
  let bytes;
  try {
    bytes = readFileSync(file);
  } catch (err) {
    if (err.code === 'ENOENT') throw new Error(`Không thấy file ${file}`);
    throw err;
  }
  const data = decryptBackup(vault, bytes);
  writeFileSync(output, data, { flag: 'wx' });
  checkDb(output);
}
