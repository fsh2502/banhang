import { useState } from 'react';
import { discountFor } from '../../server/discount.js';
import { dateTime, post, useLoad, vnd } from './lib.js';
import { ActionButton, CopyButton, Field, Status } from './ui.jsx';

const DAY = 86_400_000;
const VN = 7 * 3_600_000;
const CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const BLANK = { code: '', kind: 'percent', value: '', max_discount: '', min_order: '', product_ref: '', max_uses: '', per_user: '1', expires: '', telegram_only: true, note: '' };

const digits = (v) => v.replace(/\D/g, '').slice(0, 9);
const numberOrNull = (v) => (v === '' ? null : Number(v));
/** Ngày chọn trong ô lịch là ngày theo giờ Việt Nam; mã dùng được hết ngày đó. */
const endOfDay = (date) => {
  const [y, m, d] = date.split('-').map(Number);
  return Date.UTC(y, m - 1, d + 1) - VN - 1;
};
const randomCode = () => `GIAM${Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => CHARS[b % CHARS.length]).join('')}`;

/** Mô tả ngắn điều kiện của mã, dùng chung cho danh sách và bản xem trước khi tạo. */
export function couponTerms(c) {
  const parts = [c.kind === 'percent' ? `Giảm ${c.value}%${c.max_discount ? `, tối đa ${vnd(c.max_discount)}` : ''}` : `Giảm ${vnd(c.value)}`];
  if (c.min_order) parts.push(`đơn từ ${vnd(c.min_order)}`);
  parts.push(c.product ? `chỉ cho “${c.product}”` : 'mọi sản phẩm');
  parts.push(c.per_user ? `mỗi khách ${c.per_user} lần` : 'mỗi khách dùng không giới hạn');
  if (c.telegram_only) parts.push('chỉ tài khoản Telegram');
  return parts.join(' · ');
}

export function Coupons({ products }) {
  const load = useLoad('/admin/coupons');
  const [creating, setCreating] = useState(false);
  return (
    <>
      {creating
        ? <CouponForm products={products} onDone={async () => { await load.reload(); setCreating(false); }} onCancel={() => setCreating(false)} />
        : <button type="button" className="btn primary" onClick={() => setCreating(true)}>Tạo mã giảm giá</button>}
      <Status load={load} empty="Chưa có mã giảm giá nào.">
        {(list) => list.map((c) => <CouponCard key={c.code} c={c} reload={load.reload} />)}
      </Status>
    </>
  );
}

function CouponCard({ c, reload }) {
  const state = !c.active ? ['Đã tắt', ''] : c.expired ? ['Hết hạn', 'pending'] : c.max_uses && c.uses + c.pending >= c.max_uses ? ['Hết lượt', 'pending'] : ['Đang dùng được', 'paid'];
  return (
    <section className={`card stack coupon ${c.active && !c.expired ? '' : 'off'}`}>
      <div className="row">
        <span><b className="code">{c.code}</b> <span className={`badge ${state[1]}`}>{state[0]}</span></span>
        <CopyButton text={c.code} label="Chép mã" />
      </div>
      <p>{couponTerms(c)}</p>
      <p className="muted">
        Đã dùng {c.uses}{c.max_uses ? `/${c.max_uses}` : ''} lượt{c.pending > 0 && `, ${c.pending} đơn đang chờ trả tiền`} · đã giảm {vnd(c.given)}
        {c.expires_at && ` · hết hạn ${dateTime(c.expires_at)}`}
      </p>
      {c.note && <p className="muted">Ghi chú: {c.note}</p>}
      <ActionButton className="btn small start" onAction={async () => {
        await post(`/admin/coupons/${encodeURIComponent(c.code)}/active`, { active: !c.active });
        await reload();
      }}>{c.active ? 'Tắt mã' : 'Bật lại'}</ActionButton>
    </section>
  );
}

function CouponForm({ products, onDone, onCancel }) {
  const [form, setForm] = useState(BLANK);
  const set = (key, clean = (v) => v) => (e) => setForm({ ...form, [key]: clean(e.target.type === 'checkbox' ? e.target.checked : e.target.value) });
  const percent = form.kind === 'percent';
  const body = {
    code: form.code, kind: form.kind, value: numberOrNull(form.value),
    max_discount: percent ? numberOrNull(form.max_discount) : null,
    min_order: numberOrNull(form.min_order), product_ref: form.product_ref || null,
    max_uses: numberOrNull(form.max_uses), per_user: numberOrNull(form.per_user) ?? 0,
    expires_at: form.expires ? endOfDay(form.expires) : null, telegram_only: form.telegram_only, note: form.note,
  };
  const product = products.find((p) => p.ref === form.product_ref);
  // Ví dụ để quản trị thấy ngay mã giảm bao nhiêu với một đơn cụ thể.
  const sample = Math.max(body.min_order ?? 0, 100_000);
  const sampleOff = body.value ? discountFor({ ...body, min_order: body.min_order ?? 0 }, sample) : 0;
  const today = new Date(Date.now() + VN).toISOString().slice(0, 10);
  return (
    <section className="card stack">
      <h2>Mã giảm giá mới</h2>
      <div className="pair">
        <Field label="Mã khách sẽ nhập"><input maxLength="32" autoCapitalize="characters" value={form.code} onChange={set('code', (v) => v.toUpperCase().replace(/\s/g, ''))} /></Field>
        <button type="button" className="btn" onClick={() => setForm({ ...form, code: randomCode() })}>Tạo mã ngẫu nhiên</button>
      </div>
      <fieldset className="methods">
        <legend>Loại giảm giá</legend>
        <label><input type="radio" name="kind" checked={percent} onChange={() => setForm({ ...form, kind: 'percent' })} /> Theo phần trăm</label>
        <label><input type="radio" name="kind" checked={!percent} onChange={() => setForm({ ...form, kind: 'amount' })} /> Số tiền cố định</label>
      </fieldset>
      <div className="pair">
        <Field label={percent ? 'Giảm bao nhiêu % (1–99)' : 'Giảm bao nhiêu tiền (đ)'}><input inputMode="numeric" value={form.value} onChange={set('value', digits)} /></Field>
        {percent && <Field label="Giảm tối đa (đ, để trống: không giới hạn)"><input inputMode="numeric" value={form.max_discount} onChange={set('max_discount', digits)} /></Field>}
      </div>
      <div className="pair">
        <Field label="Đơn tối thiểu (đ)"><input inputMode="numeric" placeholder="0" value={form.min_order} onChange={set('min_order', digits)} /></Field>
        <Field label="Áp dụng cho">
          <select value={form.product_ref} onChange={set('product_ref')}>
            <option value="">Mọi sản phẩm</option>
            {products.map((p) => <option key={p.ref} value={p.ref}>{p.name}</option>)}
          </select>
        </Field>
      </div>
      <div className="pair">
        <Field label="Tổng số lượt (để trống: không giới hạn)"><input inputMode="numeric" value={form.max_uses} onChange={set('max_uses', digits)} /></Field>
        <Field label="Mỗi khách dùng tối đa (0: không giới hạn)"><input inputMode="numeric" value={form.per_user} onChange={set('per_user', digits)} /></Field>
      </div>
      <Field label="Dùng được đến hết ngày (để trống: không hết hạn)"><input type="date" min={today} value={form.expires} onChange={set('expires')} /></Field>
      <label><input type="checkbox" checked={form.telegram_only} onChange={set('telegram_only')} /> Chỉ khách đăng nhập bằng Telegram</label>
      {!form.telegram_only && body.per_user > 0 && <p className="muted">Tài khoản web tạo được hàng loạt, nên một người có thể dùng mã này nhiều lần bằng nhiều tài khoản.</p>}
      <Field label="Ghi chú cho quản trị (khách không thấy)"><input maxLength="200" value={form.note} onChange={set('note')} /></Field>
      {body.value > 0 && <p>{couponTerms({ ...body, product: product?.name })}. Ví dụ: đơn {vnd(sample)} được giảm <b>{vnd(sampleOff)}</b>.</p>}
      <p className="muted">Mã đã tạo chỉ bật hoặc tắt được, không sửa điều kiện. Khách luôn trả ít nhất 1.000đ mỗi đơn.</p>
      <div className="actions">
        <ActionButton disabled={!form.code || !form.value} onAction={async () => { await post('/admin/coupons', body); await onDone(); }}>Tạo mã</ActionButton>
        <button type="button" className="btn" onClick={onCancel}>Hủy</button>
      </div>
    </section>
  );
}
