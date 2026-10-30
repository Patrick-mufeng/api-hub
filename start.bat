@echo off
chcp 65001 >nul
setlocal
cd /d %~dp0

rem subhub 启动脚本
rem - 显式指定 user-site，避免某些启动方式（计划任务/精简环境）下找不到 fastapi
rem - 单实例保护：端口已被占用时直接退出，不再重复绑定报 WinError 10048

set "PYTHONIOENCODING=utf-8"

python -c "import socket,sys; s=socket.socket(); s.settimeout(0.6); sys.exit(0 if s.connect_ex(('127.0.0.1',8770))!=0 else 1)"
if errorlevel 1 (
  echo [subhub] 端口 8770 已被占用，可能已在运行。
  echo [subhub] 如需重启：taskkill /PID ^<pid^> /F  或先运行 stop.bat
  exit /b 1
)

echo [subhub] 启动 http://127.0.0.1:8770
python run_server.py
endlocal
