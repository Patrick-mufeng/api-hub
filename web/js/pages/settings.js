// ============ 设置：参数 / 目标网站 / 来源 / 订阅 / 告警 / 数据 ============
import { api, el, targetIcon } from '../core.js';
import { confirmDlg, copyBox, toast } from '../ui.js';
import { enter } from '../motion.js';
import { select } from '../select.js';

export const title = '设置';
let settingsDirty = null;   // 保存条脏标记回调

export async function render(host, ctx) {
  const [cfg, targetsData, sourcesData, subs] = await Promise.all([
    api('/api/settings'), api('/api/targets'), api('/api/sources'), api('/api/subs'),
  ]);
  const targets = targetsData.targets || [];
  const sources = sourcesData.sources || [];
  const draft = { ...cfg };

  // ---- 分区流布局：按"配置对象"纵向分区，页内锚点跳转 ----
  // 设置页是一次性通读的场景，不需要分步导航；分区 + 锚点更高效。
  const shell = el('div', { class: 'set2' });
  const aside = el('aside', { class: 'set2-aside' });
  const main = el('div', { class: 'set2-main' });
  shell.append(aside, main);
  host.append(saveBar(draft), shell);
  enter(host);

  const SECTIONS = [
    { id: 'sched',   name: '测试调度', desc: '轮次节奏与并发', tag: 'A',
      icon: 'M12 6v6l4 2 M12 21a9 9 0 1 1 0-18 9 9 0 0 1 0 18z' },
    { id: 'vault',   name: '自动收藏', desc: '进出规则与硬上限', tag: 'B',
      icon: 'M4 8h16v11H4z M4 8 6 4h12l2 4 M12 12v4' },
    { id: 'targets', name: '目标站点', desc: '连通性探测网址', tag: 'C',
      icon: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z M2 12h20' },
    { id: 'sources', name: '采集来源', desc: 'TG 频道与订阅', tag: 'D',
      icon: 'M4 7h16 M4 12h16 M4 17h10' },
    { id: 'subs',    name: '订阅分发', desc: '双链接格式过滤', tag: 'E',
      icon: 'M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7 M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7' },
    { id: 'alerts',  name: '告警',     desc: '阈值与 Webhook', tag: 'F',
      icon: 'M18 15V10a6 6 0 1 0-12 0v5l-1 2h14z M10 20a2 2 0 0 0 4 0' },
    { id: 'data',    name: '数据维护', desc: '保留策略与备份', tag: 'G',
      icon: 'M12 3c4.4 0 8 1.3 8 3s-3.6 3-8 3-8-1.3-8-3 3.6-3 8-3z M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6' },
  ];

  // 左侧锚点导航
  const navTitle = el('div', { class: 'set2-navtitle' }, '配置分组');
  aside.appendChild(navTitle);
  SECTIONS.forEach((sec) => {
    aside.appendChild(el('a', {
      class: 'set2-navitem', href: '#/settings', 'data-to': sec.id,
      onclick: (e) => {
        e.preventDefault();
        const target = document.getElementById('sec-' + sec.id);
        if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      },
    },
      el('span', { class: 'set2-tag' }, sec.tag),
      el('span', { class: 'set2-navtx' },
        el('b', {}, sec.name),
        el('span', {}, sec.desc))));
  });

  // 右侧分区内容
  const builders = {
    sched: schedCard, vault: vaultCard, targets: targetsCard,
    sources: sourcesCard, subs: subsCard, alerts: alertsCard, data: dataCard,
  };
  const args = {
    sched: draft, vault: draft, targets, sources, subs, alerts: draft, data: draft,
  };

  SECTIONS.forEach((sec, idx) => {
    const block = el('section', { class: 'set2-sec', id: 'sec-' + sec.id },
      el('div', { class: 'set2-sechead' },
        el('span', { class: 'set2-idx' }, String(idx + 1).padStart(2, '0')),
        el('div', { class: 'set2-sectx' },
          el('h2', {}, sec.name),
          el('p', {}, sec.desc)),
        el('span', { class: 'set2-line' })));
    block.appendChild(builders[sec.id](args[sec.id]));
    main.appendChild(block);
  });

  // 滚动时高亮当前分区
  const observer = new IntersectionObserver((entries) => {
    entries.forEach((en) => {
      if (en.isIntersecting) {
        const id = en.target.id.replace('sec-', '');
        aside.querySelectorAll('.set2-navitem').forEach((a) =>
          a.classList.toggle('on', a.dataset.to === id));
      }
    });
  }, { rootMargin: '-20% 0px -70% 0px', threshold: 0 });
  main.querySelectorAll('.set2-sec').forEach((el2) => observer.observe(el2));
  ctx.cleanup.push(() => observer.disconnect());

  function field(lab, key, { type = 'number', hint = '', width } = {}) {
    const input = el('input', {
      class: 'input' + (type === 'text' && /url|webhook/.test(key) ? ' mono' : ''),
      type: type === 'number' ? 'number' : 'text',
      value: draft[key] ?? '',
      style: width ? { width } : {},
      oninput: (e) => {
        draft[key] = type === 'number' ? (e.target.value === '' ? '' : Number(e.target.value)) : e.target.value;
        if (settingsDirty) settingsDirty(true);
      },
    });
    return el('label', { class: 'field' },
      el('span', { class: 'lab' }, lab),
      input,
      hint ? el('span', { class: 'xsmall faint', style: { display: 'block', marginTop: '3px' } }, hint) : null);
  }

  function switchField(lab, key) {
    const wrap = el('label', { class: 'check' });
    const input = el('input', {
      type: 'checkbox', checked: !!Number(draft[key]),
      onchange: (e) => {
        draft[key] = e.target.checked ? 1 : 0;
        if (settingsDirty) settingsDirty(true);
      },
    });
    wrap.append(input, el('span', {}, lab));
    return wrap;
  }

  // ---------- 各卡片 ----------
  function schedCard(d) {
    return card('测试调度', el('div', { class: 'card-body' },
      row(field('测试间隔（分钟）', 'run_interval_min', { hint: '到点自动跑一轮：采集 → 预筛 → 矩阵测试' }),
          field('TG 抓取页数', 'tg_pages', { hint: '每个频道向后翻页数' })),
      row(field('预筛超时（秒）', 'prescreen_timeout', { hint: 'TCP/UDP 端口探测' }),
          field('测试并发', 'test_concurrency', { hint: '矩阵测试的节点级并发，24 约一轮 10 分钟内' })),
      row(field('单实例 listener 上限', 'listener_batch', { hint: '超过则分多个 mihomo 批次' }), el('span')),

      el('div', { class: 'set-sub' }, '时段限制'),
      el('div', { class: 'set-sub-hint' },
        '只在指定小时区间内自动跑批，避免白天下载测速占满带宽。手动触发不受限制。'),
      el('div', { style: { marginBottom: '10px' } },
        switchField('启用时段限制', 'sched_window_enabled')),
      row(field('起始小时（0-23）', 'sched_window_start', { hint: '如 2 表示凌晨 2 点开始' }),
          field('结束小时（0-23）', 'sched_window_end', { hint: '如 6 表示早上 6 点结束；起止可跨零点' }))));
  }

  function vaultCard(d) {
    return card('自动收藏', el('div', { class: 'card-body' },
      el('div', { style: { marginBottom: '10px' } }, switchField('启用自动收藏引擎', 'fav_enabled')),
      row(field('进入：连续 N 轮全目标连通', 'fav_in_rounds'),
          field('移出：连续 M 轮未连通', 'fav_out_rounds')),
      field('硬上限（天）', 'fav_hard_days', { hint: '距最近一次可用超过 N 天必移出（你的「7 天内失效就取消收藏」）' })));
  }

  function alertsCard(d) {
    return card('告警与 Webhook', el('div', { class: 'card-body' },
      row3(field('可用数低于', 'alert_usable_min'),
           field('环比跌幅 ≥ %', 'alert_drop_pct'),
           field('平均延迟 > ms', 'alert_avg_latency')),
      row(field('来源连败 ≥ 轮', 'alert_source_fails'),
          field('推送冷却（分钟）', 'alert_cooldown_min')),
      el('div', { style: { height: '8px' } }),
      field('Webhook URL', 'webhook_url', { type: 'text', hint: 'JSON POST，支持 HMAC 签名头 X-Api-Hub-Signature' }),
      row(field('签名密钥', 'webhook_secret', { type: 'text' }),
          el('span')),
      field('消息模板', 'webhook_template', { type: 'text', hint: '占位符 {title} {detail} {level} {time}；留空用默认 JSON' }),
      el('div', { style: { paddingTop: '8px' } },
        el('button', {
          class: 'btn sm',
          onclick: async () => {
            // 先保存再测试
            await api('/api/settings', { method: 'POST', body: draft });
            const r = await api('/api/webhook/test', { method: 'POST' });
            toast(r.ok ? '测试消息已发送' : (r.err || '发送失败'), r.ok ? 'ok' : 'warn');
          },
        }, '发送测试消息'))));
  }

  function dataCard(d) {
    return card('数据维护', el('div', { class: 'card-body' },
      row(field('死节点清理（天未存活）', 'cleanup_dead_days', { hint: '收藏与锁定节点不受影响' }),
          field('明细保留（天）', 'checks_retention_days')),
      row(field('事件保留（天）', 'events_retention_days'),
          field('轮次保留（轮）', 'rounds_retention')),
      el('div', { style: { paddingTop: '8px', display: 'flex', gap: '8px' } },
        el('button', {
          class: 'btn sm',
          onclick: async () => {
            const r = await api('/api/backup', { method: 'POST' });
            toast(`已备份：${r.path}`, 'ok', 4000);
          },
        }, '立即备份 SQLite'),
        el('button', {
          class: 'btn sm danger',
          onclick: async () => {
            const ok = await confirmDlg('清空节点库', '将删除全部节点、明细与轮次记录（保留设置与来源）。确定？', '清空');
            if (!ok) return;
            toast('此操作需手动停止服务后删除 data/subhub.db', 'warn', 5000);
          },
        }, '清空节点库'))));
  }

  // ---------- 动态管理卡片 ----------
  function targetsCard(targets) {
    const body = el('div', { class: 'card-body' });
    let nameInp, urlInp, pickSel, previewBox;

    // 常用站点库：点选即填入名称与 URL，省去手打
    const PRESETS = [
      // 测速 / 基础连通（推荐）
      { g: '测速与基础连通', items: [
        ['Google',   'https://www.google.com/generate_204'],
        ['YouTube',  'https://www.youtube.com/generate_204'],
        ['ChatGPT',  'https://chat.openai.com/cdn-cgi/trace'],
        ['GitHub',   'https://github.com/generate_204'],
        ['Cloudflare','https://www.cloudflare.com/cdn-cgi/trace'],
        ['1.1.1.1',  'https://1.1.1.1/cdn-cgi/trace'],
        ['Bing',     'https://www.bing.com/generate_204'],
        ['Wikipedia','https://www.wikipedia.org/'],
      ]},
      // 国外社交与流媒体
      { g: '国外社交 / 流媒体', items: [
        ['X / Twitter', 'https://x.com/'],
        ['Facebook',    'https://www.facebook.com/'],
        ['Instagram',   'https://www.instagram.com/'],
        ['Telegram',    'https://telegram.org/'],
        ['Reddit',      'https://www.reddit.com/'],
        ['Discord',     'https://discord.com/'],
        ['Netflix',     'https://www.netflix.com/'],
        ['Spotify',     'https://www.spotify.com/'],
        ['Twitch',      'https://www.twitch.tv/'],
        ['Pinterest',   'https://www.pinterest.com/'],
      ]},
      // AI 服务
      { g: 'AI 服务', items: [
        ['Claude',      'https://claude.ai/'],
        ['Gemini',      'https://gemini.google.com/'],
        ['Copilot',     'https://copilot.microsoft.com/'],
        ['Perplexity',  'https://www.perplexity.ai/'],
      ]},
      // 开发与云
      { g: '开发 / 云服务', items: [
        ['GitLab',       'https://gitlab.com/'],
        ['StackOverflow','https://stackoverflow.com/'],
        ['npm',          'https://registry.npmjs.org/'],
        ['Docker Hub',   'https://hub.docker.com/'],
        ['AWS',          'https://aws.amazon.com/'],
        ['Apple',        'https://www.apple.com/'],
        ['Microsoft',    'https://www.microsoft.com/'],
        ['Steam',        'https://store.steampowered.com/'],
      ]},
      // 国内站点（作对照目标）
      { g: '国内站点（对照）', items: [
        ['百度',     'https://www.baidu.com/'],
        ['哔哩哔哩', 'https://www.bilibili.com/'],
        ['知乎',     'https://www.zhihu.com/'],
        ['淘宝',     'https://www.taobao.com/'],
        ['京东',     'https://www.jd.com/'],
        ['腾讯',     'https://www.tencent.com/'],
        ['阿里云',   'https://www.aliyun.com/'],
        ['微博',     'https://weibo.com/'],
        ['小红书',   'https://www.xiaohongshu.com/'],
        ['抖音',     'https://www.douyin.com/'],
      ]},
    ];

    const redraw = () => {
      body.innerHTML = '';

      // ---- 已配置的目标 ----
      if (targets.length) {
        const listBox = el('div', { class: 'tgt-list' });
        for (const t of targets) {
          listBox.append(el('div', { class: 'tgt-row' },
            el('label', { class: 'switch' },
              el('input', {
                type: 'checkbox', checked: !!t.enabled,
                onchange: async (e) => {
                  await api(`/api/targets/${t.id}`, { method: 'PATCH', body: { enabled: e.target.checked ? 1 : 0 } });
                  t.enabled = e.target.checked ? 1 : 0;
                },
              }), el('i')),
            targetIcon(t.url, 20),
            el('div', { class: 'tgt-main' },
              el('div', { class: 'src-name' }, t.name,
                el('span', { class: 'xsmall faint mono', style: { marginLeft: '6px' } }, `${t.timeout_s}s`)),
              el('div', { class: 'tgt-url' }, t.url)),
            el('button', {
              class: 'btn ghost sm danger',
              onclick: async () => {
                if (!(await confirmDlg('删除目标', `删除「${t.name}」？历史测试明细保留。`, '删除'))) return;
                await api(`/api/targets/${t.id}`, { method: 'DELETE' });
                targets.splice(targets.indexOf(t), 1); redraw();
              },
            }, '删除')));
        }
        body.append(listBox);
      } else {
        body.append(el('div', { class: 'empty', style: { padding: '26px 16px' } },
          el('div', { class: 'e-title' }, '还没有目标站点'),
          el('div', { class: 'e-hint' }, '从下方常用站点里挑一个，或手动填写')));
      }

      // ---- 添加区 ----
      const addBox = el('div', { class: 'tgt-add' });

      // 常用站点下拉（分组）
      // 选项文字带上前缀分组名，下拉里一眼能看出类别
      pickSel = select(
        PRESETS.flatMap(g =>
          g.items.map(([n, u]) => [
            u,
            `${n}  ·  ${u.replace(/^https?:\/\//, '').replace(/\/$/, '')}`,
          ])
        ),
        {
          value: '',
          placeholder: '从常用站点选择…',
          full: true,
          onChange: (v) => {
            if (!v) return;
            const hit = PRESETS.flatMap(g => g.items).find(([, u]) => u === v);
            if (hit) { nameInp.value = hit[0]; urlInp.value = hit[1]; }
            updatePreview();
            pickSel.setValue('');
          },
        }
      );

      nameInp = el('input', { class: 'input', placeholder: '名称，如 OpenAI',
        oninput: () => updatePreview() });
      urlInp = el('input', { class: 'input mono', placeholder: 'https://…',
        oninput: () => updatePreview() });

      // 预览：实时显示将要使用的图标
      previewBox = el('div', { class: 'tgt-preview' });
      const updatePreview = () => {
        previewBox.innerHTML = '';
        const u = urlInp.value.trim();
        if (!u) { previewBox.append(el('span', { class: 'xsmall faint' }, '填入 URL 后这里会显示图标')); return; }
        previewBox.append(targetIcon(u, 26),
          el('span', { class: 'mono xsmall' }, u),
          el('span', { class: 'spacer' }),
          el('button', {
            class: 'btn primary sm',
            onclick: () => addTarget(),
          }, '添加'));
      };
      updatePreview();

      addBox.append(
        el('div', { class: 'form-row', style: { marginTop: '4px' } },
          el('label', { class: 'field' },
            el('span', { class: 'lab' }, '常用站点'), pickSel)),
        el('div', { class: 'form-row' },
          el('label', { class: 'field' }, el('span', { class: 'lab' }, '名称'), nameInp),
          el('label', { class: 'field' }, el('span', { class: 'lab' }, 'URL'), urlInp)),
        previewBox);
      body.append(addBox);

      async function addTarget() {
        const name = nameInp.value.trim() || '未命名目标';
        const url = urlInp.value.trim();
        if (!url) { toast('请填写 URL', 'warn'); return; }
        try {
          await api('/api/targets', { method: 'POST', body: { name, url } });
          toast('已添加，下一轮生效', 'ok');
          const fresh = await api('/api/targets');
          targets.length = 0; targets.push(...fresh.targets); redraw();
        } catch (e) { toast(e.message, 'err'); }
      }
    };

    redraw();
    return card('目标网站', el('div', {},
      el('div', { class: 'card-body', style: { paddingBottom: '10px' } },
        el('div', { class: 'xsmall faint', style: { marginBottom: '6px' } },
          '每个节点对每个启用的目标实测连通与延迟；列在节点池与主页')),
      body));
  }

  function sourcesCard(sources) {
    const body = el('div', { class: 'card-body' });
    const listBox = el('div', { class: 'set-scroll' });
    const redraw = () => {
      listBox.innerHTML = '';
      for (const s of sources) {
        listBox.append(el('div', { class: 'src-row' },
          el('label', { class: 'switch' },
            el('input', {
              type: 'checkbox', checked: !!s.enabled,
              onchange: async (e) => {
                await api(`/api/sources/${s.id}`, { method: 'PATCH', body: { enabled: e.target.checked ? 1 : 0 } });
                s.enabled = e.target.checked ? 1 : 0;
              },
            }), el('i')),
          el('div', { style: { flex: 1, minWidth: 0 } },
            el('div', { class: 'src-name' },
              el('span', { class: `badge ${s.kind === 'tg' ? 'b-blue' : 'b-gray'}` }, s.kind === 'tg' ? 'TG' : '订阅'),
              ' ', s.name),
            s.url ? el('div', { class: 'tgt-url' }, s.url) : null),
          el('span', { class: 'src-stat' },
            `上轮 ${s.last_count} 条 · `,
            s.fail_streak > 0
              ? el('span', { style: { color: 'var(--danger)' } }, `连败 ${s.fail_streak}`)
              : `连胜 ${s.ok_streak}`),
          el('button', {
            class: 'btn ghost sm danger',
            onclick: async () => {
              if (!(await confirmDlg('删除来源', `删除「${s.name}」？`, '删除'))) return;
              await api(`/api/sources/${s.id}`, { method: 'DELETE' });
              sources.splice(sources.indexOf(s), 1); redraw();
            },
          }, '删除')));
      }
      body.append(el('div', { class: 'form-row3', style: { paddingTop: '10px' } },
        kindSel = select([['tg', 'TG 频道'], ['feed', '订阅链接']], { value: 'tg', full: true }),
        valInp = el('input', { class: 'input mono', placeholder: '频道名 / URL' }),
        el('button', {
          class: 'btn primary',
          onclick: async () => {
            try {
              const kind = kindSel.getValue();
              await api('/api/sources', {
                method: 'POST',
                body: kind === 'tg' ? { kind, name: valInp.value } : { kind, name: valInp.value.split('//')[1] || valInp.value, url: valInp.value },
              });
              const fresh = await api('/api/sources');
              sources.length = 0; sources.push(...fresh.sources); redraw();
              valInp.value = '';
              toast('已添加来源', 'ok');
            } catch (e) { toast(e.message, 'err'); }
          },
        }, '添加')));
    };
    let kindSel, valInp;
    redraw();
    body.prepend(listBox);
    return card('采集来源', body);
  }

  function subsCard(subs) {
    const body = el('div', { class: 'card-body' });
    const meta = {
      realtime: ['实时订阅', '本轮全部连通节点'],
      vault: ['收藏订阅', '收藏库中当前连通节点'],
    };
    const formats = subs.formats || [];
    for (const s of subs.subs) {
      const [name, desc] = meta[s.kind] || [s.kind, ''];
      const f = s.filters || {};
      const draftF = { ...f };
      const urlBox = copyBox(`${location.origin}/sub/${s.token}`);

      // 二维码区：默认收起，点「扫码」展开。
      // 手机端没有剪贴板，扫码是唯一顺手的订阅方式。
      // 关键：二维码里必须放「局域网可达」的地址，放 127.0.0.1 手机扫了连不上。
      const qrBox = el('div', { class: 'sub-qr', style: { display: 'none' } });
      let qrLoaded = false;
      let curBase = '';       // 用户选定的访问地址

      const qrBtn = el('button', {
        class: 'btn sm',
        title: '生成二维码，手机扫一扫即可导入订阅',
        onclick: async () => {
          const visible = qrBox.style.display !== 'none';
          if (visible) { qrBox.style.display = 'none'; qrBtn.textContent = '扫码'; return; }
          qrBox.style.display = '';
          qrBtn.textContent = '收起';
          if (qrLoaded) return;

          qrBox.innerHTML = '';
          qrBox.append(el('div', { class: 'sub-qr-loading' }, '检测可用地址…'));

          // 先拿本机所有可访问地址
          const net = await api('/api/net/addrs').catch(() => null);
          qrBox.innerHTML = '';

          if (net && net.lan_enabled === false) {
            qrBox.append(el('div', { class: 'sub-qr-warn' },
              el('b', {}, '服务未开启局域网访问'),
              el('div', { class: 'xsmall', style: { marginTop: '4px' } },
                '当前只监听 127.0.0.1，手机无法访问。请用 APIHUB_HOST=0.0.0.0 重启服务。')));
            return;
          }

          const addrs = (net && net.addrs) || [];
          // 优先选当前浏览器地址里的那个 IP（说明它就是可达的）
          const here = location.hostname;
          const pick = addrs.find(a => a.ip === here) || addrs[0];

          if (!addrs.length) {
            qrBox.append(el('div', { class: 'sub-qr-warn' },
              el('b', {}, '没检测到局域网地址'),
              el('div', { class: 'xsmall', style: { marginTop: '4px' } },
                '请确认电脑已连接 WiFi 或网线')));
            return;
          }

          curBase = pick ? pick.url : location.origin;
          await renderQr(curBase);
        },
      }, '扫码');

      // 渲染指定地址对应的二维码
      async function renderQr(base) {
        qrBox.innerHTML = '';
        qrBox.append(el('div', { class: 'sub-qr-loading' }, '生成中…'));
        try {
          const r = await api(`/api/subs/${s.kind}/qr?scale=4&base=${encodeURIComponent(base)}`);
          if (!r.svg) throw new Error('二维码组件不可用');
          qrBox.innerHTML = '';

          // 地址切换：本机可能有多个网卡，选错了手机连不上
          const net = await api('/api/net/addrs').catch(() => null);
          const addrs = (net && net.addrs) || [];
          const sw = addrs.length > 1
            ? el('div', { class: 'sub-qr-switch' },
                ...addrs.map(a => el('button', {
                  class: 'qr-addr' + (base.startsWith(a.url) ? ' on' : ''),
                  onclick: () => { curBase = a.url; renderQr(a.url); },
                }, a.ip)))
            : null;

          qrBox.append(
            el('div', { class: 'sub-qr-img', html: r.svg }),
            el('div', { class: 'sub-qr-tip' },
              sw,
              el('div', { class: 'sub-qr-url mono xsmall' }, r.url),
              el('div', { class: 'xsmall faint', style: { marginTop: '5px' } },
                '手机连同一个 WiFi，用订阅客户端扫码导入')));
          qrLoaded = true;
        } catch (e) {
          qrBox.innerHTML = '';
          qrBox.append(el('div', { class: 'xsmall', style: { color: 'var(--danger)' } },
            '生成失败：' + e.message));
        }
      }   // 格式下拉：分组显示面向的客户端，避免用户不知道选哪个
      const fmtOpts = formats.map(fo => [
        fo.key,
        fo.key + '  ·  ' + (fo.clients || ''),
      ]);

      body.append(el('div', { class: 'sub2-block' },
        el('div', { class: 'sub2-head' },
          el('span', { class: 'sub2-name' }, name),
          el('span', { class: 'sub2-desc' }, desc),
          el('span', { class: 'spacer' }),
          qrBtn,
          el('button', {
            class: 'btn sm danger',
            onclick: async () => {
              if (!(await confirmDlg('重建 token', '旧链接立即失效，客户端需换新链接。确定？', '重建'))) return;
              const r = await api(`/api/subs/${s.kind}/retoken`, { method: 'POST' });
              urlBox.querySelector('code').textContent = `${location.origin}/sub/${r.token}`;
              qrLoaded = false;          // token 变了，旧二维码失效
              qrBox.style.display = 'none';
              qrBtn.textContent = '扫码';
              toast('已重建', 'warn');
            },
          }, '重建链接')),
        urlBox,
        qrBox,

        el('div', { class: 'form-row', style: { marginTop: '12px' } },
          field2(select(fmtOpts, {
            value: s.format || 'clash',
            full: true,
            onChange: (v) => { s.format = v; saveSub(s, draftF); },
          }), '输出格式'),

          field2(select([
            ['', '不限（实时 = 全部连通）'],
            ['all', '全部连通节点'],
            ['fav', '仅收藏节点'],
          ], {
            value: draftF.pool || '',
            full: true,
            onChange: (v) => { draftF.pool = v; },
          }), '节点范围')),

        el('div', { class: 'form-row' },
          field2(numInput(draftF, 'max_latency', '留空不限'), '延迟上限 ms'),
          field2(numInput(draftF, 'min_latency', '留空不限'), '延迟下限 ms')),

        el('div', { class: 'form-row' },
          field2(numInput(draftF, 'limit', '留空不限'), '最多节点数'),
          field2(select([
            ['', '不限制'],
            ['1', '仅收藏 + 锁定'],
          ], {
            value: draftF.only_fav ? '1' : '',
            full: true,
            onChange: (v) => { draftF.only_fav = !!v; },
          }), '仅收藏节点')),

        el('div', { class: 'form-row' },
          field2(textInput(draftF, 'countries', 'JP,SG,US'), '国家（逗号分隔）'),
          field2(textInput(draftF, 'types', 'vless,trojan'), '协议（逗号分隔）')),

        el('div', { class: 'form-row' },
          field2(textInput(draftF, 'include', '如 香港|HK'), '包含正则（节点名）'),
          field2(textInput(draftF, 'exclude', '如 过期|剩余'), '排除正则（节点名）')),

        el('div', { class: 'sub2-foot' },
          el('span', { class: 'xsmall faint' },
            '修改后点保存生效；客户端下拉订阅即可更新'),
          el('span', { class: 'spacer' }),
          el('button', { class: 'btn sm primary', onclick: () => saveSub(s, draftF, true) }, '保存设置'))));
    }
    return card('订阅分发', body);

    function saveSub(s, draftF, hint = false) {
      const clean = {};
      for (const [k, v] of Object.entries(draftF)) {
        if (v === '' || v == null) continue;
        if (k === 'max_latency' || k === 'min_latency' || k === 'limit') clean[k] = Number(v);
        else if (k === 'countries' || k === 'types') {
          const arr = String(v).split(',').map(x => x.trim()).filter(Boolean);
          if (arr.length) clean[k] = arr;
        } else clean[k] = v;
      }
      api(`/api/subs/${s.kind}`, { method: 'POST', body: { format: s.format, filters: clean } })
        .then(() => {
          if (hint) toast('订阅已更新', 'ok');
          if (settingsDirty) settingsDirty(false);
        })
        .catch(e => toast(e.message, 'err'));
    }

    function numInput(d, key, ph) {
      return el('input', {
        class: 'input mono', placeholder: ph, value: d[key] ?? '',
        oninput: (e) => { d[key] = e.target.value; if (settingsDirty) settingsDirty(true); },
      });
    }
    function textInput(d, key, ph) {
      const cur = d[key];
      const shown = Array.isArray(cur) ? cur.join(',') : (cur || '');
      return el('input', {
        class: 'input mono', placeholder: ph, value: shown,
        oninput: (e) => { d[key] = e.target.value; if (settingsDirty) settingsDirty(true); },
      });
    }
    function field2(input, lab) {
      return el('label', { class: 'field' }, el('span', { class: 'lab' }, lab), input);
    }
  }

  function card(title, body) {
    return el('div', { class: 'card anim-in' },
      el('div', { class: 'card-head' }, el('h3', {}, title)), body);
  }
  function row(...cells) { return el('div', { class: 'form-row' }, ...cells); }
  function row3(...cells) { return el('div', { class: 'form-row3' }, ...cells); }

  function saveBar(draft) {
    // 顶部吸顶保存条：滚到任何位置都能直接保存，不用回底部
    const state = el('span', { class: 'sv-state' }, '未修改');
    const btn = el('button', {
      class: 'btn primary', disabled: true,
      onclick: async () => {
        const clean = {};
        for (const [k, v] of Object.entries(draft)) {
          if (k.startsWith('__')) continue;
          if (v === '' || v == null) continue;
          clean[k] = v;
        }
        try {
          await api('/api/settings', { method: 'POST', body: clean });
          toast('设置已保存', 'ok');
          state.textContent = '已保存';
          state.className = 'sv-state saved';
          btn.disabled = true;
          markDirty.flag = false;
        } catch (err) { toast(err.message, 'err'); }
      },
    }, '保存设置');

    // 暴露给 field() 调用
    const api2 = (dirtyNow) => {
      if (!dirtyNow) return;
      state.textContent = '有未保存修改';
      state.className = 'sv-state dirty';
      btn.disabled = false;
    };
    api2.flag = false;
    settingsDirty = api2;

    // 把保存条实际高度同步为 CSS 变量，让左侧导航精确避开它
    const bar = el('div', { class: 'savebar' },
      el('div', { class: 'savebar-left' },
        el('span', { class: 'savebar-title' }, '参数设置'),
        state),
      el('span', { class: 'spacer' }),
      el('span', { class: 'savebar-hint' }, '目标 / 来源 / 订阅即时生效'),
      btn);

    requestAnimationFrame(() => {
      const h = bar.getBoundingClientRect().height || 63;
      const mb = parseFloat(getComputedStyle(bar).marginBottom) || 18;
      document.documentElement.style.setProperty('--savebar-offset', (h + mb + 6) + 'px');
    });
    return bar;
  }
}
