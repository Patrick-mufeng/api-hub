/* DEMO C · 世界地图 —— 节点按地理位置投射 */
(function () {
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var N = window.SH.nodes, G = window.GR;
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]; }); };

  /* 经纬度 → 视图坐标（等距圆柱投影，viewBox 1000x500） */
  function proj(lon, lat) { return { x: (lon + 180) / 360 * 1000, y: (90 - lat) / 180 * 500 }; }

  var GEO = { RU: [95, 60], TR: [35, 39], NL: [5.5, 52], DE: [10, 51], US: [-98, 39], FI: [26, 64], PL: [19, 52], SE: [15, 62], GB: [-2, 54], FR: [2, 47], CA: [-106, 56], IT: [12, 43], SG: [104, 1] };

  /* 点阵世界地图：用 72x36 的陆地掩码生成点阵，深色背景下地理感强且不会画歪 */
  var MASK = ["0000000000000000000000000000000000000000000000000000000000000000000000000000","0000000000000000000000000000010000000000000000000000000000000000000000000000","0000000000000000000000000111111110000000000000000000000000000000000000000000","0000000000000000000000000111111111000000000000000000111111111110000000000000","0000111111111100111111100011111110000000000111111111111111111111111111100000","0001111111111111111111110001111000000000001111111111111111111111111111111111","0000110001111111111111111000000000000000111111111111111111111111111111111110","0000000000111111111111111100000000000100111011111111111111111111111111110000","0000000000001111111111111110000000000111110011111111111111111111111111000000","0000000000001111111111110000000000000011100001111111111111111111111100000000","0000000000001111111111100000000000001100000000111111111111111111110100000000","0000000000000111111111000000000000000000000000011111111111111111101000000000","0000000000000011111110000000000000000011111100011111111111111111000000000000","0000000000000011111110000000000000001111111110001111111111111110000000000000","0000000000000001111000000000000000011111111110000100011101111100000000000000","0000000000000000000000000000000000111111111111000000001000111000000000000000","0000000000000000000000000000000000011111111111111000001000110000000000000000","0000000000000000000000111100000000001111111111110000000000000000000000000000","0000000000000000000001111111000000000001111111110000000000100000000000000000","0000000000000000000001111111100000000000111111100000000000011100000000000000","0000000000000000000001111111111000000000111111000000000000001111111000000000","0000000000000000000000111111110000000000111111000000000000000000000000000000","0000000000000000000000111111110000000000111111010000000000000000111110000000","0000000000000000000000011111100000000000011110010000000000000011111110000000","0000000000000000000000011111000000000000011110000000000000000011111111000000","0000000000000000000000011110000000000000001100000000000000000011111111000000","0000000000000000000000011100000000000000000000000000000000000000000111000000","0000000000000000000000011000000000000000000000000000000000000000000000000010","0000000000000000000000010000000000000000000000000000000000000000000000000100","0000000000000000000000110000000000000000000000000000000000000000000000000000","0000000000000000000000000000000000000000000000000000000000000000000000000000","0000000000000000000000000000000000000000000000000000000000000000000000000000","0000000000000000000000000000000000000000000000000000000000000000000000000000","0000000000000000000000000000000000000000000000000000000000000000000000000000","0000000000000000000000000000000000000000000000000000000000000000000000000000","0000000000000000000000000000000000000000000000000000000000000000000000000000","0000000000000000000000000000000000000000000000000000000000000000000000000000","0000000000000000000000000000000000000000000000000000000000000000000000000000"];

  var GRID_W = 76, GRID_H = 38;

  function dotGrid() {
    var out = "", cw = 1000 / GRID_W, ch = 500 / GRID_H;
    for (var y = 0; y < GRID_H; y++) {
      var row = MASK[y] || "";
      for (var x = 0; x < GRID_W; x++) {
        if (row.charAt(x) !== "1") continue;
        var cx = (x + 0.5) * cw, cy = (y + 0.5) * ch;
        out += '<circle cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="1.6" fill="#2C3A4E"/>';
      }
    }
    return out;
  }

  function worldSVG() {
    var dots = "";
    for (var lon = -180; lon <= 180; lon += 30) {
      var a = proj(lon, 90), b = proj(lon, -90);
      dots += '<line class="grat" x1="' + a.x + '" y1="' + a.y + '" x2="' + b.x + '" y2="' + b.y + '"/>';
    }
    for (var lat = -60; lat <= 60; lat += 30) {
      var c = proj(-180, lat), d = proj(180, lat);
      dots += '<line class="grat" x1="' + c.x + '" y1="' + c.y + '" x2="' + d.x + '" y2="' + d.y + '"/>';
    }
    var paths = dotGrid();

    /* 同国家聚合：多地节点做小偏移避免完全重叠 */
    var seen = {}, nodes = "";
    N.forEach(function (n, idx) {
      var g = GEO[n.cc]; if (!g) return;
      var key = n.cc, k = (seen[key] = (seen[key] || 0) + 1);
      var p = proj(g[0] + (k - 1) * 6, g[1] - (k - 1) * 5);
      var col = n.d < 1000 ? "var(--ok)" : (n.d < 1500 ? "var(--warn)" : "var(--crit)");
      nodes += '<g class="node" data-i="' + idx + '">'
        + '<circle class="ring-p" cx="' + p.x.toFixed(1) + '" cy="' + p.y.toFixed(1) + '" r="5" fill="none" stroke="' + col + '" stroke-width="1" style="animation-delay:' + (idx * 0.32).toFixed(2) + 's"/>'
        + '<circle class="core" cx="' + p.x.toFixed(1) + '" cy="' + p.y.toFixed(1) + '" r="4.5" fill="' + col + '" opacity=".95"/>'
        + '<text x="' + (p.x + 9).toFixed(1) + '" y="' + (p.y + 3).toFixed(1) + '">' + n.cc + "</text>"
        + "</g>";
    });
    return dots + paths + nodes;
  }

  function kclass(d) { return d < 1000 ? "g" : (d < 1500 ? "y" : "r"); }
  function countOn(u) { var c = 0; for (var i = 0; i < u.length; i++) if (u.charAt(i) === "1") c++; return c; }

  function listHTML() {
    return N.map(function (n, i) {
      var k = kclass(n.d);
      return '<div class="ni" data-i="' + i + '">'
        + '<span class="st ' + k + '"></span>'
        + '<div class="main2"><div class="n1"><span class="nm">' + esc(n.n) + '</span><span class="cc">' + n.cc + "</span></div>"
        + '<div class="n2"><span><b>' + n.d + "</b>ms</span><span><b>" + n.sp.toFixed(2) + "</b>Mbps</span>"
        + "<span>" + countOn(n.un) + "/5 解锁</span></div></div>"
        + '<span class="sc ' + k + '">' + n.sc.toFixed(1) + "</span></div>";
    }).join("");
  }

  function detailHTML(n) {
    if (!n) n = N[0];
    var g = G(n.sc);
    var dots = "";
    for (var i = 0; i < 5; i++) dots += '<span style="display:inline-block;width:6px;height:6px;border-radius:1px;margin-right:3px;background:' + (n.un.charAt(i) === "1" ? "var(--ok)" : "var(--line2)") + '"></span>';
    return '<div class="hd"><span class="nm">' + esc(n.n) + "</span>"
      + '<span class="gr" style="' + (g === "S" || g === "A" ? "" : "background:rgba(251,191,36,.15);color:var(--warn)") + '">' + g + " 级</span></div>"
      + '<div class="metrics">'
      + '<div class="mtx"><div class="l">延迟</div><div class="v">' + n.d + "ms</div></div>"
      + '<div class="mtx"><div class="l">速度</div><div class="v">' + n.sp.toFixed(2) + "</div></div>"
      + '<div class="mtx"><div class="l">评分</div><div class="v">' + n.sc.toFixed(1) + "</div></div>"
      + '<div class="mtx"><div class="l">纯净度</div><div class="v">' + (n.pur === 1 ? "干净" : "机房") + "</div></div>"
      + '<div class="mtx"><div class="l">协议</div><div class="v" style="text-transform:uppercase;font-size:10px">' + n.t + "</div></div>"
      + '<div class="mtx"><div class="l">解锁</div><div class="v">' + dots + "</div></div>"
      + "</div>"
      + '<div class="ipbox"><span>' + n.ip + "</span><span>" + esc(n.asn.split(" ")[0]) + "</span></div>";
  }

  function renderMap() {
    $("#world").innerHTML = worldSVG();
    $("#nlist").innerHTML = listHTML();
    $("#detail").innerHTML = detailHTML(N[0]);
    bind();
  }

  function bind() {
    Array.prototype.forEach.call(document.querySelectorAll(".ni"), function (el) {
      el.onclick = function () {
        Array.prototype.forEach.call(document.querySelectorAll(".ni"), function (x) { x.classList.remove("sel"); });
        el.classList.add("sel");
        $("#detail").innerHTML = detailHTML(N[+el.dataset.i]);
      };
    });
    Array.prototype.forEach.call(document.querySelectorAll(".node"), function (el) {
      el.onclick = function () {
        var i = +el.dataset.i;
        Array.prototype.forEach.call(document.querySelectorAll(".ni"), function (x) { x.classList.remove("sel"); });
        var t = document.querySelector('.ni[data-i="' + i + '"]');
        if (t) { t.classList.add("sel"); t.scrollIntoView({ block: "nearest" }); }
        $("#detail").innerHTML = detailHTML(N[i]);
      };
    });
  }

  function renderList() {
    var rows = N.map(function (n) {
      var g = G(n.sc), k = kclass(n.d);
      return '<tr><td style="width:34px"><span class="mono" style="color:' + (g === "C" ? "var(--ink2)" : "var(--ok)") + '">' + g + "</span></td>"
        + "<td>" + esc(n.n) + '</td><td class="mono dim">' + n.cc + "</td>"
        + '<td class="mono dim" style="text-transform:uppercase">' + n.t + "</td>"
        + '<td style="text-align:right" class="mono">' + n.d + "ms</td>"
        + '<td style="text-align:right" class="mono">' + n.sp.toFixed(2) + "</td>"
        + '<td style="text-align:right" class="mono">' + n.sc.toFixed(1) + "</td></tr>";
    }).join("");
    return '<div style="padding:20px 26px;overflow:auto;height:100%;min-height:0">'
      + '<table style="width:100%;border-collapse:collapse;font-size:12px">'
      + '<thead><tr style="font-family:var(--mono);font-size:9px;letter-spacing:.14em;color:var(--ink4);text-transform:uppercase">'
      + '<th style="text-align:left;padding:8px 10px;border-bottom:1px solid var(--line)">G</th>'
      + '<th style="text-align:left;padding:8px 10px;border-bottom:1px solid var(--line)">节点</th>'
      + '<th style="text-align:left;padding:8px 10px;border-bottom:1px solid var(--line)">地区</th>'
      + '<th style="text-align:left;padding:8px 10px;border-bottom:1px solid var(--line)">协议</th>'
      + '<th style="text-align:right;padding:8px 10px;border-bottom:1px solid var(--line)">延迟</th>'
      + '<th style="text-align:right;padding:8px 10px;border-bottom:1px solid var(--line)">Mbps</th>'
      + '<th style="text-align:right;padding:8px 10px;border-bottom:1px solid var(--line)">评分</th>'
      + "</tr></thead><tbody>" + rows.replace(/<tr>/g, '<tr style="border-bottom:1px solid rgba(28,36,48,.6)">') + "</tbody></table></div>";
  }

  function renderRuns() {
    var h = window.SH.runs.map(function (r) {
      return '<div style="display:flex;align-items:center;gap:14px;padding:12px 16px;border-bottom:1px solid rgba(28,36,48,.6)">'
        + '<span class="mono" style="font-size:9px;color:var(--ink4);width:34px">' + r.t + "</span>"
        + '<span class="mono" style="font-size:10px;color:var(--ink3);width:52px">#' + r.id + "</span>"
        + '<span style="flex:1;font-family:var(--mono);font-size:10.5px;color:var(--ink2)">'
        + r.raw.toLocaleString() + ' <span style="color:var(--ink4)">→</span> '
        + r.uq.toLocaleString() + ' <span style="color:var(--ink4)">→</span> '
        + r.tcp + ' <span style="color:var(--ink4)">→</span> '
        + '<b style="color:var(--ok)">' + r.li + "</b></span>"
        + '<span class="mono" style="font-size:9px;color:var(--ink4)">' + r.tr + "</span></div>";
    }).join("");
    return '<div style="padding:18px 22px"><div class="mono" style="font-size:9px;letter-spacing:.2em;color:var(--ink4);text-transform:uppercase;margin-bottom:10px">Run History</div>' + h + "</div>";
  }

  var V = { map: renderMap, list: renderList, runs: renderRuns };
  var cur = "map";
  function render() {
    var wrap = $("#mapwrap");
    if (cur === "map") {
      wrap.innerHTML = '<div class="maphead" id="mh"><div class="kick">Global Distribution</div>'
        + "<h2>节点地理分布</h2>"
        + '<div class="st"><span class="r"><i></i>11 个可用节点</span><span>8 个国家</span>'
        + "<span>平均延迟 <b>1282ms</b></span></div></div>"
        + '<svg class="world" id="world" viewBox="0 0 1000 500" preserveAspectRatio="xMidYMid meet"></svg>'
        + '<div class="legend"><span><i class="g"></i>优秀 &lt;1000ms</span>'
        + '<span><i class="y"></i>一般 1000–1500ms</span><span><i class="r2"></i>较差 &gt;1500ms</span></div>';
      renderMap();
    } else {
      wrap.innerHTML = V[cur]();
    }
  }
  $("#nav").addEventListener("click", function (e) {
    var a = e.target.closest("a"); if (!a) return;
    e.preventDefault();
    Array.prototype.forEach.call(this.querySelectorAll("a"), function (x) { x.classList.remove("on"); });
    a.classList.add("on"); cur = a.dataset.v; render();
  });
  $("#runBtn").onclick = function () {
    var b = this; b.textContent = "采集中…"; b.classList.add("busy");
    setTimeout(function () { b.textContent = "立即采集"; b.classList.remove("busy"); }, 2400);
  };
  render();
})();
