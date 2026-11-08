// ============ 节点池：全量矩阵表格 ============
import { api, ccCell, debounce, el, flag, fmtAgo, fmtTimeSec, FAV_LABEL, latBadge, targetIcon } from '../core.js';
import { VTable } from '../vtable.js';
import { drawer, toast } from '../ui.js';
import { openExport } from '../export.js';
import { select } from '../select.js';

export const title = '节点池';
export const fill = true;   // 表格内部滚动

const state = { sort: { key: 'best', dir: 'asc' }, selected: new Set(), data: null };
const testing = new Map();   // node_id -> true（手动单测中）

export async function render(host, ctx) {
  const card = el('div', { class: 'card flush-card anim-in', style: { flex: '1', minHeight: '0' } });
  host.append(card);
  const toolbar = el('div', { class: 'toolbar' });
  card.append(toolbar);
  const tableWrap = el('div', { class: 'table-fill' });
  card.append(tableWrap);

  let vt = null;
  const filters = { alive: '', fav: '', cc: '', type: '', target: '', q: '' };

  async function load() {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(filters)) if (v) p.set(k, v);
    p.set('sort', state.sort.key);
    p.set('dir', state.sort.dir);
    state.data = await api(`/api/nodes?${p}`);
    buildToolbar();
    buildTable();
  }

  function buildToolbar() {
    const d = state.data;
    toolbar.innerHTML = '';
    const sel = (key, opts, label) => select(
      [['', label], ...opts],
      {
        value: filters[key] || '',
        placeholder: label,
        onChange: (v) => { filters[key] = v; load(); },
      }
    );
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
      importBtn(),
      exportBtn(),
      dupBtn(),
      batchBtn(),
    );
  }

  // ---- 文件读取：对方发来的导出文件直接选，不用来回粘贴 ----
  function fileBtn() {
    const input = el('input', {
      type: 'file',
      accept: '.json,.yaml,.yml,.txt,.conf,.csv,application/json,text/plain',
      style: { display: 'none' },
    });
    input.addEventListener('change', async () => {
      const f = input.files && input.files[0];
      if (!f) return;
      try {
        const text = await f.text();
        // 找出抽屉里那个 textarea（与输入框同一 body 内）
        const ta = input.closest('.drawer-body').querySelector('textarea');
        if (ta) ta.value = text;
        toast('已读取 ' + f.name + '（' + Math.max(1, Math.round(f.size / 1024)) + ' KB），点「导入」入库', 'ok', 3200);
      } catch (e) {
        toast('读取失败：' + e.message, 'err');
      } finally {
        input.value = '';   // 允许再次选同一个文件
      }
    });
    return el('span', {},
      input,
      el('button', { class: 'btn', onclick: () => input.click() }, '选择文件'));
  }

  // ---- 手动导入：粘贴分享链接 / 订阅 / Clash YAML ----
  function importBtn() {
    return el('button', {
      class: 'btn sm', title: '手动粘贴节点链接或订阅内容',
      onclick: () => {
        drawer('手动导入节点', (body) => {
          const ta = el('textarea', {
            class: 'input mono', rows: '10',
            placeholder: [
              '直接粘贴内容，或点下方「选择文件」读取别人发来的导出文件。支持：',
              '  · API-HUB 节点包 .json（无损，推荐）',
              '  · 分享链接 vmess:// vless:// trojan:// ss:// hy2:// tuic://',
              '  · base64 订阅 · Clash YAML · sing-box JSON · 本工具导出的 CSV',
            ].join('\n'),
            style: { width: '100%', minHeight: '180px', resize: 'vertical', fontFamily: 'var(--mono)', fontSize: '11.5px' },
          });
          const result = el('div', { class: 'small', style: { marginTop: '10px', minHeight: '20px' } });
          const btn = el('button', {
            class: 'btn primary',
            onclick: async () => {
              const text = ta.value.trim();
              if (!text) { toast('请先粘贴内容', 'warn'); return; }
              btn.disabled = true;
              btn.textContent = '导入中…';
              try {
                const r = await api('/api/nodes/import', { method: 'POST', body: { text } });
                result.innerHTML = '';
                // 注意：原生 append() 会把 null 变成字符串 "null" 显示出来，
                // 所以条件项先 filter 掉再 append（原来这里会多出一个 "null"）
                result.append(...[
                  el('span', { class: 'badge b-green' }, '新增 ' + r.added),
                  el('span', { class: 'badge b-blue' }, '重复 ' + r.dup),
                  r.bad ? el('span', { class: 'badge b-red' }, '无效 ' + r.bad) : null,
                  r.source_format
                    ? el('span', { class: 'badge b-gray', title: '自动识别的输入格式' },
                        r.source_format)
                    : null,
                ].filter(Boolean));
                toast(r.msg, r.added ? 'ok' : 'warn');
                if (r.added) { ta.value = ''; setTimeout(() => load(), 400); }
              } catch (e) {
                toast(e.message, 'err');
              } finally {
                btn.disabled = false;
                btn.textContent = '导入';
              }
            },
          }, '导入');
          body.append(
            el('div', { class: 'drawer-sec' },
              el('h4', {}, '粘贴内容'),
              ta,
              el('div', { class: 'xsmall faint', style: { marginTop: '6px' } },
                '同一节点会被自动去重（按协议 + 服务器 + 端口 + 凭据指纹），不会重复入库'),
              result),
            el('div', { class: 'drawer-sec' },
              el('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
                fileBtn(),
                btn,
                el('button', { class: 'btn', onclick: () => { ta.value = ''; result.innerHTML = ''; } }, '清空'))));
        });
      },
    }, '导入');
  }

  // ---- 导出：当前筛选 / 存活 / 收藏 / 勾选 ----
  function exportBtn() {
    return el('button', {
      class: 'btn sm primary', title: '把节点导出成文件，别人拿去就能导入',
      onclick: () => {
        const sel = [...state.selected];
        openExport({
          scopes: [
            { key: 'view', label: '当前筛选结果', desc: filterDesc() },
            { key: 'alive', label: '全部存活', desc: '本轮实测能连通的所有节点' },
            { key: 'vault', label: '收藏库', desc: '自动收藏 + 手动锁定' },
          ],
          view: { ...filters },
          ids: sel,
        });
      },
    }, state.selected.size ? `导出 (${state.selected.size})` : '导出');
  }

  // 当前筛选条件的人话描述，导出时用来确认「导的就是我看到的这批」
  function filterDesc() {
    const bits = [];
    if (filters.alive === '1') bits.push('仅存活');
    if (filters.alive === '0') bits.push('仅死亡');
    if (filters.fav === '1') bits.push('收藏中');
    if (filters.fav === 'banned') bits.push('已屏蔽');
    if (filters.cc) bits.push('国家 ' + filters.cc);
    if (filters.type) bits.push('协议 ' + filters.type);
    if (filters.target) {
      const t = (state.data.targets || []).find(x => String(x.id) === String(filters.target));
      bits.push('连通 ' + (t ? t.name : filters.target));
    }
    if (filters.q) bits.push('关键词「' + filters.q + '」');
    return bits.length ? bits.join(' · ') : '未设筛选，导出节点池全部节点（含死节点）';
  }

  // ---- 重复节点检测 ----
  function dupBtn() {
    return el('button', {
      class: 'btn sm', title: '检测同源节点（相同服务器 + 端口 + 协议）',
      onclick: async () => {
        const r = await api('/api/nodes/dups').catch(() => null);
        if (!r) return;
        drawer('重复节点检测', (body) => {
          if (!r.groups.length) {
            body.append(el('div', { class: 'empty' },
              el('div', { class: 'e-title' }, '没有重复节点'),
              el('div', { class: 'e-hint' }, '池子里每个服务器的每个端口只有一条记录')));
            return;
          }
          const list = el('div', { class: 'dup-list' });
          r.groups.slice(0, 60).forEach(g => {
            list.append(el('div', { class: 'dup-row' },
              el('span', { class: 'dup-k mono' }, g.server + ':' + g.port),
              el('span', { class: 'badge b-blue' }, g.type),
              el('span', { class: 'dup-n' }, g.n + ' 个'),
              el('span', { class: 'spacer' }),
              el('span', { class: 'xsmall faint trunc', style: { maxWidth: '220px' }, title: g.names }, g.names)));
          });
          body.append(
            el('div', { class: 'drawer-sec' },
              el('h4', {}, '同源节点 ' + r.groups.length + ' 组'),
              el('p', { class: 'small', style: { color: 'var(--ink-3)', margin: '0 0 10px' } },
                '这些节点指向同一台服务器的同一端口，实测结果必然相同。清理后可节省测试轮次。'),
              el('div', { style: { display: 'flex', gap: '8px', marginBottom: '12px' } },
                el('button', {
                  class: 'btn sm primary',
                  onclick: async (e) => {
                    e.target.disabled = true;
                    const rr = await api('/api/nodes/dups/prune', { method: 'POST', body: { keep: 'best' } });
                    toast(rr.msg, 'ok');
                    setTimeout(() => { document.querySelector('.drawer-mask')?.click(); load(); }, 700);
                  },
                }, '保留延迟最佳，清理其余'),
                el('button', {
                  class: 'btn sm',
                  onclick: async (e) => {
                    e.target.disabled = true;
                    const rr = await api('/api/nodes/dups/prune', { method: 'POST', body: { keep: 'oldest' } });
                    toast(rr.msg, 'ok');
                    setTimeout(() => { document.querySelector('.drawer-mask')?.click(); load(); }, 700);
                  },
                }, '保留最早入库')),
              list));
        });
      },
    }, '查重');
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
    return [
      // 弹性列：节点列吸收剩余宽度（flex），其余定宽，避免右侧大片空白
      { key: 'name', label: '节点', flex: 1, minW: 260, sort: true },
      { key: 'cc', label: '国家', w: 96 },
      { key: 'type', label: '协议', w: 92 },
      ...(d.targets || []).filter(t => t.enabled).map(t => ({
        key: 't' + t.id, label: t.name, w: 124, align: 'center', iconNode: targetIcon(t.url, 15),
      })),
      { key: 'best', label: '最佳延迟', w: 110, sort: true, align: 'right' },
      { key: 'fav', label: '收藏', w: 104 },
      { key: 'checked', label: '最近检查', w: 124, sort: true },
      { key: 'test', label: '测试', w: 76, align: 'center' },
    ];
  }

  function buildTable() {
    const d = state.data;
    if (vt) { vt.destroy(); tableWrap.innerHTML = ''; }
    vt = new VTable({
      cols: cols(),
      rowH: 36,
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
            el('span', { class: 'trunc', title: row.name }, row.name));
        }
        if (c.key === 'cc') return ccCell(row.cc);
        if (c.key === 'type') return el('span', { class: 'type-chip' }, row.type);
        if (c.key === 'test') return testBtn(row);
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

  // ---- 手动单测：触发 + 轮询 + 动画 ----
  function testBtn(row) {
    if (testing.has(row.id)) {
      return el('span', { class: 'playbtn testing', title: '测试中…' }, el('span', { class: 'spin' }));
    }
    return el('button', {
      class: 'playbtn', title: '立即测试此节点',
      onclick: (e) => { e.stopPropagation(); testOne(row); },
    }, el('span', { html: '<svg viewBox="0 0 10 10"><path d="M2 1.2v7.6L8.6 5z" fill="currentColor"/></svg>' }));
  }

  function testOne(row) {
    if (testing.has(row.id)) return;
    const before = row.last_checked || 0;
    testing.set(row.id, true);
    vt.paint();
    api('/api/nodes/retest', { method: 'POST', body: { ids: [row.id] } }).then((r) => {
      if (!r.ok) {
        testing.delete(row.id);
        vt.paint();
        toast(r.msg || '无法启动测试', 'warn');
        return;
      }
      const t0 = Date.now();
      const poll = setInterval(async () => {
        try {
          const d = await api(`/api/nodes/${row.id}`);
          if ((d.node.last_checked || 0) > before || Date.now() - t0 > 60000) {
            clearInterval(poll);
            testing.delete(row.id);
            const i = state.data.nodes.findIndex(n => n.id === row.id);
            if (i >= 0) {
              const { node } = d;
              Object.assign(state.data.nodes[i], {
                alive: node.alive, best_latency: node.best_latency,
                per_target: node.per_target, last_checked: node.last_checked,
                fav_status: node.fav_status, pass_streak: node.pass_streak, fail_streak: node.fail_streak,
                _flash: true,
              });
            }
            vt.paint();
            setTimeout(() => {
              const n = state.data.nodes.find(x => x.id === row.id);
              if (n) { delete n._flash; }
            }, 800);
          }
        } catch {
          clearInterval(poll);
          testing.delete(row.id);
          vt.paint();
        }
      }, 2500);
    }).catch(() => { testing.delete(row.id); vt.paint(); });
  }

  // 近 7 天延迟 + 可用率折线（数据来自 node_checks 聚合）
  function trendChart(node, trend) {
    if (!trend || !trend.buckets || !trend.buckets.length) {
      return el('div', { class: 'faint small' }, '暂无历史记录');
    }
    const bs = trend.buckets;
    const lat = bs.map(b => b.avg).filter(v => v != null);
    if (!lat.length) {
      return el('div', { class: 'faint small' }, '这段时间没有成功记录');
    }
    const W = 520, H = 132, PL = 34, PR = 8, PT = 10, PB = 20;
    const iw = W - PL - PR, ih = H - PT - PB;
    const maxL = Math.max(...lat) * 1.15;
    const minL = Math.min(...lat) * 0.85;
    const span = Math.max(1, maxL - minL);
    const x = (i) => PL + (i / Math.max(1, bs.length - 1)) * iw;
    const y = (v) => PT + ih - ((v - minL) / span) * ih;

    const svgNS = 'http://www.w3.org/2000/svg';
    const elNS = (t, a) => { const e = document.createElementNS(svgNS, t); for (const k in a) e.setAttribute(k, a[k]); return e; };
    const svg = elNS('svg', { viewBox: `0 0 ${W} ${H}`, class: 'trend-svg' });

    // 网格 + 纵轴标签
    for (let g = 0; g <= 3; g++) {
      const yy = PT + (ih / 3) * g;
      svg.append(elNS('line', { x1: PL, y1: yy, x2: W - PR, y2: yy, class: 'grid-line' }));
      const v = Math.round(maxL - (span / 3) * g);
      const tx = elNS('text', { x: PL - 5, y: yy + 3.5, class: 'axis-txt', 'text-anchor': 'end' });
      tx.textContent = v;
      svg.append(tx);
    }

    // 成功率柱（背景，越高越绿）
    bs.forEach((b, i) => {
      if (b.rate == null) return;
      const bh = (b.rate / 100) * ih * 0.55;
      svg.append(elNS('rect', {
        x: x(i) - 3, y: PT + ih - bh, width: 6, height: bh,
        fill: b.rate >= 90 ? 'var(--l-fast)' : b.rate >= 50 ? 'var(--l-mid)' : 'var(--l-fail)',
        opacity: '0.16',
      }));
    });

    // 延迟折线
    let d = '', pen = false;
    bs.forEach((b, i) => {
      if (b.avg == null) { pen = false; return; }
      d += (pen ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(b.avg).toFixed(1) + ' ';
      pen = true;
    });
    if (d) {
      svg.append(elNS('path', { d, fill: 'none', stroke: 'var(--accent)', 'stroke-width': '2',
        'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
      // 数据点
      bs.forEach((b, i) => {
        if (b.avg == null) return;
        svg.append(elNS('circle', { cx: x(i), cy: y(b.avg), r: 2.2, fill: 'var(--accent)' }));
      });
    }

    const okCnt = bs.filter(b => b.rate != null && b.rate > 0).length;
    const avgAll = Math.round(lat.reduce((a, b) => a + b, 0) / lat.length);
    const bestAll = Math.min(...bs.map(b => b.best).filter(v => v != null));

    return el('div', {},
      el('div', { class: 'trend-wrap' }, svg),
      el('div', { class: 'trend-legend' },
        el('span', {}, el('i', { class: 'tl-line' }), '平均延迟'),
        el('span', {}, el('i', { class: 'tl-bar' }), '成功率'),
        el('span', { class: 'spacer' }),
        el('span', { class: 'mono' }, `均 ${avgAll}ms · 最佳 ${bestAll}ms · ${okCnt}/${bs.length} 时段有数据`)));
  }

  async function openDetail(id) {
    const data = await api(`/api/nodes/${id}`).catch(() => null);
    if (!data) return;
    const { node, events, trend } = data;
    const targets = (state.data.targets || []).filter(t => t.enabled);
    drawer(`${flag(node.cc)} ${node.name}`, (body) => {
      body.append(
        el('div', { class: 'drawer-sec' },
          el('h4', {}, '当前矩阵'),
          el('div', { style: { display: 'flex', gap: '10px', flexWrap: 'wrap' } },
            ...targets.map(t => {
              const v = node.per_target[t.id];
              return el('span', { style: { display: 'inline-flex', alignItems: 'center', gap: '5px' } },
                targetIcon(t.url, 16),
                el('span', { class: 'xsmall faint' }, t.name),
                v ? (v.ok ? latBadge(v.ms) : el('span', { class: 'lat fail' }, '✕'))
                  : el('span', { class: 'lat na' }, '·'));
            }),
            el('span', { style: { display: 'inline-flex', alignItems: 'center', gap: '5px' } },
              el('span', { class: 'xsmall faint' }, '最佳'),
              latBadge(node.best_latency)))),
        el('div', { class: 'drawer-sec' },
          el('h4', {}, '近 7 天趋势'),
          trendChart(node, trend)),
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
