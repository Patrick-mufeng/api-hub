/* DEMO E · 时间流 —— 事件叙事优先 */
(function () {
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var N = window.SH.nodes, K = window.SH.kpi;
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]; }); };

  /* 事件流：以真实时间线拼装 */
  var EVENTS = [
    { t: "14:27", g: "刚刚", kind: "ok", lbl: "运行完成", ttl: "第 23 轮采集完成，筛出 11 个可用节点",
      body: "本轮共采集 9,547 条原始记录，去重后 4,779 条，TCP 存活 540 条，最终 11 个节点通过真实代理延迟测试。深度探测覆盖全部 11 个节点。",
      meta: [["原始", "9,547"], ["去重", "4,779"], ["TCP", "540"], ["可用", "11"]],
      funnel: [["原始", 9547], ["去重", 4779], ["TCP 存活", 540], ["真实可用", 11]] },
    { t: "14:27", g: "刚刚", kind: "crit", lbl: "告警", ttl: "平均延迟 1282ms 超过阈值 1200ms",
      body: "全部存活节点的平均延迟突破告警阈值，说明当前网络整体拥塞，或可用节点质量下滑。建议观察下轮是否回落。",
      meta: [["阈值", "1200ms"], ["实际", "1282ms"], ["超出", "6.8%"]] },
    { t: "14:27", g: "刚刚", kind: "crit", lbl: "告警", ttl: "可用节点仅 11 个，低于阈值 20",
      body: "节点池水位偏低。免费节点本质是消耗品，单轮采到 11 个可用属于正常波动，但连续多轮低于阈值需要补采或扩充来源。",
      meta: [["当前", "11"], ["阈值", "20"], ["缺口", "9"]] },
    { t: "14:26", g: "刚刚", kind: "info", lbl: "运行", ttl: "第 23 轮采集启动（手动触发）",
      body: "12 个 Telegram 频道 + 6 个 RSS 订阅源开始并发抓取。",
      meta: [["来源", "18"], ["抽样上限", "1,500"]] },
    { t: "13:11", g: "1 小时前", kind: "warn", lbl: "告警", ttl: "可用节点仅 2 个（阈值 20）",
      body: "上一轮跌到 2 个可用，是本日最低点。随后一轮恢复到 11 个，说明波动来自免费节点的自然衰减而非来源失效。",
      meta: [["上轮", "2"], ["本轮", "11"], ["恢复", "+450%"]] },
    { t: "13:10", g: "1 小时前", kind: "ok", lbl: "运行完成", ttl: "第 20 轮采集完成，筛出 2 个可用节点",
      body: "本轮 TCP 存活仅 139 条，明显低于平均的 400+ 条，可能是采集时段网络质量较差。",
      meta: [["原始", "9,547"], ["TCP", "139"], ["可用", "2"]],
      funnel: [["原始", 9547], ["去重", 4300], ["TCP 存活", 139], ["真实可用", 2]] },
    { t: "10:12", g: "4 小时前", kind: "warn", lbl: "来源", ttl: "来源连续失败 2 轮：hope_net",
      body: "该 Telegram 频道最近 2 轮没有抓到任何节点，可能已停止更新或被限流。建议在来源页暂时关闭，避免拖累来源健康度。",
      meta: [["连续失败", "2 轮"], ["历史成功率", "57%"]] },
    { t: "10:10", g: "4 小时前", kind: "ok", lbl: "运行完成", ttl: "第 19 轮采集完成，筛出 1 个可用节点",
      body: "当日最差一轮。9,547 条原始记录只留下 1 个可用节点，筛出率 0.01%。",
      meta: [["原始", "8,773"], ["TCP", "117"], ["可用", "1"]],
      funnel: [["原始", 8773], ["去重", 3883], ["TCP 存活", 117], ["真实可用", 1]] },
    { t: "06:19", g: "8 小时前", kind: "ok", lbl: "运行完成", ttl: "第 18 轮采集完成，筛出 7 个可用节点",
      body: "凌晨时段网络空闲，同样样本量下筛出率明显更高，可作为基准参考。",
      meta: [["原始", "9,399"], ["TCP", "154"], ["可用", "7"]],
      funnel: [["原始", 9399], ["去重", 4159], ["TCP 存活", 154], ["真实可用", 7]] }
  ];

  var KINDNAME = { ok: "运行", warn: "告警", crit: "严重", info: "事件" };

  function evHTML(e) {
    var f = "";
    if (e.funnel) {
      f = '<div class="minif">' + e.funnel.map(function (x, i) {
        return '<div class="c' + (i === 3 ? " hi" : "") + '"><div class="l">' + x[0] + '</div><div class="v">' + x[1].toLocaleString() + "</div></div>";
      }).join("") + "</div>";
    }
    return '<div class="ev-group">'
      + '<div class="ev-gt"><b>' + e.t + "</b>" + e.g + "</div>"
      + '<div class="ev ' + e.kind + '">'
      + '<div class="ev-h"><span class="ttl">' + esc(e.ttl) + "</span>"
      + '<span class="kind ' + e.kind + '">' + KINDNAME[e.kind] + "</span></div>"
      + '<div class="ev-b">' + esc(e.body) + "</div>"
      + '<div class="ev-m">' + e.meta.map(function (m) { return "<span>" + m[0] + " <b>" + m[1] + "</b></span>"; }).join("") + "</div>"
      + f + "</div></div>";
  }

  function stream(filter) {
    var list = EVENTS.filter(function (e) {
      if (!filter || filter === "all") return true;
      if (filter === "run") return e.kind === "ok" || e.lbl === "运行";
      if (filter === "alert") return e.kind === "warn" || e.kind === "crit";
      if (filter === "node") return e.lbl === "运行完成";
      return true;
    });
    $("#flowc").textContent = list.length + " 条事件";
    $("#stream").innerHTML = list.map(evHTML).join("");
  }

  function rightRail() {
    var ser = window.SH.series, mx = Math.max.apply(null, ser.map(function (s) { return s.ok; }));
    var pts = ser.map(function (s, i) {
      var x = i / (ser.length - 1) * 210, y = 50 - (s.ok / mx) * 42;
      return x.toFixed(1) + "," + y.toFixed(1);
    }).join(" ");
    var src = window.SH.srcs.slice(0, 8).map(function (s) {
      return '<div class="srcrow' + (s.c === 0 ? " off" : "") + '">'
        + '<div class="r1"><span class="n">' + esc(s.n) + '</span><span class="v">' + s.c + "</span></div>"
        + '<div class="tr"><i style="width:' + (s.c / 300 * 100).toFixed(1) + '%"></i></div></div>';
    }).join("");

    return '<div class="rg"><div class="gt">Today</div>'
      + '<div class="stat"><span class="l">可用节点</span><span class="v big g">' + K.alive + "</span></div>"
      + '<div class="stat"><span class="l">采集轮次</span><span class="v">9</span></div>'
      + '<div class="stat"><span class="l">原始记录</span><span class="v">9,547</span></div>'
      + '<div class="stat"><span class="l">筛出率</span><span class="v">0.12%</span></div>'
      + '<div class="stat"><span class="l">未处理告警</span><span class="v c">' + K.alerts + "</span></div>"
      + "</div>"
      + '<div class="rg"><div class="gt">Alive · 7d</div>'
      + '<div class="trend"><svg viewBox="0 0 210 56" preserveAspectRatio="none">'
      + '<polyline points="' + pts + '" fill="none" stroke="var(--sig)" stroke-width="1.6"/>'
      + '<polyline points="' + pts + ' 210,56 0,56" fill="rgba(31,111,235,.08)" stroke="none"/></svg></div>'
      + '<div style="display:flex;justify-content:space-between;font-family:var(--mono);font-size:8.5px;color:var(--ink4);margin-top:3px">'
      + "<span>10-29</span><span>10-30</span></div></div>"
      + '<div class="rg"><div class="gt">Sources</div>' + src + "</div>"
      + '<div class="rg"><div class="gt">Pool</div>'
      + '<div class="stat"><span class="l">总计</span><span class="v">32</span></div>'
      + '<div class="stat"><span class="l">收藏</span><span class="v s">' + K.fav + "</span></div>"
      + '<div class="stat"><span class="l">僵死</span><span class="v w">' + K.dead + "</span></div>"
      + '<div class="stat"><span class="l">平均分</span><span class="v">' + K.score + "</span></div>"
      + "</div>";
  }

  $("#nav").addEventListener("click", function (e) {
    var a = e.target.closest("a"); if (!a) return;
    e.preventDefault();
    Array.prototype.forEach.call(this.querySelectorAll("a"), function (x) { x.classList.remove("on"); });
    a.classList.add("on");
    stream(a.dataset.v);
  });
  $("#runBtn").onclick = function () {
    var b = this; b.textContent = "采集中…"; b.classList.add("busy");
    setTimeout(function () { b.textContent = "立即采集"; b.classList.remove("busy"); }, 2400);
  };
  function tick() {
    var d = new Date(), p = function (n) { return String(n).padStart(2, "0"); };
    $("#clk").textContent = p(d.getHours()) + ":" + p(d.getMinutes());
  }
  tick(); setInterval(tick, 30000);
  stream("all");
  $("#railR").innerHTML = rightRail();
})();
