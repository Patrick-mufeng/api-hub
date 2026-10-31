// C · 节点市场晨报
const { targets, funnel, totals, alive, fav, trend, events, cc } = window.R4;
const $ = id => document.getElementById(id);

$('date').textContent = new Date().toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' });
$('roundno').textContent = totals.rounds;

// 头版
$('lead-n').textContent = funnel.usable;
$('c-raw').textContent = funnel.raw.toLocaleString();
$('c-uniq').textContent = funnel.uniq.toLocaleString();
$('c-usable').textContent = funnel.usable;
const fast = alive[0];
$('c-fast-cc').textContent = fast ? (fast.cc || '——') : '—';
$('c-fast-ms').textContent = fast ? fast.best : '—';
const avg = alive.length ? Math.round(alive.reduce((a, b) => a + b.best, 0) / alive.length) : 0;
$('c-avg').textContent = avg + 'ms';
$('f-nodes').textContent = totals.nodes.toLocaleString();
$('f-alive').textContent = totals.alive;
$('f-vault').textContent = totals.vault;
$('f-rounds').textContent = totals.rounds;

// 纸带：最快 18 个节点循环两次实现无缝
const tape = alive.slice(0, 18).map(n =>
  `<span>${n.cc || '??'} ${n.best}ms <i class="${n.best < 600 ? 'up' : 'dn'}">${n.best < 600 ? '▲' : '▼'}</i></span>`).join('');
$('tape').innerHTML = tape + tape;

// 收盘行情（最快 12）
$('mkts').innerHTML = alive.slice(0, 12).map((n, i) => `<tr data-i="${i}">
  <td class="rk">${String(i + 1).padStart(2, '0')}</td>
  <td class="nm" title="${n.name}">${n.cc || '——'} ${n.name.slice(0, 14)}</td>
  <td class="ms ${n.best < 400 ? 'g' : n.best < 800 ? 'a' : ''}">${n.best}<small>ms</small></td></tr>`).join('');

// 板块（目标连通率）
$('sectors').innerHTML = targets.map(t => {
  const ok = alive.filter(n => n.tg[t.id] >= 0).length;
  const pc = alive.length ? Math.round(ok / alive.length * 1000) / 10 : 0;
  return `<div class="sect"><span class="nm">${t.name}</span>
    <span class="bar"><i style="width:${pc}%"></i></span>
    <span class="pc">${pc}%</span></div>`;
}).join('');

// 地区分布
$('geo').innerHTML = cc.map(([k, v]) => `<span>${k}<i>${v}</i></span>`).join('');

// 快报
$('briefs').innerHTML = events.slice(0, 7).map(e => {
  const d = new Date(e.ts * 1000);
  const tm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return `<p><b>${tm} 电</b>${e.message}</p>`;
}).join('');

// 行情总表
$('quotes').innerHTML = `<tr><th>#</th><th>挂牌</th><th>地区</th><th>板块</th>${targets.map(t => `<th>${t.name}</th>`).join('')}<th>收盘（最佳）</th><th>连涨</th></tr>` +
  alive.map((n, i) => `<tr data-i="${i}">
    <td class="num">${String(i + 1).padStart(2, '0')}</td>
    <td class="nm" title="${n.name}">${n.name.slice(0, 30)}</td>
    <td>${n.cc || '—'}</td><td class="num">${n.type.toUpperCase()}</td>
    ${targets.map(t => {
      const ms = n.tg[t.id];
      const cls = ms < 0 ? 'bad' : ms < 400 ? 'g' : ms < 800 ? 'a' : '';
      return `<td class="num ${cls}">${ms >= 0 ? ms : '✕'}</td>`;
    }).join('')}
    <td class="num ${n.best < 400 ? 'g' : n.best < 800 ? 'a' : ''}">${n.best} ms</td>
    <td class="num">${n.streak ? n.streak + ' 轮' : '—'}</td></tr>`).join('');

// 牌价详情：简单浮示
document.body.addEventListener('click', e => {
  const tr = e.target.closest('tr[data-i]');
  if (!tr) return;
  const n = alive[+tr.dataset.i];
  const old = document.querySelector('.quote-card');
  if (old) old.remove();
  const card = document.createElement('div');
  card.className = 'quote-card serif';
  card.innerHTML = `<b>${n.cc || '——'} · ${n.name.slice(0, 30)}</b>
    <p>${targets.map(t => `${t.name} ${n.tg[t.id] >= 0 ? n.tg[t.id] + 'ms' : '未通'}`).join(' · ')}<br>
    服务器 ${n.srv}:${n.port} · 连涨 ${n.streak} 轮</p>
    <span>点击别处关闭</span>`;
  document.body.appendChild(card);
  setTimeout(() => card.addEventListener('click', () => card.remove()), 0);
});
