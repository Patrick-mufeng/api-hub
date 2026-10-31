// ============ SVG 图表：折线 / 柱状 / 漏斗 / 环形 ============
const NS = 'http://www.w3.org/2000/svg';
function svg(w, h) {
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('viewBox', `0 0 ${w} ${h}`);
  s.setAttribute('width', '100%');
  s.setAttribute('height', h);
  s.setAttribute('preserveAspectRatio', 'none');
  return s;
}

// 折线/面积图：data [{x: ts, y: n}]
export function lineChart(data, { h = 140, color = '#0B4DE3', fill = 'rgba(11,77,227,.09)' } = {}) {
  const w = 600;
  if (!data.length) return emptyChart(h);
  const ys = data.map(d => d.y);
  const maxY = Math.max(1, ...ys);
  const pad = 6;
  const X = (i) => pad + (w - pad * 2) * (data.length === 1 ? .5 : i / (data.length - 1));
  const Y = (v) => h - pad - (h - pad * 2) * (v / maxY);
  const s = svg(w, h);
  const pts = data.map((d, i) => `${X(i).toFixed(1)},${Y(d.y).toFixed(1)}`);
  s.append(pathEl(`M${pts.join('L')}`, { stroke: color, 'stroke-width': 2, fill: 'none', 'vector-effect': 'non-scaling-stroke' }));
  s.append(pathEl(`M${pad},${h - pad} L${pts.join('L')} L${w - pad},${h - pad}Z`, { stroke: 'none', fill }));
  const last = data[data.length - 1];
  const dot = document.createElementNS(NS, 'circle');
  dot.setAttribute('cx', X(data.length - 1)); dot.setAttribute('cy', Y(last.y));
  dot.setAttribute('r', 3); dot.setAttribute('fill', color);
  s.append(dot);
  return wrapWithTip(s, data, (d) => `${fmtT(d.x)} · ${d.y} 个`);
}

// 柱状图：data [{label, y, color}]
export function barChart(data, { h = 150 } = {}) {
  const w = 600;
  if (!data.length) return emptyChart(h);
  const maxY = Math.max(1, ...data.map(d => d.y));
  const bw = w / data.length;
  const s = svg(w, h);
  const tips = [];
  data.forEach((d, i) => {
    const bh = (h - 30) * (d.y / maxY);
    const r = document.createElementNS(NS, 'rect');
    r.setAttribute('x', i * bw + bw * .18); r.setAttribute('width', bw * .64);
    r.setAttribute('y', h - 22 - bh); r.setAttribute('height', Math.max(0, bh));
    r.setAttribute('rx', 2); r.setAttribute('fill', d.color || '#0B4DE3');
    s.append(r);
    tips.push({ x: i * bw + bw / 2, tip: `${d.label} · ${d.y}` });
  });
  return wrapWithTip(s, tips, (t) => t.tip, true);
}

// 横向条（目标网站可用率等）
export function hbar(label, pct, color = '#0B4DE3', right = '') {
  const wrap = document.createElement('div');
  wrap.style.cssText = 'display:grid;grid-template-columns:86px 1fr 52px;gap:10px;align-items:center;font-size:12px';
  const bar = document.createElement('div');
  bar.style.cssText = 'height:8px;background:var(--surface-3);border-radius:4px;overflow:hidden';
  const fill = document.createElement('i');
  fill.style.cssText = `display:block;height:100%;width:${Math.max(0, Math.min(100, pct || 0))}%;background:${color};border-radius:4px;transition:width .5s`;
  bar.append(fill);
  wrap.append(
    Object.assign(document.createElement('span'), { textContent: label, className: 'trunc' }),
    bar,
    Object.assign(document.createElement('span'), { textContent: right ?? `${pct ?? '—'}%`, className: 'num', style: 'text-align:right;color:var(--ink-2)' }),
  );
  return wrap;
}

// 简单分布条（延迟直方图）：data [{label, n, color}]
export function distBar(data) {
  const total = data.reduce((a, b) => a + b.n, 0) || 1;
  const wrap = document.createElement('div');
  wrap.style.cssText = 'display:flex;height:22px;border-radius:6px;overflow:hidden;background:var(--surface-3)';
  data.forEach(d => {
    if (!d.n) return;
    const seg = document.createElement('div');
    seg.style.cssText = `width:${(d.n / total * 100).toFixed(2)}%;background:${d.color};min-width:2px`;
    seg.title = `${d.label}: ${d.n} 个`;
    wrap.append(seg);
  });
  return wrap;
}

function pathEl(d, attrs) {
  const p = document.createElementNS(NS, 'path');
  for (const [k, v] of Object.entries(attrs)) p.setAttribute(k, v);
  p.setAttribute('d', d);
  return p;
}

function emptyChart(h) {
  const d = document.createElement('div');
  d.style.cssText = `height:${h}px;display:grid;place-items:center;color:var(--ink-3);font-size:12px`;
  d.textContent = '暂无数据';
  return d;
}

function fmtT(ts) {
  const d = new Date(ts * 1000);
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

// 简易悬浮提示：在图上跟随显示
function wrapWithTip(s, items, render, barMode = false) {
  const wrap = document.createElement('div');
  wrap.style.position = 'relative';
  const tip = document.createElement('div');
  tip.style.cssText = 'position:absolute;pointer-events:none;background:#23282e;color:#f2f4f6;font-size:11px;padding:3px 8px;border-radius:5px;opacity:0;white-space:nowrap;z-index:5;transition:opacity .1s';
  s.addEventListener('mousemove', (e) => {
    const rect = s.getBoundingClientRect();
    const px = (e.clientX - rect.left) / rect.width;
    let item;
    if (barMode) {
      item = items.reduce((a, b) => Math.abs(b.x / 600 - px) < Math.abs(a.x / 600 - px) ? b : a);
    } else {
      const idx = Math.round(px * (items.length - 1));
      item = items[Math.max(0, Math.min(items.length - 1, idx))];
    }
    tip.textContent = render(item);
    tip.style.opacity = '1';
    const tx = Math.min(rect.width - 110, Math.max(0, (e.clientX - rect.left) - 50));
    tip.style.left = `${tx}px`;
    tip.style.top = '2px';
  });
  s.addEventListener('mouseleave', () => (tip.style.opacity = '0'));
  wrap.append(s, tip);
  return wrap;
}
