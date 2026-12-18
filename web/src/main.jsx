import { useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Admin } from './admin.jsx';
import { Blocked, Forgot, LinkTelegram, Login, Register, TelegramLogin, TokenPage } from './auth.jsx';
import { api, go, leaveAuth, loadTelegram, rememberPage, setBackButton, telegramScheme, useRoute } from './lib.js';
import { Account, InfoPage, OrderPage, Orders, ProductPage, Shop, TopupPage } from './screens.jsx';
import './styles.css';
import { Icon } from './ui.jsx';

function applyTheme(theme) {
  document.documentElement.dataset.theme =
    theme || telegramScheme() || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
}
const savedTheme = () => { try { return localStorage.getItem('theme'); } catch { return null; } };
function toggleTheme() {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  try { localStorage.setItem('theme', next); } catch { /* không lưu được cũng không sao */ }
  applyTheme(next);
}

const GUEST_PAGES = { login: Login, register: Register, telegram: TelegramLogin, forgot: Forgot };
const PRIVATE_PAGES = ['orders', 'me', 'topup', 'admin', 'link'];

function App({ link }) {
  const [boot, setBoot] = useState(null);
  const [error, setError] = useState('');
  const [token, setToken] = useState(link); // { kind, token } khi mở từ link một lần
  const [page, arg] = useRoute();

  const refresh = useCallback(() => api('/bootstrap').then((data) => {
    setBoot(data);
    document.title = data.shop_name;
  }), []);
  useEffect(() => { refresh().catch((err) => setError(err.message)); }, [refresh]);
  const leaveLogin = useCallback(() => refresh().catch((err) => setError(err.message)).then(() => setToken(null)), [refresh]);

  // Khách ở trang cần đăng nhập thì nhớ trang đó; đăng nhập xong thì rời các trang đăng nhập.
  const signedIn = boot ? !!boot.user : null;
  const canLink = !!boot?.user?.web && !!boot.bot_username;
  useEffect(() => {
    if (signedIn === null || token) return;
    if (!signedIn && PRIVATE_PAGES.includes(page)) rememberPage();
    if (signedIn && page === 'register' && canLink) go('link');
    else if (signedIn && (GUEST_PAGES[page] || (page === 'link' && !canLink))) leaveAuth();
  }, [signedIn, canLink, page, token]);

  const nested = (page === 'p' || page === 'orders' || page === 'topup') && !!arg;
  // Nút của bot có thể mở thẳng trang này, khi đó chưa có trang trước để quay về.
  const parent = { orders: 'orders', topup: 'me' }[page] ?? '';
  useEffect(() => setBackButton(nested, () => go(parent)), [nested, parent]);

  if (!boot) {
    return <div className="empty"><p>{error || 'Đang tải…'}</p>{error && <button type="button" className="btn" onClick={() => location.reload()}>Thử lại</button>}</div>;
  }

  const { user } = boot;
  const props = { boot, refresh, arg };
  // Chỉ gặp trong Telegram: trên web thì khóa là bị đăng xuất luôn.
  const locked = boot.blocked && (GUEST_PAGES[page] || PRIVATE_PAGES.includes(page));
  const GuestPage = user ? null : locked ? Blocked : GUEST_PAGES[page] ?? (PRIVATE_PAGES.includes(page) ? Login : null);
  let screen;
  if (token) screen = <TokenPage {...token} boot={boot} onDone={leaveLogin} />;
  else if (GuestPage) screen = <GuestPage {...props} />;
  else if (GUEST_PAGES[page] || (page === 'link' && !canLink)) screen = null; // đang chuyển trang, xem useEffect ở trên
  else if (page === 'link') screen = <LinkTelegram {...props} />;
  else if (page === 'p') screen = <ProductPage key={arg} {...props} />;
  else if (page === 'orders') screen = arg ? <OrderPage key={arg} {...props} /> : <Orders />;
  else if (page === 'topup') screen = <TopupPage key={arg} {...props} />;
  else if (page === 'info') screen = <InfoPage />;
  else if (page === 'me') screen = <Account {...props} />;
  else if (page === 'admin' && user.admin) screen = <Admin refreshShop={refresh} />;
  else screen = <Shop {...props} />;

  const tabs = [['', 'Cửa hàng', 'shop'], ['orders', 'Đơn hàng', 'orders'], ['me', 'Tài khoản', 'user']];
  if (user?.admin) tabs.push(['admin', 'Quản trị', 'admin']);
  const current = page === 'p' ? '' : page === 'topup' || page === 'link' || GUEST_PAGES[page] ? 'me' : page;

  return (
    <>
      <header className="top">
        {nested
          ? <button type="button" className="icon-btn" aria-label="Quay lại" onClick={() => go(parent)}><Icon name="back" /></button>
          : null}
        <a className="brand" href="#/">{boot.shop_name}</a>
        {!user && !token && (GuestPage
          ? <a className="btn primary small" href="#/">Cửa hàng</a>
          : <a className="btn primary small" href="#/login">Đăng nhập</a>)}
        <button type="button" className="icon-btn" aria-label="Đổi giao diện sáng/tối" onClick={toggleTheme}><Icon name="theme" /></button>
      </header>
      {error && <p className="error banner" role="alert">{error}</p>}
      <main>{screen}</main>
      {page !== 'info' && page !== 'admin' && <footer><a href="#/info">Chính sách & liên hệ</a></footer>}
      <nav className="tabs" aria-label="Điều hướng chính">
        {tabs.map(([path, label, icon]) => (
          <a key={path} href={`#/${path}`} aria-current={current === path ? 'page' : undefined}><Icon name={icon} /><span>{label}</span></a>
        ))}
      </nav>
    </>
  );
}

const ONE_TIME = /^#(login|link|reset)=([\w-]+)/;
async function start() {
  applyTheme(savedTheme());
  const [, kind, token] = ONE_TIME.exec(location.hash) ?? [];
  if (token) {
    // Xóa mã khỏi thanh địa chỉ và lịch sử; từ đây nó chỉ còn trong bộ nhớ của trang.
    history.replaceState(null, '', `${location.pathname}#/`);
  } else {
    await loadTelegram();
    applyTheme(savedTheme());
    // /?signin=1 mở thẳng trang đăng nhập, /?go=p/ABC mở thẳng một trang (nút của bot dùng).
    const query = new URLSearchParams(location.search);
    const target = query.has('signin') ? 'login' : query.get('go');
    if (target && /^[\w/-]+$/.test(target)) history.replaceState(null, '', `${location.pathname}#/${target}`);
  }
  createRoot(document.getElementById('root')).render(<App link={token ? { kind, token } : null} />);
}
// Dán link đăng nhập vào tab đang mở shop chỉ đổi phần sau dấu #, nên phải tự tải lại.
addEventListener('hashchange', () => { if (ONE_TIME.test(location.hash)) location.reload(); });
start();
