import { createServer } from 'node:http';
import { createApp } from './app.js';
import { createBackups } from './backup.js';
import { createBackupSender } from './backup-telegram.js';
import { loadConfigOrExit } from './config.js';
import { openDb } from './db.js';
import { createShop } from './shop.js';
import { createBot } from './telegram.js';
import { createVault } from './vault.js';

const config = loadConfigOrExit();
const server = createServer();

server.on('error', (err) => {
  if (err.code !== 'EADDRINUSE') throw err;
  console.error(`Cổng ${config.port} đang được dùng. Có thể shop đang chạy ở cửa sổ khác, hãy tắt nó trước.`);
  process.exit(1);
});

// Chiếm cổng xong mới mở database, để không bao giờ nâng cấp dữ liệu khi bản cũ còn đang chạy.
server.listen(config.port, config.host, () => {
  const vault = createVault(config.dataKey);
  const bot = config.botToken
    ? createBot({ token: config.botToken, publicUrl: config.publicUrl, shopName: config.shopName, adminIds: config.adminIds, bank: config.bank })
    : null;
  const db = openDb(config.dbPath, vault);
  const shop = createShop(db, { vault, retentionDays: config.retentionDays, onEvent: bot?.onEvent });
  const backups = createBackups({ db, vault, dir: config.backupDir, keep: config.backupKeep, everyHours: config.backupHours });
  const SENT_KEY = 'backup_telegram_sent';
  const sender = createBackupSender({
    backups, bot, adminIds: config.adminIds, mode: config.telegramBackup,
    sent: {
      get: () => db.prepare('SELECT value FROM meta WHERE key = ?').get(SENT_KEY)?.value ?? null,
      set: (day) => db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(SENT_KEY, day),
    },
  });
  server.on('request', createApp({ shop, config, backups, sender }));

  console.log(`${config.shopName}: http://${config.host}:${config.port}`);
  if (!bot) console.warn('Chưa có BOT_TOKEN: đăng nhập Telegram đang tắt.');
  if (!config.bank) console.warn('Chưa có BANK_BIN/BANK_ACCOUNT: chuyển khoản đang tắt.');
  if (config.bank && !config.sepayKey) console.warn('Chưa có SEPAY_API_KEY: phải xác nhận chuyển khoản bằng tay.');
  if (config.devLogin) console.warn('DEV_LOGIN đang bật: ai mở được trang trên máy này cũng vào được quyền quản trị.');

  const purge = () => {
    const count = shop.purge();
    if (count) console.log(`Đã xóa nội dung hàng của ${count} đơn quá ${config.retentionDays} ngày.`);
  };
  let failedOn = '';
  const backup = () => {
    try {
      const name = backups.run();
      if (name) console.log(`Đã sao lưu: ${name}`);
      // Gửi lỗi thì giờ sau thử lại, vì ngày đã gửi chỉ được ghi khi gửi xong.
      sender.send()
        .then((r) => { if (r.sent) console.log(`Đã gửi bản sao lưu ${r.label} qua Telegram.`); })
        .catch((err) => console.error('Gửi sao lưu qua Telegram thất bại:', err.message));
    } catch (err) {
      console.error('Sao lưu thất bại:', err.message);
      // Thử lại mỗi giờ nhưng chỉ nhắn quản trị một lần mỗi ngày.
      const today = new Date().toDateString();
      if (failedOn !== today) bot?.onEvent('backup_failed', { message: err.message });
      failedOn = today;
    }
  };
  // Xóa dữ liệu quá hạn trước, để bản sao lưu mới không còn chứa nó.
  const hourly = () => { purge(); backup(); };
  hourly();
  setInterval(hourly, 3600_000);
  setInterval(() => shop.expire(), 30_000);
  bot?.poll(shop);
});
