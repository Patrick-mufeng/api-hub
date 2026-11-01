# -*- coding: utf-8 -*-
"""FastAPI 路由 v3：REST API + 订阅下载 + 静态前端"""
from __future__ import annotations

import json
import shutil
import time
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.staticfiles import StaticFiles

from . import db, engine, notify, scheduler, subs, vault

WEB = Path(__file__).resolve().parent.parent / "web"
app = FastAPI(title="subhub v3", docs_url=None, redoc_url=None)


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
    NODE_LIST_COLS = ("id,fp,name,type,server,port,cc,alive,best_latency,per_target,"
                      "fav_status,fav_reason,fav_since,pass_streak,fail_streak,"
                      "last_checked,last_alive_at,last_seen,first_seen,last_error")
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
    return {"node": node, "checks": checks, "events": events}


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
    return {"subs": rows}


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
