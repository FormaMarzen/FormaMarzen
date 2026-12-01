#!/usr/bin/env bash
# Uruchamia środowisko testowe robota:
#  - pośrednik do TESTOWEJ bazy (http://localhost:54321),
#  - aplikację z bieżącej gałęzi (http://localhost:3100),
#  - opcjonalnie wersję porównawczą z katalogu $MAIN_DIR (http://localhost:3200).
# Wymaga: TEST_URL, TEST_ANON (projekt FormaMarzen - TEST) oraz .env.local wskazującego na http://localhost:54321.
# Użycie: tests/robot/start.sh [--build] [--main /sciezka/do/kopii-main]
set -euo pipefail
cd "$(dirname "$0")/../.."

BUILD=0; MAIN_DIR=""
while [ $# -gt 0 ]; do
  case "$1" in
    --build) BUILD=1 ;;
    --main) MAIN_DIR="$2"; shift ;;
  esac
  shift
done

grep -q '^NEXT_PUBLIC_SUPABASE_URL=http://localhost:54321' .env.local || { echo "STOP: .env.local musi wskazywać na pośrednik testowej bazy"; exit 2; }

pkill -f supabase-relay.js 2>/dev/null || true
pkill -f next-server 2>/dev/null || true
sleep 1

setsid nohup node tests/robot/supabase-relay.js > /tmp/robot-relay.log 2>&1 < /dev/null &

if [ "$BUILD" = 1 ]; then npx next build > /tmp/robot-build.log 2>&1; fi
setsid nohup npx next start -p 3100 > /tmp/robot-app.log 2>&1 < /dev/null &

if [ -n "$MAIN_DIR" ]; then
  (cd "$MAIN_DIR" && { [ "$BUILD" = 1 ] && npx next build > /tmp/robot-build-main.log 2>&1 || true; } && setsid nohup npx next start -p 3200 > /tmp/robot-app-main.log 2>&1 < /dev/null &)
fi

for i in $(seq 1 60); do
  curl -s -o /dev/null http://localhost:3100/login && break
  sleep 1
done
curl -s -o /dev/null -w "aplikacja (3100): %{http_code}\n" http://localhost:3100/login
[ -n "$MAIN_DIR" ] && { sleep 3; curl -s -o /dev/null -w "porownawcza (3200): %{http_code}\n" http://localhost:3200/login; } || true
