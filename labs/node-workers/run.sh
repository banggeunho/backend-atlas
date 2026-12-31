#!/bin/sh
# 서버 구성마다 띄우고, 재고, 내린다. 사용: ./run.sh modes | sizes | cpus | connections
set -eu
cd "$(dirname "$0")"
stop() { docker compose --profile '*' down -v >/dev/null 2>&1; }
trap stop EXIT
one() { # 이름 MODE SIZE, CPU 한도는 CPUS
  MODE=$2 SIZE=$3 docker compose up -d server >/dev/null 2>&1
  NAME="$1" docker compose run --rm load 2>/dev/null
  stop
}
containers() { # 이름, 보낼 곳을 고르는 방식
  docker compose --profile containers up -d >/dev/null 2>&1
  NAME=$1 PICK=$2 TARGETS=small-1,small-2,small-3,small-4 docker compose run --rm load 2>/dev/null
  stop
}
modes() {
  one 메인 main 1
  one 워커-각자 workers 4
  one 워커-공유 shared 4
  one cluster cluster 4
  containers 컨테이너-4개 turn
  containers 컨테이너-한가한-곳 least
}
sizes() { for n in 1 2 3 4 8 16; do one "워커-$n" shared "$n"; done; }
cpus() { for n in 1 2 4; do CPUS=$n one "메인-CPU$n" main 1; done; }
connections() {
  MODE=cluster SIZE=4 docker compose up -d server >/dev/null 2>&1
  docker compose run --rm connections 2>/dev/null
}
"$1"
