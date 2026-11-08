// ============ 收藏库：稳定资产列表 ============
import { FAV_LABEL, api, el, flagImg, fmtAgo, fmtTime, targetIcon } from '../core.js';
import { toast } from '../ui.js';
import { openExport } from '../export.js';
import { enter } from '../motion.js';
import { onTick } from '../shell.js';

export const title = '收藏库';
export const fill = true;   // 整页铺满，列表自适应高度

export async function render(host, ctx) {
  await refresh(host);
  enter(host);
  const off = onTick(() => refresh(host));
  ctx.cleanup.push(off);
}

async function refresh(wrap) {
  let nodesData, cfg, targetsData;
  try {
    [nodesData, cfg, targetsData] = await Promise.all([
      api('/api/nodes?fav=1&sort=best&dir=asc'),
      api('/api/settings').catch(() => ({})),
      api('/api/targets').catch(() => ({ targets: [] })),
    ]);
  } catch (e) {
    wrap.innerHTML = '';
    wrap.append(el('div', { class: 'empty' },
      el('div', { class: 'e-title' }, '加载失败'),
      el('div', { class: 'e-hint' }, e.message)));
    return;
  }

  const nodes = (nodesData.nodes || []).filter(n => n.fav_status !== 'banned');
  const targets = (targetsData.targets || []).filter(t => t.enabled);
  const inN = cfg.fav_in_rounds || 3;
  const outN = Math.max(1, cfg.fav_out_rounds || 3);
  const risky = nodes.filter(n => n.fail_streak > 0);
  const locked = nodes.filter(n => n.fav_status === 'locked').length;

  const lats = nodes.map(n => n.best_latency).filter(v => v && v > 0);
  const avgLat = lats.length ? Math.round(lats.reduce((a, b) => a + b, 0) / lats.length) : 0;

  // 保留搜索与排序，轮询刷新后不清空用户输入
  const prevQ = (wrap.querySelector('.vl-search') || {}).value || '';
  const prevSort = wrap.dataset.sort || 'health';

  wrap.innerHTML = '';
  wrap.dataset.sort = prevSort;

  /* ---------------- 概况条 ---------------- */
  // 风险信息不再单占一行横条，直接并入「风险节点」这一段：
  // 点它即跳转并高亮首个风险行，省下 60px 垂直空间给列表。
  const riskStat = el('div', {
    class: 'vl-stat' + (risky.length ? ' warn clickable' : ''),
    title: risky.length ? '点击定位首个风险节点' : '',
    onclick: () => {
      if (!risky.length) return;
      // 若风险节点不在当前页，先翻到它所在的页
      const sorted = riskTargetIndex();
      if (sorted != null) {
        const p = Math.floor(sorted / pageSize) + 1;
        if (p !== page) { page = p; paint(); }
      }
      requestAnimationFrame(() => {
        const first = wrap.querySelector('.vl-row.risk');
        if (first) {
          first.classList.add('flash');
          first.scrollIntoView({ behavior: 'smooth', block: 'center' });
          setTimeout(() => first.classList.remove('flash'), 1600);
        }
      });
    },
  },
    el('span', { class: 'vl-sk' }, '风险节点'),
    el('span', { class: 'vl-sv num' }, String(risky.length)),
    el('span', { class: 'vl-ss' }, risky.length
      ? '连败中 · 再 ' + outN + ' 轮移出'
      : '全部健康'));

  wrap.append(el('div', { class: 'vl-stats anim-in' },
    el('div', { class: 'vl-stat' },
      el('span', { class: 'vl-sk' }, '收藏节点'),
      el('span', { class: 'vl-sv num' }, String(nodes.length)),
      el('span', { class: 'vl-ss' }, '锁定 ' + locked)),
    riskStat,
    el('div', { class: 'vl-stat' },
      el('span', { class: 'vl-sk' }, '平均延迟'),
      el('span', { class: 'vl-sv num' }, avgLat ? String(avgLat) : '—',
        el('span', { class: 'vl-su' }, avgLat ? 'ms' : '')),
      el('span', { class: 'vl-ss' }, '最佳节点均值')),
    el('div', { class: 'vl-stat' },
      el('span', { class: 'vl-sk' }, '目标站点'),
      el('span', { class: 'vl-sv num' }, String(targets.length)),
      el('span', { class: 'vl-ss' }, '启用中'))));

  // 风险节点在「当前排序 + 搜索」结果里的下标，用于跨页定位
  function riskTargetIndex() {
    let list = nodes.slice();
    if (query) {
      list = list.filter(n =>
        (n.name || '').toLowerCase().includes(query) ||
        (n.cc || '').toLowerCase().includes(query) ||
        (n.type || '').toLowerCase().includes(query));
    }
    const health = (n) => (n.pass_streak || 0) * 2 - (n.fail_streak || 0) * 3;
    if (curSort === 'health') list.sort((a, b) => health(b) - health(a));
    else if (curSort === 'streak') list.sort((a, b) => (b.pass_streak || 0) - (a.pass_streak || 0));
    else if (curSort === 'since') list.sort((a, b) => (b.fav_since || 0) - (a.fav_since || 0));
    else list.sort((a, b) => (a.best_latency || 9e9) - (b.best_latency || 9e9));
    return list.findIndex(n => n.fail_streak > 0);
  }

  /* ---------------- 工具栏 ---------------- */
  const segWrap = el('div', { class: 'seg' });
  const SORTS = [
    ['health', '健康度'], ['best', '延迟'], ['streak', '连胜'], ['since', '入库时间'],
  ];
  let curSort = prevSort;
  let page = 1;
  let pageSize = 12;

  // 按可视高度算每页条数：1920×1080 下让表格刚好铺满，不留大段空白
  function calcPageSize() {
    const ROW = 46;          // 行高
    const HEAD = 40;         // 表头
    const FOOT = 56;         // 翻页条
    const avail = window.innerHeight;
    const pageTop = 116;     // 顶栏以下
    const statsH = 50, gaps = 24, toolbarH = 42;
    const bodyRoom = avail - pageTop - statsH - gaps - toolbarH - HEAD - FOOT - 20;
    return Math.max(5, Math.floor(bodyRoom / ROW));
  }

  SORTS.forEach(([k, label]) => {
    segWrap.append(el('button', {
      class: k === curSort ? 'on' : '',
      onclick: (e) => {
        curSort = k;
        wrap.dataset.sort = k;
        segWrap.querySelectorAll('button').forEach(b =>
          b.classList.toggle('on', b.textContent === label));
        paint();
      },
    }, label));
  });

  let query = prevQ.trim().toLowerCase();
  const search = el('input', {
    class: 'input vl-search',
    placeholder: '搜索节点名 / 国家 / 协议…',
    value: prevQ,
  });
  search.addEventListener('input', () => {
    query = search.value.trim().toLowerCase();
    paint();
  });

  const countEl = el('span', { class: 'vl-count' }, nodes.length + ' 个');
  wrap.append(el('div', { class: 'vl-toolbar anim-in' },
    el('div', { class: 'vl-toolbar-l' },
      el('h3', {}, '全部收藏'), countEl),
    el('span', { class: 'spacer' }),
    search, segWrap,
    el('button', {
      class: 'btn sm primary', title: '把收藏库导出成文件，别人拿去就能导入',
      onclick: () => openExport({
        scopes: [
          { key: 'vault', label: '全部收藏', desc: '自动收藏 + 手动锁定' },
          { key: 'alive', label: '全部存活', desc: '本轮实测能连通的所有节点' },
        ],
      }),
    }, '导出'),
    el('button', {
      class: 'btn sm', title: '对当前收藏节点做下载测速（约 2MB/节点）',
      onclick: async (e) => {
        const b = e.target.closest('button');
        b.disabled = true;
        const txt = b.textContent;
        b.textContent = '测速中…';
        try {
          const r = await api('/api/speed/test', { method: 'POST', body: { only_fav: true, size_mb: 2, limit: 40 } });
          toast(r.msg, 'ok');
          setTimeout(() => refresh(wrap), 600);
        } catch (err) {
          toast(err.message, 'err');
        } finally {
          b.disabled = false;
          b.textContent = txt;
        }
      },
    }, '测速')));

  /* ---------------- 列表 ---------------- */
  const card = el('div', { class: 'vl-card anim-in' });
  const head = el('div', { class: 'vl-head' },
    el('span', { class: 'vl-c-name' }, '节点'),
    el('span', { class: 'vl-c-type' }, '协议'),
    ...targets.map(t => el('span', { class: 'vl-c-tgt' },
      targetIcon(t.url, 14), el('span', { class: 'trunc' }, t.name))),
    el('span', { class: 'vl-c-conn' }, '连通'),
    el('span', { class: 'vl-c-streak' }, '连胜'),
    el('span', { class: 'vl-c-speed' }, '速度'),
    el('span', { class: 'vl-c-time' }, '入库'),
    el('span', { class: 'vl-c-acts' }, '操作'));
  const body = el('div', { class: 'vl-body' });
  const foot = el('div', { class: 'vl-foot' });
  card.append(head, body, foot);
  wrap.append(card);

  // 目标数会变（用户随时能加目标），列模板必须跟着变。
  // 直接在容器上算好完整模板，靠继承传给表头与每一行，
  // 比在 CSS 里写 var(--x, repeat(4,...)) 可靠——后者一旦
  // 变量没命中就会固定成 4 列，多一个目标就整体错位。
  const tgtN = Math.max(targets.length, 1);
  // 目标多时按比例收窄：<=5 用 96px，6-8 用 84px，9+ 用 72px。
  // 名称列必须保底 200px，否则 8 个目标以上会被压成一条缝。
  const tgtW = tgtN <= 5 ? 96 : tgtN <= 8 ? 84 : 72;
  const tpl = [
    'minmax(200px, 1fr)',        // 节点（保底 200px）
    '84px',                      // 协议
    `repeat(${tgtN}, ${tgtW}px)`, // N 个目标
    '62px',                      // 连通
    '62px',                      // 连胜
    '84px',                      // 速度
    '84px',                      // 入库
    '176px',                     // 操作
  ].join(' ');
  // 总宽超出容器时让表格横向滚动，而不是把列压扁
  const fixed = 84 + 62 + 62 + 84 + 84 + 176;
  const needW = 200 + fixed + tgtN * tgtW;
  card.style.overflowX = 'auto';
  const tplMinW = needW + 'px';
  head.style.minWidth = tplMinW;
  // 直接写内联样式：表头与每一行都用同一份模板。
  // 不用 CSS 变量是因为一旦 var() 未命中，grid 会回退到默认列数，
  // 多一个目标就整体换行错位——这里宁可显式赋值。
  head.style.gridTemplateColumns = tpl;
  card.__tpl = tpl;

  function paint() {
    let list = nodes.slice();
    if (query) {
      list = list.filter(n =>
        (n.name || '').toLowerCase().includes(query) ||
        (n.cc || '').toLowerCase().includes(query) ||
        (n.type || '').toLowerCase().includes(query));
    }
    const health = (n) => (n.pass_streak || 0) * 2 - (n.fail_streak || 0) * 3;
    if (curSort === 'health') list.sort((a, b) => health(b) - health(a));
    else if (curSort === 'streak') list.sort((a, b) => (b.pass_streak || 0) - (a.pass_streak || 0));
    else if (curSort === 'since') list.sort((a, b) => (b.fav_since || 0) - (a.fav_since || 0));
    else list.sort((a, b) => (a.best_latency || 9e9) - (b.best_latency || 9e9));

    countEl.textContent = list.length + ' 个' + (query ? ' / 共 ' + nodes.length : '');
    body.innerHTML = '';
    foot.innerHTML = '';

    if (!list.length) {
      body.append(el('div', { class: 'empty' },
        el('div', { class: 'e-icon' }, '◇'),
        el('div', { class: 'e-title' }, nodes.length ? '没有匹配的节点' : '收藏库还是空的'),
        el('div', { class: 'e-hint' }, nodes.length
          ? '试试更换关键词，或切回「健康度」排序'
          : '节点连续 ' + inN + ' 轮全部目标连通后会自动进入收藏')));
      return;
    }

    // 分页：页大小按可视高度动态算，保证一屏刚好铺满不留大片空白
    const total = list.length;
    const pages = Math.max(1, Math.ceil(total / pageSize));
    if (page > pages) page = pages;
    const start = (page - 1) * pageSize;
    const slice = list.slice(start, start + pageSize);

    const frag = document.createDocumentFragment();
    for (const n of slice) frag.append(row(n, targets, outN, tpl, tplMinW));
    body.append(frag);

    // 底部翻页条
    foot.append(
      el('span', { class: 'vl-foot-info' },
        '第 ' + (start + 1) + '–' + (start + slice.length) + ' 条，共 ' + total + ' 条'),
      el('span', { class: 'spacer' }),
      el('button', {
        class: 'btn sm', disabled: page <= 1,
        onclick: () => { page = Math.max(1, page - 1); paint(); },
      }, '上一页'),
      el('span', { class: 'vl-page' }, page + ' / ' + pages),
      el('button', {
        class: 'btn sm', disabled: page >= pages,
        onclick: () => { page = Math.min(pages, page + 1); paint(); },
      }, '下一页'));
  }

  // 首屏前先按可用高度估算每页条数
  pageSize = calcPageSize();
  paint();

  // 视口变化时重算每页条数并回到第 1 页
  const onResize = () => {
    const next = calcPageSize();
    if (next !== pageSize) { pageSize = next; page = 1; paint(); }
  };
  window.addEventListener('resize', onResize);
  // 页面切换时移除监听，避免堆积
  if (typeof onTick === 'function') { /* 轮询不动分页 */ }
  const cleanupResize = () => window.removeEventListener('resize', onResize);
  if (wrap._cleanup) wrap._cleanup.push(cleanupResize);
  else wrap._cleanup = [cleanupResize];
}

/* ---------------- 列表行 ---------------- */
function row(n, targets, outN, tpl, tplMinW) {
  const pt = n.per_target || {};
  const risky = n.fail_streak > 0;

  const ccBox = el('span', { class: 'vl-cc' });
  const fi = flagImg(n.cc);
  if (fi) { ccBox.append(fi, el('span', {}, (n.cc || '').toUpperCase())); }
  else { ccBox.append(el('span', { class: 'faint' }, '—')); }

  const okCount = targets.filter(t => pt[t.id] && pt[t.id].ok).length;

  const latCells = targets.map(t => {
    const v = pt[t.id];
    if (!v) return el('span', { class: 'vl-lat na', title: t.name + ' · 未测' }, '·');
    if (!v.ok) return el('span', { class: 'vl-lat fail', title: t.name + ' · ' + (v.err || '不可用') }, '✕');
    const cls = v.ms > 800 ? 'slow' : 'ok';
    return el('span', { class: 'vl-lat ' + cls, title: t.name + ' · ' + v.ms + 'ms' }, String(v.ms));
  });

  const nameCell = el('span', { class: 'vl-c-name' },
    ccBox,
    el('span', { class: 'vl-name trunc', title: n.name }, n.name),
    el('span', { class: 'vl-badge ' + (n.fav_status === 'locked' ? 'lock' : 'ok') },
      FAV_LABEL[n.fav_status] || ''));

  const cells = [
    nameCell,
    el('span', { class: 'vl-c-type' }, el('span', { class: 'vl-type' }, n.type)),
    ...latCells,
    el('span', { class: 'vl-c-conn' },
      el('b', { class: okCount === targets.length ? 'all' : '' }, okCount + '/' + targets.length)),
    el('span', { class: 'vl-c-streak' },
      risky
        ? el('b', { class: 'bad', title: '再 ' + Math.max(0, outN - n.fail_streak) + ' 轮移出' }, '-' + n.fail_streak)
        : el('b', {}, '+' + (n.pass_streak || 0))),
    el('span', { class: 'vl-c-speed' },
      n.speed_kbps
        ? el('b', { class: n.speed_kbps >= 3000 ? 'fast' : n.speed_kbps >= 800 ? 'mid' : 'slow',
                    title: '最近测速 ' + n.speed_kbps + ' kbps' },
            n.speed_kbps >= 1000 ? (n.speed_kbps / 1000).toFixed(1) + 'M' : n.speed_kbps + 'K')
        : el('span', { class: 'faint' }, '—')),
    el('span', { class: 'vl-c-time', title: fmtTime(n.fav_since || n.last_alive_at) },
      fmtAgo(n.last_alive_at || n.fav_since)),
    el('span', { class: 'vl-c-acts' },
      el('button', {
        class: 'btn sm',
        onclick: async () => {
          const r = await api('/api/nodes/retest', { method: 'POST', body: { ids: [n.id] } });
          toast(r.ok ? '已触发重测' : (r.msg || '失败'), r.ok ? 'ok' : 'warn');
        },
      }, '重测'),
      n.fav_status === 'locked'
        ? el('button', { class: 'btn sm', onclick: () => fav(n.id, 'unlock') }, '解锁')
        : el('button', { class: 'btn sm', onclick: () => fav(n.id, 'lock') }, '锁定'),
      el('button', { class: 'btn sm danger', onclick: () => fav(n.id, 'ban') }, '踢出')),
  ];

  const rowEl = el('div', { class: 'vl-row' + (risky ? ' risk' : '') }, ...cells);
  if (tpl) {
    rowEl.style.gridTemplateColumns = tpl;
    if (tplMinW) rowEl.style.minWidth = tplMinW;
  }
  return rowEl;
}

async function fav(id, action) {
  try {
    const r = await api('/api/nodes/' + id + '/fav', { method: 'POST', body: { action } });
    toast(r.msg, 'ok');
  } catch (e) { toast(e.message, 'err'); }
}
