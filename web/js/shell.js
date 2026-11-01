// ============ 外壳：路由 / 侧栏 / 顶栏 / 全局轮询 ============
import { $, api, el, fmtDur } from './core.js';
import { toast } from './ui.js';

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
      el('span', { class: 'brand-mark' }, 'S'),
      el('span', { class: 'brand-name' }, 'subhub'),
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
  // 页面自己的刷新
  for (const fn of tickers) {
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

function buildTopbar(title) {
  const topbar = document.getElementById('topbar');
  topbar.innerHTML = '';
  topbar.append(
    el('h1', {}, title),
    el('div', { class: 'spacer' }),
    el('div', { class: 'sched-chip', id: 'sched-chip' },
      el('span', { class: 'dot' }),
      el('span', { id: 'sched-chip-text' }, '调度运行中')),
    el('button', {
      class: 'btn primary sm', id: 'btn-run',
      onclick: async (e) => {
        e.target.disabled = true;
        try {
          const r = await api('/api/run', { method: 'POST' });
          if (!r.ok) toast(r.msg || '无法启动', 'warn');
          else toast('已触发测试轮次', 'ok');
        } catch (err) { toast(err.message, 'err'); }
        setTimeout(tick, 300);
      },
    }, '立即测试'),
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
  buildTopbar(page.title);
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
