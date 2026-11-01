// ============ 收藏库：稳定资产台账 ============
import { FAV_LABEL, api, el, flagImg, fmtAgo, fmtTime, latBadge, targetIcon } from '../core.js';
import { toast } from '../ui.js';
import { enter } from '../motion.js';
import { onTick } from '../shell.js';

export const title = '收藏库';

// 目标图标只在有 4 个以内时横向排（当前项目就是 4 个），
// 超过这个数量横向排会挤，退回纵向列表。
const HORIZ_MAX = 5;

export async function render(host, ctx) {
  await refresh(host);
  enter(host);
  const off = onTick(() => refresh(host));
  ctx.cleanup.push(off);
  ctx.__vaultFail = 0;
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
  const horiz = targets.length > 0 && targets.length <= HORIZ_MAX;

  // 平均最佳延迟：衡量整库质量
  const lats = nodes.map(n => n.best_latency).filter(v => v && v > 0);
  const avgLat = lats.length ? Math.round(lats.reduce((a, b) => a + b, 0) / lats.length) : 0;

  // 保留搜索词与排序：轮询刷新后不清空用户输入
  const prevQ = (wrap.querySelector('.vx-search') || {}).value || '';
  const prevSort = wrap.dataset.sort || 'health';

  wrap.innerHTML = '';
  wrap.dataset.sort = prevSort;

  /* ---------------- 顶部概况 ---------------- */
  wrap.append(el('div', { class: 'vx-hero anim-in' },
    stat('收藏节点', nodes.length, '手动锁定 ' + locked),
    stat('风险节点', risky.length, risky.length ? '连续失败将被移出' : '全部健康', risky.length > 0),
    stat('平均延迟', avgLat || '—', avgLat ? '全库最佳节点均值' : '暂无数据', false, 'ms'),
    stat('目标站点', targets.length, '启用中的探测目标')),
  );

  /* ---------------- 风险提示 ---------------- */
  if (risky.length) {
    wrap.append(el('div', { class: 'vx-risk anim-in' },
      el('span', { class: 'vx-risk-dot' }),
      el('span', { class: 'vx-risk-tx' },
        el('b', {}, risky.length + ' 个节点在连败'),
        el('span', {}, '再连续失败 ' + outN + ' 轮将被移出收藏')),
      el('span', { class: 'spacer' }),
      el('button', {
        class: 'btn sm',
        onclick: () => {
          const first = wrap.querySelector('.vx-card.risk');
          if (first) first.scrollIntoView({ behavior: 'smooth', block: 'center' });
        },
      }, '定位首个风险节点')));
  }

  /* ---------------- 工具栏 ---------------- */
  const segWrap = el('div', { class: 'seg' });
  const SORTS = [
    ['health', '健康度'],
    ['best', '延迟'],
    ['streak', '连胜'],
    ['since', '入库时间'],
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
    class: 'input vx-search',
    placeholder: '搜索节点名 / 国家 / 协议…',
    value: prevQ,
  });
  search.addEventListener('input', () => {
    query = search.value.trim().toLowerCase();
    paint();
  });

  const countEl = el('span', { class: 'vx-count' }, nodes.length + ' 个');
  wrap.append(el('div', { class: 'vx-bar anim-in' },
    el('div', { class: 'vx-bar-l' },
      el('h3', {}, '全部收藏'), countEl),
    el('span', { class: 'spacer' }),
    search, segWrap));

  /* ---------------- 卡片网格 ---------------- */
  const grid = el('div', { class: 'vx-grid' + (horiz ? ' horiz' : '') });
  wrap.append(grid);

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
    grid.innerHTML = '';

    if (!list.length) {
      grid.append(el('div', { class: 'empty', style: { gridColumn: '1 / -1' } },
        el('div', { class: 'e-icon' }, '◇'),
        el('div', { class: 'e-title' }, nodes.length ? '没有匹配的节点' : '收藏库还是空的'),
        el('div', { class: 'e-hint' }, nodes.length
          ? '试试更换关键词，或切回「健康度」排序'
          : '节点连续 ' + inN + ' 轮全部目标连通后会自动进入收藏')));
      return;
    }
    const frag = document.createDocumentFragment();
    for (const n of list) frag.append(card(n, targets, outN, horiz));
    grid.append(frag);
  }
  paint();
}

/* ---------------- 概况卡 ---------------- */
function stat(lab, val, sub, warn, unit) {
  return el('div', { class: 'vx-stat' + (warn ? ' warn' : '') },
    el('div', { class: 'vx-stat-lab' }, lab),
    el('div', { class: 'vx-stat-val num' },
      String(val), unit ? el('span', { class: 'vx-unit' }, unit) : null),
    el('div', { class: 'vx-stat-sub' }, sub));
}

/* ---------------- 节点卡 ---------------- */
function card(n, targets, outN, horiz) {
  const pt = n.per_target || {};
  const risky = n.fail_streak > 0;

  // 国旗 + 国家代码
  const ccBox = el('span', { class: 'vx-cc' });
  const fi = flagImg(n.cc);
  if (fi) { ccBox.append(fi, el('span', {}, (n.cc || '').toUpperCase())); }
  else { ccBox.append(el('span', { class: 'faint' }, '—')); }

  // 目标延迟：横向排成一行药丸
  const pills = el('div', { class: 'vx-pills' });
  targets.forEach(t => {
    const v = pt[t.id];
    const cls = !v ? 'na' : (v.ok ? (v.ms > 800 ? 'slow' : 'ok') : 'fail');
    const txt = !v ? '·' : (v.ok ? String(v.ms) : '✕');
    pills.append(el('span', {
      class: 'vx-pill ' + cls,
      title: t.name + (v ? (v.ok ? ' · ' + v.ms + 'ms' : ' · ' + (v.err || '不可用')) : ' · 未测'),
    }, targetIcon(t.url, 13), el('b', {}, txt)));
  });

  const okCount = targets.filter(t => pt[t.id] && pt[t.id].ok).length;

  return el('div', { class: 'vx-card' + (risky ? ' risk' : '') },
    el('div', { class: 'vx-top' },
      ccBox,
      el('span', { class: 'vx-name trunc', title: n.name }, n.name),
      el('span', { class: 'vx-badge ' + (n.fav_status === 'locked' ? 'lock' : 'ok') },
        FAV_LABEL[n.fav_status] || '')),
    pills,
    risky
      ? el('div', { class: 'vx-warn' }, '连败 ' + n.fail_streak + ' 轮 · 再 ' +
          Math.max(0, outN - n.fail_streak) + ' 轮移出')
      : null,
    el('div', { class: 'vx-meta' },
      el('span', { class: 'vx-type' }, n.type),
      el('span', { class: 'vx-faint' }, okCount + '/' + targets.length + ' 通'),
      el('span', { class: 'vx-faint' }, '连胜 ' + (n.pass_streak || 0)),
      el('span', { class: 'spacer' }),
      el('span', { class: 'vx-faint', title: fmtTime(n.fav_since || n.last_alive_at) },
        fmtAgo(n.last_alive_at || n.fav_since))),
    el('div', { class: 'vx-acts' },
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
      el('span', { class: 'spacer' }),
      el('button', { class: 'btn sm danger', onclick: () => fav(n.id, 'ban') }, '踢出')));
}

async function fav(id, action) {
  try {
    const r = await api('/api/nodes/' + id + '/fav', { method: 'POST', body: { action } });
    toast(r.msg, 'ok');
  } catch (e) { toast(e.message, 'err'); }
}
