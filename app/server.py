# -*- coding: utf-8 -*-
"""FastAPI 服务 v2：节点质量 / 深度探测 / 监控 / 告警 / 调度"""
from __future__ import annotations

import io
import json
import re
import threading
import time
from contextlib import asynccontextmanager
from pathlib import Path

import yaml
from fastapi import FastAPI, HTTPException, Query, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from . import db, engine, notify, parser, scheduler

ROOT = Path(__file__).resolve().parent.parent


def _reap_orphan_runs():
    """清理上次进程异常退出时残留的 running 行。

    跑批是在内存线程里跑的，进程一挂（被杀 / 崩溃 / 断电）线程就没了，
    但 runs 表里的 status 会永远停在 'running'：
      - 前端看到僵尸行会误判；
      - check_alerts 找"上一轮 done"时被这些行隔开，环比判断失真。
    启动时统一收尾成 'interrupted'。
    """
    try:
        with db.conn() as c:
            n = c.execute("""UPDATE runs SET status='interrupted', finished=?
                             WHERE status='running'""",
                          (time.time(),)).rowcount
            c.commit()
        if n:
            print(f"[subhub] 清理了 {n} 条上次未正常结束的运行记录")
    except Exception:
        pass


@asynccontextmanager
async def lifespan(_app: "FastAPI"):
    """启动/关闭钩子。

    FastAPI 0.93+ 已把 @app.on_event("startup") 标记为 deprecated，
    新版会直接抛 DeprecationWarning 并最终移除，改用 lifespan。
    """
    db.init()
    _reap_orphan_runs()
    _calc_ver()
    SCHED.start()
    try:
        yield
    finally:
        SCHED.stop()


app = FastAPI(title="subhub", version="2.0", docs_url="/api/docs", lifespan=lifespan)

CTX: engine.Ctx | None = None
WORKER: threading.Thread | None = None
WORKER_LOCK = threading.Lock()
SCHED = scheduler.Scheduler(runner=None)  # 稍后绑定


def _ctx_public(c: engine.Ctx | None) -> dict:
    if not c:
        return {"running": False}
    return {"running": WORKER is not None and WORKER.is_alive(),
            "stage": c.stage, "progress": c.progress, "raw": c.raw, "uniq": c.uniq,
            "tcp": c.tcp, "live": c.live, "deep": c.deep,
            "log": "\n".join(c.lines[-200:])}


def _start_worker(trigger: str = "manual") -> dict:
    global CTX, WORKER
    with WORKER_LOCK:
        if WORKER and WORKER.is_alive():
            raise HTTPException(409, "已有任务在运行")
        with db.conn() as c:
            cur = c.execute("INSERT INTO runs(started,status,trigger) VALUES(?,?,?)",
                            (time.time(), "running", trigger))
            run_id = cur.lastrowid
            c.commit()
        CTX = engine.Ctx(run_id)

        def push(ctx):
            cfg = db.get_settings()
            if (cfg.get("webhook_url") or "").strip():
                notify.push_text(scheduler.schedule_payload(ctx), cfg)
            for a in notify.pending_alerts():
                notify.push_alert(a, cfg)

        WORKER = threading.Thread(target=engine.start_run,
                                  args=(run_id, CTX, trigger, push), daemon=True)
        WORKER.start()
        return {"run_id": run_id}


def _schedule_runner(trigger: str) -> bool:
    try:
        _start_worker(trigger)
        return True
    except HTTPException:
        return False


SCHED.runner = _schedule_runner


# 启动逻辑已迁到 lifespan（见文件顶部）


# ---------------- models ----------------
class NodePatch(BaseModel):
    favorite: bool | None = None
    blocked: bool | None = None
    note: str | None = None
    tags: str | None = None
    name: str | None = None


class TokenIn(BaseModel):
    name: str
    fmt: str = "clash"
    ccs: str = ""
    exclude: str = ""
    types: str = ""
    limit_n: int = 0
    sort: str = "delay"
    include_fav: bool = True
    min_score: float = 0
    grades: str = ""


class SourceIn(BaseModel):
    kind: str
    name: str
    url: str = ""
    enabled: bool = True


class SettingsIn(BaseModel):
    data: dict


# ---------------- overview / cockpit ----------------
def _grade(score: float) -> str:
    return db.grade_of(score or 0)


@app.get("/api/overview")
def overview():
    with db.conn() as c:
        tot = c.execute("SELECT COUNT(*) c FROM nodes").fetchone()["c"]
        fav = c.execute("SELECT COUNT(*) c FROM nodes WHERE favorite=1").fetchone()["c"]
        alive = c.execute("SELECT COUNT(*) c FROM nodes WHERE dead_streak=0 AND blocked=0").fetchone()["c"]
        dead = c.execute("SELECT COUNT(*) c FROM nodes WHERE dead_streak>0 AND blocked=0").fetchone()["c"]
        blocked = c.execute("SELECT COUNT(*) c FROM nodes WHERE blocked=1").fetchone()["c"]
        ccs = [dict(r) for r in c.execute(
            "SELECT cc,COUNT(*) n FROM nodes WHERE blocked=0 AND dead_streak=0 GROUP BY cc ORDER BY n DESC LIMIT 14").fetchall()]
        types = [dict(r) for r in c.execute(
            "SELECT type,COUNT(*) n FROM nodes WHERE blocked=0 AND dead_streak=0 GROUP BY type ORDER BY n DESC").fetchall()]
        avg = c.execute("SELECT AVG(delay) a FROM nodes WHERE delay>0 AND dead_streak=0").fetchone()["a"] or 0
        avg_score = c.execute("SELECT AVG(score) a FROM nodes WHERE dead_streak=0 AND score>0").fetchone()["a"] or 0
        grades = {r["g"]: r["n"] for r in c.execute(
            """SELECT CASE WHEN score>=85 THEN 'S' WHEN score>=70 THEN 'A' WHEN score>=55 THEN 'B'
               WHEN score>=40 THEN 'C' ELSE 'D' END g, COUNT(*) n
               FROM nodes WHERE dead_streak=0 AND blocked=0 AND score>0 GROUP BY g""").fetchall()}
        runs = [dict(r) for r in c.execute(
            """SELECT id,started,finished,status,trigger,raw_count,uniq_count,tcp_count,live_count,
               deep_count,score_avg FROM runs ORDER BY id DESC LIMIT 12""").fetchall()]
        unread = c.execute("SELECT COUNT(*) c FROM alerts WHERE acked=0").fetchone()["c"]
        last = runs[0] if runs else None
        recent_alerts = [dict(r) for r in c.execute(
            "SELECT * FROM alerts ORDER BY id DESC LIMIT 5").fetchall()]
        top = [dict(r) for r in c.execute(
            """SELECT fp,name,cc,type,delay,speed,score,unlock_json,ip_info,alive_streak
               FROM nodes WHERE dead_streak=0 AND blocked=0 AND score>0
               ORDER BY score DESC, delay ASC LIMIT 6""").fetchall()]
        src_ok = c.execute("SELECT COUNT(*) c FROM sources WHERE enabled=1").fetchone()["c"]
        src_bad = c.execute("SELECT COUNT(*) c FROM sources WHERE enabled=1 AND fail_streak>0").fetchone()["c"]
        new24 = c.execute("SELECT COUNT(*) c FROM nodes WHERE first_seen>?",
                          (time.time() - 86400,)).fetchone()["c"]

    prev_alive = runs[1]["live_count"] if len(runs) > 1 else 0
    delta = (last["live_count"] - prev_alive) if last else 0

    # 健康度：水位(40) + 质量(35) + 来源(15) + 告警(10)
    w_score = min(40.0, alive / 60.0 * 40.0)
    q_score = min(35.0, avg_score / 100.0 * 35.0)
    src_score = 15.0 * (1 - (src_bad / max(1, src_ok)))
    alert_pen = max(0.0, 10.0 - min(10.0, unread * 2))
    health = round(w_score + q_score + src_score + alert_pen, 1)

    return {
        "total": tot, "favorite": fav, "alive": alive, "dead": dead, "blocked": blocked,
        "avg_delay": round(avg), "avg_score": round(avg_score, 1), "health": health,
        "countries": ccs, "types": types, "grades": grades, "runs": runs,
        "last_run": last, "delta": delta, "unread_alerts": unread,
        "recent_alerts": recent_alerts, "top": top,
        "sources": {"enabled": src_ok, "failing": src_bad}, "new24": new24,
        "schedule": SCHED.status(),
    }


@app.get("/api/top")
def top_nodes(limit: int = 10, min_score: float = 0):
    with db.conn() as c:
        rows = [dict(r) for r in c.execute(
            """SELECT fp,name,cc,type,delay,speed,score,unlock_json,ip_info,s_latency,s_speed,
               s_stability,s_unlock,s_purity,alive_streak
               FROM nodes WHERE dead_streak=0 AND blocked=0 AND score>=?
               ORDER BY score DESC, delay ASC LIMIT ?""", (min_score, limit)).fetchall()]
    for r in rows:
        r["grade"] = _grade(r["score"])
    return {"items": rows}


# ---------------- nodes ----------------
@app.get("/api/nodes")
def list_nodes(q: str = "", cc: str = "", type_: str = Query("", alias="type"),
               only: str = "alive", sort: str = "score", limit: int = 200, offset: int = 0,
               min_score: float = 0, grade: str = "", unlock: str = ""):
    where, args = ["1=1"], []
    if q:
        where.append("(name LIKE ? OR server LIKE ? OR note LIKE ? OR tags LIKE ? OR ip_info LIKE ?)")
        args += [f"%{q}%"] * 5
    if cc:
        where.append("cc=?"); args.append(cc.upper())
    if type_:
        where.append("type=?"); args.append(type_)
    if min_score > 0:
        where.append("score>=?"); args.append(min_score)
    if grade:
        bands = {"S": (85, 999), "A": (70, 85), "B": (55, 70), "C": (40, 55), "D": (0, 40)}
        lo, hi = bands.get(grade.upper(), (0, 999))
        where.append("score>=? AND score<?"); args += [lo, hi]
    if unlock:
        where.append("unlock_json LIKE ?"); args.append(f'%"{unlock}": true%')

    if only == "fav":
        where.append("favorite=1")
    elif only == "alive":
        where.append("dead_streak=0 AND blocked=0")
    elif only == "dead":
        where.append("dead_streak>0 AND blocked=0")
    elif only == "blocked":
        where.append("blocked=1")
    elif only == "all":
        pass
    else:
        where.append("blocked=0")

    order = {
        "score": "score DESC, delay ASC",
        "delay": "CASE WHEN delay>0 THEN delay ELSE 999999 END ASC",
        "speed": "speed DESC, score DESC",
        "stability": "s_stability DESC, score DESC",
        "name": "name ASC",
        "recent": "last_alive DESC",
        "alive": "alive_streak DESC, score DESC",
    }.get(sort, "score DESC")

    sql = f"SELECT * FROM nodes WHERE {' AND '.join(where)} ORDER BY {order} LIMIT ? OFFSET ?"
    with db.conn() as c:
        rows = [dict(r) for r in c.execute(sql, args + [limit, offset]).fetchall()]
        total = c.execute(f"SELECT COUNT(*) c FROM nodes WHERE {' AND '.join(where)}", args).fetchone()["c"]
        facets = {
            "cc": [dict(r) for r in c.execute(
                "SELECT cc,COUNT(*) n FROM nodes WHERE dead_streak=0 AND blocked=0 AND cc!='' GROUP BY cc ORDER BY n DESC LIMIT 20").fetchall()],
            "type": [dict(r) for r in c.execute(
                "SELECT type,COUNT(*) n FROM nodes WHERE dead_streak=0 AND blocked=0 GROUP BY type ORDER BY n DESC").fetchall()],
        }
    for r in rows:
        r["grade"] = _grade(r["score"])
    return {"total": total, "items": rows, "facets": facets}


@app.get("/api/nodes/{fp}")
def node_detail(fp: str):
    with db.conn() as c:
        row = c.execute("SELECT * FROM nodes WHERE fp=?", (fp,)).fetchone()
        if not row:
            raise HTTPException(404, "节点不存在")
        checks = [dict(r) for r in c.execute(
            """SELECT ts,ok,delay,speed,score FROM node_checks WHERE fp=? ORDER BY ts DESC LIMIT 400""",
            (fp,)).fetchall()]
    d = dict(row)
    d["grade"] = _grade(d["score"])
    d["checks"] = list(reversed(checks))
    return d


@app.patch("/api/nodes/{fp}")
def patch_node(fp: str, body: NodePatch):
    sets, args = [], []
    if body.favorite is not None:
        sets.append("favorite=?"); args.append(1 if body.favorite else 0)
    if body.blocked is not None:
        sets.append("blocked=?"); args.append(1 if body.blocked else 0)
    if body.note is not None:
        sets.append("note=?"); args.append(body.note)
    if body.tags is not None:
        sets.append("tags=?"); args.append(body.tags)
    if body.name is not None:
        sets.append("name=?"); args.append(body.name)
    if not sets:
        raise HTTPException(400, "空更新")
    args.append(fp)
    with db.conn() as c:
        c.execute(f"UPDATE nodes SET {','.join(sets)} WHERE fp=?", args)
        c.commit()
        row = c.execute("SELECT * FROM nodes WHERE fp=?", (fp,)).fetchone()
    if not row:
        raise HTTPException(404, "节点不存在")
    return dict(row)


@app.delete("/api/nodes/{fp}")
def delete_node(fp: str):
    with db.conn() as c:
        c.execute("DELETE FROM nodes WHERE fp=?", (fp,))
        c.commit()
    return {"ok": True}


@app.post("/api/nodes/bulk")
def bulk(body: dict):
    action = body.get("action")
    fps = body.get("fps") or []
    if not fps or not action:
        raise HTTPException(400, "参数缺失")
    col = {"favorite": "favorite", "unfavorite": "favorite", "block": "blocked", "unblock": "blocked"}.get(action)
    qs = ",".join("?" * len(fps))
    with db.conn() as c:
        if action == "delete":
            c.execute(f"DELETE FROM nodes WHERE fp IN ({qs})", fps)
        elif col:
            val = 0 if action.startswith("un") else 1
            c.execute(f"UPDATE nodes SET {col}=? WHERE fp IN ({qs})", [val] + fps)
        c.commit()
    return {"ok": True, "count": len(fps)}


@app.post("/api/nodes/{fp}/probe")
def probe_single(fp: str):
    """单节点即时深度探测（同步，可能耗时 10-30s）"""
    with db.conn() as c:
        row = c.execute("SELECT * FROM nodes WHERE fp=?", (fp,)).fetchone()
    if not row:
        raise HTTPException(404, "节点不存在")
    cfg = db.get_settings()
    proxy = json.loads(row["proxy"])
    res = engine.probe.deep_probe([{"fp": fp, "proxy": proxy, "delay": row["delay"]}], cfg,
                                  log=lambda m: None)
    d = res.get(fp) or {}
    if not d:
        return {"ok": False, "msg": "探测失败，节点可能已失效"}
    speed = d.get("speed", 0) or row["speed"]
    ip_info = json.dumps(d.get("ip_info") or {}, ensure_ascii=False)
    unlock = json.dumps(d.get("unlock") or {}, ensure_ascii=False)
    # 与跑批路径一致：稳定性没测出来就不编造 0.7，交给置信度压制
    prev_stab = row["s_stability"] if row["s_stability"] not in (None, "") else None
    try:
        prev_stab = float(prev_stab) if prev_stab is not None else None
    except Exception:
        prev_stab = None
    if prev_stab is not None and prev_stab <= 0:
        prev_stab = None
    base = {"delay": row["delay"], "speed": speed, "s_stability": prev_stab,
            "unlock_json": unlock, "ip_info": ip_info}
    score, sd = db.compute_score(base, cfg)
    with db.conn() as c:
        c.execute("""UPDATE nodes SET speed=?,unlock_json=?,ip_info=?,score=?,s_latency=?,s_speed=?,
                     s_stability=?,s_unlock=?,s_purity=?,quality_at=?,deep_at=?,speed_at=?
                     WHERE fp=?""",
                  (speed, unlock, ip_info, score, sd.get("latency") or 0, sd.get("speed") or 0,
                   sd.get("stability") or 0, sd.get("unlock") or 0, sd.get("purity") or 0,
                   time.time(), time.time(), time.time() if speed > 0 else row["speed_at"], fp))
        c.commit()
    return {"ok": True, "speed": speed, "unlock": d.get("unlock"), "ip_info": d.get("ip_info"), "score": score}


# ---------------- sources ----------------
@app.get("/api/sources")
def list_sources():
    with db.conn() as c:
        rows = [dict(r) for r in c.execute("SELECT * FROM sources ORDER BY kind DESC,name").fetchall()]
    return rows


@app.post("/api/sources")
def add_source(s: SourceIn):
    sid = f"{s.kind}:{s.name}"
    with db.conn() as c:
        c.execute("INSERT OR REPLACE INTO sources(id,kind,name,url,enabled) VALUES(?,?,?,?,?)",
                  (sid, s.kind, s.name, s.url, 1 if s.enabled else 0))
        c.commit()
    return {"id": sid}


@app.patch("/api/sources/{sid}")
def patch_source(sid: str, body: dict):
    with db.conn() as c:
        if "enabled" in body:
            c.execute("UPDATE sources SET enabled=? WHERE id=?", (1 if body["enabled"] else 0, sid))
        if "name" in body:
            c.execute("UPDATE sources SET name=? WHERE id=?", (body["name"], sid))
        if "url" in body:
            c.execute("UPDATE sources SET url=? WHERE id=?", (body["url"], sid))
        if "note" in body:
            c.execute("UPDATE sources SET note=? WHERE id=?", (body["note"], sid))
        c.commit()
    return {"ok": True}


@app.delete("/api/sources/{sid}")
def del_source(sid: str):
    with db.conn() as c:
        c.execute("DELETE FROM sources WHERE id=?", (sid,))
        c.commit()
    return {"ok": True}


# ---------------- tokens ----------------
def _token_nodes(tk: dict) -> list[dict]:
    with db.conn() as c:
        rows = [dict(r) for r in c.execute(
            "SELECT * FROM nodes WHERE blocked=0 AND (dead_streak=0" +
            (" OR favorite=1" if tk["include_fav"] else "") + ")").fetchall()]
    # include_fav 的语义是"收藏节点即使暂时掉线也保留在订阅里"，但连续多轮
    # 僵死的收藏继续发出去只会污染客户端（当前库里 18 个收藏全部僵死 8~21 轮）。
    # 超过阈值就当作死节点剔除，等它复活再自动回到订阅。
    max_dead = int(db.get_settings().get("fav_dead_limit", "3") or 0)
    max_dead = max(0, max_dead)
    rows = [r for r in rows
            if (r.get("dead_streak") or 0) == 0 or (r.get("dead_streak") or 0) <= max_dead]
    if tk.get("min_score"):
        rows = [r for r in rows if (r.get("score") or 0) >= tk["min_score"]]
    if tk.get("grades"):
        want = {x.strip().upper() for x in tk["grades"].split(",") if x.strip()}
        rows = [r for r in rows if _grade(r.get("score") or 0) in want]
    if tk["ccs"]:
        want = {x.strip().upper() for x in tk["ccs"].split(",") if x.strip()}
        rows = [r for r in rows if r["cc"] in want]
    if tk["exclude"]:
        ban = {x.strip().upper() for x in tk["exclude"].split(",") if x.strip()}
        rows = [r for r in rows if r["cc"] not in ban]
    if tk["types"]:
        want = {x.strip().lower() for x in tk["types"].split(",") if x.strip()}
        rows = [r for r in rows if r["type"] in want]
    if tk["sort"] == "delay":
        rows.sort(key=lambda r: r["delay"] if r["delay"] > 0 else 999999)
    elif tk["sort"] == "score":
        rows.sort(key=lambda r: -(r.get("score") or 0))
    elif tk["sort"] == "name":
        rows.sort(key=lambda r: r["name"])
    elif tk["sort"] == "random":
        import random; random.shuffle(rows)
    if tk["limit_n"] > 0:
        rows = rows[:tk["limit_n"]]
    return rows


@app.get("/api/tokens")
def list_tokens():
    with db.conn() as c:
        rows = [dict(r) for r in c.execute("SELECT * FROM tokens ORDER BY created DESC").fetchall()]
    for r in rows:
        r["count"] = len(_token_nodes(r))
    return rows


@app.post("/api/tokens")
def add_token(t: TokenIn):
    tid = db.new_slug()[:8]
    slug = db.new_slug()
    with db.conn() as c:
        c.execute("""INSERT INTO tokens(id,name,slug,fmt,ccs,exclude,types,limit_n,sort,include_fav,
                     enabled,created,min_score,grades) VALUES(?,?,?,?,?,?,?,?,?,?,1,?,?,?)""",
                  (tid, t.name, slug, t.fmt, t.ccs, t.exclude, t.types, t.limit_n, t.sort,
                   1 if t.include_fav else 0, time.time(), t.min_score, t.grades))
        c.commit()
    return {"id": tid, "slug": slug}


@app.patch("/api/tokens/{tid}")
def patch_token(tid: str, body: dict):
    fields = ["name", "fmt", "ccs", "exclude", "types", "limit_n", "sort", "min_score", "grades"]
    with db.conn() as c:
        for f in fields:
            if f in body:
                c.execute(f"UPDATE tokens SET {f}=? WHERE id=?", (body[f], tid))
        for f in ("include_fav", "enabled"):
            if f in body:
                c.execute(f"UPDATE tokens SET {f}=? WHERE id=?", (1 if body[f] else 0, tid))
        if body.get("rotate"):
            c.execute("UPDATE tokens SET slug=? WHERE id=?", (db.new_slug(), tid))
        c.commit()
        row = c.execute("SELECT * FROM tokens WHERE id=?", (tid,)).fetchone()
    return dict(row) if row else {"ok": True}


@app.delete("/api/tokens/{tid}")
def del_token(tid: str):
    with db.conn() as c:
        c.execute("DELETE FROM tokens WHERE id=?", (tid,))
        c.commit()
    return {"ok": True}


# ---------------- 订阅输出 ----------------
def _render(rows: list[dict], fmt: str) -> tuple[str, str]:
    proxies = [json.loads(r["proxy"]) for r in rows]
    # 显示名（如 "US · 460d"）只有 4 位指纹前缀，规模一大就会撞名；
    # 而 mihomo/clash 的配置是按 name 索引的，重名会让订阅者整份配置失效。
    # 这里统一做一次保序去重：撞名的追加序号。
    used: set[str] = set()
    for r, p in zip(rows, proxies):
        base = r["name"] or r["fp"][:8]
        if r["favorite"]:
            base = "★ " + base
        name, n = base, 1
        while name in used:
            n += 1
            name = f"{base} #{n}"
        used.add(name)
        p["name"] = name
    if fmt == "base64":
        txt = "\n".join(filter(None, (parser.to_link(p) for p in proxies)))
        import base64
        return base64.b64encode(txt.encode()).decode(), "text/plain; charset=utf-8"
    if fmt == "txt":
        return "\n".join(filter(None, (parser.to_link(p) for p in proxies))), "text/plain; charset=utf-8"
    groups, buckets = [], {}
    for r, p in zip(rows, proxies):
        buckets.setdefault(r["cc"] or "XX", []).append(p["name"])
    names = [p["name"] for p in proxies]
    if names:
        groups.append({"name": "🚀 节点选择", "type": "select",
                       "proxies": ["♻️ 自动"] + [f"♻️ {k}" for k, v in buckets.items() if len(v) >= 2] + names + ["DIRECT"]})
        groups.append({"name": "♻️ 自动", "type": "url-test", "proxies": names,
                       "url": "http://www.gstatic.com/generate_204", "interval": 300, "tolerance": 50})
        for k, v in buckets.items():
            if len(v) >= 2:
                groups.append({"name": f"♻️ {k}", "type": "url-test", "proxies": v,
                               "url": "http://www.gstatic.com/generate_204", "interval": 300, "tolerance": 50})
    doc = {"mixed-port": 7890, "allow-lan": False, "mode": "rule", "log-level": "info",
           "proxies": proxies, "proxy-groups": groups,
           "rules": ["GEOIP,CN,DIRECT", "MATCH,🚀 节点选择"]}
    return yaml.safe_dump(doc, allow_unicode=True, sort_keys=False), "text/yaml; charset=utf-8"


@app.get("/sub/{slug}")
def sub(slug: str):
    with db.conn() as c:
        row = c.execute("SELECT * FROM tokens WHERE slug=? AND enabled=1", (slug,)).fetchone()
        if not row:
            raise HTTPException(404, "订阅不存在或已禁用")
        tk = dict(row)
        c.execute("UPDATE tokens SET hits=hits+1,last_hit=? WHERE id=?", (time.time(), tk["id"]))
        c.commit()
    rows = _token_nodes(tk)
    body, ctype = _render(rows, tk["fmt"])
    return Response(content=body, media_type=ctype,
                    headers={"Subscription-Userinfo": "upload=0; download=0; total=0",
                             "Profile-Update-Interval": "6"})


# ---------------- runs ----------------
@app.post("/api/run")
def start_run():
    return _start_worker("manual")


@app.get("/api/run/status")
def run_status():
    return {**_ctx_public(CTX), "schedule": SCHED.status()}


@app.post("/api/run/cancel")
def cancel_run():
    if CTX:
        CTX.cancelled = True
    return {"ok": True}


@app.get("/api/runs")
def runs(limit: int = 30):
    with db.conn() as c:
        return [dict(r) for r in c.execute(
            """SELECT id,started,finished,status,trigger,raw_count,uniq_count,tcp_count,live_count,
               deep_count,score_avg FROM runs ORDER BY id DESC LIMIT ?""", (limit,)).fetchall()]


@app.get("/api/runs/{rid}")
def run_detail(rid: int):
    with db.conn() as c:
        r = c.execute("SELECT * FROM runs WHERE id=?", (rid,)).fetchone()
    if not r:
        raise HTTPException(404, "不存在")
    return dict(r)


# ---------------- monitor ----------------
@app.get("/api/monitor")
def monitor(days: int = 7):
    since = time.time() - days * 86400
    with db.conn() as c:
        rows = [dict(r) for r in c.execute(
            """SELECT CAST(ts/3600 AS INTEGER) h, SUM(ok) ok, COUNT(*) n,
               AVG(CASE WHEN ok=1 THEN delay END) d
               FROM node_checks WHERE ts>? GROUP BY h ORDER BY h""", (since,)).fetchall()]
        daily = [dict(r) for r in c.execute(
            "SELECT * FROM daily_stats ORDER BY day DESC LIMIT 90").fetchall()]
        runs_list = [dict(r) for r in c.execute(
            """SELECT id,started,finished,status,trigger,raw_count,uniq_count,tcp_count,live_count,
               deep_count,score_avg FROM runs WHERE started>? ORDER BY id DESC LIMIT 60""", (since,)).fetchall()]
        new_nodes = [dict(r) for r in c.execute(
            """SELECT fp,name,cc,score,first_seen FROM nodes WHERE first_seen>?
               ORDER BY first_seen DESC LIMIT 12""", (since,)).fetchall()]
        dropped = [dict(r) for r in c.execute(
            """SELECT n.fp,n.name,n.cc,n.delay,n.score,n.dead_streak FROM nodes n
               WHERE n.dead_streak>0 AND n.blocked=0 ORDER BY n.dead_streak DESC, n.score DESC LIMIT 12""").fetchall()]
        alerts = [dict(r) for r in c.execute("SELECT * FROM alerts ORDER BY id DESC LIMIT 60").fetchall()]
    series = [{"t": r["h"] * 3600, "alive": r["ok"], "checked": r["n"], "delay": round(r["d"] or 0)}
              for r in rows]
    return {"series": series, "daily": list(reversed(daily)), "runs": runs_list,
            "new_nodes": new_nodes, "dropped": dropped, "alerts": alerts}


@app.get("/api/alerts")
def list_alerts(level: str = "", only: str = "", limit: int = 100):
    where, args = ["1=1"], []
    if level:
        where.append("level=?"); args.append(level)
    if only == "unread":
        where.append("acked=0")
    with db.conn() as c:
        rows = [dict(r) for r in c.execute(
            f"SELECT * FROM alerts WHERE {' AND '.join(where)} ORDER BY id DESC LIMIT ?",
            args + [limit]).fetchall()]
        unread = c.execute("SELECT COUNT(*) c FROM alerts WHERE acked=0").fetchone()["c"]
    return {"items": rows, "unread": unread}


@app.post("/api/alerts/ack")
def ack_alerts(body: dict):
    ids = body.get("ids") or []
    all_ = body.get("all")
    with db.conn() as c:
        if all_:
            c.execute("UPDATE alerts SET acked=1 WHERE acked=0")
        elif ids:
            qs = ",".join("?" * len(ids))
            c.execute(f"UPDATE alerts SET acked=1 WHERE id IN ({qs})", ids)
        c.commit()
    return {"ok": True}


@app.get("/api/pushes")
def list_pushes(limit: int = 30):
    with db.conn() as c:
        return [dict(r) for r in c.execute(
            "SELECT id,ts,url,ok,status,err,payload FROM pushes ORDER BY id DESC LIMIT ?", (limit,)).fetchall()]


# ---------------- settings / misc ----------------
@app.get("/api/settings")
def get_s():
    return db.get_settings()


@app.post("/api/settings")
def set_s(body: SettingsIn):
    db.set_settings(body.data)
    return db.get_settings()


@app.post("/api/webhook/test")
def test_hook():
    cfg = db.get_settings()
    return notify.test_webhook(cfg)


@app.get("/api/export")
def export_all(fmt: str = "clash", min_score: float = 0, grade: str = ""):
    with db.conn() as c:
        rows = [dict(r) for r in c.execute(
            "SELECT * FROM nodes WHERE blocked=0 AND dead_streak=0 ORDER BY score DESC, delay").fetchall()]
    if min_score:
        rows = [r for r in rows if (r.get("score") or 0) >= min_score]
    if grade:
        rows = [r for r in rows if _grade(r.get("score") or 0) == grade.upper()]
    body, ctype = _render(rows, fmt)
    return Response(content=body, media_type=ctype)


@app.get("/api/stats")
def stats():
    with db.conn() as c:
        total = c.execute("SELECT COUNT(*) c FROM nodes").fetchone()["c"]
        checks = c.execute("SELECT COUNT(*) c FROM node_checks").fetchone()["c"]
        alerts = c.execute("SELECT COUNT(*) c FROM alerts").fetchone()["c"]
        pushes = c.execute("SELECT COUNT(*) c FROM pushes").fetchone()["c"]
        db_size = db.DB.stat().st_size if db.DB.exists() else 0
    return {"nodes": total, "checks": checks, "alerts": alerts, "pushes": pushes,
            "db_size": db_size, "version": "2.0"}


from starlette.responses import FileResponse as _FileResponse, HTMLResponse


_VER = ""          # 全站资源版本（所有 js/css 的最新 mtime）


def _calc_ver():
    """版本 = web/js 与 web/css 下所有文件的最新 mtime，任何改动立即失效整图缓存。"""
    global _VER
    latest = 0
    for d in ("js", "css"):
        for f in (ROOT / "web" / d).rglob("*"):
            if f.suffix in (".js", ".css") and "vendor" not in f.parts and "archive" not in f.parts:
                latest = max(latest, int(f.stat().st_mtime))
    _VER = str(latest)
    return _VER


def _bust_js(text: str) -> str:
    """ES module 的 import 路径统一以 .js' 或 .js" 结尾，字符串替换即可全图版本化。"""
    return text.replace(".js'", ".js?v=" + _VER + "'").replace('.js"', '.js?v=' + _VER + '"')


class _NoCacheStatic(StaticFiles):
    """开发/私有部署友好：HTML/JS/CSS 始终 revalidate + import 版本化，
    避免改版后浏览器吃旧缓存（包括 ES module 的磁盘缓存）。"""

    def file_response(self, *args, **kwargs):
        resp = super().file_response(*args, **kwargs)
        # 注意：304（NotModifiedResponse）会在 super().file_response 内部直接返回，
        # 走不到这里 —— 入口文件（/、/index.html、/js/app.js）因此不能用挂载方式服务，
        # 必须走下面的显式路由，保证永远 200 全量返回。
        if isinstance(resp, _FileResponse):
            resp.headers["Cache-Control"] = "no-cache"
            full = str(getattr(resp, "path", "")).replace("\\", "/")
            if full.endswith(".js") and "/js/" in full:
                _calc_ver()
                body = _bust_js(io.open(full, "r", encoding="utf-8").read())
                return Response(
                    content=body,
                    media_type="application/javascript; charset=utf-8",
                    headers={"Cache-Control": "no-cache"},
                )
        return resp


def _index_html() -> str:
    """index.html 注入资源版本：入口 script/link 全部 ?v= 化。"""
    _calc_ver()
    body = io.open(ROOT / "web" / "index.html", "r", encoding="utf-8").read()
    body = re.sub(r'(src="/js/[^"]+?\.js)(?!\?)"', rf'\g<1>?v={_VER}"', body)
    body = re.sub(r'(href="/css/[^"]+?\.css)(?!\?)"', rf'\g<1>?v={_VER}"', body)
    return body


@app.get("/", include_in_schema=False)
@app.get("/index.html", include_in_schema=False)
async def _index_route():
    # 显式路由优先于 StaticFiles 挂载；不带 ETag => 浏览器每次都拿全量，杜绝 304 吃旧入口
    return Response(
        content=_index_html(),
        media_type="text/html; charset=utf-8",
        headers={"Cache-Control": "no-cache"},
    )


@app.get("/js/app.js", include_in_schema=False)
async def _app_js_route():
    # 同上：app.js 若 unchanged 会被浏览器 304 到远古缓存（内部 import 无版本号），
    # 整个模块图就会永远停在旧代码 —— 必须无条件 200 全量。
    _calc_ver()
    body = _bust_js(io.open(ROOT / "web" / "js" / "app.js", "r", encoding="utf-8").read())
    return Response(
        content=body,
        media_type="application/javascript; charset=utf-8",
        headers={"Cache-Control": "no-cache"},
    )


app.mount("/", _NoCacheStatic(directory=str(ROOT / "web"), html=True), name="web")
