#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
一级订阅采集器 (First-Hand Sub Collector) —— v1 遗留的【独立命令行脚本】

⚠️ 与服务端无关：app/ 下是另一套完整实现（数据库 / 评分 / 深度探测 / 告警 / WebUI）。
   两者互不引用；本脚本只把结果写进 out/，不碰 data/subhub.db。
   保留它是为了让 config.yaml + 命令行单独跑这条路还能用。

直接对接源头:Telegram 频道预览页 + 原始订阅源,跳过一切二手聚合仓库。
流程: 采集 -> 解析 -> 去重 -> TCP筛选 -> mihomo 真实延迟 -> 导出
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import html as htmllib
import json
import os
import random
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.parse
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

import requests
import yaml

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"
URI_RE = re.compile(r"(?:vless|vmess|trojan|ss|ssr|hysteria2|hy2|tuic)://[^\s<>\"'\\]+")
STATE = Path("out/state.json")


# ---------------- 基础工具 ----------------
def http_get(url: str, retries: int = 3, timeout: int = 25) -> str | None:
    headers = {"User-Agent": UA, "Accept": "*/*"}
    for i in range(1, retries + 1):
        try:
            r = requests.get(url, headers=headers, timeout=timeout)
            if r.status_code == 429:
                time.sleep(3 * i)
                continue
            r.raise_for_status()
            return r.text
        except Exception as e:
            if i == retries:
                print(f"  [x] {url[:70]} -> {type(e).__name__}")
                return None
            time.sleep(1.5 * i)
    return None


def b64maybe(s: str) -> str:
    s = s.strip().replace("-", "+").replace("_", "/")
    pad = "=" * (-len(s) % 4)
    try:
        out = base64.b64decode(s + pad).decode("utf-8", "replace")
        return out
    except Exception:
        return ""


def qs(uri: str) -> dict:
    p = urllib.parse.urlparse(uri)
    d = {k: v[0] for k, v in urllib.parse.parse_qs(p.query).items()}
    return d


def frag_name(uri: str, default: str) -> str:
    try:
        f = urllib.parse.urlparse(uri).fragment
    except Exception:
        return default
    if not f:
        return default
    return urllib.parse.unquote(f).strip() or default


def flag_of(name: str) -> str:
    """节点名以 <国旗><CC> 开头,国旗用于分组"""
    s = name or ""
    m = re.search(r"[\U0001F1E6-\U0001F1FF]{2}", s)
    if m:
        return m.group(0)
    m = re.match(r"\s*([A-Z]{2})\s", s)
    return m.group(1) if m else "其他"


# ---------------- 采集:Telegram ----------------
def tg_page(channel: str, before: int | None) -> tuple[str, list[int]]:
    url = f"https://t.me/s/{channel}"
    if before:
        url += f"?before={before}"
    txt = http_get(url, retries=2, timeout=20) or ""
    ids = [int(x) for x in re.findall(r'data-post="[^/"]+/(\d+)"', txt)]
    return txt, ids


def collect_telegram(cfg: dict) -> list[str]:
    chans = cfg.get("channels") or []
    pages = int(cfg.get("pages_per_channel", 1))
    conc = int(cfg.get("concurrency", 4))
    delay = float(cfg.get("delay", 0.8))
    found: list[str] = []

    def work(ch):
        got: list[str] = []
        before = None
        for _ in range(pages):
            txt, ids = tg_page(ch, before)
            if not txt:
                break
            got += URI_RE.findall(htmllib.unescape(txt))
            if not ids:
                break
            before = min(ids)
            time.sleep(delay)
        print(f"  [+] @{ch:<22} {len(got):>4} 条")
        return got

    with ThreadPoolExecutor(max_workers=conc) as ex:
        for f in as_completed([ex.submit(work, c) for c in chans]):
            try:
                found += f.result()
            except Exception:
                pass
    return found


# ---------------- 采集:原始订阅 ----------------
def collect_feeds(feeds: list[dict]) -> list[str]:
    found: list[str] = []

    def work(item):
        name, url = item.get("name", "feed"), item.get("url", "")
        raw = http_get(url)
        if not raw:
            return []
        raw = raw.strip()
        # 1) 纯链接文本
        uris = URI_RE.findall(raw)
        if uris:
            print(f"  [+] {name:<22} {len(uris):>4} 条 (txt)")
            return uris
        # 2) base64 订阅
        dec = b64maybe(raw)
        uris = URI_RE.findall(dec)
        if uris:
            print(f"  [+] {name:<22} {len(uris):>4} 条 (base64)")
            return uris
        # 3) clash yaml
        try:
            doc = yaml.safe_load(raw)
        except Exception:
            print(f"  [!] {name:<22} 无法识别格式")
            return []
        if isinstance(doc, dict):
            print(f"  [+] {name:<22} {len(doc.get('proxies') or []):>4} 个 proxy (yaml)")
            return [json.dumps(p, ensure_ascii=False) for p in (doc.get("proxies") or [])]
        print(f"  [!] {name:<22} 空订阅")
        return []

    with ThreadPoolExecutor(max_workers=6) as ex:
        for f in as_completed([ex.submit(work, i) for i in feeds]):
            try:
                found += f.result()
            except Exception:
                pass
    return found


# ---------------- 解析 ----------------
def parse_uri(uri: str) -> dict | None:
    if uri.startswith("{"):
        try:
            p = json.loads(uri)
        except Exception:
            return None
        t = str(p.get("type", "")).lower()
        if t in ("vless", "vmess", "trojan", "ss", "hysteria2", "hy2", "tuic"):
            return p
        return None
    if uri.startswith("vless://"):
        u = urllib.parse.urlparse(uri)
        q = qs(uri)
        net = q.get("type", "tcp")
        p = {
            "name": frag_name(uri, "vless"), "type": "vless", "server": u.hostname,
            "port": u.port, "uuid": urllib.parse.unquote(u.username or ""),
            "network": net, "udp": True, "tls": q.get("security") in ("tls", "reality", "xtls"),
            "servername": q.get("sni") or q.get("peer") or "",
            "client-fingerprint": q.get("fp") or "chrome",
        }
        if q.get("flow"):
            p["flow"] = q["flow"]
        if q.get("security") == "reality":
            p["reality-opts"] = {"public-key": q.get("pbk", ""), "short-id": q.get("sid", "")}
        if net == "ws":
            p["ws-opts"] = {"path": q.get("path", "/"), "headers": {"Host": q.get("host", "")}}
        elif net in ("grpc",):
            p["grpc-opts"] = {"grpc-service-name": q.get("serviceName", "")}
        elif net in ("http", "h2"):
            p["h2-opts"] = {"path": q.get("path", "/"), "host": [q.get("host", "")] if q.get("host") else []}
        return p
    if uri.startswith("vmess://"):
        raw = b64maybe(uri[8:])
        try:
            j = json.loads(raw)
        except Exception:
            return None
        net = str(j.get("net", "tcp"))
        p = {
            "name": str(j.get("ps") or "vmess"), "type": "vmess",
            "server": str(j.get("add", "")), "port": int(j.get("port") or 0),
            "uuid": str(j.get("id", "")), "alterId": int(j.get("aid") or 0),
            "cipher": str(j.get("scy") or "auto"), "network": net, "udp": True,
            "tls": str(j.get("tls", "")).lower() in ("tls", "reality"),
            "servername": str(j.get("sni") or j.get("host") or ""),
            "client-fingerprint": "chrome",
        }
        if net == "ws":
            p["ws-opts"] = {"path": str(j.get("path") or "/"),
                            "headers": {"Host": str(j.get("host") or "")}}
        elif net == "grpc":
            p["grpc-opts"] = {"grpc-service-name": str(j.get("path") or "")}
        return p
    if uri.startswith("trojan://"):
        u = urllib.parse.urlparse(uri)
        q = qs(uri)
        return {
            "name": frag_name(uri, "trojan"), "type": "trojan", "server": u.hostname,
            "port": u.port, "password": urllib.parse.unquote(u.username or ""),
            "udp": True, "sni": q.get("sni") or q.get("peer") or "",
            "skip-cert-verify": q.get("allowInsecure") in ("1", "true"),
            "client-fingerprint": "chrome",
        }
    if uri.startswith("ss://"):
        body = uri[5:].split("#")[0]
        name = frag_name(uri, "ss")
        method = password = server = None
        port = None
        if "@" in body:
            head, tail = body.rsplit("@", 1)
            head = urllib.parse.unquote(head)
            if ":" not in head:
                head = b64maybe(head)
            method, _, password = head.partition(":")
            if "?" in tail:
                tail = tail.split("?")[0]
            if ":" in tail:
                h, _, pt = tail.rpartition(":")
                server, port = h, clean_port(pt)
        else:
            dec = b64maybe(body.split("?")[0])
            if "@" in dec:
                creds, _, hostpart = dec.rpartition("@")
                method, _, password = creds.partition(":")
                h, _, pt = hostpart.rpartition(":")
                server, port = h, clean_port(pt)
        if not (method and server and port):
            return None
        return {"name": name, "type": "ss", "server": server, "port": port,
                "cipher": method, "password": password or "", "udp": True}
    if uri.startswith(("hysteria2://", "hy2://")):
        u = urllib.parse.urlparse(uri)
        q = qs(uri)
        p = {"name": frag_name(uri, "hy2"), "type": "hysteria2", "server": u.hostname,
             "port": u.port, "password": urllib.parse.unquote(u.username or ""),
             "udp": True, "sni": q.get("sni") or "", "skip-cert-verify": True}
        if q.get("obfs") == "salamander":
            p["obfs"] = "salamander"
            p["obfs-password"] = q.get("obfs-password", "")
        return p
    if uri.startswith("tuic://"):
        u = urllib.parse.urlparse(uri)
        q = qs(uri)
        pwd = urllib.parse.unquote(u.password or "")
        return {"name": frag_name(uri, "tuic"), "type": "tuic", "server": u.hostname,
                "port": u.port, "uuid": urllib.parse.unquote(u.username or ""),
                "password": pwd, "udp": True, "sni": q.get("sni") or "",
                "skip-cert-verify": True, "alpn": ["h3"]}
    return None


def clean_port(v) -> int:
    m = re.search(r"\d{1,5}", str(v or ""))
    return int(m.group(0)) if m else 0


def fingerprint(p: dict) -> str:
    key = f"{p.get('type')}|{p.get('server')}|{p.get('port')}|{p.get('uuid') or p.get('password')}"
    return hashlib.md5(key.encode()).hexdigest()


def clean_name(p: dict) -> str:
    n = re.sub(r"[\r\n\t]+", " ", str(p.get("name") or "")).strip()
    if not n:
        n = f"{p.get('type')}-{p.get('server')}"
    n = re.sub(r"^[>=\-\s]+", "", n)
    return n[:42]


def sanitize(proxies: list[dict], blk: list[str], drop: list[str]) -> list[dict]:
    out, seen_name = [], set()
    for p in proxies:
        t = str(p.get("type", "")).lower()
        if t in [d.lower() for d in drop]:
            continue
        if not p.get("server") or not p.get("port"):
            continue
        name = clean_name(p)
        if any(b.lower() in name.lower() for b in blk):
            continue
        p["name"] = name
        # 名字去重
        base, i = name, 2
        while p["name"] in seen_name:
            p["name"] = f"{base} #{i}"
            i += 1
        seen_name.add(p["name"])
        out.append(p)
    return out


# ---------------- 地理定位(给节点打地区标签) ----------------
GEO_CACHE = Path("out/geo_cache.json")


def cc_flag(cc: str) -> str:
    cc = (cc or "").upper()
    if len(cc) != 2:
        return ""
    return "".join(chr(0x1F1E6 + ord(c) - ord("A")) for c in cc)


def load_geo_cache() -> dict:
    if GEO_CACHE.exists():
        try:
            return json.loads(GEO_CACHE.read_text("utf-8"))
        except Exception:
            pass
    return {}


def geo_lookup(servers: list[str], enabled: bool = True) -> dict[str, str]:
    """用 ip-api.com 免费批量接口查国家代码,结果落盘缓存避免重复请求"""
    cache = load_geo_cache()
    todo = [s for s in servers if s not in cache]
    if not todo or not enabled:
        return cache
    print(f"        地理定位 {len(todo)} 个新地址")
    for i in range(0, len(todo), 100):
        chunk = todo[i:i + 100]
        try:
            r = requests.post("http://ip-api.com/batch?fields=status,countryCode,query",
                              json=[{"query": s} for s in chunk], timeout=20)
            for item in r.json():
                q = item.get("query", "")
                cache[q] = item.get("countryCode", "") if item.get("status") == "success" else ""
        except Exception as e:
            print(f"        [!] geo 批次失败 {type(e).__name__}")
        time.sleep(1.5)   # 免费额度 45 次/分钟,批量接口稳妥点
    GEO_CACHE.parent.mkdir(parents=True, exist_ok=True)
    GEO_CACHE.write_text(json.dumps(cache), encoding="utf-8")
    return cache


# ---------------- 测试 1:TCP ----------------
def tcp_ok(p: dict, timeout: float = 3.0) -> bool:
    host = str(p.get("server") or "")
    try:
        port = int(p.get("port") or 0)
    except Exception:
        return False
    if not host or port <= 0:
        return False
    if p.get("type") in ("hysteria2", "tuic"):
        try:
            ai = socket.getaddrinfo(host, port, 0, socket.SOCK_DGRAM)[0]
            return True
        except Exception:
            return False
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except Exception:
        return False


# ---------------- 测试 2:mihomo 真实延迟 ----------------
def find_mihomo(cfg_bin: str) -> str | None:
    if cfg_bin and Path(cfg_bin).exists():
        return cfg_bin
    for n in ("mihomo", "clash-meta", "clash", "mihomo.exe", "clash-meta.exe"):
        p = shutil.which(n)
        if p:
            return p
    return None


def mihomo_delay(proxies: list[dict], mcfg: dict) -> dict[str, int]:
    binary = find_mihomo(mcfg.get("binary") or "")
    if not binary:
        print("  [!] 未找到 mihomo,跳过真实延迟测试(装一个能筛得更狠)")
        return {}
    port = random.randint(20000, 40000)
    ctl = random.randint(20001, 40001)
    work = Path(tempfile.mkdtemp(prefix="sc-"))
    cfgfile = work / "config.yaml"
    test_url = mcfg.get("url") or "http://www.gstatic.com/generate_204"
    timeout_ms = int(mcfg.get("timeout_ms", 5000))
    conc = int(mcfg.get("concurrency", 32))
    cfgfile.write_text(yaml.safe_dump({
        "mixed-port": port, "external-controller": f"127.0.0.1:{ctl}",
        "allow-lan": False, "mode": "global", "log-level": "silent",
        "proxies": proxies,
    }, allow_unicode=True, sort_keys=False), encoding="utf-8")
    proc = subprocess.Popen([binary, "-d", str(work), "-f", str(cfgfile)],
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    api = f"http://127.0.0.1:{ctl}"
    try:
        for _ in range(40):
            try:
                requests.get(api + "/version", timeout=1)
                break
            except Exception:
                time.sleep(0.25)
        else:
            print("  [x] mihomo 启动失败")
            return {}

        result: dict[str, int] = {}

        def probe(name):
            try:
                r = requests.get(
                    f"{api}/proxies/{urllib.parse.quote(name, safe='')}/delay",
                    params={"url": test_url, "timeout": timeout_ms}, timeout=timeout_ms / 1000 + 3)
                j = r.json()
                if "delay" in j:
                    return name, int(j["delay"])
            except Exception:
                pass
            return name, None

        with ThreadPoolExecutor(max_workers=conc) as ex:
            for f in as_completed([ex.submit(probe, p["name"]) for p in proxies]):
                n, d = f.result()
                if d:
                    result[n] = d
        return result
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except Exception:
            proc.kill()
        shutil.rmtree(work, ignore_errors=True)


# ---------------- 导出 ----------------
def export(proxies: list[dict], outdir: Path, limit: int, history: bool):
    outdir.mkdir(parents=True, exist_ok=True)
    good = proxies[:limit]
    names = [p["name"] for p in good]
    groups = []
    buckets: dict[str, list[str]] = {}
    for p in good:
        buckets.setdefault(flag_of(p["name"]), []).append(p["name"])
    for label, sub in sorted(buckets.items(), key=lambda kv: -len(kv[1])):
        if len(sub) >= 2:
            groups.append({"name": f"♻️ {label}", "type": "url-test", "proxies": sub,
                           "url": "http://www.gstatic.com/generate_204",
                           "interval": 300, "tolerance": 50})
    groups.insert(0, {"name": "🚀 节点选择", "type": "select",
                      "proxies": ["♻️ 自动"] + [g["name"] for g in groups] + names + ["DIRECT"]})
    groups.insert(1, {"name": "♻️ 自动", "type": "url-test", "proxies": names,
                      "url": "http://www.gstatic.com/generate_204", "interval": 300, "tolerance": 50})
    doc = {
        "mixed-port": 7890, "allow-lan": False, "mode": "rule", "log-level": "info",
        "proxies": good, "proxy-groups": groups,
        "rules": ["GEOIP,CN,DIRECT", "MATCH,🚀 节点选择"],
    }
    (outdir / "clash.yaml").write_text(
        yaml.safe_dump(doc, allow_unicode=True, sort_keys=False), encoding="utf-8")

    links = []
    for p in good:
        p2 = dict(p)
        if p2["type"] == "ss":
            cred = base64.b64encode(f"{p2['cipher']}:{p2['password']}".encode()).decode()
            links.append(f"ss://{cred}@{p2['server']}:{p2['port']}#{urllib.parse.quote(p2['name'])}")
        elif p2["type"] == "vmess":
            j = {"v": "2", "ps": p2["name"], "add": p2["server"], "port": str(p2["port"]),
                 "id": p2["uuid"], "aid": str(p2.get("alterId", 0)), "scy": "auto",
                 "net": p2.get("network", "tcp"), "type": "none",
                 "host": (p2.get("ws-opts") or {}).get("headers", {}).get("Host", ""),
                 "path": (p2.get("ws-opts") or {}).get("path", ""),
                 "tls": "tls" if p2.get("tls") else "", "sni": p2.get("servername", "")}
            links.append("vmess://" + base64.b64encode(
                json.dumps(j, ensure_ascii=False).encode()).decode())
        elif p2["type"] == "vless" and not p2.get("reality-opts"):
            q = {"type": p2.get("network", "tcp"), "security": "tls" if p2.get("tls") else "none"}
            if p2.get("servername"):
                q["sni"] = p2["servername"]
            if p2.get("ws-opts"):
                q["path"] = p2["ws-opts"].get("path", "/")
                q["host"] = p2["ws-opts"].get("headers", {}).get("Host", "")
            links.append(f"vless://{p2['uuid']}@{p2['server']}:{p2['port']}?"
                         + urllib.parse.urlencode(q) + "#" + urllib.parse.quote(p2["name"]))
        elif p2["type"] == "trojan":
            links.append(f"trojan://{urllib.parse.quote(p2['password'])}@{p2['server']}:{p2['port']}"
                         f"?sni={p2.get('sni','')}#{urllib.parse.quote(p2['name'])}")
        elif p2["type"] == "hysteria2":
            links.append(f"hysteria2://{urllib.parse.quote(p2['password'])}@{p2['server']}:{p2['port']}"
                         f"?sni={p2.get('sni','')}#{urllib.parse.quote(p2['name'])}")
    txt = "\n".join(links)
    (outdir / "nodes.txt").write_text(txt + "\n", encoding="utf-8")
    (outdir / "base64.txt").write_text(
        base64.b64encode(txt.encode()).decode(), encoding="utf-8")

    if history:
        STATE.parent.mkdir(parents=True, exist_ok=True)
        st = json.loads(STATE.read_text("utf-8")) if STATE.exists() else {}
        for p in good:
            fp = fingerprint(p)
            st[fp] = st.get(fp, 0) + 1
        STATE.write_text(json.dumps(st, indent=1), encoding="utf-8")

    print(f"\n  导出: {outdir}/clash.yaml   {outdir}/nodes.txt   {outdir}/base64.txt")
    print(f"  节点数: {len(good)}")


# ---------------- 主流程 ----------------
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("-c", "--config", default="config.yaml")
    ap.add_argument("--no-tg", action="store_true")
    ap.add_argument("--no-mihomo", action="store_true")
    a = ap.parse_args()

    cfg = yaml.safe_load(Path(a.config).read_text("utf-8")) or {}
    t0 = time.time()
    raw: list[str] = []

    if cfg.get("telegram", {}).get("enable") and not a.no_tg:
        print("[1/5] 采集 Telegram 频道")
        raw += collect_telegram(cfg["telegram"])
    else:
        print("[1/5] 跳过 Telegram")

    print("[2/5] 采集原始订阅源")
    raw += collect_feeds(cfg.get("feeds") or [])

    print(f"[3/5] 解析 {len(raw)} 条原始记录")
    parsed, seen = [], set()
    for u in raw:
        try:
            p = parse_uri(u)
        except Exception:
            p = None
        if not p:
            continue
        p["port"] = clean_port(p.get("port"))
        if not p.get("server") or not p["port"]:
            continue
        fp = fingerprint(p)
        if fp in seen:
            continue
        seen.add(fp)
        parsed.append(p)
    oc = cfg.get("output") or {}
    parsed = sanitize(parsed, oc.get("name_blocklist") or [], oc.get("drop_types") or [])
    print(f"        去重后 {len(parsed)} 个唯一节点")

    tc = cfg.get("test") or {}
    cap = int(tc.get("max_candidates") or 0)
    if cap and len(parsed) > cap:
        random.shuffle(parsed)
        parsed = parsed[:cap]
        print(f"        抽样 {cap} 个进入测活")
    if tc.get("tcp", {}).get("enable", True):
        print("[4/5] TCP 连通性筛选")
        to = float(tc.get("tcp", {}).get("timeout", 3.0))
        cc = int(tc.get("tcp", {}).get("concurrency", 100))
        alive = []
        with ThreadPoolExecutor(max_workers=cc) as ex:
            futs = {ex.submit(tcp_ok, p, to): p for p in parsed}
            for f in as_completed(futs):
                try:
                    if f.result():
                        alive.append(futs[f])
                except Exception:
                    pass
        print(f"        TCP 存活 {len(alive)} / {len(parsed)}")
    else:
        alive = parsed

    mc = tc.get("mihomo") or {}
    delays: dict[str, int] = {}
    if mc.get("enable") and not a.no_mihomo and alive:
        print("[5/6] mihomo 真实延迟测试")
        delays = mihomo_delay(alive, mc)
        mx = int(tc.get("max_delay", 3000))
        alive = [p for p in alive if delays.get(p["name"], 0) and delays[p["name"]] <= mx]
        alive.sort(key=lambda p: delays.get(p["name"], 99999))
        print(f"        真实可用 {len(alive)}")
    else:
        print("[5/6] 跳过 mihomo 测试(按 订阅原顺序)")

    print("[6/6] 地理定位并重命名")
    geo = geo_lookup(sorted({str(p["server"]) for p in alive})) if alive else {}
    for p in alive:
        cc = (geo.get(str(p["server"])) or "").upper()
        d = delays.get(p["name"], 0)
        tag = f"{d}ms " if d else ""
        p["name"] = f"{cc_flag(cc)}{(cc or 'XX')} {tag}#{len(p['name'])}"[:40]

    # 名字彻底去重(地理定位后命名会撞车)
    seen_names: set[str] = set()
    for i, p in enumerate(alive, 1):
        base_name = re.sub(r" #\d+$", "", p["name"])
        nm = f"{base_name} #{i}"
        while nm in seen_names:
            i += 1
            nm = f"{base_name} #{i}"
        p["name"] = nm[:40]
        seen_names.add(p["name"])

    export(alive, Path(oc.get("dir") or "out"), int(oc.get("limit", 300)),
           bool(tc.get("keep_history", True)))
    print(f"  耗时 {time.time()-t0:.1f}s")


if __name__ == "__main__":
    main()
