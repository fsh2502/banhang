import { useEffect, useRef, useState } from 'react';
import { useLoad, vnd } from './lib.js';
import { Status } from './ui.jsx';

const SPANS = [7, 30, 90];

/** Số gọn cho trục và ô số liệu: 950, 12k, 1,5tr. */
function compact(n) {
  const fmt = (v) => v.toLocaleString('vi-VN', { maximumFractionDigits: 1 });
  if (n >= 1e9) return `${fmt(n / 1e9)} tỷ`;
  if (n >= 1e6) return `${fmt(n / 1e6)}tr`;
  if (n >= 1e4) return `${fmt(n / 1e3)}k`;
  return n.toLocaleString('vi-VN');
}
const dayLabel = (date, long = false) => {
  const d = new Date(`${date}T00:00:00Z`);
  return d.toLocaleDateString('vi-VN', long ? { weekday: 'long', day: '2-digit', month: '2-digit', timeZone: 'UTC' } : { day: '2-digit', month: '2-digit', timeZone: 'UTC' });
};
/** Vạch chia tròn số (1, 2, 2,5, 5 × 10^n), vạch trên cùng không thấp hơn giá trị lớn nhất. */
function niceTicks(max, count = 4) {
  if (max <= 0) return [0, 1000];
  const raw = max / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw);
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, i) => i * step);
}

export function Stats() {
  const [days, setDays] = useState(30);
  const load = useLoad(`/admin/stats?days=${days}`);
  return (
    <div className="stack">
      <div className="chips" role="group" aria-label="Khoảng thời gian">
        {SPANS.map((d) => <button type="button" key={d} aria-pressed={days === d} onClick={() => setDays(d)}>{d} ngày</button>)}
      </div>
      <Status load={load}>{(s) => <Report s={s} />}</Status>
    </div>
  );
}

function Report({ s }) {
  const { totals: t, previous: p } = s;
  const avg = (x) => (x.orders ? Math.round(x.revenue / x.orders) : 0);
  return (
    <>
      <div className="tiles">
        <Tile label="Doanh thu" value={vnd(t.revenue)} now={t.revenue} before={p.revenue} days={s.days} />
        <Tile label="Đơn hoàn tất" value={t.orders.toLocaleString('vi-VN')} now={t.orders} before={p.orders} days={s.days} note={`${t.units.toLocaleString('vi-VN')} món`} />
        <Tile label="Trung bình mỗi đơn" value={vnd(avg(t))} now={avg(t)} before={avg(p)} days={s.days} />
        <Tile label="Đã giảm bằng mã" value={vnd(t.discount)} note={t.refunded ? `Đã hoàn ${vnd(t.refunded)}` : null} />
      </div>
      <p className="muted">Doanh thu là số tiền khách đã trả, trừ phần đã hoàn, tính theo ngày trả tiền (giờ Việt Nam).</p>
      {t.orders === 0 ? <p className="empty">Chưa có đơn hoàn tất nào trong {s.days} ngày qua.</p> : (
        <>
          <section className="card stack">
            <h2>Doanh thu theo ngày</h2>
            <DailyChart series={s.series} />
            <details>
              <summary>Xem số liệu từng ngày</summary>
              <DayTable series={s.series} />
            </details>
          </section>
          <section className="card stack">
            <h2>Sản phẩm bán chạy</h2>
            <BarList rows={s.products.map((r) => ({ key: r.ref, name: `${r.icon} ${r.name}`, note: `${r.units} món · ${r.orders} đơn`, value: r.revenue }))} />
          </section>
          {s.coupons.length > 0 && (
            <section className="card stack">
              <h2>Mã giảm giá được dùng</h2>
              <BarList rows={s.coupons.map((c) => ({ key: c.code, name: c.code, note: `${c.orders} đơn · doanh thu ${vnd(c.revenue)}`, value: c.discount }))} valueLabel="đã giảm" />
            </section>
          )}
        </>
      )}
    </>
  );
}

function Tile({ label, value, now, before, days, note }) {
  let delta = null;
  if (before !== undefined) {
    if (!before) delta = now ? <span className="muted">Kỳ trước chưa có</span> : null;
    else {
      const pct = Math.round(((now - before) / before) * 100);
      const dir = pct > 0 ? 'up' : pct < 0 ? 'down' : '';
      delta = <span className={`delta ${dir}`}>{pct > 0 ? '▲' : pct < 0 ? '▼' : '='} {Math.abs(pct)}% <span className="muted">so với {days} ngày trước</span></span>;
    }
  }
  return (
    <div className="tile">
      <span className="muted">{label}</span>
      <b>{value}</b>
      {delta}
      {note && <span className="muted">{note}</span>}
    </div>
  );
}

function DailyChart({ series }) {
  const wrap = useRef(null);
  const [width, setWidth] = useState(600);
  const [hover, setHover] = useState(null);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    observer.observe(wrap.current);
    return () => observer.disconnect();
  }, []);

  const H = 220;
  const pad = { top: 10, right: 4, bottom: 24, left: 44 };
  const ticks = niceTicks(Math.max(...series.map((d) => d.revenue)));
  const yMax = ticks.at(-1);
  const plotW = Math.max(1, width - pad.left - pad.right);
  const plotH = H - pad.top - pad.bottom;
  const slot = plotW / series.length;
  const barW = Math.max(2, Math.min(24, slot - 2)); // khe 2px giữa các cột
  const y = (v) => pad.top + plotH * (1 - v / yMax);
  const base = pad.top + plotH;
  // Nhãn ngày cách nhau ít nhất 44px, luôn có ngày cuối cùng.
  const every = Math.ceil(44 / slot);
  const best = series.reduce((b, d) => (d.revenue > b.revenue ? d : b), series[0]);
  const shown = hover === null ? null : series[hover];

  const bar = (d, i) => {
    if (!d.revenue) return null;
    const x = pad.left + i * slot + (slot - barW) / 2;
    const top = y(d.revenue);
    const r = Math.min(4, barW / 2, base - top); // bo 4px ở đầu cột, chân cột vuông
    return <path key={d.date} className={`bar ${hover === null || hover === i ? '' : 'dim'}`}
      d={`M${x},${base}V${top + r}Q${x},${top} ${x + r},${top}H${x + barW - r}Q${x + barW},${top} ${x + barW},${top + r}V${base}Z`} />;
  };

  return (
    <div className="chart" ref={wrap}>
      <svg width={width} height={H} role="img"
        aria-label={`Biểu đồ cột doanh thu ${series.length} ngày, cao nhất ${vnd(best.revenue)} ngày ${dayLabel(best.date)}. Số liệu từng ngày có trong bảng bên dưới.`}>
        {ticks.map((t) => (
          <g key={t}>
            <line className="grid" x1={pad.left} x2={width - pad.right} y1={y(t)} y2={y(t)} />
            <text className="axis" x={pad.left - 6} y={y(t)} dy="0.32em" textAnchor="end">{compact(t)}</text>
          </g>
        ))}
        {hover !== null && <rect className="band" x={pad.left + hover * slot} y={pad.top} width={slot} height={plotH} />}
        {series.map(bar)}
        {series.map((d, i) => ((series.length - 1 - i) % every === 0 ? (
          <text key={d.date} className="axis" x={pad.left + (i + 0.5) * slot} y={H - 6} textAnchor="middle">{dayLabel(d.date)}</text>
        ) : null))}
        {/* Vùng bắt chuột rộng cả ô ngày, cao cả biểu đồ, để cột thấp hay ngày 0đ vẫn xem được. */}
        {series.map((d, i) => (
          <rect key={d.date} className="hit" x={pad.left + i * slot} y={pad.top} width={slot} height={plotH}
            onPointerEnter={() => setHover(i)} onPointerDown={() => setHover(i)}
            onPointerLeave={(e) => { if (e.pointerType === 'mouse') setHover(null); }} />
        ))}
      </svg>
      {shown && (
        <div className="tooltip" role="status" style={{ left: Math.min(Math.max(pad.left + (hover + 0.5) * slot, 80), width - 80) }}>
          <b>{vnd(shown.revenue)}</b>
          <span>{dayLabel(shown.date, true)}</span>
          <span className="muted">{shown.orders} đơn{shown.discount > 0 && ` · giảm ${vnd(shown.discount)}`}</span>
        </div>
      )}
    </div>
  );
}

function DayTable({ series }) {
  return (
    <div className="table-wrap">
      <table>
        <thead><tr><th>Ngày</th><th>Đơn</th><th>Doanh thu</th><th>Đã giảm</th></tr></thead>
        <tbody>
          {[...series].reverse().map((d) => (
            <tr key={d.date}><td>{dayLabel(d.date)}</td><td>{d.orders}</td><td>{vnd(d.revenue)}</td><td>{d.discount ? vnd(d.discount) : '—'}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Thanh ngang, số ở đầu thanh. Thanh dài nhất chiếm 100%, các thanh khác theo tỷ lệ. */
function BarList({ rows, valueLabel }) {
  const max = Math.max(...rows.map((r) => r.value), 1);
  return (
    <ol className="barlist">
      {rows.map((r) => (
        <li key={r.key}>
          <div className="row"><span>{r.name}</span><span className="muted">{r.note}</span></div>
          <div className="barline">
            <span className="hbar" style={{ width: `calc((100% - 120px) * ${r.value / max})` }} />
            <b>{vnd(r.value)}{valueLabel && <span className="muted"> {valueLabel}</span>}</b>
          </div>
        </li>
      ))}
    </ol>
  );
}
