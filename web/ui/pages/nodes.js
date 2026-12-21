// ============ 节点：每一轮测出来的结果 ============
// 可用 / 收藏 / 全部 / 已失效 四个池子共用一张表：节点 × 目标站点。
// 用户的问题只有三个——哪个能连、能连哪些站点、稳不稳——一张表答完，细节放抽屉。
import {
  h, put, api, svg, fmtNum, fmtMs, fmtTime, fmtSpeed, latBadge, failBadge, skipBadge,
  failWhy, flagCell, flagImg, targetIcon, favTag, debounce, fmtSince, copyText,
} from '../core.js';
import * as store from '../store.js';
import { toast, seg, select, drawer, modal, empty, skeleton, codebox } from '../kit.js';
import { Table } from '../table.js';
import { lineChart } from '../charts.js';

export const title = '节点';
export const sub = '哪个能连、能连哪些站点、稳不稳';

const POOLS = [['alive', '可用'], ['fav', '收藏'], ['all', '全部'], ['dead', '已失效']];
// 每个池子在接口里的筛选条件；导出「当前筛选结果」用的也是这一份，保证看到的和导出的一致
const POOL_VIEW = { alive: { alive: '1' }, fav: { fav: '1' }, all: {}, dead: { alive: '0' } };
const POOL_SCOPE = { alive: 'alive', fav: 'vault', all: 'all', dead: 'dead' };
const COUNT_KEY = { alive: 'alive', fav: 'fav', all: 'total', dead: 'dead' };
// 可用池按延迟从快到慢；已失效池把「差一点就恢复」的放前面（连败少的在上）
const POOL_SORT = { alive: 'best', fav: 'best', all: 'best', dead: 'fail' };
const FAV_NAME = { a: '收藏', l: '锁定', b: '已屏蔽' };

export async function render(host, ctx) {
  const p0 = ctx.params.get('pool');
  const f = { pool: POOL_VIEW[p0] ? p0 : 'alive', q: (ctx.params.get('q') || '').slice(0, 80), cc: '', type: '', target: '' };
  let sort = { key: POOL_SORT[f.pool], dir: 'asc' };
  const sel = new Set();
  let head = null, rows = [], table = null, tableTids = null, seq = 0, rule = null, cand = [];
  const query = () => {
    const q = new URLSearchParams({ compact: 1, ...POOL_VIEW[f.pool] });
    if (f.q) q.set('q', f.q);
    if (f.cc) q.set('cc', f.cc);
    if (f.type) q.set('type', f.type);
    if (f.target) q.set('target', f.target);
    return q.toString();
  };
  const syncUrl = () => history.replaceState(null, '', `#/nodes?${new URLSearchParams({ pool: f.pool, ...(f.q ? { q: f.q } : {}) })}`);

  host.append(skeleton([[12, 48]], [[12, 420]]));
  let first;
  try { first = await api(`/api/nodes?${query()}`); }
    catch (e) {
      host.replaceChildren(empty({ icon: 'alert', title: '节点列表加载失败', hint: e.message,
        action: h('button', { class: 'btn', onclick: () => location.reload() }, '重试') }));
      return;
    }
  if (ctx.dead) return;

  /* ---------------- 上半部分：池子 + 筛选 ---------------- */
  const headBox = h('input', { type: 'checkbox', 'aria-label': '全选', onchange: (e) => {
    if (e.target.checked) rows.forEach((r) => sel.add(r.id)); else sel.clear();
    table.setSelection(); paintFoot();
  } });
  const poolSeg = seg(POOLS.map(([v, l]) => [v, l, () => (head ? head.counts[COUNT_KEY[v]] : '')]), {
    value: f.pool, label: '节点池',
    onChange: (v) => {
      f.pool = v; sel.clear(); sort = { key: POOL_SORT[v], dir: 'asc' };
      syncUrl(); load(true);
    },
  });
  const search = h('input', { class: 'input', placeholder: '搜索名称或服务器', value: f.q, 'aria-label': '搜索节点', autocomplete: 'off' });
  search.addEventListener('input', debounce(() => { f.q = search.value.trim(); syncUrl(); load(); }, 250));
  search.addEventListener('keydown', (e) => { if (e.key === 'Enter') { f.q = search.value.trim(); syncUrl(); load(); } });
  const ccSel = select([['', '全部国家']], { value: '', search: true, width: 132, label: '国家', onChange: (v) => { f.cc = v; load(); } });
  const typeSel = select([['', '全部协议']], { value: '', width: 118, label: '协议', onChange: (v) => { f.type = v; load(); } });
  const tgtSel = select([['', '连通任意站点']], { value: '', width: 150, label: '目标站点', onChange: (v) => { f.target = v; load(); } });
  const countLab = h('span', { class: 'count' });
  const ruleNote = h('span', { class: 'note small' });
  const loadbar = h('div', { class: 'loadbar' }, h('i'));
  const footLeft = h('span', { class: 'row', style: { gap: '10px' } });
  const footActs = h('span', { class: 'row', style: { gap: '6px', flexWrap: 'wrap', justifyContent: 'flex-end' } });
  const foot = h('div', { class: 'tbl-foot' }, footLeft, h('span', { class: 'spacer' }), footActs);
  const wrap = h('div', { class: 'fill-page' },
    h('section', { class: 'card fill-card', 'aria-label': '节点列表' },
      h('div', { class: 'card-hd' },
        h('div', { class: 'grow' }, h('h2', { class: 'card-title' }, '所有测过的节点'),
          h('div', { class: 'card-sub block' }, '每一轮测试后更新。勾选后可以批量锁定、屏蔽、重测。')),
        h('button', { class: 'btn', html: `${svg('upload', 15)}<span>导入</span>`, onclick: openImport }),
        h('button', { class: 'btn', html: `${svg('download', 15)}<span>导出</span>`, onclick: openExport })),
      h('div', { class: 'pools' }, poolSeg, countLab, ruleNote),
      h('div', { class: 'toolbar' }, search, ccSel, typeSel, tgtSel),
      loadbar));
  const card = wrap.firstElementChild;

  const filtered = () => !!(f.q || f.cc || f.type || f.target);

  function buildTable() {
    table?.destroy();
    const tids = head.tids;
    const tname = Object.fromEntries(head.targets.map((t) => [t.id, t]));
    const cols = [
      { key: 'sel', w: 40, icon: headBox },
      { key: 'name', label: '节点', flex: true, minW: 230, sort: true, cls: 'c-name', get: (r) => r.name },
      { key: 'best', label: '延迟', w: 82, align: 'right', sort: true, cls: 'c-x', get: (r) => r.best },
      { key: 'streak', label: '连续', w: 100, align: 'right', sort: true, cls: 'c-x', get: (r) => (r.alive ? r.pass : -r.fail) },
      ...tids.map((tid, i) => {
        const t = tname[tid];
        return { key: 't' + tid, ti: i * 3, label: t ? t.name : `站点 ${tid}`, w: 104, align: 'center', sort: true, cls: 'c-t',
          icon: t ? targetIcon(t.url, 14) : null, get: (r) => (r.pt[i * 3] ? r.pt[i * 3 + 1] : null) };
      }),
      { key: 'speed', label: '下载', w: 88, align: 'right', sort: true, cls: 'c-x', get: (r) => r.speed },
    ];
    table = new Table({
      cols, rowH: 48,
      sort,
      onSort: (s) => { sort = s; table.update(sorted()); },
      onRowClick: (r) => openDetail(r.id),
      isSelected: (r) => sel.has(r.id),
      cell,
    });
    tableTids = tids.join(',');
    card.append(table.root, foot);
    paintChips();
  }

  function cell(col, r, td) {
    if (col.key === 'sel') {
      td.append(h('input', { type: 'checkbox', checked: sel.has(r.id), 'aria-label': `选择 ${r.name}`,
        onchange: (e) => { if (e.target.checked) sel.add(r.id); else sel.delete(r.id); table.setSelection(); paintFoot(); } }));
      return;
    }
    if (col.key === 'name') {
      td.title = r.name;
      // 收藏池里每一行都是收藏，不再逐行重复标
      const tag = r.fav === 'l' ? 'accent' : r.fav === 'b' ? 'danger' : r.fav === 'a' && f.pool !== 'fav' ? 'ok' : '';
      td.append(h('div', { class: 'nm2' },
        h('div', { class: 'nm' }, r.name),
        // 最后那个延迟胶囊只在窄屏显示（窄屏把「延迟」列收掉了）
        h('div', { class: 'nm-sub' }, h('span', { class: 'tag mono' }, r.type), flagCell(r.cc, 11),
          tag ? h('span', { class: `tag ${tag}` }, FAV_NAME[r.fav]) : null,
          h('span', { class: 'nm-best' }, r.alive ? latBadge(r.best) : failBadge(`${r.why}，已连续 ${r.fail} 轮不通`)))));
      return;
    }
    if (col.key === 'best') {
      td.append(r.alive ? latBadge(r.best) : failBadge(`${r.why}，已连续 ${r.fail} 轮不通`));
      return;
    }
    if (col.key === 'streak') {
      td.title = `最近检查：${fmtSince(r.checked)}`;
      td.append(r.alive
        ? h('span', { class: `agg${r.pass >= 3 ? 'all' : ''}` }, r.pass, ' 轮达标')
        : r.fail ? h('span', { class: 'agg' }, r.fail, ' 轮失败') : h('span', { class: 'muted xsmall' }, '未测'));
      return;
    }
    if (col.key === 'speed') {
      td.append(r.speed ? h('span', { class: 'agg', title: '下载测速的结果' }, fmtSpeed(r.speed)) : h('span', { class: 'muted' }, '—'));
      return;
    }
    // 目标列：通 → 延迟；这一轮没测 → 未测（悬停看为什么）；其余 → 不通（悬停看原因）
    const ok = r.pt[col.ti], ms = r.pt[col.ti + 1], err = r.pt[col.ti + 2];
    td.append(ok ? latBadge(ms)
      : err && err !== 'skipped' ? failBadge(failWhy(err)) : skipBadge(r.why));
  }

  function sorted() {
    const get = table.cols.find((c) => c.key === sort.key)?.get || ((r) => r.best);
    const dir = sort.dir === 'desc' ? -1 : 1;
    // 空值（没测出延迟、没测速）不论升序降序都排在最后
    const val = (r) => { const v = get(r); return v === '' || v == null ? null : v; };
    return [...rows].sort((a, b) => {
      const xa = val(a), xb = val(b);
      if (xa == null && xb == null) return a.id - b.id;
      if (xa == null) return 1;
      if (xb == null) return -1;
      const c = typeof xa === 'string' ? xa.localeCompare(xb, 'zh-CN') : xa - xb;
      return c * dir || a.id - b.id;
    });
  }

  function paintChips() {
    ccSel.setOptions([['', '全部国家'], ...head.ccs.map((c) => [c, c])]);
    typeSel.setOptions([['', '全部协议'], ...head.types.map((t) => [t, t])]);
    tgtSel.setOptions([['', '连通任意站点'], ...head.targets.map((t) => [String(t.id), t.name])]);
    poolSeg.refresh();
    const total = head.counts[COUNT_KEY[f.pool]];
    put(countLab, `当前池子 ${fmtNum(total)} 个`);
    put(ruleNote, f.pool === 'fav' && rule
      ? `连续 ${rule.in_rounds} 轮${rule.min_targets ? `至少 ${rule.need} 个目标` : '全部目标'}连通的节点会自动收进来，连续 ${rule.out_rounds} 轮不达标会移出。手动锁定的不受影响。`
      : f.pool === 'dead' ? '连续失败的节点会越测越稀，长时间不恢复会被自动清理。' : null);
    ruleNote.hidden = !ruleNote.textContent;
  }

  function paintFoot() {
    headBox.checked = rows.length > 0 && rows.every((r) => sel.has(r.id));
    headBox.indeterminate = sel.size > 0 && !headBox.checked;
    put(footLeft, h('span', {}, `共 ${fmtNum(rows.length)} 个`), filtered() ? h('span', {}, '（已筛选）') : null);
    if (!sel.size) { put(footActs, h('span', {}, '点一行看详情；勾选后可以批量操作')); return; }
    const b = (label, action, danger) => h('button', { class: `btn sm${danger ? ' danger' : ''}`, onclick: () => batch(action) }, label);
    // 互斥的操作按选中节点的实际状态分开给：全是收藏就只给「取消锁定」，
    // 全被屏蔽就只给「解除屏蔽」，省得一行塞七个按钮还互相打架
    const picked = rows.filter((r) => sel.has(r.id));
    const allLocked = picked.length && picked.every((r) => r.fav === 'l');
    const allBanned = picked.length && picked.every((r) => r.fav === 'b');
    const anyLocked = picked.some((r) => r.fav === 'l');
    const anyBanned = picked.some((r) => r.fav === 'b');
    put(footActs,
      h('b', { class: 'num' }, `已选 ${fmtNum(sel.size)} 个`),
      allLocked ? b('取消锁定', 'unlock') : anyLocked ? null : b('锁定到收藏', 'lock'),
      allBanned ? b('解除屏蔽', 'unban') : anyBanned ? null : b('屏蔽', 'ban', true),
      h('button', { class: 'btn sm', onclick: () => batch('retest') }, '重测'),
      h('button', { class: 'btn sm primary', onclick: openExport }, '导出选中'),
      h('button', { class: 'btn sm ghost', onclick: () => { sel.clear(); table.setSelection(); paintFoot(); } }, '取消选择'));
  }

  async function batch(action, ids = [...sel]) {
    if (!ids.length) return;
    if (action === 'retest' && ids.length > 300) { toast(`一次最多重测 300 个，现在选了 ${ids.length} 个`, 'warn'); return; }
    if (action === 'retest') toast(`正在重测 ${ids.length} 个节点，测完会更新`, 'info', 3000);
    try {
      const r = await api(action === 'retest' ? '/api/nodes/retest' : '/api/nodes/batch', { method: 'POST', body: { ids, action } });
      toast(r.msg || '已处理', r.ok === false ? 'warn' : 'ok');
      store.refresh(300);
      load();
    } catch (e) { toast(e.message, 'err'); }
  }

  /** 取数。reset 为 true 时回到列表顶部（换池子、改筛选），否则原地重画（跑完一轮后刷新）。 */
  async function load(reset = false) {
    const my = ++seq;
    wrap.classList.add('loading');
    try {
      const d = await api(`/api/nodes?${query()}`);
      if (my !== seq || ctx.dead) return;
      apply(d, reset);
    } catch (e) { toast(e.message, 'err'); }
    wrap.classList.remove('loading');
  }

  function apply(d, reset) {
    head = d;
    rows = d.nodes.map((r) => ({ id: r[0], name: r[1], type: r[2], cc: r[3], alive: r[4], best: r[5], fav: r[6],
      pass: r[7], fail: r[8], checked: r[9], speed: r[10], pt: r[11], since: r[12], why: skipWhy(r) }));
    for (const id of sel) if (!rows.some((r) => r.id === id)) sel.delete(id);
    // 收藏池为空时把规则和「最接近入选的」带上：空状态要说清楚差在哪
    cand = []; rule = null;
    if (f.pool === 'fav' && !head.counts.fav) {
      api('/api/vault').then((v) => { if (ctx.dead) return; rule = v.rule; cand = v.cand || []; paintEmpty(); paintChips(); }).catch(() => {});
    }
    if (!table || tableTids !== d.tids.join(',')) buildTable();
    table.setSort(sort);
    table.update(sorted());
    paintChips(); paintEmpty(); paintFoot();
    if (reset && table) table.scroll.scrollTop = 0;
  }

  function paintEmpty() {
    if (rows.length) { table.setEmpty(null); return; }
    if (filtered() && head.counts[COUNT_KEY[f.pool]] > 0) {
      table.setEmpty(empty({ icon: 'search', title: '没有符合条件的节点', action: h('button', { class: 'btn', onclick: () => {
        f.q = ''; f.cc = ''; f.type = ''; f.target = ''; search.value = ''; syncUrl(); load(true);
      } }, '清除筛选') }));
      return;
    }
    if (f.pool === 'fav') { table.setEmpty(favEmpty()); return; }
    const E = {
      alive: ['这一轮没有测出可用节点', '等下一轮测试，或者在顶上点「立即测试」。一直是 0 的话，去「来源」看看采集是不是出了问题。'],
      all: ['还没有节点', '到「来源」添加 TG 频道或订阅源，或者点右上角「导入」手动加一些。'],
      dead: ['没有失效的节点', '目前所有节点都是通的。'],
    };
    const [t, hint] = E[f.pool] || E.all;
    table.setEmpty(empty({ icon: 'nodes', title: t, hint }));
  }

  // 收藏库为空：说清门槛，并列出最接近入选的几个，想现在就要可以直接锁定
  function favEmpty() {
    const need = rule ? rule.in_rounds : 3;
    const near = cand.filter((c) => c[6] !== 'b').slice(0, 6);
    return h('div', { class: 'empty' },
      h('div', { class: 'empty-ico', html: svg('vault', 22) }),
      h('div', { class: 'empty-title' }, '收藏库还是空的'),
      h('div', { class: 'empty-hint' }, rule
        ? `连续 ${rule.in_rounds} 轮${rule.min_targets ? `至少 ${rule.need} 个目标` : `全部 ${rule.need} 个目标`}都连通的节点会自动收进来；连续 ${rule.out_rounds} 轮不达标，或 ${rule.hard_days} 天没恢复，会被移出。`
        : '连续几轮都连通的节点会自动收进来。'),
      near.length
        ? h('div', { class: 'cand' },
          h('div', { class: 'inside-lab' }, '最接近入选的几个'),
          ...near.map((c) => h('div', { class: 'cand-row' },
            flagCell(c[3], 13), h('span', { class: 'nm', title: c[1] }, c[1]),
            h('span', { class: 'small muted', style: { flex: 'none' } },
              c[7] >= need ? '已达标，下一轮收进来' : c[7] > 0 ? `已连续 ${c[7]} 轮，还差 ${need - c[7]} 轮` : '这一轮没有全部连通'),
            h('button', { class: 'btn sm', style: { flex: 'none' }, onclick: async (e) => {
              e.stopPropagation();
              try { const r = await api(`/api/nodes/${c[0]}/fav`, { method: 'POST', body: { action: 'lock' } }); toast(r.msg, 'ok'); store.refresh(300); load(); }
              catch (err) { toast(err.message, 'err'); }
            } }, '现在就锁定'))))
        : h('div', { class: 'empty-hint' }, '这一轮还没有连通的节点，等下一轮测试。'));
  }

  /* ---------------- 详情抽屉 ---------------- */
  async function openDetail(id) {
    drawer('节点详情', (body) => {
      const spin = h('div', { class: 'empty sm', 'aria-label': '加载中' }, h('span', { class: 'spin' }));
      body.append(spin);
      api(`/api/nodes/${id}`).then((x) => { if (spin.isConnected) paintDetail(body, x, id); })
        .catch((e) => put(body, h('p', { class: 'hint' }, `读取失败：${e.message}`)));
    });
  }

  function paintDetail(body, { node, events, trend }, id) {
    const title = body.closest('.drawer')?.querySelector('h3');
    if (title) { title.textContent = node.name; title.title = node.name; }
    put(body);                 // 先清掉加载圈（刷新时也靠它清掉旧内容）
    const per = node.per_target || {};
    const targets = head.targets;
    // 没测的站点为什么没测：和列表里的口径一致（见 skipWhy）
    const vals = Object.values(per);
    const why = !vals.length ? (node.last_checked ? '端口预筛没过，没进测试' : '还没测过')
      : vals.some((v) => !v.ok && v.err && v.err !== 'skipped') ? '这一轮已经有站点不通，剩下的没再测' : '这一轮没排到它测';
    const chart = lineChart({ height: 164, aria: '近 7 天延迟走势' });
    const bk = (trend.buckets || []).filter((b) => b.n);
    const stat = (lab, val, unit) => h('div', { class: 'stat' }, h('div', { class: 'stat-lab' }, lab),
      h('div', { class: 'stat-val' }, val, unit ? h('small', {}, unit) : null));
    const locked = node.fav_status === 'locked', banned = node.fav_status === 'banned';
    const act = async (action) => {
      try {
        const r = await api(`/api/nodes/${id}/fav`, { method: 'POST', body: { action } });
        toast(r.msg, 'ok'); store.refresh(300); load();
        const x = await api(`/api/nodes/${id}`); put(body); paintDetail(body, x, id);
      } catch (e) { toast(e.message, 'err'); }
    };
    body.append(
      h('div', { class: 'row wrap' },
        h('span', { class: 'tag mono' }, node.type), favTag(node.fav_status),
        node.alive ? h('span', { class: 'tag ok' }, '可用') : h('span', { class: 'tag danger' }, '不通'),
        node.last_error ? h('span', { class: 'small danger-txt' }, failWhy(node.last_error)) : null),
      h('div', { class: 'stats four', style: { marginTop: 'var(--sp-3)' } },
        stat('最佳延迟', fmtMs(node.best_latency), node.best_latency != null ? 'ms' : ''),
        stat('连续通过', fmtNum(node.pass_streak || 0), '轮'),
        stat('连续失败', fmtNum(node.fail_streak || 0), '轮'),
        stat('下载速度', node.speed_kbps ? fmtSpeed(node.speed_kbps) : '—')),
      h('div', { class: 'row wrap small muted', style: { marginTop: 'var(--sp-3)' } },
        h('span', {}, '最近检查 ', h('b', { class: 'num', style: { color: 'var(--ink-2)' } }, fmtTime(node.last_checked))),
        node.last_alive_at ? h('span', {}, '最近一次连通 ', h('b', { class: 'num', style: { color: 'var(--ink-2)' } }, fmtTime(node.last_alive_at))) : null,
        h('span', {}, '首次发现 ', h('b', { class: 'num', style: { color: 'var(--ink-2)' } }, fmtTime(node.first_seen)))),
      h('div', { class: 'dsec' }, h('h4', {}, '每个站点测得怎么样'),
        h('div', { class: 'tgt-list' }, ...targets.map((t) => {
          const v = per[String(t.id)] || {};
          return h('div', { class: 'tgt-row' }, targetIcon(t.url, 20),
            h('div', { class: 'grow' }, h('b', { class: 'small' }, t.name), h('div', { class: 'list-url' }, t.url)),
            v.ok ? latBadge(v.ms)
              : v.err && v.err !== 'skipped' ? h('span', { class: 'small danger-txt' }, failWhy(v.err))
              : skipBadge(why));
        }))),
      h('div', { class: 'dsec' }, h('h4', {}, '近 7 天的延迟'),
        bk.length ? chart.node : h('p', { class: 'hint' }, '最近 7 天没有测过这个节点。')),
      h('div', { class: 'dsec' }, h('h4', {}, '分享链接'),
        node.raw_uri ? codebox(node.raw_uri) : h('p', { class: 'hint' }, '这个节点没有可分享的链接。')),
      events?.length
        ? h('div', { class: 'dsec' }, h('h4', {}, '这个节点的动态'),
          ...events.slice(0, 12).map((e) => h('div', { class: 'ev-line' }, h('span', { class: 'ev-time' }, fmtTime(e.ts)), h('span', { class: 'ev-msg' }, e.message))))
        : null,
      h('div', { class: 'row wrap', style: { marginTop: 'var(--sp-5)' } },
        h('button', { class: 'btn primary', onclick: async (e) => {
          const b = e.currentTarget; b.disabled = true;
          try { const r = await api('/api/nodes/retest', { method: 'POST', body: { ids: [id] } }); toast(r.ok ? '重测完成，结果已更新' : r.msg, r.ok ? 'ok' : 'warn'); load(); }
          catch (err) { toast(err.message, 'err'); } finally { b.disabled = false; }
        } }, '立即重测'),
        locked ? h('button', { class: 'btn', onclick: () => act('unlock') }, '取消锁定') : h('button', { class: 'btn', onclick: () => act('lock') }, '锁定到收藏'),
        banned ? h('button', { class: 'btn', onclick: () => act('unban') }, '解除屏蔽') : h('button', { class: 'btn danger', onclick: () => act('ban') }, '不再收录'),
        node.raw_uri ? h('button', { class: 'btn ghost', onclick: async () => toast((await copyText(node.raw_uri)) ? '已复制' : '复制失败，请手动选择', 'ok') }, '复制链接') : null));
    chart.set(bk.map((b) => ({ x: b.t, y: b.avg,
      label: `${fmtTime(b.t)} · 平均 ${fmtMs(b.avg)}ms · 最快 ${fmtMs(b.best)}ms · 通 ${b.ok}/${b.n} 次` })));
  }

  /* ---------------- 导入 ---------------- */
  function openImport() {
    modal('导入节点', (body) => {
      // 选文件和粘贴走同一条路：都是把文本送进 /api/nodes/import（它自动识别格式）
      const fileIn = h('input', { type: 'file', style: { display: 'none' }, accept: '.json,.yaml,.yml,.txt,.conf,.csv' });
      const picked = h('span', { class: 'hint' });
      fileIn.addEventListener('change', async () => {
        const f = fileIn.files[0];
        if (!f) return;
        try {
          const text = (await f.text()).trim();
          // 太大的不往输入框里塞，免得页面卡住；内容单独存着，导入时用它
          if (text.length > 200000) body._file = text;
          else { body._ta.value = text; body._file = null; }
          picked.textContent = `已读取 ${f.name}（${fmtNum(text.length)} 个字符）`;
        } catch (e) { picked.textContent = `读取失败：${e.message}`; }
        fileIn.value = '';
      });
      body.append(
        h('p', { class: 'hint', style: { padding: '2px 0 10px' } },
          '认得出：API-HUB 导出包、Shadowrocket 备份、Clash YAML、sing-box / Surge 配置、base64 订阅内容、vmess:// vless:// trojan:// ss:// 这类分享链接。已有的节点会自动跳过。'),
        h('textarea', { class: 'input mono', rows: 9, style: { width: '100%' }, 'aria-label': '要导入的内容',
          placeholder: '把要导入的内容粘贴进来，或者点下面的「选择文件」' }),
        h('div', { class: 'row', style: { marginTop: '10px' } },
          h('button', { class: 'btn sm', type: 'button', html: `${svg('upload', 14)}<span>选择文件</span>`, onclick: () => fileIn.click() }),
          picked),
        h('div', { class: 'small danger-txt', style: { marginTop: '8px', minHeight: '18px' } }),
        fileIn);
      body._ta = body.querySelector('textarea');
      body._err = body.querySelector('.danger-txt');
      body._file = null;
      // 输入框里一有改动就以它为准，不再用之前选的文件
      body._ta.addEventListener('input', () => { body._file = null; picked.textContent = ''; });
    }, {
      ok: '导入', wide: true,
      onOk: async (body) => {
        const text = (body._file || body._ta.value || '').trim();
        if (!text) { body._err.textContent = '先粘贴点内容进来，或者选一个文件'; return false; }
        body._err.textContent = '';
        try {
          const r = await api('/api/nodes/import', { method: 'POST', body: { text } });
          toast(r.msg || '导入完成', 'ok', 4500);
          store.refresh(300); load();
          return true;
        } catch (e) { body._err.textContent = e.message; return false; }
      },
    });
  }

  /* ---------------- 导出：打包成文件，可以直接给别人导入 ---------------- */
  function openExport() {
    const scope = sel.size ? 'ids' : 'view';
    const opts = [['view', '当前筛选结果'], ['ids', `已选的 ${fmtNum(sel.size)} 个`], ['alive', '全部可用'], ['all', '全部节点'], ['vault', '收藏库'], ['dead', '已失效']]
      .filter(([k]) => k !== 'ids' || sel.size > 0);
    let cur = scope, fmt = 'clash-meta', formats = [];
    drawer('导出节点', (body, close) => {
      const list = h('div', { class: 'row wrap' });
      const preview = h('div', { class: 'stack' });
      const go = h('button', { class: 'btn primary', onclick: async (e) => {
        const b = e.currentTarget; b.disabled = true;
        try { await downloadPost('/api/nodes/export', bodyOf(), `api-hub-nodes.${formats.find((x) => x.key === fmt)?.ext || 'txt'}`); toast('已导出', 'ok'); }
        catch (err) { toast(err.message, 'err'); } finally { b.disabled = false; }
      } }, '导出文件');
      const bodyOf = () => ({ scope: cur, format: fmt, ids: cur === 'ids' ? [...sel] : [], view: cur === 'view' ? { ...POOL_VIEW[f.pool], ...(f.q ? { q: f.q } : {}), ...(f.cc ? { cc: f.cc } : {}), ...(f.type ? { type: f.type } : {}), ...(f.target ? { target: f.target } : {}) } : undefined });
      const fmtSel = select([['clash-meta', 'Clash Meta']], { value: fmt, label: '导出格式', onChange: (v) => { fmt = v; run(); } });
      const segEl = seg(opts, { value: cur, onChange: (v) => { cur = v; run(); } });
      body.append(
        h('div', { class: 'dsec' }, h('h4', {}, '导出哪些'), segEl),
        h('div', { class: 'dsec' }, h('h4', {}, '导成什么格式'), fmtSel,
          h('p', { class: 'hint', style: { marginTop: '8px' } }, 'API-HUB 无损包什么都能带走，适合在两个 API-HUB 之间搬；其它格式是给对应客户端直接导入的，客户端不支持的协议会被跳过，数量可能比预览的少。')),
        h('div', { class: 'dsec' }, h('h4', {}, '会导出什么'), preview),
        h('div', { class: 'dsec row' }, h('span', { class: 'spacer' }), h('button', { class: 'btn ghost', onclick: close }, '取消'), go));
      const run = debounce(async () => {
        preview.setAttribute('aria-busy', 'true');
        try {
          const p = await api('/api/nodes/export/preview', { method: 'POST', body: bodyOf() });
          put(preview,
            p.count
              ? h('div', { class: 'row wrap' }, h('span', { class: 'big' }, h('b', {}, fmtNum(p.count)), h('span', {}, '个节点')),
                h('div', { class: 'chips', style: { width: '100%' } },
                  ...p.countries.map(([cc, n]) => h('span', { class: 'chip sm static' }, flagImg(cc, 11), cc, h('span', { class: 'muted num' }, fmtNum(n)))),
                  ...p.types.map(([t, n]) => h('span', { class: 'chip sm static' }, h('span', { class: 'mono' }, t), h('span', { class: 'muted num' }, fmtNum(n))))),
                h('p', { class: 'hint' }, '比如：', p.sample.slice(0, 3).join('、')))
              : empty({ small: true, icon: 'download', title: '这个范围里没有节点可导出' }));
        } catch (e) { put(preview, h('p', { class: 'hint' }, e.message)); }
        preview.removeAttribute('aria-busy');
      }, 120);
      run();
      api('/api/nodes/export/formats').then((r) => {
        if (!fmtSel.isConnected) return;
        formats = r.formats || [];
        fmtSel.setOptions(formats.map((x) => [x.key, x.key === 'api-hub-json' ? 'API-HUB 无损包' : `${(x.clients || x.label || x.key).split(' · ')[0]}（.${x.ext}）`]));
      }).catch(() => {});
    });
  }

  host.replaceChildren(wrap);
  apply(first, true);
  ctx.on('change', debounce(() => load(), 900));
  ctx.on('end', () => load());
}

/**
 * 这个节点「为什么有的站点没测」。按行里的实际形态分三种，不说笼统的话：
 * 六个站点全是空的 → 端口预筛就没过（或从没测过）；有不通的 → 后面的没再测；都没有 → 这一轮没排到。
 */
function skipWhy(r) {
  const pt = r[11] || [];
  const has = pt.some((v) => v != null);
  if (!has) return r[9] ? '端口预筛没过，没进测试' : '还没测过';
  const failed = pt.some((v, i) => i % 3 === 0 && !v && pt[i + 2] && pt[i + 2] !== 'skipped');
  return failed ? '这一轮已经有站点不通，剩下的没再测' : '这一轮没排到它测';
}

/** POST 拿文件流并触发下载。文件名优先用服务端给的。 */
async function downloadPost(url, body, fallback) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) {
    let d = null;
    try { d = await res.json(); } catch { /* 不是 JSON */ }
    throw new Error((d && d.detail) || `导出失败（${res.status}）`);
  }
  const m = /filename="?([^";]+)"?/.exec(res.headers.get('Content-Disposition') || '');
  const url2 = URL.createObjectURL(await res.blob());
  const a = h('a', { href: url2, download: m ? m[1] : fallback });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url2), 5000);
}
