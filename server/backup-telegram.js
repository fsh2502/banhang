import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

// Bot Telegram chỉ gửi được file tối đa 50 MB.
export const TELEGRAM_FILE_MAX = 50 * 1024 * 1024;

/**
 * Gửi mỗi bản sao lưu mới cho mọi quản trị viên qua bot, mỗi bản một lần.
 * mode: 'both' gửi bản mã hóa và bản đã giải mã, 'encrypted' chỉ gửi bản mã hóa, 'off' không gửi.
 *
 * Bản đã giải mã đọc được mọi thứ trang web hiển thị, kể cả nội dung hàng và bảo hành.
 * Nó chỉ đi qua một file tạm trên ổ RAM (nếu máy có), file này bị ghi đè bằng số 0 rồi xóa ngay,
 * và vùng nhớ chứa nó bị xóa trắng khi gửi xong.
 *
 * sent: { get() → mã bản đã gửi gần nhất, set(id) } để khởi động lại không gửi trùng.
 */
export function createBackupSender({ backups, bot, adminIds, mode, sent, log = console }) {
  let running = null;

  async function deliver(label, bytes, filename, caption) {
    const reached = [];
    const failed = [];
    for (const id of adminIds) {
      try {
        await bot.sendDocument(id, bytes, filename, caption);
        reached.push(id);
      } catch (err) {
        failed.push(`${id}: ${err.message}`);
      }
    }
    if (failed.length) log.error(`Gửi ${label} qua Telegram lỗi với ${failed.join('; ')}`);
    return reached.length > 0;
  }

  async function sendLatest({ force }) {
    const latest = backups.latest();
    if (!latest) return { sent: false, reason: 'no_backup' };
    if (!force && sent.get() === latest.id) return { sent: false, reason: 'already_sent' };

    const encrypted = readFileSync(latest.file);
    if (encrypted.length > TELEGRAM_FILE_MAX) {
      log.error(`Bản sao lưu ${latest.name} lớn hơn 50 MB, Telegram không nhận.`);
      return { sent: false, reason: 'too_large' };
    }
    const okEncrypted = await deliver('bản mã hóa', encrypted, latest.name,
      `🔒 Sao lưu lúc ${latest.label}, đã mã hóa. Khôi phục bằng: npm run restore -- ${latest.name} (cần đúng DATA_KEY).`);
    if (!okEncrypted) return { sent: false, reason: 'telegram_failed' };

    let okPlain = true;
    if (mode === 'both') {
      let plain = backups.plainCopy(latest.file);
      let packed = null;
      try {
        // File lớn thì nén lại cho vừa giới hạn của Telegram.
        if (plain.length > TELEGRAM_FILE_MAX) packed = gzipSync(plain);
        const bytes = packed ?? plain;
        if (bytes.length > TELEGRAM_FILE_MAX) {
          log.error(`Bản giải mã ${latest.label} vẫn lớn hơn 50 MB sau khi nén, không gửi được.`);
          okPlain = false;
        } else {
          okPlain = await deliver('bản giải mã', bytes, `shop-${latest.id}-giai-ma.db${packed ? '.gz' : ''}`,
            `🔓 Bản đã giải mã lúc ${latest.label}, mở bằng phần mềm xem SQLite (bảng xem_kho_hang liệt kê sẵn mọi món). `
            + 'Đọc được toàn bộ dữ liệu, kể cả hàng chưa bán. Bản này chỉ để xem, không dùng để chạy shop, và không còn trên máy chủ. '
            + 'Ai đọc được tin nhắn này sẽ lấy được hàng trong kho: hãy tải về rồi xóa tin ngay.');
        }
      } finally {
        // Xóa trắng vùng nhớ chứa dữ liệu đã giải mã ngay khi xong việc.
        plain.fill(0);
        packed?.fill(0);
        plain = null;
        packed = null;
      }
    }
    sent.set(latest.id);
    return { sent: true, backup: latest.id, label: latest.label, plain: mode === 'both' && okPlain };
  }

  return {
    enabled: mode !== 'off' && !!bot && adminIds.size > 0,
    /** force: gửi lại cả khi hôm nay đã gửi (quản trị bấm tay). Hai lần gọi chồng nhau thì dùng chung một lần gửi. */
    send({ force = false } = {}) {
      if (mode === 'off' || !bot || !adminIds.size) return Promise.resolve({ sent: false, reason: 'disabled' });
      running ??= sendLatest({ force }).finally(() => { running = null; });
      return running;
    },
  };
}
