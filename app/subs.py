# -*- coding: utf-8 -*-
"""订阅分发：实时 / 收藏两条常驻链接，格式与过滤

输出格式：clash（Clash/mihomo YAML）、v2ray（分享链接逐行 base64）。
过滤条件（filters JSON）：max_latency（ms 上限）、countries（[]为不限）、
types（协议）、include / exclude（节点名正则）。输出按延迟升序。
"""
from __future__ import annotations

import base64
import json
import re
import secrets

import yaml

from . import db, parser

FORMATS = ("clash", "v2ray")


def apply_filters(nodes: list[dict], filters: dict) -> list[dict]:
    max_lat = filters.get("max_latency") or None
    try:
        max_lat = int(max_lat) if max_lat else None
    except (TypeError, ValueError):
        max_lat = None
    countries = {c.upper() for c in (filters.get("countries") or []) if c}
    types = {t.lower() for t in (filters.get("types") or []) if t}
    inc = (filters.get("include") or "").strip()
    exc = (filters.get("exclude") or "").strip()
    try:
        inc_re = re.compile(inc, re.I) if inc else None
        exc_re = re.compile(exc, re.I) if exc else None
    except re.error:
        inc_re = exc_re = None

    out = []
    for n in nodes:
        if max_lat and (n["best_latency"] or 10 ** 9) > max_lat:
            continue
        if countries and (n["cc"] or "").upper() not in countries:
            continue
        if types and n["type"].lower() not in types:
            continue
        if inc_re and not inc_re.search(n["name"] or ""):
            continue
        if exc_re and exc_re.search(n["name"] or ""):
            continue
        out.append(n)
    out.sort(key=lambda x: (x["best_latency"] if x["best_latency"] is not None else 10 ** 9, x["id"]))
    return out


def _display_name(n: dict, used: set[str]) -> str:
    base = f"{(n['cc'] or 'NA').upper()} · {n['fp'][:4]}" if n.get("fp") else (n["name"] or "node")
    base = re.sub(r'[\\/"\']', "", base)[:40] or "node"
    name = base
    i = 2
    while name in used:  # mihomo 按 name 索引，必须唯一
        name = f"{base} {i}"
        i += 1
    used.add(name)
    return name


def to_clash(nodes: list[dict]) -> str:
    proxies = []
    used: set[str] = set()
    names = []
    for n in nodes:
        p = json.loads(n["proxy_json"])
        p["name"] = _display_name(n, used)
        names.append(p["name"])
        proxies.append(p)
    if not proxies:
        proxies, names = [], []
    cfg = {
        "mixed-port": 7890,
        "allow-lan": False,
        "mode": "rule",
        "log-level": "info",
        "proxies": proxies,
        "proxy-groups": [],
        "rules": ["MATCH,PROXY"],
    }
    if names:
        cfg["proxy-groups"] = [
            {"name": "PROXY", "type": "select", "proxies": ["AUTO"] + names},
            {"name": "AUTO", "type": "url-test", "proxies": names,
             "url": "http://www.gstatic.com/generate_204", "interval": 300,
             "tolerance": 50},
        ]
    return yaml.safe_dump(cfg, allow_unicode=True, sort_keys=False)


def to_v2ray(nodes: list[dict]) -> str:
    used: set[str] = set()
    lines = []
    for n in nodes:
        p = json.loads(n["proxy_json"])
        p["name"] = _display_name(n, used)
        link = parser.to_link(p)
        if link:
            lines.append(link)
    return base64.b64encode("\n".join(lines).encode()).decode()


def render(kind: str) -> tuple[str, str, str]:
    """返回 (body, content_type, filename)。节点集：
    realtime = 本轮全部连通节点；vault = 收藏库（active + locked）当前连通节点。"""
    cfg = db.get_settings()
    with db.conn() as c:
        sub = c.execute("SELECT * FROM subs WHERE kind=?", (kind,)).fetchone()
        if not sub:
            return "# 未知订阅", "text/plain", "sub.txt"
        filters = json.loads(sub["filters"] or "{}")
        if kind == "realtime":
            rows = c.execute("SELECT * FROM nodes WHERE alive=1").fetchall()
        else:
            rows = c.execute(
                "SELECT * FROM nodes WHERE alive=1 AND fav_status IN ('active','locked')").fetchall()
    nodes = [dict(r) for r in rows]
    nodes = apply_filters(nodes, filters)
    fmt = sub["format"]
    if fmt == "v2ray":
        return to_v2ray(nodes), "text/plain; charset=utf-8", f"subhub-{kind}.txt"
    return to_clash(nodes), "text/yaml; charset=utf-8", f"subhub-{kind}.yaml"


def retoken(kind: str) -> str:
    token = secrets.token_urlsafe(16)
    with db.conn() as c:
        c.execute("UPDATE subs SET token=? WHERE kind=?", (token, kind))
        c.commit()
    return token


def update_sub(kind: str, fmt: str, filters: dict) -> bool:
    if fmt not in FORMATS:
        return False
    with db.conn() as c:
        c.execute("UPDATE subs SET format=?,filters=? WHERE kind=?",
                  (fmt, json.dumps(filters, ensure_ascii=False), kind))
        c.commit()
    return True
