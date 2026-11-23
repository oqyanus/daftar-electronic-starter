@echo off
setlocal
cd /d "%~dp0"
echo DAAP - safe timeout type repair
echo Project: %CD%
echo.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0DAAP-FIX-TIMEOUT-TYPE.ps1"
set "RESULT=%ERRORLEVEL%"
echo.
if not "%RESULT%"=="0" echo Repair was not completed. Review the message above.
if "%RESULT%"=="0" echo Repair and TypeScript check completed successfully.
echo.
pause
exit /b %RESULT%
