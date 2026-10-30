/* ==========================================================================
   page: 收藏库 — 卡片流，把好节点当资产经营
   ========================================================================== */

import { el, esc, icon, api, flag, fmtDelay, fmtSpeed, ago, toast,
  parseJson, gradeOf } from '../core.js';
import * as M from '../motion.js';
import { pageHead, btn, gradeBadge, unlockBadges, empty, copyBtn, confirmDialog,
  iconBtn, latencyCell } from '../ui.js';
import nodeDetail from './node-detail.js';
import { toLink } from '../link.js';
import { copy } from '../core.js';

export default {
  async render() {
    const d = await api('/nodes?only=fav&sort=score&limit=300');
    const root = el('div', { class: 'page' });

    const alive = d.items.filter(n => n.dead_streak === 0).length;
    const dead = d.items.length - alive;

    root.appendChild(pageHead({
      eyebrow: 'VAULT / LOCKED',
      title: '收藏库',
      sub: `${d.total} 个锁定`,
      desc: '收藏的节点不参与自动清理。失效后仍会保留并标记僵死，你能随时知道它什么时候掉线。',
      actions: [
        btn('导出收藏', { kind: 'ghost', iconName: 'download', small: true, onClick: () => window.open('/api/export?fmt=clash', '_blank') }),
      ],
    }));

    // 概览条
    const stats = el('div', { class: 'grid g4', 'data-reveal': '' });
    [
      { l: '在线', v: alive, c: 'acid', i: 'zap' },
      { l: '僵死', v: dead, c: 'mg', i: 'block' },
      { l: '平均分', v: d.items.length ? Math.round(d.items.reduce((a, b) => a + (b.score || 0), 0) / d.items.length) : 0, c: '', i: 'shield' },
      { l: '最佳延迟', v: (() => {
        const ds = d.items.filter(n => n.delay > 0).map(n => n.delay);
        return ds.length ? Math.min(...ds) + 'ms' : '—';
      })(), c: 'cy', i: 'gauge' },
    ].forEach(s => {
      const c = el('div', { class: 'card kpi' });
      c.innerHTML = `
        <div class="kpi-top"><span class="kpi-label">${s.l}</span><span class="kpi-ico">${icon(s.i)}</span></div>
        <div class="kpi-val ${s.c}" style="font-size:28px">${s.v}</div>`;
      stats.appendChild(c);
    });
    root.appendChild(stats);

    if (!d.items.length) {
      root.appendChild(empty({
        iconName: 'star', title: '收藏库还是空的',
        desc: '在节点池点星标，或设置里开启「连续存活 N 轮自动收藏」，好节点会自动沉淀到这里。',
        action: { label: '去节点池', onClick: () => location.hash = '#/nodes' },
      }));
      return root;
    }

    // 卡片流
    const grid = el('div', { class: 'vault-grid', 'data-reveal': '' });
    d.items.forEach(n => {
      const card = el('div', { class: `vault-card ${n.dead_streak > 0 ? 'dead' : ''}` });
      const unlock = parseJson(n.unlock_json, {});
      const unlockCount = Object.values(unlock).filter(Boolean).length;

      card.innerHTML = `
        <div class="vc-hd">
          ${gradeBadge(n.score, 'lg').outerHTML}
          <div class="vc-main">
            <div class="vc-nm">${flag(n.cc)} ${esc(n.name)}</div>
            <div class="vc-sub">
              <span>${esc(n.type)}</span><span>·</span>
              <span>${esc(n.server)}</span>
            </div>
          </div>
          ${n.dead_streak > 0 ? '<span class="pill crit">僵死</span>' : '<span class="pill ok">在线</span>'}
        </div>
        <div class="vc-stats">
          <div class="vc-stat"><span class="k">延迟</span><span class="v">${fmtDelay(n.delay)}</span></div>
          <div class="vc-stat"><span class="k">速度</span><span class="v">${n.speed > 0 ? fmtSpeed(n.speed) : '—'}</span></div>
          <div class="vc-stat"><span class="k">存活</span><span class="v">${n.alive_streak}<span style="font-size:9px;color:var(--tx-4)"> 轮</span></span></div>
        </div>
        <div>
          <div class="hstack" style="justify-content:space-between;margin-bottom:6px">
            <span class="faint mono" style="font-size:8.5px;letter-spacing:.1em">UNLOCK ${unlockCount}/${5}</span>
            ${unlockBadges(n.unlock_json).outerHTML}
          </div>
          <div class="mini-bar"><i style="width:${Math.round((n.score || 0))}%"></i></div>
        </div>
        <div class="vc-foot">
          <span class="vc-note">${n.note ? esc(n.note) : (n.last_alive ? '最后在线 ' + ago(n.last_alive) : '从未在线')}</span>
          <div class="hstack" style="gap:2px">
            ${iconBtn('copy', { title: '复制链接', onClick: (e) => {
              try { copy(toLink(JSON.parse(n.proxy), n.name), '链接已复制'); }
              catch { toast('复制失败', 'err'); }
            } }).outerHTML}
            ${iconBtn('star', { title: '取消收藏', cls: 'on', onClick: async () => {
              await api('/nodes/' + encodeURIComponent(n.fp), { method: 'PATCH', body: { favorite: false } });
              toast('已取消收藏'); card.remove();
            } }).outerHTML}
          </div>
        </div>`;

      // 重新绑定（因为用了 innerHTML）
      const [copyB, unstarB] = card.querySelectorAll('.vc-foot .act-btn');
      copyB.onclick = (e) => {
        e.stopPropagation();
        try { copy(toLink(JSON.parse(n.proxy), n.name), '链接已复制'); }
        catch { toast('复制失败', 'err'); }
      };
      unstarB.onclick = async (e) => {
        e.stopPropagation();
        await api('/nodes/' + encodeURIComponent(n.fp), { method: 'PATCH', body: { favorite: false } });
        toast('已取消收藏');
        // 动画 + 兜底：onComplete 在后台/节流环境不可靠
        let removed = false;
        const rm = () => { if (!removed) { removed = true; card.remove(); } };
        if (window.gsap && !M.REDUCED && !M.pageHidden() && !document.hidden) {
          gsap.to(card, { scale: .9, autoAlpha: 0, duration: .3, ease: 'power2.in', onComplete: rm });
          setTimeout(rm, 450);
        } else rm();
      };

      card.onclick = async () => {
        try { await nodeDetail.open(n.fp); }
        catch (e) { console.error(e); toast('打开详情失败：' + e.message, 'err'); }
      };
      grid.appendChild(card);
    });
    root.appendChild(grid);

    requestAnimationFrame(() => {
      M.staggerIn([...grid.children], { y: 18, stagger: .045, duration: .55 });
    });

    return root;
  }
};
