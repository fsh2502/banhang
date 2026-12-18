import { useEffect, useMemo, useRef, useState } from 'react';
import { ago, askLogin, dateTime, go, post, searchable, useLoad, vnd } from './lib.js';
import { discountFor } from '../../server/discount.js';
import { AccountSecurity } from './auth.jsx';
import { UnitPicker } from './units.jsx';
import { ActionButton, CopyButton, Field, Icon, OrderBadge, REASONS, Status } from './ui.jsx';

// ---- Cửa hàng ----
export function Shop({ boot }) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const categories = useMemo(() => [...new Set(boot.products.map((p) => p.category))], [boot.products]);
  const needle = searchable(query.trim());
  const products = boot.products.filter((p) =>
    (!category || p.category === category) && (!needle || searchable(`${p.name} ${p.category}`).includes(needle)));
  const latest = boot.recent[0];

  return (
    <>
      {latest && <p className="ticker"><b>{latest.buyer}</b> vừa mua {latest.product} · {ago(latest.at)}</p>}
      <div className="search">
        <Icon name="search" />
        <input type="search" placeholder="Tìm sản phẩm" aria-label="Tìm sản phẩm" value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>
      <div className="chips" role="group" aria-label="Danh mục">
        {['', ...categories].map((c) => (
          <button type="button" key={c} aria-pressed={category === c} onClick={() => setCategory(c)}>{c || 'Tất cả'}</button>
        ))}
      </div>
      {products.length ? (
        <div className="grid">
          {products.map((p) => (
            <a key={p.ref} className={`card product ${p.stock ? '' : 'sold-out'}`} href={`#/p/${p.ref}`}>
              <span className="emoji">{p.icon}</span>
              <span className="name">{p.name}</span>
              <span className="muted">{p.stock ? `Còn ${p.stock}` : 'Hết hàng'}</span>
              <b className="price">{p.price_to > p.price && 'Từ '}{vnd(p.price)}</b>
            </a>
          ))}
        </div>
      ) : <p className="empty">{boot.products.length ? 'Không có sản phẩm phù hợp.' : 'Shop chưa có sản phẩm.'}</p>}
    </>
  );
}

export function ProductPage({ boot, refresh, arg }) {
  const product = boot.products.find((p) => p.ref === arg);
  const { user } = boot;
  const [qty, setQty] = useState(1);
  const [method, setMethod] = useState(null);
  const [picked, setPicked] = useState(new Map()); // sản phẩm cho chọn từng món: mã món → { label, price }
  const [version, setVersion] = useState(0); // tăng lên để tải lại danh sách món
  const [coupon, setCoupon] = useState(null); // điều kiện của mã giảm giá khách đã áp
  // Giữ nguyên khóa khi bấm lại cùng một lựa chọn, để mạng chập chờn không tạo hai đơn.
  const attempt = useRef({ signature: '', key: '' });
  useEffect(() => { refresh().catch(() => {}); }, [refresh]);

  if (!product) return <p className="empty">Sản phẩm không còn bán.</p>;
  const byUnit = product.by_unit;
  const max = byUnit ? 100 : Math.min(product.stock, 100);
  const count = byUnit ? picked.size : qty;
  const subtotal = byUnit ? [...picked.values()].reduce((sum, u) => sum + u.price, 0) : product.price * qty;
  // Chưa đạt đơn tối thiểu thì giữ mã lại nhưng không gửi đi, để khách chọn thêm món là được giảm ngay.
  const discount = discountFor(coupon, subtotal);
  const total = subtotal - discount;
  const couponCode = discount ? coupon.code : undefined;
  const enough = !!user && user.balance >= total;
  const canTransfer = boot.bank_enabled && !user?.web; // tài khoản web chưa liên kết chỉ mua bằng ví
  const chosen = method ?? (enough || !canTransfer ? 'wallet' : 'vietqr');
  // Chốt cách trả ngay lần đầu khách chọn hàng: nếu cứ đổi theo số dư, thêm hay bớt một món
  // sẽ lặng lẽ chuyển Ví ↔ VietQR, và lần bấm "Mua ngay" kế tiếp trả theo cách khách không chọn.
  if (method === null && user && count > 0) setMethod(chosen);
  const overHold = !!user && chosen === 'vietqr' && count > boot.hold_max;

  const submit = async () => {
    if (!user) return askLogin(`p/${product.ref}`);
    const units = byUnit ? [...picked.keys()] : undefined;
    const signature = [product.ref, units ?? qty, chosen, total, couponCode].join('|');
    if (attempt.current.signature !== signature) attempt.current = { signature, key: crypto.randomUUID() };
    try {
      const order = await post('/checkout', {
        ref: product.ref, qty: count, units, method: chosen, coupon: couponCode, expected_amount: total, idempotency_key: attempt.current.key,
      });
      attempt.current = { signature: '', key: '' };
      go(`orders/${order.code}`);
    } catch (err) {
      if (err.code === 'pending_payment') return go(`orders/${err.data.order_code}`);
      // Mã vừa hết lượt, hết hạn hoặc bị tắt: bỏ mã để tổng tiền hiện đúng số khách sẽ trả.
      if (err.code?.startsWith('coupon_') && err.code !== 'coupon_min_order') setCoupon(null);
      // Có món vừa bị mua mất hoặc đổi giá: giữ lại những món còn mua được, theo giá mới.
      if (byUnit && err.data?.units) {
        setPicked(new Map(err.data.units.map((u) => [u.ref, { ...picked.get(u.ref), price: u.price }])));
        setVersion((v) => v + 1);
      }
      throw err;
    } finally {
      refresh().catch(() => {});
    }
  };

  return (
    <article className="stack">
      <div className="hero"><span className="emoji">{product.icon}</span></div>
      <div>
        <p className="muted">{product.category} · {product.stock ? `Còn ${product.stock}` : 'Hết hàng'}</p>
        <h1>{product.name}</h1>
        <b className="price big">{product.price_to > product.price ? `${vnd(product.price)} – ${vnd(product.price_to)}` : vnd(product.price)}</b>
      </div>
      {product.description && <p className="prose">{product.description}</p>}
      {product.stock > 0 && byUnit && <UnitPicker product={product} picked={picked} setPicked={setPicked} max={max} version={version} />}
      {product.stock > 0 && (
        <section className={`card stack ${byUnit && count ? 'checkout' : ''}`}>
          {byUnit ? (
            <div className="row">
              <span>{count ? <>Đã chọn <b>{count}</b> món</> : 'Hãy chọn ít nhất một món ở trên.'}</span>
              {count > 0 && <button type="button" className="btn small" onClick={() => setPicked(new Map())}>Bỏ chọn</button>}
            </div>
          ) : <div className="row">
            <span>Số lượng</span>
            <span className="qty">
              <button type="button" aria-label="Giảm" disabled={qty <= 1} onClick={() => setQty(qty - 1)}>−</button>
              <output>{qty}</output>
              <button type="button" aria-label="Tăng" disabled={qty >= max} onClick={() => setQty(qty + 1)}>+</button>
            </span>
          </div>}
          {user && <CouponField product={product} coupon={coupon} setCoupon={setCoupon} subtotal={subtotal} discount={discount} />}
          {user && (
            <fieldset className="methods">
              <legend>Thanh toán</legend>
              <label><input type="radio" name="method" checked={chosen === 'wallet'} onChange={() => setMethod('wallet')} /> Ví <span className="muted">(số dư {vnd(user.balance)})</span></label>
              {canTransfer && <label><input type="radio" name="method" checked={chosen === 'vietqr'} onChange={() => setMethod('vietqr')} /> Chuyển khoản VietQR</label>}
            </fieldset>
          )}
          {/* Mọi ghi chú đứng trên nút: khung dính đáy màn hình, chữ thêm ở dưới sẽ đẩy nút đi chỗ khác. */}
          {overHold && <p className="muted">Chuyển khoản tối đa {boot.hold_max} sản phẩm mỗi đơn. Muốn mua nhiều hơn, hãy <a href="#/me">nạp ví</a>.</p>}
          {user && count > 0 && chosen === 'wallet' && !enough && (
            <p className="muted">Số dư không đủ. {canTransfer ? <>Chọn chuyển khoản VietQR hoặc <a href="#/me">nạp ví</a>.</> : <a href="#/me">Nạp ví</a>}</p>
          )}
          {user?.web && boot.bank_enabled && boot.bot_username && <p className="muted">Muốn trả bằng VietQR từng đơn? <a href="#/link">Liên kết Telegram</a></p>}
          <ActionButton onAction={submit} disabled={!count || count > max || overHold || (!!user && chosen === 'wallet' && !enough)}>
            {user ? `Mua ngay · ${vnd(total)}` : 'Đăng nhập để mua'}
          </ActionButton>
        </section>
      )}
    </article>
  );
}

function CouponField({ product, coupon, setCoupon, subtotal, discount }) {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  if (coupon) {
    return (
      <div className="row">
        <span>
          Mã <b>{coupon.code}</b>
          {discount > 0 ? <> · giảm <b>{vnd(discount)}</b> <s className="muted">{vnd(subtotal)}</s></>
            : <span className="muted"> · áp dụng cho đơn từ {vnd(coupon.min_order)}</span>}
        </span>
        <button type="button" className="btn small" onClick={() => setCoupon(null)}>Bỏ mã</button>
      </div>
    );
  }
  if (!open) return <button type="button" className="link-btn start" onClick={() => setOpen(true)}>Có mã giảm giá?</button>;
  const apply = async () => {
    setCoupon(await post('/coupons/check', { code, ref: product.ref }));
    setOpen(false);
    setCode('');
  };
  return (
    <form className="coupon-form" onSubmit={(e) => { e.preventDefault(); }}>
      <input aria-label="Mã giảm giá" placeholder="Nhập mã giảm giá" autoCapitalize="characters" autoComplete="off" maxLength="40" autoFocus
        value={code} onChange={(e) => setCode(e.target.value)} />
      <ActionButton type="submit" className="btn small" disabled={!code.trim()} onAction={apply}>Áp dụng</ActionButton>
      <button type="button" className="btn small" onClick={() => setOpen(false)}>Đóng</button>
    </form>
  );
}

// ---- Thanh toán ----
function Payment({ payment }) {
  const { bank, amount, memo, qr } = payment;
  return (
    <section className="card stack">
      <img className="qr" src={qr} alt={`Mã VietQR chuyển ${vnd(amount)}, nội dung ${memo}`} />
      <dl className="facts">
        <div><dt>Ngân hàng</dt><dd>{bank.name || bank.bin}</dd></div>
        {bank.holder && <div><dt>Chủ tài khoản</dt><dd>{bank.holder}</dd></div>}
        <div><dt>Số tài khoản</dt><dd>{bank.account} <CopyButton text={bank.account} /></dd></div>
        <div><dt>Số tiền</dt><dd>{vnd(amount)} <CopyButton text={String(amount)} /></dd></div>
        <div><dt>Nội dung</dt><dd><b>{memo}</b> <CopyButton text={memo} /></dd></div>
      </dl>
      <p className="muted">Giữ đúng nội dung chuyển khoản để hệ thống tự nhận ra. Trang này tự cập nhật khi tiền về.</p>
    </section>
  );
}

function Countdown({ until }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const s = Math.max(0, Math.ceil((until - now) / 1000));
  return <>{Math.floor(s / 60)}:{String(s % 60).padStart(2, '0')}</>;
}

// ---- Đơn hàng ----
export function Orders() {
  const load = useLoad('/orders');
  return (
    <>
      <h1>Đơn hàng</h1>
      <Status load={load} empty="Bạn chưa có đơn nào.">
        {(orders) => orders.map((o) => (
          <a key={o.code} className="card row line" href={`#/orders/${o.code}`}>
            <span><b>{o.product}</b><br /><span className="muted">{o.code} · {dateTime(o.created_at)}</span></span>
            <span className="right"><b>{vnd(o.amount)}</b><br /><OrderBadge status={o.status} /></span>
          </a>
        ))}
      </Status>
    </>
  );
}

export function OrderPage({ arg, refresh }) {
  const [waiting, setWaiting] = useState(true);
  const load = useLoad(`/orders/${encodeURIComponent(arg)}`, waiting ? 4000 : 0);
  const status = load.data?.status;
  useEffect(() => {
    if (!status) return;
    setWaiting(status === 'pending');
    if (status !== 'pending') refresh().catch(() => {});
  }, [status, refresh]);

  return (
    <Status load={load}>
      {(o) => (
        <article className="stack">
          <div>
            <p className="muted">{o.code} · {dateTime(o.created_at)}</p>
            <h1>{o.product}</h1>
            <p>Số lượng {o.qty} · <b>{vnd(o.amount)}</b> · <OrderBadge status={o.status} /></p>
            {o.discount > 0 && <p className="muted">Đã giảm {vnd(o.discount)} với mã {o.coupon}.</p>}
            {o.refunded > 0 && <p>Đã hoàn <b>{vnd(o.refunded)}</b> vào ví.</p>}
          </div>
          {o.picks.length > 0 && (
            <section className="card">
              <h2>Món đã chọn</h2>
              {o.picks.map((u, i) => <div key={i} className="row line"><span>{u.label}</span><b>{vnd(u.price)}</b></div>)}
            </section>
          )}
          {o.status === 'pending' && (
            <>
              <p>Hàng được giữ cho bạn trong <b><Countdown until={o.expires_at} /></b>.</p>
              {o.payment && <Payment payment={o.payment} />}
              <ActionButton className="btn" onAction={async () => {
                if (confirm('Hủy đơn này? Nếu bạn đã chuyển khoản, tiền sẽ vào ví.')) load.setData(await post(`/orders/${o.code}/cancel`));
              }}>Hủy đơn</ActionButton>
            </>
          )}
          {(o.status === 'expired' || o.status === 'cancelled') && <p className="muted">Nếu bạn đã chuyển tiền cho đơn này, số tiền sẽ được cộng vào ví khi về tới.</p>}
          {o.status === 'paid' && (
            <>
              <section className="card stack">
                <div className="row"><h2>Hàng của bạn</h2>{!o.purged && <CopyButton text={o.items.join('\n')} label="Chép tất cả" />}</div>
                {o.items.map((item, i) => <div key={i} className="row"><code>{item}</code><CopyButton text={item} /></div>)}
                {o.purged && <p className="muted">Nội dung hàng đã được xóa để bảo mật.</p>}
                {!o.purged && o.purge_at && <p className="muted">Hãy lưu lại ở nơi an toàn. Nội dung này sẽ bị xóa khỏi shop sau {dateTime(o.purge_at)}.</p>}
              </section>
              <Warranty order={o} onChange={load.setData} />
            </>
          )}
        </article>
      )}
    </Status>
  );
}

function Warranty({ order, onChange }) {
  const [message, setMessage] = useState('');
  return (
    <section className="card stack">
      <h2>Bảo hành</h2>
      {order.warranty_message && <p><span className="muted">Bạn:</span> {order.warranty_message}</p>}
      {order.warranty_reply && <p className="prose"><span className="muted">Shop:</span> {order.warranty_reply}</p>}
      {order.warranty_status === 'open' && <p className="muted">Đang chờ shop trả lời.</p>}
      {order.refunded >= order.amount && <p className="muted">Đơn đã được hoàn đủ tiền.</p>}
      {order.warranty_status !== 'open' && order.refunded < order.amount && (
        <>
          <Field label="Mô tả vấn đề"><textarea rows="3" maxLength="1000" value={message} onChange={(e) => setMessage(e.target.value)} /></Field>
          <ActionButton className="btn" disabled={!message.trim()} onAction={async () => {
            onChange(await post(`/orders/${order.code}/warranty`, { message }));
            setMessage('');
          }}>Gửi yêu cầu</ActionButton>
        </>
      )}
    </section>
  );
}

// ---- Chính sách và liên hệ ----
export function InfoPage() {
  const load = useLoad('/info');
  return (
    <Status load={load}>
      {(info) => (
        <article className="stack">
          <h1>Chính sách & liên hệ</h1>
          <section className="card stack">
            <h2>Liên hệ</h2>
            {info.contact && <p className="prose">{info.contact}</p>}
            {info.telegram && <a className="btn" target="_blank" rel="noreferrer" href={`https://t.me/${info.telegram}`}>Nhắn @{info.telegram} trên Telegram</a>}
            {!info.contact && !info.telegram && <p className="muted">Shop chưa cập nhật thông tin liên hệ.</p>}
            <p className="muted">Nếu hàng có lỗi, hãy mở đơn hàng và gửi yêu cầu bảo hành để được xử lý nhanh nhất.</p>
          </section>
          {info.policy && <section className="card stack"><h2>Chính sách của shop</h2><p className="prose">{info.policy}</p></section>}
          <section className="card stack">
            <h2>Thanh toán và giao hàng</h2>
            <ul>
              <li>Hàng được giao tự động trong mục Đơn hàng ngay khi nhận đủ tiền.</li>
              <li>Đơn chuyển khoản được giữ hàng {info.hold_minutes} phút.</li>
              <li>Chuyển thừa, chuyển thiếu hoặc chuyển khi đơn đã hết hạn: tiền được cộng vào ví, với điều kiện ghi đúng mã đơn.</li>
              <li>Tiền hoàn được trả vào ví của bạn trong shop.</li>
              {info.retention_days > 0 && <li>Nội dung hàng đã giao bị xóa sau {info.retention_days} ngày để bảo mật. Hãy lưu lại ngay khi nhận.</li>}
            </ul>
          </section>
        </article>
      )}
    </Status>
  );
}

// ---- Tài khoản ----
const PRESETS = [50_000, 100_000, 200_000, 500_000];

export function Account({ boot, refresh }) {
  const load = useLoad('/wallet');
  const [amount, setAmount] = useState('100000');
  return (
    <div className="stack">
      <section className="wallet">
        <span>{boot.user.name || 'Tài khoản'}{boot.user.web ? '' : ` · ID ${boot.user.id}`}</span>
        <b>{vnd(load.data?.balance ?? boot.user.balance)}</b>
      </section>
      {boot.bank_enabled && (
        <section className="card stack">
          <h2>Nạp ví</h2>
          <div className="chips">
            {PRESETS.map((v) => <button type="button" key={v} aria-pressed={Number(amount) === v} onClick={() => setAmount(String(v))}>{vnd(v)}</button>)}
          </div>
          <Field label={`Số tiền (từ ${vnd(boot.min_topup)})`}>
            <input inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, '').slice(0, 9))} />
          </Field>
          <ActionButton disabled={Number(amount) < boot.min_topup} onAction={async () => {
            go(`topup/${(await post('/topups', { amount: Number(amount) })).code}`);
          }}>Tạo mã QR</ActionButton>
        </section>
      )}
      <section className="card">
        <h2>Lịch sử ví</h2>
        <Status load={load}>
          {({ history }) => (history.length ? history.map((h) => (
            <div key={h.id} className="row line">
              <span>{REASONS[h.reason] || h.reason}<br /><span className="muted">{h.ref} · {dateTime(h.created_at)}</span></span>
              <b className={h.delta > 0 ? 'plus' : ''}>{h.delta > 0 ? '+' : ''}{vnd(h.delta)}</b>
            </div>
          )) : <p className="muted">Chưa có giao dịch.</p>)}
        </Status>
      </section>
      {boot.user.admin_needs_telegram && <p className="muted">Mục Quản trị chỉ mở khi bạn đăng nhập bằng Telegram.</p>}
      <AccountSecurity boot={boot} refresh={refresh} />
      <ActionButton className="btn" onAction={async () => { await post('/auth/logout'); await refresh(); go(''); }}>Đăng xuất</ActionButton>
    </div>
  );
}

export function TopupPage({ arg, refresh }) {
  const load = useLoad(`/topups/${encodeURIComponent(arg)}`, 4000);
  const received = load.data?.received ?? 0;
  useEffect(() => { if (received) refresh().catch(() => {}); }, [received, refresh]);
  return (
    <Status load={load}>
      {(t) => (
        <article className="stack">
          <h1>Nạp {vnd(t.amount)}</h1>
          {t.received > 0
            ? <section className="card stack center"><p>Đã nhận <b>{vnd(t.received)}</b> vào ví.</p><a className="btn primary" href="#/">Tiếp tục mua hàng</a></section>
            : <Payment payment={t.payment} />}
        </article>
      )}
    </Status>
  );
}
