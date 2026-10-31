// ============ 日志：系统事件流 ============
import { $, api, el, fmtTimeSec } from '../core.js';
import { enter } from '../motion.js';

export const title = '日志';

const TYPES = [['', '全部类型'], ['round', '轮次'], ['collect', '采集'], ['vault', '收藏'], ['sub', '订阅'], ['alert', '告警'], ['error', '错误'], ['system', '系统']];
const LEVELS = [['', '全部级别'], ['info', 'info'], ['warn', 'warn'], ['critical', 'critical']];

const TYPE_COLOR = {
  round: '#2b5fd9', collect: '#7a5410', vault: '#0e7f49', sub: '#6a4fc9',
  alert: '#b07d10', error: '#c93a3a', system: '#8a929c',
};
const DOT_COLOR = { info: '#98a1ab', warn: '#d9a520', critical: '#d13b3b' };

export async function render(host, ctx) {
  const filters = { type: '', level: '' };
  let beforeId = 0;
  let all = [];

  const card = el('div', { class: 'card anim-in' });
  const toolbar = el('div', { class: 'toolbar log-filter' });
  const list = el('div', { style: { minHeight: '200px' } });
  const moreWrap = el('div', { style: { padding: '12px', textAlign: 'center' } });
  card.append(toolbar, list, moreWrap);
  host.append(card);
  enter(host);

  const typeSel = sel('type', TYPES);
  const levelSel = sel('level', LEVELS);
  toolbar.append(typeSel, levelSel,
    el('span', { class: 'sep' }),
    el('span', { class: 'small faint', id: 'ev-count' }, ''));

  function sel(key, opts) {
    const s = el('select', {
      class: 'select',
      onchange: () => { filters[key] = s.value; beforeId = 0; all = []; load(); },
    }, ...opts.map(([v, t]) => el('option', { value: v }, t)));
    return s;
  }

  async function load() {
    const p = new URLSearchParams({ limit: '200' });
    if (filters.type) p.set('type', filters.type);
    if (filters.level) p.set('level', filters.level);
    if (beforeId) p.set('before_id', beforeId);
    const d = await api(`/api/events?${p}`);
    all.push(...(d.events || []));
    paint();
  }

  function paint() {
    list.innerHTML = '';
    if (!all.length) {
      list.append(el('div', { class: 'empty' },
        el('div', { class: 'e-icon' }, '≡'),
        el('div', { class: 'e-title' }, '暂无事件'),
        el('div', {}, '采集、测试、收藏变动都会按时间记录在这里')));
      moreWrap.innerHTML = '';
      return;
    }
    for (const ev of all) {
      list.append(evRow(ev));
    }
    $('#ev-count').textContent = `共 ${all.length} 条`;
    moreWrap.innerHTML = '';
    if (all.length >= 200) {
      moreWrap.append(el('button', {
        class: 'btn',
        onclick: () => { beforeId = all[all.length - 1].id; load(); },
      }, '加载更早的事件'));
    }
  }

  function evRow(ev) {
    return el('div', { class: 'ev-row' },
      el('span', { class: 'ev-dot', style: { background: DOT_COLOR[ev.level] || '#98a1ab' } }),
      el('span', { class: 'ev-time' }, fmtTimeSec(ev.ts)),
      el('span', { class: 'ev-type' },
        el('span', { class: 'badge', style: { background: 'var(--surface-3)', color: TYPE_COLOR[ev.type] || 'var(--ink-2)' } }, ev.type)),
      el('span', { class: 'ev-msg' }, ev.message));
  }

  await load();
}
