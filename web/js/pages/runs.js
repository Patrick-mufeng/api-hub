/* ==========================================================================
   page: 运行记录 — 每轮漏斗 / 耗时 / 日志
   ========================================================================== */

import { el, esc, icon, api, fmtClock, fmtDuration, toast } from '../core.js';
import * as M from '../motion.js';
import { pageHead, btn, empty, openModal } from '../ui.js';
import { doRun } from '../shell.js';

export default {
  async render() {
    const runs = await api('/runs?limit=60');
    const root = el('div', { class: 'page' });

    const done = runs.filter(r => r.status === 'done');
    const avgSec = done.length ? Math.round(done.reduce((a, b) => a + ((b.finished || b.started) - b.started), 0) / done.length) : 0;
    const best = done.length ? Math.max(...done.map(r => r.live_count)) : 0;

    root.appendChild(pageHead({
      eyebrow: 'RUNS / PIPELINE',
      title: '运行记录',
      sub: `${runs.length} 轮`,
      desc: '每一轮的完整漏斗：拉到多少 → 去重后多少 → 端口通多少 → 真正能用多少。',
      actions: [btn('立即运行', { kind: 'primary', iconName: 'play', small: true, onClick: doRun })],
    }));

    const kpis = el('div', { class: 'grid g4', 'data-reveal': '' });
    [
      { l: '总轮次', v: runs.length, i: 'clock' },
      { l: '平均耗时', v: avgSec ? avgSec + 's' : '—', i: 'gauge' },
      { l: '单轮最佳', v: best, i: 'zap', c: 'acid' },
      { l: '失败轮次', v: runs.filter(r => r.status === 'failed').length, i: 'alert', c: 'mg' },
    ].forEach(k => {
      const c = el('div', { class: 'card kpi' });
      c.innerHTML = `<div class="kpi-top"><span class="kpi-label">${k.l}</span><span class="kpi-ico">${icon(k.i)}</span></div>
        <div class="kpi-val ${k.c || ''}" style="font-size:28px">${k.v}</div>`;
      kpis.appendChild(c);
    });
    root.appendChild(kpis);

    if (!runs.length) {
      root.appendChild(empty({ iconName: 'clock', title: '还没有运行记录', desc: '点右上角立即运行一轮。' }));
      return root;
    }

    const wrap = el('div', { class: 'tablewrap', 'data-reveal': '' });
    const scroll = el('div', { class: 'table-scroll' });
    const table = el('table');
    table.innerHTML = `
      <thead><tr>
        <th style="width:56px">轮次</th>
        <th style="width:126px">开始时间</th>
        <th style="width:76px">触发</th>
        <th style="width:78px">耗时</th>
        <th style="width:74px">状态</th>
        <th style="width:72px" class="num-cell">原始</th>
        <th style="width:72px" class="num-cell">去重</th>
        <th style="width:66px" class="num-cell">TCP</th>
        <th style="width:80px" class="num-cell">可用</th>
        <th style="width:82px" class="num-cell">深度</th>
        <th style="width:74px" class="num-cell">均分</th>
        <th style="width:120px">转化</th>
        <th style="width:44px"></th>
      </tr></thead><tbody></tbody>`;
    const tb = table.querySelector('tbody');

    runs.forEach(r => {
      const tr = el('tr');
      const conv = r.uniq_count ? (r.live_count / r.uniq_count * 100) : 0;
      tr.innerHTML = `
        <td class="mono dim">#${r.id}</td>
        <td class="mono" style="font-size:11px">${fmtClock(r.started)}</td>
        <td><span class="pill ${r.trigger === 'schedule' ? 'info' : 'mute'} plain">${r.trigger === 'schedule' ? '自动' : '手动'}</span></td>
        <td class="mono dim">${fmtDuration(r.started, r.finished)}</td>
        <td><span class="status-dot ${r.status === 'done' ? 'ok' : r.status === 'failed' ? 'crit' : 'warn'}"><i></i>${r.status === 'done' ? '完成' : r.status === 'failed' ? '失败' : '运行中'}</span></td>
        <td class="num-cell">${r.raw_count}</td>
        <td class="num-cell">${r.uniq_count}</td>
        <td class="num-cell">${r.tcp_count}</td>
        <td class="num-cell acid">${r.live_count}</td>
        <td class="num-cell">${r.deep_count || 0}</td>
        <td class="num-cell">${r.score_avg ? Math.round(r.score_avg) : '—'}</td>
        <td><span class="run-funnel-mini"><span class="rfm-bar"><i style="width:${Math.min(100, conv)}%"></i></span>
          <span class="mono" style="font-size:10px;color:var(--tx-3)">${conv.toFixed(1)}%</span></span></td>
        <td></td>`;
      if (r.status === 'failed') tr.title = '这一轮执行失败，点右侧箭头查看日志';
      const logBtn = el('button', { class: 'act-btn', title: '查看日志', html: icon('chevron') });
      logBtn.onclick = async () => {
        const detail = await api('/runs/' + r.id);
        showLog(detail);
      };
      tr.querySelector('td:last-child').appendChild(logBtn);
      tb.appendChild(tr);
    });

    scroll.appendChild(table);
    wrap.appendChild(scroll);
    root.appendChild(wrap);

    requestAnimationFrame(() => M.staggerIn([...tb.querySelectorAll('tr')], { y: 6, stagger: .012, duration: .34 }));
    return root;
  }
};

function showLog(r) {
  const body = el('div');
  const pre = el('div', { class: 'log-view' });
  const lines = (r.log || '(空)').split('\n');
  pre.innerHTML = lines.map(line => {
    if (line.includes('失败') || line.includes('错误')) return `<span class="lg-err">${esc(line)}</span>`;
    if (line.includes('清理') || line.includes('剔除')) return `<span class="lg-warn">${esc(line)}</span>`;
    if (/^\[\d\d:\d\d:\d\d\]\s*(开始|采集完成|入库完成|TCP 存活|真实可用|深度探测完成)/.test(line))
      return `<span class="lg-ok">${esc(line)}</span>`;
    return esc(line);
  }).join('\n');
  body.appendChild(pre);
  openModal({ title: `运行 #${r.id} 日志 · ${fmtClock(r.started)}`, body, wide: true });
}
