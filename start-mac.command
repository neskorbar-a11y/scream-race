#!/bin/bash
# Двойной клик по этому файлу запускает игру на этом Mac.
# Чёрное окно закрывать нельзя, пока идёт игра (это и есть сервер).

cd "$(dirname "$0")" || exit 1

if ! command -v node > /dev/null 2>&1; then
  osascript -e 'display dialog "Для запуска нужен Node.js. Сейчас откроется сайт nodejs.org — нажмите там зелёную кнопку LTS, скачайте и установите (Next → Next → Install). Потом запустите этот файл ещё раз." buttons {"Понятно"} with title "Крик-гонка"'
  open "https://nodejs.org"
  exit 1
fi

if [ ! -d node_modules ]; then
  echo "Первый запуск: скачиваю нужные файлы, подождите 10–30 секунд..."
  npm install --silent --no-fund --no-audit
fi

echo ""
echo "=============================================="
echo "  Сервер запущен! Не закрывайте это окно."
echo "  Экран:  http://localhost:3000/screen.html"
echo "  Пульт:  http://localhost:3000/admin.html"
echo "  Гость:  http://localhost:3000/"
echo "=============================================="
echo ""

( sleep 2
  open "http://localhost:3000/screen.html"
  open "http://localhost:3000/admin.html"
  open "http://localhost:3000/"
) &

node server.js

echo ""
echo "Сервер остановлен. Можно закрыть это окно."
read -r -p "Нажмите Enter, чтобы закрыть..."
