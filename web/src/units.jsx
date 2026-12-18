import { useEffect, useState } from 'react';
import { useLoad, vnd } from './lib.js';
import { Field, Status } from './ui.jsx';

const digits = (s) => s.replace(/\D/g, '').slice(0, 9);
const NO_FILTER = { q: '', label: '', from: '', to: '', sort: 'price' };

/** Ô lọc giá từ – đến, dùng cho cả khách và quản trị. */
export const PriceRange = ({ from, to, onChange }) => (
  <div className="pair">
    <Field label="Giá từ (đ)"><input inputMode="numeric" value={from} onChange={(e) => onChange({ from: digits(e.target.value) })} /></Field>
    <Field label="Đến (đ)"><input inputMode="numeric" value={to} onChange={(e) => onChange({ to: digits(e.target.value) })} /></Field>
  </div>
);
export const LabelChips = ({ facets, value, onChange }) => facets.length > 0 && (
  <div className="chips wrap" role="group" aria-label="Lọc nhanh">
    {facets.map((f) => (
      <button type="button" key={f.label} aria-pressed={value === f.label} onClick={() => onChange(value === f.label ? '' : f.label)}>{f.label} ({f.count})</button>
    ))}
  </div>
);

/** Danh sách để khách tìm và chọn từng món. `picked` là Map: mã món → { label, price }. */
export function UnitPicker({ product, picked, setPicked, max, version }) {
  const [filter, setFilter] = useState(NO_FILTER);
  const [query, setQuery] = useState({ ...NO_FILTER, page: 0 });
  // Gom các phím gõ liên tiếp thành một lần tìm.
  useEffect(() => {
    const id = setTimeout(() => setQuery({ ...filter, page: 0 }), 300);
    return () => clearTimeout(id);
  }, [filter]);
  const params = new URLSearchParams(Object.entries(query).filter(([, v]) => v !== ''));
  const load = useLoad(`/products/${product.ref}/units?${params}&v=${version}`);
  const change = (part) => setFilter((f) => ({ ...f, ...part }));
  const toggle = (u) => {
    const next = new Map(picked);
    if (!next.delete(u.ref)) next.set(u.ref, { label: u.label, price: u.price });
    setPicked(next);
  };
  const filtered = filter.q || filter.label || filter.from || filter.to;

  return (
    <section className="card stack">
      <h2>Chọn món</h2>
      <Field label="Tìm nhanh"><input type="search" maxLength="60" autoCapitalize="none" spellCheck="false" value={filter.q} onChange={(e) => change({ q: e.target.value })} /></Field>
      {load.data && <LabelChips facets={load.data.facets} value={filter.label} onChange={(label) => change({ label })} />}
      <details>
        <summary>Lọc theo giá và sắp xếp</summary>
        <div className="stack">
          <PriceRange from={filter.from} to={filter.to} onChange={change} />
          <Field label="Sắp xếp">
            <select value={filter.sort} onChange={(e) => change({ sort: e.target.value })}>
              <option value="price">Giá thấp trước</option>
              <option value="expensive">Giá cao trước</option>
              <option value="new">Mới thêm</option>
            </select>
          </Field>
        </div>
      </details>
      <Status load={load}>
        {(d) => (
          <>
            <div className="row">
              <span className="muted">{filtered ? `Tìm thấy ${d.found} món` : `${d.found} món đang bán`}</span>
              {filtered && <button type="button" className="btn small" onClick={() => setFilter(NO_FILTER)}>Bỏ lọc</button>}
            </div>
            {!d.found && <p className="muted">Không có món nào khớp. Hãy thử từ khác hoặc bỏ bớt bộ lọc.</p>}
            <ul className="picks">
              {d.units.map((u) => (
                <li key={u.ref}>
                  <label>
                    <input type="checkbox" checked={picked.has(u.ref)} disabled={!picked.has(u.ref) && picked.size >= max} onChange={() => toggle(u)} />
                    <span>{u.label || product.name}</span>
                    <b className="price">{vnd(u.price)}</b>
                  </label>
                </li>
              ))}
            </ul>
            {d.pages > 1 && (
              <div className="row">
                <button type="button" className="btn small" disabled={d.page === 0} onClick={() => setQuery({ ...query, page: d.page - 1 })}>Trước</button>
                <span className="muted">Trang {d.page + 1}/{d.pages}</span>
                <button type="button" className="btn small" disabled={d.page === d.pages - 1} onClick={() => setQuery({ ...query, page: d.page + 1 })}>Sau</button>
              </div>
            )}
          </>
        )}
      </Status>
    </section>
  );
}
