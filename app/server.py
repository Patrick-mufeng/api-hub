# -*- coding: utf-8 -*-
"""FastAPI 路由 v3：REST API + 订阅下载 + 静态前端"""
from __future__ import annotations

import base64
import json
import yaml
import shutil
import time
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.staticfiles import StaticFiles

from . import db, engine, notify, scheduler, subs, vault, collect, parser, speed, qr

WEB = Path(__file__).resolve().parent.parent / "web"
app = FastAPI(title="subhub v3", docs_url=None, redoc_url=None)

# 当前请求上下文：二维码接口需要知道对外的 host（局域网扫码）
from contextvars import ContextVar
_current_request: ContextVar = ContextVar("current_request", default=None)


@app.middleware("http")
async def track_request(request: Request, call_next):
    """把当前请求挂到 contextvar，供二维码接口推断对外地址（局域网扫码）"""
    _current_request.set(request)
    return await call_next(request)


@app.middleware("http")
async def no_cache_static(request: Request, call_next):
    """静态资源强制不缓存。

    之前只设 no-cache，浏览器仍可能用本地副本（缺 ETag/Last-Modified 时
    重新验证会退化成直接用缓存），表现为改了 css/js 但页面没变化。
    这里同时禁掉强缓存与中间缓存，并显式声明 must-revalidate。
    """
    resp = await call_next(request)
    p = request.url.path
    if p.startswith(("/js/", "/css/", "/assets/")) or p == "/" or p.endswith(".html"):
        resp.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
        resp.headers["Pragma"] = "no-cache"
        resp.headers["Expires"] = "0"
    return resp


@app.on_event("startup")
def _startup():
    db.init()
    scheduler.start()


# ---------------- 总览 ----------------
@app.get("/api/overview")
def overview():
    with db.conn() as c:
        kpi = {
            "nodes_total": c.execute("SELECT COUNT(*) FROM nodes").fetchone()[0],
            "alive": c.execute("SELECT COUNT(*) FROM nodes WHERE alive=1").fetchone()[0],
            "vault": c.execute("SELECT COUNT(*) FROM nodes WHERE fav_status IN ('active','locked')").fetchone()[0],
            "sources": c.execute("SELECT COUNT(*) FROM sources WHERE enabled=1").fetchone()[0],
        }
        last = c.execute("SELECT * FROM rounds WHERE status='done' ORDER BY id DESC LIMIT 1").fetchone()
        last_round = dict(last) if last else None
        if last_round:
            last_round["started"] = last_round["started"]
        trend = [dict(r) for r in c.execute(
            """SELECT started, usable FROM rounds WHERE status='done'
               ORDER BY started DESC LIMIT 56""")]
        countries = [dict(r) for r in c.execute(
            """SELECT cc, COUNT(*) n FROM nodes WHERE alive=1 AND cc<>''
               GROUP BY cc ORDER BY n DESC LIMIT 12""")]
        lat_hist = [dict(r) for r in c.execute(
            """SELECT CASE WHEN best_latency<200 THEN '0-200'
                           WHEN best_latency<400 THEN '200-400'
                           WHEN best_latency<800 THEN '400-800'
                           WHEN best_latency<1500 THEN '800-1500'
                           ELSE '1500+' END bucket, COUNT(*) n
               FROM nodes WHERE alive=1 AND best_latency IS NOT NULL GROUP BY bucket""")]
        targets = [dict(r) for r in c.execute(
            "SELECT id,name,url,enabled,timeout_s FROM targets ORDER BY sort,id")]
        # 每目标连通率：两种口径
        #   rate       —— 最近一轮该目标 ok / 全轮实测数（含死节点，全网成功率）
        #   alive_rate —— 存活节点中该目标 ok 的比例（我能不能用）
        last_rid = last["id"] if last else 0
        rates = {r["target_id"]: r["rate"] for r in c.execute(
            """SELECT target_id, ROUND(100.0*SUM(ok)/COUNT(*),1) rate FROM node_checks
               WHERE round_id=? GROUP BY target_id""", (last_rid,))}
        alive_rates = {}
        for t in targets:
            row = c.execute(
                """SELECT SUM(CASE WHEN json_extract(per_target,'$.'||?||'.ok')=1
                                   THEN 1 ELSE 0 END) ok, COUNT(*) total
                   FROM nodes WHERE alive=1 AND per_target<>''""",
                (str(t["id"]),)).fetchone()
            alive_rates[t["id"]] = round(100.0 * (row["ok"] or 0) / row["total"], 1) if row["total"] else None
        for t in targets:
            t["rate"] = rates.get(t["id"])
            t["alive_rate"] = alive_rates.get(t["id"])
        funnel = {k: last_round[k] if last_round else 0
                  for k in ("raw", "uniq", "prescreen", "tested", "usable")}
        alerts = [dict(r) for r in c.execute(
            "SELECT ts,level,title FROM alerts WHERE acked=0 ORDER BY id DESC LIMIT 8")]
    nxt = scheduler.next_run_at()
    return {
        "kpi": kpi, "last_round": last_round, "trend": list(reversed(trend)),
        "countries": countries, "lat_hist": lat_hist, "targets": targets,
        "funnel": funnel, "alerts": alerts,
        "next_run_in": max(0, int(nxt - time.time())),
        "state": engine.get_state(),
    }


# ---------------- 节点 ----------------
@app.get("/api/nodes")
def list_nodes(alive: str = "", fav: str = "", cc: str = "", type: str = "",
               target: int = 0, q: str = "", sort: str = "best", dir: str = "asc"):
    where, args = [], []
    if alive == "1":
        where.append("alive=1")
    elif alive == "0":
        where.append("alive=0")
    if fav == "1":
        where.append("fav_status IN ('active','locked')")
    elif fav == "banned":
        where.append("fav_status='banned'")
    if cc:
        where.append("cc=?")
        args.append(cc.upper())
    if type:
        where.append("type=?")
        args.append(type)
    if target:
        where.append("CAST(per_target AS TEXT) LIKE ?")
        args.append(f'%"{target}": {{"ok": 1%')
    if q:
        where.append("(name LIKE ? OR server LIKE ?)")
        args += [f"%{q}%", f"%{q}%"]
    w = ("WHERE " + " AND ".join(where)) if where else ""
    sort_col = {"best": "best_latency", "checked": "last_checked", "name": "name",
                "streak": "pass_streak"}.get(sort, "best_latency")
    d = "DESC" if dir == "desc" else "ASC"
    if sort_col == "best_latency":
        order = f"best_latency IS NULL, best_latency {d}"
    else:
        order = f"{sort_col} {d}"
    # 列表页只取表格需要的列：proxy_json/raw_uri 动辄数 KB，全量拉会到 5MB+
    # 详情抽屉走 /api/nodes/{id}，那里才带完整配置
    NODE_LIST_COLS = (
    "id,fp,name,type,server,port,cc,alive,best_latency,per_target,"
    "fav_status,fav_reason,fav_since,pass_streak,fail_streak,"
    "last_checked,last_alive_at,last_seen,first_seen,last_error,"
    "speed_kbps,speed_ts")
    with db.conn() as c:
        nodes = [dict(r) for r in c.execute(
            f"SELECT {NODE_LIST_COLS} FROM nodes {w} ORDER BY {order}, id LIMIT 20000", args)]
        types = [r["type"] for r in c.execute("SELECT DISTINCT type FROM nodes ORDER BY type")]
        ccs = [r["cc"] for r in c.execute(
            "SELECT DISTINCT cc FROM nodes WHERE cc<>'' ORDER BY cc")]
        targets = [dict(r) for r in c.execute(
            "SELECT id,name,url,enabled FROM targets ORDER BY sort,id")]
    for n in nodes:
        n["per_target"] = json.loads(n["per_target"]) if n["per_target"] else {}
    return {"nodes": nodes, "types": types, "ccs": ccs, "targets": targets}


@app.post("/api/nodes/import")
async def nodes_import(req: Request):
    """手动导入：粘贴分享链接 / 订阅内容 / 单条 JSON，无需等 TG 采集。

    支持：
      - 单条或多条分享链接（vmess:// vless:// trojan:// ss:// hy2:// tuic://）
      - base64 编码的订阅内容（自动识别）
      - Clash YAML 的 proxies 段
      - 原始 JSON（proxy dict）
    返回去重后的新增数量与被拒数量。
    """
    b = await req.json()
    text = (b.get("text") or "").strip()
    if not text:
        raise HTTPException(400, "内容为空")

    uris: list[str] = []
    # 1) 直接是链接
    if "://" in text and not text.startswith("{"):
        uris = parser.URI_RE.findall(text)
        # 可能是 base64 订阅
        if not uris:
            try:
                dec = base64.b64decode(text + "=" * (-len(text) % 4)).decode("utf-8", "ignore")
                uris = parser.URI_RE.findall(dec)
            except Exception:
                pass
    # 2) JSON / Clash YAML
    if not uris:
        if text.startswith("{"):
            try:
                obj = json.loads(text)
                if isinstance(obj, dict) and "proxies" in obj:
                    for pr in obj["proxies"]:
                        u = parser.to_link(pr)
                        if u:
                            uris.append(u)
                elif isinstance(obj, list):
                    for pr in obj:
                        u = parser.to_link(pr)
                        if u:
                            uris.append(u)
                else:
                    u = parser.to_link(obj)
                    if u:
                        uris.append(u)
            except Exception:
                pass
        else:
            # 3) 当作 base64 再试一次
            try:
                dec = base64.b64decode(text + "=" * (-len(text) % 4)).decode("utf-8", "ignore")
                uris = parser.URI_RE.findall(dec)
            except Exception:
                pass
            # 4) Clash YAML
            if not uris:
                try:
                    obj = yaml.safe_load(text)
                    for pr in (obj or {}).get("proxies") or []:
                        u = parser.to_link(pr)
                        if u:
                            uris.append(u)
                except Exception:
                    pass

    if not uris:
        raise HTTPException(400, "没解析出任何节点，请检查格式")

    # 解析 → 去重 → 入库
    found: dict[str, tuple[str, dict]] = {}
    bad = 0
    for u in uris:
        p = parser.parse_uri(u)
        if not p:
            bad += 1
            continue
        ok, _msg = parser.validate_proxy(p)
        if not ok:
            bad += 1
            continue
        fp = parser.fingerprint(p)
        if fp not in found:
            found[fp] = (u, p)

    with db.conn() as c:
        existing = {r["fp"] for r in c.execute("SELECT fp FROM nodes")}
    new_fps = [fp for fp in found if fp not in existing]
    dup = len(found) - len(new_fps)

    added = 0
    if new_fps:
        # 地理定位（命中缓存则秒回）
        servers = [str(found[fp][1].get("server") or "") for fp in new_fps]
        try:
            geo = collect.geo_lookup(servers, lambda m: None)
        except Exception:
            geo = {}
        with db.conn() as c:
            for fp in new_fps:
                u, p = found[fp]
                name = str(p.get("name") or p["type"])[:60]
                cc = geo.get(str(p.get("server") or ""), "")
                try:
                    c.execute(
                        """INSERT INTO nodes(fp,name,type,server,port,cc,raw_uri,proxy_json,
                           source_id,first_seen,last_seen)
                           VALUES(?,?,?,?,?,?,?,?,?,?,?)""",
                        (fp, name, p["type"], str(p.get("server") or ""),
                         parser.clean_port(p.get("port")), cc, u[:2000],
                         json.dumps(p, ensure_ascii=False), 0, time.time(), time.time()))
                    added += 1
                except Exception:
                    pass
            c.commit()
    if added:
        db.log_event("import", f"手动导入 {added} 个节点", "ok")
    return {"ok": True, "added": added, "dup": dup, "bad": bad,
            "total": len(uris), "msg": f"新增 {added} · 重复 {dup} · 无效 {bad}"}


@app.get("/api/nodes/dups")
def nodes_dups():
    """疑似同源节点：相同 server+port+type 视为同一物理出口，只保留一个。

    公开频道重复转发很常见，池子里常有几十个「同一机场不同备注」的节点，
    白占测试轮次。这里按 server+port+type 分组给出重复组。
    """
    with db.conn() as c:
        rows = [dict(r) for r in c.execute(
            """SELECT server, port, type, COUNT(*) n,
                      GROUP_CONCAT(id) ids, GROUP_CONCAT(name, ' | ') names
               FROM nodes GROUP BY server, port, type HAVING n > 1
               ORDER BY n DESC LIMIT 300""")]
    total_extra = sum(r["n"] - 1 for r in rows)
    return {"groups": rows, "extra": total_extra,
            "msg": f"{len(rows)} 组重复，可清理 {total_extra} 个"}


@app.post("/api/nodes/dups/prune")
async def nodes_dups_prune(req: Request):
    """清理重复节点：每组只保留延迟最好的（或最早入库的）"""
    b = await req.json()
    keep = b.get("keep") or "best"   # best | oldest | newest
    order = {"best": "best_latency IS NULL, best_latency ASC",
             "oldest": "first_seen ASC",
             "newest": "first_seen DESC"}.get(keep, "best_latency IS NULL, best_latency ASC")
    removed = 0
    with db.conn() as c:
        groups = c.execute(
            """SELECT server, port, type FROM nodes
               GROUP BY server, port, type HAVING COUNT(*) > 1""").fetchall()
        for g in groups:
            rows = c.execute(
                f"""SELECT id FROM nodes WHERE server=? AND port=? AND type=?
                    ORDER BY {order}""",
                (g["server"], g["port"], g["type"])).fetchall()
            drop = [r["id"] for r in rows[1:]]
            for nid in drop:
                c.execute("DELETE FROM node_checks WHERE node_id=?", (nid,))
                c.execute("DELETE FROM nodes WHERE id=?", (nid,))
                removed += 1
        c.commit()
    if removed:
        db.log_event("cleanup", f"清理重复节点 {removed} 个", "warn")
    return {"ok": True, "removed": removed, "msg": f"已清理 {removed} 个重复节点"}


@app.get("/api/nodes/{node_id}")
def node_detail(node_id: int):
    with db.conn() as c:
        row = c.execute("SELECT * FROM nodes WHERE id=?", (node_id,)).fetchone()
        if not row:
            raise HTTPException(404, "节点不存在")
        node = dict(row)
        node["proxy"] = json.loads(node["proxy_json"])
        checks = [dict(r) for r in c.execute(
            """SELECT ck.*, t.name tname FROM node_checks ck
               LEFT JOIN targets t ON t.id=ck.target_id
               WHERE ck.node_id=? ORDER BY ck.ts DESC LIMIT 200""", (node_id,))]
        events = [dict(r) for r in c.execute(
            "SELECT ts,type,level,message FROM events WHERE node_id=? ORDER BY id DESC LIMIT 30",
            (node_id,))]
    node["per_target"] = json.loads(node["per_target"]) if node["per_target"] else {}
    node.pop("proxy_json", None)
    return {"node": node, "checks": checks, "events": events,
            "trend": node_trend(node_id)}


def node_trend(node_id: int, hours: int = 168, buckets: int = 42):
    """节点历史趋势：按时间分桶，返回每桶的平均/最佳延迟与成功率。

    node_checks 里每次检查都有一条记录，但前端原来完全没用到。
    这里聚合成折线可用的序列：默认 7 天、42 个桶（每桶 4 小时）。
    """
    import time as _t
    now = _t.time()
    since = now - hours * 3600
    span = max(1.0, (now - since) / buckets)
    with db.conn() as c:
        rows = c.execute(
            "SELECT ts, ok, latency_ms FROM node_checks WHERE node_id=? AND ts>=? ORDER BY ts",
            (node_id, since)).fetchall()
    out = []
    for i in range(buckets):
        lo = since + i * span
        hi = lo + span
        grp = [r for r in rows if lo <= r["ts"] < hi]
        if not grp:
            out.append({"t": round(lo), "n": 0, "ok": 0,
                        "avg": None, "best": None, "rate": None})
            continue
        oks = [r for r in grp if r["ok"]]
        lats = [r["latency_ms"] for r in oks if r["latency_ms"]]
        out.append({
            "t": round(lo),
            "n": len(grp),
            "ok": len(oks),
            "avg": round(sum(lats) / len(lats)) if lats else None,
            "best": min(lats) if lats else None,
            "rate": round(len(oks) / len(grp) * 100),
        })
    return {"buckets": out, "hours": hours, "span_s": round(span)}


@app.post("/api/nodes/retest")
async def retest(req: Request):
    body = await req.json()
    ids = [int(i) for i in (body.get("ids") or [])]
    ok = engine.retest_nodes(ids)
    return {"ok": ok, "msg": "" if ok else "没有可测节点或已有轮次在运行"}


@app.post("/api/nodes/{node_id}/fav")
async def fav(node_id: int, req: Request):
    body = await req.json()
    action = body.get("action", "")
    ok, msg = vault.set_fav(node_id, action)
    if not ok:
        raise HTTPException(400, msg)
    return {"ok": True, "msg": msg}


@app.post("/api/nodes/batch")
async def batch(req: Request):
    body = await req.json()
    ids = [int(i) for i in (body.get("ids") or [])]
    action = body.get("action", "")
    if not ids:
        return {"ok": False, "msg": "未选择节点"}
    if action == "retest":
        ok = engine.retest_nodes(ids)
        return {"ok": ok, "msg": "" if ok else "已有轮次在运行"}
    if action in ("lock", "unlock", "ban", "unban"):
        n = 0
        for i in ids:
            ok, _ = vault.set_fav(i, action)
            n += 1 if ok else 0
        return {"ok": True, "msg": f"已处理 {n} 个节点"}
    return {"ok": False, "msg": "未知操作"}


# ---------------- 轮次 / 事件 ----------------
@app.get("/api/rounds")
def rounds(limit: int = 50):
    with db.conn() as c:
        rows = [dict(r) for r in c.execute(
            "SELECT id,started,finished,status,trigger,raw,uniq,prescreen,tested,usable,error "
            "FROM rounds ORDER BY id DESC LIMIT ?", (min(200, limit),))]
    return {"rounds": rows}


@app.get("/api/rounds/{round_id}")
def round_detail(round_id: int):
    with db.conn() as c:
        row = c.execute("SELECT * FROM rounds WHERE id=?", (round_id,)).fetchone()
        if not row:
            raise HTTPException(404, "轮次不存在")
    return {"round": dict(row)}


@app.get("/api/events")
def events(type: str = "", level: str = "", limit: int = 200, before_id: int = 0):
    where, args = [], []
    if type:
        where.append("type=?")
        args.append(type)
    if level:
        where.append("level=?")
        args.append(level)
    if before_id:
        where.append("id<?")
        args.append(before_id)
    w = ("WHERE " + " AND ".join(where)) if where else ""
    with db.conn() as c:
        rows = [dict(r) for r in c.execute(
            f"SELECT * FROM events {w} ORDER BY id DESC LIMIT ?", (*args, min(500, limit)))]
    return {"events": rows}


@app.get("/api/run/status")
def run_status():
    return engine.get_state()


@app.post("/api/run")
def run_now():
    ok, msg = scheduler.manual_run()
    return {"ok": ok, "msg": msg}


# ---------------- 目标网站 ----------------
@app.post("/api/speed/test")
async def speed_test(req: Request):
    """对收藏节点（或指定节点）做下载测速，返回吞吐 kbps"""
    b = await req.json()
    ids = b.get("ids") or None
    only_fav = bool(b.get("only_fav", not ids))
    size_mb = float(b.get("size_mb") or 2)
    limit = int(b.get("limit") or 40)
    try:
        r = speed.run_speed_test(ids=ids, only_fav=only_fav, size_mb=size_mb, limit=limit)
    except Exception as e:
        raise HTTPException(500, f"测速失败：{e}")
    if not r.get("ok"):
        raise HTTPException(400, r.get("msg") or "测速失败")
    return r


@app.get("/api/meta")
def meta():
    """前端筛选/导出的枚举值：协议、国家、格式清单"""
    with db.conn() as c:
        types = [r[0] for r in c.execute(
            "SELECT DISTINCT type FROM nodes WHERE type<>'' ORDER BY type")]
        ccs = [r[0] for r in c.execute(
            "SELECT DISTINCT cc FROM nodes WHERE cc<>'' ORDER BY cc")]
        total = c.execute("SELECT COUNT(*) FROM nodes").fetchone()[0]
        alive = c.execute("SELECT COUNT(*) FROM nodes WHERE alive=1").fetchone()[0]
    return {"types": types, "countries": ccs, "total": total, "alive": alive,
            "formats": [{"key": k, "clients": subs.FORMAT_CLIENTS.get(k, ""),
                         "ext": subs.FORMAT_META[k][1]} for k in subs.FORMATS]}


@app.get("/api/targets")
def targets_list():
    with db.conn() as c:
        rows = [dict(r) for r in c.execute("SELECT * FROM targets ORDER BY sort,id")]
    return {"targets": rows}


@app.post("/api/targets")
async def targets_create(req: Request):
    b = await req.json()
    name, url = (b.get("name") or "").strip(), (b.get("url") or "").strip()
    if not name or not url.startswith("http"):
        raise HTTPException(400, "名称与 http(s) URL 必填")
    with db.conn() as c:
        c.execute("INSERT INTO targets(name,url,timeout_s,enabled,sort) VALUES(?,?,?,1,99)",
                  (name, url, int(b.get("timeout_s") or 5)))
        c.commit()
    db.log_event("system", f"新增目标网站：{name}")
    return {"ok": True}


@app.patch("/api/targets/{tid}")
async def targets_update(tid: int, req: Request):
    b = await req.json()
    fields = []
    args = []
    for k in ("name", "url"):
        if b.get(k):
            fields.append(f"{k}=?")
            args.append(b[k].strip())
    for k in ("timeout_s", "enabled", "sort"):
        if k in b:
            fields.append(f"{k}=?")
            args.append(int(b[k]))
    if not fields:
        return {"ok": False}
    with db.conn() as c:
        c.execute(f"UPDATE targets SET {','.join(fields)} WHERE id=?", (*args, tid))
        c.commit()
    return {"ok": True}


@app.delete("/api/targets/{tid}")
def targets_delete(tid: int):
    with db.conn() as c:
        c.execute("DELETE FROM targets WHERE id=?", (tid,))
        c.commit()
    return {"ok": True}


# ---------------- 来源 ----------------
@app.get("/api/sources")
def sources_list():
    with db.conn() as c:
        rows = [dict(r) for r in c.execute("SELECT * FROM sources ORDER BY kind,name")]
    return {"sources": rows}


@app.post("/api/sources")
async def sources_create(req: Request):
    b = await req.json()
    kind = b.get("kind", "tg")
    name = (b.get("name") or "").strip()
    if kind not in ("tg", "feed") or not name:
        raise HTTPException(400, "kind 必须是 tg/feed，名称必填")
    if kind == "feed" and not (b.get("url") or "").startswith("http"):
        raise HTTPException(400, "订阅源需要 http(s) URL")
    with db.conn() as c:
        c.execute("INSERT INTO sources(kind,name,url,enabled) VALUES(?,?,?,1)",
                  (kind, name, (b.get("url") or "").strip()))
        c.commit()
    db.log_event("system", f"新增来源：{name}")
    return {"ok": True}


@app.patch("/api/sources/{sid}")
async def sources_update(sid: int, req: Request):
    b = await req.json()
    fields, args = [], []
    for k in ("name", "url"):
        if k in b:
            fields.append(f"{k}=?")
            args.append((b[k] or "").strip())
    if "enabled" in b:
        fields.append("enabled=?")
        args.append(int(b["enabled"]))
    if not fields:
        return {"ok": False}
    with db.conn() as c:
        c.execute(f"UPDATE sources SET {','.join(fields)} WHERE id=?", (*args, sid))
        c.commit()
    return {"ok": True}


@app.delete("/api/sources/{sid}")
def sources_delete(sid: int):
    with db.conn() as c:
        c.execute("DELETE FROM sources WHERE id=?", (sid,))
        c.commit()
    return {"ok": True}


# ---------------- 设置 / 订阅 ----------------
@app.get("/api/settings")
def settings_get():
    return db.get_settings()


@app.post("/api/settings")
async def settings_set(req: Request):
    b = await req.json()
    db.set_settings(b)
    return {"ok": True}


@app.get("/api/subs")
def subs_get():
    with db.conn() as c:
        rows = [dict(r) for r in c.execute("SELECT * FROM subs")]
    for s in rows:
        s["filters"] = json.loads(s["filters"] or "{}")
    formats = [{"key": k, "clients": subs.FORMAT_CLIENTS.get(k, ""),
                "ext": subs.FORMAT_META[k][1]} for k in subs.FORMATS]
    return {"subs": rows, "formats": formats}


@app.post("/api/subs/{kind}")
async def subs_set(kind: str, req: Request):
    if kind not in ("realtime", "vault"):
        raise HTTPException(404, "未知订阅")
    b = await req.json()
    subs.update_sub(kind, b.get("format", "clash"), b.get("filters") or {})
    return {"ok": True}


@app.post("/api/subs/{kind}/retoken")
def subs_retoken(kind: str):
    if kind not in ("realtime", "vault"):
        raise HTTPException(404, "未知订阅")
    token = subs.retoken(kind)
    db.log_event("sub", f"重建订阅 token：{kind}", "warn")
    return {"ok": True, "token": token}


@app.get("/sub/{token}")
def sub_download(token: str):
    with db.conn() as c:
        row = c.execute("SELECT * FROM subs WHERE token=?", (token,)).fetchone()
    if not row:
        raise HTTPException(404, "订阅不存在（token 可能已重建）")
    body, ct, fname = subs.render(row["kind"])
    return Response(content=body, media_type=ct, headers={
        "Content-Disposition": f'attachment; filename="{fname}"',
        "profile-update-interval": "1",
    })


@app.get("/api/net/addrs")
def net_addrs():
    """列出本机可用来访问本服务的地址。

    手机扫码/访问需要局域网 IP，而不是 127.0.0.1。这里把本机所有
    非回环 IPv4 地址连同端口一起返回，前端让用户选一个再生成二维码。
    """
    import socket
    port = int(db.get_setting("listen_port", 8770) or 8770)
    addrs = []
    seen = set()

    # 1) 主机名解析出的地址（通常包含主要网卡）
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if ip and not ip.startswith("127.") and ip not in seen:
                seen.add(ip)
                addrs.append(ip)
    except Exception:
        pass

    # 2) UDP 探针：连一个外部地址但不发包，拿到默认出口网卡的 IP
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.settimeout(0.2)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        if ip and not ip.startswith("127.") and ip not in seen:
            seen.add(ip)
            addrs.insert(0, ip)      # 默认出口网卡排最前
    except Exception:
        pass

    # 2) 过滤掉 169.254.*（链路本地地址，手机连不上）
    addrs = [a for a in addrs if not a.startswith("169.254.")]

    # 判断是否监听在 0.0.0.0（否则局域网访问不了）
    import subprocess
    lan_ok = True
    try:
        out = subprocess.run(["netstat", "-ano"], capture_output=True, text=True, timeout=3).stdout
        lan_ok = f"0.0.0.0:{port}" in out
    except Exception:
        pass

    return {
        "port": port,
        "lan_enabled": lan_ok,
        "addrs": [{"ip": a, "url": f"http://{a}:{port}", "qr": f"http://{a}:{port}/sub/{{token}}"} for a in addrs],
    }


@app.get("/api/subs/{kind}/qr")
def subs_qr(kind: str, scale: int = 4, base: str = ""):
    """订阅链接的二维码（内联 SVG）。

    base 参数指定二维码里编码的访问地址。手机扫码要的是局域网 IP，
    用 127.0.0.1 编出来的码扫了也连不上，所以允许显式传 base，
    不传时回退到按请求头推断。
    """
    if kind not in ("realtime", "vault"):
        raise HTTPException(404, "未知订阅")
    with db.conn() as c:
        row = c.execute("SELECT token FROM subs WHERE kind=?", (kind,)).fetchone()
    if not row:
        raise HTTPException(404, "订阅不存在")
    root = (base or base_url()).rstrip("/")
    url = f"{root}/sub/{row['token']}"
    svg = qr.svg(url, scale=max(2, min(10, scale)))
    if not svg:
        raise HTTPException(503, "二维码组件不可用（pip install segno）")
    return {"ok": True, "url": url, "svg": svg, "kind": kind}


def base_url() -> str:
    """当前服务的对外地址。默认用请求头里的 host，
    这样局域网里用手机扫也能连通；没有 host 时退回配置项。"""
    try:
        req = _current_request.get()
    except LookupError:
        req = None
    if req is not None:
        host = req.headers.get("host")
        if host:
            scheme = req.headers.get("x-forwarded-proto") or "http"
            return f"{scheme}://{host}"
    return str(db.get_setting("public_base_url", "") or "http://127.0.0.1:8770").rstrip("/")


# ---------------- 告警 / Webhook / 备份 ----------------
@app.get("/api/alerts")
def alerts_list(limit: int = 50):
    with db.conn() as c:
        rows = [dict(r) for r in c.execute(
            "SELECT * FROM alerts ORDER BY id DESC LIMIT ?", (min(200, limit),))]
    return {"alerts": rows}


@app.post("/api/alerts/ack")
def alerts_ack():
    with db.conn() as c:
        c.execute("UPDATE alerts SET acked=1 WHERE acked=0")
        c.commit()
    return {"ok": True}


@app.post("/api/webhook/test")
def webhook_test():
    return notify.test_webhook(db.get_settings())


@app.post("/api/backup")
def backup():
    ts = time.strftime("%Y%m%d-%H%M%S")
    dest = db.DATA / "backups"
    dest.mkdir(exist_ok=True)
    target = dest / f"subhub-{ts}.db"
    with db.conn() as c:
        c.execute("VACUUM INTO ?", (str(target),))
    db.log_event("system", f"手动备份：{target.name}")
    return {"ok": True, "path": str(target)}


@app.get("/api/geo")
def geo_test():
    return {"cc_flags": True}


app.mount("/", StaticFiles(directory=str(WEB), html=True), name="web")
