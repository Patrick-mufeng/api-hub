# -*- coding: utf-8 -*-
"""mihomo 运行器：为每个待测节点开独立 HTTP 监听端口

沿用 v2 踩坑后的成熟方案：节点按 name 索引（必须唯一），控制端口
显式声明并用 /version 判定就绪（不能拿代理端口当就绪信号）。
"""
from __future__ import annotations

import random
import shutil
import subprocess
import tempfile
import time
from pathlib import Path

import requests
import yaml

BIN_HINTS = ("mihomo", "mihomo.exe", "clash-meta", "clash-meta.exe", "clash", "clash.exe")


class SafeDumper(yaml.SafeDumper):
    """数字开头的字符串强制加引号。

    PyYAML 觉得 '08' 不是合法整数就不加引号地吐出 `short-id: 08`，
    而 go-yaml 会把它当整数解析，mihomo 再转回字符串 "8" ——
    奇数位十六进制直接 "invalid REALITY short ID" 毒死整份配置。
    """


def _repr_str(dumper, data):
    style = "'" if data[:1].isdigit() else None
    return dumper.represent_scalar("tag:yaml.org,2002:str", data, style=style)


SafeDumper.add_representer(str, _repr_str)


def dump_config(cfg: dict) -> str:
    return yaml.dump(cfg, Dumper=SafeDumper, allow_unicode=True, sort_keys=False)


def find_mihomo(hint: str = "") -> str:
    if hint and Path(hint).exists():
        return hint
    for n in BIN_HINTS:
        p = shutil.which(n)
        if p:
            return p
    here = Path(__file__).resolve().parent.parent / "bin"
    for n in ("mihomo.exe", "mihomo"):
        if (here / n).exists():
            return str(here / n)
    return ""


class Mihomo:
    """N 个节点 → N 个独立监听端口。port_for(i) 返回第 i 个节点的代理端口"""

    def __init__(self, proxies: list[dict]):
        self.proxies = proxies
        self.binary = find_mihomo()
        self.base_port = random.randint(20000, 52000 - len(proxies) - 2)
        self.listeners = [{"name": f"L{i}", "type": "http",
                           "port": self.base_port + i + 1, "proxy": p["name"]}
                          for i, p in enumerate(proxies)]
        self.control_port = self.base_port - 1
        self.cfg = {
            "mixed-port": self.base_port, "allow-lan": False, "mode": "global",
            # error 级别足够安静，又能让「proxy N 解析失败」进日志，供二分排查定位毒节点
            "log-level": "error", "ipv6": False,
            "external-controller": f"127.0.0.1:{self.control_port}",
            "proxies": proxies, "listeners": self.listeners,
        }
        self.work = Path(tempfile.mkdtemp(prefix="api-hub-run-"))
        self.ready = False

    def port_for(self, i: int) -> int:
        return self.base_port + i + 1

    def __enter__(self):
        f = self.work / "config.yaml"
        f.write_text(dump_config(self.cfg), encoding="utf-8")
        self._log = open(self.work / "mihomo.log", "w", encoding="utf-8", errors="replace")
        if not self.binary:
            raise RuntimeError("未找到 mihomo 可执行文件（bin/mihomo.exe）")
        self.proc = subprocess.Popen([self.binary, "-d", str(self.work), "-f", str(f)],
                                     stdout=self._log, stderr=subprocess.STDOUT)
        s = requests.Session()
        s.trust_env = False
        s.proxies = {}
        for _ in range(75):
            if self.proc.poll() is not None:
                break
            try:
                if s.get(f"http://127.0.0.1:{self.control_port}/version", timeout=7).status_code == 200:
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
