# -*- coding: utf-8 -*-
"""二维码生成：把订阅链接转成可扫描的二维码。

用 segno 而非 qrcode/PIL —— segno 是纯 Python、零依赖、直接产出紧凑 SVG，
不需要在服务器上装 Pillow 编译链，也不会因字体缺失画不出中文。
"""
from __future__ import annotations

import io

try:
    import segno
except ImportError:  # pragma: no cover - 依赖缺失时降级
    segno = None


def svg(text: str, scale: int = 4, border: int = 2,
        dark: str = "#1B2033", light: str = "#FFFFFF") -> str | None:
    """返回内联 SVG 字符串；segno 未安装时返回 None。

    error='m' 约 15% 容错率，手机屏幕反光或轻微污损也能扫上；
    再高会让模块变多、二维码变密，小尺寸下反而更难扫。
    """
    if segno is None or not text:
        return None
    try:
        qr = segno.make(text, error="m")
        return qr.svg_inline(scale=scale, border=border, dark=dark, light=light)
    except Exception:
        return None


def data_uri(text: str, scale: int = 4, border: int = 2,
             dark: str = "#1B2033", light: str = "#FFFFFF") -> str | None:
    """返回可直接塞进 <img src> 的 data URI"""
    if segno is None or not text:
        return None
    try:
        qr = segno.make(text, error="m")
        return qr.svg_data_uri(scale=scale, border=border, dark=dark, light=light)
    except Exception:
        return None


def available() -> bool:
    return segno is not None
