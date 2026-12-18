import { MIN_TOPUP } from './shop.js';

const PER_PAGE = 8;
const TOPUPS = [50_000, 100_000, 200_000, 500_000].filter((n) => n >= MIN_TOPUP);
const ORDER_STATUS = { pending: '⏳ chờ thanh toán', paid: '✅ hoàn tất', cancelled: '✖️ đã hủy', expired: '⌛ hết hạn' };

export const money = (n) => `${n.toLocaleString('vi-VN')}đ`;
export const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Bàn phím luôn hiện dưới ô nhập tin. Bấm nút nào thì Telegram gửi đúng dòng chữ đó cho bot. */
export const KEYBOARD = {
  keyboard: [['🏠 Về menu', '🛍 Sản phẩm'], ['💬 Liên hệ admin', '🌐 Mở web']],
  resize_keyboard: true,
  is_persistent: true,
};
/** Dòng chữ hoặc lệnh khách gửi → màn hình tương ứng. */
export const SHORTCUTS = new Map(Object.entries({
  '🏠 Về menu': 'menu', '🛍 Sản phẩm': 'products', '💬 Liên hệ admin': 'contact', '🌐 Mở web': 'login',
  '/menu': 'menu', '/sanpham': 'products', '/naptien': 'topup', '/donhang': 'orders', '/sodu': 'me', '/login': 'login',
}));

/** Các màn hình của menu trong chat. Mỗi màn hình trả về { text (HTML), rows (các hàng nút) }. */
export function createMenu({ publicUrl, bank }) {
  const go = (text, data, style = 'primary') => ({ text, callback_data: data, style });
  // Telegram chỉ cho nút mở Mini App với địa chỉ https, nên khi chạy thử trên máy thì bỏ các nút này.
  const https = publicUrl.startsWith('https://');
  const open = (text, path = '', style = 'primary') =>
    (https ? { text, web_app: { url: path ? `${publicUrl}/?go=${path}` : publicUrl }, style } : null);
  const BACK = [{ text: '⬅️ Về menu', callback_data: 'menu' }];

  const views = {
    menu: ({ user }) => ({
      text: `👋 Xin chào, <b>${esc(user.first_name || 'bạn')}</b>
💰 Số dư: <b>${money(user.balance)}</b>

Chọn nhanh một mục bên dưới.

📖 <b>Hướng dẫn mua hàng</b>
1. Bấm “Sản phẩm” rồi chọn món hàng bạn cần.
2. Chọn số lượng và cách trả tiền${bank ? ' (ví hoặc VietQR)' : ''}.
3. Nếu chuyển khoản, hãy chuyển đúng số tiền và đúng nội dung hiển thị.
4. Tiền về là hàng được giao ngay. Bot sẽ nhắn bạn mở đơn để nhận hàng.

Nếu cần hỗ trợ, bấm “Liên hệ admin”.`,
      rows: [
        [go('🛍 Sản phẩm', 'products', 'success')],
        [go('📦 Đơn hàng', 'orders')],
        [go('💰 Nạp tiền', 'topup')],
        [go('👤 Cá nhân', 'me'), open('🛒 Mở cửa hàng')],
        [go('💬 Liên hệ admin', 'contact')],
      ],
    }),

    products: ({ shop, arg }) => {
      const list = shop.products().filter((p) => p.stock > 0);
      if (!list.length) return { text: 'Shop đang tạm hết hàng. Bạn quay lại sau nhé.', rows: [BACK] };
      const pages = Math.ceil(list.length / PER_PAGE);
      const page = Math.min(Math.max(Number.parseInt(arg, 10) || 0, 0), pages - 1);
      const shown = list.slice(page * PER_PAGE, (page + 1) * PER_PAGE);
      const label = (p) => `${p.icon} ${p.name} · ${p.price_to > p.price ? 'từ ' : ''}${money(p.price)}`;
      return {
        text: `🛍 <b>Sản phẩm</b>${pages > 1 ? ` (trang ${page + 1}/${pages})` : ''}\n${https ? 'Bấm vào món bạn cần để xem chi tiết và mua.' : shown.map((p) => esc(label(p))).join('\n')}`,
        rows: [
          ...shown.map((p) => [open(label(p), `p/${p.ref}`)]),
          [page > 0 && go('◀ Trước', `products:${page - 1}`), page < pages - 1 && go('Sau ▶', `products:${page + 1}`)],
          BACK,
        ],
      };
    },

    orders: ({ shop, user }) => {
      const orders = shop.orders(user.id).slice(0, 5);
      if (!orders.length) return { text: 'Bạn chưa có đơn hàng nào.', rows: [[go('🛍 Sản phẩm', 'products', 'success')], BACK] };
      const lines = orders.map((o) => `<b>${o.code}</b> · ${ORDER_STATUS[o.status]}\n${esc(o.product)} × ${o.qty} · ${money(o.amount)}`);
      return {
        text: `📦 <b>${orders.length} đơn gần nhất</b>\n\n${lines.join('\n\n')}\n\nMở đơn để xem chi tiết và nhận hàng.`,
        rows: [...orders.map((o) => [open(`Mở ${o.code}`, `orders/${o.code}`)]), BACK],
      };
    },

    topup: () => (bank
      ? {
        text: '💰 <b>Nạp tiền vào ví</b>\nChọn số tiền, bot sẽ gửi mã QR để bạn chuyển khoản.',
        rows: [
          ...[0, 2].map((i) => TOPUPS.slice(i, i + 2).map((n) => go(money(n), `topup:${n}`))),
          [open('Số tiền khác', 'me')],
          BACK,
        ],
      }
      : { text: 'Shop chưa mở nạp tiền.', rows: [BACK] }),

    me: ({ user }) => ({
      text: `👤 <b>${esc(user.first_name || user.username || 'Tài khoản')}</b>\nID: <code>${user.id}</code>\n💰 Số dư ví: <b>${money(user.balance)}</b>`,
      rows: [[go('💰 Nạp tiền', 'topup', 'success'), go('📦 Đơn hàng', 'orders')], [open('Lịch sử ví', 'me')], BACK],
    }),

    contact: ({ shop }) => {
      const { telegram, contact } = shop.info();
      const help = [telegram && `Telegram: @${telegram}`, contact && esc(contact)].filter(Boolean).join('\n');
      return {
        text: `💬 <b>Liên hệ admin</b>\n${help || 'Hàng có lỗi? Hãy mở đơn hàng trong shop và gửi yêu cầu bảo hành.'}`,
        rows: [[telegram && { text: `Nhắn @${telegram}`, url: `https://t.me/${telegram}`, style: 'success' }], BACK],
      };
    },
  };

  return {
    open,
    BACK,
    has: (name) => Object.hasOwn(views, name),
    view: (name, context) => views[name](context),
  };
}

/** Bỏ các nút trống và hàng trống, vì Telegram từ chối cả tin nếu có. */
export function inline(rows = []) {
  const clean = rows.map((row) => row.filter(Boolean)).filter((row) => row.length);
  return clean.length ? { inline_keyboard: clean } : undefined;
}
