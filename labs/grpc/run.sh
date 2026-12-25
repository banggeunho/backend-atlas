#!/bin/sh
# 서버 3대로 구성별 분산을 잰 뒤, 4대로 늘리고 한 대씩 내린다.
set -eu
cd "$(dirname "$0")"

docker compose --profile load build -q
docker compose up -d --quiet-pull server aged proxy >/dev/null 2>&1
sleep 2
docker compose run --rm -T load node balance.mjs 2>/dev/null
echo

log=$(mktemp)
docker compose run --rm -T load node change.mjs 2>"$log" &
client=$!

# 신호 줄을 기다려, 뒤에 붙은 컨테이너 ID를 돌려준다.
await() {
  until grep -q "^$1" "$log"; do
    kill -0 "$client" 2>/dev/null || { cat "$log" >&2; exit 1; }
    sleep 0.05
  done
  sed -n "s/^$1 *//p" "$log" | head -n 1
}

await SCALE >/dev/null
docker compose up -d --no-recreate --scale server=4 --scale aged=4 \
  server aged >/dev/null 2>&1
target=$(await TERM)
docker kill -s TERM "$target" >/dev/null
await RESTART >/dev/null
docker start "$target" >/dev/null
target=$(await KILL)
docker kill -s KILL "$target" >/dev/null
wait "$client"
rm -f "$log"
