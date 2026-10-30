/* ==========================================================================
   page: 监控 — 趋势 / 来源健康 / 告警流 / 节点异动
   ========================================================================== */

import { el, esc, icon, api, flag, fmtDelay, ago, fmtClock, parseJson } from '../core.js';
import * as M from '../motion.js';
import { pageHead, btn, gradeBadge, empty, barChart, lineChart, seg } from '../ui.js';
import nodeDetail from './node-detail.js';

export default {
  async render() {
    const [mon, srcs, alertData] = await Promise.all([
      api('/monitor?days=7'),
      api('/sources'),
      api('/alerts?limit=40'),
    ]);

    const root = el('div', { class: 'page' });
    root.appendChild(pageHead({
      eyebrow: 'MONITOR / TELEMETRY',
      title: '监控',
      sub: '7 天明细 · 长期日汇总',
      desc: '节点是消耗品。这里看的是「水位有没有掉、来源还活着吗、哪些节点在悄悄失效」。',
      actions: [
        btn('刷新', { kind: 'ghost', iconName: 'refresh', small: true, onClick: () => location.reload() }),
      ],
    }));

    /* ---------------- 关键指标 ---------------- */
    const kpis = el('div', { class: 'grid g4', 'data-reveal': '' });
    let series = mon.series || [];
    let byRun = false;
    if (series.length < 2 && (mon.runs || []).length >= 2) {
      series = mon.runs.slice().reverse().map(r => ({
        t: r.finished || r.started, alive: r.live_count, delay: 0, checked: 1,
      }));
      byRun = true;
    }
    const aliveNow = series.length ? series[series.length - 1].alive : 0;
    const totalChecks = series.reduce((a, b) => a + (b.checked || 0), 0);
    const okChecks = series.reduce((a, b) => a + (b.alive || 0), 0);
    const successRate = totalChecks ? Math.round(okChecks / totalChecks * 100) : 0;
    const badSrc = srcs.filter(s => s.fail_streak > 0).length;

    [
      { l: '最近存活', v: aliveNow, u: '个', i: 'zap', c: 'acid', f: byRun ? `最近一轮 · 共 ${series.length} 轮` : `近 7 天 ${series.length} 个采样点` },
      { l: '测活成功率', v: byRun ? '—' : successRate, u: byRun ? '' : '%', i: 'shield', f: byRun ? '需至少两个小时级采样点' : `${okChecks} / ${totalChecks} 次通过` },
      { l: '异常来源', v: badSrc, u: '个', i: 'download', c: badSrc ? 'mg' : '', f: `共 ${srcs.filter(s => s.enabled).length} 个启用` },
      { l: '未读告警', v: alertData.unread, u: '条', i: 'bell', c: alertData.unread ? 'am' : '', f: '最近 60 条已记录' },
    ].forEach(k => {
      const c = el('div', { class: 'card kpi' });
      c.innerHTML = `
        <div class="kpi-top"><span class="kpi-label">${k.l}</span><span class="kpi-ico">${icon(k.i)}</span></div>
        <div class="kpi-val ${k.c}"><span data-count="${k.v}">0</span><span class="u">${k.u}</span></div>
        <div class="kpi-foot">${k.f}</div>`;
      kpis.appendChild(c);
    });
    root.appendChild(kpis);

    /* ---------------- 主图 + 侧栏 ---------------- */
    const grid = el('div', { class: 'monitor-grid', 'data-reveal': '' });

    // 主图区
    const left = el('div', { class: 'vstack', style: { gap: '14px' } });

    const trendCard = el('div', { class: 'card' });
    trendCard.innerHTML = `<div class="card-hd"><div class="ch-title"><span class="ch-ico">${icon('wave')}</span>存活与延迟走势</div>
      <div class="ch-meta">${byRun ? '按运行轮次' : '按小时聚合 · 近 7 天'}</div></div>`;
    const body = el('div', { class: 'trend-wrap' });
    if (series.length >= 2) {
      body.appendChild(lineChart(series.map(s => ({ t: s.t, alive: s.alive, delay: s.delay })), {
        w: 900, h: 220, second: !byRun && series.some(x => x.delay > 0),
      }));
      const legend = el('div', { class: 'legend', style: { padding: '4px 12px 12px' } });
      legend.innerHTML = `<span><i style="background:var(--acid)"></i>存活节点</span>
        ${byRun ? '' : '<span><i style="background:var(--cyan);opacity:.6"></i>平均延迟（虚线）</span>'}`;
      body.appendChild(legend);
    } else {
      body.appendChild(empty({ iconName: 'wave', title: '还没有采样数据', desc: '跑一轮采集后这里就会有数据。' }));
    }
    trendCard.appendChild(body);
    left.appendChild(trendCard);

    // 每轮运行柱状
    const runCard = el('div', { class: 'card' });
    const runs = (mon.runs || []).slice().reverse();
    runCard.innerHTML = `<div class="card-hd"><div class="ch-title"><span class="ch-ico">${icon('clock')}</span>每轮可用数</div>
      <div class="ch-meta">共 ${runs.length} 轮</div></div>`;
    const runBody = el('div', { class: 'card-bd' });
    if (runs.length >= 2) {
      runBody.appendChild(barChart(runs.map((r, i) => ({
        cc: '#' + r.id, n: r.live_count, trigger: r.trigger,
      })), { w: 900, h: 150 }));
    } else {
      runBody.appendChild(empty({ iconName: 'clock', title: '运行记录不足', desc: '至少需要两轮才能看到对比。' }));
    }
    runCard.appendChild(runBody);
    left.appendChild(runCard);

    // 节点异动
    const moveCard = el('div', { class: 'card' });
    moveCard.innerHTML = `<div class="card-hd"><div class="ch-title"><span class="ch-ico">${icon('radar')}</span>节点异动</div>
      <div class="ch-meta">新增 ${mon.new_nodes.length} · 掉线 ${mon.dropped.length}</div></div>`;
    const moveBody = el('div', { class: 'grid g2', style: { padding: '12px', gap: '12px' } });

    const newBox = el('div');
    newBox.innerHTML = `<div class="sect-title">新发现</div>`;
    if (mon.new_nodes.length) {
      mon.new_nodes.slice(0, 6).forEach(n => {
        const row = el('div', { class: 'sh-row', style: { gridTemplateColumns: '1fr auto', padding: '6px 0', borderBottom: '1px solid var(--line-0)', cursor: 'pointer' } });
        row.innerHTML = `<span class="sh-nm">${flag(n.cc)} ${esc(n.name)}</span>
          <span class="mono faint" style="font-size:10px">${ago(n.first_seen)}</span>`;
        row.onclick = () => nodeDetail.open(n.fp);
        newBox.appendChild(row);
      });
    } else newBox.innerHTML += `<div class="faint fs-11" style="padding:8px 0">近 7 天没有新节点</div>`;

    const dropBox = el('div');
    dropBox.innerHTML = `<div class="sect-title">疑似掉线</div>`;
    if (mon.dropped.length) {
      mon.dropped.slice(0, 6).forEach(n => {
        const row = el('div', { class: 'sh-row', style: { gridTemplateColumns: '1fr auto', padding: '6px 0', borderBottom: '1px solid var(--line-0)', cursor: 'pointer' } });
        row.innerHTML = `<span class="sh-nm">${flag(n.cc)} ${esc(n.name)}</span>
          <span class="mono" style="font-size:10px;color:var(--amber)">失联 ${n.dead_streak} 轮</span>`;
        row.onclick = () => nodeDetail.open(n.fp);
        dropBox.appendChild(row);
      });
    } else dropBox.innerHTML += `<div class="faint fs-11" style="padding:8px 0">没有掉线节点</div>`;

    moveBody.append(newBox, dropBox);
    moveCard.appendChild(moveBody);
    left.appendChild(moveCard);

    grid.appendChild(left);

    /* ---------------- 右侧：来源健康 + 告警流 ---------------- */
    const right = el('div', { class: 'vstack', style: { gap: '14px' } });

    const srcCard = el('div', { class: 'card' });
    srcCard.innerHTML = `<div class="card-hd"><div class="ch-title"><span class="ch-ico">${icon('download')}</span>来源健康</div>
      <div class="ch-meta">${srcs.length} 个源</div></div>`;
    const sh = el('div', { class: 'src-health' });
    srcs.sort((a, b) => (b.fail_streak - a.fail_streak) || (b.last_count - a.last_count)).slice(0, 10).forEach(s => {
      const rate = s.total_runs ? Math.round(s.total_ok / s.total_runs * 100) : 0;
      const cls = s.fail_streak >= 2 ? 'crit' : s.fail_streak > 0 ? 'warn' : '';
      const row = el('div', { class: 'sh-row' });
      row.innerHTML = `
        <span class="sh-nm">${esc(s.name)}<small>${s.kind === 'tg' ? 'TG' : 'FEED'}</small></span>
        <span class="sh-bar"><i class="${cls}" style="width:${s.enabled ? Math.max(4, rate) : 0}%"></i></span>
        <span class="sh-v">${s.last_count || 0} 条</span>`;
      sh.appendChild(row);
    });
    srcCard.appendChild(sh);
    right.appendChild(srcCard);

    const alertCard = el('div', { class: 'card' });
    alertCard.innerHTML = `<div class="card-hd"><div class="ch-title"><span class="ch-ico">${icon('bell')}</span>告警流</div>
      <div class="ch-meta">${alertData.unread} 未读</div></div>`;
    const ab = el('div', { class: 'card-bd tight' });
    if (alertData.items.length) {
      const timeline = el('div', { class: 'timeline' });
      alertData.items.slice(0, 12).forEach(a => {
        const it = el('div', { class: `tl-item ${a.level === 'critical' ? 'crit' : a.level === 'warn' ? 'warn' : 'ok'}` });
        it.innerHTML = `
          <div class="tl-dot"></div>
          <div class="tl-main">
            <div class="tl-title" style="${a.acked ? 'opacity:.5' : ''}">${esc(a.title)}</div>
            <div class="tl-meta">${ago(a.ts)}${a.pushed ? ' · 已推送' : ''}${a.acked ? ' · 已读' : ''}</div>
          </div>`;
        timeline.appendChild(it);
      });
      ab.appendChild(timeline);
    } else {
      ab.innerHTML = `<div class="banner acid"><span class="b-ico">${icon('check')}</span><div>没有告警。</div></div>`;
    }
    alertCard.appendChild(ab);
    right.appendChild(alertCard);

    grid.appendChild(right);
    root.appendChild(grid);

    /* ---------------- 动效 ---------------- */
    requestAnimationFrame(() => {
      root.querySelectorAll('[data-count]').forEach((n, i) => {
        const v = parseFloat(n.dataset.count) || 0;
        setTimeout(() => M.countTo(n, v, { duration: 1, decimals: 0 }), 60 + i * 50);
      });
      if (window.gsap && !M.REDUCED) {
        gsap.from('.sh-row', { x: -8, autoAlpha: 0, duration: .5, stagger: .02, delay: .2 });
        gsap.from('.tl-item', { x: 8, autoAlpha: 0, duration: .45, stagger: .025, delay: .3 });
      }
    });

    return root;
  }
};
