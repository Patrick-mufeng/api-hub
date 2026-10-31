// A · 航电座舱
const { targets, funnel, totals, alive, dead, fav, trend, events } = window.R4;

// 时钟
setInterval(() => {
  document.getElementById('clock').textContent =
    new Date().toLocaleTimeString('zh-CN', { hour12: false });
}, 500);

// 读出窗口
const readouts = [
  ['FLEET SIZE · 节点总量', totals.nodes, '在册节点', ''],
  ['CHANNELS LIVE · 本轮可用', totals.alive, '全部目标连通', 'g'],
  ['VAULT · 收藏', totals.vault, '自动 + 手动锁定', 'g'],
  ['TOP LATENCY · 最快通道', alive[0] ? alive[0].best + 'ms' : '—', alive[0] ? alive[0].cc : '', 'g'],
];
document.getElementById('readouts').innerHTML = readouts.map(([l, v, s, cls]) => `
  <div class="rw ${cls}"><i class="led"></i>
    <div class="lab"><span>${l.split('·')[0].trim()}</span><span>${l.includes('·') ? l.split('·')[1].trim() : ''}</span></div>
    <div class="val">${v}</div>
    <div class="sub">${s}</div>
  </div>`).join('');

// 漏斗灯柱
const fmax = Math.max(funnel.raw, 1);
document.getElementById('funnel').innerHTML =
  [['采集', funnel.raw], ['去重', funnel.uniq], ['预筛', funnel.prescreen], ['实测', funnel.tested], ['可用', funnel.usable]]
    .map(([t, n]) => `<div class="fstep">
      <div class="bar"><i style="width:${Math.max(4, n / fmax * 100)}%"></i></div>
      <div class="n">${n.toLocaleString()}</div><div class="t">${t}</div></div>`).join('');

// 走势
(function drawTrend() {
  const ys = trend.map(r => r.usable);
  const w = 600, h = 150, pad = 8, mx = Math.max(1, ...ys);
  const X = i => pad + (w - pad * 2) * (ys.length === 1 ? .5 : i / (ys.length - 1));
  const Y = v => h - pad - (h - pad * 2) * (v / mx);
  const pts = ys.map((v, i) => `${X(i).toFixed(1)},${Y(v).toFixed(1)}`);
  document.getElementById('trend').innerHTML =
    `<line class="grid" x1="0" y1="${h / 2}" x2="${w}" y2="${h / 2}"/>` +
    `<path class="area" d="M${pad},${h - pad} L${pts.join('L')} L${w - pad},${h - pad}Z"/>` +
    `<path class="line" d="M${pts.join('L')}"/>`;
  document.getElementById('trend-lo').textContent = 'MIN 0';
  document.getElementById('trend-hi').textContent = 'MAX ' + mx;
})();

// 通道连通率（按当前存活集估算）
document.getElementById('targets').innerHTML = targets.map(t => {
  const ok = alive.filter(n => n.tg[t.id] >= 0).length;
  const pc = alive.length ? Math.round(ok / alive.length * 1000) / 10 : 0;
  return `<div class="tgt"><span class="nm">${t.name}</span>
    <span class="meter"><i style="width:${pc}%"></i></span>
    <span class="pc">${pc}%</span></div>`;
}).join('');

// 线报
document.getElementById('wire').innerHTML = events.slice(0, 14).map(e => {
  const d = new Date(e.ts * 1000);
  const tm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return `<div class="wrow lv-${e.level}"><span class="tm">${tm}</span><span class="ms">${e.message}</span></div>`;
}).join('');

// 矩阵
const latCls = ms => ms == null ? '' : ms < 400 ? 'ok' : ms < 800 ? 'mid' : 'bad';
const cell = ms => ms >= 0 ? `<span class="c-t ${latCls(ms)}">${ms}</span>` : `<span class="c-t bad">✕</span>`;
function renderMatrix(rows) {
  document.getElementById('mhead').innerHTML =
    `<span class="c-id">NODE / 节点</span><span class="c-tp">TYPE</span>` +
    targets.map(t => `<span class="c-t">${t.name}</span>`).join('') +
    `<span class="c-best">BEST</span><span class="c-st">STREAK</span>`;
  document.getElementById('mbody').innerHTML = rows.map((n, i) => `
    <div class="mrow" data-i="${i}">
      <span class="c-id"><span class="cc">${n.cc || '——'}</span><span class="nm">${n.name}</span></span>
      <span class="c-tp"><span>${n.type}</span></span>
      ${targets.map(t => cell(n.tg[t.id])).join('')}
      <span class="c-best">${n.best}</span>
      <span class="c-st">${n.streak ? '<b>' + n.streak + '</b> 轮' : '—'}</span>
    </div>`).join('');
}
renderMatrix(alive);

// 视图切换
document.querySelectorAll('.mode').forEach(b => b.addEventListener('click', () => {
  document.querySelectorAll('.mode').forEach(x => x.classList.toggle('on', x === b));
  document.querySelectorAll('.view').forEach(v => v.classList.toggle('on', v.dataset.v === b.dataset.v));
}));

// 详情浮窗
document.getElementById('mbody').addEventListener('click', e => {
  const row = e.target.closest('.mrow');
  if (!row) return;
  const n = alive[+row.dataset.i];
  const pop = document.getElementById('pop');
  pop.innerHTML = `<span class="x" onclick="this.parentElement.classList.remove('on')">✕</span>
    <h4>${n.cc || '——'} · ${n.name}</h4>
    <div class="kv">
      <span>类型</span><b>${n.type}</b>
      <span>最佳延迟</span><b>${n.best} ms</b>
      ${targets.map(t => `<span>${t.name}</span><b>${n.tg[t.id] >= 0 ? n.tg[t.id] + ' ms' : '不通'}</b>`).join('')}
      <span>地址</span><b>${n.srv}:${n.port}</b>
      <span>连续可用</span><b>${n.streak} 轮</b>
    </div>`;
  pop.classList.add('on');
});
