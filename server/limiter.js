import { isIPv6 } from 'node:net';

/** Đếm số lần theo khóa trong từng khoảng thời gian. hit() trả về số giây phải chờ, 0 nếu được phép. */
export function createLimiter(limit, windowMs, now = Date.now) {
  let windowStart = 0;
  let counts = new Map();
  return (key) => {
    const t = now();
    if (t - windowStart >= windowMs) {
      windowStart = t;
      counts = new Map(); // bỏ cả bảng cũ nên bộ nhớ không phình mãi
    }
    const n = (counts.get(key) || 0) + 1;
    counts.set(key, n);
    return n <= limit ? 0 : Math.ceil((windowStart + windowMs - t) / 1000);
  };
}

/** Một thuê bao IPv6 thường có cả dải /64, nên gộp cả dải thành một khóa. */
export function ipKey(ip = '') {
  const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (v4) return v4[1];
  if (!isIPv6(ip)) return ip;
  const [head, tail] = ip.split('%')[0].split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const full = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return full.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(':');
}
