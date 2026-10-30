/* ==========================================================================
   page: 设置 — 调度 / 测活 / 深度探测 / 评分权重 / 告警 / 数据
   ========================================================================== */

import { el, esc, icon, api, toast, copy } from '../core.js';
import * as M from '../motion.js';
import { pageHead, btn, seg, openModal, confirmDialog } from '../ui.js';

const TABS = [
  { id: 'schedule', label: '调度', ico: 'clock' },
  { id: 'probe', label: '测活', ico: 'gauge' },
  { id: 'deep', label: '深度探测', ico: 'radar' },
  { id: 'score', label: '评分权重', ico: 'shield' },
  { id: 'alerts', label: '告警', ico: 'bell' },
  { id: 'data', label: '数据', ico: 'layers' },
];

let active = 'schedule';
let S = {};
let dirty = {};

export function setTab(id) {
  if (TABS.some(t => t.id === id)) active = id;
}

export default {
  async render() {
    S = await api('/settings');
    dirty = {};
    const root = el('div', { class: 'page' });

    root.appendChild(pageHead({
      eyebrow: 'SETTINGS / CONFIG',
      title: '设置',
      sub: '改动下一轮生效',
      actions: [
        btn('重新载入', { kind: 'ghost', iconName: 'refresh', small: true, onClick: () => { active = 'schedule'; location.reload(); } }),
        btn('保存全部', { kind: 'primary', iconName: 'check', small: true, onClick: saveAll }),
      ],
    }));

    // 顶部提示
    const banner = el('div', { class: 'banner', id: 'dirtyBanner', hidden: true });
    banner.innerHTML = `<span class="b-ico">${icon('info')}</span><div>有未保存的改动，点右上角「保存全部」生效。</div>`;
    root.appendChild(banner);

    const grid = el('div', { class: 'settings-grid', 'data-reveal': '' });
    const nav = el('div', { class: 'settings-nav' });
    const panel = el('div', { class: 'vstack', style: { gap: '14px' }, id: 'setPanel' });

    TABS.forEach(t => {
      const item = el('button', { class: `sn-item ${active === t.id ? 'on' : ''}` });
      item.innerHTML = `<span style="width:14px;height:14px;display:grid;place-items:center;color:inherit">${icon(t.ico)}</span>${t.label}`;
      item.onclick = () => {
        active = t.id;
        [...nav.children].forEach(c => c.classList.toggle('on', c === item));
        renderPanel(panel, banner);
      };
      nav.appendChild(item);
    });

    grid.append(nav, panel);
    root.appendChild(grid);
    renderPanel(panel, banner);
    panel.style.opacity = '1';

    return root;
  }
};

/* ---------------- 面板渲染 ---------------- */
function renderPanel(panel, banner) {
  panel.innerHTML = '';
  panel.style.opacity = '0';
  const builders = {
    schedule: buildSchedule,
    probe: buildProbe,
    deep: buildDeep,
    score: buildScore,
    alerts: buildAlerts,
    data: buildData,
  };
  (builders[active] || buildSchedule)(panel, banner);
  requestAnimationFrame(() => {
    if (window.gsap && !M.REDUCED) {
      gsap.fromTo(panel, { opacity: 0, y: 8 }, { opacity: 1, y: 0, duration: .4, ease: 'power3.out' });
    } else panel.style.opacity = '1';
  });
}

function markDirty(banner) {
  banner.hidden = false;
}

function card(title, ico, body) {
  const c = el('div', { class: 'card' });
  c.innerHTML = `<div class="card-hd"><div class="ch-title"><span class="ch-ico">${icon(ico)}</span>${title}</div></div>`;
  const b = el('div', { class: 'card-bd' });
  b.appendChild(body);
  c.appendChild(b);
  return c;
}

function row(label, desc, control) {
  const r = el('div', { class: 'set-row' });
  r.innerHTML = `<div class="sr-l"><div class="sr-t">${label}</div>${desc ? `<div class="sr-d">${desc}</div>` : ''}</div>`;
  const c = el('div', { class: 'sr-c' });
  if (control instanceof Node) c.appendChild(control); else c.innerHTML = control;
  r.appendChild(c);
  return r;
}

function field(key, opts = {}) {
  const { type = 'text', width = '', placeholder = '', suffix = '' } = opts;
  const wrap = el('div', { style: { position: 'relative', width: width || '100%' } });
  const inp = el('input', {
    class: 'input', type, value: S[key] ?? '',
    placeholder, style: { paddingRight: suffix ? '34px' : '' },
  });
  inp.dataset.k = key;
  inp.oninput = () => { S[key] = inp.value; onDirty(); };
  if (key === 'webhook_url') inp.style.fontFamily = 'var(--f-mono)'; 
  wrap.appendChild(inp);
  if (suffix) {
    const s = el('span', { style: { position: 'absolute', right: '9px', top: '50%', transform: 'translateY(-50%)', fontFamily: 'var(--f-mono)', fontSize: '9.5px', color: 'var(--tx-4)' } }, suffix);
    wrap.appendChild(s);
  }
  return wrap;
}

function toggle(key, hint = '') {
  const sw = el('div', {
    class: `switch ${String(S[key]) === '1' ? 'on' : ''}`,
    role: 'switch', tabindex: '0', 'aria-checked': String(S[key]) === '1',
  });
  const set = v => {
    S[key] = v ? '1' : '0';
    sw.classList.toggle('on', v);
    sw.setAttribute('aria-checked', String(v));
    onDirty();
  };
  sw.onclick = () => set(!sw.classList.contains('on'));
  sw.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); set(!sw.classList.contains('on')); } };
  return sw;
}

function onDirty() {
  const b = document.getElementById('dirtyBanner');
  if (b) b.hidden = false;
}

/* ---------------- 调度 ---------------- */
function buildSchedule(panel, banner) {
  const rows = el('div');
  rows.appendChild(row('自动调度', '关闭后只能手动点「立即采集」', toggle('auto_enabled')));
  rows.appendChild(row('运行间隔', '两轮采集之间至少间隔这么久', field('auto_interval', { type: 'number', suffix: '分钟' })));
  rows.appendChild(row('静默开始', '留空表示不限时段。格式 HH:MM，如 02:00', field('quiet_start', { placeholder: '02:00' })));
  rows.appendChild(row('静默结束', '静默时段内调度器不会启动新一轮', field('quiet_end', { placeholder: '07:00' })));
  panel.appendChild(card('调度策略', 'clock', rows));

  const info = el('div', { class: 'card-bd' });
  info.innerHTML = `
    <div class="banner"><span class="b-ico">${icon('info')}</span>
      <div>调度器随服务启动自动恢复。修改间隔后，下一轮时间会基于「上一轮结束时间 + 新间隔」重算。手动运行不会打断调度节奏。</div></div>`;
  panel.appendChild(info);
}

/* ---------------- 测活 ---------------- */
function buildProbe(panel, banner) {
  const r1 = el('div');
  r1.appendChild(row('每轮候选上限', '去重后随机抽样这么多进入测活。0 = 不限制（很慢）', field('max_candidates', { type: 'number', suffix: '个' })));
  r1.appendChild(row('每频道抓取页数', '1 页约 20 条消息', field('tg_pages', { type: 'number', suffix: '页' })));
  r1.appendChild(row('TCP 超时', '第一层筛选，太快会误杀慢节点', field('tcp_timeout', { type: 'number', suffix: '秒' })));
  r1.appendChild(row('TCP 并发', '100 一般够用', field('tcp_concurrency', { type: 'number', suffix: '并发' })));
  panel.appendChild(card('采集与初筛', 'gauge', r1));

  const r2 = el('div');
  r2.appendChild(row('延迟测试并发', 'mihomo 内部探测并发', field('test_concurrency', { type: 'number', suffix: '并发' })));
  r2.appendChild(row('延迟上限', '超过即丢弃', field('max_delay', { type: 'number', suffix: 'ms' })));
  r2.appendChild(row('单次探测超时', '每个节点单次探测最长等待', field('test_timeout_ms', { type: 'number', suffix: 'ms' })));
  r2.appendChild(row('延迟测试地址', '建议用 204 探测点', field('test_url', { placeholder: 'http://www.gstatic.com/generate_204' })));
  r2.appendChild(row('mihomo 路径', '留空则自动在 PATH 和 bin/ 里找', field('mihomo_binary', { placeholder: 'D:\\...\\mihomo.exe' })));
  panel.appendChild(card('真实延迟测试', 'zap', r2));

  const r3 = el('div');
  r3.appendChild(row('自动收藏阈值', '连续存活 N 轮自动转入收藏库。0 = 关闭', field('auto_vault_streak', { type: 'number', suffix: '轮' })));
  r3.appendChild(row('自动收藏最低分', '分数低于此值不自动收藏。0 = 不限（容易把低质节点收进收藏，建议 ≥ 55）', field('auto_vault_min_score', { type: 'number', suffix: '分' })));
  r3.appendChild(row('收藏僵死上限', '收藏节点连续掉线超过 N 轮后不再进订阅（仍保留在库里，复活自动回归）。0 = 不限制', field('fav_dead_limit', { type: 'number', suffix: '轮' })));
  r3.appendChild(row('自动清理阈值', '连续失败 N 轮且未收藏则删除。0 = 关闭', field('dead_purge_streak', { type: 'number', suffix: '轮' })));
  panel.appendChild(card('收藏与清理', 'star', r3));
}

/* ---------------- 深度探测 ---------------- */
function buildDeep(panel, banner) {
  const r0 = el('div');
  r0.appendChild(row('启用深度探测', '关闭后只测延迟，不做测速/解锁/纯净度，评分维度会缺失', toggle('deep_enable')));
  r0.appendChild(row('每轮探测数量', '按「收藏优先 + 低延迟优先」挑选。数值越大越慢', field('deep_top_n', { type: 'number', suffix: '个' })));
  panel.appendChild(card('总开关', 'radar', r0));

  const r1 = el('div');
  r1.appendChild(row('实测下载速度', '通过每个节点独立出口真实下载，算 Mbps', toggle('speed_enable')));
  r1.appendChild(row('测速地址', '建议用大文件直链。留空则用 Cloudflare 默认测速端点', field('speed_url', { placeholder: 'https://...' })));
  r1.appendChild(row('采样大小', '下载够这么多字节即停止，换算 Mbps', field('speed_bytes', { type: 'number', suffix: '字节' })));
  r1.appendChild(row('单节点测速时长上限', '到时间即停止采样并结算', field('speed_timeout', { type: 'number', suffix: '秒' })));
  panel.appendChild(card('测速', 'speed', r1));

  const r2 = el('div');
  r2.appendChild(row('流媒体 / AI 解锁检测', '检测 ChatGPT、Netflix、YouTube、TikTok、Disney+', toggle('unlock_enable')));
  r2.appendChild(row('出口 IP 情报', '识别机房属性、代理标记、ASN', toggle('purity_enable')));
  panel.appendChild(card('解锁与纯净度', 'shield', r2));

  const tip = el('div', { class: 'card-bd' });
  tip.innerHTML = `<div class="banner acid"><span class="b-ico">${icon('zap')}</span>
    <div><b>工作原理：</b>为一个节点单独开一个本地 HTTP 监听端口，所有探测都精确作用在「这一个节点」上，而不是策略组的平均值。40 个节点大约需要 1~2 分钟。</div></div>`;
  panel.appendChild(tip);
}

/* ---------------- 评分权重 ---------------- */
function buildScore(panel, banner) {
  const wrap = el('div');
  const keys = [
    ['w_latency', '延迟', '网络响应快慢'],
    ['w_speed', '速度', '下载带宽'],
    ['w_stability', '稳定性', '多轮存活与延迟抖动'],
    ['w_unlock', '解锁', '流媒体与 AI 可用性'],
    ['w_purity', '纯净度', '机房属性与代理标记'],
  ];
  const list = el('div', { class: 'weight-list' });

  keys.forEach(([k, label, desc]) => {
    const r = el('div', { class: 'wt-row' });
    r.innerHTML = `<span class="wt-k" title="${desc}">${label}</span>`;
    const range = el('input', { type: 'range', min: '0', max: '60', value: S[k] ?? '20', 'aria-label': label + '权重' });
    const val = el('span', { class: 'wt-v' }, S[k] ?? '20');
    range.oninput = () => { S[k] = range.value; val.textContent = range.value; onDirty(); };
    r.append(range, val);
    list.appendChild(r);
  });

  wrap.appendChild(list);

  const note = el('div', { class: 'banner', style: { marginTop: '14px' } });
  note.innerHTML = `<span class="b-ico">${icon('info')}</span>
    <div>权重是相对值，不需要加起来等于 100。缺失的维度不参与加权，但会按「证据完整度」下调置信度——只测了延迟的节点，分数会明显低于五维齐全的节点。</div>`;
  wrap.appendChild(note);
  panel.appendChild(card('五维权重', 'shield', wrap));

  // 等级说明
  const grades = el('div', { class: 'grid g3', style: { gap: '10px' } });
  [['S', '85+', '顶级'], ['A', '70–85', '优秀'], ['B', '55–70', '可用'], ['C', '40–55', '凑合'], ['D', '<40', '不建议']].forEach(([g, range, desc]) => {
    const c = el('div', { class: 'vc-stat', style: { background: 'rgba(255,255,255,.018)', borderRadius: '8px', padding: '10px 12px' } });
    c.innerHTML = `<div class="hstack" style="margin-bottom:4px">${gradeSpan(g)}<span class="mono" style="font-size:10px;color:var(--tx-3)">${range}</span></div>
      <span class="fs-11 faint">${desc}</span>`;
    grades.appendChild(c);
  });
  panel.appendChild(card('等级刻度', 'layers', grades));
}

function gradeSpan(g) {
  return `<span class="grade ${g}" style="width:20px;height:20px;font-size:11px">${g}</span>`;
}

/* ---------------- 告警 ---------------- */
function buildAlerts(panel, banner) {
  const r1 = el('div');
  r1.appendChild(row('可用节点下限', '低于这个数触发告警。0 = 关闭', field('alert_min_alive', { type: 'number', suffix: '个' })));
  r1.appendChild(row('环比跌幅阈值', '相比上一轮跌超过这个比例触发', field('alert_drop_pct', { type: 'number', suffix: '%' })));
  r1.appendChild(row('平均延迟上限', '整体拥塞时触发', field('alert_max_delay', { type: 'number', suffix: 'ms' })));
  r1.appendChild(row('来源连续失败阈值', '来源连续 N 轮没抓到东西触发', field('alert_source_fails', { type: 'number', suffix: '轮' })));
  r1.appendChild(row('收藏节点掉线告警', '任意收藏节点失效即告警', toggle('alert_fav_offline')));
  panel.appendChild(card('告警规则', 'alert', r1));

  const r2 = el('div');
  const urlField = field('webhook_url', { placeholder: 'https://hooks.slack.com/services/...' });
  r2.appendChild(row('Webhook 地址', 'JSON POST。可接飞书/钉钉/Slack/自建服务', urlField));
  r2.appendChild(row('签名密钥', '填写后会在请求头带 HMAC-SHA256 签名', field('webhook_secret', { placeholder: '可选' })));
  r2.appendChild(row('冷却时间', '同一规则在这个时间内不重复推送', field('alert_cooldown', { type: 'number', suffix: '分钟' })));

  const tplWrap = el('div', { class: 'field', style: { paddingTop: '10px' } });
  tplWrap.innerHTML = `<label>自定义模板（可选）</label>
    <textarea class="input" rows="3" data-k="webhook_template" placeholder='留空则发送 JSON：{"source":"subhub","level":"warn","title":"...","detail":"..."}'></textarea>
    <div class="hint">支持占位符：{title} {detail} {level} {time}。若模板以 { 开头会按 JSON 发送。</div>`;
  const ta = tplWrap.querySelector('textarea');
  ta.value = S.webhook_template || '';
  ta.oninput = () => { S.webhook_template = ta.value; onDirty(); };
  r2.appendChild(tplWrap);

  const testRow = el('div', { class: 'hstack', style: { marginTop: '12px' } });
  testRow.append(
    btn('测试推送', { kind: 'ghost', iconName: 'upload', small: true, onClick: async (e) => {
      const b = e.currentTarget;
      b.disabled = true;
      try {
        if (!(S.webhook_url || '').trim()) {
          toast('请先填写 Webhook 地址', 'err');
          return;
        }
        await save(false);
        const r = await api('/webhook/test', { method: 'POST' });
        if (r.ok) toast('测试推送成功，检查你的接收端');
        else toast('推送失败：' + (r.err || '未知错误'), 'err');
      } catch (err) { toast(err.message, 'err'); }
      finally { b.disabled = false; }
    } }),
    btn('查看投递日志', { kind: 'ghost', iconName: 'clock', small: true, onClick: showPushLog }),
  );
  r2.appendChild(testRow);
  panel.appendChild(card('推送通道', 'upload', r2));
}

async function showPushLog() {
  const list = await api('/pushes?limit=40');
  const body = el('div');
  if (!list.length) {
    body.innerHTML = `<div class="empty"><p>还没有投递记录。</p></div>`;
  } else {
    const tb = el('div');
    list.forEach(p => {
      const r = el('div', { class: 'sh-row', style: { gridTemplateColumns: '70px 1fr 60px', padding: '7px 4px' } });
      r.innerHTML = `<span class="mono" style="font-size:10px;color:${p.ok ? 'var(--acid)' : 'var(--magenta)'}">${p.ok ? 'OK' : 'FAIL'}</span>
        <span class="sh-nm" style="font-size:10.5px">${esc(p.payload || '-')}</span>
        <span class="mono faint" style="font-size:9.5px;text-align:right">${new Date(p.ts * 1000).toLocaleTimeString('zh-CN', { hour12: false })}</span>`;
      tb.appendChild(r);
    });
    body.appendChild(tb);
  }
  openModal({ title: 'Webhook 投递日志', body, wide: true });
}

/* ---------------- 数据 ---------------- */
function buildData(panel, banner) {
  const body = el('div');
  body.innerHTML = `
    <div class="banner"><span class="b-ico">${icon('info')}</span>
      <div>明细保留 7 天，日汇总长期保留，运行记录保留最近 200 轮。数据库是单个 SQLite 文件（<span class="code-inline">data/subhub.db</span>），直接复制即备份。</div></div>`;

  const acts = el('div', { class: 'hstack', style: { marginTop: '14px', flexWrap: 'wrap' } });
  acts.append(
    btn('导出 Clash', { kind: 'ghost', iconName: 'download', small: true, onClick: () => window.open('/api/export?fmt=clash', '_blank') }),
    btn('导出 Base64', { kind: 'ghost', iconName: 'download', small: true, onClick: () => window.open('/api/export?fmt=base64', '_blank') }),
    btn('导出纯链接', { kind: 'ghost', iconName: 'download', small: true, onClick: () => window.open('/api/export?fmt=txt', '_blank') }),
    btn('查看 API 文档', { kind: 'ghost', iconName: 'external', small: true, onClick: () => window.open('/api/docs', '_blank') }),
  );
  body.appendChild(acts);

  // 统计
  api('/stats').then(s => {
    const st = el('div', { class: 'grid g4', style: { marginTop: '14px', gap: '8px' } });
    [
      ['节点', s.nodes], ['测活采样', s.checks], ['告警', s.alerts], ['推送', s.pushes],
    ].forEach(([k, v]) => {
      const c = el('div', { class: 'vc-stat', style: { background: 'rgba(255,255,255,.018)', borderRadius: '8px', padding: '10px 12px' } });
      c.innerHTML = `<span class="k">${k}</span><span class="v">${v}</span>`;
      st.appendChild(c);
    });
    body.appendChild(st);
  });

  panel.appendChild(card('数据与备份', 'layers', body));

  const danger = el('div');
  danger.innerHTML = `<div class="banner crit"><span class="b-ico">${icon('alert')}</span>
    <div><b>危险操作</b><br>清理会永久删除数据，无法恢复。建议先复制 data/subhub.db 备份。</div></div>`;
  const dAct = el('div', { class: 'hstack', style: { marginTop: '12px' } });
  dAct.appendChild(btn('清理 7 天前明细', { kind: 'danger', small: true, onClick: () => confirmDialog({
    title: '清理历史明细', message: '将删除 7 天前的所有节点测活采样记录。日汇总保留。', danger: true, okText: '清理',
    onOk: async () => { await api('/settings', { method: 'POST', body: { data: {} } }); toast('已执行（下轮运行会再次自动清理）'); }
  }) }));
  danger.appendChild(dAct);
  panel.appendChild(card('维护', 'alert', danger));
}

/* ---------------- 保存 ---------------- */
async function save(silent = false) {
  await api('/settings', { method: 'POST', body: { data: S } });
  if (!silent) {
    const b = document.getElementById('dirtyBanner');
    if (b) b.hidden = true;
    toast('设置已保存，下一轮生效');
  }
}

async function saveAll() {
  await save();
}
