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

    **必须带 omitsize=True**：默认输出是固定 width/height 且没有 viewBox，
    前端用 CSS `width:100%;height:100%` 把它塞进 132px 容器时，
    浏览器只会改「视口」大小、不会缩放里面的 `<g transform="scale(4)">`，
    结果内容仍是 148×148，向右/向下各溢出 32px 被 overflow:hidden 裁掉——
    二维码右下角整块丢失，扫不出来。有了 viewBox，SVG 才会按容器等比缩放。
    """
    if segno is None or not text:
        return None
    try:
        qr = segno.make(text, error="m")
        return qr.svg_inline(scale=scale, border=border, dark=dark, light=light,
                             omitsize=True)
    except Exception:
        return None


def data_uri(text: str, scale: int = 4, border: int = 2,
             dark: str = "#1B2033", light: str = "#FFFFFF") -> str | None:
    """返回可直接塞进 <img src> 的 data URI

    同样带 omitsize：`<img>` 场景也会被 CSS 缩放，固定尺寸会重蹈裁切覆辙。
    """
    if segno is None or not text:
        return None
    try:
        qr = segno.make(text, error="m")
        return qr.svg_data_uri(scale=scale, border=border, dark=dark, light=light,
                               omitsize=True)
    except Exception:
        return None


def available() -> bool:
    return segno is not None
