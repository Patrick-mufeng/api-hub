// ============ 外壳：路由 / 侧栏 / 顶栏 / 主题 / 运行状态 ============
import { h, put, api, svg, fmtDur, fmtNum } from './core.js';
import * as store from './store.js';
import { toast, confirmDlg } from './kit.js';

// 汇流分流标记（与 assets/logo.svg 同一几何）：采集汇流入枢纽，双订阅分流输出
const LOGO = `<svg viewBox="0 0 32 32" width="20" height="20" fill="none" aria-hidden="true">
  <g stroke="currentColor" stroke-opacity=".6" stroke-width="2.2" stroke-linecap="round">
    <path d="M4.5 7L16.5 16M4.5 16H16.5M4.5 25L16.5 16"/></g>
  <g fill="currentColor" fill-opacity=".8"><circle cx="3.7" cy="7" r="2"/><circle cx="3.7" cy="16" r="2"/><circle cx="3.7" cy="25" r="2"/></g>
  <circle cx="16.5" cy="16" r="4.2" fill="currentColor"/>
  <path d="M20.9 14.4L27.3 11" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>
  <path d="M20.9 17.6L27.3 21" stroke="currentColor" stroke-opacity=".6" stroke-width="2.4" stroke-linecap="round"/>
  <circle cx="28.7" cy="10.3" r="2" fill="currentColor"/><circle cx="28.7" cy="21.7" r="2" fill="currentColor" fill-opacity=".6"/>
</svg>`;

const ROUTES = {};
// 导航按「来干什么」分两组：日常要看的，和偶尔要管的
const NAV = [['日常', ['subscribe', 'nodes', 'runs']], ['管理', ['sources', 'settings']]];
const ICON = { subscribe: 'sub', nodes: 'nodes', runs: 'runs', sources: 'sources', settings: 'settings' };
const VERSION = 'v3';
const THEME_KEY = 'apihub.theme';     // index.html 的内联脚本在首帧前读它，避免闪一下浅色
let current = null;
let themeSeg = null;                  // 日 / 夜切换：每次重建顶栏时挪进去
let navReady = false;                 // 第一次给导航岛落位时不播滑动

export function register(name, page) { ROUTES[name] = page; }

/* ---------------- 侧栏 ---------------- */
function buildSidebar() {
  const nav = h('nav', { class: 'nav', 'aria-label': '页面' }, h('div', { class: 'navpill', id: 'navpill', 'aria-hidden': 'true' }));
  for (const [label, names] of NAV) {
    const group = h('div', { class: 'nav-group' }, h('div', { class: 'nav-label' }, label));
    for (const name of names) {
      group.append(h('a', {
        class: 'nav-item', 'data-nav': name, href: `#/${name}`,
        onclick: () => setNav(false),
      }, h('span', { html: svg(ICON[name], 18) }), h('span', {}, ROUTES[name].title)));
    }
    nav.append(group);
  }
  put(document.getElementById('sidebar'),
    h('a', { class: 'brand', href: '#/subscribe', 'aria-label': 'API-HUB 首页' },
      h('span', { class: 'brand-mark', html: LOGO }),
      h('span', { class: 'brand-txt' },
        h('span', { class: 'brand-name' }, 'API-HUB'),
        h('span', { class: 'brand-sub' }, '节点工作台'))),
    nav,
    h('div', { class: 'side-foot' },
      h('div', { class: 'runmini' },
        h('div', { class: 'runmini-top' }, h('span', { class: 'dot', id: 'rm-dot' }), h('b', { id: 'rm-state' }, '连接中…')),
        h('div', { class: 'runmini-sub', id: 'rm-sub' }, ''),
        h('div', { class: 'bar', id: 'rm-bar', style: { display: 'none' } }, h('i')))));
}

/** 侧栏的「岛」滑到当前项：只写 transform，位置取当前链接的偏移。animate 为 false 时先关过渡再落位。 */
function moveNavPill(animate) {
  const pill = document.getElementById('navpill');
  const on = document.querySelector('.nav-item.active');
  if (!pill || !on) return;
  // 侧栏太矮、当前项被滚出去了：先把它滚回来
  const nav = pill.parentElement;
  if (on.offsetTop < nav.scrollTop || on.offsetTop + on.offsetHeight > nav.scrollTop + nav.clientHeight) {
    nav.scrollTop = on.offsetTop - 8;
  }
  if (!animate) pill.style.transition = 'none';
  pill.style.transform = `translate(${on.offsetLeft}px, ${on.offsetTop}px)`;
  if (!animate) { void pill.offsetWidth; pill.style.transition = ''; }
}

/* ---------------- 主题：日 / 夜 ---------------- */
const theme = () => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');

function buildThemeSeg() {
  themeSeg = h('div', { class: 'seg theme', role: 'group', 'aria-label': '主题' },
    ...[['light', 'sun', '浅色主题'], ['dark', 'moon', '深色主题']].map(([t, icon, label]) =>
      h('button', { type: 'button', 'data-t': t, 'aria-label': label, title: label, html: svg(icon, 16) })));
  themeSeg.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-t]');
    if (b) setTheme(b.dataset.t);
  });
  paintThemeSeg();
}

function paintThemeSeg() {
  if (!themeSeg) return;
  const cur = theme();
  for (const b of themeSeg.children) {
    const on = b.dataset.t === cur;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
}

/** 取值写在 <html data-theme> 上：深色主题只换 tokens.css 里的变量，样式规则不用动。 */
function setTheme(t) {
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem(THEME_KEY, t); } catch { /* 隐私模式存不住：只对这次打开有效 */ }
  // 手机浏览器的地址栏跟着画布走
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content',
    getComputedStyle(document.documentElement).getPropertyValue('--canvas').trim());
  paintThemeSeg();
  moveNavPill(false);
}

/* ---------------- 顶栏 ---------------- */
async function runButton(e) {
  const b = e.currentTarget;
  if (store.state.st.running) {
    const ok = await confirmDlg('停止本轮测试', '停止后，本轮已经测完的结果不会写入，节点状态保持上一轮的样子。', '停止本轮', true);
    if (!ok) return;
    try { await api('/api/run/cancel', { method: 'POST' }); toast('已请求停止，等当前这一批测完就收尾', 'info'); }
    catch (err) { toast(err.message, 'err'); }
  } else {
    b.disabled = true;
    try {
      const r = await api('/api/run', { method: 'POST' });
      if (!r.ok) { toast(r.msg || '无法启动', 'warn'); b.disabled = false; }
      else toast('已开始测试', 'ok');
    } catch (err) { toast(err.message, 'err'); b.disabled = false; }
  }
  store.refresh(500);
}

function buildTopbar(page) {
  put(document.getElementById('topbar'),
    h('button', {
      class: 'icon-btn menu-btn', 'aria-label': '打开菜单',
      onclick: () => setNav(!document.body.classList.contains('nav-open')),
    }, h('span', { html: svg('menu', 20) })),
    h('div', { class: 'topbar-hd' },
      h('h1', { class: 'topbar-title' }, page.title),
      page.sub ? h('p', { class: 'topbar-sub' }, page.sub) : null),
    h('div', { class: 'topbar-actions' },
      themeSeg,
      h('div', { class: 'run-chip', id: 'run-chip' }, h('span', { class: 'dot', id: 'run-dot' }), h('span', { id: 'run-text' })),
      h('button', { class: 'btn pill primary', id: 'btn-run', onclick: runButton })));
  paintRun(store.state.st);
}

/** 粗粒度的「多久以后」：顶栏胶囊和侧栏小卡里用。 */
function fmtWait(sec) {
  sec = Math.max(0, Math.round(sec || 0));
  if (sec < 60) return '不到 1 分钟';
  if (sec < 3600) return `${Math.ceil(sec / 60)} 分钟`;
  const hh = Math.floor(sec / 3600), mm = Math.ceil((sec % 3600) / 60);
  return mm === 60 ? `${hh + 1} 小时` : mm ? `${hh} 小时 ${mm} 分` : `${hh} 小时`;
}

const setText = (id, text) => { const n = document.getElementById(id); if (n && n.textContent !== text) n.textContent = text; };

/** 运行状态 → 顶栏的状态胶囊、侧栏底部的小面板、「立即测试」按钮 */
function paintRun(st) {
  const running = !!st.running;
  const dot = running ? 'dot busy' : /失败|中断|异常/.test(st.msg || '') ? 'dot danger' : 'dot ok';
  for (const id of ['run-dot', 'rm-dot']) { const d = document.getElementById(id); if (d) d.className = dot; }
  const pct = Math.round((st.progress || 0) * 100);
  const runText = running
    ? `${st.stage_label || '测试'}${st.total ? ` ${fmtNum(st.done)} / ${fmtNum(st.total)}` : ''} · ${pct}%`
    : [st.alive != null ? `可用 ${fmtNum(st.alive)} 个` : '', st.next_run_in ? `${fmtWait(st.next_run_in)}后测试` : ''].filter(Boolean).join(' · ');
  setText('run-text', runText || '运行正常');
  const chip = document.getElementById('run-chip');
  if (chip) chip.classList.toggle('busy', running);
  setText('rm-state', running ? '测试进行中' : '空闲');
  setText('rm-sub', `${VERSION} · ${running
    ? (st.eta ? `预计还要 ${fmtDur(st.eta)}` : '本轮进行中')
    : st.next_run_in ? `${fmtWait(st.next_run_in)}后自动测试` : '等待调度'}`);
  const bar = document.getElementById('rm-bar');
  if (bar) {
    bar.style.display = running ? '' : 'none';
    bar.firstElementChild.style.transform = `scaleX(${running ? Math.max(0.02, st.progress || 0) : 0})`;
  }
  const btn = document.getElementById('btn-run');
  if (btn) {
    btn.className = running ? 'btn pill danger' : 'btn pill primary';
    btn.innerHTML = running ? `${svg('stop', 15)}<span>停止本轮</span>` : `<span>立即测试</span><span class="icw">${svg('zap', 15)}</span>`;
    btn.disabled = false;
  }
}

function paintDown() {
  for (const id of ['run-dot', 'rm-dot']) { const d = document.getElementById(id); if (d) d.className = 'dot danger'; }
  setText('run-text', '服务不可达');
  setText('rm-state', '连不上服务');
}

/* ---------------- 路由 ---------------- */
function closeLayers() {
  document.querySelectorAll('.drawer, .mask, .modal-mask').forEach((n) => n.remove());
  document.getElementById('scrim')?.remove();
}

/** #/nodes?pool=vault → ['nodes', URLSearchParams]。页面之间靠这个带参数跳转。 */
function parseHash() {
  const raw = (location.hash || '#/subscribe').replace(/^#\/?/, '');
  const i = raw.indexOf('?');
  return i < 0 ? [raw || 'subscribe', new URLSearchParams()]
    : [raw.slice(0, i) || 'subscribe', new URLSearchParams(raw.slice(i + 1))];
}

/** 视图入场：淡入并上浮。重播前强制一次重排，否则连续切换不会重新触发。
 *  页面自己做了进场动效（声明 ownEnter）就跳过——两套叠在一起会显得又慢又抖。 */
function playEnter(el, page) {
  el.classList.remove('page-enter');
  if (page && page.ownEnter) return;
  void el.offsetWidth;
  el.classList.add('page-enter');
}

export async function go(name, params = new URLSearchParams()) {
  const page = ROUTES[name];
  if (!page) { location.hash = '#/subscribe'; return; }
  if (current) { current.dead = true; current.offs.forEach((f) => f()); }
  closeLayers();
  setNav(false);
  const host = document.getElementById('page');
  host.className = page.ownEnter ? 'page' : 'page page-enter';
  host.replaceChildren();
  // 桌面滚动的是内容井（#page），窄屏是整页：两个都归零
  host.scrollTop = 0;
  window.scrollTo(0, 0);
  playEnter(host, page);
  document.querySelectorAll('.nav-item').forEach((a) => {
    const on = a.dataset.nav === name;
    a.classList.toggle('active', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  buildTopbar(page);
  moveNavPill(navReady);
  navReady = true;
  // 页面上下文：params 是地址栏里的参数；通过它订阅的全局事件，离开页面时自动退订
  const ctx = { name, params, dead: false, offs: [], on(evt, fn) { const off = store.on(evt, fn); this.offs.push(off); return off; } };
  current = ctx;
  try { await page.render(host, ctx); }
  catch (e) {
    console.error(e);
    host.className = 'page';
    host.append(h('div', { class: 'card', style: { maxWidth: '560px', margin: '40px auto' } },
      h('div', { class: 'card-bd' },
        h('h2', { class: 'card-title' }, '页面出错了'),
        h('p', { class: 'hint', style: { marginTop: '8px' } }, String((e && e.message) || e)))));
  }
}

/* 窄屏的侧栏抽屉：抽出时垫一层暗色遮罩，点遮罩收起 */
let scrim = null;
function setNav(open) {
  document.body.classList.toggle('nav-open', open);
  if (open && !scrim) {
    scrim = h('div', { class: 'scrim', onclick: () => setNav(false) });
    document.body.append(scrim);
  } else if (!open && scrim) { scrim.remove(); scrim = null; }
}

export function start() {
  buildThemeSeg();
  buildSidebar();
  store.on('status', paintRun);
  store.on('down', paintDown);
  // 窗口尺寸和字体加载都会改导航项的位置：岛跟着重新落位
  window.addEventListener('resize', () => moveNavPill(false));
  document.fonts?.ready.then(() => moveNavPill(false));
  const apply = () => { const [name, params] = parseHash(); go(name, params); };
  window.addEventListener('hashchange', apply);
  // 窄屏：点侧栏以外的任意位置收起抽屉
  document.addEventListener('click', (e) => {
    if (!document.body.classList.contains('nav-open')) return;
    if (e.target.closest('.side, .menu-btn')) return;
    setNav(false);
  });
  apply();
  store.start();
}
