import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const IV = 12;
const TAG = 16;

/**
 * Mã hóa AES-256-GCM. `context` gắn bản mã với chỗ nó thuộc về: chép bản mã sang
 * dòng khác hoặc sửa một byte đều khiến giải mã thất bại.
 */
export function createVault(keyBase64) {
  const key = Buffer.from(keyBase64 || '', 'base64');
  if (key.length !== 32) throw new Error('DATA_KEY phải là 32 byte dạng base64. Chạy "npm run keygen" để tạo.');

  function sealBytes(bytes, context) {
    const iv = randomBytes(IV);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from(context));
    const body = Buffer.concat([cipher.update(bytes), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]);
  }
  function openBytes(sealed, context) {
    const decipher = createDecipheriv('aes-256-gcm', key, sealed.subarray(0, IV), { authTagLength: TAG });
    decipher.setAAD(Buffer.from(context));
    decipher.setAuthTag(sealed.subarray(IV, IV + TAG));
    return Buffer.concat([decipher.update(sealed.subarray(IV + TAG)), decipher.final()]);
  }
  return {
    sealBytes,
    openBytes,
    seal: (text, context) => sealBytes(Buffer.from(text, 'utf8'), context).toString('base64'),
    open: (sealed, context) => openBytes(Buffer.from(sealed, 'base64'), context).toString('utf8'),
  };
}

export const stockContext = (productId) => `stock:${productId}`;
export const warrantyContext = (orderCode) => `warranty:${orderCode}`;
