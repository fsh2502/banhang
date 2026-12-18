import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { ShopError } from './errors.js';

const derive = promisify(scrypt);
const COST = { N: 2 ** 15, r: 8, p: 3 }; // khoảng 32 MB RAM mỗi lần băm
const KEY_BYTES = 32;
const MAX_RUNNING = 8; // quá số này thì từ chối, để một đợt dò mật khẩu không làm cạn RAM
const COMMON = /^(?:(?:password|matkhau|qwerty(?:uiop)?|iloveyou|anhyeuem|emyeuanh|yeuem|admin|welcome|abc|asdfghjkl|[a-z])[\W_]*\d*[\W_]*|\d*[a-z]?|1q2w3e4r.*|1qaz2wsx.*)$/i;
let running = 0;

async function hash(password, salt, { N, r, p }) {
  if (running >= MAX_RUNNING) throw new ShopError('busy', 503);
  running++;
  try {
    return await derive(password.normalize('NFKC'), salt, KEY_BYTES, { N, r, p, maxmem: 256 * N * r });
  } finally {
    running--;
  }
}

/** Từ chối mật khẩu ngắn, quá phổ biến hoặc chứa chính tên đăng nhập. */
export function checkPassword(password, username) {
  if (typeof password !== 'string' || password.length < 10 || password.length > 200) throw new ShopError('password_length');
  const weak = COMMON.test(password) || new Set(password).size < 5 || password.toLowerCase().includes(username);
  if (weak) throw new ShopError('password_weak');
}

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await hash(password, salt, COST);
  return [COST.N, COST.r, COST.p, salt.toString('base64'), key.toString('base64')].join('$');
}

/** `stored` trống thì vẫn băm cho tốn đúng chừng ấy thời gian, để không lộ tài khoản nào có thật. */
export async function verifyPassword(password, stored) {
  if (typeof password !== 'string' || password.length > 200) return false;
  const [N, r, p, salt, key] = stored ? stored.split('$') : [COST.N, COST.r, COST.p, 'AAAA', ''];
  const actual = await hash(password, Buffer.from(salt, 'base64'), { N: Number(N), r: Number(r), p: Number(p) });
  const expected = Buffer.from(key, 'base64');
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
