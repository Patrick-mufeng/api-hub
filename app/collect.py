# -*- coding: utf-8 -*-
"""来源采集：TG 频道 / 订阅链接抓取，IP 地理定位（带缓存）"""
from __future__ import annotations

import html as htmllib
import json
import re
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

import requests

from . import parser

UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0 Safari/537.36")
GEO_CACHE = Path(__file__).resolve().parent.parent / "data" / "geo_cache.json"


def http_get(url: str, retries: int = 2, timeout: int = 20) -> str | None:
    for i in range(1, retries + 1):
        try:
            r = requests.get(url, headers={"User-Agent": UA}, timeout=timeout)
            if r.status_code == 429:
                time.sleep(2.5 * i)
                continue
            r.raise_for_status()
            return r.text
        except Exception:
            if i == retries:
                return None
            time.sleep(1.2 * i)
    return None


def fetch_tg(channel: str, pages: int) -> list[str]:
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


def collect_sources(sources: list[dict], tg_pages: int, log=lambda m: None) -> tuple[list[str], dict[int, int]]:
    """并发抓取所有启用来源。返回 (原始链接列表, {source_id: 抓到条数})"""
    raw: list[str] = []
    counts: dict[int, int] = {}
    tg = [s for s in sources if s["kind"] == "tg"]
    feed = [s for s in sources if s["kind"] == "feed"]
    if tg:
        with ThreadPoolExecutor(max_workers=6) as ex:
            futs = {ex.submit(fetch_tg, s["name"], tg_pages): s for s in tg}
            for fut in as_completed(futs):
                s = futs[fut]
                try:
                    got = fut.result()
                except Exception:
                    got = []
                raw += got
                counts[s["id"]] = len(got)
                log(f"TG @{s['name']}: {len(got)} 条")
    if feed:
        with ThreadPoolExecutor(max_workers=6) as ex:
            futs = {ex.submit(fetch_feed, s["url"] or s["name"]): s for s in feed}
            for fut in as_completed(futs):
                s = futs[fut]
                try:
                    got = fut.result()
                except Exception:
                    got = []
                raw += got
                counts[s["id"]] = len(got)
                log(f"订阅 {s['name']}: {len(got)} 条")
    return raw, counts


def _load_cache(path: Path) -> dict:
    if path.exists():
        try:
            return json.loads(path.read_text("utf-8"))
        except Exception:
            pass
    return {}


def geo_lookup(servers: list[str], log=lambda m: None) -> dict[str, str]:
    """server 地址（域名或 IP）→ 国家码。ip-api batch 一次 100 个，带磁盘缓存"""
    cache: dict[str, str] = _load_cache(GEO_CACHE)
    todo = [s for s in dict.fromkeys(servers) if s and s not in cache]
    if not todo:
        return cache
    log(f"地理定位 {len(todo)} 个新地址")
    for i in range(0, len(todo), 100):
        chunk = todo[i:i + 100]
        try:
            r = requests.post("http://ip-api.com/batch?fields=status,countryCode,query",
                              json=[{"query": s} for s in chunk], timeout=20)
            for it in r.json():
                cache[it.get("query", "")] = it.get("countryCode", "") if it.get("status") == "success" else ""
        except Exception:
            log(f"geo 批次失败")
        if i + 100 < len(todo):
            time.sleep(1.4)
    try:
        GEO_CACHE.write_text(json.dumps(cache), encoding="utf-8")
    except Exception:
        pass
    return cache
