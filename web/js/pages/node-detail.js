/* ==========================================================================
   node detail drawer — 五维雷达 / 延迟曲线 / 存活履历 / IP 情报 / 解锁矩阵
   ========================================================================== */

import { $, el, esc, icon, api, flag, fmtDelay, fmtSpeed, ago, fmtClock,
  parseJson, gradeOf, copy, toast, UNLOCKS, PROTO_COLOR } from '../core.js';
import * as M from '../motion.js';
import { openDrawer, gradeBadge, btn, radarChart, copyBtn, latencyCell, confirmDialog } from '../ui.js';

function sparkPath(checks, w = 520, h = 64) {
  const ok = checks.filter(c => c.ok && c.delay > 0);
  if (ok.length < 2) return null;
  const maxD = Math.max(...ok.map(c => c.delay), 1);
  const minD = Math.min(...ok.map(c => c.delay));
  const range = Math.max(1, maxD - minD);
  const pts = ok.map((c, i) => {
    const x = (i / (ok.length - 1)) * w;
    const y = h - 4 - ((c.delay - minD) / range) * (h - 12);
    return [x, y];
  });
  const line = pts.map(p => p.join(',')).join(' ');
  const area = `0,${h} ${line} ${w},${h}`;
  return { line, area, pts, ok };
}

export default {
  async open(fp) {
    const n = await api('/nodes/' + encodeURIComponent(fp));
    const unlock = parseJson(n.unlock_json, {});
    const ip = parseJson(n.ip_info, {});

    /* ---------- 头部 ---------- */
    const head = el('div', { class: 'nd-head' });
    head.innerHTML = `
      ${gradeBadge(n.score, 'xl').outerHTML}
      <div class="nd-title">
        <div class="nd-name">${esc(n.name)}</div>
        <div class="nd-sub">
          <span>${flag(n.cc)} ${esc(n.cc || 'XX')}</span>
          <span>·</span><span>${esc(n.type)}</span>
          <span>·</span><span>${esc(n.server)}:${n.port}</span>
          ${n.favorite ? '<span class="pill fav">锁定</span>' : ''}
          ${n.dead_streak > 0 ? '<span class="pill crit">僵死</span>' : '<span class="pill ok">在线</span>'}
        </div>
      </div>`;

    /* ---------- 主体 ---------- */
    const body = el('div', { class: 'vstack', style: { gap: '18px' } });

    // 1. 分数概览
    const scoreRow = el('div', { class: 'grid g4', style: { gap: '8px' } });
    const statDefs = [
      { k: '延迟', v: fmtDelay(n.delay), c: n.delay < 300 ? 'acid' : n.delay < 800 ? 'cy' : '' },
      { k: '速度', v: n.speed > 0 ? fmtSpeed(n.speed) + ' Mb' : '—', c: 'cy' },
      { k: '稳定性', v: n.s_stability ? Math.round(n.s_stability * 100) + '%' : '—', c: '' },
      { k: '存活轮次', v: n.alive_streak + ' 轮', c: 'acid' },
    ];
    statDefs.forEach(s => {
      const c = el('div', { class: 'vc-stat', style: { background: 'rgba(255,255,255,.018)', borderRadius: '6px' } });
      c.innerHTML = `<span class="k">${s.k}</span><span class="v ${s.c}">${s.v}</span>`;
      scoreRow.appendChild(c);
    });
    body.appendChild(scoreRow);

    // 2. 雷达 + 权重解释
    const radarCard = el('div', { class: 'card' });
    radarCard.innerHTML = `<div class="card-hd"><div class="ch-title"><span class="ch-ico">${icon('radar')}</span>五维质量画像</div>
      <div class="ch-meta">权重可调 · 缺测会降低置信度</div></div>`;
    const radarBody = el('div', { class: 'radar-wrap' });
    const dims = [
      { key: 'latency', label: '延迟', value: n.s_latency },
      { key: 'speed', label: '速度', value: n.s_speed },
      { key: 'stability', label: '稳定', value: n.s_stability },
      { key: 'unlock', label: '解锁', value: n.s_unlock },
      { key: 'purity', label: '纯净', value: n.s_purity },
    ];
    radarBody.appendChild(radarChart(dims, { size: 260 }));
    radarCard.appendChild(radarBody);
    body.appendChild(radarCard);

    // 3. 延迟履历
    const histCard = el('div', { class: 'card' });
    histCard.innerHTML = `<div class="card-hd"><div class="ch-title"><span class="ch-ico">${icon('wave')}</span>延迟履历</div>
      <div class="ch-meta">${n.checks.length} 次采样 · 近 7 天</div></div>`;
    const histBody = el('div', { class: 'card-bd' });
    const sp = sparkPath(n.checks);
    if (sp) {
      histBody.innerHTML = `
        <div class="spark-wrap">
          <svg class="spark-svg" viewBox="0 0 520 64" preserveAspectRatio="none">
            <defs><linearGradient id="dcGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="#0E7490" stop-opacity=".2"/>
              <stop offset="100%" stop-color="#0E7490" stop-opacity="0"/>
            </linearGradient></defs>
            <polygon points="${sp.area}" fill="url(#dcGrad)"/>
            <polyline points="${sp.line}" fill="none" stroke="#0E7490" stroke-width="1.4" stroke-linejoin="round"/>
          </svg>
        </div>
        <div class="hstack mt-2" style="justify-content:space-between">
          <span class="faint mono" style="font-size:9.5px">最低 ${Math.min(...sp.ok.map(c => c.delay))}ms</span>
          <span class="faint mono" style="font-size:9.5px">最高 ${Math.max(...sp.ok.map(c => c.delay))}ms</span>
          <span class="faint mono" style="font-size:9.5px">采样 ${sp.ok.length} 次</span>
        </div>`;
      requestAnimationFrame(() => {
        const pl = histBody.querySelector('polyline');
        if (pl) M.drawPath(pl, { duration: 1 });
      });
    } else if (n.checks.length) {
      histBody.innerHTML = `<div class="banner"><span class="b-ico">${icon('info')}</span><div>已有 ${n.checks.length} 次采样，但其中成功测出延迟的不足 2 次，画不出曲线。等它在下一轮真正通过测活后再看。</div></div>`;
    } else {
      histBody.innerHTML = `<div class="banner"><span class="b-ico">${icon('info')}</span><div>还没有采样记录。多跑几轮采集后，这里会显示这个节点的延迟抖动。</div></div>`;
    }
    histCard.appendChild(histBody);
    body.appendChild(histCard);

    // 4. 解锁矩阵
    const unlockCard = el('div', { class: 'card' });
    unlockCard.innerHTML = `<div class="card-hd"><div class="ch-title"><span class="ch-ico">${icon('shield')}</span>流媒体 / AI 解锁</div>
      <div class="ch-meta">${Object.values(unlock).filter(Boolean).length} / ${UNLOCKS.length} 已解锁</div></div>`;
    const umBody = el('div', { class: 'card-bd' });
    const matrix = el('div', { class: 'unlock-matrix' });
    UNLOCKS.forEach(u => {
      const on = !!unlock[u.key];
      const cell = el('div', { class: `um ${on ? 'on' : 'off'}` });
      cell.innerHTML = `
        <span class="um-ico">${icon(u.icon)}</span>
        <span class="um-lbl">${u.label}</span>
        <span class="um-state">${on ? 'UNLOCKED' : 'BLOCKED'}</span>`;
      matrix.appendChild(cell);
    });
    umBody.appendChild(matrix);
    if (!n.unlock_json) {
      umBody.appendChild(el('div', { class: 'banner mt-3', html: `<span class="b-ico">${icon('info')}</span><div>该节点还没做过深度探测，点下方「立即探测」获取真实解锁情况。</div>` }));
    }
    unlockCard.appendChild(umBody);
    body.appendChild(unlockCard);

    // 5. IP 情报
    const ipCard = el('div', { class: 'card' });
    ipCard.innerHTML = `<div class="card-hd"><div class="ch-title"><span class="ch-ico">${icon('globe')}</span>出口 IP 情报</div>
      <div class="ch-meta">${ip.ip ? esc(ip.ip) : '未探测'}</div></div>`;
    const ipBody = el('div', { class: 'card-bd' });
    if (ip.ip) {
      const tags = [];
      if (ip.hosting) tags.push(['机房 IP', 'warn']);
      else tags.push(['住宅/原生', 'good']);
      if (ip.proxy) tags.push(['代理标记', 'bad']);
      else tags.push(['无代理标记', 'good']);
      if (ip.mobile) tags.push(['移动网络', 'good']);
      if (ip.asn) tags.push([ip.asn, '']);
      ipBody.innerHTML = `
        <div class="ip-card">
          <div class="ip-top">
            <span class="ip-flag">${flag(ip.cc)}</span>
            <div style="flex:1;min-width:0">
              <div class="ip-addr">${esc(ip.ip)}</div>
              <div class="ip-cc">${esc(ip.cc || '')} · ${esc(ip.isp || '')}</div>
            </div>
          </div>
          <div class="ip-tags">
            ${tags.map(([t, c]) => `<span class="ip-tag ${c}">${esc(t)}</span>`).join('')}
          </div>
          ${ip.org ? `<div class="faint mono" style="font-size:9.5px">${esc(ip.org)}</div>` : ''}
        </div>`;
    } else {
      ipBody.innerHTML = `<div class="banner"><span class="b-ico">${icon('info')}</span><div>未探测。IP 情报能识别机房属性与代理标记，建议探测一次。</div></div>`;
    }
    ipCard.appendChild(ipBody);
    body.appendChild(ipCard);

    // 6. 备注与标签
    const noteCard = el('div', { class: 'card' });
    noteCard.innerHTML = `<div class="card-hd"><div class="ch-title"><span class="ch-ico">${icon('edit')}</span>备注与标签</div></div>`;
    const noteBody = el('div', { class: 'card-bd vstack' });
    const nameIn = el('input', { class: 'input', value: n.name, placeholder: '给节点起个名字' });
    const noteIn = el('textarea', { class: 'input', rows: '2', placeholder: '备注：来源、用途、稳定性观察…' });
    noteIn.value = n.note || '';
    const tagIn = el('input', { class: 'input', value: n.tags || '', placeholder: '标签，逗号分隔，如：看视频,低延迟' });
    noteBody.append(
      el('div', { class: 'field' }, el('label', {}, '名称'), nameIn),
      el('div', { class: 'field' }, el('label', {}, '备注'), noteIn),
      el('div', { class: 'field' }, el('label', {}, '标签'), tagIn),
    );
    noteCard.appendChild(noteBody);
    body.appendChild(noteCard);

    // 7. 原始配置
    const rawCard = el('div', { class: 'card' });
    rawCard.innerHTML = `<div class="card-hd"><div class="ch-title"><span class="ch-ico">${icon('layers')}</span>原始配置</div></div>`;
    const rawBody = el('div', { class: 'card-bd' });
    const console_ = el('div', { class: 'console' });
    try { console_.textContent = JSON.stringify(JSON.parse(n.proxy), null, 2); } catch { console_.textContent = n.proxy; }
    rawBody.appendChild(console_);
    rawCard.appendChild(rawBody);
    body.appendChild(rawCard);

    /* ---------- 底部操作 ---------- */
    const footer = el('div', { class: 'hstack', style: { width: '100%' } });

    const favBtn = btn(n.favorite ? '取消收藏' : '收藏锁定', {
      kind: n.favorite ? 'ghost' : 'primary', iconName: 'star', small: true,
      onClick: async () => {
        await api('/nodes/' + encodeURIComponent(n.fp), { method: 'PATCH', body: { favorite: !n.favorite } });
        toast(n.favorite ? '已取消收藏' : '已收藏，永久锁定');
        ref.close(); this.open(fp);
      }
    });

    const probeBtn = btn('立即探测', {
      kind: 'ghost', iconName: 'zap', small: true,
      onClick: async (e) => {
        const b = e.currentTarget;
        b.disabled = true;
        b.querySelector('span').textContent = '探测中…';
        try {
          const r = await api(`/nodes/${encodeURIComponent(fp)}/probe`, { method: 'POST' });
          if (r.ok) {
            toast(`探测完成：${r.speed ? r.speed + ' Mbps' : '速度未测出'} · ${Math.round(r.score)} 分`);
            ref.close(); this.open(fp);
          } else toast(r.msg || '探测失败', 'err');
        } catch (err) { toast(err.message, 'err'); }
        finally { b.disabled = false; b.querySelector('span').textContent = '立即探测'; }
      }
    });

    const copyLinkBtn = btn('复制链接', {
      kind: 'ghost', iconName: 'copy', small: true,
      onClick: async () => {
        try {
          const p = JSON.parse(n.proxy);
          const r = await fetch('/api/nodes/' + encodeURIComponent(fp));
          const d = await r.json();
          const { toLink } = await import('../link.js');
          const link = toLink(JSON.parse(d.proxy), d.name);
          copy(link, '节点链接已复制');
        } catch { toast('复制失败', 'err'); }
      }
    });

    const saveBtn = btn('保存修改', {
      kind: 'primary', small: true,
      onClick: async () => {
        await api('/nodes/' + encodeURIComponent(fp), {
          method: 'PATCH',
          body: { name: nameIn.value.trim() || n.name, note: noteIn.value, tags: tagIn.value },
        });
        toast('已保存');
        ref.close(); this.open(fp);
      }
    });

    const delBtn = btn('删除', {
      kind: 'danger', iconName: 'trash', small: true,
      onClick: () => confirmDialog({
        title: '删除节点', message: '删除后该节点会从库中移除，且不会再出现在订阅里。确认删除？', danger: true, okText: '删除',
        onOk: async () => {
          await api('/nodes/' + encodeURIComponent(fp), { method: 'DELETE' });
          toast('已删除'); ref.close();
        }
      })
    });

    footer.append(favBtn, probeBtn, copyLinkBtn, el('div', { class: 'spacer' }), delBtn, saveBtn);

    const ref = openDrawer({
      title: '<div class="nd-name" style="font-size:15px">节点详情</div>',
      subtitle: `${n.fp.slice(0, 12)} · 首次发现 ${ago(n.first_seen)}`,
      body, footer, width: 'min(660px, 96vw)',
    });

    // 抽屉内数字动效
    requestAnimationFrame(() => {
      if (M.REDUCED || !window.gsap) return;
      gsap.from(body.children, { y: 14, autoAlpha: 0, duration: .5, stagger: .05, delay: .12, ease: 'power3.out' });
    });
  }
};
