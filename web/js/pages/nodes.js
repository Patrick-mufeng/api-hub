// ============ 节点池：全量矩阵表格 ============
import { $, FAV_LABEL, api, debounce, el, flag, fmtAgo, fmtMs, fmtTimeSec, latBadge } from '../core.js';
import { VTable } from '../vtable.js';
import { drawer, toast } from '../ui.js';
import { slideIn } from '../motion.js';
import { api as api2 } from '../core.js';

export const title = '节点池';

const state = { sort: { key: 'best', dir: 'asc' }, selected: new Set(), data: null };

export async function render(host, ctx) {
  const card = el('div', { class: 'card anim-in' });
  host.append(card);
  const toolbar = el('div', { class: 'toolbar' });
  card.append(toolbar);

  const tableWrap = el('div', { style: { height: 'calc(100vh - 190px)', minHeight: '380px', display: 'flex' } });
  card.append(tableWrap);

  let vt = null;

  async function load() {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(filters)) if (v) p.set(k, v);
    p.set('sort', state.sort.key);
    p.set('dir', state.sort.dir);
    state.data = await api(`/api/nodes?${p}`);
    buildToolbar();
    buildTable();
  }

  const filters = { alive: '', fav: '', cc: '', type: '', target: '', q: '' };

  function buildToolbar() {
    const d = state.data;
    toolbar.innerHTML = '';
    const sel = (key, opts, label) => {
      const s = el('select', {
        class: 'select',
        onchange: (e) => { filters[key] = e.target.value; load(); },
      }, el('option', { value: '' }, label),
        ...opts.map(([v, t]) => el('option', { value: v, selected: filters[key] === v }, t)));
      s.value = filters[key] || '';
      return s;
    };
    toolbar.append(
      el('input', {
        class: 'input', placeholder: '搜索名称 / 服务器…', value: filters.q,
        style: { width: '190px' },
        oninput: debounce((e) => { filters.q = e.target.value.trim(); load(); }, 350),
      }),
      sel('alive', [['1', '仅存活'], ['0', '仅死亡']], '存活状态'),
      sel('fav', [['1', '收藏中'], ['banned', '已屏蔽']], '收藏'),
      sel('cc', (d.ccs || []).map(c => [c, flag(c) + ' ' + c]), '国家'),
      sel('type', (d.types || []), '协议'),
      sel('target', (d.targets || []).filter(t => t.enabled).map(t => [t.id, '✓ ' + t.name]), '目标连通'),
      el('span', { class: 'sep' }),
      el('span', { class: 'small faint' }, `${(d.nodes || []).length.toLocaleString()} 个节点`),
      el('span', { class: 'spacer' }),
      batchBtn(),
    );
  }

  function batchBtn() {
    const n = state.selected.size;
    return el('button', {
      class: 'btn sm', disabled: !n,
      onclick: async () => {
        try {
          const r = await api('/api/nodes/batch', { method: 'POST', body: { ids: [...state.selected], action: 'retest' } });
          toast(r.ok ? `已触发重测 ${n} 个节点` : (r.msg || '失败'), r.ok ? 'ok' : 'warn');
          state.selected.clear();
        } catch (e) { toast(e.message, 'err'); }
      },
    }, `重测选中 (${n})`);
  }

  function cols() {
    const d = state.data;
    const base = [
      { key: 'name', label: '节点', w: 250, sort: true },
      { key: 'type', label: '协议', w: 72 },
      ...(d.targets || []).filter(t => t.enabled).map(t => ({
        key: `t${t.id}`, label: t.name, w: 86, align: 'center',
      })),
      { key: 'best', label: '最佳延迟', w: 92, sort: true, align: 'right' },
      { key: 'fav', label: '收藏', w: 86 },
      { key: 'checked', label: '最近检查', w: 108, sort: true },
    ];
    return base;
  }

  function buildTable() {
    const d = state.data;
    if (vt) { vt.destroy(); tableWrap.innerHTML = ''; }
    vt = new VTable({
      cols: cols(),
      rowH: 34,
      sort: state.sort,
      onSort: (s) => { state.sort = s; load(); },
      onRowClick: (row) => openDetail(row.id),
      render: (c, row) => {
        const pt = row.per_target || {};
        if (c.key === 'name') {
          return el('div', { class: 'node-name-cell' },
            el('input', {
              type: 'checkbox', checked: state.selected.has(row.id),
              onclick: (e) => {
                e.target.checked ? state.selected.add(row.id) : state.selected.delete(row.id);
                buildToolbar();
              },
            }),
            el('span', { class: 'flag' }, flag(row.cc)),
            el('span', { class: 'trunc', title: row.name }, row.name));
        }
        if (c.key === 'type') return el('span', { class: 'type-chip' }, row.type);
        if (c.key.startsWith('t')) {
          const tid = c.key.slice(1);
          const v = pt[tid];
          if (!v) return el('span', { class: 'lat na' }, '·');
          return v.ok ? latBadge(v.ms) : el('span', { class: 'lat fail', title: v.err }, '✕');
        }
        if (c.key === 'best') return latBadge(row.best_latency);
        if (c.key === 'fav') {
          if (!row.fav_status) return el('span', { class: 'faint' }, '—');
          const cls = row.fav_status === 'banned' ? 'b-red' : row.fav_status === 'locked' ? 'b-blue' : 'b-green';
          return el('span', { class: `badge ${cls}` }, FAV_LABEL[row.fav_status]);
        }
        if (c.key === 'checked') return el('span', { class: 'faint small mono' }, fmtAgo(row.last_checked));
        return '';
      },
    });
    tableWrap.style.display = 'flex';
    vt.root.style.flex = '1';
    tableWrap.append(vt.root);
    vt.setRows(d.nodes || []);
  }

  async function openDetail(id) {
    const data = await api(`/api/nodes/${id}`).catch(() => null);
    if (!data) return;
    const { node, checks, events } = data;
    drawer(`${flag(node.cc)} ${node.name}`, (body) => {
      body.append(
        el('div', { class: 'drawer-sec' },
          el('h4', {}, '当前矩阵'),
          el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } },
            ...(state.data.targets || []).filter(t => t.enabled).map(t => {
              const v = node.per_target[t.id];
              return el('span', { style: { display: 'inline-flex', alignItems: 'center', gap: '4px' } },
                el('span', { class: 'xsmall faint' }, t.name),
                v ? (v.ok ? latBadge(v.ms) : el('span', { class: 'lat fail' }, '✕'))
                  : el('span', { class: 'lat na' }, '·'));
            }),
            el('span', { style: { display: 'inline-flex', alignItems: 'center', gap: '4px' } },
              el('span', { class: 'xsmall faint' }, '最佳'),
              latBadge(node.best_latency)))),
        el('div', { class: 'drawer-sec' },
          el('h4', {}, '信息'),
          el('dl', { class: 'kv' },
            el('dt', {}, '状态'), el('dd', {}, node.alive ? '存活' : '死亡',
              node.fav_status ? ` · ${FAV_LABEL[node.fav_status]}` : ''),
            el('dt', {}, '连胜/连败'), el('dd', { class: 'mono' }, `${node.pass_streak} / ${node.fail_streak} 轮`),
            el('dt', {}, '服务器'), el('dd', { class: 'mono' }, `${node.server}:${node.port}`),
            el('dt', {}, '首次发现'), el('dd', { class: 'mono' }, fmtTimeSec(node.first_seen)),
            el('dt', {}, '最近存活'), el('dd', { class: 'mono' }, fmtTimeSec(node.last_alive_at)),
            node.last_error ? el('dt', {}, '最近错误') : null,
            node.last_error ? el('dd', { class: 'mono small', style: { color: 'var(--danger)' } }, node.last_error) : null)),
        el('div', { class: 'drawer-sec' },
          el('h4', {}, '操作'),
          el('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
            el('button', {
              class: 'btn sm',
              onclick: async () => {
                const r = await api('/api/nodes/retest', { method: 'POST', body: { ids: [node.id] } });
                toast(r.ok ? '已触发重测' : (r.msg || '失败'), r.ok ? 'ok' : 'warn');
              },
            }, '立即重测'),
            favBtns(node))),
        el('div', { class: 'drawer-sec' },
          el('h4', {}, '配置摘要'),
          el('pre', { class: 'mono xsmall', style: { background: 'var(--surface-2)', padding: '10px', borderRadius: '6px', overflow: 'auto', whiteSpace: 'pre-wrap' } },
            JSON.stringify(node.proxy, null, 2))),
        el('div', { class: 'drawer-sec' },
          el('h4', {}, '近期事件'),
          events.length
            ? events.map(e => el('div', { class: 'small', style: { padding: '3px 0', borderBottom: '1px solid var(--border)' } },
              el('span', { class: 'mono faint xsmall', style: { marginRight: '8px' } }, fmtTimeSec(e.ts)), e.message))
            : el('div', { class: 'faint small' }, '暂无')),
      );
    });
  }

  function favBtns(node) {
    const btns = [];
    const mk = (label, action, cls = '') => el('button', {
      class: `btn sm ${cls}`,
      onclick: async () => {
        const r = await api(`/api/nodes/${node.id}/fav`, { method: 'POST', body: { action } });
        toast(r.msg, 'ok');
      },
    }, label);
    if (node.fav_status === 'locked') btns.push(mk('解锁', 'unlock'));
    else btns.push(mk('手动锁定收藏', 'lock', 'primary'));
    if (node.fav_status === 'banned') btns.push(mk('解除屏蔽', 'unban'));
    else btns.push(mk('踢出并屏蔽', 'ban', 'danger'));
    return btns;
  }

  await load();
}
