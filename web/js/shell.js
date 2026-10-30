/* ==========================================================================
   app shell — 路由 / 顶栏 / 命令面板 / 跑批轮询 / 调度状态
   ========================================================================== */

import { $, $$, el, esc, icon, api, toast, ago, until, fmtClock } from './core.js';
import * as M from './motion.js';
import { openModal, btn, openDrawer, closeDrawer, confirmDialog } from './ui.js';

import cockpit from './pages/cockpit.js';
import nodes from './pages/nodes.js';
import vault from './pages/vault.js';
import monitor from './pages/monitor.js';
import sources from './pages/sources.js';
import tokens from './pages/tokens.js';
import runs from './pages/runs.js';
import settings from './pages/settings.js';
import nodeDetail from './pages/node-detail.js';

const PAGES = { cockpit, nodes, vault, monitor, sources, tokens, runs, settings };
const TITLES = {
  cockpit: '驾驶舱', nodes: '节点池', vault: '收藏库', monitor: '监控',
  sources: '来源', tokens: '订阅链接', runs: '运行记录', settings: '设置',
};

const state = {
  page: 'cockpit',
  navGen: 0,      // 导航代数：并发 go() 只有最新一代能落地
  navTarget: '',  // 最近一次导航的目标页（发起时立即更新）
  navInFlight: 0, // 在途导航的代数，0 = 无在途
  running: false,
  stage: '',
  progress: 0,
  log: [],
  schedule: null,
  alerts: 0,
  overview: null,
  pollTimer: null,
  cleanup: null,
};

/* ---------------- 路由 ---------------- */
function parseHash() {
  const h = (location.hash || '#/cockpit').replace(/^#\//, '');
  const [p, q] = h.split('?');
  return { page: PAGES[p] ? p : 'cockpit', query: new URLSearchParams(q || '') };
}

export async function go(page, { silent = false } = {}) {
  const target = PAGES[page] ? page : 'cockpit';
  const view = $('#view');
  const gen = ++state.navGen;
  state.navTarget = target;
  state.navInFlight = gen;

  // 清理上一页的定时器/订阅
  if (state.cleanup) { try { state.cleanup(); } catch { } state.cleanup = null; }
  closeDrawer();

  const pageObj = PAGES[target];

  // 更新导航（立即跟手，渲染慢时高亮/标题也不会停留在旧页）
  $$('.nav-item').forEach(a => a.classList.toggle('active', a.dataset.page === target));
  $('#crumbCur').textContent = TITLES[target];
  document.title = `${TITLES[target]} · subhub`;

  // 旧页先留在屏上；超过 120ms 才换成骨架屏，快路径不闪、慢路径不白屏
  const skel = document.createElement('div');
  skel.className = 'page skel-page';
  skel.innerHTML = `<div class="skel" style="width:160px;height:22px"></div>
    <div class="skel-row">${[1, 2, 3, 4].map(() => '<div class="skel skel-card" style="flex:1;height:92px"></div>').join('')}</div>
    <div class="skel-row"><div class="skel skel-card" style="flex:2;height:240px"></div><div class="skel skel-card" style="flex:1;height:240px"></div></div>`;
  const skelTimer = setTimeout(() => {
    if (gen === state.navGen) { view.replaceChildren(skel); view.scrollTop = 0; }
  }, 120);

  const settle = () => {
    clearTimeout(skelTimer);
    if (gen === state.navGen) state.navInFlight = 0;
  };

  try {
    const node = await pageObj.render({ query: parseHash().query, app: state });
    settle();
    if (gen !== state.navGen) return; // 已被更新的导航取代，过期结果一律丢弃
    if (!node) throw new Error('页面未返回内容');
    view.replaceChildren(node);
    M.enterPage(node);
    state.page = target;
    // 页面注册清理
    if (node.__cleanup) state.cleanup = node.__cleanup;
  } catch (e) {
    settle();
    if (gen !== state.navGen) return;
    console.error(e);
    const err = el('div', { class: 'card card-pad', style: { marginTop: '40px' } });
    err.innerHTML = `<div class="banner crit"><span class="b-ico">${icon('alert')}</span>
      <div><b>页面加载失败</b><br>${esc(e.message)}</div></div>`;
    view.replaceChildren(err);
  }
  if (gen === state.navGen) view.scrollTop = 0;
}

function onHashChange() {
  const { page } = parseHash();
  // 与 navTarget 比较：state.page 要等渲染完才更新，期间的中途点击不能被吞掉
  if (page !== state.navTarget) go(page);
}

/* ---------------- 跑批轮询 ---------------- */
const STAGE_LABEL = {
  init: '初始化', collect: '采集来源', parse: '解析去重', tcp: 'TCP 筛选',
  probe: '延迟测试', deep: '深度探测', geo: '地理定位', save: '写入', done: '完成',
};

export async function pollRun() {
  clearTimeout(state.pollTimer);
  try {
    const st = await api('/run/status');
    state.schedule = st.schedule;
    renderSchedule(st.schedule);

    if (st.running) {
      state.running = true;
      state.stage = st.stage;
      state.progress = st.progress;
      state.log = (st.log || '').split('\n');
      renderRunState();
      state.pollTimer = setTimeout(pollRun, 1200);
    } else {
      if (state.running) {
        state.running = false;
        renderRunState();
        toast(st.stage === 'done' ? `本轮完成，可用 ${st.live} 个` : '运行结束',
          st.stage === 'done' ? 'ok' : 'info');
        refreshChrome();
        // 刷新用户正在看（或正要去看）的跑批相关页面；目标页不在列表内则不打扰
        const viewing = state.navTarget || state.page;
        if (['cockpit', 'nodes', 'vault', 'runs', 'monitor'].includes(viewing)) go(viewing);
      } else {
        renderRunState();
      }
      state.pollTimer = setTimeout(pollRun, 5000);
    }
  } catch {
    state.pollTimer = setTimeout(pollRun, 6000);
  }
}

function renderRunState() {
  const tape = $('#tape');
  const track = $('#tapeTrack');
  const chip = $('#liveChip');
  const txt = $('#liveTxt');
  const btnRun = $('#btnRun');

  if (state.running) {
    tape.classList.add('on');
    chip.classList.add('busy');
    chip.classList.remove('down');
    txt.textContent = `${STAGE_LABEL[state.stage] || state.stage} ${Math.round(state.progress * 100)}%`;
    btnRun.classList.add('running');
    btnRun.disabled = true;
    btnRun.querySelector('.run-txt').textContent = '运行中';
    const mr = document.getElementById('menuRun');
    if (mr) { mr.disabled = true; mr.style.opacity = '.5'; }
    renderTapeTrack();
  } else {
    tape.classList.remove('on');
    chip.classList.remove('busy');
    txt.textContent = '实时';
    btnRun.classList.remove('running');
    btnRun.disabled = false;
    btnRun.querySelector('.run-txt').textContent = '立即采集';
    const mr2 = document.getElementById('menuRun');
    if (mr2) { mr2.disabled = false; mr2.style.opacity = ''; }
    M.stopTape();
  }
}

let tapeBuilt = false;
function renderTapeTrack() {
  const track = $('#tapeTrack');
  if (!track) return;
  const last = state.log.slice(-1)[0] || '';
  const pct = Math.round(state.progress * 100);
  track.innerHTML = `
    <div class="tape-scan"></div>
    <div class="tape-msg">
      <span><b>${STAGE_LABEL[state.stage] || state.stage}</b></span>
      <span>进度 ${pct}%</span>
      <span>原始 ${state.progress > .2 ? (state.log.find(l => l.includes('原始记录')) || '').replace(/.*原始记录\s*/, '') : '…'}</span>
      <span class="c-dim">${esc(last.replace(/^\[[\d:]+\]\s*/, '').slice(0, 90))}</span>
    </div>`;
  if (!tapeBuilt) {
    M.startTape(track.querySelector('.tape-scan'));
    tapeBuilt = true;
  }
}

function renderSchedule(sc) {
  const led = $('#schedLed');
  const st = $('#schedState');
  const nx = $('#schedNext');
  if (!led) return;
  if (!sc) { led.className = 'led off'; st.textContent = '调度未知'; nx.textContent = '—'; return; }
  if (!sc.enabled) {
    led.className = 'led off';
    st.textContent = '自动调度已关';
    nx.textContent = '仅手动';
    return;
  }
  led.className = 'led on';
  st.textContent = `每 ${sc.interval} 分钟`;
  nx.textContent = state.running ? '正在运行' : `下次 ${until(sc.next_at)}`;
}

/* ---------------- 顶栏刷新 ---------------- */
async function refreshChrome() {
  try {
    const d = await api('/overview');
    state.overview = d;
    state.alerts = d.unread_alerts;
    $('#nav-nodes').textContent = d.alive;
    $('#nav-nodes').hidden = false;
    $('#nav-fav').textContent = d.favorite;
    $('#nav-fav').hidden = false;
    const al = $('#nav-alert');
    if (d.unread_alerts > 0) { al.textContent = d.unread_alerts; al.hidden = false; al.className = 'ni-badge hot'; }
    else al.hidden = true;
    $('#alertDot').hidden = d.unread_alerts === 0;
    renderSchedule(d.schedule);
    const chip = $('#liveChip');
    if (!state.running) {
      chip.classList.toggle('down', d.alive === 0);
      chip.classList.toggle('busy', false);
      $('#liveTxt').textContent = d.alive === 0 ? '无可用' : '实时';
    }
  } catch { }
  try {
    const s = await api('/stats');
    $('#footDb').textContent = `db ${(s.db_size / 1024 / 1024).toFixed(1)} MB · ${s.nodes} nodes`;
    $('#footStat').textContent = `checks ${s.checks} · alerts ${s.alerts}`;
  } catch { }
}

/* ---------------- 启动跑批 ---------------- */
async function doRun() {
  if (state.running) return;
  try {
    await api('/run', { method: 'POST' });
    toast('已启动采集，可在顶栏查看进度', 'info');
    state.running = true;
    state.stage = 'init';
    state.progress = 0;
    renderRunState();
    pollRun();
  } catch (e) {
    if (String(e.message).includes('已有任务')) {
      state.running = true;
      pollRun();
    } else toast(e.message, 'err');
  }
}

/* ---------------- 告警抽屉 ---------------- */
export async function openAlerts() {
  const d = await api('/alerts?limit=80');
  const body = el('div', { class: 'vstack' });
  if (!d.items.length) {
    body.innerHTML = `<div class="empty"><div class="e-ico">${icon('bell')}</div><h4>没有告警</h4><p>一切正常。规则会在节点水位、来源失败、收藏掉线时触发。</p></div>`;
  } else {
    const list = el('div', { class: 'timeline' });
    d.items.forEach(a => {
      const item = el('div', { class: `tl-item ${a.level === 'critical' ? 'crit' : a.level === 'warn' ? 'warn' : 'ok'}` });
      item.innerHTML = `
        <div class="tl-dot"></div>
        <div class="tl-main">
          <div class="tl-title">${esc(a.title)}</div>
          <div class="tl-meta">${fmtClock(a.ts)} · ${a.level} ${a.pushed ? '· 已推送' : ''} ${a.acked ? '· 已读' : ''}</div>
          ${a.detail ? `<div class="tl-detail">${esc(a.detail)}</div>` : ''}
        </div>`;
      list.appendChild(item);
    });
    body.appendChild(list);
  }

  const footer = el('div', { class: 'hstack', style: { width: '100%' } });
  footer.appendChild(btn('全部已读', {
    kind: 'ghost', small: true, onClick: async () => {
      await api('/alerts/ack', { method: 'POST', body: { all: true } });
      toast('已全部标记为已读');
      ref.close(); refreshChrome();
    }
  }));
  footer.appendChild(el('div', { class: 'spacer' }));
  footer.appendChild(btn('刷新', { kind: 'ghost', small: true, onClick: () => { ref.close(); openAlerts(); } }));

  const ref = openDrawer({
    title: `<div class="nd-name">告警中心</div>`,
    subtitle: `${d.unread} 条未读 · 共 ${d.items.length} 条`,
    body, footer, width: 'min(520px, 96vw)',
  });
}

/* ---------------- 命令面板 ---------------- */
let cmdItems = [], cmdSel = 0, cmdOpen = false;

const COMMANDS = [
  { id: 'go-cockpit', title: '前往驾驶舱', sub: '页面', ico: 'gauge', act: () => location.hash = '#/cockpit' },
  { id: 'go-nodes', title: '前往节点池', sub: '页面', ico: 'layers', act: () => location.hash = '#/nodes' },
  { id: 'go-vault', title: '前往收藏库', sub: '页面', ico: 'star', act: () => location.hash = '#/vault' },
  { id: 'go-monitor', title: '前往监控', sub: '页面', ico: 'wave', act: () => location.hash = '#/monitor' },
  { id: 'go-sources', title: '前往来源', sub: '页面', ico: 'download', act: () => location.hash = '#/sources' },
  { id: 'go-tokens', title: '前往订阅链接', sub: '页面', ico: 'link', act: () => location.hash = '#/tokens' },
  { id: 'go-runs', title: '前往运行记录', sub: '页面', ico: 'clock', act: () => location.hash = '#/runs' },
  { id: 'go-settings', title: '前往设置', sub: '页面', ico: 'settings', act: () => location.hash = '#/settings' },
  { id: 'run-now', title: '立即采集一轮', sub: '动作', ico: 'play', act: doRun },
  { id: 'alerts', title: '查看告警', sub: '动作', ico: 'bell', act: openAlerts },
  { id: 'export-clash', title: '导出 Clash 配置', sub: '动作', ico: 'download', act: () => window.open('/api/export?fmt=clash', '_blank') },
  { id: 'export-b64', title: '导出 Base64 订阅', sub: '动作', ico: 'download', act: () => window.open('/api/export?fmt=base64', '_blank') },
];

function openCmd() {
  cmdOpen = true;
  cmdItems = COMMANDS.slice();
  cmdSel = 0;
  const root = $('#cmdRoot');
  root.hidden = false;
  requestAnimationFrame(() => root.classList.add('in'));
  const inp = $('#cmdInput');
  inp.value = '';
  renderCmd('');
  setTimeout(() => inp.focus(), 60);
}

function closeCmd() {
  cmdOpen = false;
  const root = $('#cmdRoot');
  root.classList.remove('in');
  setTimeout(() => { root.hidden = true; }, 220);
}

let cmdSearchTimer = null;
function renderCmd(q) {
  const list = $('#cmdList');
  const ql = q.trim().toLowerCase();
  const shown = [];
  if (!ql) {
    shown.push({ group: '命令' });
    COMMANDS.forEach(c => shown.push(c));
  } else {
    const cmds = COMMANDS.filter(c => c.title.toLowerCase().includes(ql) || c.sub.includes(ql));
    if (cmds.length) {
      shown.push({ group: '命令' });
      cmds.forEach(c => shown.push(c));
    }
    // 异步搜节点
    clearTimeout(cmdSearchTimer);
    cmdSearchTimer = setTimeout(async () => {
      try {
        const d = await api(`/nodes?q=${encodeURIComponent(q)}&only=all&limit=6&sort=score`);
        if (d.items.length && cmdOpen) {
          const cur = [];
          cur.push({ group: '节点' });
          d.items.forEach(n => cur.push({
            id: 'node-' + n.fp, title: n.name, sub: `${n.cc || 'XX'} · ${n.type} · ${n.delay}ms · ${Math.round(n.score)}分`,
            ico: 'layers', node: n, act: () => nodeDetail.open(n.fp),
          }));
          renderCmdList([...shown.filter(x => x.group !== '节点'), ...cur]);
        }
      } catch { }
    }, 240);
  }
  renderCmdList(shown);
}

function renderCmdList(items) {
  cmdItems = items.filter(x => !x.group);
  cmdSel = Math.min(cmdSel, Math.max(0, cmdItems.length - 1));
  const list = $('#cmdList');
  list.innerHTML = '';
  let idx = 0;
  items.forEach(it => {
    if (it.group) {
      list.appendChild(el('div', { class: 'cmd-group-label' }, it.group));
      return;
    }
    const i = idx++;
    const n = el('div', { class: `cmd-item ${i === cmdSel ? 'sel' : ''}` });
    n.innerHTML = `
      <span class="ci-ico">${icon(it.ico || 'chevron')}</span>
      <div class="ci-main">
        <div class="ci-title">${esc(it.title)}</div>
        ${it.sub ? `<div class="ci-sub">${esc(it.sub)}</div>` : ''}
      </div>`;
    n.onclick = () => { closeCmd(); it.act(); };
    n.onmouseenter = () => { cmdSel = i; $$('.cmd-item', list).forEach((x, k) => x.classList.toggle('sel', k === i)); };
    list.appendChild(n);
  });
  $('#cmdCount').textContent = `${cmdItems.length} 项`;
  const sel = $('#cmdList .cmd-item.sel');
  if (sel) sel.scrollIntoView({ block: 'nearest' });
}

function runSel() {
  const it = cmdItems[cmdSel];
  if (!it) return;
  closeCmd();
  it.act();
}

/* ---------------- 绑定 ---------------- */
function bindShell() {
  $('#nav').addEventListener('click', e => {
    const a = e.target.closest('.nav-item');
    if (!a) return;
    e.preventDefault();
    const t = a.dataset.page;
    // hash 已是目标值时不会再触发 hashchange：
    // 在途或已在该页 → 忽略；上次渲染失败/状态不一致 → 重试自愈
    if (location.hash === '#/' + t) {
      if ((state.navInFlight && state.navTarget === t) || state.page === t) { /* noop */ }
      else go(t);
    } else {
      location.hash = '#/' + t;
    }
    if (window.innerWidth <= 860) $('#app').classList.remove('rail-open');
  });

  $('#btnRun').onclick = doRun;
  $('#menuRun').onclick = doRun;
  $('#alertBtn').onclick = openAlerts;
  $('#cmdBtn').onclick = openCmd;
  $('#menuBtn').onclick = () => $('#app').classList.toggle('rail-open');

  $('#railToggle').onclick = () => {
    const app = $('#app');
    app.classList.toggle('rail-mini');
    localStorage.setItem('rail-mini', app.classList.contains('rail-mini') ? '1' : '0');
  };
  if (localStorage.getItem('rail-mini') === '1') $('#app').classList.add('rail-mini');

  // 命令面板
  $('#cmdRoot').addEventListener('click', e => {
    if (e.target.closest('[data-cmd-close]')) closeCmd();
  });
  $('#cmdInput').addEventListener('input', e => renderCmd(e.target.value));
  document.addEventListener('keydown', e => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      cmdOpen ? closeCmd() : openCmd();
      return;
    }
    if (!cmdOpen) {
      if (e.key === 'Escape') { closeDrawer(); return; }
      return;
    }
    if (e.key === 'Escape') { e.preventDefault(); closeCmd(); }
    else if (e.key === 'ArrowDown') {
      e.preventDefault(); cmdSel = Math.min(cmdSel + 1, cmdItems.length - 1);
      $$('.cmd-item', $('#cmdList')).forEach((x, k) => x.classList.toggle('sel', k === cmdSel));
      const s = $('#cmdList .cmd-item.sel'); s && s.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'ArrowUp') {
      e.preventDefault(); cmdSel = Math.max(cmdSel - 1, 0);
      $$('.cmd-item', $('#cmdList')).forEach((x, k) => x.classList.toggle('sel', k === cmdSel));
      const s = $('#cmdList .cmd-item.sel'); s && s.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      e.preventDefault(); runSel();
    }
  });

  // 时钟
  const tick = () => {
    const now = new Date();
    $('#clock').textContent = now.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
  };
  tick(); setInterval(tick, 20000);

  // 指针光斑
  M.cursorGlow($('#cursorGlow'));

  // brand 描边
  if (window.gsap && !M.REDUCED) {
    const mark = $('.mark-line');
    if (mark) gsap.from(mark, { drawSVG: '0%', duration: 1.4, ease: 'power3.inOut', delay: .2 });
    gsap.from('.brand-txt b', { y: 6, autoAlpha: 0, duration: .6, delay: .5 });
  }

  window.addEventListener('hashchange', onHashChange);
}

/* ---------------- 初始化 ---------------- */
export async function boot() {
  // 任何未捕获错误都弹 toast，杜绝「点了没反应」式的静默失败
  window.addEventListener('error', e => {
    console.error(e.error || e.message);
    import('./core.js').then(({ toast }) => toast('出错了：' + (e.message || '未知错误'), 'err'));
  });
  window.addEventListener('unhandledrejection', e => {
    console.error(e.reason);
    import('./core.js').then(({ toast }) => toast('操作失败：' + (e.reason?.message || e.reason || '未知错误'), 'err'));
  });
  bindShell();
  const { page } = parseHash();
  const qs0 = new URLSearchParams(location.search);

  // ?tab= 要在首次渲染前设置，否则 panel 已经画完
  if (qs0.get('tab')) {
    try {
      const m = await import('./pages/settings.js');
      m.setTab(qs0.get('tab'));
    } catch { }
  }

  state.page = '';
  await go(page);
  await refreshChrome();
  pollRun();
  setInterval(refreshChrome, 30000);

  const openFp = qs0.get('open');
  if (openFp) {
    try {
      const m = await import('./pages/node-detail.js');
      await m.default.open(openFp);
    } catch (e) {
      console.error(e);
      import('./core.js').then(({ toast }) => toast('打开节点详情失败：' + e.message, 'err'));
    }
  }
}

// 供其他页面调用
export { refreshChrome, doRun, state as appState };
