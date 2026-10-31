// D · 新粗野
const { targets, funnel, totals, alive, events } = window.R4;
const $ = id => document.getElementById(id);
$('gen').textContent = new Date(window.R4.generated * 1000).toLocaleDateString('zh-CN');
$('h-alive').textContent = funnel.usable;
$('h-nodes').textContent = totals.nodes.toLocaleString();
$('h-vault').textContent = totals.vault;
$('h-fast').textContent = alive[0] ? alive[0].best + 'ms' : '—';
$('h-fastcc').textContent = alive[0] ? (alive[0].cc || '——') + ' ' + alive[0].name.slice(0, 12) : '';
$('cnt').textContent = alive.length + ' ALIVE';

// 跑马灯（两遍无缝）
const line = alive.slice(0, 14).map(n => `${n.cc || '??'} ${n.best}MS ▸ `).join('');
$('mq').textContent = line + line;

// 色阶表
$('grid').innerHTML = alive.map(n => `<div class="lrow" data-id="${n.id}">
  <span class="nm">${n.name}</span>
  <span class="cc">${n.cc || '——'}</span>
  <span class="tp">${n.type.toUpperCase()}</span>
  ${targets.map(t => {
    const ms = n.tg[t.id];
    const cls = ms < 0 ? 'no' : ms < 400 ? 'g' : ms < 800 ? 'a' : 'r';
    return `<span class="ms ${cls}">${ms >= 0 ? ms : '✕'}</span>`;
  }).join('')}
  <span class="best">${n.best}</span></div>`).join('');

// 连通率
$('rates').innerHTML = targets.map(t => {
  const ok = alive.filter(n => n.tg[t.id] >= 0).length;
  const pc = alive.length ? Math.round(ok / alive.length * 1000) / 10 : 0;
  return `<div class="rt"><span>${t.name}</span>
    <span class="bar"><i style="width:0%" data-w="${pc}"></i></span>
    <b>${pc}%</b></div>`;
}).join('');
requestAnimationFrame(() => document.querySelectorAll('.rt i').forEach(i => i.style.width = i.dataset.w + '%'));

// 事件
$('wires').innerHTML = events.slice(0, 9).map(e => {
  const d = new Date(e.ts * 1000);
  const tm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return `<div class="w lv-${e.level}"><b>${tm}</b>${e.message}</div>`;
}).join('');

// 作战卡
document.getElementById('grid').addEventListener('click', e => {
  const row = e.target.closest('.lrow');
  if (!row) return;
  const n = alive.find(x => x.id === +row.dataset.id);
  const card = $('card');
  card.innerHTML = `<span class="x" onclick="this.parentElement.classList.remove('on')">CLOSE ✕</span>
    <h4>${n.cc || '——'} · ${n.name.slice(0, 26)}</h4>
    <div class="kv">
      <span>类型</span><b>${n.type.toUpperCase()}</b>
      <span>最佳</span><b>${n.best} ms</b>
      ${targets.map(t => `<span>${t.name}</span><b>${n.tg[t.id] >= 0 ? n.tg[t.id] + ' ms' : '断'}</b>`).join('')}
      <span>地址</span><b>${n.srv}:${n.port}</b>
      <span>连涨</span><b>${n.streak} 轮</b>
    </div>`;
  card.classList.add('on');
});
