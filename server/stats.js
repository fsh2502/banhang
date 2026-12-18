const DAY = 86_400_000;
// Shop bán ở Việt Nam: một ngày tính từ 0 giờ đến 24 giờ theo giờ Việt Nam (UTC+7, không đổi giờ theo mùa).
const VN = 7 * 3_600_000;
export const STAT_SPANS = [7, 30, 90];
const TOP = 8;

/**
 * Số liệu bán hàng cho mục Thống kê. Doanh thu là tiền khách thật sự trả, đã trừ phần hoàn,
 * và được tính vào ngày đơn được trả tiền (kể cả khi hoàn tiền vào ngày khác).
 */
export function salesStats({ get, all, now }, days) {
  const span = STAT_SPANS.includes(days) ? days : 30;
  const today = Math.floor((now() + VN) / DAY);
  const first = today - span + 1;
  const from = first * DAY - VN;
  const to = (today + 1) * DAY - VN;
  const PAID = `status = 'paid' AND paid_at >= :from AND paid_at < :to`;
  const totals = (range) => get(`SELECT COUNT(*) AS orders, COALESCE(SUM(qty), 0) AS units,
      COALESCE(SUM(amount - refunded), 0) AS revenue, COALESCE(SUM(refunded), 0) AS refunded, COALESCE(SUM(discount), 0) AS discount
    FROM orders WHERE ${PAID}`, range);
  const range = { from, to };

  // Ép về số nguyên: node:sqlite truyền tham số số dưới dạng số thực, khi đó phép chia không còn là chia nguyên.
  const byDay = new Map(all(`SELECT CAST((paid_at + ${VN}) / ${DAY} AS INTEGER) AS d, COUNT(*) AS orders, SUM(amount - refunded) AS revenue, SUM(discount) AS discount
                             FROM orders WHERE ${PAID} GROUP BY d`, range).map((r) => [r.d, r]));
  return {
    days: span,
    from,
    series: Array.from({ length: span }, (_, i) => {
      const d = first + i;
      const row = byDay.get(d);
      return { date: new Date(d * DAY).toISOString().slice(0, 10), orders: row?.orders ?? 0, revenue: row?.revenue ?? 0, discount: row?.discount ?? 0 };
    }),
    totals: totals(range),
    previous: totals({ from: from - span * DAY, to: from }),
    products: all(`SELECT p.ref, p.name, p.icon, COUNT(*) AS orders, SUM(o.qty) AS units, SUM(o.amount - o.refunded) AS revenue
                   FROM orders o JOIN products p ON p.id = o.product_id WHERE ${PAID}
                   GROUP BY o.product_id ORDER BY revenue DESC, units DESC LIMIT ${TOP}`, range),
    coupons: all(`SELECT coupon_code AS code, COUNT(*) AS orders, SUM(discount) AS discount, SUM(amount - refunded) AS revenue
                  FROM orders WHERE ${PAID} AND coupon_id IS NOT NULL GROUP BY coupon_id ORDER BY orders DESC, discount DESC LIMIT ${TOP}`, range),
  };
}
