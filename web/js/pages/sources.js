/* ==========================================================================
   page: 来源 — TG 频道 / 订阅源，产量与健康
   ========================================================================== */

import { el, esc, icon, api, ago, toast } from '../core.js';
import * as M from '../motion.js';
import { pageHead, btn, empty, openModal, confirmDialog, seg } from '../ui.js';

export default {
  async render() {
    const srcs = await api('/sources');
    const root = el('div', { class: 'page' });
    let kind = 'all';

    const tgCount = srcs.filter(s => s.kind === 'tg').length;
    const feedCount = srcs.filter(s => s.kind === 'feed').length;
    const enabled = srcs.filter(s => s.enabled).length;
    const totalGot = srcs.reduce((a, b) => a + (b.last_count || 0), 0);

    root.appendChild(pageHead({
      eyebrow: 'SOURCES / INGEST',
      title: '来源',
      sub: `${enabled} / ${srcs.length} 启用`,
      desc: 'Telegram 走公开预览页抓取，订阅源直接拉取原始订阅。关掉长期不出货的源能显著缩短一轮耗时。',
      actions: [
        btn('新增来源', { kind: 'primary', iconName: 'plus', small: true, onClick: () => addDialog(load) }),
      ],
    }));

    // 指标
    const kpis = el('div', { class: 'grid g4', 'data-reveal': '' });
    [
      { l: 'TG 频道', v: tgCount, i: 'download', c: '' },
      { l: '订阅源', v: feedCount, i: 'link', c: '' },
      { l: '启用中', v: enabled, i: 'check', c: 'acid' },
      { l: '上轮抓到', v: totalGot, i: 'layers', c: 'cy' },
    ].forEach(k => {
      const c = el('div', { class: 'card kpi' });
      c.innerHTML = `<div class="kpi-top"><span class="kpi-label">${k.l}</span><span class="kpi-ico">${icon(k.i)}</span></div>
        <div class="kpi-val ${k.c}">${k.v}</div>`;
      kpis.appendChild(c);
    });
    root.appendChild(kpis);

    // 筛选
    const bar = el('div', { class: 'filter-bar', 'data-reveal': '' });
    const filterSeg = seg([['all', '全部'], ['tg', 'TG 频道'], ['feed', '订阅源']], 'all', v => {
      kind = v; renderList();
    });
    bar.append(filterSeg);
    root.appendChild(bar);

    const listWrap = el('div', { class: 'vstack', style: { gap: '8px' }, 'data-reveal': '' });
    root.appendChild(listWrap);

    function renderList() {
      listWrap.innerHTML = '';
      const items = srcs.filter(s => kind === 'all' || s.kind === kind);
      if (!items.length) {
        listWrap.appendChild(empty({ iconName: 'download', title: '没有来源', desc: '点右上角新增一个 TG 频道或订阅链接。' }));
        return;
      }
      items.forEach(s => {
        const rate = s.total_runs ? Math.round(s.total_ok / s.total_runs * 100) : 0;
        const card = el('div', { class: 'card' });
        card.style.padding = '12px 14px';
        const host = s.kind === 'tg' ? 't.me/s/' + s.name : (s.url || '');
        card.innerHTML = `
          <div class="src-row">
            <span class="pill ${s.kind === 'tg' ? 'info' : 'mute'} plain src-kind">${s.kind === 'tg' ? 'TG' : 'FEED'}</span>
            <div class="src-main">
              <div class="src-name">${esc(s.name)}</div>
              <div class="src-host" title="${esc(host)}">${esc(host)}</div>
            </div>
            <div class="src-stats">
              <div class="src-stat"><span class="ss-k">上一轮</span><span class="ss-v">${s.last_count || 0}</span></div>
              <div class="src-stat"><span class="ss-k">成功率</span><span class="ss-v" style="color:${rate >= 80 ? 'var(--acid)' : rate >= 50 ? 'var(--amber)' : 'var(--magenta)'}">${rate}%</span></div>
              <div class="src-stat"><span class="ss-k">连续失败</span><span class="ss-v" style="color:${s.fail_streak ? 'var(--magenta)' : 'var(--tx-3)'}">${s.fail_streak}</span></div>
              <div class="src-stat"><span class="ss-k">最后运行</span><span class="ss-v dim" style="font-size:10.5px">${s.last_run ? ago(s.last_run) : '—'}</span></div>
            </div>
            <div class="switch ${s.enabled ? 'on' : ''}" role="switch" aria-checked="${s.enabled ? 'true' : 'false'}" tabindex="0" aria-label="启用 ${esc(s.name)}"></div>
            <button class="act-btn" data-del title="删除">${icon('trash')}</button>
          </div>`;
        const sw = card.querySelector('.switch');
        sw.onclick = async () => {
          await api('/sources/' + encodeURIComponent(s.id), { method: 'PATCH', body: { enabled: !s.enabled } });
          s.enabled = !s.enabled;
          sw.classList.toggle('on', s.enabled);
          sw.setAttribute('aria-checked', String(s.enabled));
          toast(s.enabled ? '已启用' : '已停用');
        };
        sw.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); sw.click(); } };
        card.querySelector('[data-del]').onclick = () => confirmDialog({
          title: '删除来源', message: `删除「${s.name}」后，它将不再参与采集。历史数据保留。`, danger: true, okText: '删除',
          onOk: async () => {
            await api('/sources/' + encodeURIComponent(s.id), { method: 'DELETE' });
            toast('已删除'); load();
          }
        });
        listWrap.appendChild(card);
      });
      M.staggerIn([...listWrap.children], { y: 8, stagger: .02, duration: .4 });
    }

    function load() { location.reload(); }

    renderList();
    return root;
  }
};

function addDialog(onDone) {
  const body = el('div', { class: 'vstack' });
  body.innerHTML = `
    <div class="field"><label>类型</label>
      <select class="select" id="srcKind"><option value="tg">Telegram 频道</option><option value="feed">订阅链接</option></select></div>
    <div class="field"><label>名称 / 频道名</label>
      <input class="input" id="srcName" placeholder="如 allv2ray 或 my-feed"></div>
    <div class="field" id="srcUrlWrap" hidden><label>订阅 URL</label>
      <input class="input" id="srcUrl" placeholder="https://..."></div>`;
  let ref;
  const ft = el('div', { class: 'hstack' });
  ft.append(
    btn('取消', { kind: 'ghost', onClick: () => ref.close() }),
    btn('添加', { kind: 'primary', onClick: async () => {
      const kind = body.querySelector('#srcKind').value;
      const name = body.querySelector('#srcName').value.trim();
      const url = body.querySelector('#srcUrl').value.trim();
      if (!name) return toast('请填写名称', 'err');
      if (kind === 'feed' && !url) return toast('请填写订阅 URL', 'err');
      await api('/sources', { method: 'POST', body: { kind, name, url, enabled: true } });
      toast('已添加'); ref.close(); onDone();
    } })
  );
  ref = openModal({ title: '新增来源', body, footer: ft });
  body.querySelector('#srcKind').onchange = e => {
    body.querySelector('#srcUrlWrap').hidden = e.target.value !== 'feed';
  };
}
