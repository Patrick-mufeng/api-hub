// ============ 收藏库：稳定资产卡片流 ============
import { FAV_LABEL, api, el, flag, flagImg, fmtAgo, fmtTime, latBadge, targetIcon } from '../core.js';
import { toast } from '../ui.js';
import { enter } from '../motion.js';
import { onTick } from '../shell.js';

export const title = '收藏库';

export async function render(host, ctx) {
  const wrap = el('div', { class: 'page-inner' });
  host.append(wrap);
  await refresh(wrap);
  enter(wrap);

  const off = onTick(() => refresh(wrap));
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

  wrap.innerHTML = '';
  wrap.append(
    el('div', { class: 'grid grid-kpi anim-in' },
      kpi('收藏节点', nodes.length, `${nodes.filter(n => n.fav_status === 'locked').length} 个手动锁定`),
      kpi('风险节点', risky.length, `连败中，连续 ${outN} 轮将移出`)),
    risky.length ? el('div', { class: 'anim-in', style: { marginTop: '14px' } }, riskyCard(risky, outN)) : el('span'),
    el('div', { class: 'anim-in', style: { marginTop: '14px' } },
      el('div', { class: 'card' },
        el('div', { class: 'card-head' }, el('h3', {}, '全部收藏'),
          el('span', { class: 'sub' }, `连续 ${inN} 轮全目标连通自动进入；手动锁定永久保留`)),
        el('div', { class: 'card-body' },
          nodes.length
            ? el('div', { class: 'vault-grid' }, nodes.map(n => vaultCard(n, targets, outN)))
            : el('div', { class: 'empty' },
              el('div', { class: 'e-icon' }, '◇'),
              el('div', { class: 'e-title' }, '收藏库还是空的'),
              el('div', {}, '节点连续多轮全部目标连通后会自动进入收藏'))))));
}

function kpi(lab, val, sub) {
  return el('div', { class: 'card kpi' },
    el('div', { class: 'k-lab' }, lab),
    el('div', { class: 'k-val num' }, String(val)),
    el('div', { class: 'k-sub' }, sub));
}

function riskyCard(risky, outN) {
  return el('div', { class: 'card' },
    el('div', { class: 'card-head' },
      el('span', { class: 'badge b-red' }, '风险提示'),
      el('h3', {}, '连败中的收藏'),
      el('span', { class: 'sub' }, '再连续失败将被移出')),
    el('div', { class: 'card-body' },
      risky.map(n => el('div', { class: 'alert-strip warn' },
        el('span', { class: 'strong' }, `${flag(n.cc)} ${n.name}`),
        el('span', {}, `已连续失败 ${n.fail_streak}/${outN} 轮`),
        el('span', { class: 'a-time' }, `距上次可用 ${fmtAgo(n.last_alive_at)}`)))));
}

function vaultCard(n, targets, outN) {
  const pt = n.per_target || {};
  const risk = n.fail_streak > 0;
  return el('div', { class: `card vault-card ${risk ? 'risk' : ''}` },
    el('div', { class: 'v-head' },
      (() => {
        const cell = el('span', { class: 'cc-cell' });
        const fi = flagImg(n.cc);
        if (fi) cell.append(fi, el('span', { class: 'cc' }, n.cc.toUpperCase()));
        else cell.append(el('span', { class: 'cc faint' }, '—'));
        return cell;
      })(),
      el('span', { class: 'v-name trunc', title: n.name }, n.name),
      el('span', { class: 'spacer' }),
      el('span', { class: `badge ${n.fav_status === 'locked' ? 'b-blue' : 'b-green'}` }, FAV_LABEL[n.fav_status] || '')),
    el('div', { class: 'v-lat' },
      targets.map(t => {
        const v = pt[t.id];
        return el('div', { class: 'v-tgt' },
          el('span', { class: 't-name' },
            targetIcon(t.url, 17),
            el('span', { class: 'trunc' }, t.name)),
          v ? (v.ok ? latBadge(v.ms) : el('span', { class: 'lat fail', title: v.err }, '✕'))
            : el('span', { class: 'lat na' }, '·'));
      })),
    el('div', { class: 'v-foot' },
      el('span', { class: 'type-chip' }, n.type),
      el('span', {}, `连胜 ${n.pass_streak} 轮`),
      el('span', { class: 'spacer' }),
      el('span', {}, fmtTime(n.fav_since || n.last_alive_at))),
    risk ? el('div', { class: 'v-risk' }, `⚠ 已连败 ${n.fail_streak} 轮，再 ${Math.max(0, outN - n.fail_streak)} 轮将移出`) : null,
    el('div', { style: { display: 'flex', gap: '6px' } },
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
      el('button', { class: 'btn sm danger', onclick: () => fav(n.id, 'ban') }, '踢出')));
}

async function fav(id, action) {
  try {
    const r = await api(`/api/nodes/${id}/fav`, { method: 'POST', body: { action } });
    toast(r.msg, 'ok');
  } catch (e) { toast(e.message, 'err'); }
}
