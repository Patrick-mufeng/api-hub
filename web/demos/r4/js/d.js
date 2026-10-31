// D · 构成主义控制台
const { targets, funnel, totals, alive, events } = window.R4;
const $ = id => document.getElementById(id);

$('rn').textContent = totals.rounds;
$('n-usable').textContent = funnel.usable;
$('n-nodes').textContent = totals.nodes.toLocaleString();
$('n-pre').textContent = funnel.prescreen.toLocaleString();
$('n-vault').textContent = totals.vault;

// 最快榜
$('fast').innerHTML = alive.slice(0, 12).map((n, i) => `<li data-i="${i}">
  <span class="nm">${n.cc || '——'} · ${n.name}</span>
  <span class="ms ${n.best < 400 ? 'good' : ''}">${n.best}<small>ms</small></span></li>`).join('');

// 漏斗（自下而上生产队列）
const fmax = Math.max(funnel.raw, 1);
const steps = [['采集', funnel.raw], ['去重', funnel.uniq], ['预筛', funnel.prescreen], ['实测', funnel.tested], ['可用', funnel.usable]];
$('pipe').innerHTML = steps.map(([lb, n], i) => `<div class="prow ${i === steps.length - 1 ? 'bar-red' : ''}">
  <span class="lb">${lb}</span>
  <span class="bar"><i style="width:${Math.max(3, n / fmax * 100)}%"></i></span>
  <span class="vl">${n.toLocaleString()}</span></div>`).join('');

// 战线
$('fronts').innerHTML = targets.map(t => {
  const ok = alive.filter(n => n.tg[t.id] >= 0).length;
  const pc = alive.length ? Math.round(ok / alive.length * 1000) / 10 : 0;
  return `<div class="front" data-pc="${pc}%">
    <b>${t.name}</b><span class="bar"><i style="width:${pc}%"></i></span></div>`;
}).join('');

// 公报
$('bulletin').innerHTML = events.slice(0, 8).map(e => {
  const d = new Date(e.ts * 1000);
  const tm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return `<p><b>${tm}</b>${e.message}</p>`;
}).join('');

// 名册
$('list').innerHTML = `<thead><tr><th>编号</th><th>节点</th><th>地区</th><th>类型</th>
  ${targets.map(t => `<th>${t.name}</th>`).join('')}<th>最佳</th><th>连涨</th></tr></thead><tbody>` +
  alive.map((n, i) => `<tr data-i="${i}">
    <td class="num">${String(i + 1).padStart(2, '0')}</td>
    <td>${n.name.slice(0, 32)}</td><td>${n.cc || '—'}</td><td>${n.type.toUpperCase()}</td>
    ${targets.map(t => {
      const ms = n.tg[t.id];
      return `<td class="num ${ms < 0 ? 'hot' : ''}">${ms >= 0 ? ms : '✕'}</td>`;
    }).join('')}
    <td class="num ${n.best < 400 ? '' : 'hot'}">${n.best}ms</td>
    <td>${n.streak || '—'}</td></tr>`).join('') + '</tbody>';

// 作战卡
document.body.addEventListener('click', e => {
  const hit = e.target.closest('[data-i]');
  if (!hit) return;
  const n = alive[+hit.dataset.i];
  const card = $('card');
  card.innerHTML = `<span class="x" onclick="this.parentElement.classList.remove('on')">✕ 关闭</span>
    <h4>${n.cc || '——'} · ${n.name.slice(0, 26)}</h4>
    <div class="kv">
      <span>类型</span><b>${n.type.toUpperCase()}</b>
      <span>最佳延迟</span><b>${n.best} ms</b>
      ${targets.map(t => `<span>${t.name}</span><b>${n.tg[t.id] >= 0 ? n.tg[t.id] + ' ms' : '未通'}</b>`).join('')}
      <span>阵地</span><b>${n.srv}:${n.port}</b>
      <span>连涨</span><b>${n.streak} 轮${n.fav === 'locked' ? ' · 手动锁定' : n.fav === 'active' ? ' · 已入收藏' : ''}</b>
    </div>`;
  card.classList.add('on');
});
