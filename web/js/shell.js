// ============ 外壳：路由 / 侧栏 / 顶栏 / 全局轮询 ============
import { $, api, el, fmtDur } from './core.js';
import { toast } from './ui.js';

// 像素风地球 logo（16×16 网格，crispEdges 保证像素锐利）
const LOGO_SVG = `<svg viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true">
  <defs><linearGradient id="globeG" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0%" stop-color="#8B7BE8"/><stop offset="100%" stop-color="#5A48BC"/>
  </linearGradient></defs>
  <g fill="url(#globeG)">
    <rect x="5" y="0" width="6" height="1"/><rect x="3" y="1" width="10" height="1"/>
    <rect x="2" y="2" width="12" height="1"/><rect x="1" y="3" width="14" height="10"/>
    <rect x="2" y="13" width="12" height="1"/><rect x="3" y="14" width="10" height="1"/>
    <rect x="5" y="15" width="6" height="1"/>
  </g>
  <g fill="#FFFFFF" opacity=".92">
    <rect x="4" y="3" width="2" height="2"/><rect x="6" y="4" width="1" height="2"/>
    <rect x="3" y="5" width="2" height="1"/><rect x="9" y="3" width="3" height="1"/>
    <rect x="11" y="4" width="1" height="2"/><rect x="10" y="5" width="2" height="1"/>
    <rect x="4" y="8" width="2" height="3"/><rect x="3" y="9" width="1" height="2"/>
    <rect x="9" y="7" width="2" height="2"/><rect x="10" y="9" width="2" height="2"/>
    <rect x="8" y="11" width="2" height="1"/>
  </g>
  <g fill="#FFFFFF" opacity=".34">
    <rect x="3" y="3" width="1" height="1"/><rect x="4" y="2" width="2" height="1"/>
  </g>
  <g fill="#4E3DA8" opacity=".42">
    <rect x="7" y="1" width="1" height="1"/><rect x="7" y="14" width="1" height="1"/>
    <rect x="1" y="7" width="1" height="2"/><rect x="14" y="7" width="1" height="2"/>
  </g>
</svg>`;


// 页面标题与副标题：给每个页面一个明确的信息承诺，而不是干巴巴的名字
const PAGE_META = {
  home:     { title: '节点总览', sub: '本轮采集、连通与收藏的全景视图' },
  nodes:    { title: '节点池',   sub: '全量节点 × 目标网站连通矩阵，按延迟排序' },
  vault:    { title: '收藏库',   sub: '连续多轮稳定可用的节点资产' },
  logs:     { title: '事件日志', sub: '采集、测试、收藏与告警的完整流水' },
  settings: { title: '设置',     sub: '调度、目标站点、订阅与数据维护' },
};

const routes = {};   // name -> {title, render}
let current = null;  // {name, page}
const tickers = new Set();  // 页面注册的定时刷新

export function register(name, page) {
  routes[name] = page;
}

export function onTick(fn) {
  tickers.add(fn);
  return () => tickers.delete(fn);
}

function navIcons() {
  const i = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  return {
    home: i('<path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 10.5V20h13v-9.5"/><path d="M10 20v-5h4v5"/>'),
    nodes: i('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/><path d="M9 9v11"/><path d="M15 9v11"/>'),
    vault: i('<path d="M4 8h16v11a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1Z"/><path d="M4 8 6 4h12l2 4"/><circle cx="12" cy="13.5" r="2.4"/>'),
    logs: i('<path d="M6 3h9l4 4v14H6Z"/><path d="M15 3v4h4"/><path d="M9 12h6M9 16h6"/>'),
    settings: i('<circle cx="12" cy="12" r="3"/><path d="M12 2.8v3M12 18.2v3M4.2 7.5l2.6 1.5M17.2 15l2.6 1.5M4.2 16.5 6.8 15M17.2 9l2.6-1.5"/>'),
  };
}

function buildSidebar() {
  const items = [
    ['home', '主页'],
    ['nodes', '节点池'],
    ['vault', '收藏库'],
    ['logs', '日志'],
    ['settings', '设置'],
  ];
  const nav = el('nav', { class: 'nav' });
  for (const [name, label] of items) {
    nav.appendChild(el('a', {
      class: 'nav-item', 'data-nav': name, href: `#/${name}`,
      html: `${navIcons()[name]}<span>${label}</span><span class="nav-badge" data-badge="${name}" hidden></span>`,
    }));
  }
  const sidebar = document.getElementById('sidebar');
  sidebar.append(
    el('div', { class: 'brand' },
      el('span', { class: 'brand-mark', html: LOGO_SVG }),
      el('span', { class: 'brand-name' }, 'API-HUB'),
      el('span', { class: 'brand-ver' }, 'v3')),
    nav,
    el('div', { class: 'side-foot' },
      el('div', { class: 'sched-card', id: 'sched-card' },
        el('div', { class: 'row' }, el('span', { class: 'faint' }, '调度'), el('span', { id: 'sched-state' }, '…')),
        el('div', { class: 'row', style: { marginTop: '2px' } },
          el('span', { class: 'faint' }, '下次测试'), el('span', { class: 'num', id: 'sched-next' }, '—')),
        el('div', { class: 'sched-run', hidden: true }, el('i', { id: 'sched-bar' }))))
  );
}

let lastState = null;

async function tick() {
  // 页面自己的刷新。
  // 先快照：回调内部可能调用 off() 修改 Set（如首页在轮次切换时重绘），
  // 直接遍历 Set 会因并发修改而漏跑或报错。
  for (const fn of [...tickers]) {
    if (!tickers.has(fn)) continue;   // 已被其他回调注销
    try { await fn(); } catch { /* 页面自行容错 */ }
  }
  // 全局调度状态
  try {
    const st = await api('/api/run/status');
    lastState = st;
    const chip = $('#sched-chip');
    const dot = chip && $('.dot', chip);
    const txt = chip && $('#sched-chip-text');
    if (chip && dot && txt) {
      dot.className = 'dot' + (st.running ? ' busy' : '');
      txt.textContent = st.running ? `正在${stageLabel(st.stage)} ${Math.round((st.progress || 0) * 100)}%` : '调度运行中';
    }
    const stateEl = $('#sched-state');
    if (stateEl) {
      stateEl.textContent = st.running ? `测试中 ${Math.round((st.progress || 0) * 100)}%` : '自动';
    }
    const nextEl = $('#sched-next');
    if (nextEl && !st.running) {
      const left = await nextRunLeft();
      nextEl.textContent = left == null ? '—' : fmtDur(left);
    } else if (nextEl) {
      nextEl.textContent = '本轮进行中';
    }
    const barWrap = $('.sched-run');
    const bar = $('#sched-bar');
    if (barWrap && bar) {
      barWrap.hidden = !st.running;
      if (st.running) bar.style.width = `${Math.round((st.progress || 0) * 100)}%`;
    }
    const runBtn = $('#btn-run');
    if (runBtn) runBtn.disabled = st.running;
  } catch { /* 服务未就绪 */ }
}

async function nextRunLeft() {
  try {
    const o = await api('/api/overview');
    return o.next_run_in;
  } catch { return null; }
}

function stageLabel(s) {
  return { collect: '采集', parse: '解析', store: '入库', prescreen: '预筛', matrix: '矩阵测试', store_results: '落库' }[s] || '测试';
}

function buildTopbar(name, title) {
  const topbar = document.getElementById('topbar');
  topbar.innerHTML = '';
  const meta = PAGE_META[name] || { sub: '' };

  topbar.append(
    el('div', { class: 'tb-head' },
      el('div', { class: 'tb-crumb' },
        el('span', { class: 'tb-brand' }, 'API-HUB'),
        el('span', { class: 'tb-sep' }, '/'),
        el('span', { class: 'tb-cur' }, title)),
      el('h1', { class: 'tb-title' }, meta.title || title),
      meta.sub ? el('div', { class: 'tb-sub' }, meta.sub) : null),
    el('div', { class: 'spacer' }),
    el('div', { class: 'sched-chip', id: 'sched-chip' },
      el('span', { class: 'dot' }),
      el('span', { id: 'sched-chip-text' }, '调度运行中')),
    el('button', {
      class: 'btn primary', id: 'btn-run',
      onclick: async (e) => {
        e.currentTarget.disabled = true;
        try {
          const r = await api('/api/run', { method: 'POST' });
          if (!r.ok) toast(r.msg || '无法启动', 'warn');
          else toast('已触发测试轮次', 'ok');
        } catch (err) { toast(err.message, 'err'); }
        setTimeout(tick, 300);
      },
    },
      el('span', { html: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2 4 14h7l-1 8 9-12h-7z"/></svg>' }),
      '立即测试'),
  );
}

export async function go(name) {
  const page = routes[name];
  if (!page) { location.hash = '#/home'; return; }
  // 清理旧页面
  if (current) {
    for (const off of current.cleanup) off();
    current.cleanup = [];
  }
  tickers.clear();
  // 切页时收起遗留的抽屉/弹窗
  document.querySelectorAll('.drawer-mask, .drawer, .modal-mask').forEach(n => n.remove());
  const host = document.getElementById('page');
  host.innerHTML = '';
  host.classList.toggle('is-dash', !!page.dash);
  host.classList.toggle('is-fill', !!page.fill);
  document.querySelectorAll('.nav-item').forEach(a =>
    a.classList.toggle('active', a.dataset.nav === name));
  buildTopbar(name, page.title);
  const inner = el('div', { class: 'page-inner' + (page.dash ? ' dash-inner' : '') });
  host.appendChild(inner);
  current = { name, page, cleanup: [] };
  await page.render(inner, current);
}

export function start() {
  buildSidebar();
  const apply = () => {
    const name = (location.hash || '#/home').replace(/^#\//, '') || 'home';
    go(name);
  };
  window.addEventListener('hashchange', apply);
  apply();
  tick();
  setInterval(tick, 5000);
}

export { lastState };
