@echo off
setlocal
if not "%~1"=="" goto run

echo.
echo   Bank Statement Analytics - Local Docker
echo.
echo   1. Build and start        Include the latest source changes
echo   2. Start existing image   Skip the build
echo   3. Exit
echo.
choice /c 123 /n /m "Choose an option [1-3]: "
if errorlevel 255 exit /b 1
if errorlevel 3 exit /b 0
if errorlevel 2 goto no_build
if not errorlevel 1 exit /b 0

:run
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0deploy\common\local-docker.ps1" -ProjectRoot "%~dp0." %*
goto finish

:no_build
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0deploy\common\local-docker.ps1" -ProjectRoot "%~dp0." -NoBuild

:finish
set "LOCAL_EXIT=%ERRORLEVEL%"
echo.
if not "%LOCAL_EXIT%"=="0" echo Local Docker failed. Read the message above.
pause
exit /b %LOCAL_EXIT%
