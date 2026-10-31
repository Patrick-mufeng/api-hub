// A · 曜石
const { targets, funnel, totals, alive, dead, fav, trend, events } = window.R4;
const $ = id => document.getElementById(id);
const latCls = ms => ms == null ? '' : ms < 400 ? 'g' : ms < 800 ? 'a' : 'r';

$('gen').textContent = 'SNAPSHOT ' + new Date(window.R4.generated * 1000).toLocaleString('zh-CN', { hour12: false });
$('h-alive').textContent = funnel.usable;
$('h-raw').textContent = funnel.raw.toLocaleString();
$('h-uniq').textContent = funnel.uniq.toLocaleString();
$('h-pre').textContent = funnel.prescreen.toLocaleString();
$('h-test').textContent = funnel.tested.toLocaleString();
$('s-nodes').textContent = totals.nodes.toLocaleString();
$('s-alive').textContent = totals.alive;
$('s-vault').textContent = totals.vault;
const fast = alive[0];
$('s-fast').textContent = fast ? fast.best + 'ms' : '—';
$('s-fastcc').textContent = fast ? (fast.cc || '——') + ' · ' + fast.name.slice(0, 14) : '—';

// 趋势（渐变线 + 渐变面积）
(function () {
  const ys = trend.map(r => r.usable);
  const w = 720, h = 190, pad = 10, mx = Math.max(1, ...ys);
  const X = i => pad + (w - pad * 2) * (ys.length === 1 ? .5 : i / (ys.length - 1));
  const Y = v => h - pad - (h - pad * 2) * (v / mx);
  const pts = ys.map((v, i) => `${X(i).toFixed(1)},${Y(v).toFixed(1)}`);
  $('trend').innerHTML = `
    <defs>
      <linearGradient id="grad" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stop-color="#8B7CF7"/><stop offset="1" stop-color="#5EE6D0"/>
      </linearGradient>
      <linearGradient id="gradArea" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="rgba(139,124,247,.25)"/><stop offset="1" stop-color="rgba(139,124,247,0)"/>
      </linearGradient>
    </defs>
    <path class="area" d="M${pad},${h - pad} L${pts.join('L')} L${w - pad},${h - pad}Z"/>
    <path class="line" d="M${pts.join('L')}"/>
    <circle cx="${X(ys.length - 1)}" cy="${Y(ys[ys.length - 1])}" r="4" fill="#5EE6D0"/>`;
})();

// 目标连通率
$('tgts').innerHTML = targets.map(t => {
  const ok = alive.filter(n => n.tg[t.id] >= 0).length;
  const pc = alive.length ? Math.round(ok / alive.length * 1000) / 10 : 0;
  return `<div class="tgt"><span>${t.name}</span>
    <span class="bar"><i style="width:0%" data-w="${pc}"></i></span>
    <span class="pc">${pc}%</span></div>`;
}).join('');
requestAnimationFrame(() => document.querySelectorAll('.tgt i').forEach(i => i.style.width = i.dataset.w + '%'));

// 事件流
$('feed').innerHTML = events.slice(0, 12).map(e => {
  const d = new Date(e.ts * 1000);
  const tm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return `<div class="fitem lv-${e.level}"><span class="tm">${tm}</span><span>${e.message}</span></div>`;
}).join('');

// 矩阵
let filter = 'all';
function rows() {
  let list = alive;
  if (filter === 'fast') list = alive.filter(n => n.best < 800);
  if (filter === 'vault') list = alive.filter(n => n.fav);
  return list;
}
function renderRows() {
  $('rows').innerHTML = rows().map(n => `<div class="nrow" data-id="${n.id}">
    <span class="c1">
      <span class="dot ${n.best < 900 ? 'ok' : 'no'}"></span>
      <span class="cc">${n.cc || '——'}</span>
      <span class="nm">${n.name}</span></span>
    <span class="c2"><span>${n.type.toUpperCase()}</span></span>
    ${targets.map(t => {
      const ms = n.tg[t.id];
      return `<span class="c3 ${ms < 0 ? 'r' : latCls(ms)}">${ms >= 0 ? ms : '✕'}</span>`;
    }).join('')}
    <span class="c4">${n.best}<small style="color:var(--ink-3);font-size:10px"> ms</small></span>
    <span class="c5"><span class="b ${n.fav ? 'on' : 'off'}">${n.fav === 'locked' ? '锁定' : n.fav === 'active' ? '自动收藏' : '—'}</span></span>
  </div>`).join('');
}
renderRows();
$('chips').innerHTML = [['all', `全部 ${alive.length}`], ['fast', `＜800ms`], ['vault', `收藏`]]
  .map(([v, l]) => `<button class="chip${v === 'all' ? ' on' : ''}" data-f="${v}">${l}</button>`).join('');
$('chips').addEventListener('click', e => {
  const c = e.target.closest('.chip');
  if (!c) return;
  filter = c.dataset.f;
  document.querySelectorAll('.chip').forEach(x => x.classList.toggle('on', x === c));
  renderRows();
});

// 详情浮窗
$('rows').addEventListener('click', e => {
  const row = e.target.closest('.nrow');
  if (!row) return;
  const n = alive.find(x => x.id === +row.dataset.id);
  const pop = $('pop');
  pop.innerHTML = `<span class="x" onclick="this.parentElement.classList.remove('on')">✕</span>
    <h4>${n.cc || '——'} · ${n.name}</h4>
    <div class="kv">
      <span>类型</span><b>${n.type.toUpperCase()}</b>
      <span>最佳延迟</span><b>${n.best} ms</b>
      ${targets.map(t => `<span>${t.name}</span><b>${n.tg[t.id] >= 0 ? n.tg[t.id] + ' ms' : '不通'}</b>`).join('')}
      <span>地址</span><b>${n.srv}:${n.port}</b>
      <span>连续可用</span><b>${n.streak} 轮</b>
    </div>`;
  pop.classList.add('on');
});

// 视图切换
document.querySelectorAll('.links a').forEach(a => a.addEventListener('click', e => {
  e.preventDefault();
  document.querySelectorAll('.links a').forEach(x => x.classList.toggle('on', x === a));
  document.querySelectorAll('.view').forEach(v => v.classList.toggle('on', v.dataset.v === a.dataset.v));
}));
