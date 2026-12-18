// Dùng chung cho máy chủ và giao diện, nên không import gì của Node ở đây.

export const MIN_PRICE = 1000;
export const MAX_PRICE = 500_000_000;
const MAX_LABEL = 60;

/** Bỏ dấu và chữ hoa để so khớp khi tìm kiếm. */
export const fold = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd');

/** Đọc giá viết theo các kiểu quen dùng: 50000, 50.000, 50,000đ, 50k, 1.5k. Không đọc được thì trả về null. */
export function parsePrice(text) {
  const s = text.trim().toLowerCase().replace(/\s*(?:đ|vnđ|vnd)$/, '');
  const thousands = /^(\d+(?:[.,]\d{1,3})?)\s*k$/.exec(s);
  if (thousands) return Math.round(Number(thousands[1].replace(',', '.')) * 1000);
  if (/^\d{1,3}(?:[.,]\d{3})+$/.test(s)) return Number(s.replace(/[.,]/g, ''));
  return /^\d+$/.test(s) ? Number(s) : null;
}

/**
 * Một dòng hàng có giá riêng: nội dung|…|thông tin tìm kiếm|giá.
 * Hai phần cuối luôn là thông tin tìm kiếm và giá. Thông tin tìm kiếm hiện công khai trước khi mua;
 * khách mua xong nhận cả dòng, trừ phần giá.
 */
export function parseUnitLine(line) {
  const parts = line.split('|').map((s) => s.trim());
  if (parts.length < 3 || !parts[0]) return { error: 'fields' };
  const label = parts.at(-2);
  const price = parsePrice(parts.at(-1));
  if (!label) return { error: 'label' };
  if (label.length > MAX_LABEL) return { error: 'label_long' };
  if (price == null) return { error: 'price' };
  if (price < MIN_PRICE || price > MAX_PRICE) return { error: 'price_range' };
  return { content: parts.slice(0, -1).join('|'), label, price };
}

export function parseUnitLines(text) {
  const units = [];
  const errors = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    if (!raw.trim()) return;
    const unit = parseUnitLine(raw);
    if (unit.error) errors.push({ line: i + 1, error: unit.error });
    else units.push(unit);
  });
  return { units, errors };
}
