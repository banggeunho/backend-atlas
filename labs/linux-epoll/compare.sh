#!/bin/sh
# 두 서버에 조용한 연결을 맺어 두고 스레드와 메모리를 비교한다.
set -eu
tmp=$(mktemp -d); mkfifo "$tmp/pipe"
trap 'docker compose --profile client down -v >/dev/null 2>&1; rm -rf "$tmp"' EXIT
fail() { echo "$1" >&2; cat "$tmp/err" >&2; exit 1; }
# 스레드 한도가 찬 컨테이너 안에서는 명령도 실행할 수 없어, 옆에 붙인 컨테이너에서 본다.
look() {
  docker run --rm --network none --cpus 1 --memory 64m --pids-limit 20 \
    --pid "container:$(docker compose ps -q "$1")" -v "$PWD:/lab:ro" python:3.12.16-slim sh /lab/inspect.sh
}
# 클라이언트가 결과를 쓸 때까지 기다린다. 먼저 끝나거나 60초를 넘기면 원인을 보이고 멈춘다.
wait_result() {
  tries=0
  until [ -s "$tmp/out" ]; do
    kill -0 "$1" 2>/dev/null || fail '클라이언트가 결과 없이 끝남'
    tries=$((tries + 1))
    [ "$tries" -le 300 ] || fail '클라이언트가 60초 동안 답하지 않음'
    sleep 0.2
  done
}
run() {
  : >"$tmp/out"
  docker compose --progress quiet up -d "$1" 2>"$tmp/err" || fail "$1 서버를 띄우지 못함"
  sleep 2
  before=$(look "$1")
  docker compose --progress quiet run --rm -T client python3 hold.py "$1" "$2" <"$tmp/pipe" >"$tmp/out" 2>"$tmp/err" &
  client=$!
  exec 3>"$tmp/pipe"
  wait_result "$client"
  after=$(look "$1")
  sleep 10
  idle=$(look "$1")
  echo "$3 $2 $(cat "$tmp/out") $before $after $idle" | awk '{
    printf "%s\t%s개\t%s개\t%s개\t%.1fMiB\n", $1, $2, $3, $10, ($12 - $6) / 1024
    printf "%s: 조용한 10초 동안 쓴 CPU 시간 %dms\n", $1, ($17 - $11) / 1000 > "/dev/stderr"
    printf "%s: 컴퓨터 전체에서 늘어난 커널 메모리(KiB): 스택 %d, 페이지 테이블 %d, slab %d\n", $1, $13 - $7, $14 - $8, $15 - $9 > "/dev/stderr"
  }'
  echo >&3; exec 3>&-; wait
  docker compose logs --no-log-prefix "$1" 2>/dev/null | sort | uniq -c >&2
  docker compose --progress quiet rm -sf "$1" >/dev/null 2>&1
}
printf '방식\t맺은 연결\t답한 연결\t스레드\t늘어난 메모리\n'
run threads 1000 연결마다
run loop 1000 epoll
run loop 10000 epoll
