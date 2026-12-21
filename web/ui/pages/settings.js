// ============ 设置：多久测一轮、测哪些站点、怎么收藏、出事怎么知道 ============
// 左边是分区目录，右边一张卡片一个主题。填的东西先留在页面上，点「保存」才写回去；
// 目标站点的增删、开关是即时生效的，不经过保存条。
import { h, put, api, svg, fmtNum, fmtTime, fmtSpeed, targetIcon, debounce } from '../core.js';
import * as store from '../store.js';
import { toast, switchEl, confirmDlg, empty, card, skeleton } from '../kit.js';

export const title = '设置';
export const sub = '多久测一轮、测哪些站点、怎么收藏';

// 顺序就是卡片在页面里的顺序：宽屏分两栏，前四张落在左栏（怎么测），后三张落在右栏（告警与维护）
const SECTIONS = [['schedule', '调度'], ['targets', '目标站点'], ['vault', '收藏规则'], ['advanced', '高级'],
  ['alerts', '告警'], ['speed', '测速'], ['data', '数据维护']];
// 数字输入的范围与单位。min / max 只在这里把关，后端不限制。
const NUM = {
  run_interval_min: { min: 10, max: 1440, unit: '分钟' },
  sched_window_start: { min: 0, max: 23, unit: '点' }, sched_window_end: { min: 0, max: 23, unit: '点' },
  tg_pages: { min: 1, max: 10, unit: '页' },
  prescreen_timeout: { min: 0.5, max: 30, step: 0.5, unit: '秒' },
  probe_concurrency: { min: 16, max: 4000, unit: '个' },
  probe_rps: { min: 0, max: 500, unit: '次 / 秒' },
  listener_batch: { min: 100, max: 5000, unit: '个' },
  fav_in_rounds: { min: 1, max: 50, unit: '轮' }, fav_out_rounds: { min: 1, max: 50, unit: '轮' },
  fav_hard_days: { min: 1, max: 365, unit: '天' }, fav_min_targets: { min: 0, max: 50, unit: '个' },
  cleanup_dead_days: { min: 1, max: 365, unit: '天' }, checks_retention_days: { min: 1, max: 365, unit: '天' },
  events_retention_days: { min: 1, max: 365, unit: '天' }, rounds_retention: { min: 10, max: 2000, unit: '轮' },
  alert_usable_min: { min: 0, max: 10000, unit: '个' }, alert_drop_pct: { min: 1, max: 100, unit: '%' },
  alert_avg_latency: { min: 100, max: 10000, unit: 'ms' }, alert_source_fails: { min: 1, max: 100, unit: '轮' },
  alert_cooldown_min: { min: 0, max: 1440, unit: '分钟' },
};
const LABEL = { run_interval_min: '测试间隔', fav_in_rounds: '连续几轮进收藏', fav_out_rounds: '连续几轮移出', alert_usable_min: '可用节点下限' };

export async function render(host, ctx) {
  host.append(skeleton([[12, 48]], [[3, 300], [9, 300]]));
  let cfg, tD;
  try { [cfg, tD] = await Promise.all([api('/api/settings'), api('/api/targets')]); }
  catch (e) {
    host.replaceChildren(empty({ icon: 'alert', title: '设置加载失败', hint: e.message,
      action: h('button', { class: 'btn', onclick: () => location.reload() }, '重试') }));
    return;
  }
  if (ctx.dead) return;
  let targets = tD.targets || [];
  let draft = { ...cfg }, orig = { ...cfg };
  const touched = new Set();
  const controls = {};          // key → 把值画回控件（放弃修改时用）
  const inputs = {};            // key → 数字输入框（不合法时标红）

  /* ---------------- 表单控件 ---------------- */
  const changed = () => [...touched].filter((k) => String(draft[k] ?? '') !== String(orig[k] ?? ''));
  const paintSave = () => { savebar.hidden = !changed().length; };
  const touch = (key, v) => { touched.add(key); draft[key] = v; inputs[key]?.classList.remove('bad'); paintSave(); };

  function numField(label, key, hint, cls = '') {
    const m = NUM[key] || {};
    const inp = h('input', { class: `input num ${cls}`.trim(), type: 'number', value: draft[key] ?? '', min: m.min, max: m.max, step: m.step || 1,
      'aria-label': label, style: { width: '116px' },
      oninput: () => touch(key, inp.value === '' ? null : Number(inp.value)) });
    inputs[key] = inp;
    controls[key] = (v) => { inp.value = v ?? ''; };
    return h('label', { class: 'field' }, h('span', { class: 'lab' }, label),
      h('span', { class: 'row' }, inp, m.unit ? h('span', { class: 'small muted' }, m.unit) : null),
      hint ? h('span', { class: 'hint' }, hint) : null);
  }
  function switchField(label, key, hint, after) {
    const sw = switchEl(!!draft[key], (v) => { touch(key, v ? 1 : 0); after && after(v); }, label);
    controls[key] = (v) => { sw.classList.toggle('on', !!v); sw.setAttribute('aria-checked', v ? 'true' : 'false'); };
    return h('div', { class: 'check', style: { alignSelf: 'start' } }, sw,
      h('div', { class: 'grow' }, h('div', { class: 'small', style: { fontWeight: 600 } }, label), hint ? h('div', { class: 'hint' }, hint) : null));
  }
  function textField(label, key, { hint = '', mono = true, secret = false } = {}) {
    const inp = h('input', { class: `input${mono ? ' mono' : ''}`, type: secret ? 'password' : 'text', value: draft[key] || '',
      'aria-label': label, autocomplete: 'off', spellcheck: 'false', placeholder: secret ? '可不填' : '',
      oninput: () => touch(key, inp.value) });
    controls[key] = (v) => { inp.value = v || ''; };
    return h('label', { class: 'field' }, h('span', { class: 'lab' }, label), inp, hint ? h('span', { class: 'hint' }, hint) : null);
  }

  async function save() {
    const body = {}, bad = [];
    for (const k of changed()) {
      let v = draft[k];
      if (NUM[k]) {
        v = Number(v);
        if (!Number.isFinite(v) || v < NUM[k].min || v > NUM[k].max) { bad.push(k); continue; }
        if (!NUM[k].step || NUM[k].step >= 1) v = Math.round(v);
      } else if (typeof orig[k] === 'number') v = Number(v);
      body[k] = v == null ? '' : v;
    }
    if (bad.length) {
      bad.forEach((k) => inputs[k]?.classList.add('bad'));
      toast(`有 ${bad.length} 项填得不合法（标红的那些），改一下再保存`, 'warn');
      inputs[bad[0]]?.focus();
      return;
    }
    if (!Object.keys(body).length) { touched.clear(); paintSave(); return; }
    try {
      await api('/api/settings', { method: 'POST', body });
      Object.assign(orig, body); Object.assign(cfg, body);
      touched.clear(); paintSave(); vaultPaint();
      toast('已保存，下一轮测试按新的来', 'ok');
      store.refresh(200);
    } catch (e) { toast(e.message, 'err'); }
  }
  function discard() {
    draft = { ...orig }; touched.clear();
    for (const [k, set] of Object.entries(controls)) set(orig[k]);
    host.querySelectorAll('.input.bad').forEach((i) => i.classList.remove('bad'));
    paintSave(); vaultPaint();
  }

  const savebar = h('div', { class: 'savebar float', hidden: true, role: 'status' },
    h('span', { class: 'sv-state dirty' }, '设置有改动，还没保存'),
    h('button', { class: 'btn ghost', onclick: discard }, '放弃'),
    h('button', { class: 'btn primary', onclick: save }, '保存'));

  /* ---------------- 调度 ---------------- */
  const hourRow = h('div', { class: 'form-row', style: { marginTop: 'var(--sp-4)' } },
    numField('从几点', 'sched_window_start', '0 – 23，整点'),
    numField('到几点', 'sched_window_end', '可以跨零点，比如 23 到 6'));
  const sched = card({ title: '多久自动测一轮', body: [
    h('div', { class: 'form-row' }, numField('测试间隔', 'run_interval_min', '一轮大约要 8 – 10 分钟，间隔别比它短。')),
    h('div', { style: { marginTop: 'var(--sp-4)' } }, switchField('只在指定时段自动跑', 'sched_window_enabled', '比如夜里 2 点到 6 点，避开白天用网高峰。手动点「立即测试」不受限制。', (v) => { hourRow.hidden = !v; })),
    hourRow,
    h('div', { class: 'form-row', style: { marginTop: 'var(--sp-4)' } },
      numField('每个 TG 频道抓几页', 'tg_pages', '页数越多抓到的越多，采集阶段也越久。')),
    h('div', { style: { marginTop: 'var(--sp-4)' } }, switchField('老失败的节点少测几次', 'cold_backoff', '连续失败的节点按轮次降频重测，一轮能省下大量时间。关掉后每个节点每轮都测。')),
  ] });
  hourRow.hidden = !draft.sched_window_enabled;

  /* ---------------- 目标站点（即时生效） ---------------- */
  const tgtList = h('div', { class: 'list-rows' });
  async function patchT(id, body) {
    try { await api(`/api/targets/${id}`, { method: 'PATCH', body }); store.refresh(200); }
    catch (e) { toast(e.message, 'err'); await reloadTargets(); }
  }
  async function reloadTargets() {
    try { targets = (await api('/api/targets')).targets || []; if (!ctx.dead) { paintTargets(); vaultPaint(); } }
    catch (e) { toast(e.message, 'err'); }
  }
  function paintTargets() {
    put(tgtList, ...targets.map((t, i) => h('div', { class: 'list-row tgt' },
      h('span', { class: 'row' }, targetIcon(t.url, 22),
        switchEl(!!t.enabled, async (v) => { await patchT(t.id, { enabled: v ? 1 : 0 }); t.enabled = v ? 1 : 0; vaultPaint(); }, `${t.name}：${t.enabled ? '停用' : '启用'}`)),
      h('div', { class: 'list-main' },
        h('div', { class: 'list-name' }, t.name, t.enabled ? null : h('span', { class: 'tag' }, '已停用')),
        // URL 独占一行、占满名称列：它是最长的内容，和超时挤一行只会被压成 https://www.go…
        h('div', { class: 'list-url', title: t.url }, t.url)),
      h('label', { class: 'tgt-timeout', title: '每轮连接这个地址的超时' },
        h('input', { class: 'input sm num', type: 'number', value: t.timeout_s, min: 1, max: 60,
          'aria-label': `${t.name} 的超时`, onchange: (e) => { const v = Number(e.target.value); if (v >= 1 && v <= 60) patchT(t.id, { timeout_s: v }); else e.target.value = t.timeout_s; } }),
        h('span', { class: 'xsmall muted' }, '秒')),
      h('span', { class: 'row', style: { gap: '2px' } },
        h('button', { class: 'icon-btn', 'aria-label': `${t.name} 上移`, disabled: i === 0, html: `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 15 6-6 6 6"/></svg>`, onclick: () => move(i, -1) }),
        h('button', { class: 'icon-btn', 'aria-label': `${t.name} 下移`, disabled: i === targets.length - 1, html: svg('down', 16), onclick: () => move(i, 1) }),
        h('button', { class: 'icon-btn danger', 'aria-label': `删除 ${t.name}`, html: svg('trash', 16), onclick: () => delTarget(t) })))));
    if (!targets.length) put(tgtList, h('p', { class: 'hint', style: { padding: '12px 0' } }, '还没有目标站点。至少要有一个，才测得出节点能不能用。'));
  }
  async function move(i, dir) {
    const j = i + dir;
    if (j < 0 || j >= targets.length) return;
    const next = [...targets];
    [next[i], next[j]] = [next[j], next[i]];
    try {
      for (let k = 0; k < next.length; k++) await api(`/api/targets/${next[k].id}`, { method: 'PATCH', body: { sort: k } });
      store.refresh(200);
      await reloadTargets();
    } catch (e) { toast(e.message, 'err'); }
  }
  async function delTarget(t) {
    if (!(await confirmDlg(`删除站点「${t.name}」`, '以后不再测它。节点表里这一列会消失，其它站点的结果不受影响。', '删除', true))) return;
    try { await api(`/api/targets/${t.id}`, { method: 'DELETE' }); toast('已删除', 'ok'); store.refresh(200); await reloadTargets(); }
    catch (e) { toast(e.message, 'err'); }
  }
  const tn = h('input', { class: 'input', placeholder: '名称，例如 Netflix', 'aria-label': '新站点的名称' });
  const tu = h('input', { class: 'input mono', placeholder: 'https://…（要能快速返回的地址）', 'aria-label': '新站点的地址', spellcheck: 'false' });
  const tt = h('input', { class: 'input num', type: 'number', value: 5, min: 1, max: 60, style: { width: '76px' }, 'aria-label': '新站点的超时' });
  async function addTarget() {
    const name = tn.value.trim(), url = tu.value.trim();
    if (!name || !/^https?:\/\//.test(url)) { toast('名称和一个 http(s) 开头的地址都要填', 'warn'); return; }
    try {
      await api('/api/targets', { method: 'POST', body: { name, url, timeout_s: Number(tt.value) || 5 } });
      tn.value = ''; tu.value = '';
      toast(`已添加 ${name}，下一轮就会测它`, 'ok');
      store.refresh(200);
      await reloadTargets();
    } catch (e) { toast(e.message, 'err'); }
  }
  paintTargets();
  const tgtCard = card({ title: '测节点能不能连上哪些站点', sub: '每轮都会连一次这些地址，通了才算节点可用', flush: true, body: tgtList });
  // 添加行：名称 + 地址各占一半，超时和按钮收在右侧一行，别让三个控件各自折行
  tgtCard.append(h('div', { class: 'addbar' },
    h('div', { class: 'addbar-fields' }, tn, tu),
    h('div', { class: 'addbar-acts' },
      h('label', { class: 'row xsmall muted', style: { gap: '6px' } }, '超时', tt, '秒'),
      h('button', { class: 'btn primary', html: `${svg('plus', 15)}<span>添加</span>`, onclick: addTarget }))));

  /* ---------------- 收藏规则 ---------------- */
  const ruleTxt = h('p', { class: 'note' });
  function vaultPaint() {
    const on = !!draft.fav_enabled;
    const n = Number(draft.fav_in_rounds), out = Number(draft.fav_out_rounds), days = Number(draft.fav_hard_days);
    const minT = Number(draft.fav_min_targets) || 0;
    const enabled = targets.filter((t) => t.enabled).length;
    const how = minT ? `至少 ${minT} 个站点连通` : `全部${enabled ? ` ${enabled} 个` : ''}站点都连通`;
    put(ruleTxt, !on ? '自动收藏已关闭：节点不会自动进收藏库，已经在里面的保持不动。手动锁定的仍然有效。'
      : `现在：连续 ${n} 轮${how}的节点进收藏；之后连续 ${out} 轮没达标，或 ${days} 天没恢复，就移出。`);
    favFields.hidden = !on;
  }
  const favFields = h('div', {},
    h('div', { class: 'form-row3' },
      numField('连续几轮进收藏', 'fav_in_rounds', '越大越严，进得慢但更稳'),
      numField('连续几轮移出', 'fav_out_rounds', '偶尔断一轮不至于被踢'),
      numField('几天没恢复就移出', 'fav_hard_days', '防止早已失效的节点一直占位')),
    h('div', { class: 'form-row', style: { marginTop: 'var(--sp-4)' } },
      numField('至少连通几个站点', 'fav_min_targets', '0 表示全部站点都要连通')));
  const vaultCard = card({ title: '什么样的节点算「稳定」，进收藏库', body: [
    switchField('自动收藏', 'fav_enabled', '每轮测完自动把稳定的节点收进来、把不行的移出去。', () => vaultPaint()),
    h('div', { style: { marginTop: 'var(--sp-4)' } }, ruleTxt), favFields] });

  /* ---------------- 告警 ---------------- */
  const alertList = h('div', { class: 'list-rows' });
  const ackBtn = h('button', { class: 'btn sm', onclick: async () => {
    try { await api('/api/alerts/ack', { method: 'POST' }); await loadAlerts(); } catch (e) { toast(e.message, 'err'); }
  } }, '全部标为已读');
  async function loadAlerts() {
    try {
      const d = await api('/api/alerts?limit=8');
      if (ctx.dead) return;
      const lv = { warn: ['注意', 'warn'], critical: ['严重', 'danger'], info: ['信息', ''] };
      put(alertList, ...(d.alerts || []).map((a) => h('div', { class: 'list-row alert-row' },
        h('span', { class: 'ev-time', style: { width: '96px' } }, fmtTime(a.ts)),
        h('span', { class: `tag ${lv[a.level]?.[1] || ''}`.trim() }, lv[a.level]?.[0] || a.level),
        h('div', { class: 'list-main' }, h('div', { class: 'small', style: a.acked ? '' : 'font-weight:600' }, a.title)),
        a.acked ? h('span', { class: 'muted xsmall' }, '已读') : h('span', { class: 'tag' }, '未读'))));
      if (!(d.alerts || []).length) put(alertList, h('p', { class: 'hint', style: { padding: '12px 0' } }, '还没有告警记录。'));
      ackBtn.hidden = !(d.alerts || []).some((a) => !a.acked);
    } catch { /* 列表取不到不影响设置本身 */ }
  }
  loadAlerts();
  const testBtn = h('button', { class: 'btn', onclick: async (e) => {
    const b = e.currentTarget; b.disabled = true;
    try {
      // 测试推送到的是已保存的地址：还有没保存的修改就先存了
      if (changed().length) await save();
      const r = await api('/api/webhook/test', { method: 'POST' });
      if (r.ok) toast('已发出，去接收端看一眼', 'ok'); else toast(r.err || r.msg || '发送失败', 'err');
    } catch (err) { toast(err.message, 'err'); } finally { b.disabled = false; }
  } }, '发一条测试消息');
  const alertsCard = card({ title: '出事了怎么告诉你', body: [
    h('div', { class: 'form-row' },
      numField('可用节点少于', 'alert_usable_min', '少到这个数就提醒'),
      numField('可用数量比上一轮跌了', 'alert_drop_pct', '跌这么多就提醒')),
    h('div', { class: 'form-row', style: { marginTop: 'var(--sp-4)' } },
      numField('平均延迟超过', 'alert_avg_latency', '可用节点的平均延迟超过它就提醒'),
      numField('来源连续失败', 'alert_source_fails', '同一个来源连着失败这么多轮就提醒')),
    h('div', { class: 'form-row', style: { marginTop: 'var(--sp-4)' } },
      numField('同一类告警间隔', 'alert_cooldown_min', '这么久之内不重复提醒')),
    h('div', { class: 'set-sub' }, '推送到哪里'),
    h('div', { class: 'form-row' }, textField('Webhook 地址', 'webhook_url', { hint: 'POST 一段 JSON 过去。兼容的企业微信 / 飞书 / Discord 机器人都能用。' }),
      textField('签名密钥', 'webhook_secret', { hint: '可不填。填了会带 X-Api-Hub-Signature 头。', secret: true })),
    h('div', { class: 'row', style: { marginTop: 'var(--sp-4)' } }, testBtn, h('span', { class: 'hint' }, '用的是上面填的地址。')),
    h('div', { class: 'row', style: { marginTop: 'var(--sp-5)' } }, h('span', { class: 'set-sub', style: { margin: 0 } }, '最近的告警'), h('span', { class: 'spacer' }), ackBtn),
    alertList] });

  /* ---------------- 测速 ---------------- */
  const speedBox = h('div', { class: 'stack' });
  let speedTimer = 0, lastSpeed = null;
  const favBtn = h('button', { class: 'btn', onclick: (e) => startSpeed(e, true) }, '测收藏节点');
  const allBtn = h('button', { class: 'btn primary', onclick: (e) => startSpeed(e, false) }, '测全部可用节点');
  function paintSpeed(st) {
    lastSpeed = st;
    if (ctx.dead) return;
    if (st.running) {
      favBtn.disabled = allBtn.disabled = true;
      put(speedBox, h('div', { class: 'row' }, h('span', { class: 'spin' }), h('span', { class: 'small' }, `正在测速：${fmtNum(st.done)} / ${fmtNum(st.total)}`)),
        h('div', { class: 'bar' }, h('i', { style: { transform: `scaleX(${st.total ? Math.max(0.02, st.done / st.total) : 0.02})` } })));
      clearTimeout(speedTimer);
      speedTimer = setTimeout(() => api('/api/speed/status').then(paintSpeed).catch(() => {}), 1000);
      return;
    }
    // 跑批时测速会抢带宽，后端也会拒：按钮先灰掉，说明原因
    const busy = !!(store.state.st || {}).running;
    favBtn.disabled = allBtn.disabled = busy;
    const r = st.result;
    put(speedBox,
      busy ? h('div', { class: 'note' }, '正在跑测试。测速会抢带宽、把延迟结果带偏，等这一轮结束再测。') : null,
      !r ? (busy ? null : h('p', { class: 'hint' }, '还没测过速。测速会真的下载一小段文件，看每个节点实际能跑多快。'))
      : r.ok
      ? h('div', {},
        h('div', { class: 'stats' },
          h('div', { class: 'stat' }, h('div', { class: 'stat-lab' }, '测了'), h('div', { class: 'stat-val' }, fmtNum(r.tested), h('small', {}, '个'))),
          h('div', { class: 'stat' }, h('div', { class: 'stat-lab' }, '跑得动'), h('div', { class: 'stat-val' }, fmtNum(r.ok_count), h('small', {}, '个'))),
          h('div', { class: 'stat' }, h('div', { class: 'stat-lab' }, '平均'), h('div', { class: 'stat-val' }, fmtSpeed(r.avg_kbps))),
          h('div', { class: 'stat' }, h('div', { class: 'stat-lab' }, '最快'), h('div', { class: 'stat-val' }, fmtSpeed(r.max_kbps)))),
        h('p', { class: 'hint', style: { marginTop: 'var(--sp-3)' } }, '结果写在节点页的「下载」一列，点表头可以按速度排序。'))
      : h('div', { class: 'note warn' }, r.msg || '测速失败'));
  }
  const startSpeed = async (e, onlyFav) => {
    try {
      const r = await api('/api/speed/test', { method: 'POST', body: { only_fav: onlyFav } });
      toast(r.msg || '测速已开始', 'info');
      paintSpeed(await api('/api/speed/status'));
    } catch (err) { toast(err.message, 'err'); }
  };
  api('/api/speed/status').then(paintSpeed).catch(() => {});
  // 这一轮跑完了：把按钮放开，把上次的结果摆回来
  ctx.on('status', (st, prev) => { if (!st.running && lastSpeed && favBtn.disabled) paintSpeed(lastSpeed); });
  const speedCard = card({ title: '测下载速度', sub: '真的下载一小段文件，看每个节点实际能跑多快', body: [
    speedBox,
    h('div', { class: 'row wrap', style: { gap: 'var(--sp-2)', marginTop: 'var(--sp-4)' } }, favBtn, allBtn)] });

  /* ---------------- 数据维护 ---------------- */
  const maintBox = h('div', { class: 'stack' });
  async function paintMaint() {
    try {
      const s = await api('/api/maintenance/status');
      if (ctx.dead) return;
      const cell = (lab, val) => h('div', { class: 'maint-cell' }, h('dt', {}, lab), h('dd', {}, val));
      put(maintBox,
        h('dl', { class: 'maint-grid' }, cell('数据库大小', `${s.db_mb} MB`), cell('节点', `${fmtNum(s.nodes)}`),
          cell('其中已失效', fmtNum(s.dead)), cell('测试明细', fmtNum(s.checks)), cell('事件', fmtNum(s.events)), cell('轮次', fmtNum(s.rounds)),
          cell('空闲页', `${s.free_pct}%`), cell('整理建议', s.vacuum_recommended ? '该回收空间了' : '不用')),
        s.vacuum_recommended ? h('div', { class: 'note warn' }, '库里有不少清理后空出来的页，点下面的「回收磁盘空间」把文件变小。') : null);
    } catch { /* 体检接口偶尔超时不影响其它操作 */ }
  }
  paintMaint();
  const busy = () => store.state.st.running;
  const maint = (label, icon, fn, cls = 'btn') => h('button', { class: cls, html: `${svg(icon, 15)}<span>${label}</span>`, onclick: async (e) => {
    const b = e.currentTarget; b.disabled = true;
    try { await fn(); } catch (err) { toast(err.message, 'err'); } finally { b.disabled = false; }
  } });
  const dataCard = card({ title: '数据库与清理', body: [
    maintBox,
    h('div', { class: 'set-sub' }, '保留多久'),
    h('div', { class: 'form-row' },
      numField('失效节点保留', 'cleanup_dead_days', '失效这么多天就删掉'),
      numField('测试明细保留', 'checks_retention_days', '只留这么多天。这是库里最大的一张表')),
    h('div', { class: 'form-row', style: { marginTop: 'var(--sp-3)' } },
      numField('事件保留', 'events_retention_days', '只留这么多天'),
      numField('轮次记录保留', 'rounds_retention', '只留这么多轮')),
    h('div', { class: 'set-sub' }, '马上做'),
    // 四个动作排成 2×2 的等宽格：折行时也左右对齐，不会像现在这样长短不齐地掉到第二行
    h('div', { class: 'btn-grid' },
      maint('立即备份', 'database', async () => { const r = await api('/api/backup', { method: 'POST' }); toast(`已备份到 ${r.path}`, 'ok', 5000); }),
      maint('按保留策略清一次', 'broom', async () => { const r = await api('/api/maintenance/purge', { method: 'POST' }); toast(r.msg, 'ok', 4200); paintMaint(); store.refresh(200); }),
      maint('回收磁盘空间', 'download', async () => {
        if (busy()) { toast('测试进行中，整理数据库要独占库，等它跑完再来', 'warn'); return; }
        if (!(await confirmDlg('回收磁盘空间', '整理数据库期间界面会卡住几十秒，期间不要关掉服务。现在做吗？', '开始整理'))) return;
        const r = await api('/api/maintenance/vacuum', { method: 'POST' });
        toast(`${r.msg}，已回收`, 'ok', 4200); paintMaint();
      }),
      maint('清理重复节点', 'dups', async () => {
        const d = await api('/api/nodes/dups');
        if (!d.extra) { toast('没有重复的节点', 'ok'); return; }
        if (!(await confirmDlg('清理重复节点', `${d.msg}。同一台服务器、同一个端口、同一种协议的只留延迟最好的那个。`, '清理', true))) return;
        const r = await api('/api/nodes/dups/prune', { method: 'POST', body: { keep: 'best' } });
        toast(r.msg, 'ok'); store.refresh(200); paintMaint();
      }))] });

  /* ---------------- 高级 ---------------- */
  const advCard = card({ title: '测试参数', sub: '一般不用动。改之前先看每一项的说明。', body: [
    h('div', { class: 'form-row' },
      numField('端口预筛超时', 'prescreen_timeout', '太小会漏掉慢但能用的节点'),
      numField('同时在途的请求', 'probe_concurrency', '太多会占满本机的端口')),
    h('div', { class: 'form-row', style: { marginTop: 'var(--sp-4)' } },
      numField('每秒最多发多少请求', 'probe_rps', '0 表示不限。Windows 上临时端口少，默认 36'),
      numField('每批装入的节点数', 'listener_batch', '一批测完再装下一批')),
    h('div', { style: { marginTop: 'var(--sp-4)' } },
      textField('mihomo 路径', 'mihomo_binary', { hint: '留空用自带的。换了位置才需要填。', mono: true }))] });

  /* ---------------- 组装 ---------------- */
  // 没有分区目录了：卡片按 SECTIONS 的顺序直接铺成两栏，靠卡片标题本身指路
  [sched, tgtCard, vaultCard, advCard, alertsCard, speedCard, dataCard].forEach((c, i) => { c.id = 'set-' + SECTIONS[i][0]; c.classList.add('set-sec'); });
  host.replaceChildren(h('div', { class: 'set-main' }, sched, tgtCard, vaultCard, advCard, alertsCard, speedCard, dataCard));
  // 保存条放到页面容器外面：#page 带着进场动画，fixed 元素放进去定位会跑偏
  document.getElementById('layer').append(savebar);
  ctx.offs.push(() => savebar.remove());
  vaultPaint();
  ctx.offs.push(() => clearTimeout(speedTimer));
  // 带 ?sec= 过来（外部链接、刷新前的位置）时直接滚到那一张卡
  const sec = ctx.params.get('sec');
  if (SECTIONS.some(([id]) => id === sec)) document.getElementById('set-' + sec)?.scrollIntoView({ block: 'start' });
}
