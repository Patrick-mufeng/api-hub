/* DEMO A · 栅格 —— 表格优先的瑞士制版控制台 */
(function () {
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var N = window.SH.nodes, F = window.SH.funnel, G = window.GR;
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]; }); };
  var pad = function (n) { return String(n).padStart(2, "0"); };

  function unlockDots(u, cls) {
    var c = cls || "un";
    var h = '<span class="' + c + '">';
    for (var i = 0; i < 5; i++) h += '<i class="' + (u.charAt(i) === "1" ? "on" : "") + '"></i>';
    return h + "</span>";
  }

  function funnelHTML() {
    var maxF = F[0][1], h = "";
    for (var i = 0; i < F.length; i++) {
      var pc = F[i][1] / maxF;
      var w = Math.max(1.5, Math.sqrt(pc) * 100);
      h += '<div class="fn' + (i === 3 ? " last" : "") + '">'
        + '<div class="lb">' + F[i][0] + "</div>"
        + '<div class="v num">' + F[i][1].toLocaleString() + "</div>"
        + '<div class="bar"><i style="width:' + w.toFixed(1) + '%"></i></div>'
        + '<div class="pc">' + (pc * 100).toFixed(pc < 0.01 ? 2 : 1) + "%</div></div>";
    }
    return h;
  }

  function nodeRows(mode) {
    var h = "";
    for (var j = 0; j < N.length; j++) {
      var n = N[j], g = G(n.sc);
      if (mode === "wide") {
        h += "<tr>"
          + '<td><span class="gr ' + g + '">' + g + "</span></td>"
          + "<td>" + esc(n.n) + "</td>"
          + '<td><span class="rd"><i></i>' + n.cc + "</span></td>"
          + '<td><span class="pro">' + n.t + "</span></td>"
          + '<td class="r mono dim">' + n.ip + "</td>"
          + '<td class="r mono dim">' + esc(n.asn) + "</td>"
          + '<td class="r' + (n.d > 1200 ? " hot" : "") + '">' + n.d + "ms</td>"
          + '<td class="r sc">' + n.sc.toFixed(1) + "</td></tr>";
      } else {
        h += "<tr>"
          + '<td><span class="gr ' + g + '">' + g + "</span></td>"
          + "<td>" + esc(n.n) + "</td>"
          + '<td><span class="rd"><i></i>' + n.cc + "</span></td>"
          + '<td><span class="pro">' + n.t + "</span></td>"
          + '<td class="r' + (n.d > 1200 ? " hot" : "") + '">' + n.d + '<span class="dim">ms</span></td>'
          + '<td class="r">' + n.sp.toFixed(2) + "</td>"
          + "<td>" + unlockDots(n.un) + "</td>"
          + '<td class="r sc">' + n.sc.toFixed(1) + "</td></tr>";
      }
    }
    return h;
  }

  function alertList() {
    return window.SH.alerts.map(function (a) {
      return '<div class="al"><span class="sq ' + (a.lv === "c" ? "c" : "") + '"></span>'
        + '<div><div class="tx">' + esc(a.tx) + '</div><div class="mt">' + a.mt + "</div></div></div>";
    }).join("");
  }

  function srcList() {
    var mx = 300;
    return window.SH.srcs.map(function (s) {
      var bad = s.c === 0;
      return '<div class="src' + (bad ? " bad" : "") + '">'
        + '<div class="nm">' + esc(s.n) + "</div>"
        + '<div class="tr2"><i style="width:' + (s.c / mx * 100).toFixed(1) + '%"></i></div>'
        + '<div class="ct">' + s.c + "</div></div>";
    }).join("");
  }

  var V = {};

  V.cockpit = function () {
    return '<div class="hero">'
      + '<div class="kicker"><span>Dashboard / 驾驶舱</span><span>2026.10.30 · 每 180 分钟自动采集</span></div>'
      + '<div class="hero-grid">'
      + '<div><div class="big num">11<em>/ 32</em></div>'
      + '<div class="bigsub">当前 <b>11</b> 个节点真实可用，健康度 <b>34.2</b>／100。'
      + "上一轮跑了 9,547 条原始记录，最终筛出率 0.12%。</div></div>"
      + '<div class="funnel">' + funnelHTML() + "</div>"
      + "</div>"
      + '<div class="strip">'
      + '<div class="st"><div class="l">可用</div><div class="v num">11</div><div class="d">存活率 34%</div></div>'
      + '<div class="st"><div class="l">收藏</div><div class="v num">18</div><div class="d">不参与清理</div></div>'
      + '<div class="st"><div class="l">平均延迟</div><div class="v num">1282<span class="u">ms</span></div><div class="d">超阈值 1200</div></div>'
      + '<div class="st"><div class="l">平均分</div><div class="v num">33.8</div><div class="d">C 级 1 个</div></div>'
      + '<div class="st hot"><div class="l">未处理告警</div><div class="v num">4</div><div class="d">2 条 critical</div></div>'
      + "</div></div>"
      + '<div class="split"><div class="left">'
      + '<div class="sechd"><b>TOP 节点</b><span>按综合分排序 · 11 条</span></div>'
      + "<table><thead><tr>"
      + '<th style="width:46px">等级</th><th>节点</th><th style="width:70px">地区</th><th style="width:84px">协议</th>'
      + '<th class="r" style="width:78px">延迟</th><th class="r" style="width:64px">Mbps</th>'
      + '<th style="width:64px">解锁</th><th class="r" style="width:60px">评分</th>'
      + "</tr></thead><tbody>" + nodeRows("tight") + "</tbody></table>"
      + '<div class="sechd"><b>最近运行</b><span>漏斗视图</span></div>'
      + '<div class="miniruns">' + window.SH.runs.slice(0, 3).map(function (r) {
          return '<div class="mr"><span class="id">#' + r.id + "</span>"
            + "<span>" + r.t + "</span>"
            + '<span class="f">' + r.raw.toLocaleString() + " → " + r.li + "</span>"
            + '<span class="dim">' + r.tr + "</span></div>";
        }).join("") + "</div></div>"
      + '<div class="right">'
      + '<div class="sechd"><b>告警</b><span>4 未读</span></div>' + alertList()
      + '<div class="sechd"><b>来源产量</b><span>12 TG + 6 RSS</span></div>' + srcList()
      + "</div></div>";
  };

  V.nodes = function () {
    return '<div class="hero">'
      + '<div class="kicker"><span>Nodes / 节点池</span><span>11 可用 · 21 僵死 · 0 拉黑</span></div>'
      + '<div class="hero-grid">'
      + '<div><div class="big num">11</div>'
      + '<div class="bigsub">全部存活节点。僵死节点保留履历，连续 3 轮失败后自动清理；收藏节点永久豁免清理。</div></div>'
      + '<div class="funnel">'
      + '<div class="fn"><div class="lb">S</div><div class="v num">0</div><div class="bar"><i style="width:1.5%"></i></div></div>'
      + '<div class="fn"><div class="lb">A</div><div class="v num">0</div><div class="bar"><i style="width:1.5%"></i></div></div>'
      + '<div class="fn"><div class="lb">B</div><div class="v num">0</div><div class="bar"><i style="width:1.5%"></i></div></div>'
      + '<div class="fn last"><div class="lb">C</div><div class="v num">11</div><div class="bar"><i style="width:100%"></i></div></div>'
      + "</div></div></div>"
      + '<div class="sechd top"><b>全部节点</b><span>点击行查看详情</span></div>'
      + "<table><thead><tr>"
      + '<th style="width:46px">等级</th><th style="width:110px">节点</th><th style="width:66px">地区</th><th style="width:84px">协议</th>'
      + '<th class="r">出口 IP</th><th class="r">ASN / 运营商</th>'
      + '<th class="r" style="width:78px">延迟</th><th class="r" style="width:60px">评分</th>'
      + "</tr></thead><tbody>" + nodeRows("wide") + "</tbody></table>"
      + '<div class="gap"></div>';
  };

  V.runs = function () {
    var h = window.SH.runs.map(function (r) {
      return '<div class="runc">'
        + '<div class="top2"><span>RUN #' + r.id + " · " + r.t + " · " + r.tr + "</span>"
        + "<span>" + r.uq.toLocaleString() + " 唯一 · 深度探测 " + r.dp + "</span></div>"
        + '<div class="fl"><span class="n num">' + r.raw.toLocaleString() + '</span><span class="ar">→</span>'
        + '<span class="n num">' + r.uq.toLocaleString() + '</span><span class="ar">→</span>'
        + '<span class="n num">' + r.tcp + '</span><span class="ar">→</span>'
        + '<span class="n num f">' + r.li + "</span></div>"
        + '<div class="meta2"><span>平均分 ' + r.sc + "</span><span>深度探测 " + r.dp + " 个</span></div></div>";
    }).join("");
    return '<div class="hero"><div class="kicker"><span>Runs / 运行记录</span><span>最近 6 轮</span></div>'
      + '<div class="hero-grid"><div><div class="big num">23</div>'
      + '<div class="bigsub">累计 23 轮采集。每轮完整保留漏斗、耗时与触发方式，失败轮次同样记录，不会丢一段历史。</div></div>'
      + '<div class="funnel">'
      + '<div class="fn"><div class="lb">今日</div><div class="v num">9</div><div class="pc">轮</div></div>'
      + '<div class="fn"><div class="lb">平均耗时</div><div class="v num">124</div><div class="pc">秒</div></div>'
      + '<div class="fn"><div class="lb">失败</div><div class="v num">0</div><div class="pc">轮</div></div>'
      + '<div class="fn last"><div class="lb">最好一轮</div><div class="v num">11</div><div class="pc">可用</div></div>'
      + "</div></div></div>" + h + '<div class="gap"></div>';
  };

  var cur = "cockpit";
  function render() { $("#view").innerHTML = V[cur](); }
  $("#nav").addEventListener("click", function (e) {
    var a = e.target.closest("a"); if (!a) return;
    e.preventDefault();
    Array.prototype.forEach.call(this.querySelectorAll("a"), function (x) { x.classList.remove("on"); });
    a.classList.add("on"); cur = a.dataset.v; render(); window.scrollTo(0, 0);
  });
  $("#runBtn").onclick = function () {
    var b = this, o = b.textContent;
    b.textContent = "采集中…"; b.classList.add("busy");
    setTimeout(function () { b.textContent = o; b.classList.remove("busy"); }, 2400);
  };
  function tick() {
    var d = new Date();
    $("#clk").textContent = pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds());
  }
  tick(); setInterval(tick, 1000); render();
})();
