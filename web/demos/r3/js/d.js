/* DEMO D · 工作台 —— IDE 式三栏，面板/树/检查器 */
(function () {
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var N = window.SH.nodes, G = window.GR, K = window.SH.kpi;
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]; }); };
  function dcls(d) { return d < 1000 ? "g" : (d < 1500 ? "y" : "r"); }

  /* ---------- 侧栏树 ---------- */
  function treeFor(view) {
    if (view === "nodes") {
      var byCc = {};
      N.forEach(function (n) { (byCc[n.cc] = byCc[n.cc] || []).push(n); });
      var h = "";
      Object.keys(byCc).sort().forEach(function (cc) {
        h += '<div class="grp">' + cc + " · " + byCc[cc].length + "</div>";
        byCc[cc].forEach(function (n) {
          h += '<div class="row" data-node="' + n.n + '"><span class="dot ' + dcls(n.d) + '"></span>'
            + '<span class="nm">' + esc(n.n) + '</span><span class="sc">' + n.sc.toFixed(0) + "</span></div>";
        });
      });
      return h;
    }
    if (view === "runs") {
      return window.SH.runs.map(function (r) {
        return '<div class="row" data-run="' + r.id + '"><span class="dot g"></span>'
          + '<span class="nm">run #' + r.id + '</span><span class="sc">' + r.li + "</span></div>";
      }).join("");
    }
    if (view === "sources") {
      return window.SH.srcs.map(function (s) {
        return '<div class="row"><span class="dot ' + (s.c === 0 ? "r" : "g") + '"></span>'
          + '<span class="nm">' + esc(s.n) + '</span><span class="sc">' + s.c + "</span></div>";
      }).join("");
    }
    if (view === "alerts") {
      return window.SH.alerts.map(function (a) {
        return '<div class="row"><span class="dot ' + (a.lv === "c" ? "r" : "y") + '"></span>'
          + '<span class="nm">' + esc(a.tx.slice(0, 22)) + '</span><span class="sc">' + a.mt + "</span></div>";
      }).join("");
    }
    return '<div class="grp">OVERVIEW</div>'
      + '<div class="row on"><span class="dot g"></span><span class="nm">健康度</span><span class="sc">' + K.health + "</span></div>"
      + '<div class="row"><span class="dot g"></span><span class="nm">本轮漏斗</span><span class="sc">#23</span></div>'
      + '<div class="row"><span class="dot y"></span><span class="nm">趋势 7d</span><span class="sc">—</span></div>'
      + '<div class="grp">SOURCES</div>'
      + '<div class="row"><span class="dot g"></span><span class="nm">TG 频道</span><span class="sc">12</span></div>'
      + '<div class="row"><span class="dot g"></span><span class="nm">RSS 源</span><span class="sc">6</span></div>';
  }

  /* ---------- 工具栏 ---------- */
  function toolbarFor(view) {
    var b = function (label, cls) { return '<button class="tbtn ' + (cls || "") + '">' + label + "</button>"; };
    if (view === "nodes") {
      return b("▸ 全部") + b("S/A 级", "on") + b("延迟 &lt;1200", "") + '<span class="tsep"></span>'
        + b("排序: 评分") + b("地区: 全部") + '<span class="tspacer"></span>'
        + '<button class="tbtn run" id="runBtn">▶ 立即采集</button>';
    }
    return b("▸ 本轮") + b("7 天", "on") + b("30 天") + '<span class="tsep"></span>'
      + b("导出 Clash") + b("导出 Base64") + '<span class="tspacer"></span>'
      + '<button class="tbtn run" id="runBtn">▶ 立即采集</button>';
  }

  /* ---------- 驾驶舱 ---------- */
  function cockpit() {
    var f = window.SH.funnel, maxF = f[0][1];
    var fl = f.map(function (x) {
      var w = Math.max(1.5, Math.sqrt(x[1] / maxF) * 100);
      return '<div class="barline"><span class="n">' + x[0] + '</span>'
        + '<span class="t"><i class="' + (x[0] === "真实可用" ? "g" : "") + '" style="width:' + w.toFixed(1) + '%"></i></span>'
        + '<span class="v">' + x[1].toLocaleString() + "</span></div>";
    }).join("");

    var ser = window.SH.series;
    var mx = Math.max.apply(null, ser.map(function (s) { return s.ok; }));
    var bw = 260, bh = 60, gap = 4;
    var cw = (bw - gap * (ser.length - 1)) / ser.length;
    var sp = ser.map(function (s, i) {
      var hh = Math.max(3, s.ok / mx * (bh - 6));
      var x = i * (cw + gap), y = bh - hh;
      var isHi = s.ok >= mx;
      return '<rect x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + cw.toFixed(1) + '" height="' + hh.toFixed(1) + '"'
        + ' fill="' + (isHi ? "#3FD68C" : "#5B9DFF") + '" opacity="' + (isHi ? 1 : 0.55) + '"/>';
    }).join("");
    sp = '<svg class="spark2" viewBox="0 0 ' + bw + " " + bh + '" preserveAspectRatio="none">' + sp + "</svg>";

    var src = window.SH.srcs.map(function (s) {
      return '<div class="barline"><span class="n">' + esc(s.n) + '</span>'
        + '<span class="t"><i class="' + (s.c === 0 ? "r" : "") + '" style="width:' + (s.c / 300 * 100).toFixed(1) + '%"></i></span>'
        + '<span class="v">' + s.c + "</span></div>";
    }).join("");

    return '<div class="section"><div class="secttl"><span class="chev">▾</span>metrics.summary</div>'
      + '<div class="kv">'
      + '<div class="k">alive</div><div class="v"><span class="hl">' + K.alive + "</span> / " + K.total + "</div>"
      + '<div class="k">favorite</div><div class="v">' + K.fav + "</div>"
      + '<div class="k">dead</div><div class="v"><span class="hlw">' + K.dead + "</span></div>"
      + '<div class="k">avg_delay</div><div class="v"><span class="hlw">' + K.delay + " ms</span></div>"
      + '<div class="k">avg_score</div><div class="v">' + K.score + "</div>"
      + '<div class="k">health</div><div class="v"><span class="hlb">' + K.health + "</span> / 100</div>"
      + '<div class="k">unread_alerts</div><div class="v"><span class="hlr">' + K.alerts + "</span></div>"
      + "</div></div>"
      + '<div class="section"><div class="secttl"><span class="chev">▾</span>funnel.run_23</div>'
      + '<div style="padding:10px 0">' + fl + "</div></div>"
      + '<div class="section"><div class="secttl"><span class="chev">▾</span>trend.alive_7d</div>'
      + '<div class="chart">' + sp
      + '<div class="lbl"><span>' + ser[0].h + "</span><span>" + ser[ser.length - 1].h + "</span></div></div></div>"
      + '<div class="section"><div class="secttl"><span class="chev">▾</span>nodes.top</div>'
      + nodeTableMini() + "</div>"
      + '<div class="section" style="flex:1"><div class="secttl"><span class="chev">▾</span>sources.yield</div>'
      + '<div style="padding:8px 0 12px">' + src + "</div></div>";
  }

  function gradeColor(g) {
    return g === "S" || g === "A" ? "var(--grn)" : g === "B" ? "var(--amb)" : g === "C" ? "var(--ink2)" : "var(--red)";
  }

  function nodeTableMini() {
    var head = '<div class="kv nrow nhead">'
      + '<div class="k">G</div><div class="v">NODE</div><div class="v">CC</div>'
      + '<div class="v">TYPE</div><div class="v">DELAY</div><div class="v">SCORE</div></div>';
    var rows = N.slice(0, 7).map(function (n) {
      var g = G(n.sc), k = dcls(n.d);
      return '<div class="kv nrow">'
        + '<div class="k" style="color:' + gradeColor(g) + '">' + g + "</div>"
        + '<div class="v" style="border-left:0">' + esc(n.n) + "</div>"
        + '<div class="v mono dim">' + n.cc + "</div>"
        + '<div class="v mono dim" style="text-transform:uppercase">' + n.t + "</div>"
        + '<div class="v mono" style="color:var(--' + (k === "g" ? "grn" : k === "y" ? "amb" : "red") + ')">' + n.d + "ms</div>"
        + '<div class="v mono">' + n.sc.toFixed(1) + "</div></div>";
    }).join("");
    return head + rows;
  }

  /* ---------- 节点表 ---------- */
  function nodesPane() {
    var rows = N.map(function (n) {
      var g = G(n.sc), k = dcls(n.d);
      return '<div class="kv" style="grid-template-columns:34px 1fr 60px 90px 74px 70px 60px;align-items:center">'
        + '<div class="k" style="padding-left:16px;border-bottom:1px solid rgba(35,40,51,.5)">'
        + '<span style="color:' + (g === "C" ? "var(--ink2)" : "var(--grn)") + '">' + g + "</span></div>"
        + '<div class="v" style="border-left:0">' + esc(n.n) + "</div>"
        + '<div class="v mono dim">' + n.cc + "</div>"
        + '<div class="v mono dim" style="text-transform:uppercase">' + n.t + "</div>"
        + '<div class="v mono" style="color:var(--' + (k === "g" ? "grn" : k === "y" ? "amb" : "red") + ')">' + n.d + "ms</div>"
        + '<div class="v mono">' + n.sp.toFixed(2) + "</div>"
        + '<div class="v mono">' + n.sc.toFixed(1) + "</div></div>";
    }).join("");
    return '<div class="section"><div class="secttl"><span class="chev">▾</span>nodes.alive · 11</div>'
      + '<div class="kv" style="grid-template-columns:34px 1fr 60px 90px 74px 70px 60px;background:var(--bg2)">'
      + '<div class="k" style="padding-left:16px;font-size:9px;letter-spacing:.12em">G</div>'
      + '<div class="v" style="font-size:9px;letter-spacing:.12em;color:var(--ink3);border-left:0">NODE</div>'
      + '<div class="v" style="font-size:9px;letter-spacing:.12em;color:var(--ink3)">CC</div>'
      + '<div class="v" style="font-size:9px;letter-spacing:.12em;color:var(--ink3)">TYPE</div>'
      + '<div class="v" style="font-size:9px;letter-spacing:.12em;color:var(--ink3)">DELAY</div>'
      + '<div class="v" style="font-size:9px;letter-spacing:.12em;color:var(--ink3)">MBPS</div>'
      + '<div class="v" style="font-size:9px;letter-spacing:.12em;color:var(--ink3)">SCORE</div></div>'
      + rows + "</div>";
  }

  /* ---------- 运行记录 ---------- */
  function runsPane() {
    return window.SH.runs.map(function (r) {
      return '<div class="section"><div class="secttl"><span class="chev">▾</span>run #' + r.id + " · " + r.t + " · " + r.tr + "</div>"
        + '<div class="kv">'
        + '<div class="k">raw</div><div class="v">' + r.raw.toLocaleString() + "</div>"
        + '<div class="k">unique</div><div class="v">' + r.uq.toLocaleString() + "</div>"
        + '<div class="k">tcp_alive</div><div class="v">' + r.tcp + "</div>"
        + '<div class="k">live</div><div class="v"><span class="hl">' + r.li + "</span></div>"
        + '<div class="k">deep_probed</div><div class="v">' + r.dp + "</div>"
        + '<div class="k">avg_score</div><div class="v">' + r.sc + "</div>"
        + "</div></div>";
    }).join("");
  }

  function inspectorFor(node) {
    if (!node) {
      var pool = "";
      pool += '<div class="ipair"><span class="k2">alive</span><span class="v2" style="color:var(--grn)">' + K.alive + "</span></div>";
      pool += '<div class="ipair"><span class="k2">favorite</span><span class="v2">' + K.fav + "</span></div>";
      pool += '<div class="ipair"><span class="k2">dead</span><span class="v2" style="color:var(--amb)">' + K.dead + "</span></div>";
      pool += '<div class="ipair"><span class="k2">blocked</span><span class="v2">0</span></div>';
      return '<div class="iblk"><div class="il">selection</div>'
        + '<div style="font-size:11px;color:var(--ink3);line-height:1.7">未选中节点。<br>在左侧列表或中间面板点一行，这里显示完整档案。</div></div>'
        + '<div class="iblk"><div class="il">pool</div>' + pool + "</div>";
    }
    var g = G(node.sc);
    var names = ["ChatGPT", "Netflix", "YouTube", "TikTok", "Disney+"];
    var unlock = names.map(function (lb, i) {
      var on = node.un.charAt(i) === "1";
      return '<div class="ipair"><span class="k2">' + lb + '</span><span class="v2" style="color:'
        + (on ? "var(--grn)" : "var(--ink4)") + '">' + (on ? "unlocked" : "blocked") + "</span></div>";
    }).join("");
    return '<div class="iblk"><div class="il">node</div>'
      + '<div style="font-size:13px;color:var(--ink0);margin-bottom:6px">' + esc(node.n) + "</div>"
      + '<div class="ipair"><span class="k2">grade</span><span class="v2" style="color:' + gradeColor(g) + '">' + g + " 级</span></div>"
      + '<div class="ipair"><span class="k2">score</span><span class="v2">' + node.sc.toFixed(1) + "</span></div>"
      + '<div class="igauge"><div class="ipair"><span class="k2">quality</span></div>'
      + '<div class="bar"><i style="width:' + node.sc.toFixed(0) + '%"></i></div></div></div>'
      + '<div class="iblk"><div class="il">connection</div>'
      + '<div class="ipair"><span class="k2">type</span><span class="v2" style="text-transform:uppercase">' + node.t + "</span></div>"
      + '<div class="ipair"><span class="k2">server</span><span class="v2">' + node.ip + "</span></div>"
      + '<div class="ipair"><span class="k2">delay</span><span class="v2">' + node.d + " ms</span></div>"
      + '<div class="ipair"><span class="k2">speed</span><span class="v2">' + node.sp.toFixed(2) + " Mbps</span></div>"
      + "</div>"
      + '<div class="iblk"><div class="il">exit ip</div>'
      + '<div class="ipair"><span class="k2">asn</span><span class="v2">' + esc(node.asn.split(" ")[0]) + "</span></div>"
      + '<div class="ipair"><span class="k2">isp</span><span class="v2">' + esc(node.asn.split(" ").slice(1).join(" ")) + "</span></div>"
      + '<div class="ipair"><span class="k2">purity</span><span class="v2" style="color:'
      + (node.pur === 1 ? "var(--grn)" : "var(--amb)") + '">' + (node.pur === 1 ? "clean" : "datacenter") + "</span></div></div>"
      + '<div class="iblk"><div class="il">unlock</div>' + unlock + "</div>"
      + '<div class="iblk"><div class="il">stability</div>'
      + '<div class="ipair"><span class="k2">sample</span><span class="v2" style="color:var(--ink4)">不足</span></div>'
      + '<div style="font-size:10px;color:var(--ink4);line-height:1.6;margin-top:5px">历史样本不足 4 次，稳定性不计入评分。</div></div>';
  }

  var CRUMB = {
    cockpit: ["subhub", "dashboard", "overview"],
    nodes: ["subhub", "nodes", "alive"],
    runs: ["subhub", "runs", "history"],
    sources: ["subhub", "sources", "yield"],
    alerts: ["subhub", "alerts", "unread"]
  };
  var TABNAME = { cockpit: "overview.panel", nodes: "nodes.list", runs: "runs.log", sources: "sources.list", alerts: "alerts.stream" };

  var V = { cockpit: cockpit, nodes: nodesPane, runs: runsPane, sources: function () { return cockpit(); }, alerts: function () { return cockpit(); } };
  var cur = "cockpit";

  function render() {
    var path = CRUMB[cur] || CRUMB.cockpit;
    $("#crumb").innerHTML = path.map(function (p, i) {
      return (i === path.length - 1 ? "<b>" + p + "</b>" : p) + (i < path.length - 1 ? ' <span style="color:var(--ink4)">›</span> ' : "");
    }).join("");
    $("#toolbar").innerHTML = toolbarFor(cur);
    $("#canvas").innerHTML = V[cur]();
    $("#tree").innerHTML = treeFor(cur);
    $("#sideT").textContent = cur === "nodes" ? "Nodes" : cur === "runs" ? "Runs" : cur === "sources" ? "Sources" : cur === "alerts" ? "Alerts" : "Explorer";
    $("#sideB").textContent = cur === "nodes" ? N.length + " ALIVE" : "";
    var tb = $("#tabs");
    tb.innerHTML = '<div class="tab on">' + TABNAME[cur] + ' <span class="x">×</span></div>'
      + '<div class="tab">' + (cur === "cockpit" ? "trend.alive_7d" : "overview.panel") + ' <span class="x">×</span></div>';
    bindRows();
    if (!$("#insp").innerHTML || !$("#insp").dataset.node) $("#insp").innerHTML = inspectorFor(null);
    var rb = $("#runBtn");
    if (rb) rb.onclick = function () {
      var b = this; b.textContent = "▶ 采集中"; b.classList.remove("run");
      setTimeout(function () { b.textContent = "▶ 立即采集"; b.classList.add("run"); }, 2400);
    };
  }

  function bindRows() {
    Array.prototype.forEach.call(document.querySelectorAll(".row"), function (el) {
      el.onclick = function () {
        Array.prototype.forEach.call(document.querySelectorAll(".row"), function (x) { x.classList.remove("on"); });
        el.classList.add("on");
        if (el.dataset.node) {
          var n = N.filter(function (x) { return x.n === el.dataset.node; })[0];
          if (n) {
            $("#canvas").innerHTML = nodeDetail(n);
            var ip = $("#insp");
            ip.innerHTML = inspectorFor(n);
            ip.dataset.node = n.n;
            $("#inspB").textContent = n.cc;
          }
        }
      };
    });
  }

  function nodeDetail(n) {
    var g = G(n.sc);
    return '<div class="section"><div class="secttl"><span class="chev">▾</span>node.' + esc(n.n) + "</div>"
      + '<div class="kv">'
      + '<div class="k">name</div><div class="v">' + esc(n.n) + "</div>"
      + '<div class="k">grade</div><div class="v" style="color:var(--grn)">' + g + "</div>"
      + '<div class="k">type</div><div class="v" style="text-transform:uppercase">' + n.t + "</div>"
      + '<div class="k">server</div><div class="v">' + n.ip + "</div>"
      + '<div class="k">asn</div><div class="v">' + esc(n.asn) + "</div>"
      + '<div class="k">delay</div><div class="v"><span class="hlw">' + n.d + " ms</span></div>"
      + '<div class="k">speed</div><div class="v">' + n.sp.toFixed(2) + " Mbps</div>"
      + '<div class="k">score</div><div class="v"><span class="hlb">' + n.sc.toFixed(1) + "</span></div>"
      + '<div class="k">stability</div><div class="v">' + (n.st || "未测足样本") + "</div>"
      + '<div class="k">unlock</div><div class="v">' + n.un.split("").map(function (c, i) {
          return '<span style="color:' + (c === "1" ? "var(--grn)" : "var(--ink4)") + '">' + ["CGPT", "NFLX", "YT", "TT", "DSNP"][i] + "</span>";
        }).join(" · ") + "</div>"
      + '<div class="k">purity</div><div class="v">' + (n.pur === 1 ? '<span class="hl">clean</span>' : '<span class="hlw">datacenter</span>') + "</div>"
      + "</div></div>";
  }

  $("#acts").addEventListener("click", function (e) {
    var b = e.target.closest(".act"); if (!b || !b.dataset.v) return;
    Array.prototype.forEach.call(this.querySelectorAll(".act"), function (x) { x.classList.remove("on"); });
    b.classList.add("on"); cur = b.dataset.v; render();
  });
  $("#q").oninput = function () {
    var v = this.value.toLowerCase();
    Array.prototype.forEach.call(document.querySelectorAll(".row"), function (r) {
      r.style.display = !v || r.textContent.toLowerCase().indexOf(v) >= 0 ? "" : "none";
    });
  };
  function tick() {
    var d = new Date(), p = function (n) { return String(n).padStart(2, "0"); };
    $("#clk").textContent = p(d.getHours()) + ":" + p(d.getMinutes()) + ":" + p(d.getSeconds());
  }
  tick(); setInterval(tick, 1000); render();
})();
