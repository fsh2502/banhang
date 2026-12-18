import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { gunzipSync } from 'node:zlib';
import { after, afterEach, beforeEach, test } from 'node:test';
import { createBackups } from '../server/backup.js';
import { createBackupSender } from '../server/backup-telegram.js';
import { openDb } from '../server/db.js';
import { createShop } from '../server/shop.js';
import { createVault } from '../server/vault.js';

const vault = createVault(Buffer.alloc(32, 9).toString('base64'));
const root = mkdtempSync(join(tmpdir(), 'shop-tg-backup-'));
after(() => rmSync(root, { recursive: true, force: true }));

let dir, scratch, db, backups, sentDay, docs, failFor, logs, n = 0;
const fakeBot = {
  async sendDocument(chatId, bytes, filename, caption) {
    if (failFor.has(chatId)) throw new Error('Forbidden: bot was blocked by the user');
    // Chép lại ngay: bên gửi được phép xóa trắng vùng nhớ sau khi gửi.
    docs.push({ chatId, filename, caption, bytes: Buffer.from(bytes), original: bytes });
  },
};
const sender = (mode, adminIds = new Set([111, 222])) => createBackupSender({
  backups, bot: fakeBot, adminIds, mode,
  sent: { get: () => sentDay, set: (day) => { sentDay = day; } },
  log: { error: (m) => logs.push(m) },
});

beforeEach(() => {
  dir = join(root, `b${n++}`);
  db = openDb(join(dir, 'shop.db'), vault);
  const shop = createShop(db, { vault });
  shop.upsertUser({ id: 1, first_name: 'Quản trị' });
  shop.upsertUser({ id: 7, first_name: 'Khách A' });
  const { ref } = shop.admin.createProduct(1, { name: 'Ebook', category: 'Sách', price: 50_000 });
  shop.admin.addStock(1, ref, 'KEY-DA-BAN-001\nKEY-BI-MAT-123');
  // Một đơn đã bán có yêu cầu bảo hành, để kiểm tra cả nội dung bảo hành được giải mã.
  shop.receiveTransfer({ txId: 't1', amount: 50_000, content: shop.createTopup(7, 50_000).code });
  const order = shop.checkout(7, { ref, qty: 1, method: 'wallet', expected_amount: 50_000, idempotency_key: 'k' }, { vietqr: false });
  shop.claimWarranty(7, order.code, 'Key không kích hoạt được');
  scratch = join(dir, 'ram');
  mkdirSync(scratch, { recursive: true });
  backups = createBackups({ db, vault, dir: join(dir, 'backups'), keep: 3, now: () => new Date(Date.UTC(2027, 0, 15, 2)) /* 9 giờ sáng giờ Việt Nam */, scratchDir: scratch });
  backups.run();
  sentDay = null;
  docs = [];
  failFor = new Set();
  logs = [];
});

afterEach(() => db.close());

test('gửi cả hai bản cho mọi quản trị viên; bản giải mã đọc được toàn bộ dữ liệu', async () => {
  const result = await sender('both').send();
  assert.deepEqual(result, { sent: true, backup: '2027-01-15-06h', label: '06:00 15/01/2027', plain: true });
  assert.deepEqual(docs.map((d) => [d.chatId, d.filename]), [
    [111, 'shop-2027-01-15-06h.db.enc'], [222, 'shop-2027-01-15-06h.db.enc'],
    [111, 'shop-2027-01-15-06h-giai-ma.db'], [222, 'shop-2027-01-15-06h-giai-ma.db'],
  ]);
  const plainFile = join(root, `mo-thu-${n}.db`);
  writeFileSync(plainFile, docs[2].bytes);
  const copy = new DatabaseSync(plainFile, { readOnly: true });
  assert.equal(copy.prepare('SELECT first_name FROM users WHERE id = 7').get().first_name, 'Khách A');
  assert.deepEqual(copy.prepare('SELECT noi_dung, trang_thai FROM xem_kho_hang ORDER BY ma_kho').all().map((r) => [r.noi_dung, r.trang_thai]),
    [['KEY-DA-BAN-001', 'đã bán'], ['KEY-BI-MAT-123', 'chưa bán']]);
  assert.equal(copy.prepare('SELECT warranty_message FROM orders').get().warranty_message, 'Key không kích hoạt được');
  copy.close();
  // Lỡ dùng bản này làm database thật thì shop từ chối mở, thay vì chạy rồi hỏng dữ liệu.
  assert.throws(() => openDb(plainFile, vault), /DATA_KEY không khớp/);
  // Bản mã hóa không đọc được nếu không có khóa.
  assert.throws(() => gunzipSync(docs[0].bytes));
});

test('không để lại file giải mã nào trên máy chủ, và vùng nhớ bị xóa trắng sau khi gửi', async () => {
  await sender('both').send();
  assert.deepEqual(readdirSync(join(dir, 'backups')), ['shop-2027-01-15-06h.db.enc']);
  assert.deepEqual(readdirSync(scratch), []);
  const plain = docs.find((d) => d.filename.endsWith('giai-ma.db'));
  assert.ok(plain.bytes.some((b) => b !== 0));
  assert.ok(plain.original.every((b) => b === 0), 'buffer giải mã phải được ghi đè bằng số 0');
});

test('mỗi ngày gửi một lần; bấm tay thì gửi lại', async () => {
  const s = sender('both');
  await s.send();
  assert.deepEqual(await s.send(), { sent: false, reason: 'already_sent' });
  assert.equal(docs.length, 4);
  assert.equal((await s.send({ force: true })).sent, true);
  assert.equal(docs.length, 8);
});

test('chế độ encrypted chỉ gửi bản mã hóa; off thì không gửi gì', async () => {
  assert.deepEqual(await sender('encrypted').send(), { sent: true, backup: '2027-01-15-06h', label: '06:00 15/01/2027', plain: false });
  assert.deepEqual(docs.map((d) => d.filename), ['shop-2027-01-15-06h.db.enc', 'shop-2027-01-15-06h.db.enc']);
  docs = [];
  sentDay = null;
  assert.deepEqual(await sender('off').send(), { sent: false, reason: 'disabled' });
  assert.equal(docs.length, 0);
});

test('một quản trị viên chặn bot thì người còn lại vẫn nhận; không ai nhận được thì giờ sau thử lại', async () => {
  failFor = new Set([111]);
  assert.equal((await sender('both').send()).sent, true);
  assert.deepEqual(docs.map((d) => d.chatId), [222, 222]);
  assert.equal(logs.length, 2);

  sentDay = null;
  docs = [];
  failFor = new Set([111, 222]);
  assert.deepEqual(await sender('both').send(), { sent: false, reason: 'telegram_failed' });
  assert.equal(sentDay, null, 'chưa gửi được thì không ghi là đã gửi');
  failFor = new Set();
  assert.equal((await sender('both').send()).sent, true);
});

test('hai lần gọi cùng lúc chỉ gửi một lần', async () => {
  const s = sender('both');
  const [a, b] = await Promise.all([s.send(), s.send()]);
  assert.deepEqual(a, b);
  assert.equal(docs.length, 4);
});

test('chưa có bản sao lưu thì không gửi', async () => {
  backups = createBackups({ db, vault, dir: join(dir, 'trong'), keep: 3 });
  assert.deepEqual(await sender('both').send(), { sent: false, reason: 'no_backup' });
});

test('bot gửi file đúng dạng multipart mà Telegram yêu cầu', async () => {
  const { createBot } = await import('../server/telegram.js');
  let seen;
  const bot = createBot({
    token: 'T', publicUrl: 'https://shop.test', shopName: 'S', adminIds: new Set([1]),
    request: async (url, init) => { seen = { url, body: init.body, headers: init.headers }; return { json: async () => ({ ok: true, result: {} }) }; },
  });
  await bot.sendDocument(111, Buffer.from('abc'), 'shop.db.enc', 'chú thích');
  assert.equal(seen.url, 'https://api.telegram.org/botT/sendDocument');
  assert.equal(seen.headers, undefined, 'để fetch tự đặt Content-Type kèm boundary');
  assert.equal(seen.body.get('chat_id'), '111');
  assert.equal(seen.body.get('caption'), 'chú thích');
  const file = seen.body.get('document');
  assert.equal(file.name, 'shop.db.enc');
  assert.equal(Buffer.from(await file.arrayBuffer()).toString(), 'abc');
});

test('file tạm sót lại từ lần máy tắt ngang được ghi đè rồi xóa khi khởi động', () => {
  writeFileSync(join(scratch, 'shop-giai-ma-abc.db'), 'KEY-BI-MAT-123');
  writeFileSync(join(scratch, 'file-khac.txt'), 'giu nguyen');
  createBackups({ db, vault, dir: join(dir, 'backups'), keep: 3, scratchDir: scratch });
  assert.deepEqual(readdirSync(scratch), ['file-khac.txt']);
});

test('lỗi khi đang giải mã từng ô vẫn xóa file tạm', () => {
  // Một ô hàng bị hỏng: lỗi xảy ra lúc file tạm đã được tạo.
  db.prepare(`UPDATE stock SET content = 'hong' WHERE id = 2`).run();
  const later = createBackups({ db, vault, dir: join(dir, 'backups'), keep: 3, now: () => new Date(Date.UTC(2027, 0, 16, 2)), scratchDir: scratch });
  later.run();
  assert.throws(() => later.plainCopy(later.latest().file));
  assert.deepEqual(readdirSync(scratch), []);
});
