# -*- coding: utf-8 -*-
"""由 a-obsidian.html 的 DOM 骨架生成另外 4 个风格变体"""
import io, re

src = io.open('a-obsidian.html', encoding='utf-8').read()
m = re.search(r'<body[^>]*>(.*)</body>', src, re.S)
body = m.group(1)

FONT = """<link rel="preload" href="/assets/fonts/space-grotesk-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin>
<style>
@font-face{font-family:'Space Grotesk';src:url('/assets/fonts/space-grotesk-latin-wght-normal.woff2') format('woff2-variations');font-weight:300 700;font-display:swap}
@font-face{font-family:'Inter';src:url('/assets/fonts/inter-latin-wght-normal.woff2') format('woff2-variations');font-weight:100 900;font-display:swap}
@font-face{font-family:'JetBrains Mono';src:url('/assets/fonts/jetbrains-mono-latin-wght-normal.woff2') format('woff2-variations');font-weight:100 800;font-display:swap}
</style>
"""

def make(fname, css, title, foot, bodymap):
    b = body
    for old, new in bodymap:
        b = b.replace(old, new)
    html = ('<!DOCTYPE html>\n<html lang="zh-CN">\n<head>\n<meta charset="utf-8">\n'
            '<title>' + title + ' · subhub</title>\n' + FONT + '\n<style>' + css + '</style>\n</head>\n<body>\n' + b + '\n</body>\n</html>')
    html = html.replace('DEMO A · OBSIDIAN', foot).replace('Demo A · 曜石 · subhub', title + ' · subhub')
    io.open(fname, 'w', encoding='utf-8').write(html)
    print('written', fname, len(html))

CSS_B = ''':root{
  --rail:#FFFFFF;--rail-2:#F4F5FA;--bg:#F7F8FC;--card:#FFFFFF;
  --l0:rgba(28,39,76,.07);--l1:rgba(28,39,76,.13);--l2:rgba(28,39,76,.22);
  --t0:#141A2E;--t1:#3D4663;--t2:#6E7893;--t3:#9BA3B8;
  --blue:#3E5FDB;--blue-2:#2F4CC4;--teal:#0E7490;--green:#0E7B5C;--red:#D6455D;--amber:#B26205;
  --mono:'JetBrains Mono',monospace;--disp:'Space Grotesk','Inter',sans-serif;--body:'Inter','PingFang SC','Microsoft YaHei',sans-serif;
}
*{box-sizing:border-box;margin:0}
html,body{height:100%}
body{background:var(--bg);color:var(--t1);font-family:var(--body);font-size:13.5px;line-height:1.55;display:flex;overflow:hidden;-webkit-font-smoothing:antialiased}
.rail{width:232px;flex-shrink:0;background:var(--rail);border-right:1px solid var(--l0);display:flex;flex-direction:column;z-index:5}
.brand{display:flex;align-items:center;gap:10px;padding:18px 16px 14px;border-bottom:1px solid var(--l0)}
.brand .mk{width:30px;height:30px;border-radius:9px;background:var(--blue);display:grid;place-items:center;color:#fff;font-family:var(--disp);font-weight:700;font-size:14px}
.brand b{color:var(--t0);font-family:var(--disp);font-size:15px;display:block;line-height:1.1}
.brand i{font-style:normal;font-family:var(--mono);font-size:8px;letter-spacing:.2em;color:var(--t3);text-transform:uppercase}
.nav{flex:1;overflow-y:auto;padding:8px 12px 12px}
.ng{margin-top:14px}
.ng>b{display:block;font-family:var(--mono);font-size:8.5px;letter-spacing:.18em;color:var(--t3);text-transform:uppercase;padding:0 10px 6px}
.nav a{display:flex;align-items:center;gap:10px;height:36px;padding:0 12px;border-radius:9px;color:var(--t2);text-decoration:none;font-size:13px;font-weight:500;margin-bottom:2px;transition:all .15s}
.nav a svg{width:16px;height:16px;flex-shrink:0}
.nav a:hover{color:var(--t0);background:var(--rail-2)}
.nav a.on{color:#fff;background:var(--blue);box-shadow:0 6px 16px -6px rgba(62,95,219,.55)}
.nav a .bd{margin-left:auto;font-family:var(--mono);font-size:9px;color:var(--t3)}
.nav a.on .bd{color:rgba(255,255,255,.85)}
.rail-ft{padding:12px;border-top:1px solid var(--l0)}
.sched{display:flex;align-items:center;gap:9px;background:var(--rail-2);border:1px solid var(--l0);border-radius:9px;padding:8px 10px;margin-bottom:9px}
.sched .led{width:7px;height:7px;border-radius:50%;background:var(--green);animation:bl 2.4s infinite}
@keyframes bl{50%{opacity:.4}}
.sched b{display:block;font-size:10.5px;color:var(--t1);font-weight:500}
.sched span{display:block;font-family:var(--mono);font-size:8.5px;color:var(--t3)}
.runbtn{width:100%;height:36px;border:0;border-radius:9px;background:var(--blue);color:#fff;font-family:var(--body);font-size:13px;font-weight:600;cursor:pointer;transition:background .15s}
.runbtn:hover{background:var(--blue-2)}
.main{flex:1;display:flex;flex-direction:column;min-width:0}
.topbar{height:56px;flex-shrink:0;display:flex;align-items:center;gap:14px;padding:0 24px;background:#fff;border-bottom:1px solid var(--l0)}
.crumb{font-size:13px;color:var(--t0);font-weight:600}
.crumb small{color:var(--t3);font-weight:400;font-family:var(--mono);font-size:10px;margin-left:8px}
.search{flex:1;max-width:460px;height:32px;display:flex;align-items:center;gap:8px;background:var(--bg);border:1px solid var(--l0);border-radius:8px;padding:0 10px;color:var(--t3);font-size:12.5px}
.search kbd{margin-left:auto;font-family:var(--mono);font-size:9px;border:1px solid var(--l0);border-radius:4px;padding:1px 5px}
.tb-r{margin-left:auto;display:flex;align-items:center;gap:10px}
.live{display:flex;align-items:center;gap:7px;height:26px;padding:0 11px;border:1px solid var(--l0);border-radius:20px;font-family:var(--mono);font-size:9.5px;color:var(--t2);background:#fff}
.live i{width:6px;height:6px;border-radius:50%;background:var(--green)}
.clock{font-family:var(--mono);font-size:11px;color:var(--t3)}
.avatar{width:28px;height:28px;border-radius:50%;background:var(--blue);color:#fff;display:grid;place-items:center;font-size:11px;font-weight:600}
.view{flex:1;overflow-y:auto;padding:22px 26px 30px}
.foot{flex-shrink:0;height:32px;display:flex;align-items:center;gap:12px;padding:0 24px;border-top:1px solid var(--l0);font-family:var(--mono);font-size:9px;color:var(--t3);background:#fff}
.foot .sp{flex:1}
.ph{display:flex;align-items:flex-end;justify-content:space-between;margin-bottom:18px}
.ph h1{font-family:var(--disp);font-size:24px;font-weight:600;letter-spacing:-.02em;color:var(--t0)}
.ph h1 small{font-family:var(--mono);font-size:10.5px;font-weight:400;color:var(--t3);margin-left:10px}
.ph .acts{display:flex;gap:8px}
.btn{height:30px;padding:0 13px;border-radius:8px;border:1px solid var(--l1);background:#fff;color:var(--t1);font-size:12px;cursor:pointer}
.btn.pr{background:var(--blue);border-color:var(--blue);color:#fff}
.card{background:var(--card);border:1px solid var(--l0);border-radius:10px}
.ch{display:flex;align-items:center;justify-content:space-between;padding:12px 16px;border-bottom:1px solid var(--l0)}
.ch b{font-size:12.5px;color:var(--t0);font-weight:600}
.ch span{font-family:var(--mono);font-size:9px;color:var(--t3)}
.bd{padding:16px}
.g12{display:grid;grid-template-columns:repeat(12,1fr);gap:14px}
.kpis{display:grid;grid-template-columns:repeat(5,1fr);gap:14px;margin-bottom:14px}
.kpi{padding:15px 17px;position:relative;overflow:hidden}
.kpi::after{content:'';position:absolute;left:0;top:0;bottom:0;width:3px;background:var(--blue)}
.kpi:nth-child(2)::after{background:var(--green)}
.kpi:nth-child(3)::after{background:var(--teal)}
.kpi:nth-child(4)::after{background:var(--amber)}
.kpi:nth-child(5)::after{background:var(--red)}
.kpi .k{font-family:var(--mono);font-size:8.5px;letter-spacing:.18em;color:var(--t3);text-transform:uppercase;display:flex;justify-content:space-between}
.kpi .v{font-family:var(--disp);font-size:32px;font-weight:600;color:var(--t0);margin:9px 0 4px;line-height:1;letter-spacing:-.03em}
.kpi .v small{font-size:12px;font-weight:400;color:var(--t3)}
.kpi .f{font-size:11px;color:var(--t3)}
.kpi .f em{font-style:normal;font-family:var(--mono);font-weight:600}
.up{color:var(--green)}.dn{color:var(--red)}
.health{display:flex;flex-direction:column;align-items:center;padding:6px 0 2px}
.ring{width:172px;height:172px;position:relative}
.ring svg{transform:rotate(-90deg)}
.ring .mid{position:absolute;inset:0;display:grid;place-items:center;text-align:center}
.ring .mid b{font-family:var(--disp);font-size:44px;font-weight:600;color:var(--t0);line-height:1;display:block;letter-spacing:-.05em}
.ring .mid i{font-style:normal;font-family:var(--mono);font-size:8px;letter-spacing:.26em;color:var(--t3);display:block;margin-top:6px}
.hrow{display:flex;gap:8px;width:100%;margin-top:14px}
.hb{flex:1;text-align:center;background:var(--bg);border-radius:9px;padding:7px 4px}
.hb b{font-family:var(--disp);font-size:15px;color:var(--t1);display:block}
.hb span{font-family:var(--mono);font-size:7.5px;color:var(--t3)}
svg text{font-family:var(--mono);font-size:8.5px;fill:var(--t3)}
.legend{display:flex;gap:14px;font-size:10.5px;color:var(--t3);margin-top:10px}
.legend i{width:8px;height:8px;border-radius:2px;display:inline-block;margin-right:5px;vertical-align:-1px}
@keyframes draw{to{stroke-dashoffset:0}}
.ln{stroke-dasharray:1400;stroke-dashoffset:1400;animation:draw 1.5s .2s ease-out forwards}
.fn{display:flex;flex-direction:column;gap:10px}
.fnr{display:grid;grid-template-columns:64px 1fr 58px;align-items:center;gap:12px}
.fnr .k{font-family:var(--mono);font-size:9px;color:var(--t2)}
.fnr .t{height:24px;background:var(--bg);border-radius:4px;overflow:hidden}
.fnr .t i{display:block;height:100%;border-radius:4px}
.fnr .v{font-family:var(--mono);font-size:12px;color:var(--t1);text-align:right}
.fnr.hl .v{color:var(--blue);font-weight:600}
table{width:100%;border-collapse:collapse;font-size:12.5px}
th{font-family:var(--mono);font-size:8.5px;letter-spacing:.14em;text-transform:uppercase;color:var(--t3);text-align:left;padding:9px 14px;border-bottom:1px solid var(--l1);font-weight:500;white-space:nowrap}
th.r,td.r{text-align:right}
td{padding:10px 14px;border-bottom:1px solid var(--l0);color:var(--t1);white-space:nowrap;vertical-align:middle}
tbody tr:hover{box-shadow:inset 3px 0 0 var(--blue)}
tbody tr:hover td{background:#FBFCFE}
tbody tr:last-child td{border-bottom:0}
.nm b{color:var(--t0);font-weight:600;display:block;font-size:12.5px}
.nm span{font-family:var(--mono);font-size:9px;color:var(--t3);display:block;margin-top:1px}
.mono{font-family:var(--mono);font-size:11.5px;font-variant-numeric:tabular-nums}
.grade{display:inline-grid;place-items:center;width:24px;height:24px;border-radius:6px;font-family:var(--disp);font-weight:700;font-size:12px}
.grade.S{background:var(--blue);color:#fff}.grade.A{background:rgba(62,95,219,.1);color:var(--blue)}
.grade.B{background:rgba(14,116,144,.09);color:var(--teal)}.grade.C{background:rgba(178,98,5,.08);color:var(--amber)}
.grade.D{background:rgba(28,39,76,.05);color:var(--t3)}
.unl{display:inline-flex;gap:2px}
.unl i{width:14px;height:14px;border-radius:4px;font-family:var(--mono);font-size:7px;font-weight:700;display:grid;place-items:center;font-style:normal}
.unl i.on{background:var(--blue);color:#fff}.unl i.off{border:1px solid var(--l1);color:var(--t3)}
.pill{font-family:var(--mono);font-size:9px;padding:2px 8px;border-radius:5px}
.pill.ok{background:rgba(14,123,92,.08);color:var(--green)}
.pill.dead{background:rgba(214,69,93,.07);color:var(--red)}
.bar{width:38px;height:3px;border-radius:2px;background:#E9EBF2;display:inline-block;vertical-align:middle;margin-right:8px;position:relative}
.bar i{position:absolute;inset:0;background:var(--blue);border-radius:2px}
.src{display:flex;flex-direction:column}
.sr{display:grid;grid-template-columns:1fr 90px 62px;gap:10px;align-items:center;padding:8px 0;border-bottom:1px solid var(--l0);font-size:12px}
.sr:last-child{border-bottom:0}
.sr .n{color:var(--t1);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sr .n small{font-family:var(--mono);font-size:8.5px;color:var(--t3);margin-left:6px}
.sr .t{height:4px;border-radius:2px;background:var(--bg)}
.sr .t i{display:block;height:100%;background:var(--blue);border-radius:2px}
.sr .t i.warn{background:var(--amber)}.sr .t i.bad{background:var(--red)}
.sr .v{font-family:var(--mono);font-size:10px;color:var(--t3);text-align:right}
.alerts{display:flex;flex-direction:column;gap:10px}
.al{display:flex;gap:11px;padding:11px 13px;border-radius:10px;background:#F6F7FE;border:1px solid rgba(62,95,219,.14)}
.al .ic{width:26px;height:26px;border-radius:8px;display:grid;place-items:center;flex-shrink:0;background:rgba(62,95,219,.1);color:var(--blue)}
.al b{display:block;font-size:12px;color:var(--t0);font-weight:600}
.al p{font-size:11px;color:var(--t2);margin-top:2px}
.al span{font-family:var(--mono);font-size:9px;color:var(--t3)}
.dist{display:flex;flex-direction:column;gap:8px}
.dr{display:grid;grid-template-columns:56px 1fr 40px;align-items:center;gap:10px;font-size:11.5px}
.dr .k{font-family:var(--mono);font-size:10.5px;color:var(--t2)}
.dr .t{height:6px;border-radius:3px;background:var(--bg);overflow:hidden}
.dr .t i{display:block;height:100%;background:var(--blue);border-radius:3px}
.dr .v{font-family:var(--mono);font-size:10px;color:var(--t3);text-align:right}
.fbar{display:flex;gap:8px;align-items:center;margin-bottom:14px;flex-wrap:wrap}
.seg{display:inline-flex;background:#fff;border:1px solid var(--l1);border-radius:8px;padding:2px}
.seg a{padding:5px 13px;border-radius:6px;font-size:12px;color:var(--t2);text-decoration:none}
.seg a.on{background:var(--blue);color:#fff}
.finput{height:30px;width:220px;border:1px solid var(--l1);border-radius:8px;background:#fff;padding:0 11px;font-size:12px;color:var(--t0);font-family:var(--body)}
select.finput{width:auto;padding-right:26px;appearance:none;background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%236E7893' stroke-width='2'%3E%3Cpath d='M6 9l6 6 6-6'/%3E%3C/svg%3E");background-repeat:no-repeat;background-position:right 8px center}
.page[hidden]{display:none}
@keyframes in{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
.page{animation:in .4s cubic-bezier(.22,1,.36,1)}
@media (max-width:1500px){.kpis{grid-template-columns:repeat(3,1fr)}}'''

def sub_all(s, pairs):
    for old, new in pairs:
        s = s.replace(old, new)
    return s

# ---------- C · 松烟 ----------
CSS_C = sub_all(CSS_B, [
    ('--rail:#FFFFFF;--rail-2:#F4F5FA;--bg:#F7F8FC;--card:#FFFFFF;',
     '--rail:#152A20;--rail-2:#1C3428;--bg:#F7F6F1;--card:#FFFFFF;'),
    ('--t0:#141A2E;--t1:#3D4663;--t2:#6E7893;--t3:#9BA3B8;',
     '--t0:#1C2420;--t1:#42503F;--t2:#6E7A66;--t3:#98A28F;'),
    ('--blue:#3E5FDB;--blue-2:#2F4CC4;', '--blue:#147A54;--blue-2:#0F6143;'),
    ('--l0:rgba(28,39,76,.07);--l1:rgba(28,39,76,.13);--l2:rgba(28,39,76,.22);',
     '--l0:rgba(40,52,38,.08);--l1:rgba(40,52,38,.14);--l2:rgba(40,52,38,.22);'),
    ('.rail{width:232px;flex-shrink:0;background:var(--rail);border-right:1px solid var(--l0);',
     '.rail{width:232px;flex-shrink:0;background:linear-gradient(180deg,#16291F,#122319);border-right:1px solid rgba(255,255,255,.05);'),
    ('.brand{display:flex;align-items:center;gap:10px;padding:18px 16px 14px;border-bottom:1px solid var(--l0)}',
     '.brand{display:flex;align-items:center;gap:10px;padding:18px 16px 14px;border-bottom:1px solid rgba(255,255,255,.07)}'),
    ('.brand b{color:var(--t0);', '.brand b{color:#EAF2EA;'),
    ('.brand i{font-style:normal;', '.brand i{font-style:normal;color:#6B8172;'),
    ('.nav a{display:flex;align-items:center;gap:10px;height:36px;padding:0 12px;border-radius:9px;color:var(--t2);',
     '.nav a{display:flex;align-items:center;gap:10px;height:36px;padding:0 12px;border-radius:9px;color:#A9BFA9;'),
    ('.nav a:hover{color:var(--t0);background:var(--rail-2)}',
     '.nav a:hover{color:#EAF2EA;background:rgba(255,255,255,.05)}'),
    ('.nav a.on{color:#fff;background:var(--blue);box-shadow:0 6px 16px -6px rgba(62,95,219,.55)}',
     '.nav a.on{color:#fff;background:linear-gradient(90deg,rgba(20,122,84,.92),rgba(20,122,84,.6));box-shadow:0 6px 16px -6px rgba(20,122,84,.6)}'),
    ('.nav a .bd{margin-left:auto;font-family:var(--mono);font-size:9px;color:var(--t3)}',
     '.nav a .bd{margin-left:auto;font-family:var(--mono);font-size:9px;color:#6B8172}'),
    ('.ng>b{display:block;font-family:var(--mono);font-size:8.5px;letter-spacing:.18em;color:var(--t3);',
     '.ng>b{display:block;font-family:var(--mono);font-size:8.5px;letter-spacing:.18em;color:#5E7562;'),
    ('.rail-ft{padding:12px;border-top:1px solid var(--l0)}',
     '.rail-ft{padding:12px;border-top:1px solid rgba(255,255,255,.07)}'),
    ('.sched{display:flex;align-items:center;gap:9px;background:var(--rail-2);border:1px solid var(--l0);',
     '.sched{display:flex;align-items:center;gap:9px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.08);'),
    ('.sched b{display:block;font-size:10.5px;color:var(--t1);font-weight:500}',
     '.sched b{display:block;font-size:10.5px;color:#CFE0CF;font-weight:500}'),
    ('.sched span{display:block;font-family:var(--mono);font-size:8.5px;color:var(--t3)}',
     '.sched span{display:block;font-family:var(--mono);font-size:8.5px;color:#6B8172}'),
    ('.card{background:var(--card);border:1px solid var(--l0);border-radius:10px}',
     '.card{background:var(--card);border:1px solid var(--l0);border-radius:14px;box-shadow:0 1px 3px rgba(40,52,38,.05)}'),
    ('.hb{flex:1;text-align:center;background:var(--bg);border-radius:9px;padding:7px 4px}',
     '.hb{flex:1;text-align:center;background:#F3F2EA;border-radius:9px;padding:7px 4px}'),
    ('.search{flex:1;max-width:460px;height:32px;display:flex;align-items:center;gap:8px;background:var(--bg);',
     '.search{flex:1;max-width:460px;height:32px;display:flex;align-items:center;gap:8px;background:#fff;'),
])

# ---------- D · 曙光 ----------
CSS_D = sub_all(CSS_C, [
    ('--rail:#152A20;--rail-2:#1C3428;--bg:#F7F6F1;--card:#FFFFFF;',
     '--rail:rgba(255,255,255,.78);--rail-2:rgba(255,255,255,.92);--bg:#F4F8FB;--card:rgba(255,255,255,.78);'),
    ('--t0:#1C2420;--t1:#42503F;--t2:#6E7A66;--t3:#98A28F;',
     '--t0:#15202E;--t1:#3E4C60;--t2:#6C7A8E;--t3:#93A1B3;'),
    ('--blue:#147A54;--blue-2:#0F6143;', '--blue:#0D9488;--blue-2:#0B7C72;'),
    ('--l0:rgba(40,52,38,.08);--l1:rgba(40,52,38,.14);--l2:rgba(40,52,38,.22);',
     '--l0:rgba(21,32,46,.07);--l1:rgba(21,32,46,.12);--l2:rgba(21,32,46,.2);'),
    ('body{background:var(--bg);color:var(--t1);font-family:var(--body);font-size:13.5px;line-height:1.55;display:flex;overflow:hidden;-webkit-font-smoothing:antialiased}',
     'body{color:#3D4A5C;font-family:var(--body);font-size:13.5px;line-height:1.55;display:flex;overflow:hidden;-webkit-font-smoothing:antialiased;background:radial-gradient(1000px 560px at 88% -12%, rgba(59,130,246,.16), transparent 60%),radial-gradient(900px 560px at -8% 22%, rgba(16,185,129,.15), transparent 60%),radial-gradient(800px 520px at 46% 112%, rgba(139,92,246,.12), transparent 62%),linear-gradient(180deg,#FBFDFF,#F3F7FC)}'),
    ('.rail{width:232px;flex-shrink:0;background:linear-gradient(180deg,#16291F,#122319);border-right:1px solid rgba(255,255,255,.05);',
     '.rail{width:232px;flex-shrink:0;background:var(--rail);backdrop-filter:blur(20px) saturate(1.5);border-right:1px solid rgba(255,255,255,.65);'),
    ('.brand{display:flex;align-items:center;gap:10px;padding:18px 16px 14px;border-bottom:1px solid rgba(255,255,255,.07)}',
     '.brand{display:flex;align-items:center;gap:10px;padding:18px 16px 14px;border-bottom:1px solid rgba(21,32,46,.06)}'),
    ('.brand b{color:#EAF2EA;', '.brand b{color:#15202E;'),
    ('.brand i{font-style:normal;color:#6B8172;', '.brand i{font-style:normal;color:#8B99AB;'),
    ('.nav a{display:flex;align-items:center;gap:10px;height:36px;padding:0 12px;border-radius:9px;color:#A9BFA9;',
     '.nav a{display:flex;align-items:center;gap:10px;height:36px;padding:0 12px;border-radius:11px;color:#5B6B7E;font-weight:500;'),
    ('.nav a:hover{color:#EAF2EA;background:rgba(255,255,255,.05)}',
     '.nav a:hover{color:#15202E;background:rgba(255,255,255,.75)}'),
    ('.nav a.on{color:#fff;background:linear-gradient(90deg,rgba(20,122,84,.92),rgba(20,122,84,.6));box-shadow:0 6px 16px -6px rgba(20,122,84,.6)}',
     '.nav a.on{color:#fff;background:linear-gradient(135deg,#0D9488,#2563EB);box-shadow:0 8px 20px -8px rgba(13,148,136,.65)}'),
    ('.nav a .bd{margin-left:auto;font-family:var(--mono);font-size:9px;color:#6B8172}',
     '.nav a .bd{margin-left:auto;font-family:var(--mono);font-size:9px;color:#93A1B3}'),
    ('.ng>b{display:block;font-family:var(--mono);font-size:8.5px;letter-spacing:.18em;color:#5E7562;',
     '.ng>b{display:block;font-family:var(--mono);font-size:8.5px;letter-spacing:.18em;color:#8B99AB;'),
    ('.rail-ft{padding:12px;border-top:1px solid rgba(255,255,255,.07)}',
     '.rail-ft{padding:12px;border-top:1px solid rgba(21,32,46,.06)}'),
    ('.sched{display:flex;align-items:center;gap:9px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.08);',
     '.sched{display:flex;align-items:center;gap:9px;background:rgba(255,255,255,.6);border:1px solid rgba(255,255,255,.8);'),
    ('.sched b{display:block;font-size:10.5px;color:#CFE0CF;font-weight:500}',
     '.sched b{display:block;font-size:10.5px;color:#3E4C60;font-weight:500}'),
    ('.sched span{display:block;font-family:var(--mono);font-size:8.5px;color:#6B8172}',
     '.sched span{display:block;font-family:var(--mono);font-size:8.5px;color:#8B99AB}'),
    ('.card{background:var(--card);border:1px solid var(--l0);border-radius:14px;box-shadow:0 1px 3px rgba(40,52,38,.05)}',
     '.card{background:var(--card);backdrop-filter:blur(18px) saturate(1.4);border:1px solid rgba(255,255,255,.7);border-radius:18px;box-shadow:0 18px 44px -24px rgba(21,32,46,.28), inset 0 1px 0 rgba(255,255,255,.85)}'),
    ('.kpi{padding:15px 17px;position:relative;overflow:hidden}',
     '.kpi{padding:16px 18px;position:relative;overflow:hidden;border-radius:16px}'),
    ('.kpi::after{content:\'\';position:absolute;left:0;top:0;bottom:0;width:3px;background:var(--blue)}', ''),
    ('.kpi:nth-child(2)::after{background:var(--green)}\n.kpi:nth-child(3)::after{background:var(--teal)}\n.kpi:nth-child(4)::after{background:var(--amber)}\n.kpi:nth-child(5)::after{background:var(--red)}',
     '.kpi:nth-child(1){box-shadow:0 18px 44px -26px rgba(13,148,136,.55), inset 0 1px 0 rgba(255,255,255,.85)}\n'
     '.kpi:nth-child(2){box-shadow:0 18px 44px -26px rgba(59,130,246,.5), inset 0 1px 0 rgba(255,255,255,.85)}\n'
     '.kpi:nth-child(3){box-shadow:0 18px 44px -26px rgba(139,92,246,.45), inset 0 1px 0 rgba(255,255,255,.85)}\n'
     '.kpi:nth-child(4){box-shadow:0 18px 44px -26px rgba(234,140,60,.45), inset 0 1px 0 rgba(255,255,255,.85)}\n'
     '.kpi:nth-child(5){box-shadow:0 18px 44px -26px rgba(214,69,93,.4), inset 0 1px 0 rgba(255,255,255,.85)}'),
    ('.hb{flex:1;text-align:center;background:#F3F2EA;border-radius:9px;padding:7px 4px}',
     '.hb{flex:1;text-align:center;background:rgba(255,255,255,.7);border:1px solid rgba(255,255,255,.8);border-radius:11px;padding:7px 4px}'),
    ('.topbar{height:56px;flex-shrink:0;display:flex;align-items:center;gap:14px;padding:0 24px;background:#fff;border-bottom:1px solid var(--l0)}',
     '.topbar{height:56px;flex-shrink:0;display:flex;align-items:center;gap:14px;padding:0 24px;background:rgba(255,255,255,.7);backdrop-filter:blur(16px);border-bottom:1px solid rgba(21,32,46,.06)}'),
    ('.search{flex:1;max-width:460px;height:32px;display:flex;align-items:center;gap:8px;background:#fff;',
     '.search{flex:1;max-width:460px;height:32px;display:flex;align-items:center;gap:8px;background:rgba(255,255,255,.8);'),
    ('.runbtn{width:100%;height:36px;border:0;border-radius:9px;background:var(--blue);',
     '.runbtn{width:100%;height:36px;border:0;border-radius:11px;background:linear-gradient(135deg,#0D9488,#2563EB);box-shadow:0 8px 20px -8px rgba(13,148,136,.65);'),
    ('.avatar{width:28px;height:28px;border-radius:50%;background:var(--blue);',
     '.avatar{width:28px;height:28px;border-radius:10px;background:linear-gradient(135deg,#0D9488,#2563EB);'),
])

# ---------- E · 熔金 ----------
CSS_E = sub_all(CSS_B, [
    ('--rail:#FFFFFF;--rail-2:#F4F5FA;--bg:#F7F8FC;--card:#FFFFFF;',
     '--rail:#211A12;--rail-2:#2A2118;--bg:#F6F1E7;--card:#FFFDF8;'),
    ('--t0:#141A2E;--t1:#3D4663;--t2:#6E7893;--t3:#9BA3B8;',
     '--t0:#241C11;--t1:#4E4433;--t2:#7C7061;--t3:#A2957F;'),
    ('--blue:#3E5FDB;--blue-2:#2F4CC4;', '--blue:#A87B2E;--blue-2:#8F6620;'),
    ('--teal:#0E7490;', '--teal:#7C6A46;'),
    ('--green:#0E7B5C;', '--green:#5D7350;'),
    ('--red:#D6455D;', '--red:#93374B;'),
    ('--amber:#B26205;', '--amber:#A87B2E;'),
    ('--l0:rgba(28,39,76,.07);--l1:rgba(28,39,76,.13);--l2:rgba(28,39,76,.22);',
     '--l0:rgba(60,45,25,.1);--l1:rgba(60,45,25,.16);--l2:rgba(60,45,25,.26);'),
    ('.rail{width:232px;flex-shrink:0;background:var(--rail);border-right:1px solid var(--l0);',
     '.rail{width:232px;flex-shrink:0;background:linear-gradient(180deg,#241C12,#1B150D);border-right:1px solid rgba(255,255,255,.05);'),
    ('.brand{display:flex;align-items:center;gap:10px;padding:18px 16px 14px;border-bottom:1px solid var(--l0)}',
     '.brand{display:flex;align-items:center;gap:10px;padding:18px 16px 14px;border-bottom:1px solid rgba(255,255,255,.07)}'),
    ('.brand .mk{width:30px;height:30px;border-radius:9px;background:var(--blue);',
     '.brand .mk{width:30px;height:30px;border-radius:9px;background:linear-gradient(135deg,#C79A4B,#8F6620);'),
    ('.brand b{color:var(--t0);', '.brand b{color:#F3EBDD;'),
    ('.brand i{font-style:normal;', '.brand i{font-style:normal;color:#8A7A5F;'),
    ('.nav a{display:flex;align-items:center;gap:10px;height:36px;padding:0 12px;border-radius:9px;color:var(--t2);',
     '.nav a{display:flex;align-items:center;gap:10px;height:36px;padding:0 12px;border-radius:7px;color:#B9AA8C;'),
    ('.nav a:hover{color:var(--t0);background:var(--rail-2)}',
     '.nav a:hover{color:#F3EBDD;background:rgba(255,255,255,.05)}'),
    ('.nav a.on{color:#fff;background:var(--blue);box-shadow:0 6px 16px -6px rgba(62,95,219,.55)}',
     '.nav a.on{color:#F3EBDD;background:rgba(168,123,46,.16);box-shadow:inset 2px 0 0 var(--blue)}'),
    ('.nav a .bd{margin-left:auto;font-family:var(--mono);font-size:9px;color:var(--t3)}',
     '.nav a .bd{margin-left:auto;font-family:var(--mono);font-size:9px;color:#8A7A5F}'),
    ('.ng>b{display:block;font-family:var(--mono);font-size:8.5px;letter-spacing:.18em;color:var(--t3);',
     '.ng>b{display:block;font-family:var(--mono);font-size:8.5px;letter-spacing:.18em;color:#7A6B50;'),
    ('.rail-ft{padding:12px;border-top:1px solid var(--l0)}',
     '.rail-ft{padding:12px;border-top:1px solid rgba(255,255,255,.07)}'),
    ('.sched{display:flex;align-items:center;gap:9px;background:var(--rail-2);border:1px solid var(--l0);',
     '.sched{display:flex;align-items:center;gap:9px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.07);'),
    ('.sched .led{width:7px;height:7px;border-radius:50%;background:var(--green);',
     '.sched .led{width:7px;height:7px;border-radius:50%;background:#9BB868;'),
    ('.sched b{display:block;font-size:10.5px;color:var(--t1);font-weight:500}',
     '.sched b{display:block;font-size:10.5px;color:#E4D7BC;font-weight:500}'),
    ('.sched span{display:block;font-family:var(--mono);font-size:8.5px;color:var(--t3)}',
     '.sched span{display:block;font-family:var(--mono);font-size:8.5px;color:#8A7A5F}'),
    ('.card{background:var(--card);border:1px solid var(--l0);border-radius:10px}',
     '.card{background:var(--card);border:1px solid var(--l0);border-radius:8px;box-shadow:0 1px 0 rgba(60,45,25,.04)}'),
    ('.topbar{height:56px;flex-shrink:0;display:flex;align-items:center;gap:14px;padding:0 24px;background:#fff;',
     '.topbar{height:56px;flex-shrink:0;display:flex;align-items:center;gap:14px;padding:0 24px;background:var(--card);'),
    ('.ch b{font-size:12.5px;color:var(--t0);font-weight:600}',
     ".ch b{font-size:12.5px;color:var(--t0);font-weight:600}\n.ch b::before{content:'\\25B8  ';color:var(--blue)}"),
    ('.kpi .k{font-family:var(--mono);font-size:8.5px;letter-spacing:.18em;color:var(--t3);text-transform:uppercase;display:flex;justify-content:space-between}',
     '.kpi .k{font-family:var(--mono);font-size:8.5px;letter-spacing:.18em;color:var(--t3);text-transform:uppercase;display:flex;justify-content:space-between}\n.kpi .k span:last-child{border:1px solid var(--l1);padding:1px 6px;border-radius:4px}'),
    ('.search{flex:1;max-width:460px;height:32px;display:flex;align-items:center;gap:8px;background:var(--bg);',
     '.search{flex:1;max-width:460px;height:32px;display:flex;align-items:center;gap:8px;background:#fff;'),
    ('.live{display:flex;align-items:center;gap:7px;height:26px;padding:0 11px;border:1px solid var(--l0);border-radius:20px;',
     '.live{display:flex;align-items:center;gap:7px;height:26px;padding:0 11px;border:1px solid var(--l1);border-radius:6px;'),
    ('.avatar{width:28px;height:28px;border-radius:50%;', '.avatar{width:28px;height:28px;border-radius:7px;'),
    ('.runbtn{width:100%;height:36px;border:0;border-radius:9px;background:var(--blue);',
     '.runbtn{width:100%;height:36px;border:0;border-radius:7px;background:linear-gradient(135deg,#B08236,#8F6620);'),
])

make('b-cobalt.html', CSS_B, 'Demo B · 青花', 'DEMO B · COBALT CONSOLE', [
    ('#2563EB', '#3E5FDB'),
    ('#3B82F6,#2563EB', '#5B78F0,#3E5FDB'),
    ('#1D4ED8', '#2F4CC4'),
])
make('c-pine.html', CSS_C, 'Demo C · 松烟', 'DEMO C · PINE OPERATIONS', [
    ('#2563EB', '#147A54'),
    ('#3B82F6,#2563EB', '#2E9F72,#147A54'),
    ('#1D4ED8', '#0F6143'),
    ('#C7CDD8', '#D9D5C7'),
    ('#7C93C9', '#A3BFA0'),
    ('#4E7BD8', '#6FA97E'),
    ('rgba(37,99,235,.22)', 'rgba(20,122,84,.22)'),
    ('rgba(37,99,235,.06)', 'rgba(20,122,84,.06)'),
    ('rgba(37,99,235,.3)', 'rgba(20,122,84,.3)'),
    ('rgba(37,99,235,.7)', 'rgba(20,122,84,.7)'),
    ('rgba(37,99,235,.35)', 'rgba(20,122,84,.4)'),
])
make('d-aurora.html', CSS_D, 'Demo D · 曙光', 'DEMO D · AURORA GLASS', [
    ('#2563EB', '#0D9488'),
    ('#3B82F6,#2563EB', '#0D9488,#2563EB'),
    ('#1D4ED8', '#0B7C72'),
    ('rgba(37,99,235,.22)', 'rgba(13,148,136,.22)'),
    ('rgba(37,99,235,.06)', 'rgba(13,148,136,.06)'),
    ('rgba(37,99,235,.3)', 'rgba(13,148,136,.3)'),
    ('rgba(37,99,235,.7)', 'rgba(13,148,136,.7)'),
    ('rgba(37,99,235,.35)', 'rgba(13,148,136,.4)'),
])
make('e-brass.html', CSS_E, 'Demo E · 熔金', 'DEMO E · BRASS TERMINAL', [
    ('#2563EB', '#A87B2E'),
    ('#3B82F6,#2563EB', '#C79A4B,#A87B2E'),
    ('#1D4ED8', '#8F6620'),
    ('rgba(37,99,235,.22)', 'rgba(168,123,46,.22)'),
    ('rgba(37,99,235,.06)', 'rgba(168,123,46,.06)'),
    ('rgba(37,99,235,.3)', 'rgba(168,123,46,.3)'),
    ('rgba(37,99,235,.7)', 'rgba(168,123,46,.7)'),
    ('rgba(37,99,235,.35)', 'rgba(168,123,46,.4)'),
    ('#C7CDD8', '#D8CFBB'),
    ('#7C93C9', '#BCA878'),
    ('#4E7BD8', '#A98F55'),
])
