@echo off
cd /d "%~dp0"
echo Starting AI Call CRM Backend on http://0.0.0.0:5000 ...
echo Press Ctrl+C to stop.
echo.
node server.js
pause
