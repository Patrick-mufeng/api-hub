// ============ 日志：系统事件流（固定外壳 + 内部滚动） ============
import { $, api, el, fmtTimeSec } from '../core.js';
import { enter } from '../motion.js';
import { select } from '../select.js';

export const title = '日志';
export const fill = true;   // 撑满视口高度，内部滚动

const TYPES = [['', '全部类型'], ['round', '轮次'], ['collect', '采集'], ['vault', '收藏'],
  ['sub', '订阅'], ['import', '导入'], ['export', '导出'],
  ['alert', '告警'], ['error', '错误'], ['system', '系统']];
const LEVELS = [['', '全部级别'], ['info', 'info'], ['warn', 'warn'], ['critical', 'critical']];

const TYPE_COLOR = {
  round: '#4E8FD8', collect: '#48C4B4', vault: '#6D5BD0', sub: '#8B7BE8',
  import: '#48C4B4', export: '#F5A93E',
  alert: '#F5A93E', error: '#E87A8A', system: '#8B92A6',
};
const DOT_COLOR = { info: '#78C0F0', warn: '#F5A93E', critical: '#E87A8A' };

export async function render(host, ctx) {
  const filters = { type: '', level: '' };
  let beforeId = 0;
  let all = [];

  const wrap = el('div', { class: 'fill-page' });
  const card = el('div', { class: 'card flush-card anim-in' });
  const toolbar = el('div', { class: 'toolbar' });
  const list = el('div', { class: 'scroll-body' });
  const foot = el('div', { class: 'scroll-foot' });
  card.append(toolbar, list, foot);
  wrap.append(card);
  host.append(wrap);
  enter(wrap);

  const typeSel = sel('type', TYPES);
  const levelSel = sel('level', LEVELS);
  toolbar.append(
    el('span', { class: 'tb-title' }, '事件流'),
    typeSel, levelSel,
    el('span', { class: 'spacer' }),
    el('span', { class: 'small faint', id: 'ev-count' }, ''));

  function sel(key, opts) {
    return select(opts, {
      value: filters[key] || '',
      placeholder: opts[0] ? opts[0][1] : '全部',
      onChange: (v) => { filters[key] = v; beforeId = 0; all = []; load(); },
    });
  }

  async function load() {
    const p = new URLSearchParams({ limit: '200' });
    if (filters.type) p.set('type', filters.type);
    if (filters.level) p.set('level', filters.level);
    if (beforeId) p.set('before_id', beforeId);
    const d = await api('/api/events?' + p);
    all.push(...(d.events || []));
    paint();
  }

  function paint() {
    list.innerHTML = '';
    foot.innerHTML = '';
    if (!all.length) {
      list.append(el('div', { class: 'empty' },
        el('div', { class: 'e-icon' }, '≡'),
        el('div', { class: 'e-title' }, '暂无事件'),
        el('div', {}, '采集、测试、收藏变动都会按时间记录在这里')));
      $('#ev-count').textContent = '';
      return;
    }
    const frag = document.createDocumentFragment();
    for (const ev of all) frag.append(evRow(ev));
    list.append(frag);
    $('#ev-count').textContent = '共 ' + all.length + ' 条';
    if (all.length >= 200) {
      foot.append(el('button', {
        class: 'btn sm',
        onclick: (e) => { e.target.disabled = true; beforeId = all[all.length - 1].id; load(); },
      }, '加载更早的事件'));
    }
  }

  function evRow(ev) {
    return el('div', { class: 'ev-row' },
      el('span', { class: 'ev-dot', style: { background: DOT_COLOR[ev.level] || '#78C0F0' } }),
      el('span', { class: 'ev-time' }, fmtTimeSec(ev.ts)),
      el('span', { class: 'ev-type' },
        el('span', { class: 'ev-tag', style: { color: TYPE_COLOR[ev.type] || 'var(--ink-2)', background: (TYPE_COLOR[ev.type] || '#8B92A6') + '18' } }, ev.type)),
      el('span', { class: 'ev-msg', title: ev.message }, ev.message));
  }

  await load();
}
