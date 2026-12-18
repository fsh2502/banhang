import { useEffect, useState } from 'react';
import { api, dateTime, post, useLoad, vnd } from './lib.js';
import { ActionButton, CopyButton, Field, OrderBadge, REASONS, Status } from './ui.jsx';

const FILTERS = [['', 'Tất cả'], ['telegram', 'Telegram'], ['web', 'Web'], ['blocked', 'Đang khóa']];
const SORTS = [['new', 'Mới nhất'], ['balance', 'Số dư nhiều nhất'], ['spent', 'Mua nhiều nhất']];
const nameOf = (u) => u.login || u.first_name || 'Khách';
const Kind = ({ user }) => (
  <>
    <span className="badge">{user.id < 0 ? 'Web' : user.login ? 'Telegram + Web' : 'Telegram'}</span>
    {!!user.blocked && <span className="badge blocked">Đang khóa</span>}
  </>
);

export function Customers() {
  const [open, setOpen] = useState(null); // ID khách đang xem
  const [view, setView] = useState({ q: '', filter: '', sort: 'new', page: 0 });
  if (open != null) return <Customer id={open} onBack={() => setOpen(null)} />;
  return <CustomerList view={view} setView={setView} onOpen={setOpen} />;
}

function CustomerList({ view, setView, onOpen }) {
  const [text, setText] = useState(view.q);
  const load = useLoad(`/admin/users?${new URLSearchParams(view)}`);
  const change = (part) => setView((v) => ({ ...v, page: 0, ...part }));
  // Chờ gõ xong mới tìm, để không gọi máy chủ theo từng phím.
  useEffect(() => {
    if (text === view.q) return undefined;
    const id = setTimeout(() => setView((v) => ({ ...v, page: 0, q: text })), 300);
    return () => clearTimeout(id);
  }, [text, view.q, setView]);

  return (
    <>
      <Field label="Tìm theo tên, @username, ID, mã đơn hoặc mã nạp">
        <input type="search" autoCapitalize="none" spellCheck="false" maxLength="100" value={text} onChange={(e) => setText(e.target.value)} />
      </Field>
      <div className="chips" role="group" aria-label="Lọc khách">
        {FILTERS.map(([id, label]) => <button type="button" key={id} aria-pressed={view.filter === id} onClick={() => change({ filter: id })}>{label}</button>)}
      </div>
      <Field label="Sắp xếp">
        <select value={view.sort} onChange={(e) => change({ sort: e.target.value })}>
          {SORTS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </Field>
      <Status load={load}>
        {(d) => (
          <>
            <p className="muted">{d.found === d.total ? `${d.total} tài khoản` : `Tìm thấy ${d.found} trong ${d.total} tài khoản`} · Tổng số dư ví của mọi khách: {vnd(d.balance)}</p>
            {!d.found && <p className="empty">Không có tài khoản nào khớp.</p>}
            {d.users.map((u) => (
              <button type="button" key={u.id} className="card row customer" onClick={() => onOpen(u.id)}>
                <span>
                  <b>{nameOf(u)}</b> {u.username && <span className="muted">@{u.username}</span>}<br />
                  <Kind user={u} /><br />
                  <span className="muted">Tạo {dateTime(u.created_at)}</span>
                </span>
                <span className="right"><b>{vnd(u.balance)}</b><br /><span className="muted">{u.paid} đơn · {vnd(u.spent)}</span></span>
              </button>
            ))}
            {d.pages > 1 && (
              <div className="row">
                <button type="button" className="btn small" disabled={d.page === 0} onClick={() => change({ page: d.page - 1 })}>Trước</button>
                <span className="muted">Trang {d.page + 1}/{d.pages}</span>
                <button type="button" className="btn small" disabled={d.page === d.pages - 1} onClick={() => change({ page: d.page + 1 })}>Sau</button>
              </div>
            )}
          </>
        )}
      </Status>
    </>
  );
}

function Customer({ id, onBack }) {
  const load = useLoad(`/admin/users/${id}`);
  useEffect(() => { window.scrollTo(0, 0); }, []);
  return (
    <>
      <button type="button" className="btn small start" onClick={onBack}>← Danh sách</button>
      <Status load={load}>
        {(u) => (
          <>
            <section className="card stack">
              <div><h2>{nameOf(u)}</h2><Kind user={u} /></div>
              {!!u.blocked && <p className="error">Khóa từ {dateTime(u.blocked)}. Lý do: {u.block_reason}</p>}
              <dl className="facts">
                <div><dt>ID</dt><dd>{u.id}</dd></div>
                {u.login && <div><dt>Tên đăng nhập web</dt><dd>{u.login}</dd></div>}
                {u.id > 0 && <div><dt>Telegram</dt><dd>{u.username ? <a href={`https://t.me/${u.username}`} target="_blank" rel="noreferrer">@{u.username}</a> : `${u.first_name} (không có @username)`}</dd></div>}
                <div><dt>Ngày tạo</dt><dd>{dateTime(u.created_at)}</dd></div>
                <div><dt>Số dư ví</dt><dd><b>{vnd(u.balance)}</b></dd></div>
                <div><dt>Đã mua</dt><dd>{u.paid} đơn · {vnd(u.spent)}</dd></div>
              </dl>
            </section>
            <History title="Đơn hàng" empty="Chưa có đơn nào." items={u.orders}>
              {(o) => (
                <div key={o.code} className="row line">
                  <span>{o.product} × {o.qty}<br /><span className="muted">{o.code} · {dateTime(o.created_at)}</span></span>
                  <span className="right">{vnd(o.amount)}<br /><OrderBadge status={o.status} /></span>
                </div>
              )}
            </History>
            <History title="Biến động ví" empty="Chưa có giao dịch." items={u.history}>
              {(h) => (
                <div key={h.id} className="row line">
                  <span>{REASONS[h.reason] || h.reason}<br /><span className="muted">{h.ref} · {dateTime(h.created_at)}</span></span>
                  <b className={h.delta > 0 ? 'plus' : ''}>{h.delta > 0 ? '+' : ''}{vnd(h.delta)}</b>
                </div>
              )}
            </History>
            <History title="Mã nạp" empty="Chưa tạo mã nạp nào." items={u.topups}>
              {(t) => (
                <div key={t.code} className="row line">
                  <span>{t.code}<br /><span className="muted">{dateTime(t.created_at)}</span></span>
                  <span className="right">{vnd(t.amount)}<br /><span className="muted">{t.received ? `đã nhận ${vnd(t.received)}` : 'chưa nhận tiền'}</span></span>
                </div>
              )}
            </History>
            <BalanceForm user={u} reload={load.reload} />
            {u.login && !u.blocked && <ResetLink user={u} />}
            <BlockForm key={u.blocked} user={u} reload={load.reload} onGone={onBack} />
          </>
        )}
      </Status>
    </>
  );
}

/** Đặt lại số dư ví. Khách có Telegram nhận tin nhắn ngay khi lưu. */
function BalanceForm({ user, reload }) {
  const [balance, setBalance] = useState(String(user.balance));
  const [reason, setReason] = useState('');
  const [done, setDone] = useState('');
  // Sau khi lưu (hoặc tiền vừa về), ô nhập theo số dư mới.
  useEffect(() => { setBalance(String(user.balance)); }, [user.balance]);
  const target = Number(balance);
  const delta = balance === '' ? 0 : target - user.balance;
  return (
    <details className="card" open={!!done}>
      <summary>Chỉnh số dư ví</summary>
      <div className="stack">
        <div className="pair">
          <Field label="Số dư mới (đ)">
            <input inputMode="numeric" value={balance} onChange={(e) => { setBalance(e.target.value.replace(/\D/g, '').slice(0, 10)); setDone(''); }} />
          </Field>
          <p>Hiện có {vnd(user.balance)}{delta !== 0 && <><br /><b className={delta > 0 ? 'plus' : 'error'}>{delta > 0 ? '+' : '−'}{vnd(Math.abs(delta))}</b></>}</p>
        </div>
        <Field label="Lý do (khách sẽ thấy)">
          <textarea rows="2" maxLength="200" value={reason} onChange={(e) => { setReason(e.target.value); setDone(''); }} />
        </Field>
        <p className="muted">
          {user.id > 0
            ? 'Khách nhận tin nhắn Telegram ngay khi lưu (nếu đã từng bấm Start với bot). Mọi quản trị viên cũng được báo.'
            : 'Khách này chưa liên kết Telegram nên không nhận được tin nhắn. Họ sẽ thấy số dư mới và lý do trong lịch sử ví.'}
        </p>
        <ActionButton className="btn start" disabled={balance === '' || !delta || !reason.trim()} onAction={async () => {
          if (!confirm(`Đổi số dư của “${nameOf(user)}” từ ${vnd(user.balance)} thành ${vnd(target)}?`)) return;
          const r = await post(`/admin/users/${user.id}/balance`, { balance: target, current: user.balance, reason });
          setReason('');
          setDone(`Đã lưu. Số dư mới ${vnd(r.balance)}. ${r.notified ? 'Đã gửi thông báo cho khách qua Telegram.' : 'Khách không nhận được tin nhắn Telegram.'}`);
          await reload();
        }}>Lưu số dư</ActionButton>
        {done && <p role="status">{done}</p>}
      </div>
    </details>
  );
}

const History = ({ title, empty, items, children }) => (
  <details className="card">
    <summary>{title} ({items.length === 20 ? '20 gần nhất' : items.length})</summary>
    {items.length ? items.map(children) : <p className="muted">{empty}</p>}
  </details>
);

/** Giúp khách quên mật khẩu. */
function ResetLink({ user }) {
  const [link, setLink] = useState('');
  return (
    <details className="card">
      <summary>Khách quên mật khẩu</summary>
      <div className="stack">
        {user.id > 0
          ? <p>Khách này tự lấy lại được mật khẩu: bảo họ bấm “Quên mật khẩu?” rồi lấy link qua Telegram.</p>
          : <p><b>Hãy xác minh trước.</b> Yêu cầu khách tự nói ra mã đơn hoặc mã nạp, kèm ảnh giao dịch ngân hàng. Đừng đọc các mã ở trang này cho họ. Ai có link này sẽ vào được ví của khách.</p>}
        <ActionButton className="btn" onAction={async () => {
          if (!confirm(`Tạo link đặt lại mật khẩu cho “${user.login}”?`)) return;
          setLink((await post(`/admin/users/${user.id}/reset`)).link);
        }}>Tạo link đặt lại mật khẩu</ActionButton>
        {link && (
          <>
            <code>{link}</code>
            <div><CopyButton text={link} /></div>
            <p className="muted">Gửi riêng cho khách. Link dùng một lần, hết hạn sau 1 giờ.</p>
          </>
        )}
      </div>
    </details>
  );
}

function BlockForm({ user, reload, onGone }) {
  const [reason, setReason] = useState('');
  if (user.admin) return <p className="muted">Đây là quản trị viên nên không khóa được.</p>;
  const empty = user.id < 0 && !user.balance && !user.orders.length && !user.topups.length && !user.history.length;
  return (
    <section className="card stack">
      {user.blocked ? (
        <ActionButton onAction={async () => { await post(`/admin/users/${user.id}/unblock`); await reload(); }}>Mở khóa tài khoản</ActionButton>
      ) : (
        <>
          <h2>Khóa tài khoản</h2>
          <p className="muted">Khách bị đăng xuất và không dùng shop được nữa. Ví và đơn vẫn giữ nguyên, mở khóa được bất cứ lúc nào.</p>
          <Field label="Lý do (khách sẽ thấy)"><textarea rows="2" maxLength="500" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
          <ActionButton className="btn danger" disabled={!reason.trim()} onAction={async () => {
            if (!confirm(`Khóa “${nameOf(user)}”?`)) return;
            await post(`/admin/users/${user.id}/block`, { reason });
            await reload();
          }}>Khóa tài khoản</ActionButton>
        </>
      )}
      {empty && (
        <div className="stack danger-zone">
          <p className="muted">Tài khoản này chưa có giao dịch nào nên xóa hẳn được.</p>
          <ActionButton className="btn small danger start" onAction={async () => {
            if (!confirm(`Xóa hẳn “${nameOf(user)}”? Không hoàn tác được.`)) return;
            await api(`/admin/users/${user.id}`, { method: 'DELETE' });
            onGone();
          }}>Xóa tài khoản</ActionButton>
        </div>
      )}
    </section>
  );
}
