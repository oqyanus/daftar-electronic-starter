@echo off
setlocal
cd /d "%~dp0"
echo =============================================
echo DAAP - Build and Run
echo Project: %CD%
echo =============================================
if not exist package.json (
  echo ERROR: package.json not found. Extract the project folder first.
  pause
  exit /b 1
)
if not exist node_modules (
  echo Installing dependencies for the first run...
  call npm install
  if errorlevel 1 (
    echo ERROR: npm install failed.
    pause
    exit /b 1
  )
)
echo.
echo Running local core tests...
call npm test
if errorlevel 1 (
  echo.
  echo TESTS FAILED. Read the error above.
  pause
  exit /b 1
)
echo.
echo Building production version...
call npm run build
if errorlevel 1 (
  echo.
  echo BUILD FAILED. Read the error above; the server was not started.
  pause
  exit /b 1
)
echo.
echo Build completed. Starting server...
echo Open this address in your browser: http://localhost:3000
echo Keep this window open while using DAAP (Daftar Electronic Palmeh).
echo Press Ctrl+C to stop the server.
call npm run start
pause
