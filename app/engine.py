# -*- coding: utf-8 -*-
"""采集 + 测活引擎 v2：两级测活 → 深度探测 → 评分 → 入库"""
from __future__ import annotations

import html as htmllib
import json
import random
import re
import shutil
import socket
import subprocess
import tempfile
import threading
import time
import urllib.parse
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

import requests
import yaml

from . import db, parser, probe

UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0 Safari/537.36")
GEO_CACHE = db.DATA / "geo_cache.json"


class Ctx:
    """一轮运行的上下文:日志行 + 取消位 + 阶段进度"""
    def __init__(self, run_id: int):
        self.run_id = run_id
        self.lines: list[str] = []
        self.cancelled = False
        self.lock = threading.Lock()
        self.stage = "init"
        self.progress = 0.0
        self.raw = 0
        self.uniq = 0
        self.tcp = 0
        self.live = 0
        self.deep = 0
        self.score_avg = 0.0
        self.detail: dict = {}

    def log(self, msg: str):
        stamp = time.strftime("%H:%M:%S")
        with self.lock:
            self.lines.append(f"[{stamp}] {msg}")
            if len(self.lines) > 900:
                del self.lines[:300]

    def set(self, stage: str, progress: float):
        self.stage = stage
        self.progress = round(progress, 3)


def http_get(url: str, retries: int = 2, timeout: int = 20) -> str | None:
    for i in range(1, retries + 1):
        try:
            r = requests.get(url, headers={"User-Agent": UA}, timeout=timeout)
            if r.status_code == 429:
                time.sleep(2.5 * i); continue
            r.raise_for_status()
            return r.text
        except Exception:
            if i == retries:
                return None
            time.sleep(1.2 * i)
    return None


# ---------------- 采集 ----------------
def fetch_tg(channel: str, pages: int, ctx: Ctx) -> list[str]:
    out: list[str] = []
    before = None
    for _ in range(max(1, pages)):
        url = f"https://t.me/s/{channel}" + (f"?before={before}" if before else "")
        txt = http_get(url, retries=1, timeout=20)
        if not txt:
            break
        out += parser.URI_RE.findall(htmllib.unescape(txt))
        ids = [int(x) for x in re.findall(r'data-post="[^/"]+/(\d+)"', txt)]
        if not ids:
            break
        before = min(ids)
        time.sleep(0.5)
    return out


def fetch_feed(url: str) -> list[str]:
    raw = http_get(url, retries=2)
    return parser.extract(raw) if raw else []


# ---------------- 测活 ----------------
def udp_ok(p: dict, timeout: float) -> bool:
    """QUIC 类节点(hysteria2 / tuic)的连通性探测。

    早期实现只做 getaddrinfo —— 域名能解析就算"TCP 存活"，等于把 DNS
    可用性当成节点可用性，漏斗里的 tcp_count 被系统性高估。
    这里改成真的发一个 UDP 包探一探：
      - connected UDP socket 收到 ICMP port unreachable 会抛
        ConnectionResetError → 端口关闭，判定死亡；
      - 能收到回包 → 活着；
      - 静默超时 → 中间可能过滤 ICMP，判为"可能活着"（放行，交给后面
        mihomo 的真实延迟判定兜底）。
    """
    host = str(p.get("server") or "")
    port = parser.clean_port(p.get("port"))
    if not host or port <= 0:
        return False
    try:
        infos = socket.getaddrinfo(host, port, 0, socket.SOCK_DGRAM)
    except Exception:
        return False
    if not infos:
        return False
    fam, _, _, _, addr = infos[0]
    s = None
    try:
        s = socket.socket(fam, socket.SOCK_DGRAM)
        s.settimeout(max(0.8, min(timeout, 3.0)))
        s.connect(addr)
        s.send(b"\x00" * 64)
        try:
            s.recv(64)
            return True
        except (socket.timeout, TimeoutError):
            # 无回包：可能被过滤 ICMP，放行交给深层判定
            return True
        except ConnectionResetError:
            return False
        except OSError:
            return False
    except ConnectionResetError:
        return False
    except Exception:
        return False
    finally:
        if s is not None:
            try:
                s.close()
            except Exception:
                pass


def tcp_ok(p: dict, timeout: float) -> bool:
    host = str(p.get("server") or "")
    port = parser.clean_port(p.get("port"))
    if not host or port <= 0:
        return False
    if p.get("type") in ("hysteria2", "tuic"):
        return udp_ok(p, timeout)
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except Exception:
        return False


def find_mihomo(hint: str = "") -> str | None:
    if hint and Path(hint).exists():
        return hint
    for n in ("mihomo", "clash-meta", "clash", "mihomo.exe", "clash-meta.exe"):
        p = shutil.which(n)
        if p:
            return p
    here = Path(__file__).resolve().parent.parent / "bin"
    for n in ("mihomo.exe", "mihomo"):
        if (here / n).exists():
            return str(here / n)
    return None


def _dump_mihomo_log(work: Path, logf, ctx: Ctx, tail: int = 6):
    try:
        logf.flush()
    except Exception:
        pass
    try:
        txt = (work / "mihomo.log").read_text("utf-8", errors="replace").strip().splitlines()
        for line in txt[-tail:]:
            ctx.log("  mihomo| " + line[:200])
    except Exception:
        pass


def _parse_bad_index(text: str) -> int | None:
    """从 mihomo 报错里解析「第几个 proxy 有问题」。
    mihomo 的报错格式在不同版本不一样，多模式兜底。"""
    patterns = [
        r"proxy (\d+):",                    # proxy 43: invalid ...
        r"proxy\[(\d+)\]",                  # proxy[43]
        r"proxies\[(\d+)\]",
        r"initial proxy (\d+)",
        r"Proxy (\d+) ",
    ]
    for pat in patterns:
        m = re.search(pat, text, re.I)
        if m:
            try:
                return int(m.group(1))
            except Exception:
                pass
    return None


def _bisect_bad_proxy(proxies: list[dict], cfg: dict, ctx: Ctx, depth: int = 0) -> list[dict]:
    """无法定位坏节点时，二分找出能成功启动的最大子集。

    mihomo 是「一个节点坏，整份配置就废」，必须自愈，否则一批归零。
    """
    binary = find_mihomo(cfg.get("mihomo_binary", ""))
    if not binary or not proxies or depth > 10:
        return []

    # 用「只加载这一半」的方式试探：直接构造最小配置起进程，不跑探测
    def loadable(sub: list[dict]) -> bool:
        if not sub:
            return True
        p = random.randint(20000, 40000)
        ct = random.randint(20001, 40001)
        w = Path(tempfile.mkdtemp(prefix="subhub-bisect-"))
        try:
            f = w / "c.yaml"
            f.write_text(yaml.safe_dump({
                "mixed-port": p, "external-controller": f"127.0.0.1:{ct}",
                "allow-lan": False, "mode": "global", "log-level": "silent",
                "proxies": sub}, allow_unicode=True, sort_keys=False), encoding="utf-8")
            lg = open(w / "m.log", "w", encoding="utf-8", errors="replace")
            pr = subprocess.Popen([binary, "-d", str(w), "-f", str(f)],
                                  stdout=lg, stderr=subprocess.STDOUT)
            sess = requests.Session()
            sess.trust_env = False
            ok = False
            for _ in range(40):
                if pr.poll() is not None:
                    break
                try:
                    sess.get(f"http://127.0.0.1:{ct}/version", timeout=8)
                    ok = True
                    break
                except Exception:
                    time.sleep(0.15)
            try:
                pr.terminate(); pr.wait(timeout=3)
            except Exception:
                try: pr.kill()
                except Exception: pass
            try: lg.close()
            except Exception: pass
            return ok
        except Exception:
            return False
        finally:
            shutil.rmtree(w, ignore_errors=True)

    # 返回「能成功加载的子集」。
    # 注意：早期实现把递归结果当成"坏节点列表"去做差集，方向正好反了 ——
    # 会把坏节点留下、把好节点剔掉，二分自愈反而越修越糟。
    if len(proxies) == 1:
        return list(proxies) if loadable(proxies) else []
    half = len(proxies) // 2
    left, right = proxies[:half], proxies[half:]
    if loadable(left):
        return left + _bisect_bad_proxy(right, cfg, ctx, depth + 1)
    if loadable(right):
        return _bisect_bad_proxy(left, cfg, ctx, depth + 1) + right
    return (_bisect_bad_proxy(left, cfg, ctx, depth + 1)
            + _bisect_bad_proxy(right, cfg, ctx, depth + 1))


def mihomo_delays(proxies: list[dict], cfg: dict, ctx: Ctx) -> dict[str, int]:
    binary = find_mihomo(cfg.get("mihomo_binary", ""))
    if not binary:
        ctx.log("未找到 mihomo,跳过真实延迟测试(仅 TCP 存活)")
        return {}
    port = random.randint(20000, 40000)
    ctl = random.randint(20001, 40001)
    work = Path(tempfile.mkdtemp(prefix="subhub-"))
    f = work / "config.yaml"
    f.write_text(yaml.safe_dump({
        "mixed-port": port, "external-controller": f"127.0.0.1:{ctl}",
        "allow-lan": False, "mode": "global", "log-level": "silent",
        "proxies": proxies}, allow_unicode=True, sort_keys=False), encoding="utf-8")
    logf = open(work / "mihomo.log", "w", encoding="utf-8", errors="replace")
    proc = subprocess.Popen([binary, "-d", str(work), "-f", str(f)],
                            stdout=logf, stderr=subprocess.STDOUT)
    api = f"http://127.0.0.1:{ctl}"
    s = requests.Session()
    s.trust_env = False
    s.proxies = {}
    try:
        ready = False
        for _ in range(80):
            if proc.poll() is not None:
                # 进程直接退出 → 一定是配置问题，先看日志能不能定位到具体节点
                ctx.log(f"mihomo 启动失败(code={proc.returncode})，尝试自愈")
                _dump_mihomo_log(work, logf, ctx)
                try:
                    text = (work / "mihomo.log").read_text("utf-8", errors="replace")
                except Exception:
                    text = ""
                idx = _parse_bad_index(text)
                proc.terminate()
                try: proc.wait(timeout=5)
                except Exception: proc.kill()
                logf.close()
                shutil.rmtree(work, ignore_errors=True)
                if idx is not None and 0 <= idx < len(proxies) and len(proxies) > 1:
                    ctx.log(f"定位到第 {idx} 个节点污染配置，剔除后重试")
                    rest = [p for i, p in enumerate(proxies) if i != idx]
                    return mihomo_delays(rest, cfg, ctx)
                if len(proxies) > 2:
                    ctx.log("无法定位坏节点，改用二分排查（耗时略长）")
                    keep = _bisect_bad_proxy(proxies, cfg, ctx)
                    if keep and len(keep) < len(proxies):
                        ctx.log(f"自愈完成：保留 {len(keep)} / {len(proxies)} 个可用配置")
                        return mihomo_delays(keep, cfg, ctx)
                ctx.log("自愈失败，回退到 TCP 结果")
                return {}
            try:
                s.get(api + "/version", timeout=0.8)
                ready = True
                break
            except Exception:
                time.sleep(0.25)
        if not ready:
            text = ""
            try:
                text = (work / "mihomo.log").read_text("utf-8", errors="replace")
            except Exception:
                pass
            idx = _parse_bad_index(text)
            if idx is not None and len(proxies) > 1 and 0 <= idx < len(proxies):
                ctx.log(f"配置被第 {idx} 个节点污染,剔除后重试")
                rest = [p for i, p in enumerate(proxies) if i != idx]
                proc.terminate()
                try:
                    proc.wait(timeout=5)
                except Exception:
                    proc.kill()
                logf.close()
                shutil.rmtree(work, ignore_errors=True)
                return mihomo_delays(rest, cfg, ctx)
            ctx.log("mihomo 启动超时,回退到 TCP 结果")
            _dump_mihomo_log(work, logf, ctx)
            return {}
        test_url = cfg.get("test_url") or "http://www.gstatic.com/generate_204"
        tmo = int(cfg.get("test_timeout_ms", 5000))
        conc = int(cfg.get("test_concurrency", 32))
        res: dict[str, int] = {}
        done = 0
        total = len(proxies)

        def probe_one(name):
            try:
                r = s.get(f"{api}/proxies/{urllib.parse.quote(name, safe='')}/delay",
                          params={"url": test_url, "timeout": tmo}, timeout=tmo / 1000 + 3)
                j = r.json()
                return name, int(j["delay"]) if "delay" in j else None
            except Exception:
                return name, None

        with ThreadPoolExecutor(max_workers=conc) as ex:
            for fut in as_completed([ex.submit(probe_one, p["name"]) for p in proxies]):
                if ctx.cancelled:
                    break
                n, d = fut.result(); done += 1
                if d:
                    res[n] = d
                if done % 25 == 0:
                    ctx.set("probe", 0.44 + 0.16 * done / max(1, total))
                    ctx.log(f"延迟测试 {done}/{total} · 通过 {len(res)}")
        return res
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except Exception:
            proc.kill()
        try:
            logf.close()
        except Exception:
            pass
        shutil.rmtree(work, ignore_errors=True)


# ---------------- 地理定位 ----------------
def geo_lookup(servers: list[str], ctx: Ctx) -> dict[str, str]:
    cache: dict[str, str] = {}
    if GEO_CACHE.exists():
        try:
            cache = json.loads(GEO_CACHE.read_text("utf-8"))
        except Exception:
            pass
    todo = [s for s in servers if s not in cache]
    if not todo:
        return cache
    ctx.log(f"地理定位 {len(todo)} 个新地址")
    for i in range(0, len(todo), 100):
        chunk = todo[i:i + 100]
        try:
            r = requests.post("http://ip-api.com/batch?fields=status,countryCode,query",
                              json=[{"query": s} for s in chunk], timeout=20)
            for it in r.json():
                cache[it.get("query", "")] = it.get("countryCode", "") if it.get("status") == "success" else ""
        except Exception as e:
            ctx.log(f"geo 批次失败 {type(e).__name__}")
        time.sleep(1.4)
    GEO_CACHE.write_text(json.dumps(cache), encoding="utf-8")
    return cache


# ---------------- 告警 ----------------
QUEUED_ALERTS: list[tuple] = []


def raise_alert(level: str, rule: str, title: str, detail: str = "", fp: str = ""):
    """写告警。跑批过程中主事务持有写锁，这里只做内存排队，
    由 start_run 在事务结束后统一落库，避免自己把自己锁死。"""
    QUEUED_ALERTS.append((time.time(), level, rule, title, detail, fp))


def flush_alerts():
    if not QUEUED_ALERTS:
        return
    pending = QUEUED_ALERTS[:]
    QUEUED_ALERTS.clear()
    try:
        with db.conn() as c:
            c.executemany(
                "INSERT INTO alerts(ts,level,rule,title,detail,fp) VALUES(?,?,?,?,?,?)", pending)
            c.commit()
    except Exception:
        pass


# ---------------- 主流程 ----------------
def run_once(ctx: Ctx, trigger: str = "manual"):
    cfg = db.get_settings()
    with db.conn() as c:
        sources = c.execute("SELECT * FROM sources WHERE enabled=1").fetchall()

    tg_srcs = [s for s in sources if s["kind"] == "tg"]
    feed_srcs = [s for s in sources if s["kind"] == "feed"]
    pages = int(cfg.get("tg_pages", 2))

    ctx.set("collect", 0.02)
    ctx.log(f"开始采集:{len(tg_srcs)} 个 TG 频道 + {len(feed_srcs)} 个订阅源")
    raw: list[str] = []
    stat: dict[str, tuple[int, bool]] = {}

    if tg_srcs:
        with ThreadPoolExecutor(max_workers=6) as ex:
            futs = {ex.submit(fetch_tg, s["name"], pages, ctx): s for s in tg_srcs}
            for fut in as_completed(futs):
                if ctx.cancelled: break
                s = futs[fut]
                try:
                    got = fut.result()
                except Exception:
                    got = []
                raw += got
                stat[s["id"]] = (len(got), len(got) > 0)
                ctx.log(f"TG @{s['name']}: {len(got)} 条")

    if feed_srcs:
        with ThreadPoolExecutor(max_workers=6) as ex:
            futs = {ex.submit(fetch_feed, s["url"]): s for s in feed_srcs}
            for fut in as_completed(futs):
                if ctx.cancelled: break
                s = futs[fut]
                try:
                    got = fut.result()
                except Exception:
                    got = []
                raw += got
                stat[s["id"]] = (len(got), len(got) > 0)
                ctx.log(f"源 {s['name']}: {len(got)} 条")

    if stat:
        with db.conn() as c:
            for sid, (n, ok) in stat.items():
                c.execute("""UPDATE sources SET last_run=?,last_count=?,last_ok=?,
                             total_count=total_count+?,total_runs=total_runs+1,
                             total_ok=total_ok+?,
                             ok_streak=CASE WHEN ?=1 THEN ok_streak+1 ELSE 0 END,
                             fail_streak=CASE WHEN ?=1 THEN 0 ELSE fail_streak+1 END
                             WHERE id=?""",
                          (time.time(), n, 1 if ok else 0, n, 1 if ok else 0,
                           1 if ok else 0, 1 if ok else 0, sid))
            c.commit()
    ctx.raw = len(raw)
    ctx.log(f"采集完成,原始记录 {len(raw)} 条")

    ctx.set("parse", 0.2)
    parsed: list[dict] = []
    seen = set()
    bad = 0
    for u in raw:
        try:
            p = parser.parse_uri(u)
        except Exception:
            p = None
        if not p:
            continue
        p["port"] = parser.clean_port(p.get("port"))
        if not p.get("server") or not p["port"]:
            continue
        ok, why = parser.validate_proxy(p)
        if not ok:
            bad += 1
            continue
        fp = parser.fingerprint(p)
        if fp in seen:
            continue
        seen.add(fp)
        p["_fp"] = fp
        parsed.append(p)
    ctx.uniq = len(parsed)
    ctx.log(f"解析去重后 {len(parsed)} 个唯一节点" + (f"(丢弃 {bad} 个非法节点)" if bad else ""))

    cap = int(cfg.get("max_candidates", 1500))
    cand = parsed
    if cap and len(cand) > cap:
        random.shuffle(cand)
        cand = cand[:cap]
        ctx.log(f"随机抽样 {cap} 个进入测活")

    ctx.set("tcp", 0.28)
    to = float(cfg.get("tcp_timeout", 3.0))
    cc = int(cfg.get("tcp_concurrency", 100))
    alive: list[dict] = []
    with ThreadPoolExecutor(max_workers=cc) as ex:
        futs = {ex.submit(tcp_ok, p, to): p for p in cand}
        for i, fut in enumerate(as_completed(futs), 1):
            if ctx.cancelled: break
            try:
                if fut.result():
                    alive.append(futs[fut])
            except Exception:
                pass
            if i % 100 == 0:
                ctx.set("tcp", 0.28 + 0.14 * i / max(1, len(cand)))
    ctx.tcp = len(alive)
    ctx.log(f"TCP 存活 {len(alive)} / {len(cand)}")

    delays: dict[str, int] = {}
    if alive:
        ctx.set("probe", 0.44)
        used_names: set[str] = set()
        for p in alive:
            # mihomo 是 name-keyed（/proxies/{name}/delay），名字必须全局唯一。
            # 旧写法只取 fp[:6]（24 bit，同轮同名概率随规模上升），
            # 一旦撞名会测错节点甚至让整份配置行为异常。
            base = f"{p['type']}-{p['_fp'][:10]}"
            name, n = base, 1
            while name in used_names:
                n += 1
                name = f"{base}-{n}"
            used_names.add(name)
            p["name"] = name
        delays = mihomo_delays(alive, cfg, ctx)
        mx = int(cfg.get("max_delay", 3000))
        if delays:
            before = len(alive)
            alive = [p for p in alive if delays.get(p["name"], 0) and delays[p["name"]] <= mx]
            alive.sort(key=lambda p: delays.get(p["name"], 99999))
            ctx.log(f"真实可用 {len(alive)} / {before}")
        else:
            ctx.log("真实延迟未测,按 TCP 存活入库")

    # ---------- 深度探测 ----------
    deep_res: dict[str, dict] = {}
    if alive and str(cfg.get("deep_enable", "1")) == "1":
        ctx.set("deep", 0.62)
        top_n = int(cfg.get("deep_top_n", 40) or 40)
        with db.conn() as c:
            favs = {r["fp"] for r in c.execute("SELECT fp FROM nodes WHERE favorite=1").fetchall()}
        alive.sort(key=lambda p: (0 if p["_fp"] in favs else 1, delays.get(p["name"], 99999)))
        picks = alive[:max(0, top_n)]
        ctx.log(f"深度探测 {len(picks)} 个节点（测速 / 解锁 / 出口情报）")
        items = [{"fp": p["_fp"], "proxy": {k: v for k, v in p.items() if not k.startswith("_")},
                  "delay": delays.get(p["name"], 0)} for p in picks]
        deep_res = probe.deep_probe(items, cfg, log=ctx.log, cancel=lambda: ctx.cancelled)
        ctx.deep = len(deep_res)
        ctx.log(f"深度探测完成 {len(deep_res)} / {len(picks)}")

    ctx.set("geo", 0.9)
    geo = geo_lookup(sorted({str(p["server"]) for p in alive}), ctx) if alive else {}

    ctx.set("save", 0.94)
    now = time.time()
    vault_streak = int(cfg.get("auto_vault_streak", 3))
    vault_score = float(cfg.get("auto_vault_min_score", 0) or 0)
    purge_streak = int(cfg.get("dead_purge_streak", 3))
    alive_fp = set()
    scores: list[float] = []

    with db.conn() as c:
        hist_rows = c.execute(
            "SELECT fp,ok,delay FROM node_checks WHERE ts>? ORDER BY ts", (now - 7 * 86400,)).fetchall()
    hist: dict[str, list[dict]] = {}
    for r in hist_rows:
        hist.setdefault(r["fp"], []).append({"ok": r["ok"], "delay": r["delay"]})

    with db.conn() as c:
        for p in alive:
            fp = p["_fp"]
            alive_fp.add(fp)
            cc_code = (geo.get(str(p["server"])) or "").upper()
            delay = delays.get(p["name"], 0)
            d = deep_res.get(fp) or {}
            ipi = d.get("ip_info") or {}
            if ipi.get("cc"):
                cc_code = ipi["cc"].upper()
            name = f"{cc_code or 'XX'} · {fp[:4]}"

            row = c.execute("SELECT * FROM nodes WHERE fp=?", (fp,)).fetchone()
            speed = float(d.get("speed") or (row["speed"] if row else 0) or 0)
            unlock_json = json.dumps(d.get("unlock") or {}, ensure_ascii=False) if d.get("unlock") else (
                row["unlock_json"] if row else "")
            ip_info = json.dumps(ipi, ensure_ascii=False) if ipi else (row["ip_info"] if row else "")
            checks = hist.get(fp, []) + [{"ok": 1, "delay": delay}]
            # 稳定性必须"真测出来"才算数：样本不足时不编造 0.7（那会让新节点
            # 带着假证据提高置信度，与「没测 ≠ 满分」的原则自相矛盾）。
            # 沿用上一轮的实测值，没有就是 None → 不参与加权、压低置信度。
            prev_stab = None
            if row is not None and row["s_stability"] not in (None, ""):
                try:
                    v = float(row["s_stability"])
                    prev_stab = v if v > 0 else None   # 0 表示"没测过"，不是"实测 0 分"
                except Exception:
                    prev_stab = None
            if len(checks) >= 4:
                stab = probe.stability_from_checks(checks)
            else:
                stab = prev_stab

            base = {"delay": delay, "speed": speed, "s_stability": stab,
                    "unlock_json": unlock_json, "ip_info": ip_info}
            score, sdetail = db.compute_score(base, cfg)
            scores.append(score)

            proxy_json = json.dumps({k: v for k, v in p.items() if not k.startswith("_")}, ensure_ascii=False)
            if row:
                c.execute("""UPDATE nodes SET cc=?,delay=?,speed=?,proxy=?,alive_streak=alive_streak+1,
                             dead_streak=0,last_alive=?,last_checked=?,
                             score=?,s_latency=?,s_speed=?,s_stability=?,s_unlock=?,s_purity=?,
                             unlock_json=?,ip_info=?,quality_at=?,
                             speed_at=CASE WHEN ?>0 THEN ? ELSE speed_at END,
                             deep_at=CASE WHEN ?>0 THEN ? ELSE deep_at END,
                             name=CASE WHEN favorite=1 THEN name ELSE ? END WHERE fp=?""",
                          (cc_code, delay, speed, proxy_json, now, now,
                           score, sdetail.get("latency") or 0, sdetail.get("speed") or 0,
                           sdetail.get("stability") or 0, sdetail.get("unlock") or 0,
                           sdetail.get("purity") or 0, unlock_json, ip_info, now,
                           1 if speed > 0 else 0, now,
                           1 if d else 0, now,
                           name, fp))
            else:
                c.execute("""INSERT INTO nodes(fp,name,type,server,port,cc,delay,speed,proxy,alive_streak,
                             dead_streak,favorite,first_seen,last_alive,last_checked,
                             score,s_latency,s_speed,s_stability,s_unlock,s_purity,
                             unlock_json,ip_info,quality_at,speed_at,deep_at)
                             VALUES(?,?,?,?,?,?,?,?,?,1,0,0,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                          (fp, name, p["type"], str(p["server"]), p["port"], cc_code,
                           delay, speed, proxy_json, now, now, now,
                           score, sdetail.get("latency") or 0, sdetail.get("speed") or 0,
                           sdetail.get("stability") or 0, sdetail.get("unlock") or 0,
                           sdetail.get("purity") or 0, unlock_json, ip_info, now,
                           now if speed > 0 else 0, now if d else 0))
            c.execute("INSERT INTO node_checks(fp,run_id,ts,ok,delay,speed,score) VALUES(?,?,?,1,?,?,?)",
                      (fp, ctx.run_id, now, delay, speed, score))
            if vault_streak > 0:
                c.execute("""UPDATE nodes SET favorite=1 WHERE fp=? AND alive_streak>=?
                             AND favorite=0 AND score>=?""",
                          (fp, vault_streak, vault_score))

        all_fp = [r["fp"] for r in c.execute("SELECT fp FROM nodes").fetchall()]
        dead = [fp for fp in all_fp if fp not in alive_fp]
        for fp in dead:
            c.execute("""UPDATE nodes SET dead_streak=dead_streak+1, last_checked=?,
                         score=score*0.9 WHERE fp=? AND dead_streak < 999""", (now, fp))
            c.execute("INSERT INTO node_checks(fp,run_id,ts,ok,delay,speed,score) VALUES(?,?,?,0,0,0,0)",
                      (fp, ctx.run_id, now))

        if str(cfg.get("alert_fav_offline", "1")) == "1":
            for r in c.execute("""SELECT fp,name,delay FROM nodes WHERE favorite=1 AND dead_streak=1
                                  AND last_checked=?""", (now,)).fetchall():
                raise_alert("warn", "fav_offline", f"收藏节点掉线：{r['name']}",
                            f"节点 {r['fp'][:8]} 本轮未通过测活，已标记为僵死（仍会保留）。", r["fp"])

        if purge_streak > 0:
            n = c.execute("""DELETE FROM nodes WHERE dead_streak>=? AND favorite=0 AND blocked=0""",
                          (purge_streak,)).rowcount
            if n:
                ctx.log(f"清理连续 {purge_streak} 轮失效节点 {n} 个")
        c.commit()
        total = c.execute("SELECT COUNT(*) c FROM nodes").fetchone()["c"]
        favs = c.execute("SELECT COUNT(*) c FROM nodes WHERE favorite=1").fetchone()["c"]
        avg_score = c.execute("SELECT AVG(score) FROM nodes WHERE dead_streak=0 AND score>0").fetchone()[0] or 0

    ctx.live = len(alive_fp)
    ctx.score_avg = round(avg_score, 1)
    ctx.log(f"入库完成:共 {total} 个节点,收藏 {favs} 个,平均分 {ctx.score_avg}")

    try:
        check_alerts(ctx, cfg, scores)
    except Exception as e:
        ctx.log(f"告警判定失败: {e}")

    ctx.set("done", 1.0)


def check_alerts(ctx: Ctx, cfg: dict, scores: list[float]):
    with db.conn() as c:
        alive = c.execute("SELECT COUNT(*) c FROM nodes WHERE dead_streak=0 AND blocked=0").fetchone()["c"]
        avg_delay = c.execute("SELECT AVG(delay) a FROM nodes WHERE dead_streak=0 AND delay>0").fetchone()["a"] or 0
        prev = c.execute("SELECT id FROM runs WHERE status='done' AND id<? ORDER BY id DESC LIMIT 1",
                         (ctx.run_id,)).fetchone()
        prev_alive = None
        if prev:
            prev_alive = c.execute("""SELECT COUNT(DISTINCT fp) c FROM node_checks
                                      WHERE run_id=? AND ok=1""", (prev["id"],)).fetchone()["c"]

    def fire(level, rule, title, detail=""):
        raise_alert(level, rule, title, detail)

    min_alive = int(cfg.get("alert_min_alive", 20) or 0)
    if min_alive and alive < min_alive:
        fire("critical" if alive == 0 else "warn", "low_alive",
             f"可用节点仅 {alive} 个（阈值 {min_alive}）",
             "节点池水位过低，建议立即补采或检查来源。")

    drop_pct = float(cfg.get("alert_drop_pct", 40) or 0)
    if prev_alive and prev_alive >= 10 and drop_pct:
        drop = (prev_alive - alive) / prev_alive * 100
        if drop >= drop_pct:
            fire("warn", "alive_drop", f"可用数环比下降 {drop:.0f}%",
                 f"上一轮 {prev_alive} → 本轮 {alive}。")

    max_delay = float(cfg.get("alert_max_delay", 1200) or 0)
    if max_delay and avg_delay > max_delay:
        fire("warn", "avg_delay", f"平均延迟 {avg_delay:.0f}ms 超过阈值",
             f"阈值 {max_delay:.0f}ms，网络可能整体拥塞。")

    sf = int(cfg.get("alert_source_fails", 2) or 0)
    if sf:
        with db.conn() as c:
            bad = c.execute("SELECT name,fail_streak FROM sources WHERE enabled=1 AND fail_streak>=?",
                            (sf,)).fetchall()
        for b in bad:
            fire("warn", "source_fail", f"来源连续失败 {b['fail_streak']} 轮：{b['name']}",
                 "该来源最近几轮没有抓到任何节点，可能已失效或被限流。")


def start_run(run_id: int, ctx: Ctx, trigger: str = "manual", push=None):
    try:
        run_once(ctx, trigger)
        with db.conn() as c:
            c.execute("""UPDATE runs SET finished=?,status=?,raw_count=?,uniq_count=?,tcp_count=?,
                         live_count=?,deep_count=?,score_avg=?,log=? WHERE id=?""",
                      (time.time(), "done", ctx.raw, ctx.uniq, ctx.tcp, ctx.live,
                       ctx.deep, ctx.score_avg, "\n".join(ctx.lines), run_id))
            c.commit()
        rollup_daily(ctx)
        flush_alerts()
        if push:
            try:
                push(ctx)
            except Exception:
                pass
    except Exception as e:
        import traceback
        ctx.log("运行失败: " + str(e))
        try:
            raise_alert("critical", "run_failed", f"本轮运行失败：{type(e).__name__}", str(e)[:300])
            flush_alerts()
        except Exception:
            pass
        with db.conn() as c:
            # 失败轮次也要把已经测出来的数字落库，否则 runs 里会残留上一轮的水位
            c.execute("""UPDATE runs SET finished=?,status=?,error=?,log=?,
                         raw_count=?,uniq_count=?,tcp_count=?,live_count=?,deep_count=?,score_avg=?
                         WHERE id=?""",
                      (time.time(), "failed", str(e)[:500],
                       "\n".join(ctx.lines) + "\n" + traceback.format_exc(),
                       ctx.raw, ctx.uniq, ctx.tcp, ctx.live, ctx.deep, ctx.score_avg, run_id))
            c.commit()


def rollup_daily(ctx: Ctx):
    """写当日汇总（幂等 upsert）+ 数据保留策略"""
    day = time.strftime("%Y-%m-%d")
    with db.conn() as c:
        alive = c.execute("SELECT COUNT(*) c FROM nodes WHERE dead_streak=0 AND blocked=0").fetchone()["c"]
        total = c.execute("SELECT COUNT(*) c FROM nodes").fetchone()["c"]
        avg_delay = c.execute("SELECT AVG(delay) a FROM nodes WHERE dead_streak=0 AND delay>0").fetchone()["a"] or 0
        avg_score = c.execute("SELECT AVG(score) a FROM nodes WHERE dead_streak=0 AND score>0").fetchone()["a"] or 0
        new_nodes = c.execute("SELECT COUNT(*) c FROM nodes WHERE first_seen>?",
                              (time.time() - 86400,)).fetchone()["c"]
        c.execute("""INSERT INTO daily_stats(day,alive,total,avg_delay,avg_score,new_nodes,lost,runs)
                     VALUES(?,?,?,?,?,?,0,1)
                     ON CONFLICT(day) DO UPDATE SET alive=excluded.alive,total=excluded.total,
                     avg_delay=excluded.avg_delay,avg_score=excluded.avg_score,
                     new_nodes=excluded.new_nodes,runs=daily_stats.runs+1""",
                  (day, alive, total, round(avg_delay), round(avg_score, 1), new_nodes))
        c.execute("DELETE FROM node_checks WHERE ts<?", (time.time() - 7 * 86400,))
        c.execute("""DELETE FROM runs WHERE id NOT IN
                     (SELECT id FROM runs ORDER BY id DESC LIMIT 200)""")
        c.commit()
