/* ==========================================================================
   page: 节点池 — 多维筛选 / 排序 / 批量 / 详情
   ========================================================================== */

import { $, $$, el, esc, icon, api, flag, fmtDelay, fmtSpeed, ago, toast,
  gradeOf, parseJson, delayClass, UNLOCKS, copy } from '../core.js';
import * as M from '../motion.js';
import { pageHead, btn, gradeBadge, latencyCell, unlockBadges, seg, empty,
  iconBtn, copyBtn, confirmDialog, openModal } from '../ui.js';
import nodeDetail from './node-detail.js';
import { toLink } from '../link.js';

const F = {
  only: 'alive', sort: 'score', q: '', cc: '', type: '', grade: '', minScore: 0, unlock: '',
};
let selected = new Set();

export default {
  async render() {
    const qs = new URLSearchParams({
      only: F.only, sort: F.sort, q: F.q, cc: F.cc,
      type: F.type, grade: F.grade, min_score: String(F.minScore), unlock: F.unlock,
      limit: '300',
    });
    const d = await api('/nodes?' + qs.toString());

    const root = el('div', { class: 'page' });

    root.appendChild(pageHead({
      eyebrow: 'NODES / POOL',
      title: '节点池',
      sub: `${d.total} 个匹配`,
      actions: [
        btn('导出当前', { kind: 'ghost', iconName: 'download', small: true, onClick: () => {
          const u = new URLSearchParams({ fmt: 'clash' });
          if (F.minScore) u.set('min_score', String(F.minScore));
          if (F.grade) u.set('grade', F.grade);
          window.open('/api/export?' + u.toString(), '_blank');
        } }),
      ],
    }));

    /* ---------------- 筛选栏 ---------------- */
    const bar = el('div', { class: 'filter-bar', 'data-reveal': '' });

    // 分组切换
    const onlySeg = seg([
      ['alive', '可用'], ['fav', '收藏'], ['dead', '僵死'], ['blocked', '拉黑'], ['all', '全部'],
    ], F.only, v => { F.only = v; selected.clear(); rerender(); });

    // 搜索
    const search = el('div', { class: 'searchbox', style: { width: '220px' } });
    const sin = el('input', {
      class: 'input', type: 'search', placeholder: '搜索名称 / 地址 / 备注',
      value: F.q,
    });
    sin.addEventListener('input', debounce(() => { F.q = sin.value; rerender(); }, 300));
    search.innerHTML = icon('search');
    search.append(sin);

    // 排序
    const sortSel = el('select', { class: 'select', style: { width: '120px' } });
    [['score', '综合分'], ['delay', '延迟'], ['speed', '速度'], ['stability', '稳定性'], ['alive', '存活轮次'], ['recent', '最近存活'], ['name', '名称']]
      .forEach(([v, l]) => {
        const o = el('option', { value: v }, l);
        if (F.sort === v) o.selected = true;
        sortSel.appendChild(o);
      });
    sortSel.onchange = () => { F.sort = sortSel.value; rerender(); };

    // 等级
    const gradeSel = el('select', { class: 'select', style: { width: '100px' } });
    [['', '全部等级'], ['S', 'S 级'], ['A', 'A 级'], ['B', 'B 级'], ['C', 'C 级']].forEach(([v, l]) => {
      const o = el('option', { value: v }, l);
      if (F.grade === v) o.selected = true;
      gradeSel.appendChild(o);
    });
    gradeSel.onchange = () => { F.grade = gradeSel.value; rerender(); };

    // 地区
    const ccSel = el('select', { class: 'select', style: { width: '110px' } });
    ccSel.appendChild(el('option', { value: '' }, '全部地区'));
    d.facets.cc.forEach(c => {
      const o = el('option', { value: c.cc }, `${flag(c.cc)} ${c.cc} (${c.n})`);
      if (F.cc === c.cc) o.selected = true;
      ccSel.appendChild(o);
    });
    ccSel.onchange = () => { F.cc = ccSel.value; rerender(); };

    // 协议
    const typeSel = el('select', { class: 'select', style: { width: '104px' } });
    typeSel.appendChild(el('option', { value: '' }, '全部协议'));
    d.facets.type.forEach(t => {
      const o = el('option', { value: t.type }, `${t.type} (${t.n})`);
      if (F.type === t.type) o.selected = true;
      typeSel.appendChild(o);
    });
    typeSel.onchange = () => { F.type = typeSel.value; rerender(); };

    // 解锁筛选
    const unlSel = el('select', { class: 'select', style: { width: '112px' } });
    unlSel.appendChild(el('option', { value: '' }, '解锁不限'));
    UNLOCKS.forEach(u => {
      const o = el('option', { value: u.key }, `解锁 ${u.label}`);
      if (F.unlock === u.key) o.selected = true;
      unlSel.appendChild(o);
    });
    unlSel.onchange = () => { F.unlock = unlSel.value; rerender(); };

    const resetBtn = btn('重置', { kind: 'ghost', small: true, onClick: () => {
      Object.assign(F, { only: 'alive', sort: 'score', q: '', cc: '', type: '', grade: '', minScore: 0, unlock: '' });
      rerender();
    } });

    bar.append(onlySeg, search, sortSel, gradeSel, ccSel, typeSel, unlSel, el('div', { class: 'spacer' }), resetBtn);
    root.appendChild(bar);

    /* ---------------- 批量操作条 ---------------- */
    const bulk = el('div', { class: 'bulkbar', hidden: true });
    root.appendChild(bulk);

    /* ---------------- 表格 ---------------- */
    let wrap = el('div', { class: 'tablewrap', 'data-reveal': '' });
    wrap.appendChild(buildTable(d, rerender, bulk));
    root.appendChild(wrap);

    // 数量提示
    if (d.total > d.items.length) {
      const more = el('div', { class: 'faint', style: { fontSize: '11px', textAlign: 'center', padding: '10px' } },
        `显示前 ${d.items.length} 条，共 ${d.total} 条。用筛选缩小范围。`);
      root.appendChild(more);
    }

    /* ---------------- 重渲染（局部） ---------------- */
    async function rerender() {
      const qs2 = new URLSearchParams({
        only: F.only, sort: F.sort, q: F.q, cc: F.cc,
        type: F.type, grade: F.grade, min_score: String(F.minScore), unlock: F.unlock,
        limit: '300',
      });
      const nd = await api('/nodes?' + qs2.toString());
      const scroller = $('#view');
      const y = scroller.scrollTop;
      const newWrap = el('div', { class: 'tablewrap' });
      newWrap.appendChild(buildTable(nd, rerender, bulk));
      wrap.replaceWith(newWrap);
      wrap = newWrap;
      const cnt = root.querySelector('.page-title .pt-sub');
      if (cnt) cnt.textContent = `${nd.total} 个匹配`;
      M.staggerIn([...newWrap.querySelectorAll('tbody tr')], { y: 6, stagger: .012, duration: .34 });
      scroller.scrollTop = y;
      // 重建 facets
      rebuildFacets(nd);
    }

    function rebuildFacets(nd) {
      // 只在地区/协议变化时重建，避免丢失选择
      const ccCur = ccSel.value, typeCur = typeSel.value;
      ccSel.innerHTML = '';
      ccSel.appendChild(el('option', { value: '' }, '全部地区'));
      nd.facets.cc.forEach(c => {
        const o = el('option', { value: c.cc }, `${flag(c.cc)} ${c.cc} (${c.n})`);
        if (ccCur === c.cc) o.selected = true;
        ccSel.appendChild(o);
      });
      typeSel.innerHTML = '';
      typeSel.appendChild(el('option', { value: '' }, '全部协议'));
      nd.facets.type.forEach(t => {
        const o = el('option', { value: t.type }, `${t.type} (${t.n})`);
        if (typeCur === t.type) o.selected = true;
        typeSel.appendChild(o);
      });
    }

    return root;
  }
};

/* ---------------- 构建表格 ---------------- */
function buildTable(d, rerender, bulkbar) {
  const holder = el('div');

  if (!d.items.length) {
    holder.appendChild(empty({
      iconName: 'radar', title: '没有符合条件的节点',
      desc: '试试放宽筛选，或点左下角「立即采集」抓一批新节点回来。'
    }));
    return holder;
  }

  const scroll = el('div', { class: 'table-scroll' });
  const table = el('table');
  table.innerHTML = `
    <thead>
      <tr>
        <th style="width:32px"><input type="checkbox" class="chk" id="chkAll" aria-label="全选"></th>
        <th style="width:32px"></th>
        <th style="width:96px">等级</th>
        <th>节点</th>
        <th style="width:86px">协议</th>
        <th style="width:92px">地区</th>
        <th style="width:98px">延迟</th>
        <th style="width:86px">速度</th>
        <th style="width:86px">稳定性</th>
        <th style="width:112px">解锁</th>
        <th style="width:96px">最近存活</th>
        <th style="width:96px"></th>
      </tr>
    </thead>
    <tbody></tbody>`;

  const tbody = table.querySelector('tbody');
  d.items.forEach((n, i) => {
    const tr = el('tr', {
      class: `${n.favorite ? 'is-fav' : ''} ${n.dead_streak > 0 ? 'is-dead' : ''}`,
      'data-fp': n.fp,
    });
    tr.innerHTML = `
      <td><input type="checkbox" class="chk rowchk" data-fp="${n.fp}" aria-label="选择 ${esc(n.name)}"></td>
      <td>${favCell(n).outerHTML}</td>
      <td>${gradeBadge(n.score, '').outerHTML}</td>
      <td>
        <div class="node-name">
          <span class="node-flag">${flag(n.cc)}</span>
          <div style="min-width:0">
            <div class="nm-txt">${esc(n.name)} ${n.favorite ? '<span class="pill fav" style="margin-left:4px">锁定</span>' : ''}</div>
            <div class="node-sub">${esc(n.server)}:${n.port}${n.note ? ' · ' + esc(n.note.slice(0, 24)) : ''}</div>
          </div>
        </div>
      </td>
      <td><span class="pill mute plain">${esc(n.type)}</span></td>
      <td><span class="mono" style="font-size:11px">${esc(n.cc || 'XX')}</span></td>
      <td>${latencyCell(n.delay).outerHTML}</td>
      <td class="num-cell ${n.speed > 3 ? 'acid' : ''}">${n.speed > 0 ? fmtSpeed(n.speed) + ' Mb' : '—'}</td>
      <td class="num-cell">${n.s_stability ? Math.round(n.s_stability * 100) + '%' : '—'}</td>
      <td>${unlockBadges(n.unlock_json).outerHTML}</td>
      <td class="num-cell dim">${n.last_alive ? ago(n.last_alive) : '—'}</td>
      <td></td>`;

    // 操作按钮
    const acts = el('div', { class: 'row-acts' });
    acts.append(
      iconBtn('copy', { title: '复制链接', onClick: () => {
        try {
          const link = toLink(JSON.parse(n.proxy), n.name);
          copy(link, '节点链接已复制');
        } catch { toast('复制失败', 'err'); }
      } }),
      iconBtn(n.blocked ? 'check' : 'block', {
        title: n.blocked ? '取消拉黑' : '拉黑', onClick: async () => {
          await api('/nodes/' + encodeURIComponent(n.fp), { method: 'PATCH', body: { blocked: !n.blocked } });
          toast(n.blocked ? '已取消拉黑' : '已拉黑');
          rerender();
        }
      }),
    );
    tr.querySelector('td:last-child').appendChild(acts);

    // 点行打开详情
    tr.addEventListener('click', async e => {
      if (e.target.closest('input, button')) return;
      try { await nodeDetail.open(n.fp); }
      catch (err) { console.error(err); toast('打开详情失败：' + err.message, 'err'); }
    });

    // 收藏点击
    const fav = tr.querySelector('[data-act=fav]');
    if (fav) fav.onclick = async (e) => {
      e.stopPropagation();
      await api('/nodes/' + encodeURIComponent(n.fp), { method: 'PATCH', body: { favorite: !n.favorite } });
      toast(n.favorite ? '已取消收藏' : '已收藏锁定');
      rerender();
    };

    tbody.appendChild(tr);
  });

  scroll.appendChild(table);
  holder.appendChild(scroll);

  // 选择逻辑（同步绑定——事件绑定不能依赖 rAF，后台标签页 rAF 会冻结）
  {
    const chkAll = table.querySelector('#chkAll');
    const rows = [...table.querySelectorAll('.rowchk')];
    const updateBulk = () => {
      const n = selected.size;
      bulkbar.hidden = n === 0;
      if (n) {
        bulkbar.innerHTML = `<span>已选择 <b class="mono">${n}</b> 个节点</span>`;
        ['收藏', '取消收藏', '拉黑', '删除'].forEach((label, i) => {
          const acts = ['favorite', 'unfavorite', 'block', 'delete'];
          const b = btn(label, {
            kind: i === 3 ? 'danger' : 'ghost', small: true,
            onClick: async () => {
              if (acts[i] === 'delete') {
                confirmDialog({
                  title: '批量删除', message: `将删除 ${n} 个节点，不可撤销。`, danger: true, okText: '删除',
                  onOk: async () => {
                    await api('/nodes/bulk', { method: 'POST', body: { action: 'delete', fps: [...selected] } });
                    selected.clear(); toast('已删除'); rerender();
                  }
                });
                return;
              }
              await api('/nodes/bulk', { method: 'POST', body: { action: acts[i], fps: [...selected] } });
              toast('已处理 ' + n + ' 个节点'); selected.clear(); rerender();
            }
          });
          bulkbar.appendChild(b);
        });
        const clear = btn('取消选择', { kind: 'ghost', small: true, onClick: () => {
          selected.clear(); rows.forEach(r => r.checked = false); if (chkAll) chkAll.checked = false; updateBulk();
        } });
        bulkbar.appendChild(clear);
      }
    };

    rows.forEach(r => {
      r.checked = selected.has(r.dataset.fp);
      r.onchange = () => {
        if (r.checked) selected.add(r.dataset.fp); else selected.delete(r.dataset.fp);
        if (chkAll) chkAll.checked = rows.length > 0 && rows.every(x => x.checked);
        updateBulk();
      };
    });
    if (chkAll) chkAll.onchange = () => {
      rows.forEach(r => {
        r.checked = chkAll.checked;
        if (r.checked) selected.add(r.dataset.fp); else selected.delete(r.dataset.fp);
      });
      updateBulk();
    };
    updateBulk();
    M.staggerIn([...tbody.querySelectorAll('tr')], { y: 8, stagger: .014, duration: .38 });
  };

  return holder;
}

function favCell(n) {
  const s = el('button', {
    class: `act-btn star ${n.favorite ? 'on' : ''}`,
    'data-act': 'fav',
    title: n.favorite ? '取消收藏' : '收藏（永久锁定）',
    'aria-label': n.favorite ? '取消收藏' : '收藏',
  });
  s.innerHTML = `<svg viewBox="0 0 24 24" fill="${n.favorite ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.6"><path d="M12 3.4l2.5 5.3 5.8.8-4.2 4.1 1 5.8-5.1-2.8-5.1 2.8 1-5.8L3.7 9.5l5.8-.8L12 3.4z"/></svg>`;
  return s;
}

function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}
