import { useCallback, useEffect, useState } from 'react';

// ---- Telegram ----
const tg = () => window.Telegram?.WebApp;

/**
 * Chỉ tải SDK khi thật sự chạy trong Telegram. Nhờ vậy bản web vẫn mở nhanh
 * ở những mạng không vào được telegram.org.
 */
export async function loadTelegram() {
  let inside = location.hash.includes('tgWebAppData');
  try {
    inside ||= !!JSON.parse(sessionStorage.getItem('__telegram__initParams') || '{}').tgWebAppData;
  } catch { /* trình duyệt chặn sessionStorage */ }
  if (!inside) return;
  await new Promise((resolve) => {
    const script = document.createElement('script');
    script.src = 'https://telegram.org/js/telegram-web-app.js';
    script.onload = script.onerror = resolve;
    setTimeout(resolve, 5000);
    document.head.append(script);
  });
  tg()?.ready();
  tg()?.expand();
}
export const telegramScheme = () => tg()?.colorScheme;
export function setBackButton(visible, onClick) {
  const button = tg()?.initData ? tg().BackButton : null;
  if (!button || !visible) return undefined;
  button.show();
  button.onClick(onClick);
  return () => { button.offClick(onClick); button.hide(); };
}

// ---- API ----
const MESSAGES = {
  unauthorized: 'Bạn cần đăng nhập.',
  forbidden: 'Bạn không có quyền này.',
  not_found: 'Không tìm thấy.',
  insufficient_balance: 'Số dư ví không đủ.',
  unit_taken: 'Có món vừa được người khác mua. Shop đã bỏ món đó ra, hãy kiểm tra lại rồi bấm mua.',
  product_changed: 'Sản phẩm vừa đổi cách bán. Hãy tải lại trang.',
  by_unit_in_use: 'Kho còn món có giá riêng. Hãy bán hoặc xóa hết các món đó rồi mới tắt được.',
  bad_lines: 'Có dòng sai định dạng.',
  out_of_stock: 'Không đủ hàng trong kho.',
  price_changed: 'Giá vừa thay đổi, hãy kiểm tra lại.',
  pending_payment: 'Bạn còn một đơn đang chờ thanh toán.',
  hold_limit: 'Đơn chuyển khoản có giới hạn số lượng. Hãy nạp ví để mua nhiều hơn.',
  too_many_unpaid: 'Bạn đã bỏ nhiều đơn chuyển khoản trong hôm nay. Hãy nạp ví rồi mua bằng ví.',
  rate_limited: 'Bạn thao tác quá nhanh. Hãy chờ một lát rồi thử lại.',
  dev_login_local_only: 'Shop đang ở chế độ thử, chỉ mở được ngay trên máy chủ.',
  method_unavailable:'Cách thanh toán này đang tắt.',
  login_link_invalid: 'Link này đã dùng hoặc hết hạn. Hãy lấy link mới.',
  account_blocked: 'Tài khoản của bạn đang bị khóa. Hãy liên hệ shop.',
  cannot_block_admin: 'Không khóa được quản trị viên.',
  invalid_block_reason: 'Hãy nhập lý do khóa (tối đa 500 ký tự).',
  user_not_empty: 'Tài khoản này đã có giao dịch nên không xóa được. Hãy khóa lại.',
  bad_credentials: 'Tên đăng nhập hoặc mật khẩu không đúng.',
  wrong_password: 'Mật khẩu hiện tại không đúng.',
  invalid_username: 'Tên đăng nhập gồm 5–32 chữ không dấu, số hoặc gạch dưới.',
  username_taken: 'Tên đăng nhập này đã có người dùng. Hãy chọn tên khác.',
  password_length: 'Mật khẩu cần từ 10 đến 200 ký tự.',
  password_weak: 'Mật khẩu này quá dễ đoán. Hãy dùng vài từ ghép lại, và không chứa tên đăng nhập.',
  already_linked: 'Tài khoản này đã liên kết Telegram rồi.',
  telegram_has_account: 'Telegram này đã liên kết với một tài khoản web khác.',
  wallet_only: 'Tài khoản chưa liên kết Telegram chỉ mua được bằng ví.',
  busy: 'Máy chủ đang bận. Hãy thử lại sau vài giây.',
  not_cancellable: 'Đơn này không hủy được nữa.',
  warranty_open: 'Yêu cầu trước đang được xử lý.',
  invalid_amount: 'Số tiền không hợp lệ.',
  invalid_qty: 'Số lượng không hợp lệ.',
  invalid_name: 'Tên không hợp lệ.',
  invalid_category: 'Danh mục không hợp lệ.',
  invalid_price: 'Giá phải là số nguyên từ 1.000đ.',
  invalid_stock: 'Chưa nhập hàng.',
  stock_taken: 'Món này vừa được khách mua hoặc đang giữ cho một đơn, không sửa được nữa.',
  product_pending: 'Sản phẩm còn đơn đang chờ thanh toán. Hãy ẩn sản phẩm (bỏ chọn "Đang bán"), chờ tối đa 15 phút rồi xóa.',
  invalid_message: 'Nội dung trống hoặc quá dài.',
  invalid_low_stock: 'Ngưỡng báo hết hàng không hợp lệ.',
  invalid_telegram: 'Tên Telegram gồm 5–32 chữ, số hoặc gạch dưới.',
  invalid_contact: 'Thông tin liên hệ quá dài.',
  invalid_policy: 'Chính sách quá dài.',
  invalid_reason: 'Hãy nhập lý do.',
  invalid_refund: 'Số tiền hoàn phải lớn hơn 0 và không vượt quá phần chưa hoàn.',
  refund_changed: 'Đơn này vừa được hoàn tiền ở nơi khác. Hãy kiểm tra lại.',
  not_claimable: 'Đơn này không yêu cầu bảo hành được.',
  invalid_transaction: 'Thiếu mã giao dịch.',
  network: 'Mất kết nối máy chủ.',
  coupon_invalid: 'Mã giảm giá không đúng hoặc đã hết hạn.',
  coupon_telegram_only: 'Mã này chỉ dùng được khi đăng nhập bằng Telegram.',
  coupon_product: 'Mã này không áp dụng cho sản phẩm này.',
  coupon_used_up: 'Mã này đã hết lượt dùng.',
  coupon_used: 'Bạn đã dùng hết lượt của mã này.',
  coupon_min_order: (d) => `Mã này chỉ áp dụng cho đơn từ ${vnd(d.min)}.`,
  invalid_coupon_code: 'Mã gồm 3–32 chữ không dấu, số, gạch ngang hoặc gạch dưới.',
  invalid_coupon_kind: 'Hãy chọn loại giảm giá.',
  invalid_coupon_value: 'Mức giảm không hợp lệ: phần trăm từ 1 đến 99, số tiền từ 1.000đ.',
  invalid_coupon_cap: 'Mức giảm tối đa phải từ 1.000đ.',
  invalid_coupon_min: 'Đơn tối thiểu không hợp lệ.',
  invalid_coupon_uses: 'Số lượt dùng không hợp lệ.',
  invalid_coupon_expiry: 'Ngày hết hạn phải sau hôm nay.',
  coupon_exists: 'Mã này đã có. Hãy chọn mã khác.',
  backup_telegram_off: 'Gửi sao lưu qua Telegram đang tắt (cần BOT_TOKEN, ADMIN_IDS và TELEGRAM_BACKUP khác off).',
  no_backup: 'Chưa có bản sao lưu nào để gửi.',
  balance_changed: (d) => `Số dư của khách vừa thay đổi (hiện là ${vnd(d.balance)}). Hãy xem lại rồi lưu lại.`,
  balance_same: 'Số dư mới đang bằng số dư hiện tại.',
  invalid_balance: 'Số dư phải là số nguyên từ 0 đến 1 tỷ.',
  backup_send_failed: (d) => (d.reason === 'too_large' ? 'Bản sao lưu lớn hơn 50 MB, Telegram không nhận.'
    : 'Không gửi được qua Telegram. Mỗi quản trị viên phải bấm Start với bot một lần; xem thêm lỗi trong nhật ký máy chủ.'),
};

export async function api(path, { method = 'GET', body } = {}) {
  const headers = {};
  if (method !== 'GET') headers['Content-Type'] = 'application/json';
  if (tg()?.initData) headers['X-Telegram-Init-Data'] = tg().initData;
  let res;
  let data;
  try {
    res = await fetch(`/api${path}`, { method, headers, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
    data = await res.json();
  } catch {
    throw Object.assign(new Error(MESSAGES.network), { code: 'network' });
  }
  if (!res.ok) {
    const known = MESSAGES[data.error];
    const message = (typeof known === 'function' ? known(data) : known) || 'Có lỗi xảy ra, hãy thử lại.';
    throw Object.assign(new Error(data.reason ? `${message} Lý do: ${data.reason}` : message), { code: data.error, data });
  }
  return data;
}
export const post = (path, body) => api(path, { method: 'POST', body });

/** Tải dữ liệu; pollMs > 0 thì tự tải lại định kỳ. */
export function useLoad(path, pollMs = 0) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const reload = useCallback(() => api(path).then((d) => { setData(d); setError(null); }, setError), [path]);
  useEffect(() => { reload(); }, [reload]);
  useEffect(() => {
    if (!pollMs) return undefined;
    const id = setInterval(reload, pollMs);
    return () => clearInterval(id);
  }, [reload, pollMs]);
  return { data, error, reload, setData };
}

// ---- Điều hướng bằng #/đường-dẫn ----
const readRoute = () => (location.hash.startsWith('#/') ? location.hash.slice(2).split('/').map(decodeURIComponent) : ['']);
export const go = (path) => { location.hash = `#/${path}`; };
// Nhớ trang khách đang xem, để đăng nhập xong thì quay lại đúng chỗ đó.
let returnTo = '';
export const rememberPage = () => { returnTo = location.hash.replace(/^#\//, ''); };
export const askLogin = (path) => { returnTo = path; go('login'); };
export const leaveAuth = () => { const path = returnTo; returnTo = ''; go(path); };
export function useRoute() {
  const [route, setRoute] = useState(readRoute);
  useEffect(() => {
    const onChange = () => { setRoute(readRoute()); window.scrollTo(0, 0); };
    addEventListener('hashchange', onChange);
    return () => removeEventListener('hashchange', onChange);
  }, []);
  return route;
}

// ---- Định dạng ----
export const vnd = (n) => `${n.toLocaleString('vi-VN')}đ`;
export const dateTime = (ms) => new Date(ms).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' });
export function ago(ms) {
  const minutes = Math.max(0, Math.floor((Date.now() - ms) / 60_000));
  if (minutes < 1) return 'vừa xong';
  if (minutes < 60) return `${minutes} phút trước`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} giờ trước`;
  return `${Math.floor(minutes / 1440)} ngày trước`;
}
export const searchable = (s) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd');
