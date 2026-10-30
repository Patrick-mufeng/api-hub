# subhub v2 · 节点控制台

> 私有部署的免费节点工作台。核心不是「节点多」，而是**知道哪个真能用，并且一直盯住它**。

自建的免费节点采集 → 深度探测 → 质量评分 → 收藏锁定 → 订阅分发系统。
前后端一体，SQLite 单文件存储，单机可跑。

---

## 启动

```bat
cd D:\work_file\something\subhub
start.bat          :: 带单实例保护，端口占用会直接提示而不是报 WinError 10048
:: 或
python run_server.py
```

打开 <http://127.0.0.1:8770>

依赖：`fastapi / uvicorn / pydantic / requests / pyyaml`（见 requirements.txt），
节点真实测活需要 `bin/mihomo.exe`（已内置 v1.19.33）。

停止：`stop.bat`。

> 如果 `python run_server.py` 报 `ModuleNotFoundError: No module named 'fastapi'`，
> 说明 fastapi 装在了 user-site（`%APPDATA%\Python\Python3xx\site-packages`）而当前
> 环境拿不到该路径。用 `start.bat` 启动，或先 `pip install -r requirements.txt`。

---

## 它解决什么问题

免费节点池的核心矛盾是**节点多但绝大多数是死的**。实测一轮：

```
原始 8,989  →  去重 4,117  →  TCP 存活 158  →  真实可用 6~10
```

所以这个系统做了四件普通订阅工具不做的事：

1. **两级测活**：TCP 端口连通 → mihomo 真实代理延迟，筛掉 94% 的「端口通但代理不可用」。
2. **深度探测**：给每个节点单独开监听端口，实测下载速度、流媒体/AI 解锁、出口 IP 纯净度。
3. **质量评分**：五维加权 + 置信度校正，把「只测了延迟」和「五维齐全」的节点区分开。
4. **收藏隔离**：验证过好用的节点永久锁定，自动清理冲不掉。

---

## 页面

| 页面 | 作用 |
|---|---|
| **驾驶舱** | 健康度环、四水位 KPI、本轮漏斗、48h 趋势、TOP 节点榜、告警带 |
| **节点池** | 全量检索、地区/协议/等级/解锁筛选、多维排序、批量操作、详情抽屉 |
| **收藏库** | 卡片流陈列锁定资产，僵死节点保留并标红 |
| **监控** | 7 天存活/延迟走势、每轮可用数、来源健康、告警流、节点异动 |
| **来源** | TG 频道与订阅源逐个开关，产量 / 成功率 / 连败次数 |
| **订阅链接** | 多链接、多格式、独立过滤规则（含最低分与等级过滤） |
| **运行记录** | 每轮漏斗、耗时、触发方式、完整日志 |
| **设置** | 调度、测活、深度探测、评分权重、告警与 Webhook、数据维护 |

---

## 五维质量评分

| 维度 | 采集方式 |
|---|---|
| 延迟 | mihomo `/proxies/{name}/delay`，多轮取中位数 |
| 速度 | 通过节点独立出口真实下载，算 Mbps |
| 稳定性 | 近 7 天存活率 60% + 延迟一致性 40% |
| 解锁 | ChatGPT / Netflix / YouTube / TikTok / Disney+ 实际请求判定 |
| 纯净度 | 出口 IP 的 hosting / proxy / ASN 标记 |

```
score = 100 × Σ(wᵢ × normᵢ) / Σwᵢ × confidence
```

- 权重在设置页可调，默认 `25 / 25 / 25 / 15 / 10`
- **缺失维度不参与加权，但会按证据完整度下调置信度**（55%~100%）——
  只测了延迟的节点不会因为「没测速度所以不扣分」而虚高
- 稳定性必须**真测出来**才计入：历史样本 < 4 次时该维度视为缺失（不编造默认值），
  否则会重演「假证据抬高置信度」的老问题（实测假 0.7 能把置信度从 25% 抬到 50%）
- 等级：S ≥ 85，A ≥ 70，B ≥ 55，C ≥ 40，D < 40

---

## 深度探测原理

常见做法是把节点塞进一个策略组测整体延迟，得到的是「平均值」。这里改用**每节点独立监听端口**：

```
临时 mihomo
  ├─ listener L0 : 32001  →  节点 A
  ├─ listener L1 : 32002  →  节点 B
  └─ listener L2 : 32003  →  节点 C
```

然后对每个端口单独发请求，就能精确知道**这一个节点**的出口 IP、真实带宽和解锁情况。
40 个节点大约 1~2 分钟。

---

## 告警

| 规则 | 默认阈值 | 级别 |
|---|---|---|
| 可用节点低于 | 20 | warn / critical |
| 可用数环比跌幅 | > 40% | warn |
| 平均延迟超过 | 1200ms | warn |
| 来源连续失败 | ≥ 2 轮 | warn |
| 收藏节点掉线 | 任一 | warn |
| 本轮运行失败 | 任一 | critical |

**收藏与订阅的联动**：
- 自动收藏有及格线（默认 `auto_vault_min_score = 55`）。设 0 会把低质节点也收进来，
  而收藏又豁免自动清理 → 收藏库越积越多僵尸。
- 收藏节点连续掉线超过 `fav_dead_limit`（默认 3 轮）后**不再进订阅**，
  但仍保留在库里；一旦复活自动回到订阅。

推送：Webhook（JSON），支持自定义模板占位符 `{title} {detail} {level} {time}`，
可带 HMAC-SHA256 签名头 `X-Subhub-Signature`。同一规则有冷却窗口。

---

## 调度

全自动定时，默认每 180 分钟一轮，支持静默时段。服务重启后自动恢复。
设置页可看到下次运行倒计时，也可随时手动触发（不打断调度节奏）。

---

## 数据

- `data/subhub.db` — SQLite 单文件，**直接复制即备份**
- `data/geo_cache.json` — IP → 国家缓存
- `data/ip_cache.json` — IP 情报缓存

保留策略：`node_checks` 明细 7 天，`daily_stats` 日汇总长期，`runs` 最近 200 轮。

---

## 稳定性设计（都是踩过的坑）

**1. 一个坏节点毒死整份配置**
mihomo 是「一个 proxy 解析失败，整份配置作废」。所以：
- 解析阶段就校验 ss cipher 白名单、uuid 格式、**REALITY 的 public-key 长度与 short-id 十六进制合法性**
- 运行时若仍报配置错误，先按日志里的 `proxy N:` 定位剔除；定位不到则二分排查

**2. 跑批时数据库自锁**
主事务持有写锁期间，告警写入另开连接会 `database is locked`。
改为跑批期间告警只进内存队列，事务结束统一落库；同时 WAL + `busy_timeout=60000`。

**3. mihomo 配置里的 name 必须唯一**
mihomo / clash 的代理是**按 name 索引**的（`/proxies/{name}/delay`、
策略组也是按 name 引用）。节点显示名只带 4~6 位指纹前缀，规模一大就会撞名，
轻则测到别人的延迟，重则整份配置失效。所以两处都做了保序去重：
跑批时用 `type + fp[:10]` 并兜底加序号，导出订阅时再统一去重一次。

**4. 二进制/QUIC 节点不能只做 DNS 解析**
hysteria2 / tuic 走 UDP，没有 TCP 握手可测。早期实现只做 `getaddrinfo`，
等于把「域名能解析」当成「节点可用」，漏斗的 tcp_count 被系统性高估。
现在改为真的发一个 UDP 包：收到回包或静默超时（ICMP 可能被过滤）→ 放行，
收到 ICMP port unreachable → 判定死亡，最终仍由 mihomo 真实延迟兜底。

**5. 进程异常退出会留下僵尸 running 行**
跑批在内存线程里跑，进程一挂线程就没了，但 `runs.status` 会永远停在
`running`，影响前端的运行状态判断和告警的环比计算。启动时会统一收尾成
`interrupted`。

**6. 动画把内容卡在不可见**
GSAP 的 `from` 若因后台标签页节流没跑完，内容会一直 opacity:0。
加了 1.6s 看门狗强制恢复可见，并支持 `?static` 参数完全关闭动效。

---

## 注意

- 默认只监听 `127.0.0.1:8770`。**要公网访问必须套 HTTPS 反代并加认证**，否则等于把节点池和订阅 token 白送。
- 免费节点可能有蜜罐、流量审计，**不要用来登录重要账号**。
- 订阅 slug 泄露后立即在订阅页「重建链接」。

---

## 目录结构

```
subhub/
├── app/
│   ├── db.py          # schema / 迁移 / 评分模型
│   ├── parser.py      # URI/YAML 解析、严格校验、反序列化(to_link)
│   ├── engine.py      # 采集 → 测活 → 深度探测 → 入库 → 告警
│   ├── probe.py       # 每节点独立端口的测速/解锁/IP 情报
│   ├── scheduler.py   # 定时调度器
│   ├── notify.py      # Webhook 投递（签名/重试/日志）
│   └── server.py      # FastAPI 路由
├── web/               # 前端（原生 ES Modules + GSAP，无构建步骤）
│   ├── css/           # reset / tokens / layout / components / pages
│   └── js/
│       ├── core.js    # 工具、图标、格式化
│       ├── motion.js  # GSAP 动效系统（含降级）
│       ├── ui.js      # 组件库（图表/抽屉/弹窗/命令面板）
│       ├── link.js    # proxy dict → 分享链接（与 parser.to_link 对称）
│       ├── shell.js   # 路由、轮询、调度状态
│       └── pages/     # 8 个页面
├── bin/mihomo.exe
├── data/
├── docs/PRD.md
├── start.bat / stop.bat
│
├── collect.py         # ⚠️ v1 独立命令行采集器，与服务端无关
├── config.yaml        # ⚠️ 只被 collect.py 读取，服务端配置在数据库里
└── out/               # ⚠️ collect.py 的输出目录，服务端不写这里
```

> **配置在哪里改？** 服务端的一切参数都在「设置」页 → 写入 `data/subhub.db` 的
> `settings` 表。`config.yaml` 是 v1 命令行脚本的配置，改它不影响服务端。
