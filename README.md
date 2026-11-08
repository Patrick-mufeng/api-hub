# API-HUB v3 · 节点工作台

> 私有部署的免费节点工作台。核心主张：**把所有节点摆出来，周期性实测「每个节点能否连通我关心的每个网站、延迟多少」，按延迟排序，稳定的好节点自动收藏并直接可用于订阅。**

采集 → 指纹去重 → 端口预筛 → mihomo 矩阵测试（节点 × 目标网站）→ 自动收藏 → 双订阅分发。
前后端一体，SQLite 单文件存储，单机可跑。

---

## 启动

```bat
cd D:\work_file\something\subhub
start.bat             :: 启动（自动检查环境、缺依赖会询问是否安装）
start.bat /check      :: 只做环境自检，不启动
stop.bat              :: 停止
```

打开 <http://127.0.0.1:8770>

依赖：`fastapi / uvicorn / pydantic / requests / pyyaml`（见 requirements.txt），
真实测活需要 `bin/mihomo.exe`（已内置 v1.19.33）。

---

## 页面

| 页面 | 作用 |
|---|---|
| **主页** | KPI、可用趋势、漏斗、延迟分布、目标连通率、两条订阅链接与导入指引 |
| **节点池** | 全量虚拟滚动表格：节点 × 目标网站延迟矩阵、六维筛选、批量重测、详情抽屉、**导入 / 导出** |
| **收藏库** | 稳定资产卡片流、连败风险提示与移出倒计时、手动锁定/踢出、**整库导出** |
| **日志** | 采集/轮次/收藏/订阅/告警/错误的系统事件流，按类型与级别筛选 |
| **设置** | 调度、测试并发、目标网站管理、来源管理、收藏规则、订阅格式与过滤、告警 Webhook、数据维护 |

---

## 工作原理

```
每轮（默认 60 分钟，实测约 13.6 分钟）：

采集 9,600+ → 指纹去重 4,800 → 全量入库（含死节点）
  → 端口预筛（TCP 握手 / UDP 探测）~1,560
  → mihomo 每节点独立监听端口
  → 节点 × 启用目标 逐一 HTTP GET（并发 40）
  → 连通 = 收到完整 HTTP 响应；延迟 = 总耗时 ms
  → 收藏引擎（严进宽出）→ 告警评估 → 保留策略清理
```

- **目标网站**在设置页自由增删（默认 Google / YouTube / ChatGPT / GitHub），
  每个节点对每个启用的目标各测一次，主页与节点池按目标分列展示。
- **节点池默认按最佳延迟升序**，死节点沉底可筛；连续 14 天未存活的自动清理。

## 自动收藏（严进宽出 + 手动优先）

- **进入**：连续 3 轮（可配）所有启用目标全部连通 → 自动收藏。
- **移出**：连续 3 轮（可配）未全部连通，或距最近一次可用超过 7 天（可配）→ 移出。
- **手动优先**：手动锁定（locked）永不自动移出；手动踢出（banned）永不被自动收回。
- 每一笔进出都写事件日志，日志页可见原因。

## 订阅

| | 实时订阅 | 收藏订阅 |
|---|---|---|
| 内容 | 本轮全部连通节点 | 收藏库中当前连通节点 |
| 排序 | 按延迟升序 | 按延迟升序 |

每条可配输出格式（Clash YAML / V2Ray base64）与过滤（延迟上限、国家、协议、
include/exclude 正则）；链接含 token，泄露后到设置页一键重建。

## 导出 / 导入（把节点打包给别人）

节点池右上角「导出」，收藏库工具栏「导出」，两个入口共用同一个抽屉：

1. **选范围** — 当前筛选结果 / 仅选中 / 全部存活 / 收藏库。范围一变就实时显示
   「将导出 N 个、什么协议、哪些国家」，数量为 0 时下载按钮直接禁用。
2. **选格式** — 按「对方用什么客户端」分组，而不是罗列技术格式：

| 格式 | 给谁用 | 能否再导回 |
|---|---|---|
| `api-hub-json` API-HUB 节点包 | 对方也用本工具 | ✅ 无损，连测试结果一起带走 |
| `clash` / `clash-meta` | Clash Verge / mihomo / FlClash | ✅（`clash` 会丢弃 REALITY，老内核不支持） |
| `singbox` | sing-box / Karing / Hiddify | ✅ |
| `v2ray` / `v2ray-raw` | V2RayN / NekoBox | ✅ |
| `shadowrocket` / `trojan` | Shadowrocket / Trojan-Go | ✅ |
| `surge` / `quantumult` / `loon` | 规则型客户端 | ❌ 单向下发 |
| `csv` | Excel 核对账 | ✅ 含分享链接列 |

3. **下载** — 文件名自带范围与时间戳（`api-hub-vault-20261108-2215.json`），方便对方区分版本。

对方拿到文件后，在节点池「导入 → 选择文件」直接选中即可，不用来回粘贴。
导入是**自动识别**的：节点包 / Clash YAML / sing-box JSON / base64 订阅 / 分享链接 /
本工具的 CSV 都能吃，结果会显示识别到的格式与「新增 / 重复 / 无效」三个数字。

> **为什么节点包要单独存一份 `proxy` 原文**：分享链接扛不住 `alterId`、`skip-cert-verify`、
> `obfs` 这些字段，走一遍 `to_link → parse_uri` 往返，节点会「看起来正常但少参数连不上」。
> 节点包直接存 mihomo proxy dict 原件，是唯一无损的传递方式。

---

## 稳定性设计（都是踩过的坑）

1. **一个坏节点毒死整份配置**：mihomo 一个 proxy 解析失败整份作废。
   解析阶段严格校验（ss cipher 白名单、uuid、**REALITY 的 pk/sid——包括全空的情况**）；
   运行时若配置仍被拒，**按 mihomo 日志二分排查毒节点并隔离**，好节点照常测试。
2. **未测 ≠ 失败**：mihomo 起不来的批次按「未测」处理（冻结连败计数），
   绝不把整批节点判死污染收藏引擎。
3. **mihomo 配置里 name 必须唯一**：mihomo 按 name 索引代理。测活与订阅导出两处都做保序去重。
4. **QUIC 节点不能只做 DNS 解析**：hysteria2/tuic 真的发一个 UDP 包，
   ICMP port unreachable 判死，静默超时放行交 mihomo 兜底。
5. **跑批时数据库自锁**：跑批期间事件/告警进内存队列，事务末统一落库；WAL + busy_timeout。
6. **进程异常退出留僵尸 running 行**：启动时统一收尾成 interrupted。
7. **动画把内容卡在不可见**：GSAP 动效带 1.6s 看门狗强制恢复，`?static` 完全关闭动效。
8. **开发期改了 js/css 不生效**：静态资源带 `Cache-Control: no-cache`，浏览器总是重新验证。
9. **导出不能走分享链接往返**：`to_link → parse_uri` 会静默丢掉 aid / obfs / skip-cert-verify，
   导进来的节点看着正常却连不上。节点包（api-hub-json）直接存 proxy dict 原件。
10. **全新库一打节点池就 500**：`speed_kbps` 列原先只在「测速」时才 ALTER 出来，
    新库没测过速就 500。现在这两列进建表语句，另有 `db._migrate()` 给老库补列。

## 数据

- `data/subhub.db` — SQLite 单文件（设置页可一键 VACUUM 备份到 `data/backups/`）。
  文件名保留旧名 **不是漏改**：改名要动正在使用的库，风险远大于收益；备份文件已按 `api-hub-<时间戳>.db` 命名。
- `data/geo_cache.json` / `ip_cache.json` — IP 地理与情报缓存
- 保留策略：node_checks 7 天，事件 30 天，rounds 200 轮，死节点 14 天

## 注意

- 默认只监听 `127.0.0.1:8770`。**要公网访问必须套 HTTPS 反代并加认证**。
- 免费节点可能有蜜罐、流量审计，**不要用来登录重要账号**。
- 订阅 slug 泄露后立即在设置页「重建链接」。

## 目录结构

```
API-HUB/
├── app/                     # 后端（FastAPI）
│   ├── db.py                # schema / 设置默认值
│   ├── parser.py            # URI/YAML 解析、严格校验
│   ├── collect.py           # TG / 订阅源抓取、IP 地理定位
│   ├── mihomo.py            # mihomo 运行器：N 节点 → N 独立监听端口
│   ├── engine.py            # 采集→预筛→矩阵测试→入库→收藏→告警 主流程
│   ├── vault.py             # 收藏引擎：严进宽出 + 手动 lock/ban
│   ├── subs.py              # 订阅渲染：clash/v2ray 双格式 + 过滤
│   ├── export.py            # 节点导出/导入：多格式渲染 + 自动识别解析
│   ├── scheduler.py         # 定时调度、手动触发、启动恢复
│   ├── notify.py            # Webhook 投递
│   └── server.py            # 路由 + 静态资源
│
├── web/                     # 前端（原生 ES Modules + GSAP，无构建）
│   ├── index.html
│   ├── css/                 # tokens / base / layout / components / pages
│   ├── js/
│   │   ├── core.js          # DOM 工具、API、格式化
│   │   ├── charts.js        # SVG 图表
│   │   ├── vtable.js        # 虚拟滚动表格
│   │   ├── ui.js            # 抽屉/弹窗/Toast/复制框
│   │   ├── export.js        # 导出抽屉：范围预览 + 分组格式 + 下载
│   │   ├── motion.js        # GSAP 克制动效（含降级看门狗）
│   │   ├── shell.js         # 路由、侧栏、调度轮询
│   │   └── pages/           # home / nodes / vault / logs / settings
│   └── assets/              # 字体 + gsap
│
├── bin/mihomo.exe           # 测活引擎（58.5 MB，随仓库提供）
├── data/                    # subhub.db + 缓存（gitignore）
│   ├── subhub.db
│   ├── geo_cache.json / ip_cache.json
│   └── logs/
│
├── docs/
│   ├── v3-需求文档.md        # 当前版本需求
│   └── archive/             # v2 及更早的存档文档
│       ├── PRD.md
│       ├── DESIGN.md
│       └── README-v1.md
│
├── requirements.txt
├── run_server.py
└── start.bat / stop.bat
```

> `web/demos/`、`references/` 是开发期产物（界面方案评审 demo、调研参考项目），
> 已从版本库移除并清理。

## 与 v2 的差异

v2 的五维评分体系（延迟/速度/稳定性/解锁/纯净度 + 置信度）已被摒弃：
评分是黑盒，用户只关心「这个节点能不能打开我在意的网站、多快」。
v3 用节点×目标网站的**连通性矩阵**直接回答这个问题，并以此驱动收藏与订阅。
v2 完整代码保留在 git 历史（fcd4d0a…b819665），文档见 `docs/archive/`。
