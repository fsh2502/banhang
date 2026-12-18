import { discountFor, MIN_PAY, normalizeCoupon } from './discount.js';
import { ShopError } from './errors.js';
import { MAX_PRICE } from './unitline.js';

const CODE_RE = /^[A-Z0-9_-]{3,32}$/;
const DAY = 86_400_000;
// Đơn đang chờ cũng giữ lượt dùng, để hai đơn chờ cùng lúc không vượt quá giới hạn. Đơn hủy hoặc hết hạn thì trả lượt.
const HOLDING = `status IN ('pending','paid')`;

const optionalInt = (value, min, max, code) => {
  if (value === null || value === undefined || value === '') return null;
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new ShopError(code);
  return value;
};

/** Mã giảm giá: quản trị tạo và tắt mã, khách áp mã khi mua. */
export function createCoupons({ get, all, run, tx, now, logAdmin }) {
  const used = (couponId, userId) => (userId === undefined
    ? get(`SELECT COUNT(*) AS n FROM orders WHERE coupon_id = ? AND ${HOLDING}`, couponId).n
    : get(`SELECT COUNT(*) AS n FROM orders WHERE coupon_id = ? AND user_id = ? AND ${HOLDING}`, couponId, userId).n);

  /** Kiểm tra mọi điều kiện trừ đơn tối thiểu, vì tổng tiền còn đổi khi khách chọn thêm món. */
  function usable(userId, code, productId) {
    const c = get('SELECT * FROM coupons WHERE code = ?', normalizeCoupon(code));
    if (!c || !c.active || (c.expires_at && c.expires_at <= now())) throw new ShopError('coupon_invalid', 409);
    if (c.telegram_only && userId < 0) throw new ShopError('coupon_telegram_only', 403);
    if (c.product_id && c.product_id !== productId) throw new ShopError('coupon_product', 409);
    if (c.max_uses && used(c.id) >= c.max_uses) throw new ShopError('coupon_used_up', 409);
    if (c.per_user && used(c.id, userId) >= c.per_user) throw new ShopError('coupon_used', 409);
    return c;
  }
  const terms = (c) => ({ code: c.code, kind: c.kind, value: c.value, max_discount: c.max_discount, min_order: c.min_order });

  return {
    /** Khách xem trước mã trước khi mua. Chỉ trả về những gì cần để tính tiền. */
    check(userId, code, productRef) {
      const product = get('SELECT id FROM products WHERE ref = ? AND active = 1', String(productRef ?? ''));
      if (!product) throw new ShopError('not_found', 404);
      return terms(usable(userId, code, product.id));
    },

    /** Gọi bên trong giao dịch mua hàng. */
    apply(userId, code, product, subtotal) {
      const coupon = usable(userId, code, product.id);
      if (subtotal < coupon.min_order) throw new ShopError('coupon_min_order', 409, { min: coupon.min_order });
      const discount = discountFor(coupon, subtotal);
      if (!discount) throw new ShopError('coupon_min_order', 409, { min: coupon.min_order });
      return { coupon, discount };
    },

    admin: {
      list: () => all(`SELECT c.*, p.name AS product, p.ref AS product_ref,
                         (SELECT COUNT(*) FROM orders o WHERE o.coupon_id = c.id AND o.status = 'paid') AS uses,
                         (SELECT COUNT(*) FROM orders o WHERE o.coupon_id = c.id AND o.status = 'pending') AS pending,
                         (SELECT COALESCE(SUM(o.discount), 0) FROM orders o WHERE o.coupon_id = c.id AND o.status = 'paid') AS given
                       FROM coupons c LEFT JOIN products p ON p.id = c.product_id ORDER BY c.active DESC, c.id DESC`)
        .map((c) => ({ ...c, active: !!c.active, telegram_only: !!c.telegram_only, expired: !!c.expires_at && c.expires_at <= now() })),

      create: (adminId, body) => tx(() => {
        const code = normalizeCoupon(body.code);
        if (!CODE_RE.test(code)) throw new ShopError('invalid_coupon_code');
        if (body.kind !== 'percent' && body.kind !== 'amount') throw new ShopError('invalid_coupon_kind');
        const percent = body.kind === 'percent';
        const value = optionalInt(body.value, percent ? 1 : MIN_PAY, percent ? 99 : MAX_PRICE, 'invalid_coupon_value');
        if (value === null) throw new ShopError('invalid_coupon_value');
        const maxDiscount = percent ? optionalInt(body.max_discount, MIN_PAY, MAX_PRICE, 'invalid_coupon_cap') : null;
        const minOrder = optionalInt(body.min_order, 0, MAX_PRICE, 'invalid_coupon_min') ?? 0;
        const maxUses = optionalInt(body.max_uses, 1, 1_000_000, 'invalid_coupon_uses');
        const perUser = optionalInt(body.per_user, 0, 1000, 'invalid_coupon_uses') ?? 1;
        const expiresAt = optionalInt(body.expires_at, now() + 60_000, now() + 3650 * DAY, 'invalid_coupon_expiry');
        const note = typeof body.note === 'string' ? body.note.trim().slice(0, 200) : '';
        let productId = null;
        if (body.product_ref) {
          const product = get('SELECT id FROM products WHERE ref = ? AND deleted = 0', String(body.product_ref));
          if (!product) throw new ShopError('not_found', 404);
          productId = product.id;
        }
        if (get('SELECT 1 FROM coupons WHERE code = ?', code)) throw new ShopError('coupon_exists', 409);
        run(`INSERT INTO coupons (code, kind, value, max_discount, min_order, product_id, max_uses, per_user, telegram_only, expires_at, note, created_at)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
          code, body.kind, value, maxDiscount, minOrder, productId, maxUses, perUser, body.telegram_only === false ? 0 : 1, expiresAt, note, now());
        logAdmin(adminId, 'coupon_create', code, percent ? `giảm ${value}%${maxDiscount ? `, tối đa ${maxDiscount}đ` : ''}` : `giảm ${value}đ`);
        return { code };
      }),

      /** Chỉ cho bật hoặc tắt: sửa điều kiện của mã đã có người dùng thì đơn cũ khó đối chiếu. */
      setActive: (adminId, code, active) => tx(() => {
        const c = get('SELECT id, active FROM coupons WHERE code = ?', normalizeCoupon(code));
        if (!c) throw new ShopError('not_found', 404);
        if (!!c.active !== !!active) {
          run('UPDATE coupons SET active = ? WHERE id = ?', active ? 1 : 0, c.id);
          logAdmin(adminId, active ? 'coupon_enable' : 'coupon_disable', normalizeCoupon(code));
        }
        return { code: normalizeCoupon(code), active: !!active };
      }),
    },
  };
}
