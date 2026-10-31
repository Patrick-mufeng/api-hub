// E · 瑞士出发板：节点 = 班次，延迟 = 实际到达
const { targets, totals, alive, dead, fav, funnel } = window.R4;
const $ = id => document.getElementById(id);

setInterval(() => {
  $('clock').textContent = new Date().toLocaleTimeString('zh-CN', { hour12: false }).slice(0, 5);
}, 1000);
$('dt').textContent = new Date().toLocaleDateString('zh-CH', { day: '2-digit', month: '2-digit' })
  .replace('/', '.');
$('conn').textContent = alive.length;

// 站台指示
const pltStat = (tid) => {
  const ok = alive.filter(n => n.tg[tid] >= 0).length;
  const pc = alive.length ? Math.round(ok / alive.length * 1000) / 10 : 0;
  const cls = pc >= 50 ? '' : pc >= 15 ? 'low' : 'out';
  return [`<i class="${cls}">${pc}%</i>`, pc];
};
let pg = pltStat(targets[0].id); $('p-g').outerHTML = pg[0];
let py = pltStat(targets[1].id); $('p-y').outerHTML = py[0];
let pc2 = pltStat(targets[2].id); $('p-c').outerHTML = pc2[0];
let ph = pltStat(targets[3].id); $('p-h').outerHTML = ph[0];

// 出发板：存活=正点到达；死亡=删除的车次（灰）
const fmtT = (i) => {
  const d = new Date(Date.now() + i * 60000);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
const rows = [];
// 存活按延迟排，前面再加三个"刚到达"的死节点做对比行
dead.slice(0, 3).forEach((n, i) => rows.push({ n, dead: true, t: fmtT(-3 + i) }));
alive.forEach((n, i) => rows.push({ n, t: fmtT(i) }));

function render() {
  $('board').innerHTML = `
    <div class="bhead">
      <span>ANKUNFT / 到达</span><span>GLEIS / 站台</span><span>ZUG / 车次</span>
      <span>VIA / 经由</span><span>VERSJPÄT / 实测</span><span>STATUS</span><span>NR.</span>
    </div>` + rows.map((r, i) => {
    const n = r.n;
    const fast = n.best < 400;
    const vault = n.fav === 'active' || n.fav === 'locked';
    return `<div class="brow" data-i="${i}">
      <span class="time ${r.dead ? 'delayed' : ''}">${r.t}</span>
      <span class="plat">${r.dead ? '—' : (i % 16 + 1).toString().padStart(2, '0')}</span>
      <span class="dest">${n.name.slice(0, 26)}<small>${n.cc || '——'} · ${n.type.toUpperCase()} · ${n.srv.slice(0, 30)}</small></span>
      <span class="via">${targets.map(t => {
        const ms = n.tg[t.id];
        return `${t.name.slice(0, 2)} <b class="${ms >= 800 ? 'slow' : ''}">${ms >= 0 ? ms : '✕'}</b>`;
      }).join(' · ')}</span>
      <span class="best">${r.dead ? '—' : n.best + '<small>ms</small>'}</span>
      <span class="st ${r.dead ? '' : vault ? 'vault' : 'on'}">${r.dead ? 'FAHRT AUSFALL / 停运' : vault ? 'ABO / 收藏' : 'PÜNKTLICH / 正点'}</span>
      <span class="num">${String(i + 1).padStart(3, '0')}</span>
    </div>`;
  }).join('');
}
render();
$('foot-r').textContent = `漏斗 ${funnel.raw.toLocaleString()} → ${funnel.usable} · 收藏 ${totals.vault} · 轮次 ${totals.rounds}`;

// 详情浮签
document.getElementById('board').addEventListener('click', e => {
  const row = e.target.closest('.brow');
  if (!row) return;
  const r = rows[+row.dataset.i];
  const n = r.n;
  let tab = document.querySelector('.tab');
  if (!tab) {
    tab = document.createElement('div');
    tab.className = 'tab';
    document.body.appendChild(tab);
  }
  tab.innerHTML = `<span class="x" onclick="this.parentElement.classList.remove('on')">✕</span>
    <b>${n.cc || '——'} · ${n.name.slice(0, 30)}</b>
    ${targets.map(t => `<div class="row"><span>${t.name}</span><span>${n.tg[t.id] >= 0 ? n.tg[t.id] + ' ms' : '不通'}</span></div>`).join('')}
    <div class="row"><span>地址</span><span>${n.srv}:${n.port}</span></div>
    <div class="row"><span>连续正点</span><span>${n.streak} 轮${n.fav === 'locked' ? ' · 手动锁定' : n.fav === 'active' ? ' · 已入收藏' : ''}</span></div>`;
  tab.classList.add('on');
});
