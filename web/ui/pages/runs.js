// ============ 运行：现在跑到哪了、最近几轮怎么样、发生了什么 ============
// 页面只有两块内容值得占大地方：
//   ① 状态条——此刻在不在跑（一行就够，状态是「小信息」，不该占半屏）
//   ② 这一轮的去向——2.8 万条链接进来、42 个可用出去，这条断崖才是这一页的主角
// 其余（走势、站点、轮次、事件）是白卡托底的背景信息。
import { h, put, api, svg, fmtNum, fmtTime, fmtClock, fmtDur, targetIcon, debounce } from '../core.js';
import * as store from '../store.js';
import { toast, seg, drawer, empty, card, skeleton, confirmDlg } from '../kit.js';
import { lineChart, hbar } from '../charts.js';
import * as mo from '../motion.js';

export const title = '运行';
export const sub = '现在跑到哪了、最近几轮怎么样';
// 这一页自己用 GSAP 做进场，让外壳别再叠一层 CSS 淡入
export const ownEnter = true;

// 与 app/engine.py 的 STAGES 同名同序
const STAGES = [['collect', '采集'], ['parse', '解析去重'], ['prescreen', '端口预筛'], ['matrix', '矩阵测试'], ['store', '写入结果'], ['vault', '收藏与清理']];
const STATUS = { done: ['完成', 'ok'], failed: ['失败', 'danger'], interrupted: ['中断', 'warn'], cancelled: ['已停止', ''], running: ['进行中', 'accent'] };
const TYPE = { round: '轮次', collect: '采集', retest: '重测', vault: '收藏', cleanup: '清理', sub: '订阅', import: '导入', export: '导出', alert: '告警', error: '错误', system: '系统', speed: '测速' };
const LEVEL = { info: ['', '信息'], warn: ['warn', '注意'], critical: ['danger', '严重'], ok: ['ok', '正常'] };
const stats = (r) => { try { return JSON.parse(r && r.stats || '{}') || {}; } catch { return {}; } };
/** 阶段、轮次用的紧凑时长：88s、6m12s、1h04m */
const durc = (s) => {
  s = Math.round(s || 0);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m${String(s % 60).padStart(2, '0')}s`;
  return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}m`;
};
const full = (ts) => {
  if (!ts) return '—';
  const d = new Date(ts * 1000), p = (n) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};
/** 距下一轮的粗粒度说法 */
const wait = (sec) => {
  sec = Math.max(0, Math.round(sec || 0));
  if (sec < 60) return `${sec} 秒`;
  if (sec < 3600) return `${Math.ceil(sec / 60)} 分`;
  const hh = Math.floor(sec / 3600), mm = Math.round((sec % 3600) / 60);
  return mm ? `${hh} 小时 ${mm} 分` : `${hh} 小时`;
};
/** 百分比，小于 0.1% 时不显示成 0% */
const pct = (v) => (v == null || !isFinite(v) ? '—' : v >= 10 ? `${v.toFixed(0)}%` : v >= 0.1 ? `${v.toFixed(1)}%` : `${v.toFixed(2)}%`);

export async function render(host, ctx) {
  host.append(skeleton([[12, 96]], [[12, 260]], [[7, 300], [5, 300]], [[12, 380]]));
  let ov, roundsD, evD;
  try {
    [ov, roundsD, evD] = await Promise.all([
      api('/api/overview'), api('/api/rounds?limit=30'), api('/api/events?limit=120')]);
  } catch (e) {
    host.replaceChildren(empty({ icon: 'alert', title: '运行信息加载失败', hint: e.message }));
    return;
  }
  if (ctx.dead) return;
  const last = ov.last_round || {};
  const targetName = Object.fromEntries((ov.targets || []).map((t) => [t.id, t]));
  const tweens = [];
  ctx.offs.push(() => mo.killAll(tweens));

  /* ================================================================
     ① 状态条：一行说清「在不在跑」
     跑批时多一条进度轨（占满宽度），其余时候只有一小段文字。
     ================================================================ */
  const stDot = h('span', { class: 'rs-dot' });
  const stTitle = h('b', { class: 'rs-title' });
  const stSub = h('span', { class: 'rs-sub' });
  // 进度条：卡片底边那条 3px 的轨，里面的 <i> 用 scaleX 走
  const stBar = h('i');
  const stProg = h('div', { class: 'rs-prog', hidden: true }, h('div', { class: 'rs-prog-bar' }, stBar));
  const stProgLab = h('span', { class: 'rs-prog-lab' });
  const stActs = h('div', { class: 'rs-acts' });

  const runBtn = h('button', {
    class: 'btn primary', id: 'rs-run',
    onclick: async (e) => {
      const b = e.currentTarget;
      const running = !!store.state.st.running;
      if (running) {
        if (!(await confirmDlg('停止本轮测试', '停止后，本轮已经测完的结果不会写入，节点状态保持上一轮的样子。', '停止本轮', true))) return;
        try { await api('/api/run/cancel', { method: 'POST' }); toast('已请求停止，等当前这一批测完就收尾', 'info'); }
        catch (err) { toast(err.message, 'err'); }
      } else {
        b.disabled = true;
        try {
          const r = await api('/api/run', { method: 'POST' });
          if (!r.ok) { toast(r.msg || '无法启动', 'warn'); b.disabled = false; }
          else toast('已开始测试', 'ok');
        } catch (err) { toast(err.message, 'err'); b.disabled = false; }
      }
      store.refresh(500);
    },
  });
  const statusCard = h('section', { class: 'rs', 'aria-label': '当前运行状态' },
    h('div', { class: 'rs-row' },
      h('div', { class: 'rs-main' }, stDot, stTitle, stSub),
      stProgLab,
      stActs),
    stProg);

  function paintStatus(st) {
    const running = !!st.running;
    stDot.className = `rs-dot${running ? ' busy' : ''}`;
    stTitle.textContent = running
      ? `第 ${fmtNum(st.round_id)} 轮 · ${st.stage_label || '进行中'}`
      : '现在没有在测试';
    if (running) {
      // 状态条只有一行：写「还在跑、这一步大概还要多久」就够，
      // 具体跑到哪一步由上方的标题和右边的计数表达
      stSub.textContent = st.eta ? `这一步还要 ${fmtDur(st.eta)}` : '正在跑，完成后写入结果';
      stProg.hidden = false;
      stBar.style.transform = `scaleX(${Math.max(0.015, st.progress || 0)})`;
      stProgLab.textContent = `${fmtNum(st.done)} / ${fmtNum(st.total)}`;
    } else {
      const nxt = Date.now() / 1000 + (st.next_run_in || 0);
      stSub.textContent = st.next_run_in
        ? `下一轮 ${fmtClock(nxt)} · 还有 ${wait(st.next_run_in)}`
        : '自动测试没有排期';
      stProg.hidden = true;
      stProgLab.textContent = '';
    }
    runBtn.className = running ? 'btn danger' : 'btn primary';
    runBtn.innerHTML = running ? `${svg('stop', 15)}<span>停止本轮</span>` : `${svg('zap', 15)}<span>立即测试</span>`;
    put(stActs, runBtn, h('a', { class: 'btn ghost', href: '#/nodes' }, '去节点页'));
  }
  paintStatus(store.state.st || {});
  ctx.on('status', paintStatus);
  if ((store.state.st || {}).next_run_in == null) store.refresh(0);

  /* ================================================================
     ② 主角：这一轮的去向
     五个阶段并排，每格一个大数字 + 一条「相对上一层剩多少」的横线。
     条形按「相对上一步的留存率」画——绝对量从 2.8 万掉到 42，
     按绝对值画后面四格全是零，按留存率画每一步都可读。
     ================================================================ */
  const FLOW = [
    ['采集到的链接', ov.funnel.raw, '从所有来源抓回来'],
    ['去重后', ov.funnel.uniq, '去掉重复的'],
    ['端口预筛', ov.funnel.prescreen, 'TCP 通了才进矩阵'],
    ['实际测了', ov.funnel.tested, '逐个站点去连'],
    ['可用', ov.funnel.usable, '至少一个站点连通'],
  ];
  const rawN = FLOW[0][1] || 0;
  const finalN = FLOW[FLOW.length - 1][1] || 0;
  const flowCols = FLOW.map(([name, v, hint], i) => {
    const prev = i ? (FLOW[i - 1][1] || 0) : v;
    const kept = i && prev ? v / prev : 1;          // 相对上一步的留存率
    const isLast = i === FLOW.length - 1;
    const bar = h('div', { class: 'rf-bar' }, h('i'));
    // 条形宽度 = 留存率。最后一步用 0.06 的下限，免得 42/2417 画成一根看不见的线
    bar.firstElementChild.style.transform = `scaleX(${(isLast ? Math.max(0.06, kept) : Math.max(0.03, kept)).toFixed(3)})`;
    return h('div', { class: `rf-step${isLast ? ' rf-final' : ''}` },
      h('div', { class: 'rf-num' }, fmtNum(v)),
      h('div', { class: 'rf-lab' }, name),
      bar,
      h('div', { class: 'rf-sub' }, i ? `较上一关剩 ${pct(kept * 100)}` : hint));
  });
  const heroCard = h('section', { class: 'rhero', 'aria-label': '这一轮的去向' },
    h('div', { class: 'rhero-hd' },
      h('div', { class: 'rhero-title' }, h('span', {}, '这一轮的去向'),
        h('b', {}, last.id ? `第 ${fmtNum(last.id)} 轮` : '还没有跑完一轮')),
      h('div', { class: 'rhero-meta' }, last.finished
        ? `${fmtTime(last.finished)} 完成${last.duration ? ` · 用时 ${fmtDur(last.duration)}` : ''}`
        : '')),
    h('div', { class: 'rflow' }, ...flowCols),
    h('div', { class: 'rhero-ft' },
      // 两个口径分开写清楚：每格里的「剩 x%」是相对上一层的，这里的是相对总量的
      h('span', {}, `${fmtNum(rawN)} 条链接进来，${fmtNum(finalN)} 个能用的出去 —— 从采集到可用，整体留下 `,
        h('b', { class: 'rhero-rate' }, pct(rawN ? finalN / rawN * 100 : null)))));

  /* ================================================================
     ③ 背景信息：走势 / 站点 / 轮次 / 事件
     ================================================================ */
  const trend = ov.trend || [];
  const us = trend.map((r) => r.usable || 0);
  const chart = lineChart({ height: 176, aria: '最近几轮每轮测出多少可用节点' });
  chart.set(trend.map((r) => ({ x: r.started, y: r.usable || 0,
    label: `${fmtTime(r.started)} · 第 ${r.id} 轮 · 可用 ${fmtNum(r.usable)} 个 · 实测 ${fmtNum(r.tested)} 个` })));
  const trendStat = (lab, val, sub) => h('div', { class: 'ts' },
    h('div', { class: 'ts-lab' }, lab), h('div', { class: 'ts-val' }, val), sub ? h('div', { class: 'ts-sub' }, sub) : null);
  const trendCard = card({
    title: '每轮测出多少可用节点', sub: trend.length ? `最近 ${trend.length} 轮` : '',
    body: [
      h('div', { class: 'tstats' },
        trendStat('最近一轮', fmtNum(us.at(-1)), last.id ? `第 ${fmtNum(last.id)} 轮` : '—'),
        trendStat('最多', fmtNum(us.length ? Math.max(...us) : null), '这段时间里'),
        trendStat('平均', fmtNum(us.length ? Math.round(us.reduce((a, b) => a + b, 0) / us.length) : null), '每轮')),
      trend.length > 1
        ? chart.node
        : h('p', { class: 'hint', style: { marginTop: '8px' } }, '跑满两轮后这里会出现走势。'),
    ],
  });

  const aliveN = ov.kpi.alive || 0;
  const siteBody = h('div', { class: 'sites' });
  put(siteBody, ...(ov.targets || []).map((t) => {
    const ok = t.alive_ok ?? (t.alive_rate != null ? Math.round(t.alive_rate * aliveN / 100) : null);
    const rate = t.alive_rate == null ? null : Math.round(t.alive_rate);
    const track = hbar(ok || 0, t.alive_n || aliveN || 1);
    return h('div', { class: 'site-row' },
      h('span', { class: 'site-ico' }, targetIcon(t.url, 18)),
      h('div', { class: 'site-name' }, h('b', {}, t.name),
        h('span', {}, ok == null ? '还没有可用节点' : `${fmtNum(ok)} / ${fmtNum(t.alive_n || aliveN)}`)),
      track,
      h('span', { class: 'site-pct' }, rate == null ? '—' : `${rate}%`));
  }));
  const siteCard = card({
    title: '可用节点能连上哪些站', sub: '同一批节点对每个站点的结果',
    body: siteBody,
    foot: [h('span', {}, `节点库 ${fmtNum(ov.kpi.nodes_total)} · 可用 ${fmtNum(ov.kpi.alive)} · 已失效 ${fmtNum(ov.kpi.dead)}`),
      h('span', { class: 'spacer' }), h('a', { class: 'btn sm ghost', href: '#/nodes' }, '去节点页')],
  });

  /* ---------- 最近几轮 ---------- */
  const roundsBox = h('div', { class: 'rlist', role: 'table', 'aria-label': '最近几轮' });
  function paintRounds(list) {
    put(roundsBox,
      h('div', { class: 'rrow rhead', role: 'row' },
        h('span', {}, '轮次'), h('span', { class: 'hide-s' }, '开始'), h('span', {}, '用时'),
        h('span', { class: 'hide-s' }, '采集 → 去重 → 预筛 → 实测'), h('span', { class: 'ta-r' }, '可用'), h('span')),
      ...list.map((r) => {
        const st = STATUS[r.status] || [r.status, ''];
        return h('button', { class: 'rrow', role: 'row', onclick: () => openRound(r.id), title: `看第 ${r.id} 轮的详情` },
          h('span', { class: 'rrow-id' }, h('b', {}, `第 ${fmtNum(r.id)} 轮`), h('span', { class: `tag ${st[1]}` }, st[0])),
          h('span', { class: 'mono xsmall muted hide-s' }, fmtTime(r.started)),
          h('span', { class: 'num' }, r.status === 'done' ? durc(r.finished - r.started) : '—'),
          h('span', { class: 'hide-s' }, r.status === 'done'
            ? h('span', { class: 'rfun' }, fmtNum(r.raw), h('i', {}, '→'), fmtNum(r.uniq), h('i', {}, '→'), fmtNum(r.prescreen), h('i', {}, '→'), fmtNum(r.tested))
            : r.status === 'running' ? h('span', { class: 'muted' }, '正在跑，还没出结果')
            : h('span', { class: 'small danger-txt trunc', title: r.error || '' }, r.error || '没有跑完')),
          h('b', { class: 'num ta-r' }, r.status === 'done' ? fmtNum(r.usable) : '—'),
          h('span', { class: 'rrow-go', html: svg('right', 15) }));
      }));
  }
  paintRounds(roundsD.rounds || []);
  const roundsCard = card({ title: '最近几轮', sub: '点一行看明细', flush: true, body: roundsBox });

  /* ---------- 单轮详情抽屉 ---------- */
  async function openRound(id) {
    drawer(`第 ${id} 轮`, (body) => {
      const spin = h('div', { class: 'empty sm', 'aria-label': '加载中' }, h('span', { class: 'spin' }));
      body.append(spin);
      api(`/api/rounds/${id}`).then(({ round: r }) => {
        if (!spin.isConnected) return;
        const st = STATUS[r.status] || [r.status, ''];
        const title = body.closest('.drawer')?.querySelector('h3');
        if (title) title.textContent = `第 ${r.id} 轮 · ${st[0]}`;
        const s = stats(r);
        const sg = s.stages || {};
        const maxS = Math.max(1, ...Object.values(sg));
        const pt = s.per_target || {};
        const maxOk = Math.max(1, ...Object.values(pt).map((v) => v.ok || 0));
        const log = (r.log || '').trim().split('\n').filter(Boolean).slice(-60);
        const cell = (lab, val, sub) => h('div', { class: 'stat' }, h('div', { class: 'stat-lab' }, lab),
          h('div', { class: 'stat-val' }, val), sub ? h('div', { class: 'stat-sub' }, sub) : null);
        put(body,
          h('div', { class: 'row wrap small muted' },
            h('span', {}, '开始 ', h('b', { class: 'num', style: { color: 'var(--ink-2)' } }, full(r.started))),
            h('span', {}, '结束 ', h('b', { class: 'num', style: { color: 'var(--ink-2)' } }, full(r.finished))),
            h('span', {}, '用时 ', h('b', { class: 'num', style: { color: 'var(--ink-2)' } }, r.status === 'done' ? fmtDur(r.finished - r.started) : '—'))),
          r.error ? h('div', { class: 'note danger', style: { marginTop: 'var(--sp-3)' } }, r.error) : null,
          h('div', { class: 'stats four', style: { marginTop: 'var(--sp-3)' } },
            cell('可用', fmtNum(s.usable ?? r.usable), '至少一个站点连通'),
            cell('全部站点都通', fmtNum(s.all_ok), '自动收藏看的口径'),
            cell('实际测了', fmtNum(s.tested), `库里 ${fmtNum(s.pool)} 个`),
            cell('新变可用', fmtNum(s.new_alive), '上一轮还不通的'),
            cell('新入库', fmtNum(s.new_nodes), '这次才第一次见'),
            cell('提前判死', fmtNum(s.fast_failed), '前两个站点就不通，后面没再测'),
            cell('降频跳过', fmtNum(s.skipped_cold), '老失败的节点这轮没排'),
            cell('没测完', fmtNum(s.untested), '轮次被中断时才会有')),
          Object.keys(sg).length
            ? h('div', { class: 'dsec' }, h('h4', {}, '每一步用了多久'),
              h('div', { class: 'hbars' }, ...STAGES.filter(([k]) => sg[k] != null).map(([k, name]) => h('div', { class: 'hbar-row' },
                h('div', { class: 'hbar-name' }, h('b', {}, name)),
                hbar(sg[k], maxS),
                h('span', { class: 'hbar-val' }, durc(sg[k]))))))
            : null,
          Object.keys(pt).length
            ? h('div', { class: 'dsec' }, h('h4', {}, '这一轮每个站点通了几个'),
              h('div', { class: 'hbars' }, ...Object.entries(pt).sort((a, b) => +a[0] - +b[0]).map(([tid, v]) => {
                const t = targetName[tid];
                return h('div', { class: 'hbar-row' },
                  h('div', { class: 'hbar-name' }, h('b', {}, t ? t.name : `站点 ${tid}`),
                    h('span', { class: 'xsmall muted' }, `测到它的有 ${fmtNum(v.n)} 个`)),
                  hbar(v.ok, maxOk),
                  h('span', { class: 'hbar-val' }, fmtNum(v.ok)));
              })),
              h('p', { class: 'hint', style: { marginTop: '10px' } }, '条形是连通的个数。前两个站点所有节点都会测，之后只测前面通过的，所以后面站点的「测到它的」会少很多。'))
            : null,
          log.length
            ? h('div', { class: 'dsec' }, h('h4', {}, '这一轮的日志'), h('pre', { class: 'pre-box' }, log.join('\n')))
            : null);
      }).catch((e) => put(body, h('p', { class: 'hint' }, `读取失败：${e.message}`)));
    });
  }

  /* ---------- 事件流 ---------- */
  let level = '', oldest = 0, lastEv = 0;
  const evBody = h('div', { class: 'evb' });
  const more = h('button', { class: 'btn sm', onclick: () => loadMore() }, '加载更早的');
  function evRow(e) {
    const lv = LEVEL[e.level] || ['', e.level];
    return h('div', { class: `evrow${e.level === 'critical' ? ' evrow-critical' : e.level === 'warn' ? ' evrow-warn' : ''}`, 'data-id': e.id },
      h('span', { class: 'evdot', 'aria-hidden': 'true' }),
      h('div', { class: 'evmain' },
        h('div', { class: 'evtop' },
          h('span', { class: 'evtype' }, TYPE[e.type] || e.type),
          e.level === 'critical' ? h('span', { class: `tag ${lv[0] || 'danger'}` }, lv[1] || '严重') : null,
          e.round_id ? h('button', { class: 'evround', onclick: () => openRound(e.round_id), title: '看这一轮' }, `第 ${fmtNum(e.round_id)} 轮`) : null,
          h('span', { class: 'evtime' }, fmtTime(e.ts))),
        h('div', { class: 'evmsg' }, e.message)));
  }
  function paintEv(list, freshAfter) {
    put(evBody, ...list.map(evRow));
    if (!list.length) put(evBody, h('div', { class: 'empty sm' }, h('div', { class: 'empty-hint' }, '没有这样的事件')));
    oldest = list.length ? Math.min(...list.map((e) => e.id)) : 0;
    more.hidden = list.length < 120;
    if (freshAfter != null) {
      for (const n of evBody.children) {
        const id = +n.dataset.id;
        if (id && id > freshAfter) mo.flash(n);
      }
    }
  }
  paintEv(evD.events || []);
  async function loadMore() {
    try {
      const d = await api(`/api/events?limit=120&before_id=${oldest}${level ? `&level=${level}` : ''}`);
      if (ctx.dead) return;
      const list = d.events || [];
      evBody.append(...list.map(evRow));
      if (list.length) oldest = Math.min(...list.map((e) => e.id));
      more.hidden = list.length < 120;
    } catch (e) { toast(e.message, 'err'); }
  }
  async function reloadEv() {
    try {
      const d = await api(`/api/events?limit=120${level ? `&level=${level}` : ''}`);
      if (ctx.dead) return;
      paintEv(d.events || [], !level && evBody.dataset.top ? +evBody.dataset.top : null);
      evBody.dataset.top = d.events[0] ? d.events[0].id : '';
    } catch { /* 取失败不打扰，下一次轮询再试 */ }
  }
  const evSeg = seg([['', '全部'], ['warn', '注意'], ['critical', '严重']], {
    value: '', label: '事件级别',
    onChange: (v) => { level = v; evBody.dataset.top = ''; reloadEv(); },
  });
  const tick = debounce(() => { if (Date.now() - lastEv > 6000) { lastEv = Date.now(); reloadEv(); } }, 400);
  ctx.on('status', (st) => { if (st.running) tick(); });
  ctx.on('end', () => {
    reloadEv();
    api('/api/rounds?limit=30').then((d) => { if (!ctx.dead) paintRounds(d.rounds || []); }).catch(() => {});
  });
  const evCard = card({
    title: '过程中发生了什么', sub: '采集、收藏、清理、告警都记在这里',
    actions: evSeg, flush: true, body: evBody,
    foot: [h('span', {}, '较早的事件按「设置 → 数据维护」里的保留天数清理'), h('span', { class: 'spacer' }), more],
  });

  /* ================================================================
     组装
     节奏：窄条（状态）→ 大块（去向）→ 两栏（走势 7 / 站点 5）→ 两栏（轮次 7 / 事件 5）
     ================================================================ */
  host.replaceChildren(
    statusCard,
    heroCard,
    h('div', { class: 'rgrid' },
      h('div', { class: 'rg-7' }, trendCard),
      h('div', { class: 'rg-5' }, siteCard)),
    h('div', { class: 'rgrid' },
      h('div', { class: 'rg-7' }, roundsCard),
      h('div', { class: 'rg-5' }, evCard)));

  // 进场：状态条 → 去向 → 两组两栏，逐块落下
  tweens.push(mo.enter(host, { selector: ':scope > *', stagger: 80, y: 12, ms: 400 }));
  // 去向卡里的五个数字依次数上去，这是全页最值得看的东西
  const nums = [...heroCard.querySelectorAll('.rf-num')];
  nums.forEach((n, i) => tweens.push(mo.countTo(n, FLOW[i][1] || 0, (v) => fmtNum(Math.round(v)), 520)));
}
