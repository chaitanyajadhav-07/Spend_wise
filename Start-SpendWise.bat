@echo off
title SpendWise Server
cd /d "%~dp0backend"
echo Starting SpendWise on http://localhost:8000 ...
start /b powershell -NoProfile -Command "Start-Sleep -Seconds 2; Start-Process 'http://localhost:8000'"
python -m uvicorn main:app --host 127.0.0.1 --port 8000
pause
