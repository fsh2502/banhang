import { useMemo, useState } from 'react';
import { fold, parseUnitLine, parseUnitLines } from '../../server/unitline.js';
import { api, dateTime, post, useLoad, vnd } from './lib.js';
import { ActionButton, Field, Status } from './ui.jsx';
import { LabelChips, PriceRange } from './units.jsx';

const PAGE = 50;
const LINE_ERRORS = {
  fields: 'cần ít nhất 3 phần cách nhau bằng dấu |',
  label: 'thiếu thông tin tìm kiếm (phần áp chót)',
  label_long: 'thông tin tìm kiếm dài quá 60 ký tự',
  price: 'không đọc được giá ở phần cuối',
  price_range: 'giá phải từ 1.000đ',
};

export function StockPanel({ product, reload }) {
  const [sold, setSold] = useState(false);
  const load = useLoad(`/admin/products/${product.ref}/stock${sold ? '?sold=1' : ''}`);
  const refresh = () => Promise.all([load.reload(), reload()]);
  return (
    <div className="stack">
      {/* Kho trống thì mở sẵn, còn hàng thì thu gọn để thấy danh sách ngay. */}
      <details open={!product.stock}>
        <summary>Nhập thêm hàng</summary>
        <StockForm product={product} reload={refresh} />
      </details>
      <div className="chips" role="group" aria-label="Lọc kho">
        {[[false, 'Chưa bán'], [true, 'Đã bán']].map(([value, label]) => (
          <button type="button" key={label} aria-pressed={sold === value} onClick={() => { if (value !== sold) { load.setData(null); setSold(value); } }}>{label}</button>
        ))}
      </div>
      <Status load={load} empty={sold ? 'Chưa bán món nào.' : 'Kho đang trống.'}>
        {(units) => <StockList key={String(sold)} units={units} sold={sold} product={product} refresh={refresh} />}
      </Status>
    </div>
  );
}

function StockForm({ product, reload }) {
  const [lines, setLines] = useState('');
  const byUnit = !!product.by_unit;
  const parsed = useMemo(() => (byUnit ? parseUnitLines(lines) : null), [byUnit, lines]);
  const rows = useMemo(() => lines.split(/\r?\n/).map((l) => l.trim()).filter(Boolean), [lines]);
  const repeated = rows.length - new Set(rows).size;
  const ready = byUnit ? parsed.units.length > 0 && !parsed.errors.length : rows.length > 0;
  return (
    <div className="stack">
      {byUnit && (
        <p className="muted">Mỗi dòng một món, theo dạng <code>nội dung|nội dung|thông tin tìm kiếm|giá</code>. Ví dụ: <code>taikhoan|matkhau|2023|50000</code>. Giá viết được kiểu 50000, 50.000 hoặc 50k.</p>
      )}
      <Field label={byUnit ? 'Danh sách hàng' : 'Nhập hàng: mỗi dòng là một đơn vị giao cho khách (key, link, mã…)'}>
        <textarea rows="6" wrap="off" spellCheck="false" value={lines} onChange={(e) => setLines(e.target.value)} />
      </Field>
      <label className="btn small start file">Chọn file .txt
        <input type="file" accept=".txt,.csv,text/plain" onChange={async (e) => {
          const [file] = e.target.files;
          e.target.value = '';
          if (file) setLines((await file.text()).replace(/^﻿/, ''));
        }} />
      </label>
      {byUnit && <Preview parsed={parsed} />}
      {repeated > 0 && <p className="error">Có {repeated} dòng bị lặp lại. Nếu không cố ý, hãy xóa bớt trước khi nhập.</p>}
      <ActionButton className="btn" disabled={!ready} onAction={async () => {
        await post(`/admin/products/${product.ref}/stock`, { lines });
        setLines('');
        await reload();
      }}>Thêm {(byUnit ? parsed.units.length : rows.length) || ''} vào kho</ActionButton>
    </div>
  );
}

/** Cho thấy trước khách sẽ thấy gì và nhận gì, vì xếp sai thứ tự cột là lộ mật khẩu ra trang công khai. */
function Preview({ parsed: { units, errors } }) {
  if (errors.length) {
    return (
      <div className="error" role="alert">
        <p>{errors.length} dòng sai định dạng. Sửa hết thì mới nhập được:</p>
        <ul>{errors.slice(0, 5).map((e) => <li key={e.line}>Dòng {e.line}: {LINE_ERRORS[e.error]}</li>)}</ul>
        {errors.length > 5 && <p>… và {errors.length - 5} dòng khác.</p>}
      </div>
    );
  }
  if (!units.length) return null;
  let low = Infinity, high = 0, total = 0;
  for (const { price } of units) { low = Math.min(low, price); high = Math.max(high, price); total += price; }
  const [first] = units;
  return (
    <dl className="facts">
      <div><dt>Mọi người thấy trước khi mua</dt><dd>{first.label} · {vnd(first.price)}</dd></div>
      <div><dt>Khách nhận sau khi mua</dt><dd><code>{first.content}</code></dd></div>
      <div><dt>Số món</dt><dd>{units.length}</dd></div>
      <div><dt>Khoảng giá</dt><dd>{low === high ? vnd(low) : `${vnd(low)} – ${vnd(high)}`}</dd></div>
      <div><dt>Tổng giá trị</dt><dd>{vnd(total)}</dd></div>
    </dl>
  );
}

const NO_FILTER = { q: '', label: '', from: '', to: '', sort: 'new' };
const SORTS = {
  new: (a, b) => b.id - a.id,
  old: (a, b) => a.id - b.id,
  price: (a, b) => a.cost - b.cost,
  expensive: (a, b) => b.cost - a.cost,
};

function StockList({ units, sold, product, refresh }) {
  const byUnit = !!product.by_unit;
  const [filter, setFilter] = useState(NO_FILTER);
  const [page, setPage] = useState(0);
  const [picked, setPicked] = useState(new Set());
  const [editing, setEditing] = useState(null);
  const [price, setPrice] = useState('');
  const [note, setNote] = useState('');
  const change = (part) => { setFilter({ ...filter, ...part }); setPage(0); setPicked(new Set()); };

  const rows = useMemo(() => units.map((u) => ({ ...u, cost: u.price ?? product.price, key: fold(`${u.content ?? ''} ${u.label ?? ''} ${u.order_code ?? ''}`) })), [units, product.price]);
  const facets = useMemo(() => {
    const counts = new Map();
    for (const u of units) if (u.label) counts.set(u.label, (counts.get(u.label) || 0) + 1);
    return counts.size > 1 && counts.size <= 12 ? [...counts].map(([label, count]) => ({ label, count })).sort((a, b) => a.label.localeCompare(b.label, 'vi', { numeric: true })) : [];
  }, [units]);
  const found = useMemo(() => {
    const q = fold(filter.q).trim();
    const list = rows.filter((u) => (!q || u.key.includes(q)) && (!filter.label || u.label === filter.label)
      && (!byUnit || (u.cost >= Number(filter.from || 0) && u.cost <= Number(filter.to || Infinity))));
    return filter.sort === 'new' ? list : list.sort(SORTS[filter.sort]);
  }, [rows, filter, byUnit]);

  const pages = Math.max(1, Math.ceil(found.length / PAGE));
  const at = Math.min(page, pages - 1);
  const shown = found.slice(at * PAGE, (at + 1) * PAGE);
  // Chỉ tính món còn trong kho: món vừa bán thì tự rơi khỏi danh sách đã chọn.
  const free = (list) => list.filter((u) => !u.order_code).map((u) => u.id);
  const chosen = free(units).filter((id) => picked.has(id));
  const foundIds = free(found);
  const allPicked = foundIds.length > 0 && foundIds.every((id) => picked.has(id));
  const skippedNote = (n) => (n ? ` Bỏ qua ${n} món vừa được mua hoặc đang giữ.` : '');

  const remove = async (ids) => {
    if (!confirm(`Xóa hẳn ${ids.length} đơn vị khỏi kho? Không hoàn tác được.`)) return;
    setNote('');
    const r = await api(`/admin/products/${product.ref}/stock`, { method: 'DELETE', body: { ids } });
    setPicked(new Set());
    await refresh();
    setNote(`Đã xóa ${r.deleted} đơn vị.${skippedNote(r.skipped)}`);
  };
  const reprice = async () => {
    if (!confirm(`Đổi giá ${chosen.length} món thành ${vnd(Number(price))}?`)) return;
    setNote('');
    const r = await post(`/admin/products/${product.ref}/stock/price`, { ids: chosen, price: Number(price) });
    setPicked(new Set());
    setPrice('');
    await refresh();
    setNote(`Đã đổi giá ${r.changed} món.${skippedNote(r.skipped)}`);
  };
  const pick = (id) => {
    const next = new Set(picked);
    if (!next.delete(id)) next.add(id);
    setPicked(next);
  };

  return (
    <>
      <Field label={`Tìm trong ${units.length} đơn vị${sold && units.length === 500 ? ' bán gần đây nhất' : ''}`}>
        <input type="search" autoCapitalize="none" spellCheck="false" value={filter.q} onChange={(e) => change({ q: e.target.value })} />
      </Field>
      <LabelChips facets={facets} value={filter.label} onChange={(label) => change({ label })} />
      <details>
        <summary>{byUnit ? 'Lọc theo giá và sắp xếp' : 'Sắp xếp'}</summary>
        <div className="stack">
          {byUnit && <PriceRange from={filter.from} to={filter.to} onChange={change} />}
          <Field label="Sắp xếp">
            <select value={filter.sort} onChange={(e) => change({ sort: e.target.value })}>
              <option value="new">Mới nhập trước</option>
              <option value="old">Cũ nhất trước</option>
              {byUnit && <><option value="price">Giá thấp trước</option><option value="expensive">Giá cao trước</option></>}
            </select>
          </Field>
        </div>
      </details>
      <p className="muted">Đang hiện {found.length} món{byUnit && found.length > 0 && ` · tổng ${vnd(found.reduce((sum, u) => sum + u.cost, 0))}`}</p>
      {!sold && foundIds.length > 0 && (
        <div className="row">
          <label className="check"><input type="checkbox" checked={allPicked} onChange={() => setPicked(new Set(allPicked ? [] : foundIds))} /> Chọn tất cả {foundIds.length}</label>
          <span><ActionButton className="btn small danger" disabled={!chosen.length} onAction={() => remove(chosen)}>Xóa {chosen.length || ''} đã chọn</ActionButton></span>
        </div>
      )}
      {byUnit && chosen.length > 0 && (
        <div className="pair">
          <Field label={`Giá mới cho ${chosen.length} món đã chọn`}><input inputMode="numeric" value={price} onChange={(e) => setPrice(e.target.value.replace(/\D/g, '').slice(0, 9))} /></Field>
          <div><ActionButton className="btn" disabled={Number(price) < 1000} onAction={reprice}>Đổi giá</ActionButton></div>
        </div>
      )}
      {note && <p role="status">{note}</p>}
      <ul className="units">
        {shown.map((u) => (
          <li key={u.id}>
            {editing === u.id
              ? <UnitEditor unit={u} product={product} onDone={async (saved) => { setEditing(null); if (saved) await refresh(); }} />
              : (
                <>
                  {!sold && <input type="checkbox" aria-label={`Chọn món ${u.id}`} disabled={!!u.order_code} checked={picked.has(u.id) && !u.order_code} onChange={() => pick(u.id)} />}
                  <div>
                    {u.content == null ? <span className="muted">Nội dung đã xóa theo hạn lưu trữ</span> : <code>{u.content}</code>}
                    {byUnit && <span>{u.label ? <span className="badge">{u.label}</span> : <span className="muted">chưa có thông tin tìm kiếm</span>} <b className="price">{vnd(u.cost)}</b>{u.price == null && <span className="muted"> (giá chung)</span>}</span>}
                    <span className="muted">
                      {sold ? `${u.order_code} · bán ${dateTime(u.paid_at)}` : `Nhập ${dateTime(u.created_at)}`}
                      {!sold && u.order_code && ` · đang giữ cho đơn ${u.order_code}`}
                    </span>
                  </div>
                  {!sold && !u.order_code && (
                    <span className="actions">
                      <button type="button" className="btn small" onClick={() => setEditing(u.id)}>Sửa</button>
                      <ActionButton className="btn small danger" onAction={() => remove([u.id])}>Xóa</ActionButton>
                    </span>
                  )}
                </>
              )}
          </li>
        ))}
      </ul>
      {pages > 1 && (
        <div className="row">
          <button type="button" className="btn small" disabled={at === 0} onClick={() => setPage(at - 1)}>Trước</button>
          <span className="muted">Trang {at + 1}/{pages}</span>
          <button type="button" className="btn small" disabled={at === pages - 1} onClick={() => setPage(at + 1)}>Sau</button>
        </div>
      )}
    </>
  );
}

function UnitEditor({ unit, product, onDone }) {
  const byUnit = !!product.by_unit;
  const before = byUnit && unit.price != null ? `${unit.content}|${unit.price}` : unit.content;
  const [content, setContent] = useState(before);
  const error = byUnit && content.trim() ? parseUnitLine(content).error : null;
  return (
    <div className="stack">
      <Field label={byUnit ? 'Cả dòng: nội dung|…|thông tin tìm kiếm|giá' : 'Nội dung giao cho khách'}>
        <textarea rows="3" maxLength="10000" autoFocus value={content} onChange={(e) => setContent(e.target.value)} />
      </Field>
      {error && <p className="error">Dòng này {LINE_ERRORS[error]}.</p>}
      <div className="actions">
        <ActionButton className="btn small primary" disabled={!content.trim() || !!error || content === before} onAction={async () => {
          await api(`/admin/products/${product.ref}/stock/${unit.id}`, { method: 'PUT', body: { content } });
          await onDone(true);
        }}>Lưu</ActionButton>
        <button type="button" className="btn small" onClick={() => onDone(false)}>Hủy</button>
      </div>
    </div>
  );
}
