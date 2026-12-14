@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo 找不到 Node.js，請先到 https://nodejs.org 下載安裝 LTS 版本。
  echo 或直接用瀏覽器開啟 public\index.html 玩單人模式。
  pause
  exit /b
)
start "" http://localhost:3000
node server.js
pause
