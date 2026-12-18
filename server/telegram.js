import { createHmac, timingSafeEqual } from 'node:crypto';
import { createLimiter } from './limiter.js';
import { createMenu, esc, inline, KEYBOARD, money, SHORTCUTS } from './menu.js';
import { ShopError } from './shop.js';
import { paymentInfo } from './vietqr.js';

const MAX_AGE_S = 24 * 3600;

/** Kiểm tra chữ ký initData của Telegram Mini App; trả về user hoặc null. */
export function verifyInitData(initData, botToken, nowMs = Date.now()) {
  if (!initData || !botToken) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash') || '';
  params.delete('hash');
  const check = [...params].map(([k, v]) => `${k}=${v}`).sort().join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const expected = createHmac('sha256', secret).update(check).digest();
  const given = Buffer.from(hash, 'hex');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  const age = nowMs / 1000 - Number(params.get('auth_date'));
  if (!(age > -60 && age < MAX_AGE_S)) return null;
  try {
    const user = JSON.parse(params.get('user'));
    return Number.isSafeInteger(user?.id) ? user : null;
  } catch {
    return null;
  }
}

/** t.me/<bot>?start=… → loại link bot gửi lại. */
const START_LINKS = new Map([['web_login', 'login'], ['link', 'link'], ['reset', 'reset']]);
const COMMANDS = [
  { command: 'start', description: 'Mở menu' },
  { command: 'sanpham', description: 'Xem sản phẩm' },
  { command: 'naptien', description: 'Nạp tiền vào ví' },
  { command: 'donhang', description: 'Xem 5 đơn gần nhất' },
  { command: 'sodu', description: 'Xem số dư ví' },
  { command: 'login', description: 'Lấy link đăng nhập trên web' },
];

export function createBot({ token, publicUrl, shopName, adminIds, bank = null, request = fetch }) {
  async function call(method, body, timeoutMs = 15_000) {
    const res = await request(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      ...(body instanceof FormData ? { body } : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const data = await res.json();
    if (!data.ok) throw new Error(`Telegram ${method}: ${data.description}`);
    return data.result;
  }
  const menu = createMenu({ publicUrl, bank });
  const logError = (err) => console.error('Bot:', err.message);
  const content = ({ text, rows, html, markup = inline(rows) }) => ({
    text,
    link_preview_options: { is_disabled: true },
    ...(html && { parse_mode: 'HTML' }),
    ...(markup && { reply_markup: markup }),
  });
  const send = (chatId, text, options) => call('sendMessage', { chat_id: chatId, ...content({ text, ...options }) }).catch(logError);
  // ID âm là khách web chưa liên kết. Với Telegram thì số âm lại là mã nhóm chat, nên tuyệt đối không gửi.
  const toCustomer = (id, ...message) => { if (id > 0) send(id, ...message); };
  const toAdmins = (text) => adminIds.forEach((id) => send(id, text));

  const handlers = {
    order_paid: (e) => {
      toCustomer(e.userId, `✅ Đơn ${e.code} (${e.product}) đã hoàn tất. Mở đơn để nhận hàng.`, { rows: [[menu.open('📦 Nhận hàng', `orders/${e.code}`, 'success')]] });
      toAdmins(`🛒 Đơn mới ${e.code}\n${e.product} × ${e.qty} · ${money(e.amount)} (${e.method === 'wallet' ? 'ví' : 'chuyển khoản'})${e.coupon ? `\nMã giảm giá ${e.coupon}: −${money(e.discount)}` : ''}\nKhách: ${e.buyer}`);
    },
    wallet_credited: (e) => toCustomer(e.userId, `💰 Ví của bạn vừa được cộng ${money(e.amount)} (${e.code}).`, { rows: [menu.BACK] }),
    warranty_opened: (e) => toAdmins(`🛠 Có yêu cầu bảo hành đơn ${e.code}. Mở mục Quản trị để xem.`),
    manual_transfer: (e) => toAdmins(`🔔 Quản trị viên ${e.adminId} vừa ghi nhận tay ${money(e.amount)} cho mã ${e.code}. Nếu không phải bạn làm, hãy kiểm tra ngay.`),
    warranty_resolved: (e) => toCustomer(e.userId, `🛠 Yêu cầu bảo hành đơn ${e.code} đã được trả lời. Mở đơn hàng để xem.`),
    order_refunded: (e) => {
      toCustomer(e.userId, `💸 Đơn ${e.code} được hoàn ${money(e.amount)} vào ví.\nLý do: ${e.reason}`);
      toAdmins(`🔔 Quản trị viên ${e.adminId} vừa hoàn ${money(e.amount)} cho đơn ${e.code}. Nếu không phải bạn làm, hãy kiểm tra ngay.`);
    },
    balance_adjusted: (e) => {
      const change = e.delta > 0 ? `được cộng ${money(e.delta)}` : `bị trừ ${money(-e.delta)}`;
      toCustomer(e.userId, `💰 Shop vừa điều chỉnh ví của bạn: ${change}.\nSố dư mới: ${money(e.balance)}.\nLý do: ${e.reason}`, { rows: [menu.BACK] });
      toAdmins(`🔔 Quản trị viên ${e.adminId} vừa đổi số dư khách ${e.userId}: ${money(e.before)} → ${money(e.balance)}. Lý do: ${e.reason}\nNếu không phải bạn làm, hãy kiểm tra ngay.`);
    },
    stock_low: (e) => toAdmins(e.left ? `📉 "${e.product}" chỉ còn ${e.left}. Hãy nhập thêm hàng.` : `🚫 "${e.product}" đã bán hết.`),
    account_linked: (e) => toCustomer(e.userId, `🔗 Tài khoản web "${e.username}" đã được gộp vào Telegram này: số dư và đơn hàng dùng chung. Nếu không phải bạn làm, hãy liên hệ shop ngay.`),
    password_changed: (e) => toCustomer(e.userId, `🔑 Mật khẩu của tài khoản web "${e.username}" vừa được đổi. Nếu không phải bạn làm, hãy liên hệ shop ngay.`),
    password_reset_issued: (e) => toAdmins(`🔑 Quản trị viên ${e.adminId} vừa tạo link đặt lại mật khẩu cho "${e.username}". Nếu không phải bạn làm, hãy kiểm tra ngay.`),
    backup_failed: (e) => toAdmins(`⚠️ Sao lưu thất bại: ${e.message}`),
    transfer_unmatched: (e) => toAdmins(`⚠️ Nhận ${money(e.amount)} nhưng không khớp mã nào:\n${e.content}`),
  };

  // Một người nhắn dồn dập không được làm chậm bot của những người khác.
  const perUser = createLimiter(30, 60_000);
  const fallbackPerUser = createLimiter(1, 60_000);
  const topupsPerUser = createLimiter(10, 10 * 60_000);

  const viewArgs = ({ text, rows }) => [text, { html: true, rows }];

  /** Khách bị khóa chỉ còn xem được cách liên hệ. Trả về true nếu đã trả lời xong. */
  async function refuseBlocked(chatId, user, shop) {
    if (!user.blocked || adminIds.has(user.id)) return false;
    const { text, rows } = menu.view('contact', { shop, user });
    const head = `🔒 <b>Tài khoản của bạn đang bị khóa.</b>\nLý do: ${esc(user.block_reason)}`;
    await send(chatId, `${head}\n\n${text}`, { html: true, rows: rows.filter((row) => row !== menu.BACK) });
    return true;
  }

  async function sendLogin(chatId, user, shop) {
    const link = `${publicUrl}/#login=${shop.issueToken('login', user.id)}`;
    await send(chatId, `Link đăng nhập trên trình duyệt (dùng một lần, hết hạn sau 5 phút). Không gửi link này cho ai:\n${link}`);
  }

  async function sendLink(chatId, user, shop) {
    const linked = shop.accounts.usernameOf(user.id);
    await send(chatId, linked
      ? `Telegram này đã liên kết với tài khoản web "${linked}".`
      : `Mở link này rồi nhập tên đăng nhập và mật khẩu web để liên kết (dùng một lần, hết hạn sau 10 phút). Không gửi link này cho ai:\n${publicUrl}/#link=${shop.issueToken('link', user.id)}`);
  }
  async function sendReset(chatId, user, shop) {
    const linked = shop.accounts.usernameOf(user.id);
    await send(chatId, linked
      ? `Link đặt lại mật khẩu cho tài khoản "${linked}" (dùng một lần, hết hạn sau 1 giờ). Không gửi link này cho ai:\n${publicUrl}/#reset=${shop.issueToken('reset', user.id)}`
      : 'Telegram này chưa liên kết tài khoản web nào. Hãy liên hệ shop để được đặt lại mật khẩu.');
  }

  async function sendTopup(chatId, user, amount, shop) {
    if (!bank) return;
    if (topupsPerUser(user.id)) {
      await send(chatId, 'Bạn vừa tạo quá nhiều mã nạp. Hãy chờ ít phút rồi thử lại.');
      return;
    }
    const { code } = shop.createTopup(user.id, amount);
    const { qr } = await paymentInfo(bank, amount, code);
    const form = new FormData();
    form.set('chat_id', String(chatId));
    form.set('photo', new Blob([Buffer.from(qr.split(',')[1], 'base64')], { type: 'image/png' }), 'qr.png');
    form.set('parse_mode', 'HTML');
    const caption = [
      `💰 <b>Nạp ${money(amount)}</b>`,
      'Quét mã QR, hoặc chuyển khoản tay (chạm vào số để sao chép):',
      '',
      `Ngân hàng: <b>${esc(bank.name || bank.bin)}</b>`,
      ...(bank.holder ? [`Chủ tài khoản: <b>${esc(bank.holder)}</b>`] : []),
      `Số tài khoản: <code>${esc(bank.account)}</code>`,
      `Số tiền: <code>${amount}</code>`,
      `Nội dung: <code>${code}</code>`,
      '',
      'Giữ đúng nội dung chuyển khoản. Tiền về là ví tự được cộng và bot sẽ nhắn bạn.',
    ].join('\n');
    form.set('caption', caption);
    form.set('reply_markup', JSON.stringify(inline([menu.BACK])));
    await call('sendPhoto', form).catch((err) => {
      logError(err);
      return send(chatId, caption, { html: true, rows: [menu.BACK] }); // vẫn đủ thông tin để chuyển tay
    });
  }

  async function onMessage(m, shop) {
    if (m?.chat?.type !== 'private' || !m.from || perUser(m.from.id)) return;
    const text = (m.text || '').trim();
    const [first, arg] = text.split(/\s+/);
    const cmd = first.toLowerCase().replace(/@\w+$/, '');
    const user = shop.upsertUser(m.from);
    if (await refuseBlocked(m.chat.id, user, shop)) return;
    const show = (name) => send(m.chat.id, ...viewArgs(menu.view(name, { shop, user })));

    const direct = { login: sendLogin, link: sendLink, reset: sendReset };
    const target = cmd === '/start' ? START_LINKS.get(arg) : SHORTCUTS.get(text) ?? SHORTCUTS.get(cmd);
    if (Object.hasOwn(direct, target ?? '')) {
      await direct[target](m.chat.id, user, shop);
    } else if (target) {
      await show(target);
    } else if (cmd === '/start') {
      // Mỗi tin chỉ gắn được một loại bàn phím, nên lời chào mang bàn phím dưới, tin sau mang menu.
      await send(m.chat.id, `Chào mừng đến với ${shopName}!`, { markup: KEYBOARD });
      await show('menu');
    } else if (!fallbackPerUser(m.from.id)) {
      // Trả lời tối đa một lần mỗi phút, để khách nhắn nhiều dòng không bị lặp lại câu này.
      const view = menu.view('contact', { shop, user });
      await send(m.chat.id, `Bot này chỉ trả lời tự động, shop không đọc được tin nhắn ở đây.\n\n${view.text}`, { html: true, rows: view.rows });
    }
  }

  /** Khách bấm nút trong menu: đổi nội dung ngay trên tin đó thay vì gửi thêm tin mới. */
  async function onButton(q, shop) {
    const { message: m, from } = q;
    if (m?.chat?.type !== 'private') return;
    const busy = perUser(from.id);
    // Phải trả lời thì Telegram mới tắt vòng xoay trên nút.
    call('answerCallbackQuery', { callback_query_id: q.id, ...(busy && { text: 'Bạn thao tác quá nhanh, hãy chờ một lát.' }) }).catch(logError);
    if (busy) return;

    const [name, arg] = String(q.data ?? '').split(':');
    const user = shop.upsertUser(from);
    if (await refuseBlocked(m.chat.id, user, shop)) return;
    if (name === 'topup' && arg) {
      try {
        await sendTopup(m.chat.id, user, Number(arg), shop);
      } catch (err) {
        if (!(err instanceof ShopError)) throw err; // số tiền không hợp lệ thì bỏ qua
      }
      return;
    }
    if (!menu.has(name)) return;
    const view = menu.view(name, { shop, user, arg });
    const fresh = () => send(m.chat.id, ...viewArgs(view));
    if (!m.text) return void await fresh(); // tin có ảnh QR thì không đổi thành chữ được
    await call('editMessageText', { chat_id: m.chat.id, message_id: m.message_id, ...content({ ...view, html: true }) })
      .catch((err) => (/not modified/.test(err.message) ? undefined : fresh()));
  }

  return {
    onEvent: (type, data) => { handlers[type]?.(data); },
    /** Gửi một file từ bộ nhớ, không qua đĩa. Lỗi được ném ra để bên gọi biết gửi được cho ai. */
    sendDocument(chatId, bytes, filename, caption) {
      const form = new FormData();
      form.append('chat_id', String(chatId));
      form.append('caption', caption);
      form.append('document', new Blob([bytes]), filename);
      return call('sendDocument', form, 180_000);
    },
    onMessage,
    onButton,
    async poll(shop) {
      call('setMyCommands', { commands: COMMANDS }).catch(logError);
      let offset = 0;
      for (;;) {
        try {
          const updates = await call('getUpdates', { offset, timeout: 30, allowed_updates: ['message', 'callback_query'] }, 45_000);
          for (const { update_id, message, callback_query: button } of updates) {
            offset = update_id + 1;
            await (button ? onButton(button, shop) : onMessage(message, shop));
          }
        } catch (err) {
          console.error('Bot:', err.message);
          await new Promise((r) => setTimeout(r, 5000));
        }
      }
    },
  };
}
