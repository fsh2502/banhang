// Dùng chung cho máy chủ và giao diện, để số tiền khách thấy trước khi mua khớp với số tiền bị tính.

/** Mã giảm giá không bao giờ làm đơn rẻ hơn mức này: đơn 0đ không chuyển khoản được. */
export const MIN_PAY = 1_000;

/** Số tiền được giảm cho một đơn có tổng `subtotal`. Trả về 0 nếu chưa đạt đơn tối thiểu. */
export function discountFor(coupon, subtotal) {
  if (!coupon || subtotal < coupon.min_order) return 0;
  const raw = coupon.kind === 'percent' ? Math.floor((subtotal * coupon.value) / 100) : coupon.value;
  const capped = coupon.max_discount ? Math.min(raw, coupon.max_discount) : raw;
  return Math.max(0, Math.min(capped, subtotal - MIN_PAY));
}

/** Mã do khách gõ: bỏ khoảng trắng, viết hoa. */
export const normalizeCoupon = (code) => (typeof code === 'string' ? code.replace(/\s+/g, '').toUpperCase() : '');
