# -*- coding: utf-8 -*-
"""SQLite 存储层 —— v2：节点质量、履历、告警、调度"""
from __future__ import annotations

import json
import secrets
import sqlite3
import time
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "data"
DATA.mkdir(exist_ok=True)
DB = DATA / "subhub.db"

SCHEMA = """
CREATE TABLE IF NOT EXISTS nodes (
  fp           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  type         TEXT NOT NULL,
  server       TEXT NOT NULL,
  port         INTEGER NOT NULL,
  cc           TEXT DEFAULT '',
  delay        INTEGER DEFAULT 0,
  speed        REAL DEFAULT 0,          -- Mbps
  proxy        TEXT NOT NULL,
  source       TEXT DEFAULT '',
  alive_streak INTEGER DEFAULT 0,
  dead_streak  INTEGER DEFAULT 0,
  favorite     INTEGER DEFAULT 0,
  blocked      INTEGER DEFAULT 0,
  note         TEXT DEFAULT '',
  tags         TEXT DEFAULT '',
  first_seen   REAL NOT NULL,
  last_alive   REAL DEFAULT 0,
  last_checked REAL DEFAULT 0,
  -- v2
  score        REAL DEFAULT 0,          -- 综合分 0-100
  s_latency    REAL DEFAULT 0,          -- 各维度 0-1
  s_speed      REAL DEFAULT 0,
  s_stability  REAL DEFAULT 0,
  s_unlock     REAL DEFAULT 0,
  s_purity     REAL DEFAULT 0,
  unlock_json  TEXT DEFAULT '',         -- {"chatgpt":true,...}
  ip_info      TEXT DEFAULT '',         -- {"ip":"","asn":"","isp":"","hosting":1,"proxy":0}
  speed_at     REAL DEFAULT 0,
  deep_at      REAL DEFAULT 0,          -- 上次深度探测时间
  quality_at   REAL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_nodes_cc ON nodes(cc);
CREATE INDEX IF NOT EXISTS idx_nodes_fav ON nodes(favorite);

-- 每次测活的单节点明细（保留 7 天）
CREATE TABLE IF NOT EXISTS node_checks (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  fp       TEXT NOT NULL,
  run_id   INTEGER DEFAULT 0,
  ts       REAL NOT NULL,
  ok       INTEGER DEFAULT 0,
  delay    INTEGER DEFAULT 0,
  speed    REAL DEFAULT 0,
  score    REAL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_checks_fp ON node_checks(fp, ts);
CREATE INDEX IF NOT EXISTS idx_checks_ts ON node_checks(ts);

-- 日汇总（长期）
CREATE TABLE IF NOT EXISTS daily_stats (
  day       TEXT PRIMARY KEY,   -- YYYY-MM-DD
  alive     INTEGER DEFAULT 0,
  total     INTEGER DEFAULT 0,
  avg_delay INTEGER DEFAULT 0,
  avg_score REAL DEFAULT 0,
  new_nodes INTEGER DEFAULT 0,
  lost      INTEGER DEFAULT 0,
  runs      INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS sources (
  id       TEXT PRIMARY KEY,
  kind     TEXT NOT NULL,
  name     TEXT NOT NULL,
  url      TEXT DEFAULT '',
  enabled  INTEGER DEFAULT 1,
  last_run REAL DEFAULT 0,
  last_count INTEGER DEFAULT 0,
  last_ok  INTEGER DEFAULT 0,
  note     TEXT DEFAULT '',
  -- v2
  ok_streak   INTEGER DEFAULT 0,
  fail_streak INTEGER DEFAULT 0,
  total_count INTEGER DEFAULT 0,
  total_runs  INTEGER DEFAULT 0,
  total_ok    INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS tokens (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  slug       TEXT UNIQUE NOT NULL,
  fmt        TEXT DEFAULT 'clash',
  ccs        TEXT DEFAULT '',
  exclude    TEXT DEFAULT '',
  types      TEXT DEFAULT '',
  limit_n    INTEGER DEFAULT 0,
  sort       TEXT DEFAULT 'delay',
  include_fav INTEGER DEFAULT 1,
  enabled    INTEGER DEFAULT 1,
  hits       INTEGER DEFAULT 0,
  last_hit   REAL DEFAULT 0,
  created    REAL NOT NULL,
  -- v2
  min_score  REAL DEFAULT 0,
  grades     TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS runs (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  started    REAL NOT NULL,
  finished   REAL DEFAULT 0,
  status     TEXT DEFAULT 'running',
  raw_count  INTEGER DEFAULT 0,
  uniq_count INTEGER DEFAULT 0,
  tcp_count  INTEGER DEFAULT 0,
  live_count INTEGER DEFAULT 0,
  log        TEXT DEFAULT '',
  -- v2
  trigger    TEXT DEFAULT 'manual',   -- manual | schedule
  deep_count INTEGER DEFAULT 0,
  score_avg  REAL DEFAULT 0,
  error      TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS alerts (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  ts       REAL NOT NULL,
  level    TEXT DEFAULT 'warn',      -- info | warn | critical
  rule     TEXT DEFAULT '',
  title    TEXT NOT NULL,
  detail   TEXT DEFAULT '',
  fp       TEXT DEFAULT '',
  acked    INTEGER DEFAULT 0,
  pushed   INTEGER DEFAULT 0,
  push_err TEXT DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_alerts_ts ON alerts(ts);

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
  k TEXT PRIMARY KEY,
  v TEXT
);
"""

# v1 表缺的列 → 自动补
MIGRATIONS: dict[str, list[tuple[str, str]]] = {
    "nodes": [
        ("score", "REAL DEFAULT 0"), ("s_latency", "REAL DEFAULT 0"), ("s_speed", "REAL DEFAULT 0"),
        ("s_stability", "REAL DEFAULT 0"), ("s_unlock", "REAL DEFAULT 0"), ("s_purity", "REAL DEFAULT 0"),
        ("unlock_json", "TEXT DEFAULT ''"), ("ip_info", "TEXT DEFAULT ''"),
        ("speed_at", "REAL DEFAULT 0"), ("deep_at", "REAL DEFAULT 0"), ("quality_at", "REAL DEFAULT 0"),
    ],
    "sources": [
        ("ok_streak", "INTEGER DEFAULT 0"), ("fail_streak", "INTEGER DEFAULT 0"),
        ("total_count", "INTEGER DEFAULT 0"), ("total_runs", "INTEGER DEFAULT 0"),
        ("total_ok", "INTEGER DEFAULT 0"),
    ],
    "tokens": [("min_score", "REAL DEFAULT 0"), ("grades", "TEXT DEFAULT ''")],
    "runs": [
        ("trigger", "TEXT DEFAULT 'manual'"), ("deep_count", "INTEGER DEFAULT 0"),
        ("score_avg", "REAL DEFAULT 0"), ("error", "TEXT DEFAULT ''"),
    ],
}


def conn() -> sqlite3.Connection:
    # timeout=60：跑批时写入密集，短超时会直接 database is locked
    c = sqlite3.connect(DB, timeout=60, check_same_thread=False)
    c.row_factory = sqlite3.Row
    c.execute("PRAGMA journal_mode=WAL")
    c.execute("PRAGMA synchronous=NORMAL")
    c.execute("PRAGMA busy_timeout=60000")
    c.execute("PRAGMA wal_autocheckpoint=512")
    return c


def init():
    with conn() as c:
        c.executescript(SCHEMA)
        for table, cols in MIGRATIONS.items():
            have = {r["name"] for r in c.execute(f"PRAGMA table_info({table})").fetchall()}
            for name, ddl in cols:
                if name not in have:
                    c.execute(f"ALTER TABLE {table} ADD COLUMN {name} {ddl}")
        if not c.execute("SELECT 1 FROM sources LIMIT 1").fetchone():
            for ch in ["bpjzx2", "aifenxiang2020", "FreeV2rayCom", "proxy_mtm",
                       "freakConfig", "hope_net", "dailyv2ray", "allv2ray",
                       "ShadowsocksM", "ServerNett", "aliyosgraphy", "v2rayng_config"]:
                c.execute("INSERT INTO sources(id,kind,name,url,enabled) VALUES(?,?,?,?,1)",
                          (f"tg:{ch}", "tg", ch, ""))
            feeds = [
                ("tgparse-mixed", "https://raw.githubusercontent.com/Surfboardv2ray/TGParse/main/splitted/mixed"),
                ("tgparse-hy2", "https://raw.githubusercontent.com/Surfboardv2ray/TGParse/main/python/hysteria2"),
                ("snakem982", "https://raw.githubusercontent.com/snakem982/proxypool/main/source/v2ray-2.txt"),
                ("ss-collector", "https://raw.githubusercontent.com/lagzian/SS-Collector/main/configs/subscription-all.b64"),
                ("ripaojiedian", "https://raw.githubusercontent.com/ripaojiedian/freenode/main/clash"),
                ("shaoyouvip", "https://raw.githubusercontent.com/shaoyouvip/free/refs/heads/main/all.yaml"),
            ]
            for n, u in feeds:
                c.execute("INSERT INTO sources(id,kind,name,url,enabled) VALUES(?,?,?,?,1)",
                          (f"feed:{n}", "feed", n, u))
        c.commit()


DEFAULTS = {
    # 调度
    "auto_enabled": "1", "auto_interval": "180", "quiet_start": "", "quiet_end": "",
    # 采集
    "max_candidates": "1500", "tg_pages": "2",
    # 测活
    "tcp_timeout": "3.0", "tcp_concurrency": "100", "test_concurrency": "32",
    "max_delay": "3000", "test_timeout_ms": "5000", "mihomo_binary": "",
    "test_url": "http://www.gstatic.com/generate_204",
    # 深度探测
    "deep_enable": "1", "deep_top_n": "40", "speed_enable": "1",
    "speed_url": "https://speed.cloudflare.com/__down?bytes=2000000",
    "speed_bytes": "2000000", "speed_timeout": "15",
    "unlock_enable": "1", "purity_enable": "1",
    # 评分权重
    "w_latency": "25", "w_speed": "25", "w_stability": "25", "w_unlock": "15", "w_purity": "10",
    # 收藏与清理
    # auto_vault_min_score 默认 0 时，任何连续活 3 轮的节点都会被自动收进收藏，
    # 于是收藏库塞满低质节点、且收藏豁免清理 → 越积越多僵尸。
    # 默认给个及格线（B 级下限 55），低于它的节点不自动进收藏。
    "auto_vault_streak": "3", "auto_vault_min_score": "55", "dead_purge_streak": "3",
    # 收藏节点连续掉线超过这个轮数就不再进订阅（仍保留在库里，复活后自动回来）
    "fav_dead_limit": "3",
    # 告警
    "alert_min_alive": "20", "alert_drop_pct": "40", "alert_max_delay": "1200",
    "alert_source_fails": "2", "alert_fav_offline": "1",
    "webhook_url": "", "webhook_secret": "", "webhook_template": "",
    "alert_cooldown": "60",
}


def get_settings() -> dict:
    with conn() as c:
        rows = c.execute("SELECT k,v FROM settings").fetchall()
    d = dict(DEFAULTS)
    d.update({r["k"]: r["v"] for r in rows})
    return d


def set_settings(d: dict):
    with conn() as c:
        for k, v in d.items():
            c.execute("INSERT INTO settings(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v",
                      (k, str(v)))
        c.commit()


def new_slug() -> str:
    return secrets.token_urlsafe(12).replace("-", "").replace("_", "")[:16]


# ---------------- 质量评分 ----------------
GRADES = [(85, "S"), (70, "A"), (55, "B"), (40, "C"), (0, "D")]


def grade_of(score: float) -> str:
    for th, g in GRADES:
        if score >= th:
            return g
    return "D"


def compute_score(row: dict, w: dict) -> tuple[float, dict]:
    """五维归一化后加权。

    关键设计：**没测 ≠ 满分**。缺失维度不参与加权（避免拉低），
    但会用「置信度」把最终分往下压，让"证据齐全的节点"排在"只测了延迟的节点"前面。
    """
    def num(v, d=0.0):
        try:
            return float(v or d)
        except Exception:
            return d

    dims: list[tuple[str, float | None]] = []

    delay = num(row.get("delay"))
    if delay > 0:
        dims.append(("latency", max(0.0, min(1.0, 1.0 - (delay - 80) / 1500.0))))
    else:
        dims.append(("latency", None))

    speed = num(row.get("speed"))
    dims.append(("speed", max(0.0, min(1.0, speed / 25.0))) if speed > 0 else ("speed", None))

    stab = row.get("s_stability")
    dims.append(("stability", max(0.0, min(1.0, num(stab))) if stab not in (None, "") else None))

    unl = row.get("unlock_json")
    if unl:
        try:
            u = json.loads(unl)
            if u:
                dims.append(("unlock", sum(1 for v in u.values() if v) / len(u)))
            else:
                dims.append(("unlock", None))
        except Exception:
            dims.append(("unlock", None))
    else:
        dims.append(("unlock", None))

    ipi = row.get("ip_info")
    if ipi:
        try:
            info = json.loads(ipi)
            # 纯净度：非机房 + 未被标记代理 + 有 ASN
            p = 0.45
            if not int(info.get("hosting") or 0):
                p += 0.3
            if not int(info.get("proxy") or 0):
                p += 0.2
            if info.get("asn"):
                p += 0.05
            dims.append(("purity", max(0.0, min(1.0, p))))
        except Exception:
            dims.append(("purity", None))
    else:
        dims.append(("purity", None))

    total_w = 0.0
    acc = 0.0
    detail = {}
    for key, val in dims:
        detail[key] = None if val is None else round(val, 3)
        if val is None:
            continue
        wt = num(w.get("w_" + key, 20))
        acc += val * wt
        total_w += wt
    raw = (acc / total_w) if total_w > 0 else 0.0

    # 置信度：测得越全，分越可信。缺 3 维以上直接打 6 折。
    all_w = sum(num(w.get("w_" + k)) for k in ("latency", "speed", "stability", "unlock", "purity"))
    conf = (total_w / all_w) if all_w > 0 else 0.0
    confidence = 0.55 + 0.45 * conf  # 55% ~ 100%
    score = raw * 100.0 * confidence

    # 硬约束：活着但延迟极差，分数不该高
    if delay > 2000:
        score *= 0.8
    return round(score, 1), {**detail, "confidence": round(conf, 3)}
