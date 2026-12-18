import { useEffect, useState } from 'react';

const PATHS = {
  shop: 'M4 9 5.5 4h13L20 9M4 9v11h16V9M4 9h16M9 20v-6h6v6',
  orders: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0',
  join: 'M10 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21a8 8 0 0 1 16 0M19 7v6M16 10h6',
  admin: 'M4 6h10M18 6h2M4 12h2M10 12h10M4 18h10M18 18h2M16 4v4M8 10v4M16 16v4',
  back: 'M15 5l-7 7 7 7',
  arrow: 'M19 12H5M11 6l-6 6 6 6',
  send: 'M21 3 3 10.5l7 3 3 7zM10 13.5 21 3',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4',
  theme: 'M20 14a8 8 0 1 1-10-10 7 7 0 0 0 10 10z',
};
export const Icon = ({ name }) => (
  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PATHS[name]} /></svg>
);

export function CopyButton({ text, label = 'Sao chép' }) {
  const [state, setState] = useState('');
  useEffect(() => {
    if (!state) return undefined;
    const id = setTimeout(() => setState(''), 1800);
    return () => clearTimeout(id);
  }, [state]);
  const copy = () => navigator.clipboard.writeText(text).then(() => setState('Đã chép'), () => setState('Không chép được'));
  return <button type="button" className="btn small" onClick={copy}>{state || label}</button>;
}

/** Nút chạy một việc bất đồng bộ: tự khóa khi đang chạy và hiện lỗi ngay bên dưới. */
export function ActionButton({ onAction, children, className = 'btn primary', disabled, type = 'button' }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async () => {
    setBusy(true);
    setError('');
    try { await onAction(); } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  return (
    <>
      <button type={type} className={className} disabled={disabled || busy} onClick={run}>{busy ? 'Đang xử lý…' : children}</button>
      {error && <p className="error" role="alert">{error}</p>}
    </>
  );
}

export function Status({ load, empty, children }) {
  if (load.error && !load.data) {
    return <div className="empty"><p>{load.error.message}</p><button type="button" className="btn" onClick={load.reload}>Thử lại</button></div>;
  }
  if (!load.data) return <p className="empty">Đang tải…</p>;
  if (Array.isArray(load.data) && !load.data.length) return <p className="empty">{empty}</p>;
  return children(load.data);
}

const ORDER_STATUS = { pending: 'Chờ thanh toán', paid: 'Hoàn tất', cancelled: 'Đã hủy', expired: 'Hết hạn' };
export const OrderBadge = ({ status }) => <span className={`badge ${status}`}>{ORDER_STATUS[status]}</span>;

export const Field = ({ label, children }) => <label className="field"><span>{label}</span>{children}</label>;

/** Tên các loại biến động ví. */
export const REASONS = { refund: 'Hoàn tiền đơn hàng', purchase: 'Mua hàng', topup: 'Nạp ví', overpaid: 'Hoàn tiền chuyển thừa', unapplied_transfer: 'Tiền về không khớp đơn chờ', adjust: 'Shop điều chỉnh' };
