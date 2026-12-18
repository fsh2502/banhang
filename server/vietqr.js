import QRCode from 'qrcode';

const field = (id, value) => id + String(value.length).padStart(2, '0') + value;

export function crc16(text) {
  let crc = 0xffff;
  for (const byte of Buffer.from(text, 'utf8')) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = (crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

/** Nội dung mã QR chuyển khoản theo chuẩn VietQR (EMVCo + NAPAS 247). */
export function vietQrPayload({ bin, account, amount, memo }) {
  const beneficiary = field('00', bin) + field('01', account);
  const body =
    field('00', '01') +
    field('01', '12') +
    field('38', field('00', 'A000000727') + field('01', beneficiary) + field('02', 'QRIBFTTA')) +
    field('53', '704') +
    field('54', String(amount)) +
    field('58', 'VN') +
    field('62', field('08', memo)) +
    '6304';
  return body + crc16(body);
}

export async function paymentInfo(bank, amount, memo) {
  const payload = vietQrPayload({ ...bank, amount, memo });
  return { amount, memo, bank, qr: await QRCode.toDataURL(payload, { margin: 1, width: 480 }) };
}
