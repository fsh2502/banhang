import { useState } from 'react';
import { api, dateTime, post, useLoad, vnd } from './lib.js';
import { Coupons } from './coupons.jsx';
import { Customers } from './customers.jsx';
import { Stats } from './stats.jsx';
import { StockPanel } from './stock.jsx';
import { ActionButton, Field, OrderBadge, Status } from './ui.jsx';

const BLANK = { name: '', category: '', icon: '📦', price: '', low_stock: '3', description: '', active: true, by_unit: false };

export function Admin({ refreshShop }) {
  const load = useLoad('/admin/overview');
  const [tab, setTab] = useState('products');
  const reload = () => Promise.all([load.reload(), refreshShop()]);
  return (
    <div className="stack">
      <h1>Quản trị</h1>
      <div className="chips" role="group" aria-label="Mục quản trị">
        {[['products', 'Sản phẩm'], ['orders', 'Đơn hàng'], ['stats', 'Thống kê'], ['coupons', 'Mã giảm giá'], ['transfers', 'Tiền vào'], ['customers', 'Khách hàng'], ['info', 'Chính sách'], ['log', 'Nhật ký']].map(([id, label]) => (
          <button type="button" key={id} aria-pressed={tab === id} onClick={() => setTab(id)}>{label}</button>
        ))}
      </div>
      <Status load={load}>
        {(d) => (
          <>
            {tab === 'products' && <Products products={d.products} reload={reload} />}
            {tab === 'orders' && <AdminOrders orders={d.orders} revenue={d.revenue} reload={reload} />}
            {tab === 'transfers' && <Transfers transfers={d.transfers} reload={reload} />}
            {tab === 'stats' && <Stats />}
            {tab === 'coupons' && <Coupons products={d.products} />}
            {tab === 'customers' && <Customers />}
            {tab === 'info' && <InfoForm info={d.info} reload={reload} />}
            {tab === 'log' && <><BackupInfo d={d} reload={reload} /><Log entries={d.log} /></>}
          </>
        )}
      </Status>
    </div>
  );
}

function Products({ products, reload }) {
  const [editing, setEditing] = useState(null); // ref sản phẩm, 'new' hoặc null
  const [stockOf, setStockOf] = useState(null); // ref sản phẩm đang mở kho
  const toggle = (value, set, ref, other) => { set(value === ref ? null : ref); other(null); };
  const done = async () => { await reload(); setEditing(null); };
  return (
    <>
      {editing === 'new'
        ? <section className="card"><ProductForm onDone={done} onCancel={() => setEditing(null)} /></section>
        : <button type="button" className="btn primary" onClick={() => setEditing('new')}>Thêm sản phẩm</button>}
      {products.map((p) => (
        <section key={p.ref} className={`card stack ${p.active ? '' : 'sold-out'}`}>
          <div className="row">
            <span>{p.icon} <b>{p.name}</b><br /><span className="muted">{p.category} · {p.by_unit ? (p.stock ? (p.price_from === p.price_to ? vnd(p.price_from) : `${vnd(p.price_from)} – ${vnd(p.price_to)}`) : 'giá theo từng món') : vnd(p.price)} · kho {p.stock}</span>{!!p.active && p.stock <= p.low_stock && p.low_stock > 0 && <span className="badge pending">{p.stock ? 'Sắp hết' : 'Hết hàng'}</span>}<span className="muted">{p.active ? '' : ' · đang ẩn'}</span></span>
            <span className="actions">
              <button type="button" className="btn small" aria-expanded={stockOf === p.ref} onClick={() => toggle(stockOf, setStockOf, p.ref, setEditing)}>{stockOf === p.ref ? 'Đóng kho' : 'Kho hàng'}</button>
              <button type="button" className="btn small" aria-expanded={editing === p.ref} onClick={() => toggle(editing, setEditing, p.ref, setStockOf)}>{editing === p.ref ? 'Đóng' : 'Sửa'}</button>
            </span>
          </div>
          {stockOf === p.ref && <StockPanel product={p} reload={reload} />}
          {editing === p.ref && (
            <>
              <ProductForm product={p} onDone={done} onCancel={() => setEditing(null)} />
              <div className="stack danger-zone">
                <p className="muted">Xóa sản phẩm sẽ xóa luôn {p.stock} đơn vị chưa bán và không hoàn tác được. Đơn khách đã mua vẫn giữ nguyên. Nếu chỉ muốn ngừng bán tạm thời, hãy bỏ chọn “Đang bán”.</p>
                <ActionButton className="btn small danger start" onAction={async () => {
                  if (!confirm(`Xóa hẳn “${p.name}” và ${p.stock} đơn vị chưa bán?`)) return;
                  await api(`/admin/products/${p.ref}`, { method: 'DELETE' });
                  await done();
                }}>Xóa sản phẩm</ActionButton>
              </div>
            </>
          )}
        </section>
      ))}
    </>
  );
}

function ProductForm({ product, onDone, onCancel }) {
  const [form, setForm] = useState(product ? { ...product, price: String(product.price), low_stock: String(product.low_stock), active: !!product.active, by_unit: !!product.by_unit } : BLANK);
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });
  const save = async () => {
    const { name, category, icon, description, active, by_unit } = form;
    const body = { name, category, icon, description, active, by_unit, price: Number(form.price), low_stock: Number(form.low_stock) };
    await (product ? api(`/admin/products/${product.ref}`, { method: 'PUT', body }) : post('/admin/products', body));
    await onDone();
  };
  return (
    <div className="stack">
      <Field label="Tên"><input maxLength="120" value={form.name} onChange={set('name')} /></Field>
      <Field label="Danh mục"><input maxLength="60" value={form.category} onChange={set('category')} /></Field>
      <div className="pair">
        <Field label={form.by_unit ? 'Giá chung (đ)' : 'Giá (đ)'}><input inputMode="numeric" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value.replace(/\D/g, '').slice(0, 9) })} /></Field>
        <Field label="Biểu tượng (emoji)"><input maxLength="16" value={form.icon} onChange={set('icon')} /></Field>
      </div>
      <Field label="Báo cho quản trị khi kho còn (0 = không báo)"><input inputMode="numeric" value={form.low_stock} onChange={(e) => setForm({ ...form, low_stock: e.target.value.replace(/\D/g, '').slice(0, 4) })} /></Field>
      <Field label="Mô tả"><textarea rows="4" maxLength="4000" value={form.description} onChange={set('description')} /></Field>
      <label><input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} /> Đang bán</label>
      <label><input type="checkbox" checked={form.by_unit} onChange={(e) => setForm({ ...form, by_unit: e.target.checked })} /> Khách tự chọn từng món, mỗi món một giá riêng</label>
      {form.by_unit && <p className="muted">Nhập hàng theo dạng <code>nội dung|…|thông tin tìm kiếm|giá</code>. Giá chung chỉ dùng cho món chưa có giá riêng.</p>}
      <div className="actions">
        <ActionButton onAction={save}>Lưu</ActionButton>
        <button type="button" className="btn" onClick={onCancel}>Hủy</button>
      </div>
    </div>
  );
}

function AdminOrders({ orders, revenue, reload }) {
  return (
    <>
      <p>Doanh thu: <b>{vnd(revenue.total)}</b> từ {revenue.count} đơn hoàn tất{revenue.refunded > 0 && <>, sau khi trừ {vnd(revenue.refunded)} đã hoàn</>}.</p>
      {!orders.length && <p className="empty">Chưa có đơn nào.</p>}
      {orders.map((o) => (
        <section key={o.code} className="card stack">
          <div className="row">
            <span><b>{o.product}</b> × {o.qty}<br /><span className="muted">{o.code} · {o.buyer || o.user_id}{o.username && ` (@${o.username})`}{o.user_id < 0 && ' (tài khoản web)'} · {dateTime(o.created_at)}</span></span>
            <span className="right"><b>{vnd(o.amount)}</b><br /><OrderBadge status={o.status} /></span>
          </div>
          {o.warranty_status && <p><b>Bảo hành:</b> {o.warranty_message}</p>}
          {o.warranty_reply && <p><b>Đã trả lời:</b> {o.warranty_reply}</p>}
          {o.discount > 0 && <p className="muted">Mã {o.coupon}: đã giảm {vnd(o.discount)}.</p>}
          {o.refunded > 0 && <p>Đã hoàn <b>{vnd(o.refunded)}</b>.</p>}
          {o.warranty_status === 'open' && <ReplyForm code={o.code} reload={reload} />}
          {o.status === 'paid' && o.refunded < o.amount && <RefundForm key={o.refunded} order={o} reload={reload} />}
        </section>
      ))}
    </>
  );
}

function ReplyForm({ code, reload }) {
  const [reply, setReply] = useState('');
  return (
    <>
      <Field label="Trả lời khách (có thể kèm hàng thay thế)"><textarea rows="3" maxLength="4000" value={reply} onChange={(e) => setReply(e.target.value)} /></Field>
      <ActionButton className="btn" disabled={!reply.trim()} onAction={async () => { await post(`/admin/orders/${code}/warranty`, { reply }); await reload(); }}>Gửi trả lời</ActionButton>
    </>
  );
}

function RefundForm({ order, reload }) {
  const left = order.amount - order.refunded;
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(String(left));
  const [reason, setReason] = useState('');
  if (!open) return <button type="button" className="btn small start" onClick={() => setOpen(true)}>Hoàn tiền</button>;
  return (
    <div className="stack">
      <Field label={`Số tiền hoàn vào ví khách (tối đa ${vnd(left)})`}>
        <input inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, '').slice(0, 9))} />
      </Field>
      <Field label="Lý do (khách sẽ thấy)"><textarea rows="2" maxLength="1000" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      <div className="actions">
        <ActionButton disabled={!reason.trim() || !Number(amount) || Number(amount) > left} onAction={async () => {
          if (!confirm(`Hoàn ${vnd(Number(amount))} vào ví khách?`)) return;
          try {
            await post(`/admin/orders/${order.code}/refund`, { amount: Number(amount), reason, refunded: order.refunded });
          } finally {
            await reload();
          }
        }}>Hoàn {vnd(Number(amount))}</ActionButton>
        <button type="button" className="btn" onClick={() => setOpen(false)}>Đóng</button>
      </div>
    </div>
  );
}

const SAMPLE_POLICY = `BẢO HÀNH
- Thời hạn: […] ngày kể từ lúc mua.
- Được bảo hành khi: […]
- Không bảo hành khi: […]

HOÀN TIỀN
- Shop hoàn tiền khi hàng lỗi mà không đổi được hàng khác.
- Thời gian xử lý: trong […] giờ.`;

function InfoForm({ info, reload }) {
  const [form, setForm] = useState({ telegram: info.telegram, contact: info.contact, policy: info.policy });
  const [saved, setSaved] = useState(false);
  const set = (key) => (e) => { setForm({ ...form, [key]: e.target.value }); setSaved(false); };
  const unfinished = form.policy.includes('[…]');
  return (
    <section className="card stack">
      <p className="muted">Khách xem nội dung này ở trang <a href="#/info">Chính sách & liên hệ</a>.</p>
      <Field label="Telegram hỗ trợ khách"><input maxLength="33" placeholder="ten_cua_ban" value={form.telegram} onChange={set('telegram')} /></Field>
      <Field label="Liên hệ khác (điện thoại, giờ làm việc…)"><textarea rows="3" maxLength="500" value={form.contact} onChange={set('contact')} /></Field>
      <Field label="Chính sách bảo hành và hoàn tiền"><textarea rows="12" maxLength="10000" value={form.policy} onChange={set('policy')} /></Field>
      {!form.policy && <button type="button" className="btn small start" onClick={() => setForm({ ...form, policy: SAMPLE_POLICY })}>Dùng mẫu có sẵn</button>}
      {unfinished && <p className="muted">Hãy thay hết các chỗ […] trước khi lưu.</p>}
      <ActionButton disabled={unfinished} onAction={async () => {
        await api('/admin/info', { method: 'PUT', body: form });
        await reload();
        setSaved(true);
      }}>Lưu</ActionButton>
      {saved && <p role="status">Đã lưu.</p>}
    </section>
  );
}

function BackupInfo({ d, reload }) {
  const [done, setDone] = useState('');
  return (
    <section className="card stack">
      <p>{d.last_backup ? <>Bản sao lưu gần nhất: <b>{d.last_backup}</b> (giờ Việt Nam).</> : 'Chưa có bản sao lưu nào.'}</p>
      {d.telegram_backup === 'off'
        ? <p className="muted">Gửi sao lưu qua Telegram đang tắt.</p>
        : <>
          <p className="muted">
            Sau mỗi lần sao lưu, bot tự gửi cho quản trị viên {d.telegram_backup === 'both' ? 'bản mã hóa và bản đã giải mã' : 'bản mã hóa'}.
            {d.telegram_backup === 'both' && ' Bản giải mã đọc được toàn bộ dữ liệu, kể cả hàng trong kho, và không được lưu lại trên máy chủ. Hãy tải về rồi xóa tin trên Telegram.'}
          </p>
          {d.last_backup && <ActionButton className="btn small start" onAction={async () => {
            setDone('');
            const r = await post('/admin/backup/send');
            setDone(r.plain || d.telegram_backup !== 'both' ? 'Đã gửi. Hãy mở Telegram để kiểm tra.' : 'Đã gửi bản mã hóa, nhưng bản giải mã không gửi được. Xem lỗi trong nhật ký máy chủ.');
            await reload();
          }}>Gửi bản mới nhất qua Telegram ngay</ActionButton>}
          {done && <p role="status">{done}</p>}
        </>}
    </section>
  );
}

const ACTIONS = {
  password_reset: 'Tạo link đặt lại mật khẩu', user_block: 'Khóa tài khoản', user_unblock: 'Mở khóa tài khoản', user_delete: 'Xóa tài khoản',
  refund: 'Hoàn tiền', info_update: 'Sửa chính sách',
  product_create: 'Thêm sản phẩm', product_update: 'Sửa sản phẩm', stock_add: 'Nhập kho',
  stock_view: 'Xem kho', stock_update: 'Sửa hàng trong kho', stock_delete: 'Xóa hàng trong kho', stock_price: 'Đổi giá hàng loạt', product_delete: 'Xóa sản phẩm',
  warranty_reply: 'Trả lời bảo hành', manual_transfer: 'Ghi nhận tiền bằng tay',
  backup_send: 'Gửi sao lưu qua Telegram', balance_adjust: 'Chỉnh số dư ví khách', coupon_create: 'Tạo mã giảm giá', coupon_enable: 'Bật mã giảm giá', coupon_disable: 'Tắt mã giảm giá',
};

function Log({ entries }) {
  if (!entries.length) return <p className="empty">Chưa có thao tác nào.</p>;
  return entries.map((e) => (
    <section key={e.id} className="card">
      <b>{ACTIONS[e.action] || e.action}</b> · {e.target}
      {e.detail && <p>{e.detail}</p>}
      <p className="muted">{e.admin || 'Quản trị viên'} (ID {e.admin_id}) · {dateTime(e.created_at)}</p>
    </section>
  ));
}

const OUTCOMES = { order_paid: 'Thanh toán đơn', wallet_credited: 'Cộng vào ví', unmatched: 'Không khớp mã nào' };

function Transfers({ transfers, reload }) {
  const [form, setForm] = useState({ code: '', amount: '', tx_ref: '' });
  const [result, setResult] = useState('');
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });
  return (
    <>
      <section className="card stack">
        <h2>Ghi nhận tiền bằng tay</h2>
        <p className="muted">Chỉ dùng cho khoản chưa tự nhận ra: khách ghi sai nội dung, hoặc webhook chưa chạy. Nếu webhook vẫn báo đúng khoản này sau đó, tiền sẽ bị cộng hai lần.</p>
        <Field label="Mã đơn (DH…) hoặc mã nạp (NAP…)"><input value={form.code} onChange={set('code')} /></Field>
        <div className="pair">
          <Field label="Số tiền (đ)"><input inputMode="numeric" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value.replace(/\D/g, '') })} /></Field>
          <Field label="Mã giao dịch ngân hàng"><input value={form.tx_ref} onChange={set('tx_ref')} /></Field>
        </div>
        <ActionButton disabled={!form.code.trim() || !form.amount || !form.tx_ref.trim()} onAction={async () => {
          setResult('');
          const r = await post('/admin/transfers', { ...form, amount: Number(form.amount) });
          setResult(r.duplicate ? 'Mã giao dịch này đã được ghi nhận trước đó.' : OUTCOMES[r.outcome]);
          await reload();
        }}>Ghi nhận</ActionButton>
        {result && <p role="status">{result}</p>}
      </section>
      {!transfers.length && <p className="empty">Chưa có khoản tiền nào.</p>}
      {transfers.map((t) => (
        <div key={t.tx_id} className="card row">
          <span><b>{OUTCOMES[t.outcome]}</b><br /><span className="muted">{t.matched_code || t.content} · {dateTime(t.created_at)}</span></span>
          <b>{vnd(t.amount)}</b>
        </div>
      ))}
    </>
  );
}
