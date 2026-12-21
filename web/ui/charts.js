// ============ 图表：折线（趋势）、横向进度条。全部是 SVG + CSS，没有图表库 ============
// 图里的颜色一律写 var(--…)：深色主题只换 tokens.css 的取值，画好的图不用重画。
import { h, fmtNum } from './core.js';

/** 横向占比条：轨道里一条按比例伸缩的线（只动 scaleX）。返回轨道元素，set(v, max) 更新。 */
export function hbar(value, max) {
  const i = h('i');
  const track = h('div', { class: 'hbar-track', 'aria-hidden': 'true' }, i);
  track.set = (v, m) => { i.style.transform = `scaleX(${m ? Math.max(0, Math.min(1, v / m)) : 0})`; };
  track.set(value || 0, max);
  return track;
}

function bound(node, draw) {
  let w = 0;
  const ro = new ResizeObserver(() => { if (node.clientWidth !== w) { w = node.clientWidth; draw(); } });
  ro.observe(node);
}

// 纵轴三条线：0、一半、顶。一半取「好看」的数（1 1.5 2 2.5 3 4 5 6 8 × 10ⁿ），刻度才是整数
function niceHalf(v) {
  const p = 10 ** Math.floor(Math.log10(Math.max(1, v)));
  for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

/**
 * 折线图。set(points) 传 [{ x, y, label }]：x 是时间戳，y 是数值，label 是悬停时显示的整句。
 * 纵轴从 0 起，标 3 条横线；横轴只标首尾两个时间。
 */
export function lineChart({ height = 176, aria = '趋势图' } = {}) {
  const node = h('div', { class: 'chart', role: 'img', 'aria-label': aria });
  const tip = h('div', { class: 'chart-tip', hidden: true });
  let points = [];
  const PAD = { l: 40, r: 12, t: 12, b: 24 };

  function draw() {
    const w = node.clientWidth;
    if (!w) return;
    const ih = height - PAD.t - PAD.b, iw = w - PAD.l - PAD.r;
    if (!points.length) { node.replaceChildren(); return; }
    const ys = points.map((p) => p.y || 0);
    const top = niceHalf(Math.max(4, ...ys) * 1.08 / 2) * 2;
    const x0 = points[0].x, x1 = points[points.length - 1].x || x0 + 1;
    const X = (p) => PAD.l + iw * ((p.x - x0) / Math.max(1, x1 - x0));
    const Y = (v) => PAD.t + ih * (1 - v / top);
    const d = points.map((p, i) => `${i ? 'L' : 'M'}${X(p).toFixed(1)} ${Y(p.y || 0).toFixed(1)}`).join('');
    const area = `${d}L${(PAD.l + iw).toFixed(1)} ${PAD.t + ih}L${PAD.l} ${PAD.t + ih}Z`;
    const grid = [0, top / 2, top].map((v) => {
      const y = Y(v).toFixed(1);
      return `<line x1="${PAD.l}" x2="${w - PAD.r}" y1="${y}" y2="${y}" style="stroke:var(--line)"/>` +
        `<text x="${PAD.l - 8}" y="${+y + 4}" text-anchor="end" font-size="12" style="fill:var(--ink-3)">${v}</text>`;
    }).join('');
    const lab = (p) => {
      const t = new Date(p.x * 1000);
      const dd = `${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
      return `${dd} ${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
    };
    node.innerHTML = `<svg viewBox="0 0 ${w} ${height}" width="${w}" height="${height}">
      ${grid}
      <path d="${area}" style="fill:var(--accent-soft)"/>
      <path d="${d}" fill="none" style="stroke:var(--accent-ink)" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/>
      <line class="cross" x1="0" x2="0" y1="${PAD.t}" y2="${PAD.t + ih}" style="stroke:var(--accent-ink)" stroke-dasharray="3 3" opacity="0"/>
      <circle class="pt" r="3.5" style="fill:var(--accent-ink);stroke:var(--surface)" stroke-width="1.5" opacity="0"/>
      <text x="${PAD.l}" y="${height - 6}" font-size="12" style="fill:var(--ink-3)">${lab(points[0])}</text>
      <text x="${w - PAD.r}" y="${height - 6}" text-anchor="end" font-size="12" style="fill:var(--ink-3)">${lab(points[points.length - 1])}</text>
      <rect class="hit" x="${PAD.l}" y="${PAD.t}" width="${iw}" height="${ih}" fill="transparent"/>
    </svg>`;
    node.append(tip);
    const svg = node.firstElementChild, cross = svg.querySelector('.cross'), pt = svg.querySelector('.pt');
    svg.querySelector('.hit').addEventListener('pointermove', (e) => {
      const r = svg.getBoundingClientRect();
      const px = e.clientX - r.left;
      let best = points[0];
      for (const p of points) if (Math.abs(X(p) - px) < Math.abs(X(best) - px)) best = p;
      const cx = X(best), cy = Y(best.y || 0);
      cross.setAttribute('x1', cx); cross.setAttribute('x2', cx); cross.setAttribute('opacity', '.6');
      pt.setAttribute('cx', cx); pt.setAttribute('cy', cy); pt.setAttribute('opacity', '1');
      tip.hidden = false;
      tip.textContent = best.label;
      // 靠近左右边缘时把提示框往里挪，别伸出图外（位移方式见 .chart-tip）
      tip.style.left = `${Math.max(96, Math.min(w - 96, cx))}px`;
      tip.style.top = `${cy}px`;
    });
    svg.querySelector('.hit').addEventListener('pointerleave', () => {
      tip.hidden = true; cross.setAttribute('opacity', '0'); pt.setAttribute('opacity', '0');
    });
  }
  bound(node, draw);
  return { node, set(p) { points = p || []; draw(); } };
}
