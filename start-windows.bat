@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Крик-гонка — сервер

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo Для запуска нужен Node.js.
  echo Сейчас откроется сайт nodejs.org — нажмите там зелёную кнопку LTS,
  echo скачайте и установите ^(Next - Next - Install^). Потом запустите этот файл ещё раз.
  echo.
  start "" "https://nodejs.org"
  pause
  exit /b
)

if not exist node_modules (
  echo Первый запуск: скачиваю нужные файлы, подождите 10-30 секунд...
  call npm install --silent --no-fund --no-audit
)

echo.
echo ==============================================
echo   Сервер запущен! Не закрывайте это окно.
echo   Экран:  http://localhost:3000/screen.html
echo   Пульт:  http://localhost:3000/admin.html
echo   Гость:  http://localhost:3000/
echo ==============================================
echo.

start "" "http://localhost:3000/screen.html"
start "" "http://localhost:3000/admin.html"
start "" "http://localhost:3000/"

node server.js
pause
