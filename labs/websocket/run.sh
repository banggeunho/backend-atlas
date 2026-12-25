#!/bin/sh
# 사용: ./run.sh matrix | loss | heartbeat | reconnect | slow | test | down
set -eu
cd "$(dirname "$0")"

up() { docker compose up -d --wait --force-recreate -V redis s1 s2 lb >/dev/null 2>&1; }
client() { docker compose run --rm --no-deps -T "$@" 2>/dev/null; }

matrix() {
  printf 'LB\t전송\t어댑터\t연결 유지\tsid 오류(회)\t받은 수\n'
  for LB in rr sticky; do
    for ADAPTER in none pubsub; do
      export LB ADAPTER; up
      client -e LB_LABEL=$LB client node matrix.mjs
    done
  done
}

loss_case() {
  export ADAPTER=$2 RECOVERY=$3; up
  client -e LABEL="$4" client node loss.mjs "$1" "$5"
}

loss() {
  export LB=sticky
  printf '끊긴 곳\t설정\t빠진 번호\t재연결\trecovered\n'
  loss_case client pubsub off 'Pub/Sub' none
  loss_case client pubsub on 'Pub/Sub+복구' none
  loss_case client streams on 'Streams+복구' none
  loss_case client pubsub off 'Pub/Sub+lastId' lastId
  loss_case redis pubsub off 'Pub/Sub' none
  loss_case redis streams off 'Streams' none
}

heartbeat() {
  export LB=sticky ADAPTER=none
  printf 'pingInterval\t프록시 제한\t10초 동안 끊김\t이유\n'
  for PING_INTERVAL in 25000 1000; do
    export PING_INTERVAL; up
    client -e PING_INTERVAL=$PING_INTERVAL client node heartbeat.mjs
  done
}

reconnect() {
  export LB=sticky ADAPTER=none
  printf '닫는 방식\t처음 연결\t재연결\t걸린 범위\t1초 최대\t이유\n'
  up; client client node reconnect.mjs '한꺼번에' 200 0
  up; client client node reconnect.mjs '20개씩 500ms' 20 500
}

slow() {
  export LB=sticky ADAPTER=none
  printf '보내는 방식\t최대 대기 패킷\t남은 대기 패킷\t연결\t받은 수\n'
  for mode in plain volatile guard; do up; client client node slow.mjs $mode; done
}

unit() {
  docker compose up -d --wait redis >/dev/null 2>&1
  client client node --test --test-concurrency=1 guards.test.mjs slow.test.mjs
}
down() { docker compose --profile client down -v --rmi local; }

docker compose build -q
case "$1" in test) unit ;; *) "$1" ;; esac
