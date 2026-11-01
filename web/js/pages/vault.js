// ============ 收藏库：稳定资产列表 ============
import { FAV_LABEL, api, el, flagImg, fmtAgo, fmtTime, targetIcon } from '../core.js';
import { toast } from '../ui.js';
import { enter } from '../motion.js';
import { onTick } from '../shell.js';

export const title = '收藏库';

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
  wrap.append(el('div', { class: 'vl-stats anim-in' },
    el('div', { class: 'vl-stat' },
      el('span', { class: 'vl-sk' }, '收藏节点'),
      el('span', { class: 'vl-sv num' }, String(nodes.length)),
      el('span', { class: 'vl-ss' }, '锁定 ' + locked)),
    el('div', { class: 'vl-stat' + (risky.length ? ' warn' : '') },
      el('span', { class: 'vl-sk' }, '风险节点'),
      el('span', { class: 'vl-sv num' }, String(risky.length)),
      el('span', { class: 'vl-ss' }, risky.length ? '连败中' : '全部健康')),
    el('div', { class: 'vl-stat' },
      el('span', { class: 'vl-sk' }, '平均延迟'),
      el('span', { class: 'vl-sv num' }, avgLat ? String(avgLat) : '—',
        el('span', { class: 'vl-su' }, avgLat ? 'ms' : '')),
      el('span', { class: 'vl-ss' }, '最佳节点均值')),
    el('div', { class: 'vl-stat' },
      el('span', { class: 'vl-sk' }, '目标站点'),
      el('span', { class: 'vl-sv num' }, String(targets.length)),
      el('span', { class: 'vl-ss' }, '启用中'))));

  /* ---------------- 风险提示 ---------------- */
  if (risky.length) {
    wrap.append(el('div', { class: 'vl-risk anim-in' },
      el('span', { class: 'vl-risk-dot' }),
      el('span', { class: 'vl-risk-tx' },
        el('b', {}, risky.length + ' 个节点在连败'),
        el('span', {}, '再连续失败 ' + outN + ' 轮将被移出收藏')),
      el('span', { class: 'spacer' }),
      el('button', {
        class: 'btn sm',
        onclick: () => {
          const first = wrap.querySelector('.vl-row.risk');
          if (first) first.scrollIntoView({ behavior: 'smooth', block: 'center' });
        },
      }, '定位首个风险节点')));
  }

  /* ---------------- 工具栏 ---------------- */
  const segWrap = el('div', { class: 'seg' });
  const SORTS = [
    ['health', '健康度'], ['best', '延迟'], ['streak', '连胜'], ['since', '入库时间'],
  ];
  let curSort = prevSort;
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
    search, segWrap));

  /* ---------------- 列表 ---------------- */
  const card = el('div', { class: 'vl-card anim-in' });
  const head = el('div', { class: 'vl-head' },
    el('span', { class: 'vl-c-name' }, '节点'),
    el('span', { class: 'vl-c-type' }, '协议'),
    ...targets.map(t => el('span', { class: 'vl-c-tgt' },
      targetIcon(t.url, 14), el('span', { class: 'trunc' }, t.name))),
    el('span', { class: 'vl-c-conn' }, '连通'),
    el('span', { class: 'vl-c-streak' }, '连胜'),
    el('span', { class: 'vl-c-time' }, '入库'),
    el('span', { class: 'vl-c-acts' }, '操作'));
  const body = el('div', { class: 'vl-body' });
  card.append(head, body);
  wrap.append(card);

  // 列宽变量：目标数变化时同步表头与行
  card.style.setProperty('--tgt-cols', 'repeat(' + Math.max(targets.length, 1) + ', 108px)');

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

    if (!list.length) {
      body.append(el('div', { class: 'empty' },
        el('div', { class: 'e-icon' }, '◇'),
        el('div', { class: 'e-title' }, nodes.length ? '没有匹配的节点' : '收藏库还是空的'),
        el('div', { class: 'e-hint' }, nodes.length
          ? '试试更换关键词，或切回「健康度」排序'
          : '节点连续 ' + inN + ' 轮全部目标连通后会自动进入收藏')));
      return;
    }
    const frag = document.createDocumentFragment();
    for (const n of list) frag.append(row(n, targets, outN));
    body.append(frag);
  }
  paint();
}

/* ---------------- 列表行 ---------------- */
function row(n, targets, outN) {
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
    el('span', { class: 'vl-c-time', title: fmtTime(n.fav_since || n.last_alive_at) },
      fmtAgo(n.last_alive_at || n.fav_since)),
    el('span', { class: 'vl-c-acts' },
      el('button', {
        class: 'btn sm', title: '重测延迟', 'aria-label': '重测',
        html: "<svg viewBox=\"0 0 24 24\" width=\"14\" height=\"14\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M21 12a9 9 0 1 1-2.6-6.4\"/><path d=\"M21 3v6h-6\"/></svg>",
        onclick: async () => {
          const r = await api('/api/nodes/retest', { method: 'POST', body: { ids: [n.id] } });
          toast(r.ok ? '已触发重测' : (r.msg || '失败'), r.ok ? 'ok' : 'warn');
        },
      }),
      n.fav_status === 'locked'
        ? el('button', { class: 'btn sm', title: '解除锁定', 'aria-label': '解锁', html: "<svg viewBox=\"0 0 24 24\" width=\"14\" height=\"14\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><rect x=\"4\" y=\"11\" width=\"16\" height=\"10\" rx=\"2\"/><path d=\"M8 11V7a4 4 0 0 1 7.5-2\"/></svg>", onclick: () => fav(n.id, 'unlock') })
        : el('button', { class: 'btn sm', title: '锁定，不自动移出', 'aria-label': '锁定', html: "<svg viewBox=\"0 0 24 24\" width=\"14\" height=\"14\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><rect x=\"4\" y=\"11\" width=\"16\" height=\"10\" rx=\"2\"/><path d=\"M8 11V7a4 4 0 0 1 8 0v4\"/></svg>", onclick: () => fav(n.id, 'lock') }),
      el('button', { class: 'btn sm danger', title: '踢出收藏', 'aria-label': '踢出', html: "<svg viewBox=\"0 0 24 24\" width=\"14\" height=\"14\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><circle cx=\"12\" cy=\"12\" r=\"9\"/><path d=\"M5.6 5.6l12.8 12.8\"/></svg>", onclick: () => fav(n.id, 'ban') })),
  ];

  return el('div', { class: 'vl-row' + (risky ? ' risk' : '') }, ...cells);
}

async function fav(id, action) {
  try {
    const r = await api('/api/nodes/' + id + '/fav', { method: 'POST', body: { action } });
    toast(r.msg, 'ok');
  } catch (e) { toast(e.message, 'err'); }
}
