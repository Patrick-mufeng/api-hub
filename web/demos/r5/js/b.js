// B · 日冕
const { targets, funnel, totals, alive, trend, events } = window.R4;
const $ = id => document.getElementById(id);

$('a1').textContent = totals.alive;
$('a2').textContent = totals.nodes.toLocaleString();
$('a3').textContent = totals.vault;
$('a4').textContent = alive[0] ? alive[0].best : '—';
const avg = alive.length ? Math.round(alive.reduce((a, b) => a + b.best, 0) / alive.length) : 0;
$('a5').textContent = avg;

// 图表：黑色细线 + 终点绿点
(function () {
  const ys = trend.map(r => r.usable);
  const w = 760, h = 220, pad = 16, mx = Math.max(1, ...ys);
  const X = i => pad + (w - pad * 2) * (ys.length === 1 ? .5 : i / (ys.length - 1));
  const Y = v => h - pad - (h - pad * 2) * (v / mx);
  const pts = ys.map((v, i) => `${X(i).toFixed(1)},${Y(v).toFixed(1)}`);
  $('chart').innerHTML =
    [0.25, 0.5, 0.75].map(p => `<line class="gridl" x1="0" y1="${h * p}" x2="${w}" y2="${h * p}"/>`).join('') +
    `<path class="line" d="M${pts.join('L')}"/>` +
    `<circle class="dot" cx="${X(ys.length - 1)}" cy="${Y(ys[ys.length - 1])}" r="4.5"/>`;
})();

// 漏斗
const fmax = Math.max(funnel.raw, 1);
$('fun').innerHTML = [['采集', funnel.raw], ['去重', funnel.uniq], ['预筛', funnel.prescreen], ['实测', funnel.tested], ['可用', funnel.usable]]
  .map(([lb, n], i) => `<div class="frow ${i === 4 ? 'hot' : ''}">
    <span class="lb">${lb}</span>
    <span class="bar"><i style="width:0%" data-w="${Math.max(2, n / fmax * 100)}"></i></span>
    <span class="vl">${n.toLocaleString()}</span></div>`).join('');
requestAnimationFrame(() => document.querySelectorAll('.frow i').forEach(i => i.style.width = i.dataset.w + '%'));

// 连通率
$('rates').innerHTML = targets.map(t => {
  const ok = alive.filter(n => n.tg[t.id] >= 0).length;
  const pc = alive.length ? Math.round(ok / alive.length * 1000) / 10 : 0;
  return `<div class="rate ${pc >= 50 ? 'good' : ''}">
    <span class="nm">${t.name}</span>
    <b>${pc}<em>%</em></b>
    <span class="bar"><i style="width:${pc}%"></i></span></div>`;
}).join('');

// 列表
let filter = 'all';
function rows() {
  if (filter === 'fast') return alive.filter(n => n.best < 800);
  if (filter === 'vault') return alive.filter(n => n.fav);
  return alive;
}
function renderRows() {
  $('trows').innerHTML = rows().map(n => `<div class="trow" data-id="${n.id}">
    <span class="g1">
      <span class="st ${n.best < 400 ? '' : n.best < 800 ? 'mid' : 'slow'}"></span>
      <span class="cc">${n.cc || '——'}</span>
      <span class="nm">${n.name}</span></span>
    <span class="g2"><span>${n.type.toUpperCase()}</span></span>
    ${targets.map(t => {
      const ms = n.tg[t.id];
      return `<span class="g3 ${ms < 0 ? 'no' : ms < 400 ? 'ok' : ms < 800 ? 'warn' : ''}">${ms >= 0 ? ms : '—'}</span>`;
    }).join('')}
    <span class="g4">${n.best}</span>
    <span class="g5">${n.streak || '—'}</span></div>`).join('');
}
renderRows();
document.querySelector('.tabs').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  filter = b.dataset.f;
  document.querySelectorAll('.tabs button').forEach(x => x.classList.toggle('on', x === b));
  renderRows();
});

// 底部详情条
$('trows').addEventListener('click', e => {
  const row = e.target.closest('.trow[data-id]');
  if (!row) return;
  const n = alive.find(x => x.id === +row.dataset.id);
  const d = $('detail');
  d.innerHTML = `<div class="in">
    <h4>${n.cc || '——'} · ${n.name}</h4>
    <div class="cols">
      ${targets.map(t => `<div>${t.name}<b>${n.tg[t.id] >= 0 ? n.tg[t.id] + ' ms' : '不通'}</b></div>`).join('')}
      <div>地址<b>${n.srv}:${n.port}</b></div>
      <div>连续可用<b>${n.streak} 轮</b></div>
    </div>
    <span class="x" onclick="this.parentElement.classList.remove('on')">关闭</span>
  </div>`;
  d.classList.add('on');
});

// 视图切换
document.querySelectorAll('.hd nav a').forEach(a => a.addEventListener('click', e => {
  e.preventDefault();
  document.querySelectorAll('.hd nav a').forEach(x => x.classList.toggle('on', x === a));
  document.querySelectorAll('.view').forEach(v => v.classList.toggle('on', v.dataset.v === a.dataset.v));
  if (a.dataset.v !== 'nodes') $('detail').classList.remove('on');
}));
