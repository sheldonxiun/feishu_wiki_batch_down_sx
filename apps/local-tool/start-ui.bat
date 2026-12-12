@echo off
cd /d "%~dp0"
node ui-server.js
if errorlevel 1 pause
