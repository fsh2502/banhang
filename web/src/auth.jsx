import { useEffect, useState } from 'react';
import { go, leaveAuth, post } from './lib.js';
import { ActionButton, Field, Icon } from './ui.jsx';

const Panel = ({ icon = 'send', title, intro, children }) => (
  <section className="login">
    <span className="login-mark"><Icon name={icon} /></span>
    <h1>{title}</h1>
    <p className="login-intro">{intro}</p>
    {children}
  </section>
);
const BackToShop = () => <a className="login-back" href="#/"><Icon name="arrow" /> Xem cửa hàng</a>;
const BackToLogin = () => <a className="login-back" href="#/login"><Icon name="arrow" /> Quay lại đăng nhập</a>;
const Or = () => <div className="or"><span>hoặc</span></div>;
const BotLink = ({ boot, start, children }) => (
  <a className="btn primary" target="_blank" rel="noreferrer" href={`https://t.me/${boot.bot_username}?start=${start}`}><Icon name="send" /> {children}</a>
);
const DevLogin = ({ boot, refresh }) => boot.dev_login
  && <ActionButton className="btn" onAction={async () => { await post('/auth/dev'); await refresh(); }}>Đăng nhập thử (chỉ trên máy này)</ActionButton>;

/** Form thật (không chỉ là nút) để trình quản lý mật khẩu và phím Enter hoạt động. */
export function Form({ onSubmit, label, note, children }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.currentTarget));
    setBusy(true);
    setError('');
    try { await onSubmit(data); } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  return (
    <form className="login-form" onSubmit={submit}>
      {children}
      {error && <p className="error" role="alert">{error}</p>}
      {note}
      <button type="submit" className="btn primary" disabled={busy}>{busy ? 'Đang xử lý…' : label}</button>
    </form>
  );
}
const Username = ({ hint, ...props }) => (
  <Field label="Tên đăng nhập">
    <input name="username" required maxLength="32" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck="false" {...props} />
    {hint && <small className="muted">{hint}</small>}
  </Field>
);
export function Password({ name = 'password', label = 'Mật khẩu', fresh = false }) {
  const [shown, setShown] = useState(false);
  return (
    <div className="field">
      <label htmlFor={`f-${name}`}>{label}</label>
      <span className="pw">
        <input id={`f-${name}`} name={name} type={shown ? 'text' : 'password'} required minLength={fresh ? 10 : undefined} maxLength="200" autoComplete={fresh ? 'new-password' : 'current-password'} />
        <button type="button" className="pw-eye" aria-pressed={shown} aria-label={`${shown ? 'Ẩn' : 'Hiện'} mật khẩu`} onClick={() => setShown(!shown)}>{shown ? 'Ẩn' : 'Hiện'}</button>
      </span>
      {fresh && <small className="muted">Ít nhất 10 ký tự. Đừng dùng lại mật khẩu ở trang khác.</small>}
    </div>
  );
}

// ---- Đăng nhập, đăng ký ----
export function Login({ boot, refresh }) {
  return (
    <Panel icon="user" title="Đăng nhập" intro="Dùng tài khoản bạn đã đăng ký tại shop.">
      <Form label="Đăng nhập" note={<a className="forgot" href="#/forgot">Quên mật khẩu?</a>} onSubmit={async (data) => { await post('/auth/password', data); await refresh(); }}>
        <Username />
        <Password />
      </Form>
      {boot.bot_username && <><Or /><a className="btn" href="#/telegram"><Icon name="send" /> Đăng nhập bằng Telegram</a></>}
      <DevLogin boot={boot} refresh={refresh} />
      <p className="switch">Chưa có tài khoản? <a href="#/register">Đăng ký</a></p>
      <BackToShop />
    </Panel>
  );
}

export function Register({ boot, refresh }) {
  return (
    <Panel icon="join" title="Đăng ký tài khoản" intro="Chỉ cần tên đăng nhập và mật khẩu.">
      <Form label="Đăng ký" note={<p className="muted">Khi đăng ký, bạn đồng ý với <a href="#/info">Chính sách</a> của shop.</p>} onSubmit={async (data) => { await post('/auth/register', data); await refresh(); }}>
        <Username hint="5–32 ký tự: chữ không dấu, số, gạch dưới." minLength="5" />
        <Password fresh />
      </Form>
      {boot.bot_username && <><Or /><a className="btn" href="#/telegram"><Icon name="send" /> Tiếp tục với Telegram</a></>}
      <p className="switch">Đã có tài khoản? <a href="#/login">Đăng nhập</a></p>
      <BackToShop />
    </Panel>
  );
}

/** Khách mở link của bot ở tab khác; khi quay lại tab này thì tự nhận ra đã đăng nhập hoặc liên kết. */
function useRefreshOnReturn(refresh) {
  useEffect(() => {
    const onReturn = () => { if (!document.hidden) refresh().catch(() => {}); };
    document.addEventListener('visibilitychange', onReturn);
    return () => document.removeEventListener('visibilitychange', onReturn);
  }, [refresh]);
}

export function TelegramLogin({ boot, refresh }) {
  useRefreshOnReturn(refresh);
  return (
    <Panel title="Đăng nhập bằng Telegram" intro="Bot sẽ gửi cho bạn một link riêng để đăng nhập trên trình duyệt này.">
      {boot.bot_username ? (
        <>
          <BotLink boot={boot} start="web_login">Mở bot Telegram</BotLink>
          <ol className="steps">
            <li>Mở bot và nhấn <b>Bắt đầu</b> (Start).</li>
            <li>Mở link trong tin nhắn mới nhất và xác nhận đăng nhập.</li>
          </ol>
        </>
      ) : <p className="muted">Đăng nhập Telegram chưa được cấu hình.</p>}
      <BackToLogin />
    </Panel>
  );
}

export function Forgot({ boot }) {
  return (
    <Panel icon="user" title="Quên mật khẩu" intro="Nếu tài khoản đã liên kết Telegram, bot sẽ gửi cho bạn một link đặt lại mật khẩu.">
      {boot.bot_username && <BotLink boot={boot} start="reset">Lấy link qua Telegram</BotLink>}
      <p className="muted">Chưa liên kết? <a href="#/info">Liên hệ shop</a> và cung cấp mã đơn hoặc mã nạp gần nhất.</p>
      <BackToLogin />
    </Panel>
  );
}

/** Hiện sau khi đăng ký, và mở lại được từ trang Tài khoản. */
export function LinkTelegram({ boot, refresh }) {
  useRefreshOnReturn(refresh);
  return (
    <Panel title="Liên kết Telegram" intro="Bạn nên liên kết Telegram để:">
      <ul className="why">
        <li>Trả bằng VietQR từng đơn, không cần nạp ví trước</li>
        <li>Nhận tin ngay khi tiền về và đơn hoàn tất</li>
        <li>Tự lấy lại mật khẩu khi quên</li>
      </ul>
      <BotLink boot={boot} start="link">Liên kết Telegram</BotLink>
      <button type="button" className="btn" onClick={leaveAuth}>Để sau</button>
      <p className="muted">Nếu chưa liên kết mà quên mật khẩu, bạn phải liên hệ shop để được hỗ trợ.</p>
    </Panel>
  );
}

export function Blocked({ boot }) {
  return (
    <Panel icon="user" title="Tài khoản đang bị khóa" intro={<>Lý do: <b>{boot.blocked.reason}</b></>}>
      <p>Số dư và đơn hàng của bạn vẫn được giữ nguyên.</p>
      <a className="btn primary" href="#/info">Liên hệ shop</a>
    </Panel>
  );
}

// ---- Mở từ link một lần ----
const RETRY = { login: 'telegram', link: 'link', reset: 'forgot' };

/** Trang mở từ link #login=…, #link=… hoặc #reset=…. Luôn hỏi lại, để không ai bị lừa vào nhầm tài khoản. */
export function TokenPage({ kind, token, boot, onDone }) {
  const [account, setAccount] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { post('/auth/link/check', { kind, token }).then(setAccount, (err) => setError(err.message)); }, [kind, token]);
  // Bấm sang mục khác nghĩa là bỏ qua link này.
  useEffect(() => {
    addEventListener('hashchange', onDone);
    return () => removeEventListener('hashchange', onDone);
  }, [onDone]);

  if (error) {
    return (
      <Panel title="Link không dùng được" intro={error}>
        <button type="button" className="btn primary" onClick={() => { go(RETRY[kind]); onDone(); }}>Lấy link mới</button>
      </Panel>
    );
  }
  if (!account) return <p className="empty">Đang kiểm tra link…</p>;
  const who = <><b>{account.name || 'Telegram'}</b> (ID {account.id})</>;
  const cancel = <button type="button" className="btn" onClick={() => onDone()}>Hủy</button>;

  if (kind === 'reset') {
    return (
      <Panel icon="user" title="Đặt lại mật khẩu" intro={<>Đặt mật khẩu mới cho tài khoản <b>{account.login}</b>. Mọi thiết bị đang đăng nhập sẽ bị đăng xuất.</>}>
        <Form label="Lưu mật khẩu mới" onSubmit={async ({ password }) => { await post('/auth/reset', { token, password }); await onDone(); }}>
          <input type="hidden" name="username" autoComplete="username" value={account.login ?? ''} readOnly />
          <Password label="Mật khẩu mới" fresh />
        </Form>
        {cancel}
      </Panel>
    );
  }
  if (kind === 'link') {
    return (
      <Panel title="Liên kết Telegram" intro={<>Gộp tài khoản web của bạn vào Telegram {who}. Số dư và đơn hàng sẽ dùng chung, và không tách ra lại được.</>}>
        <Form label="Liên kết" onSubmit={async (data) => { await post('/auth/telegram', { ...data, token }); await onDone(); }}>
          <Username defaultValue={boot.user?.web ? boot.user.login : ''} />
          <Password />
        </Form>
        <p className="muted">Nếu đó không phải Telegram của bạn, hãy bấm Hủy.</p>
        {cancel}
      </Panel>
    );
  }
  return (
    <Panel title="Xác nhận đăng nhập" intro={<>Đăng nhập trình duyệt này vào tài khoản {who}?</>}>
      <ActionButton onAction={async () => { await post('/auth/link', { token }); await onDone(); }}>Đăng nhập</ActionButton>
      <p className="muted">Nếu đây không phải tài khoản của bạn, hãy bấm Hủy.</p>
      {cancel}
    </Panel>
  );
}

/** Phần bảo mật trong trang Tài khoản, chỉ có với người đã có tên đăng nhập web. */
export function AccountSecurity({ boot, refresh }) {
  const { user } = boot;
  const [saved, setSaved] = useState(false);
  if (!user.login) return null;
  return (
    <>
      {user.web && boot.bot_username && (
        <section className="card stack">
          <h2>Liên kết Telegram</h2>
          <p className="muted">Để trả bằng VietQR từng đơn, nhận thông báo và tự lấy lại mật khẩu khi quên.</p>
          <a className="btn primary" href="#/link"><Icon name="send" /> Liên kết Telegram</a>
        </section>
      )}
      <details className="card">
        <summary>Đổi mật khẩu (tài khoản {user.login})</summary>
        <Form key={String(saved)} label="Đổi mật khẩu" onSubmit={async ({ current, password }) => {
          setSaved(false);
          await post('/auth/change-password', { current, password });
          await refresh();
          setSaved(true);
        }}>
          <Password name="current" label="Mật khẩu hiện tại" />
          <Password label="Mật khẩu mới" fresh />
        </Form>
        {saved && <p role="status">Đã đổi. Các thiết bị khác đã bị đăng xuất.</p>}
      </details>
    </>
  );
}
