import { randomBytes } from 'node:crypto';

console.log(`# Chép vào .env. Không đổi DATA_KEY khi kho đã có hàng: mất khóa là mất hàng.
DATA_KEY=${randomBytes(32).toString('base64')}
SEPAY_API_KEY=${randomBytes(32).toString('hex')}`);
