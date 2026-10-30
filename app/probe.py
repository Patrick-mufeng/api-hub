# -*- coding: utf-8 -*-
"""深度探测：单节点粒度测速 / 流媒体与 AI 解锁 / 出口 IP 纯净度

原理：临时起一个 mihomo，为每个待测节点开一个独立 HTTP 监听端口，
用 requests 指定代理访问目标站，就能精确知道「这个节点」的真实表现，
而不是整条策略组的平均表现。
"""
from __future__ import annotations

import json
import random
import re
import shutil
import subprocess
import tempfile
import time
import urllib.parse
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

import requests
import yaml

IP_CACHE = Path(__file__).resolve().parent.parent / "data" / "ip_cache.json"

# 解锁检测目标：命中判据在 _judge 里
UNLOCK_TARGETS = [
    {"key": "chatgpt", "label": "ChatGPT", "url": "https://chat.openai.com/cdn-cgi/trace", "kind": "trace"},
    {"key": "netflix", "label": "Netflix", "url": "https://www.netflix.com/title/81215567", "kind": "netflix"},
    {"key": "youtube", "label": "YouTube", "url": "https://www.youtube.com/premium", "kind": "keyword", "kw": "Premium"},
    {"key": "tiktok", "label": "TikTok", "url": "https://www.tiktok.com/", "kind": "status"},
    {"key": "disney", "label": "Disney+", "url": "https://www.disneyplus.com/", "kind": "status"},
]

# ChatGPT 不支持的地区（cdn-cgi trace 的 loc）
CHATGPT_BLOCKED = {"CN", "HK", "IR", "RU", "KP", "SY", "CU", "VE", "BY", "AF"}


def _session() -> requests.Session:
    s = requests.Session()
    s.trust_env = False
    s.proxies = {}
    return s


def _find_mihomo(hint: str = "") -> str:
    if hint and Path(hint).exists():
        return hint
    for n in ("mihomo", "mihomo.exe", "clash-meta", "clash-meta.exe", "clash", "clash.exe"):
        p = shutil.which(n)
        if p:
            return p
    here = Path(__file__).resolve().parent.parent / "bin"
    for n in ("mihomo.exe", "mihomo"):
        if (here / n).exists():
            return str(here / n)
    return ""


def _judge(target: dict, r: requests.Response | None, err: str) -> bool:
    if r is None:
        return False
    if target["kind"] == "trace":
        if r.status_code != 200:
            return False
        loc = ""
        for line in r.text.splitlines():
            if line.startswith("loc="):
                loc = line[4:].strip().upper()
        return bool(loc) and loc not in CHATGPT_BLOCKED
    if target["kind"] == "netflix":
        # Netflix 原创剧页：区域有版权 → 200；无版权 → 404
        return r.status_code == 200 and len(r.content) > 50000
    if target["kind"] == "keyword":
        return r.status_code == 200 and target.get("kw", "") in r.text
    return r.status_code == 200


def _load_ip_cache() -> dict:
    if IP_CACHE.exists():
        try:
            return json.loads(IP_CACHE.read_text("utf-8"))
        except Exception:
            return {}
    return {}


def _save_ip_cache(cache: dict):
    try:
        IP_CACHE.write_text(json.dumps(cache, ensure_ascii=False), encoding="utf-8")
    except Exception:
        pass


def _measure_speed(s: requests.Session, port: int, cfg: dict) -> float:
    # speed_bytes 以前是个"存在但没人读"的配置项：URL 里硬编码 2MB，
    # 下载上限又写死 40MB，两头都对不上。这里统一由它决定
    # （默认 2MB，夹在 256KB~64MB 之间，防止设错把一轮跑飞）。
    try:
        sample = int(cfg.get("speed_bytes", 2000000) or 2000000)
    except Exception:
        sample = 2000000
    sample = max(256 * 1024, min(sample, 64 * 1024 * 1024))
    url = (cfg.get("speed_url") or "").strip()
    if not url:
        url = f"https://speed.cloudflare.com/__down?bytes={sample}"
    elif "speed.cloudflare.com" in url and "bytes=" in url:
        # 用的是默认测速端点时，让 URL 里的采样大小跟随设置
        url = re.sub(r"bytes=\d+", f"bytes={sample}", url)
    budget = float(cfg.get("speed_timeout", 15) or 15)
    px = {"http": f"http://127.0.0.1:{port}", "https": f"http://127.0.0.1:{port}"}
    t0 = time.time()
    got = 0
    try:
        with s.get(url, proxies=px, timeout=(8, budget), stream=True) as r:
            if r.status_code >= 400:
                return 0.0
            for chunk in r.iter_content(65536):
                got += len(chunk)
                if time.time() - t0 >= budget:
                    break
                if got >= sample:      # 采够设定字节数就停
                    break
    except Exception:
        return 0.0
    dt = max(0.15, time.time() - t0)
    if got < 20000:  # 下载不足 20KB 视为失败
        return 0.0
    return round(got * 8 / dt / 1e6, 2)


def _exit_ip(s: requests.Session, port: int) -> str:
    """只取出口 IP（轻量），情报批量查询另做，避免 API 限频"""
    px = {"http": f"http://127.0.0.1:{port}", "https": f"http://127.0.0.1:{port}"}
    for url in ("http://api.ipify.org?format=json", "http://ip-api.com/json/?fields=query",
                "http://ifconfig.me/ip"):
        try:
            r = s.get(url, proxies=px, timeout=8)
            if r.status_code != 200:
                continue
            txt = r.text.strip()
            if txt.startswith("{"):
                j = r.json()
                ip = j.get("ip") or j.get("query") or ""
            else:
                ip = txt
            if ip and "." in ip or (ip and ":" in ip):
                return ip.strip()
        except Exception:
            continue
    return ""


def _batch_ip_info(ips: list[str], cache: dict) -> dict[str, dict]:
    """批量查 IP 情报：ip-api /batch 一次 100 个，45 次/分钟限额内绰绰有余"""
    todo = [ip for ip in dict.fromkeys(ips) if ip and ip not in cache]
    for i in range(0, len(todo), 100):
        chunk = todo[i:i + 100]
        try:
            r = requests.post("http://ip-api.com/batch?fields=status,query,countryCode,isp,as,hosting,proxy,mobile",
                              json=[{"query": ip} for ip in chunk], timeout=25)
            for it in r.json():
                if it.get("status") == "success":
                    cache[it.get("query", "")] = {
                        "ip": it.get("query", ""),
                        "cc": it.get("countryCode", ""),
                        "isp": (it.get("isp") or "")[:60],
                        "asn": (it.get("as") or "").split()[0] if it.get("as") else "",
                        "org": (it.get("as") or "")[:70],
                        "hosting": 1 if it.get("hosting") else 0,
                        "proxy": 1 if it.get("proxy") else 0,
                        "mobile": 1 if it.get("mobile") else 0,
                    }
        except Exception:
            pass
        if i + 100 < len(todo):
            time.sleep(1.3)
    return cache


def _ip_info(s: requests.Session, port: int, cache: dict) -> dict:
    """兼容老调用：先取 IP，再单查（仅在无法批量时使用）"""
    ip = _exit_ip(s, port)
    if not ip:
        return {}
    if ip in cache:
        return cache[ip]
    _batch_ip_info([ip], cache)
    return cache.get(ip, {})


class _Mihomo:
    """临时 mihomo：N 个节点 → N 个独立监听端口"""

    def __init__(self, proxies: list[dict], log_path: Path | None = None, binary: str = ""):
        self.proxies = proxies
        self.binary = binary or _find_mihomo()
        self.base_port = random.randint(20000, 52000 - len(proxies) - 2)
        listeners = []
        for i, p in enumerate(proxies):
            listeners.append({"name": f"L{i}", "type": "http",
                              "port": self.base_port + i + 1, "proxy": p["name"]})
        self.control_port = self.base_port - 1
        self.cfg = {
            "mixed-port": self.base_port, "allow-lan": False, "mode": "global",
            "log-level": "silent", "ipv6": False,
            # 必须显式声明控制端口：就绪判定要打 /version，
            # 以前打的是 mixed-port（代理端口）而不是 controller，
            # 探活等于靠"连上了就算 ready"，非常不可靠。
            "external-controller": f"127.0.0.1:{self.control_port}",
            "proxies": proxies, "listeners": listeners,
        }
        self.work = Path(tempfile.mkdtemp(prefix="subhub-deep-"))
        self.log_path = log_path or (self.work / "mihomo.log")

    def port_for(self, i: int) -> int:
        return self.base_port + i + 1

    def __enter__(self):
        f = self.work / "config.yaml"
        f.write_text(yaml.safe_dump(self.cfg, allow_unicode=True, sort_keys=False), encoding="utf-8")
        self._log = open(self.log_path, "w", encoding="utf-8", errors="replace")
        binary = self.binary
        if not binary:
            raise RuntimeError("未找到 mihomo 可执行文件")
        self.proc = subprocess.Popen([binary, "-d", str(self.work), "-f", str(f)],
                                     stdout=self._log, stderr=subprocess.STDOUT)
        s = _session()
        self.ready = False
        for _ in range(60):
            if self.proc.poll() is not None:
                break
            try:
                r = s.get(f"http://127.0.0.1:{self.control_port}/version", timeout=7)
                if r.status_code == 200:
                    self.ready = True
                    break
            except Exception:
                time.sleep(0.2)
        return self

    def __exit__(self, *a):
        try:
            self.proc.terminate()
            try:
                self.proc.wait(timeout=4)
            except Exception:
                self.proc.kill()
        except Exception:
            pass
        try:
            self._log.close()
        except Exception:
            pass
        shutil.rmtree(self.work, ignore_errors=True)


def deep_probe(items: list[dict], cfg: dict, log=lambda m: None,
               cancel=lambda: False) -> dict[str, dict]:
    """items: [{"fp":..., "proxy": {...}, "delay": int}]
    返回 {fp: {"speed": float, "ip_info": dict, "unlock": dict, "ok": bool}}
    """
    out: dict[str, dict] = {}
    if not items:
        return out

    speed_on = str(cfg.get("speed_enable", "1")) == "1"
    unlock_on = str(cfg.get("unlock_enable", "1")) == "1"
    purity_on = str(cfg.get("purity_enable", "1")) == "1"
    conc = int(cfg.get("test_concurrency", 32) or 8)
    conc = max(2, min(conc, 16))

    proxies = []
    index = {}
    for it in items:
        p = dict(it["proxy"])
        name = "n" + it["fp"][:10]
        p["name"] = name
        proxies.append(p)
        index[name] = it["fp"]

    cache = _load_ip_cache()
    binary = _find_mihomo(cfg.get("mihomo_binary", ""))

    try:
        with _Mihomo(proxies, binary=binary) as mh:
            if not getattr(mh, "ready", False):
                # 起不来就直接放弃，别对着一堆死端口发 40 个请求白等几分钟
                log("深度探测：mihomo 未能就绪，跳过本轮（检查节点配置或 mihomo 路径）")
                return out
            log(f"深度探测启动：{len(proxies)} 个节点，独立监听 {mh.base_port + 1}-{mh.base_port + len(proxies)}")

            def work(i: int, name: str):
                fp = index[name]
                port = mh.port_for(i)
                s = _session()
                res = {"speed": 0.0, "ip_info": {}, "unlock": {}, "ok": False}
                if purity_on:
                    # 出口 IP 是纯净度维度的输入，关掉就别白跑一趟网络
                    res["ip_info"] = {"ip": _exit_ip(s, port)}
                if speed_on:
                    res["speed"] = _measure_speed(s, port, cfg)
                if unlock_on:
                    for t in UNLOCK_TARGETS:
                        try:
                            r = s.get(t["url"], proxies={"http": f"http://127.0.0.1:{port}",
                                                         "https": f"http://127.0.0.1:{port}"},
                                      timeout=12, allow_redirects=True)
                            res["unlock"][t["key"]] = _judge(t, r, "")
                        except Exception:
                            res["unlock"][t["key"]] = False
                res["ok"] = bool(res["ip_info"].get("ip")) or res["speed"] > 0 or any(res["unlock"].values())
                return fp, res

            done = 0
            with ThreadPoolExecutor(max_workers=conc) as ex:
                futs = [ex.submit(work, i, p["name"]) for i, p in enumerate(proxies)]
                for fut in as_completed(futs):
                    if cancel():
                        break
                    fp, res = fut.result()
                    out[fp] = res
                    done += 1
                    if done % 3 == 0:
                        log(f"深度探测 {done}/{len(proxies)}")

            # 汇总后批量查情报
            ips = [r["ip_info"].get("ip", "") for r in out.values() if r.get("ip_info")]
            if ips:
                _batch_ip_info(ips, cache)
                for r in out.values():
                    ip = (r.get("ip_info") or {}).get("ip", "")
                    if ip and ip in cache:
                        r["ip_info"] = cache[ip]
    except Exception as e:
        log(f"深度探测失败：{type(e).__name__}: {e}")
    finally:
        _save_ip_cache(cache)
    return out


def stability_from_checks(checks: list[dict]) -> float:
    """由历史明细算稳定性：存活率 60% + 延迟一致性 40%"""
    if len(checks) < 3:
        return 0.0
    ok = [c for c in checks if c.get("ok")]
    rate = len(ok) / len(checks)
    if len(ok) < 2:
        return round(rate * 0.6, 3)
    ds = sorted(c.get("delay", 0) for c in ok if c.get("delay"))
    if not ds:
        return round(rate * 0.6, 3)
    mid = ds[len(ds) // 2]
    if mid <= 0:
        return round(rate * 0.6, 3)
    # 用中位数绝对偏差衡量抖动
    dev = sum(abs(d - mid) for d in ds) / len(ds) / mid
    consistency = max(0.0, min(1.0, 1.0 - dev * 1.6))
    return round(rate * 0.6 + consistency * 0.4, 3)
