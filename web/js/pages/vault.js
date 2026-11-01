// ============ 收藏库：稳定资产卡片流 ============
import { FAV_LABEL, api, el, flag, flagImg, fmtAgo, fmtTime, latBadge, targetIcon } from '../core.js';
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
  const [nodesData, cfg, targetsData] = await Promise.all([
    api('/api/nodes?fav=1&sort=best&dir=asc'),
    api('/api/settings').catch(() => ({})),
    api('/api/targets').catch(() => ({ targets: [] })),
  ]);
  const nodes = (nodesData.nodes || []).filter(n => n.fav_status !== 'banned');
  const targets = (targetsData.targets || []).filter(t => t.enabled);
  const inN = cfg.fav_in_rounds || 3;
  const outN = Math.max(1, cfg.fav_out_rounds || 3);
  const risky = nodes.filter(n => n.fail_streak > 0);
  const locked = nodes.filter(n => n.fav_status === 'locked').length;

  wrap.innerHTML = '';

  // ---- 顶部：KPI + 风险条 ----
  wrap.append(el('div', { class: 'kpiband anim-in' },
    kpi('收藏节点', nodes.length, locked + ' 个手动锁定', false),
    kpi('风险节点', risky.length, '连败中，连续 ' + outN + ' 轮移出', risky.length > 0),
    kpi('自动收藏', nodes.length - locked, '连续 ' + inN + ' 轮全通自动进入', false),
    kpi('目标站点', targets.length, '全部启用目标', false)));

  if (risky.length) {
    wrap.append(el('div', { class: 'risky-bar anim-in' },
      el('span', { class: 'rb-tag' }, '风险提示'),
      el('span', { class: 'rb-txt' }, risky.length + ' 个节点正在连败，再连续失败将被移出收藏'),
      el('span', { class: 'spacer' }),
      el('button', { class: 'btn sm', onclick: () => document.querySelector('.vault-card.risk')?.scrollIntoView({ behavior: 'smooth', block: 'center' }) }, '定位首个风险节点')));
  }

  // ---- 工具行 ----
  const bind = (k) => (e) => { state.sort = k; e.target.closest('.seg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b === e.target)); paint(); };
  const seg = el('div', { class: 'seg' },
    el('button', { class: 'on', onclick: bind('best') }, '延迟'),
    el('button', { onclick: bind('streak') }, '连胜'),
    el('button', { onclick: bind('since') }, '入库时间'));
  const search = el('input', {
    class: 'input', placeholder: '搜索节点名 / 国家…',
    oninput: (e) => { state.q = e.target.value.trim().toLowerCase(); paint(); },
  });
  wrap.append(el('div', { class: 'vault-toolbar anim-in' },
    el('span', { class: 'tb-title' }, '全部收藏'),
    el('span', { class: 'small faint' }, nodes.length + ' 个'),
    el('span', { class: 'spacer' }),
    search, seg));

  const grid = el('div', { class: 'vault-grid' });
  wrap.append(grid);

  const state = { sort: 'best', q: '' };

  function paint() {
    grid.innerHTML = '';
    let list = nodes.slice();
    if (state.q) list = list.filter(n =>
      (n.name || '').toLowerCase().includes(state.q) ||
      (n.cc || '').toLowerCase().includes(state.q));
    if (state.sort === 'streak') list.sort((a, b) => (b.pass_streak || 0) - (a.pass_streak || 0));
    else if (state.sort === 'since') list.sort((a, b) => (b.fav_since || 0) - (a.fav_since || 0));
    else list.sort((a, b) => (a.best_latency || 9e9) - (b.best_latency || 9e9));

    if (!list.length) {
      grid.append(el('div', { class: 'empty', style: { gridColumn: '1 / -1' } },
        el('div', { class: 'e-icon' }, '◇'),
        el('div', { class: 'e-title' }, nodes.length ? '没有匹配的节点' : '收藏库还是空的'),
        el('div', {}, nodes.length ? '换个关键词试试' : '节点连续多轮全部目标连通后会自动进入收藏')));
      return;
    }
    const frag = document.createDocumentFragment();
    for (const n of list) frag.append(vaultCard(n, targets, outN));
    grid.append(frag);
  }
  paint();
}

function kpi(lab, val, sub, warn) {
  return el('div', { class: 'kpi' },
    el('i', { class: 'k-tick' }),
    el('div', { class: 'k-lab' }, lab),
    el('div', { class: 'k-val num' + (warn ? ' warn' : '') }, String(val)),
    el('div', { class: 'k-sub' }, sub));
}

function vaultCard(n, targets, outN) {
  const pt = n.per_target || {};
  const risk = n.fail_streak > 0;
  const cc = (() => {
    const cell = el('span', { class: 'cc-cell' });
    const fi = flagImg(n.cc);
    if (fi) cell.append(fi, el('span', { class: 'cc' }, (n.cc || '').toUpperCase()));
    else cell.append(el('span', { class: 'cc faint' }, '—'));
    return cell;
  })();

  return el('div', { class: 'vault-card' + (risk ? ' risk' : '') },
    el('div', { class: 'v-head' },
      cc,
      el('span', { class: 'v-name trunc', title: n.name }, n.name),
      el('span', { class: 'spacer' }),
      el('span', { class: 'badge ' + (n.fav_status === 'locked' ? 'b-blue' : 'b-green') }, FAV_LABEL[n.fav_status] || '')),
    el('div', { class: 'v-lat' },
      targets.map(t => {
        const v = pt[t.id];
        return el('div', { class: 'v-tgt' },
          el('span', { class: 't-name' }, targetIcon(t.url, 16), el('span', { class: 'trunc' }, t.name)),
          v ? (v.ok ? latBadge(v.ms) : el('span', { class: 'lat fail', title: v.err }, '✕'))
            : el('span', { class: 'lat na' }, '·'));
      })),
    risk ? el('div', { class: 'v-risk' }, '已连败 ' + n.fail_streak + ' 轮，再 ' + Math.max(0, outN - n.fail_streak) + ' 轮将移出') : null,
    el('div', { class: 'v-foot' },
      el('span', { class: 'type-chip' }, n.type),
      el('span', {}, '连胜 ' + n.pass_streak + ' 轮'),
      el('span', { class: 'spacer' }),
      el('span', { class: 'faint' }, fmtTime(n.fav_since || n.last_alive_at))),
    el('div', { class: 'v-acts' },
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
