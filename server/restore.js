import { dirname, join } from 'node:path';
import { restoreBackup } from './backup.js';
import { loadConfigOrExit } from './config.js';
import { createVault } from './vault.js';

const config = loadConfigOrExit();
const file = process.argv[2];
if (!file) {
  console.error('Cách dùng: npm run restore -- data/backups/shop-2026-01-31-18h.db.enc');
  process.exit(1);
}
const output = join(dirname(config.dbPath), 'khoi-phuc.db');
try {
  restoreBackup({ vault: createVault(config.dataKey), file, output });
  console.log(`Đã giải mã ra ${output}. Database đang dùng chưa bị thay đổi.
Để dùng bản này: tắt shop, chuyển shop.db, shop.db-wal và shop.db-shm sang chỗ khác, rồi đổi tên file trên thành shop.db.`);
} catch (err) {
  console.error(err.code === 'EEXIST' ? `${output} đã có sẵn. Chuyển file đó đi rồi chạy lại.` : err.message);
  process.exit(1);
}
