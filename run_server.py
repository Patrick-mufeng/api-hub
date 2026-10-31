# -*- coding: utf-8 -*-
"""启动入口：start.bat 调用本文件。访问日志默认关闭（排障时设 SUBHUB_ACCESS_LOG=1 开启）"""
import os

import uvicorn

if __name__ == "__main__":
    uvicorn.run("app.server:app", host="127.0.0.1", port=8770, reload=False,
                access_log=os.environ.get("SUBHUB_ACCESS_LOG") == "1")
