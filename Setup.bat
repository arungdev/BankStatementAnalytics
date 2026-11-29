@echo off
setlocal
if /i "%~1"=="--cloud" goto menu_cloud
if not "%~1"=="" goto cloud
if not exist "%~dp0project-launcher.json" goto cloud
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0deploy\common\project-launcher.ps1" -ConfigPath "%~dp0project-launcher.json"
exit /b %ERRORLEVEL%

:menu_cloud
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0deploy\deploy-ssh.ps1" -UnifiedSetup
goto finish
:cloud
echo Cloud Setup - install or update, HTTPS, and optional Google login
echo Samples are shown beside each question. Use your own passwords and credentials.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0deploy\deploy-ssh.ps1" -UnifiedSetup %*
:finish
set "SETUP_EXIT=%ERRORLEVEL%"
echo.
if not "%SETUP_EXIT%"=="0" echo Setup did not finish. Read the message above before retrying.
pause
exit /b %SETUP_EXIT%
