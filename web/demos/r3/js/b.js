/* DEMO B · 战情室 —— 仪表优先，雷达 + 环形表盘 */
(function () {
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var N = window.SH.nodes, F = window.SH.funnel, G = window.GR;
  var K = window.SH.kpi;
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]; }); };
  var pad = function (n) { return String(n).padStart(2, "0"); };

  function ring(pct, color, label, val) {
    var r = 38, c = 2 * Math.PI * r, off = c * (1 - pct);
    return '<div class="ring"><svg width="92" height="92">'
      + '<circle cx="46" cy="46" r="' + r + '" fill="none" stroke="rgba(255,255,255,.06)" stroke-width="5"/>'
      + '<circle cx="46" cy="46" r="' + r + '" fill="none" stroke="' + color + '" stroke-width="5"'
      + ' stroke-linecap="round" stroke-dasharray="' + c.toFixed(1) + '" stroke-dashoffset="' + off.toFixed(1) + '"'
      + ' style="filter:drop-shadow(0 0 6px ' + color + '80)"/></svg>'
      + '<div class="cv"><b>' + val + "</b><span>" + label + "</span></div></div>";
  }

  function radar() {
    var blips = [[78, 62], [140, 92], [96, 148], [160, 40], [58, 116], [124, 170], [172, 120], [40, 74]];
    var dots = blips.map(function (b, i) {
      var col = i < 3 ? "#22D3A6" : (i < 6 ? "#38BDF8" : "#F5A623");
      return '<circle class="blip" cx="' + b[0] + '" cy="' + b[1] + '" r="2.6" fill="' + col + '" style="animation-delay:' + (i * 0.45).toFixed(2) + 's"/>';
    }).join("");
    return '<div class="radar-wrap"><div class="radar">'
      + '<svg viewBox="0 0 230 230">'
      + '<circle cx="115" cy="115" r="104" fill="none" stroke="#182230"/>'
      + '<circle cx="115" cy="115" r="78" fill="none" stroke="#182230"/>'
      + '<circle cx="115" cy="115" r="52" fill="none" stroke="#182230"/>'
      + '<circle cx="115" cy="115" r="26" fill="none" stroke="#182230"/>'
      + '<line x1="11" y1="115" x2="219" y2="115" stroke="#182230"/>'
      + '<line x1="115" y1="11" x2="115" y2="219" stroke="#182230"/>'
      + '<g class="sweep"><path d="M115 115 L115 11 A104 104 0 0 1 187 43 Z" fill="url(#sg)"/></g>'
      + '<defs><linearGradient id="sg" x1="0" y1="0" x2="1" y2="1">'
      + '<stop offset="0" stop-color="#22D3A6" stop-opacity=".42"/>'
      + '<stop offset="1" stop-color="#22D3A6" stop-opacity="0"/></linearGradient></defs>'
      + dots
      + '<circle cx="115" cy="115" r="3" fill="#22D3A6"/>'
      + "</svg></div>"
      + '<div class="radar-meta">'
      + "SCAN <b>4.0s</b><br>CONTACT <b>" + N.length + "</b><br>RANGE <b>GLOBAL</b></div>"
      + "</div>";
  }

  function funnelBars() {
    var maxF = F[0][1];
    return F.map(function (f, i) {
      var pc = f[1] / maxF, w = Math.max(1.2, Math.sqrt(pc) * 100);
      return '<div class="fl-row' + (i === 3 ? " last" : "") + '">'
        + '<span class="nm">' + f[0] + "</span>"
        + '<span class="bg"><i style="width:' + w.toFixed(1) + '%"></i></span>'
        + '<span class="vv">' + f[1].toLocaleString() + "</span></div>";
    }).join("");
  }

  function kpis() {
    return '<div class="kpis">'
      + '<div class="kpi up"><div class="l">可用节点</div><div class="v">' + K.alive + '</div><div class="d">存活率 34% · 共 ' + K.total + "</div></div>"
      + '<div class="kpi"><div class="l">收藏锁定</div><div class="v">' + K.fav + '</div><div class="d">不参与清理</div></div>'
      + '<div class="kpi warn"><div class="l">平均延迟</div><div class="v">' + K.delay + '</div><div class="d">ms · 超阈值</div></div>'
      + '<div class="kpi crit"><div class="l">未处理告警</div><div class="v">' + K.alerts + '</div><div class="d">2 critical</div></div>'
      + "</div>";
  }

  function nodeTable(mode) {
    var h = "";
    N.forEach(function (n) {
      var g = G(n.sc), pct = Math.min(100, n.d / 1800 * 100);
      var cls = n.d > 1500 ? "c" : (n.d > 1200 ? "w" : "");
      var dots = "";
      for (var i = 0; i < 5; i++) dots += '<i class="' + (n.un.charAt(i) === "1" ? "on" : "") + '"></i>';
      h += "<tr>"
        + '<td><span class="badge ' + g + '">' + g + "</span></td>"
        + "<td>" + esc(n.n) + "</td>"
        + '<td class="mono dim">' + n.cc + "</td>"
        + '<td><span class="pro">' + n.t + "</span></td>"
        + '<td class="r">' + n.d + "ms</td>"
        + (mode === "full"
          ? '<td class="r"><span class="bar-mini ' + cls + '"><i style="width:' + pct.toFixed(0) + '%"></i></span></td>'
            + '<td class="r">' + n.sp.toFixed(2) + "</td>"
            + '<td><span class="dots">' + dots + "</span></td>"
          : '<td class="r"><span class="bar-mini ' + cls + '"><i style="width:' + pct.toFixed(0) + '%"></i></span></td>')
        + '<td class="r" style="color:var(--ink)">' + n.sc.toFixed(1) + "</td></tr>";
    });
    return h;
  }

  function events() {
    return window.SH.alerts.map(function (a) {
      return '<div class="ev ' + (a.lv === "c" ? "c" : "w") + '">'
        + '<span class="tm">' + a.mt + "</span>"
        + '<span class="ic"></span>'
        + '<span class="tx">' + esc(a.tx) + "</span></div>";
    }).join("");
  }

  function sources() {
    var mx = 300;
    return window.SH.srcs.map(function (s) {
      return '<div class="src' + (s.c === 0 ? " off" : "") + '">'
        + '<span class="nm">' + esc(s.n) + "</span>"
        + '<span class="track"><i style="width:' + (s.c / mx * 100).toFixed(1) + '%"></i></span>'
        + '<span class="c">' + s.c + "</span></div>";
    }).join("");
  }

  var V = {};

  V.cockpit = function () {
    return '<div class="grid fill" style="grid-template-columns:300px 1fr 330px">'
      + '<div class="panel"><div class="ph"><span class="t">Node Radar</span><span class="x">SCANNING</span></div>'
      + radar()
      + '<div class="ph" style="border-top:1px solid var(--line)"><span class="t">Vitals</span></div>'
      + '<div class="gauges">'
      + '<div class="gauge">' + ring(0.342, "#22D3A6", "HEALTH", K.health) + '<div class="lbl">健康度</div></div>'
      + '<div class="gauge">' + ring(0.338, "#38BDF8", "SCORE", K.score) + '<div class="lbl">平均分</div></div>'
      + '<div class="gauge">' + ring(0.55, "#F5A623", "QUALITY", "C") + '<div class="lbl">主等级</div></div>'
      + "</div></div>"
      + '<div style="display:flex;flex-direction:column;gap:12px;min-width:0">'
      + kpis()
      + '<div class="panel grow" style="flex:1"><div class="ph"><span class="t">Handoff Funnel · 本轮</span><span class="x">RUN #23</span></div>'
      + '<div class="funnel">' + funnelBars() + "</div>"
      + '<div class="ph" style="border-top:1px solid var(--line)"><span class="t">Live Nodes</span><span class="x">11 / 32</span></div>'
      + '<table class="tbl"><thead><tr><th style="width:36px">G</th><th>节点</th><th style="width:44px">地区</th>'
      + '<th style="width:78px">协议</th><th class="r" style="width:60px">延迟</th>'
      + '<th class="r" style="width:64px">负载</th><th class="r" style="width:52px">评分</th></tr></thead>'
      + "<tbody>" + nodeTable() + "</tbody></table></div></div>"
      + '<div style="display:flex;flex-direction:column;gap:12px;min-width:0">'
      + '<div class="panel"><div class="ph"><span class="t">Alert Stream</span><span class="x">4 UNREAD</span></div>'
      + '<div class="stream">' + events() + "</div></div>"
      + '<div class="panel" style="flex:1"><div class="ph"><span class="t">Source Yield</span><span class="x">18 ACTIVE</span></div>'
      + '<div class="srcs">' + sources() + "</div></div>"
      + "</div></div>"
      + '<div class="statusbar"><span>SUBHUB v2.0</span><span>NODES 32</span><span>CHECKS 1407</span>'
      + "<span>ALERTS 34</span><span>SCHEDULE 180m</span></div>";
  };

  V.nodes = function () {
    return '<div class="grid" style="grid-template-columns:1fr">'
      + '<div class="panel"><div class="ph"><span class="t">All Nodes</span><span class="x">11 ALIVE · 21 DEAD</span></div>'
      + '<table class="tbl"><thead><tr><th style="width:36px">G</th><th>节点</th><th style="width:44px">地区</th>'
      + '<th style="width:80px">协议</th><th class="r" style="width:64px">延迟</th>'
      + '<th class="r" style="width:70px">负载</th><th class="r" style="width:56px">Mbps</th>'
      + '<th style="width:56px">解锁</th><th class="r" style="width:52px">评分</th></tr></thead>'
      + "<tbody>" + nodeTable("full") + "</tbody></table></div></div>";
  };

  V.runs = function () {
    var h = window.SH.runs.map(function (r) {
      return '<div class="ev" style="padding:10px 14px">'
        + '<span class="tm">' + r.t + "</span>"
        + '<span class="ic" style="background:var(--sig2);box-shadow:0 0 8px var(--sig2)"></span>'
        + '<span class="tx">RUN #' + r.id + " · " + r.raw.toLocaleString() + " → " + r.uq.toLocaleString()
        + " → " + r.tcp + ' → <b style="color:var(--sig)">' + r.li + "</b> · " + r.tr + "</span></div>";
    }).join("");
    return '<div class="grid" style="grid-template-columns:1fr 1fr">'
      + '<div class="panel"><div class="ph"><span class="t">Run History</span><span class="x">LAST 6</span></div>'
      + '<div class="stream">' + h + "</div></div>"
      + '<div class="panel"><div class="ph"><span class="t">Funnel Reference</span><span class="x">RUN #23</span></div>'
      + '<div class="funnel">' + funnelBars() + "</div></div></div>";
  };

  V.monitor = function () {
    var maxV = Math.max.apply(null, window.SH.series.map(function (s) { return s.ok; }));
    var bars = window.SH.series.map(function (s) {
      var h = Math.max(2, s.ok / maxV * 100);
      return '<div style="flex:1;display:flex;flex-direction:column;justify-content:flex-end;gap:4px">'
        + '<div style="height:' + h + '%;background:linear-gradient(180deg,var(--sig),rgba(34,211,166,.2));min-height:3px"></div>'
        + '<div class="mono" style="font-size:8px;color:var(--ink4);text-align:center;transform:rotate(-40deg);white-space:nowrap">' + s.h + "</div></div>";
    }).join("");
    return '<div class="grid" style="grid-template-columns:1fr">'
      + '<div class="panel"><div class="ph"><span class="t">Alive · 7 Days</span><span class="x">PEAK ' + maxV + "</span></div>"
      + '<div style="display:flex;align-items:flex-end;gap:17px;height:220px;padding:20px 18px 40px">' + bars + "</div></div></div>";
  };

  V.vault = V.nodes;
  V.sources = function () {
    return '<div class="grid" style="grid-template-columns:1fr 1fr">'
      + '<div class="panel"><div class="ph"><span class="t">TG Channels</span><span class="x">12</span></div>'
      + '<div class="srcs">' + sources() + "</div></div>"
      + '<div class="panel"><div class="ph"><span class="t">RSS Feeds</span><span class="x">6</span></div>'
      + '<div class="srcs">' + sources() + "</div></div></div>";
  };

  var TITLE = { cockpit: "驾驶舱", nodes: "节点池", runs: "运行记录", monitor: "监控", vault: "收藏库", sources: "来源" };
  var cur = "cockpit";
  function render() {
    $("#view").innerHTML = V[cur]();
    $("#ttl").textContent = TITLE[cur] || cur;
  }
  $("#nav").addEventListener("click", function (e) {
    var a = e.target.closest("a"); if (!a) return;
    e.preventDefault();
    Array.prototype.forEach.call(this.querySelectorAll("a"), function (x) { x.classList.remove("on"); });
    a.classList.add("on"); cur = a.dataset.v; render();
  });
  $("#runBtn").onclick = function () {
    var b = this; b.textContent = "SCANNING"; b.classList.add("busy");
    setTimeout(function () { b.textContent = "立即采集"; b.classList.remove("busy"); }, 2400);
  };
  function tick() { var d = new Date(); $("#clk").textContent = pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds()); }
  tick(); setInterval(tick, 1000); render();
})();
