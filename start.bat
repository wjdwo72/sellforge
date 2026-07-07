@echo off
REM One-command setup + start (install deps, check .env, run server)
cd /d "%~dp0"

echo Installing packages...
call npm install

if not exist ".env" (
  copy ".env.example" ".env" >nul
  echo.
  echo [!] A new .env file was created.
  echo     Open the file below, fill in your real API keys, then run this script again:
  echo     %cd%\.env
  echo.
  pause
  exit /b 0
)

findstr /C:"PLACEHOLDER_" .env >nul
if not errorlevel 1 (
  echo.
  echo [!] The .env file still has placeholder values.
  echo     Open the file below and replace the PLACEHOLDER_... parts with your real keys:
  echo     %cd%\.env
  echo.
  pause
  exit /b 0
)

echo Starting server... (http://localhost:3787)
call npm start
