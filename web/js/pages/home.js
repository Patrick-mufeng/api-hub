// ============ 主页：一屏仪表盘（1920×1080 不滚动） ============
import { api, el, fmtDur, fmtTime, targetIcon } from '../core.js';
import { copyBox } from '../ui.js';
import { countUp, enter } from '../motion.js';
import { onTick } from '../shell.js';

const NS = 'http://www.w3.org/2000/svg';
const PALETTE = ['#6D5BD0', '#78C0F0', '#E87A8A', '#F5A93E', '#48C4B4'];

export const title = '主页';
export const dash = true;   // 一屏铺满，不滚动

export async function render(host, ctx) {
  let o, subsData;
  try {
    [o, subsData] = await Promise.all([
      api('/api/overview'),
      api('/api/subs').catch(() => ({ subs: [] })),
    ]);
  } catch (e) {
    host.append(el('div', { class: 'empty' }, '加载失败：', e.message));
    return;
  }

  const page = el('div', { class: 'dash-page' });
  host.append(page);

  page.append(
    kpiBand(o),
    el('div', { class: 'dash' },
      trendCard(o),
      donutCard(o),
      funnelCard(o),
      latencyCard(o),
      eventsCard(o),
      subsCard(subsData),
    ),
  );
  enter(page);
  paintCharts(page);

  // 轮次进行中时刷新数据。
  // 关键教训：不能在这里递归调用 render() —— 每层 render 都会再注册一个
  // ticker，数量指数增长（1→2→4→8…），DOM 被反复重建，GSAP 让元素停在
  // opacity:0，表现为「刷新后主页变空白」。这里只原地更新数值与进度。
  let refreshing = false;
  const off = onTick(async () => {
    if (refreshing) return;
    refreshing = true;
    try {
      const st = await api('/api/run/status').catch(() => null);
      if (!st || !st.running) return;
      // 只在首屏数据过期时重绘一次，且先注销自己再重渲染
      const fresh = await api('/api/overview').catch(() => null);
      if (!fresh) return;
      if (fresh.last_round && fresh.last_round.id === (o.last_round && o.last_round.id)) return;
      off();
      host.innerHTML = '';
      await render(host, ctx);
    } finally {
      refreshing = false;
    }
  });
  ctx.cleanup.push(off);
}

/* ---------------- KPI ---------------- */
function kpiBand(o) {
  const k = o.kpi;
  const f = o.funnel || {};
  const rds = (o.trend || []).filter(r => r.usable > 0);
  const last = rds.length ? rds[rds.length - 1].usable : 0;
  const prev = rds.length > 1 ? rds[rds.length - 2].usable : last;
  const delta = prev ? Math.round((last - prev) / prev * 100) : 0;
  const alivePct = f.prescreen ? Math.round(k.alive / f.prescreen * 100) : 0;
  const vaultPct = k.alive ? Math.round(k.vault / k.alive * 100) : 0;

  const defs = [
    { lab: '节点总量', val: k.nodes_total, sub: (f.uniq || 0).toLocaleString() + ' 个本轮在册', metric: null },
    { lab: '本轮可用', val: k.alive, sub: '占预筛 ' + alivePct + '%', metric: 'accent', badge: delta },
    { lab: '收藏节点', val: k.vault, sub: '占可用 ' + vaultPct + '%', metric: null },
    { lab: '距下次测试', val: null, sub: '到点自动执行', metric: null, duration: true },
  ];

  const band = el('div', { class: 'kpiband anim-in' });
  defs.forEach((d, i) => {
    const valEl = el('div', { class: 'k-val display' }, d.duration ? fmtDur(o.next_run_in) : '0');
    const card = el('div', { class: 'kpi' + (d.metric ? ' k-' + d.metric : '') },
      el('i', { class: 'k-tick' }),
      el('div', { class: 'k-lab' }, d.lab),
      el('div', { class: 'k-valrow' },
        valEl,
        d.badge != null && d.badge !== 0
          ? el('span', { class: 'k-badge ' + (d.badge > 0 ? 'up' : 'down') },
              (d.badge > 0 ? '↑' : '↓') + Math.abs(d.badge) + '%')
          : null),
      el('div', { class: 'k-sub' }, d.sub));
    band.appendChild(card);
    if (d.duration) {
      const off = onTick(async () => {
        const fresh = await api('/api/overview').catch(() => null);
        if (fresh) valEl.textContent = fmtDur(fresh.next_run_in);
      });
      void off;
    } else {
      countUp(valEl, d.val);
    }
  });
  return band;
}

/* ---------------- 卡片骨架 ---------------- */
function cardHead(titleTxt, subTxt, extra) {
  return el('div', { class: 'card-head' },
    el('h3', {}, titleTxt),
    subTxt ? el('span', { class: 'sub' }, subTxt) : null,
    el('span', { class: 'spacer' }),
    extra || null);
}

const moreDots = () => el('span', { class: 'more', html:
  '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor">' +
  '<circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/></svg>' });

/* ---------------- 1. 可用趋势 ---------------- */
function trendCard(o) {
  const data = (o.trend || []).map(r => ({ x: r.started, y: r.usable }));
  const body = el('div', { class: 'card-body' },
    el('div', { class: 'chart-fill' }, el('div', { class: 'chart-host', 'data-chart': 'trend' })));
  const card = el('div', { class: 'card c5 anim-in' },
    cardHead('可用节点趋势', '近 ' + data.length + ' 轮', moreDots()),
    body);
  card._trendData = data;
  return card;
}

/* ---------------- 2. 目标连通率环形 ---------------- */
function donutCard(o) {
  const ts = o.targets || [];
  // 用「存活节点内」口径：回答"我这轮能不能用"，而不是全网成功率
  const pcts = ts.map(t => (t.alive_rate != null ? t.alive_rate : t.rate) || 0);
  const overall = pcts.length ? Math.round(pcts.reduce((a, b) => a + b, 0) / pcts.length) : 0;

  const stats = el('div', { class: 'stat-list' });
  ts.forEach((t, i) => {
    const c = PALETTE[i % PALETTE.length];
    const raw = t.alive_rate != null ? t.alive_rate : t.rate;
    const pct = raw == null ? 0 : Math.round(raw);
    stats.append(el('div', { class: 'stat-row' },
      el('span', { class: 'stat-ic', style: { background: c + '1F', color: c } },
        el('span', { html: targetIcon(t.url, 15).outerHTML })),
      el('span', { class: 'stat-tx' },
        el('b', {}, pct + '%'),
        el('span', {}, t.name)),
      el('span', { class: 'stat-bar' }, el('i', { style: { width: pct + '%', background: c } }))));
  });

  return el('div', { class: 'card c3 anim-in' },
    cardHead('目标连通率', '存活节点内'),
    el('div', { class: 'card-body donut-body' },
      el('div', { class: 'donut' },
        el('div', { class: 'donut-ring', 'data-chart': 'donut', 'data-pct': overall }),
        el('div', { class: 'donut-mid' },
          el('b', {}, overall + '%'),
          el('span', {}, '综合连通'))),
      stats));
}

/* ---------------- 3. 本轮漏斗 ---------------- */
function funnelCard(o) {
  const f = o.funnel || {};
  const steps = [
    ['采集', f.raw || 0, PALETTE[0]],
    ['去重', f.uniq || 0, PALETTE[0]],
    ['预筛', f.prescreen || 0, PALETTE[0]],
    ['实测', f.tested || 0, PALETTE[0]],
    ['可用', f.usable || 0, PALETTE[2]],
  ];
  const max = steps[0][1] || 1;
  const body = el('div', { class: 'card-body funnel-body' });
  steps.forEach(([lab, v, c]) => {
    const pctW = Math.max(2, Math.round(v / max * 100));
    body.append(el('div', { class: 'fn-row' },
      el('span', { class: 'fn-lab' }, lab),
      el('span', { class: 'fn-track' }, el('i', { 'data-w': pctW, style: { background: c } })),
      el('span', { class: 'fn-val' }, v.toLocaleString())));
  });
  return el('div', { class: 'card c4 anim-in' },
    cardHead('本轮漏斗', '采集 → 可用'),
    body);
}

/* ---------------- 4. 延迟分布 ---------------- */
function latencyCard(o) {
  const map = Object.fromEntries((o.lat_hist || []).map(r => [r.bucket, r.n]));
  const buckets = [
    ['0-200', '<200'], ['200-400', '200-400'], ['400-800', '400-800'],
    ['800-1500', '800-1.5k'], ['1500+', '>1.5k'],
  ];
  const data = buckets.map(([k, lab], i) => ({ lab, n: map[k] || 0, c: PALETTE[Math.min(i, PALETTE.length - 1)] }));
  const max = Math.max(1, ...data.map(d => d.n));
  const bars = el('div', { class: 'lbars' });
  data.forEach((d, i) => {
    const h = Math.max(3, Math.round(d.n / max * 100));
    bars.append(el('div', { class: 'lbars-col' + (d.n === max ? ' hi' : '') },
      el('div', { class: 'lbars-bar', 'data-h': h, style: { background: d.n === max ? 'linear-gradient(180deg,#8B7BE8,#6D5BD0)' : 'linear-gradient(180deg,#DDE4F2,#C7D2E7)' } }),
      el('span', {}, d.lab)));
  });
  return el('div', { class: 'card c4 anim-in' },
    cardHead('延迟分布', (o.kpi.alive || 0) + ' 个存活节点', moreDots()),
    el('div', { class: 'card-body' }, bars,
      el('div', { class: 'mini-legend' },
        el('span', {}, el('i', { style: { background: '#6D5BD0' } }), '数量最多的档位'),
        el('span', {}, el('i', { style: { background: '#C7D2E7' } }), '其他档位'))));
}

/* ---------------- 5. 事件流 ---------------- */
function eventsCard(o) {
  const rows = el('div', { class: 'evlist' });
  const dotC = { info: '#78C0F0', warn: '#F5A93E', critical: '#E87A8A', vault: '#6D5BD0' };
  const tagC = { info: ['info', '事件'], warn: ['warn', '告警'], critical: ['critical', '错误'], vault: ['vault', '收藏'] };
  (o.alerts && o.alerts.length ? o.alerts.map(a => ({
    ts: a.ts, level: a.level, title: a.title,
  })) : []).forEach(a => {
    const [cls, lab] = tagC[a.level] || tagC.info;
    rows.append(el('div', { class: 'ev' },
      el('span', { class: 'ev-t' }, fmtTime(a.ts)),
      el('span', { class: 'ev-dot', style: { background: dotC[a.level] || dotC.info } }),
      el('span', { class: 'ev-m' }, a.title),
      el('span', { class: 'ev-tag ' + cls }, lab)));
  });
  if (!rows.children.length) {
    rows.append(el('div', { class: 'ev empty-mini' }, '当前没有告警，一切正常'));
  }
  return el('div', { class: 'card c4 anim-in' },
    cardHead('告警与事件', o.alerts && o.alerts.length ? o.alerts.length + ' 条待处理' : '无异常', moreDots()),
    el('div', { class: 'card-body flush' }, rows));
}

/* ---------------- 6. 订阅链接 ---------------- */
function subsCard(subsData) {
  const desc = {
    realtime: ['实时订阅', '本轮全部连通', PALETTE[1]],
    vault: ['收藏订阅', '收藏库稳定节点', PALETTE[0]],
  };
  const body = el('div', { class: 'card-body sub-body' });
  for (const s of subsData.subs || []) {
    const [name, d, c] = desc[s.kind] || [s.kind, '', PALETTE[0]];
    const url = location.origin + '/sub/' + s.token;
    body.append(el('div', { class: 'sub-item' },
      el('div', { class: 'sub-top' },
        el('span', { class: 'sub-dot', style: { background: c } }),
        el('span', { class: 'sub-nm' }, name),
        el('span', { class: 'sub-desc' }, d),
        el('span', { class: 'spacer' }),
        el('span', { class: 'sub-fmt' }, s.format === 'clash' ? 'Clash YAML' : 'V2Ray')),
      copyBox(url)));
  }
  if (!body.children.length) body.append(el('div', { class: 'empty-mini' }, '尚未生成订阅链接'));
  return el('div', { class: 'card c4 anim-in' },
    cardHead('订阅链接', '2 小时更新'),
    body);
}

/* ---------------- 图表绘制（响应式 SVG） ---------------- */
function paintCharts(scope) {
  const trend = scope.querySelector('[data-chart="trend"]');
  if (trend) drawTrend(trend, trend.closest('.card')._trendData || []);
  const donut = scope.querySelector('[data-chart="donut"]');
  if (donut) drawDonut(donut, Number(donut.dataset.pct) || 0);

  // 条形图 / 漏斗：宽度与高度过渡
  requestAnimationFrame(() => {
    scope.querySelectorAll('.lbars-bar').forEach(n => { n.style.height = n.dataset.h + '%'; });
    scope.querySelectorAll('.fn-track i').forEach(n => { n.style.width = n.dataset.w + '%'; });
  });
}

const svgEl = (n, a = {}) => {
  const e = document.createElementNS(NS, n);
  for (const k in a) e.setAttribute(k, a[k]);
  return e;
};

function drawTrend(host, data) {
  host.innerHTML = '';
  if (!data.length) { host.append(el('div', { class: 'empty-mini' }, '暂无趋势数据')); return; }
  const W = 600, H = 200, PAD = 10;
  const ys = data.map(d => d.y);
  const maxY = Math.max(1, ...ys);
  const n = data.length;
  const X = i => PAD + (W - PAD * 2) * (n === 1 ? .5 : i / (n - 1));
  const Y = v => H - PAD - (H - PAD * 2) * (v / maxY);

  const svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H, preserveAspectRatio: 'none', class: 'chart-svg' });
  const defs = svgEl('defs');
  const g = svgEl('linearGradient', { id: 'gTrend', x1: '0', y1: '0', x2: '0', y2: '1' });
  g.append(svgEl('stop', { offset: '0%', 'stop-color': '#8B7BE8', 'stop-opacity': '.28' }));
  g.append(svgEl('stop', { offset: '100%', 'stop-color': '#8B7BE8', 'stop-opacity': '0' }));
  defs.append(g);
  svg.append(defs);

  for (let i = 1; i <= 3; i++) {
    const y = PAD + (H - PAD * 2) * i / 4;
    svg.append(svgEl('line', { x1: PAD, y1: y, x2: W - PAD, y2: y, class: 'grid-line' }));
  }

  const pts = data.map((d, i) => [X(i), Y(d.y)]);
  const line = 'M' + pts.map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join('L');
  const area = line + 'L' + pts[n - 1][0].toFixed(1) + ',' + (H - PAD) +
               'L' + pts[0][0].toFixed(1) + ',' + (H - PAD) + 'Z';

  svg.append(svgEl('path', { d: area, fill: 'url(#gTrend)' }));
  const path = svgEl('path', { d: line, fill: 'none', stroke: '#6D5BD0', 'stroke-width': 2.2,
    'stroke-linejoin': 'round', 'stroke-linecap': 'round', 'vector-effect': 'non-scaling-stroke' });
  svg.append(path);

  const last = pts[n - 1];
  svg.append(svgEl('circle', { cx: last[0], cy: last[1], r: 4, fill: '#fff',
    stroke: '#6D5BD0', 'stroke-width': 2.4, 'vector-effect': 'non-scaling-stroke' }));
  host.append(svg);

  if (!window.__STATIC__ && window.gsap) {
    const len = path.getTotalLength();
    window.gsap.fromTo(path, { strokeDasharray: len, strokeDashoffset: len },
      { strokeDashoffset: 0, duration: 1.1, ease: 'power2.inOut', delay: .15 });
  }
}

function drawDonut(host, pct) {
  host.innerHTML = '';
  const R = 52, C = 2 * Math.PI * R;
  const svg = svgEl('svg', { viewBox: '0 0 130 130', class: 'donut-svg' });
  svg.append(svgEl('circle', { cx: 65, cy: 65, r: R, fill: 'none', stroke: '#EFF2F8', 'stroke-width': 14 }));
  const arc = svgEl('circle', {
    cx: 65, cy: 65, r: R, fill: 'none', stroke: 'url(#gDonut)', 'stroke-width': 14,
    'stroke-linecap': 'round', 'stroke-dasharray': C, 'stroke-dashoffset': C,
    transform: 'rotate(-90 65 65)',
  });
  const defs = svgEl('defs');
  const grad = svgEl('linearGradient', { id: 'gDonut', x1: '0', y1: '0', x2: '1', y2: '1' });
  grad.append(svgEl('stop', { offset: '0%', 'stop-color': '#8B7BE8' }));
  grad.append(svgEl('stop', { offset: '100%', 'stop-color': '#6D5BD0' }));
  defs.append(grad);
  svg.append(defs, arc);
  host.append(svg);

  const target = C * (1 - Math.max(0, Math.min(100, pct)) / 100);
  if (!window.__STATIC__ && window.gsap) {
    window.gsap.to(arc, { attr: { 'stroke-dashoffset': target }, duration: 1.2, ease: 'power2.out', delay: .2 });
  } else {
    arc.setAttribute('stroke-dashoffset', target);
  }
}
