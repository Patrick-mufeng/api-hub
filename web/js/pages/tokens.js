/* ==========================================================================
   page: 订阅链接 — 每条独立规则，可按评分/等级过滤
   ========================================================================== */

import { el, esc, icon, api, ago, fmtClock, toast, copy } from '../core.js';
import * as M from '../motion.js';
import { pageHead, btn, empty, openModal, confirmDialog, copyBtn } from '../ui.js';

const FMT_LABEL = { clash: 'Clash / Mihomo', base64: 'Base64', txt: '纯链接' };

export default {
  async render() {
    const list = await api('/tokens');
    const root = el('div', { class: 'page' });

    const totalHits = list.reduce((a, b) => a + (b.hits || 0), 0);

    root.appendChild(pageHead({
      eyebrow: 'OUTPUT / SUBSCRIPTION',
      title: '订阅链接',
      sub: `${list.length} 条`,
      desc: '每条链接一套独立过滤规则。slug 随机生成、可随时重建作废旧地址。',
      actions: [
        btn('新建链接', { kind: 'primary', iconName: 'plus', small: true, onClick: () => editDialog(null, () => location.reload()) }),
      ],
    }));

    // 指标
    const kpis = el('div', { class: 'grid g4', 'data-reveal': '' });
    [
      { l: '链接数', v: list.length, i: 'link' },
      { l: '启用中', v: list.filter(t => t.enabled).length, i: 'check', c: 'acid' },
      { l: '累计访问', v: totalHits, i: 'wave', c: 'cy' },
      { l: '最近访问', v: list.some(t => t.last_hit) ? ago(Math.max(...list.map(t => t.last_hit || 0))) : '从未', i: 'clock' },
    ].forEach(k => {
      const c = el('div', { class: 'card kpi' });
      c.innerHTML = `<div class="kpi-top"><span class="kpi-label">${k.l}</span><span class="kpi-ico">${icon(k.i)}</span></div>
        <div class="kpi-val ${k.c || ''}" style="font-size:${String(k.v).length > 6 ? '22px' : '30px'}">${k.v}</div>`;
      kpis.appendChild(c);
    });
    root.appendChild(kpis);

    if (!list.length) {
      root.appendChild(empty({
        iconName: 'link', title: '还没有订阅链接',
        desc: '建一条链接，把它填进 Clash / v2rayN / Shadowrocket，节点更新后订阅自动跟着变。',
        action: { label: '新建链接', onClick: () => editDialog(null, () => location.reload()) },
      }));
      return root;
    }

    // 卡片
    const grid = el('div', { class: 'token-grid', 'data-reveal': '' });
    list.forEach(t => {
      const url = `${location.origin}/sub/${t.slug}`;
      const card = el('div', { class: 'card token-card' });
      card.innerHTML = `
        <div class="tk-hd">
          <span class="pill ${t.enabled ? 'ok' : 'mute'} plain">${t.enabled ? '启用' : '停用'}</span>
          <div class="tk-main">
            <div class="tk-nm">${esc(t.name)}</div>
            <div class="hstack" style="gap:6px;margin-top:4px;flex-wrap:wrap">
              <span class="pill mute plain">${FMT_LABEL[t.fmt] || t.fmt}</span>
              <span class="pill mute plain">${t.count} 个节点</span>
              ${t.min_score > 0 ? `<span class="pill info plain">≥${t.min_score} 分</span>` : ''}
              ${t.grades ? `<span class="pill info plain">${esc(t.grades)} 级</span>` : ''}
            </div>
          </div>
          <button class="act-btn" data-edit title="编辑">${icon('edit')}</button>
        </div>
        <div class="tk-url">
          <span>${esc(url)}</span>
          <button class="copy-btn" data-copy title="复制链接">${icon('copy')}</button>
        </div>
        <div class="hstack" style="justify-content:space-between">
          <div class="tk-stats">
            <div class="tk-stat"><span class="k">访问</span><span class="v">${t.hits || 0}</span></div>
            <div class="tk-stat"><span class="k">最近</span><span class="v">${t.last_hit ? ago(t.last_hit) : '—'}</span></div>
            <div class="tk-stat"><span class="k">过滤</span><span class="v">${[
              t.ccs && '地区', t.types && '协议', t.exclude && '排除', t.include_fav && '含收藏',
            ].filter(Boolean).join(' / ') || '无'}</span></div>
          </div>
          <div class="hstack" style="gap:4px">
            <span class="switch ${t.enabled ? 'on' : ''}" role="switch" aria-label="启用 ${esc(t.name)}" tabindex="0"></span>
            <button class="act-btn" data-rotate title="重建链接（作废旧地址）">${icon('refresh')}</button>
            <button class="act-btn" data-del title="删除">${icon('trash')}</button>
          </div>
        </div>`;

      card.querySelector('[data-copy]').onclick = () => copy(url, '订阅地址已复制');
      card.querySelector('[data-edit]').onclick = () => editDialog(t, () => location.reload());
      const sw = card.querySelector('.switch');
      sw.onclick = async () => {
        await api('/tokens/' + t.id, { method: 'PATCH', body: { enabled: !t.enabled } });
        t.enabled = !t.enabled;
        sw.classList.toggle('on', t.enabled);
        toast(t.enabled ? '已启用' : '已停用');
      };
      card.querySelector('[data-rotate]').onclick = () => confirmDialog({
        title: '重建订阅链接',
        message: '旧地址会立即失效，所有客户端都需要换新地址。确认重建？',
        okText: '重建', danger: true,
        onOk: async () => { await api('/tokens/' + t.id, { method: 'PATCH', body: { rotate: true } }); toast('已重建'); location.reload(); }
      });
      card.querySelector('[data-del]').onclick = () => confirmDialog({
        title: '删除订阅', message: `「${t.name}」的订阅地址会立即失效。`, danger: true, okText: '删除',
        onOk: async () => { await api('/tokens/' + t.id, { method: 'DELETE' }); location.reload(); }
      });
      grid.appendChild(card);
    });
    root.appendChild(grid);

    requestAnimationFrame(() => M.staggerIn([...grid.children], { y: 16, stagger: .06 }));
    return root;
  }
};

function editDialog(t, onDone) {
  const isNew = !t;
  const body = el('div', { class: 'vstack' });
  body.innerHTML = `
    <div class="grid g2" style="gap:10px">
      <div class="field"><label>名称</label><input class="input" data-f="name" value="${esc(t?.name || '')}" placeholder="如：手机用"></div>
      <div class="field"><label>格式</label>
        <select class="select" data-f="fmt">
          ${['clash', 'base64', 'txt'].map(v => `<option value="${v}" ${t?.fmt === v ? 'selected' : ''}>${FMT_LABEL[v]}</option>`).join('')}
        </select></div>
    </div>
    <div class="grid g2" style="gap:10px">
      <div class="field"><label>只保留地区</label><input class="input" data-f="ccs" value="${esc(t?.ccs || '')}" placeholder="US,JP,HK（空=全部）"></div>
      <div class="field"><label>排除地区</label><input class="input" data-f="exclude" value="${esc(t?.exclude || '')}" placeholder="IR,RU"></div>
    </div>
    <div class="grid g2" style="gap:10px">
      <div class="field"><label>只保留协议</label><input class="input" data-f="types" value="${esc(t?.types || '')}" placeholder="vless,trojan"></div>
      <div class="field"><label>节点上限（0=不限）</label><input class="input" type="number" data-f="limit_n" value="${t?.limit_n ?? 0}"></div>
    </div>
    <div class="grid g2" style="gap:10px">
      <div class="field"><label>最低综合分</label><input class="input" type="number" data-f="min_score" value="${t?.min_score ?? 0}" placeholder="0"></div>
      <div class="field"><label>只保留等级</label><input class="input" data-f="grades" value="${esc(t?.grades || '')}" placeholder="S,A（空=全部）"></div>
    </div>
    <div class="field"><label>排序</label>
      <select class="select" data-f="sort">
        ${[['score', '综合分'], ['delay', '延迟'], ['name', '名称'], ['random', '随机']].map(([v, l]) =>
          `<option value="${v}" ${t?.sort === v ? 'selected' : ''}>${l}</option>`).join('')}
      </select></div>
    <div class="set-row" style="padding:6px 0;border:0">
      <div class="sr-l"><div class="sr-t">包含收藏节点</div><div class="sr-d">即使收藏节点当前失效，也写进订阅</div></div>
      <div class="switch ${!t || t.include_fav ? 'on' : ''}" data-f="include_fav" tabindex="0" role="switch"></div>
    </div>`;

  const favSw = body.querySelector('[data-f=include_fav]');
  favSw.onclick = () => favSw.classList.toggle('on');

  let ref;
  const ft = el('div', { class: 'hstack' });
  ft.append(
    btn('取消', { kind: 'ghost', onClick: () => ref.close() }),
    btn(isNew ? '创建' : '保存', { kind: 'primary', onClick: async () => {
      const val = k => body.querySelector(`[data-f=${k}]`).value.trim();
      const payload = {
        name: val('name') || '未命名',
        fmt: val('fmt'), sort: val('sort'),
        ccs: val('ccs'), exclude: val('exclude'), types: val('types'),
        limit_n: +val('limit_n') || 0,
        min_score: +val('min_score') || 0,
        grades: val('grades'),
        include_fav: favSw.classList.contains('on'),
      };
      if (isNew) await api('/tokens', { method: 'POST', body: payload });
      else await api('/tokens/' + t.id, { method: 'PATCH', body: payload });
      toast(isNew ? '已创建' : '已保存');
      ref.close(); onDone();
    } })
  );
  ref = openModal({ title: isNew ? '新建订阅链接' : '编辑订阅链接', body, footer: ft, wide: true });
}
