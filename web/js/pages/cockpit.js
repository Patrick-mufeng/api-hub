/* ==========================================================================
   page: 驾驶舱 — 健康度 / 水位 / 漏斗 / 趋势 / TOP / 告警
   ========================================================================== */

import { $, el, esc, icon, api, flag, fmtDelay, fmtSpeed, ago, until,
  fmtClock, parseJson, gradeOf, healthState, UNLOCKS } from '../core.js';
import * as M from '../motion.js';
import { pageHead, btn, gradeBadge, latencyCell, unlockBadges, lineChart,
  distRows, empty } from '../ui.js';
import nodeDetail from './node-detail.js';

export default {
  async render() {
    const [d, mon] = await Promise.all([
      api('/overview'),
      api('/monitor?days=2').catch(() => ({ series: [] })),
    ]);

    const root = el('div', { class: 'page' });
    const hs = healthState(d.health);

    /* ---------------- 页头 ---------------- */
    root.appendChild(pageHead({
      eyebrow: 'COCKPIT / LIVE',
      title: '驾驶舱',
      sub: d.last_run ? `本轮 ${ago(d.last_run.finished || d.last_run.started)}` : '尚未运行',
      desc: '',
      actions: [
        btn('导出 Clash', { kind: 'ghost', iconName: 'download', small: true, onClick: () => window.open('/api/export?fmt=clash', '_blank') }),
        btn('导出 Base64', { kind: 'ghost', iconName: 'download', small: true, onClick: () => window.open('/api/export?fmt=base64', '_blank') }),
      ],
    }));

    /* ---------------- HERO ---------------- */
    const hero = el('div', { class: 'cockpit-hero', 'data-reveal': '' });

    // 健康度
    const health = el('div', { class: 'card health-card' });
    const ringPct = Math.max(0, Math.min(100, d.health));
    const C = 2 * Math.PI * 66;
    health.innerHTML = `
      <div class="health-ring-wrap">
        <svg class="health-ring" viewBox="0 0 158 158">
          <defs><linearGradient id="healthGrad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#0D9488"/><stop offset="100%" stop-color="#2563EB"/>
          </linearGradient></defs>
          <circle class="track" cx="79" cy="79" r="66" fill="none" stroke-width="5"/>
          <g class="ticks">
            ${Array.from({ length: 60 }).map((_, i) => {
              const a = (Math.PI * 2 * i) / 60 - Math.PI / 2;
              const r1 = 74, r2 = i % 5 === 0 ? 79 : 76.5;
              return `<line class="tick" x1="${79 + Math.cos(a) * r1}" y1="${79 + Math.sin(a) * r1}"
                x2="${79 + Math.cos(a) * r2}" y2="${79 + Math.sin(a) * r2}" stroke-width="1"/>`;
            }).join('')}
          </g>
          <circle class="prog ${hs.cls}" cx="79" cy="79" r="66" fill="none" stroke-width="5"
            stroke-dasharray="${C}" stroke-dashoffset="${C}"/>
        </svg>
        <div class="health-center">
          <div class="health-num" id="healthNum">0</div>
          <div class="health-lbl">HEALTH</div>
          <div class="health-state" style="color:${hs.color}"><i style="background:${hs.color}"></i>${hs.label}</div>
        </div>
      </div>
      <div class="health-meta">
        <div class="hm"><b>${d.alive}</b><span>可用</span></div>
        <div class="hm"><b>${Math.round(d.avg_score)}</b><span>均分</span></div>
        <div class="hm"><b>${d.unread_alerts}</b><span>告警</span></div>
      </div>`;
    hero.appendChild(health);

    // 漏斗 + KPI
    const right = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '14px', minWidth: '0' } });

    // KPI 行
    const kpis = el('div', { class: 'grid g4', style: { gap: '12px' } });
    const kpiDefs = [
      { label: 'ALIVE', val: d.alive, unit: '个', foot: `共 ${d.total} 个 · 存活率 ${d.total ? Math.round(d.alive / d.total * 100) : 0}%`, delta: d.delta, ico: 'layers' },
      { label: 'VAULT', val: d.favorite, unit: '个', foot: '永久锁定 · 不参与清理', ico: 'star', cls: 'acid' },
      { label: 'AVG SCORE', val: Math.round(d.avg_score), unit: '分', foot: '五维加权 · 证据置信度校正', ico: 'shield' },
      { label: 'AVG DELAY', val: d.avg_delay, unit: 'ms', foot: '仅统计存活节点', ico: 'gauge' },
    ];
    kpiDefs.forEach((k, i) => {
      const c = el('div', { class: 'card kpi', 'data-reveal': '' });
      c.innerHTML = `
        <div class="kpi-top">
          <span class="kpi-label">${k.label}</span>
          <span class="kpi-ico">${icon(k.ico)}</span>
        </div>
        <div class="kpi-val ${k.cls || ''}"><span data-count="${k.val}" data-dec="0">0</span><span class="u">${k.unit}</span></div>
        <div class="kpi-foot">
          ${k.delta != null ? `<span class="delta ${k.delta > 0 ? 'up' : k.delta < 0 ? 'down' : 'flat'}">${k.delta > 0 ? '▲' : k.delta < 0 ? '▼' : '—'} ${Math.abs(k.delta)}</span>` : ''}
          <span>${k.foot}</span>
        </div>`;
      kpis.appendChild(c);
    });
    right.appendChild(kpis);

    // 漏斗
    const last = d.last_run;
    const funnel = el('div', { class: 'card', 'data-reveal': '' });
    const fVals = [
      { k: '原始', v: last?.raw_count || 0, cls: 'f1' },
      { k: '去重', v: last?.uniq_count || 0, cls: 'f2' },
      { k: 'TCP', v: last?.tcp_count || 0, cls: 'f3' },
      { k: '真实可用', v: last?.live_count || 0, cls: 'f4' },
      { k: '深度探测', v: last?.deep_count || 0, cls: 'f5' },
    ];
    const fMax = Math.max(1, ...fVals.map(x => x.v));
    funnel.innerHTML = `
      <div class="card-hd">
        <div class="ch-title"><span class="ch-ico">${icon('filter')}</span>本轮漏斗</div>
        <div class="ch-meta">${last ? `#${last.id} · ${last.trigger === 'schedule' ? '自动' : '手动'} · ${last.status}` : '暂无运行'}</div>
      </div>
      <div class="funnel">
        ${fVals.map(x => `
          <div class="fn-row ${x.cls}">
            <span class="fn-k">${x.k}</span>
            <span class="fn-t"><i data-w="${Math.max(2.2, x.v / fMax * 100).toFixed(2)}" style="width:0"></i></span>
            <span class="fn-v" data-count="${x.v}">0</span>
          </div>`).join('')}
      </div>`;
    right.appendChild(funnel);
    hero.appendChild(right);
    root.appendChild(hero);

    /* ---------------- 趋势 + TOP ---------------- */
    const mid = el('div', { class: 'grid g-3-2', 'data-reveal': '' });

    // 趋势
    const trendCard = el('div', { class: 'card trend-card' });
    trendCard.innerHTML = `
      <div class="card-hd">
        <div class="ch-title"><span class="ch-ico">${icon('wave')}</span>可用节点趋势</div>
        <div class="ch-meta" id="trendMeta">近 48 小时</div>
      </div>`;
    const trendBody = el('div', { class: 'trend-wrap' });
    let series = (mon.series || []).filter(s => s.checked > 0);
    let trendByRun = false;
    if (series.length < 2 && (d.runs || []).length >= 2) {
      // 小时聚合点不足时退化为「按运行轮次」，保证有记录就有走势
      series = d.runs.slice().reverse().map(r => ({
        t: r.finished || r.started, alive: r.live_count, delay: 0, checked: 1,
      }));
      trendByRun = true;
    }
    if (series.length >= 2) {
      const svg = lineChart(series.map(s => ({ t: s.t, alive: s.alive, delay: s.delay })), {
        w: 760, h: 148, second: !trendByRun && series.some(s => s.delay > 0),
      });
      trendBody.appendChild(svg);
      const tip = el('div', { class: 'trend-tip' });
      trendBody.appendChild(tip);
      svg.addEventListener('mousemove', e => {
        const r = svg.getBoundingClientRect();
        const pct = (e.clientX - r.left) / r.width;
        const pts = svg._points;
        if (!pts) return;
        const idx = Math.max(0, Math.min(pts.length - 1, Math.round(pct * (pts.length - 1))));
        const p = pts[idx];
        tip.innerHTML = `<div class="tt-row"><span>${new Date(p.t * 1000).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })}</span></div>
          <div class="tt-row"><span>存活</span><b class="acid">${p.alive}</b></div>
          <div class="tt-row"><span>延迟</span><b>${p.delay || '—'}ms</b></div>`;
        tip.style.left = (pct * 100) + '%';
        tip.style.top = '20px';
        tip.style.opacity = '1';
      });
      svg.addEventListener('mouseleave', () => { tip.style.opacity = '0'; });
      const meta = trendCard.querySelector('#trendMeta');
      if (meta) meta.textContent = trendByRun ? `近 ${series.length} 轮` : '近 48 小时';
    } else {
      trendBody.appendChild(empty({ iconName: 'wave', title: '还没有足够的趋势数据', desc: '跑过两轮以上采集后，这里会显示可用节点的走势。' }));
    }
    trendCard.appendChild(trendBody);
    mid.appendChild(trendCard);

    // TOP 榜
    const topCard = el('div', { class: 'card' });
    topCard.innerHTML = `
      <div class="card-hd">
        <div class="ch-title"><span class="ch-ico">${icon('zap')}</span>TOP 节点</div>
        <div class="ch-meta">按综合分</div>
      </div>`;
    const topList = el('div', { class: 'top-list' });
    if (d.top.length) {
      d.top.forEach((n, i) => {
        n._rank = String(i + 1).padStart(2, '0');
        const row = el('div', { class: 'top-item' });
        row.innerHTML = `
          <div class="top-rank">${n._rank}</div>
          <span class="node-flag">${flag(n.cc)}</span>
          <div class="top-main">
            <div class="top-nm">${esc(n.name)}</div>
            <div class="top-sub">${esc(n.type)} · ${fmtDelay(n.delay)} · 存活 ${n.alive_streak} 轮</div>
          </div>
          ${unlockBadges(n.unlock_json).outerHTML}
          <span class="top-score">${Math.round(n.score)}</span>
        `;
        row.onclick = async () => {
          try { await nodeDetail.open(n.fp); }
          catch (e) { console.error(e); toast('打开详情失败：' + e.message, 'err'); }
        };
        topList.appendChild(row);
      });
    } else {
      topList.appendChild(empty({ iconName: 'zap', title: '还没有评分节点', desc: '跑一轮采集，深度探测会自动给节点打分。' }));
    }
    topCard.appendChild(topList);
    mid.appendChild(topCard);
    root.appendChild(mid);

    /* ---------------- 分布 + 协议 + 告警 ---------------- */
    const bottom = el('div', { class: 'grid g3', 'data-reveal': '' });

    const ccCard = el('div', { class: 'card' });
    ccCard.innerHTML = `<div class="card-hd"><div class="ch-title"><span class="ch-ico">${icon('globe')}</span>地区分布</div><div class="ch-meta">${d.countries.length} 个地区</div></div>`;
    const ccBody = el('div', { class: 'card-bd tight' });
    if (d.countries.length) ccBody.appendChild(distRows(d.countries));
    else ccBody.appendChild(empty({ iconName: 'globe', title: '暂无数据' }));
    ccCard.appendChild(ccBody);
    bottom.appendChild(ccCard);

    const typeCard = el('div', { class: 'card' });
    typeCard.innerHTML = `<div class="card-hd"><div class="ch-title"><span class="ch-ico">${icon('layers')}</span>协议构成</div><div class="ch-meta">${d.types.length} 种</div></div>`;
    const typeBody = el('div', { class: 'card-bd tight' });
    if (d.types.length) typeBody.appendChild(distRows(d.types, { key: 'type' }));
    else typeBody.appendChild(empty({ iconName: 'layers', title: '暂无数据' }));
    typeCard.appendChild(typeBody);
    bottom.appendChild(typeCard);

    const alertCard = el('div', { class: 'card' });
    alertCard.innerHTML = `
      <div class="card-hd">
        <div class="ch-title"><span class="ch-ico">${icon('bell')}</span>最近告警</div>
        <div class="ch-meta">${d.unread_alerts} 未读</div>
      </div>`;
    if (d.recent_alerts.length) {
      const strip = el('div', { class: 'alert-strip', style: { border: '0', borderRadius: '0' } });
      d.recent_alerts.slice(0, 4).forEach(a => {
        const it = el('div', { class: `as-item ${a.level === 'critical' ? 'crit' : a.level === 'warn' ? 'warn' : 'info'}` });
        it.innerHTML = `
          <span class="as-ico">${icon(a.level === 'critical' ? 'alert' : a.level === 'warn' ? 'alert' : 'info')}</span>
          <div class="as-main">
            <div class="as-title">${esc(a.title)}</div>
            <div class="as-meta">${ago(a.ts)}</div>
          </div>`;
        it.onclick = async () => {
          if (!a.acked) { await api('/alerts/ack', { method: 'POST', body: { ids: [a.id] } }); }
        };
        strip.appendChild(it);
      });
      alertCard.appendChild(strip);
    } else {
      const b = el('div', { class: 'card-bd' });
      b.innerHTML = `<div class="banner acid"><span class="b-ico">${icon('check')}</span><div>一切正常，没有待处理告警。</div></div>`;
      alertCard.appendChild(b);
    }
    bottom.appendChild(alertCard);
    root.appendChild(bottom);

    /* ---------------- 动效 ---------------- */
    requestAnimationFrame(() => {
      // 数字 / 条形：统一水合，静态模式下直接落终值
      M.fillNumbers(root);

      if (M.REDUCED || !window.gsap) {
        const hn = document.getElementById('healthNum');
        if (hn) hn.textContent = Math.round(d.health);
        const prog = root.querySelector('.health-ring .prog');
        if (prog) {
          const C2 = 2 * Math.PI * 66;
          prog.style.strokeDasharray = C2;
          prog.style.strokeDashoffset = C2 * (1 - ringPct / 100);
        }
        return;
      }
      const prog = root.querySelector('.health-ring .prog');
      M.drawRing(prog, ringPct, { duration: 1.5, delay: .15 });
      M.countTo(document.getElementById('healthNum'), d.health, { duration: 1.5, decimals: 0 });
      // tick 环
      gsap.from(root.querySelectorAll('.tick'), {
        autoAlpha: 0, duration: .008, stagger: .006, delay: .1,
      });
    });

    return root;
  }
};
