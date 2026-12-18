import { dirname, join } from 'node:path';
import { BACKUP_HOURS } from './backup.js';

export const DEV_USER ={ id: 1, first_name: 'Dev', username: 'dev' };

/** Đọc cấu hình. `problems` khác rỗng nghĩa là không an toàn để khởi động. */
export function loadConfig(env) {
  const publicUrl = (env.PUBLIC_URL || 'http://localhost:3000').replace(/\/+$/, '');
  const production = env.NODE_ENV === 'production';
  // "Chạy thật" khi khai báo production hoặc có địa chỉ https, để quên một trong hai vẫn được bảo vệ.
  const live = production || publicUrl.startsWith('https://');
  const devLogin = env.DEV_LOGIN === '1';
  const sepayKey = env.SEPAY_API_KEY || '';
  const dataKey = env.DATA_KEY || '';
  const retentionDays = Number(env.RETENTION_DAYS || 30);
  const trustProxy = env.TRUST_PROXY || 'loopback';
  const dbPath = env.DB_PATH || 'data/shop.db';
  const backupKeep = Number(env.BACKUP_KEEP || 7);
  const backupHours = Number(env.BACKUP_HOURS || 6);
  const telegramBackup = env.TELEGRAM_BACKUP || 'both';

  const problems = [];
  if (live && devLogin) {
    problems.push('DEV_LOGIN=1 cho phép bất kỳ ai vào quyền quản trị. Đặt DEV_LOGIN=0 khi chạy thật.');
  }
  if (live && !publicUrl.startsWith('https://')) problems.push('PUBLIC_URL phải bắt đầu bằng https:// khi chạy thật.');
  if (live && sepayKey && sepayKey.length < 32) {
    problems.push('SEPAY_API_KEY quá ngắn, người khác có thể đoán ra và báo tiền về giả. Cần ít nhất 32 ký tự ngẫu nhiên (npm run keygen).');
  }
  if (Buffer.from(dataKey, 'base64').length !== 32) {
    problems.push('Thiếu DATA_KEY hoặc DATA_KEY sai dạng. Chạy "npm run keygen" rồi chép vào .env.');
  }
  if (!Number.isInteger(retentionDays) || retentionDays < 0) problems.push('RETENTION_DAYS phải là số nguyên, 0 để không tự xóa.');
  if (!Number.isInteger(backupKeep) || backupKeep < 0) problems.push('BACKUP_KEEP là số ngày giữ bản sao lưu, phải là số nguyên, 0 để tắt sao lưu.');
  if (!BACKUP_HOURS.includes(backupHours)) problems.push(`BACKUP_HOURS phải là một trong ${BACKUP_HOURS.join(', ')} (chia hết 24 giờ).`);
  if (!['both', 'encrypted', 'off'].includes(telegramBackup)) problems.push('TELEGRAM_BACKUP chỉ nhận both, encrypted hoặc off.');

  return {
    problems,
    live,
    devLogin,
    shopName: env.SHOP_NAME || 'Shop',
    port: Number(env.PORT) || 3000,
    // Đăng nhập thử không có mật khẩu nên chỉ được nghe trên máy này.
    host: devLogin ? '127.0.0.1' : env.HOST || '127.0.0.1',
    trustProxy: /^\d+$/.test(trustProxy) ? Number(trustProxy) : trustProxy,
    dbPath,
    backupDir: env.BACKUP_DIR || join(dirname(dbPath), 'backups'),
    backupKeep,
    backupHours,
    telegramBackup,
    publicUrl,
    botToken: env.BOT_TOKEN || '',
    botUsername: (env.BOT_USERNAME || '').replace(/^@/, ''),
    adminIds: new Set([
      ...(env.ADMIN_IDS || '').split(',').map((s) => Number(s.trim())).filter(Boolean),
      ...(devLogin ? [DEV_USER.id] : []),
    ]),
    bank: env.BANK_BIN && env.BANK_ACCOUNT
      ? { bin: env.BANK_BIN, name: env.BANK_NAME || '', account: env.BANK_ACCOUNT, holder: env.BANK_HOLDER || '' }
      : null,
    sepayKey,
    dataKey,
    retentionDays,
  };
}

/** Dùng cho các lệnh chạy từ dòng lệnh: in lỗi rồi dừng nếu cấu hình không an toàn. */
export function loadConfigOrExit() {
  const config = loadConfig(process.env);
  if (config.problems.length) {
    console.error(`Không khởi động vì cấu hình chưa an toàn:\n${config.problems.map((p) => `  - ${p}`).join('\n')}`);
    process.exit(1);
  }
  return config;
}
