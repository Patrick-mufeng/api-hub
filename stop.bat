@echo off
chcp 65001 >nul
setlocal
set "PID="
for /f "tokens=5" %%a in ('netstat -ano ^| findstr /r /c:":8770 .*LISTENING"') do set "PID=%%a"
if not defined PID ( echo [subhub] 没有在运行的实例 & exit /b 0 )
echo [subhub] 停止 PID %PID%
taskkill /PID %PID% /F
endlocal
