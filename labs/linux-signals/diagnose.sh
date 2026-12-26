#!/bin/sh
# 실행 방법마다 프로세스 나무와 SIGTERM 핸들러 표시(SigCgt)를 본다.
set -eu
. ./lib.sh
show() {
  echo "# $1"; shift
  clean
  start "$SERVER" "$@"
  wait_line "$SERVER" ready 20
  docker exec "$SERVER" sh /lab/tree.sh
}
show '셸을 거침' lab sh -c 'node server.mjs'
show '직접 실행' lab node server.mjs
show '핸들러 없음' lab env ON_TERM=none node server.mjs
show 'init, 셸' lab-init sh -c 'node server.mjs'
show 'npm start' lab npm start

# 유예 시간이 지나 끝난 컨테이너에 무엇이 남는지 본다.
echo '# 셸을 거친 서버를 멈춘 뒤'
clean
start "$SERVER" lab sh -c 'node server.mjs'
wait_line "$SERVER" ready 20
docker exec "$SERVER" cat /proc/1/cmdline | tr '\0' ' '; echo
docker stop "$SERVER" >/dev/null
docker inspect "$SERVER" | grep -E '"(ExitCode|OOMKilled)"'
# --until에 적은 초의 기록은 빠지므로 1초 뒤까지 읽는다.
f='{{.Time}} {{.Action}}'
f="$f {{.Actor.Attributes.signal}}"
docker events --since 1m --until "$(($(date +%s) + 1))" \
  --filter "container=$(docker inspect -f '{{.Id}}' "$SERVER")" \
  --filter event=kill --filter event=die \
  --format "$f"
