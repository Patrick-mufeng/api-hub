// ============ 主页：站点情况 / 图表 / 订阅指引 ============
import { $, api, el, fmtDur, fmtTime } from '../core.js';
import { barChart, distBar, hbar, lineChart } from '../charts.js';
import { copyBox, toast } from '../ui.js';
import { countUp, enter } from '../motion.js';
import { onTick } from '../shell.js';

const LAT_COLORS = ['#0e7f49', '#4f9e6b', '#9a6d0b', '#c25510', '#c93a3a'];
const CHART_COLORS = ['#2b5fd9', '#4f83e8', '#7aa5f0', '#a5c2f5', '#6a8df3', '#3e6fd9', '#8fb3f2', '#c4d4f5', '#5273d4', '#95a8e0', '#4a67c9', '#b0c4ee'];

export const title = '主页';

export async function render(host, ctx) {
  let o;
  try { o = await api('/api/overview'); }
  catch (e) { host.append(el('div', { class: 'empty' }, '加载失败：', e.message)); return; }
  const subsData = await api('/api/subs').catch(() => ({ subs: [] }));

  host.append(
    alertsStrip(o.alerts),
    kpiGrid(o),
    el('div', { class: 'grid grid-32', style: { marginTop: '14px' } },
      trendCard(o), funnelCard(o)),
    el('div', { class: 'grid grid-2', style: { marginTop: '14px' } },
      distCard(o), targetsCard(o)),
    el('div', { class: 'grid grid-32', style: { marginTop: '14px' } },
      subsCard(subsData, o), guideCard()),
  );
  enter(host);

  // 轮次进行中 → 5s 刷新
  const off = onTick(async () => {
    const st = await api('/api/run/status').catch(() => null);
    if (st && st.running) {
      const fresh = await api('/api/overview').catch(() => null);
      if (!fresh) return;
      host.innerHTML = '';
      render(host, ctx);
    }
  });
  ctx.cleanup.push(off);
}

function alertsStrip(alerts) {
  if (!alerts || !alerts.length) return el('span');
  return el('div', { class: 'anim-in' },
    alerts.slice(0, 3).map(a =>
      el('div', { class: `alert-strip ${a.level}` },
        el('span', {}, a.level === 'critical' ? '⬤' : '▲'),
        el('span', { class: 'strong' }, a.title),
        el('span', { class: 'a-time' }, fmtTime(a.ts)))));
}

function kpiGrid(o) {
  const k = o.kpi;
  const items = [
    ['节点总量', k.nodes_total, `${o.funnel.uniq || 0} 个在册来源节点`],
    ['本轮可用', k.alive, `全部目标实测连通`],
    ['收藏节点', k.vault, `自动收藏 + 手动锁定`],
    ['距下次测试', null, `间隔内自动执行`],
  ];
  const grid = el('div', { class: 'grid grid-kpi anim-in' });
  items.forEach(([lab, val, sub], i) => {
    const valEl = el('div', { class: 'k-val num' }, i === 3 ? fmtDur(o.next_run_in) : '0');
    grid.appendChild(el('div', { class: 'card kpi' },
      el('div', { class: 'k-lab' }, lab), valEl, el('div', { class: 'k-sub' }, sub)));
    if (i === 3) {
      // 倒计时动态刷新
      const off = onTick(async () => {
        const fresh = await api('/api/overview').catch(() => null);
        if (fresh) valEl.textContent = fmtDur(fresh.next_run_in);
      });
      // 交给全局清理：页面切换时 tickers.clear() 已处理
    } else {
      countUp(valEl, val);
    }
  });
  return grid;
}

function trendCard(o) {
  const data = (o.trend || []).map(r => ({ x: r.started, y: r.usable }));
  return el('div', { class: 'card anim-in' },
    el('div', { class: 'card-head' }, el('h3', {}, '可用节点趋势'),
      el('span', { class: 'sub' }, '近 56 轮')),
    el('div', { class: 'card-body' }, lineChart(data, { h: 170 })));
}

function funnelCard(o) {
  const f = o.funnel || {};
  const steps = [['raw', '采集'], ['uniq', '去重'], ['prescreen', '预筛'], ['tested', '实测'], ['usable', '可用']];
  const flow = el('div', { class: 'funnel' });
  steps.forEach(([k, lab], i) => {
    flow.append(el('div', { class: 'f-step' },
      el('div', { class: 'f-num num' }, (f[k] ?? 0).toLocaleString()),
      el('div', { class: 'f-lab' }, lab)));
    if (i < steps.length - 1) flow.append(el('div', { class: 'f-arrow' }, '›'));
  });
  const last = o.last_round;
  return el('div', { class: 'card anim-in' },
    el('div', { class: 'card-head' }, el('h3', {}, '最近一轮漏斗'),
      el('span', { class: 'sub' }, last ? `${fmtTime(last.started)} · ${last.trigger === 'manual' ? '手动' : '调度'}` : '尚无轮次')),
    el('div', { class: 'card-body' }, flow,
      last && last.error ? el('div', { class: 'xsmall', style: { color: 'var(--danger)', marginTop: '8px' } }, last.error) : null));
}

function distCard(o) {
  const buckets = [['0-200', '＜200ms'], ['200-400', '200-400'], ['400-800', '400-800'], ['800-1500', '800-1500'], ['1500+', '＞1500']];
  const map = Object.fromEntries((o.lat_hist || []).map(r => [r.bucket, r.n]));
  const data = buckets.map(([k, lab], i) => ({ label: lab, n: map[k] || 0, color: LAT_COLORS[i] }));
  const alive = o.kpi.alive || 0;
  return el('div', { class: 'card anim-in' },
    el('div', { class: 'card-head' }, el('h3', {}, '延迟分布'),
      el('span', { class: 'sub' }, `${alive} 个可用节点`)),
    el('div', { class: 'card-body' },
      distBar(data),
      el('div', { class: 'chart-legend', style: { marginTop: '10px' } },
        data.map((d, i) => el('span', {}, el('i', { style: { background: LAT_COLORS[i] } }), `${d.label} ${d.n}`)))));
}

function targetsCard(o) {
  const body = el('div', { class: 'card-body' });
  const ts = o.targets || [];
  if (!ts.length) body.append(el('div', { class: 'empty' }, '尚未配置目标网站'));
  ts.forEach((t, i) => {
    body.append(hbar(t.name, t.rate, CHART_COLORS[i % CHART_COLORS.length],
      t.rate == null ? '未测' : `${t.rate}%`));
    body.appendChild(el('div', { style: { height: '8px' } }));
  });
  return el('div', { class: 'card anim-in' },
    el('div', { class: 'card-head' }, el('h3', {}, '目标网站连通率'),
      el('span', { class: 'sub' }, '基于最近一轮'),
      el('span', { class: 'spacer' }),
      el('a', { class: 'small', href: '#/settings' }, '管理目标 →')),
    body);
}

function subsCard(subsData, o) {
  const body = el('div', { class: 'card-body sub-card' });
  const desc = {
    realtime: ['实时订阅', '本轮全部连通节点，按延迟升序', 'b-blue'],
    vault: ['收藏订阅', '收藏库中当前连通的稳定节点', 'b-green'],
  };
  for (const s of subsData.subs || []) {
    const [name, d, cls] = desc[s.kind] || [s.kind, '', 'b-gray'];
    const url = `${location.origin}/sub/${s.token}`;
    body.append(
      el('div', {},
        el('div', { class: 'sub-name' },
          el('span', { class: `badge ${cls}` }, name),
          el('span', { class: 'sub faint' }, d),
          el('span', { class: 'spacer' }),
          el('span', { class: 'xsmall faint mono' }, s.format === 'clash' ? 'Clash YAML' : 'V2Ray base64')),
        copyBox(url)));
  }
  return el('div', { class: 'card anim-in' },
    el('div', { class: 'card-head' }, el('h3', {}, '订阅链接'),
      el('span', { class: 'spacer' }),
      el('a', { class: 'small', href: '#/settings' }, '过滤与格式设置 →')),
    body);
}

function guideCard() {
  return el('div', { class: 'card anim-in' },
    el('div', { class: 'card-head' }, el('h3', {}, '如何使用订阅')),
    el('div', { class: 'card-body' },
      el('ol', { class: 'steps' },
        el('li', {}, '复制上面的订阅链接（实时 = 全量可用，收藏 = 稳定资产）'),
        el('li', {}, 'Clash 系客户端：「Profiles → 新建 → 粘贴链接」；v2rayN：「订阅分组 → 添加订阅」'),
        el('li', {}, '客户端更新间隔建议 ≥ 60 分钟，与本系统测试节奏对齐'),
        el('li', {}, '链接含 token，泄露后到「设置 → 订阅」一键重建'))));
}
