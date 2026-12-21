# -*- coding: utf-8 -*-
"""SQLite 存储层 v3：节点×目标矩阵、收藏、订阅、事件流"""
from __future__ import annotations

import json
import sqlite3
import sys
import threading
import time
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "data"
DATA.mkdir(exist_ok=True)
DB = DATA / "subhub.db"

SCHEMA = """
CREATE TABLE IF NOT EXISTS nodes (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  fp           TEXT UNIQUE NOT NULL,
  name         TEXT NOT NULL,
  type         TEXT NOT NULL,
  server       TEXT NOT NULL,
  port         INTEGER NOT NULL,
  cc           TEXT DEFAULT '',
  raw_uri      TEXT DEFAULT '',
  proxy_json   TEXT NOT NULL,
  source_id    INTEGER DEFAULT 0,
  first_seen   REAL NOT NULL,
  last_seen    REAL NOT NULL,
  last_checked REAL DEFAULT 0,
  alive        INTEGER DEFAULT 0,
  best_latency INTEGER,
  per_target   TEXT DEFAULT '',
  fav_status   TEXT,
  fav_reason   TEXT DEFAULT '',
  fav_since    REAL,
  pass_streak  INTEGER DEFAULT 0,
  fail_streak  INTEGER DEFAULT 0,
  last_alive_at REAL DEFAULT 0,
  last_error   TEXT DEFAULT '',
  -- 测速结果（speed.py 写入）。这两列必须建表时就有：全新库第一次打开
  -- 节点池列表会 SELECT speed_kbps，列不存在直接 500
  speed_kbps   INTEGER,
  speed_ts     REAL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_nodes_fav ON nodes(fav_status);
CREATE INDEX IF NOT EXISTS idx_nodes_alive ON nodes(alive);
CREATE INDEX IF NOT EXISTS idx_nodes_cc ON nodes(cc);
CREATE INDEX IF NOT EXISTS idx_nodes_type ON nodes(type);

CREATE TABLE IF NOT EXISTS targets (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  name      TEXT NOT NULL,
  url       TEXT NOT NULL,
  timeout_s INTEGER DEFAULT 5,
  enabled   INTEGER DEFAULT 1,
  sort      INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS node_checks (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  node_id   INTEGER NOT NULL,
  target_id INTEGER NOT NULL,
  round_id  INTEGER DEFAULT 0,
  ts        REAL NOT NULL,
  ok        INTEGER DEFAULT 0,
  latency_ms INTEGER,
  err       TEXT DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_checks_node ON node_checks(node_id, ts);
CREATE INDEX IF NOT EXISTS idx_checks_ts ON node_checks(ts);

CREATE TABLE IF NOT EXISTS rounds (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  started   REAL NOT NULL,
  finished  REAL DEFAULT 0,
  status    TEXT DEFAULT 'running',
  trigger   TEXT DEFAULT 'schedule',
  raw       INTEGER DEFAULT 0,
  uniq      INTEGER DEFAULT 0,
  prescreen INTEGER DEFAULT 0,
  tested    INTEGER DEFAULT 0,
  usable    INTEGER DEFAULT 0,
  log       TEXT DEFAULT '',
  error     TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS events (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  ts       REAL NOT NULL,
  type     TEXT NOT NULL,
  level    TEXT DEFAULT 'info',
  node_id  INTEGER DEFAULT 0,
  round_id INTEGER DEFAULT 0,
  message  TEXT NOT NULL,
  data     TEXT DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_events_ts ON events(ts DESC);

CREATE TABLE IF NOT EXISTS sources (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  kind        TEXT NOT NULL,
  name        TEXT NOT NULL,
  url         TEXT DEFAULT '',
  enabled     INTEGER DEFAULT 1,
  last_fetch  REAL DEFAULT 0,
  ok_streak   INTEGER DEFAULT 0,
  fail_streak INTEGER DEFAULT 0,
  last_count  INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS subs (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  kind    TEXT UNIQUE NOT NULL,
  token   TEXT NOT NULL,
  format  TEXT DEFAULT 'clash',
  filters TEXT DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS alerts (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  ts       REAL NOT NULL,
  level    TEXT DEFAULT 'warn',
  rule     TEXT DEFAULT '',
  title    TEXT NOT NULL,
  detail   TEXT DEFAULT '',
  node_id  INTEGER DEFAULT 0,
  pushed   INTEGER DEFAULT 0,
  push_err TEXT DEFAULT '',
  acked    INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS pushes (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  ts      REAL NOT NULL,
  url     TEXT DEFAULT '',
  ok      INTEGER DEFAULT 0,
  status  INTEGER DEFAULT 0,
  err     TEXT DEFAULT '',
  payload TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
"""

# 全部可在设置页修改的参数及默认值
DEFAULT_SETTINGS = {
    "run_interval_min": 60,
    # 时段限制：只在指定小时区间内自动跑批（避开白天占带宽）
    "sched_window_enabled": 0,
    "sched_window_start": 2,
    "sched_window_end": 6,
    "prescreen_timeout": 3.0,
    # 矩阵测试的全局在途请求数（旧键 test_concurrency 是「线程数」，量纲不同，不复用）
    "probe_concurrency": 400,
    # 每秒最多发起多少次请求。Windows 上临时端口只有 16,384 个、TIME_WAIT 要 4 分钟，
    # 每秒超过约 68 次就会耗尽；36 留了一半余量。0 = 不限（其它系统的默认值）
    "probe_rps": 36 if sys.platform == "win32" else 0,
    "listener_batch": 800,
    # 失败节点降频：连败越多重测越稀，免得每轮全价重测上万个早已死透的节点
    "cold_backoff": 1,
    "tg_pages": 2,
    # 收藏引擎
    "fav_enabled": 1,
    "fav_in_rounds": 3,
    "fav_out_rounds": 3,
    "fav_hard_days": 7,
    # 进入收藏至少要连通几个目标；0 = 全部目标（原口径）
    "fav_min_targets": 0,
    # 清理
    "cleanup_dead_days": 14,
    "checks_retention_days": 7,
    "events_retention_days": 30,
    "rounds_retention": 200,
    # 告警
    "alert_usable_min": 20,
    "alert_drop_pct": 40,
    "alert_avg_latency": 1200,
    "alert_source_fails": 2,
    "alert_cooldown_min": 60,
    "webhook_url": "",
    "webhook_secret": "",
    "webhook_template": "",
    # 运行
    "mihomo_binary": "",
}


_local = threading.local()


def conn() -> sqlite3.Connection:
    """每个线程一条长连接，用完不关。

    之前每次调用都新建连接：WAL 模式下首尾两个连接的建立和关闭会创建再删除
    -wal / -shm 文件，Windows 上（杀毒软件还要扫一遍）一次 10ms 起步，
    一个请求开三条连接就白花 30ms；页缓存也随连接丢弃，下次查询又得重读磁盘。
    所有调用点都是 `with conn() as c:` 成对的事务块（已逐个核对，没有嵌套），
    连接复用不会改变提交语义。"""
    c = getattr(_local, "conn", None)
    if c is not None:
        try:
            c.execute("SELECT 1").fetchone()
            return c
        except sqlite3.ProgrammingError:      # 被谁关掉了：重建
            pass
    c = sqlite3.connect(DB, timeout=60)
    c.row_factory = sqlite3.Row
    c.execute("PRAGMA journal_mode=WAL")
    c.execute("PRAGMA busy_timeout=60000")
    c.execute("PRAGMA synchronous=NORMAL")
    # 32MB 页缓存：一轮要写几万行明细，索引页能留在内存里就不用反复回读磁盘
    c.execute("PRAGMA cache_size=-32000")
    c.execute("PRAGMA temp_store=MEMORY")
    _local.conn = c
    return c


def _migrate(c) -> None:
    """给老库补新增列（SQLite 加列是轻量且幂等的操作）。"""
    cols = {r[1] for r in c.execute("PRAGMA table_info(nodes)")}
    for name, ddl in (("speed_kbps", "INTEGER"), ("speed_ts", "REAL DEFAULT 0")):
        if name not in cols:
            c.execute(f"ALTER TABLE nodes ADD COLUMN {name} {ddl}")
    # rounds.stats：一轮的统计快照（各阶段耗时、每目标连通数…）。
    # 总览页读这一列，不用再去扫 node_checks（500 万行全表扫描要 4 秒）
    rcols = {r[1] for r in c.execute("PRAGMA table_info(rounds)")}
    if "stats" not in rcols:
        c.execute("ALTER TABLE rounds ADD COLUMN stats TEXT DEFAULT ''")


def init():
    with conn() as c:
        c.executescript(SCHEMA)
        _migrate(c)
        for k, v in DEFAULT_SETTINGS.items():
            c.execute("INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)", (k, str(v)))
        if not c.execute("SELECT COUNT(*) FROM targets").fetchone()[0]:
            for i, (name, url) in enumerate([
                ("Google", "https://www.google.com/generate_204"),
                ("YouTube", "https://www.youtube.com/generate_204"),
                ("ChatGPT", "https://chat.openai.com/cdn-cgi/trace"),
                ("GitHub", "https://github.com/generate_204"),
            ]):
                c.execute("INSERT INTO targets(name,url,timeout_s,enabled,sort) VALUES(?,?,5,1,?)",
                          (name, url, i))
        if not c.execute("SELECT COUNT(*) FROM sources").fetchone()[0]:
            for ch in ("VmessProtocol", "ShadowProxy66", "v2ray_share"):
                c.execute("INSERT INTO sources(kind,name,enabled) VALUES('tg',?,1)", (ch,))
        if not c.execute("SELECT COUNT(*) FROM subs").fetchone()[0]:
            import secrets
            for kind in ("realtime", "vault"):
                c.execute("INSERT INTO subs(kind,token,format,filters) VALUES(?,?,?,?)",
                          (kind, secrets.token_urlsafe(16), "clash", "{}"))
        c.commit()


def _cast(key: str, v: str):
    if key in DEFAULT_SETTINGS:
        d = DEFAULT_SETTINGS[key]
        try:
            return type(d)(v)
        except (ValueError, TypeError):
            return d
    return v


def get_settings() -> dict:
    out = {k: _cast(k, v) for k, v in DEFAULT_SETTINGS.items()}
    with conn() as c:
        for r in c.execute("SELECT key,value FROM settings"):
            out[r["key"]] = _cast(r["key"], r["value"])
    return out


def get_setting(key: str, default=None):
    with conn() as c:
        row = c.execute("SELECT value FROM settings WHERE key=?", (key,)).fetchone()
    return _cast(key, row["value"]) if row else default


def set_settings(items: dict):
    with conn() as c:
        for k, v in items.items():
            if k in DEFAULT_SETTINGS:
                c.execute("INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)", (k, str(v)))
        c.commit()


def log_event(type_: str, message: str, level: str = "info",
              node_id: int = 0, round_id: int = 0, data: str = ""):
    """事件流落库。跑批期间请用 engine 的队列版（避免写锁竞争）"""
    with conn() as c:
        c.execute("INSERT INTO events(ts,type,level,node_id,round_id,message,data) VALUES(?,?,?,?,?,?,?)",
                  (time.time(), type_, level, node_id, round_id, message[:500], data[:2000]))
        c.commit()
