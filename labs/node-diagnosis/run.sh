#!/bin/sh
# 원인마다 서버를 새로 띄우고 같은 부하를 보낸다. 사용: ./run.sh test | check | slow | cpu | memory | stall | leak | fixed
set -eu
cd "$(dirname "$0")"
IMAGE=node:26.15.1-slim
RUN=node-diagnosis-$$
IDS=$(mktemp -d)
NET_ID=''
# 이번 실행이 만든 것만 지우도록 컨테이너 번호를 파일로 남긴다.
box() { # 이름, docker run의 나머지 인자
  name=$1; shift
  docker run --init --cidfile "$IDS/$name" --name "$RUN-$name" --network "$RUN" --memory 512m --memory-swap 512m --pids-limit 100 -v "$PWD:/lab:ro" -w /lab "$@"
}
stop() {
  for file in "$IDS"/*; do
    [ -s "$file" ] && docker rm -f "$(cat "$file")" >/dev/null 2>&1 || true
    rm -f "$file"
  done
}
clean() { stop; [ -z "$NET_ID" ] || docker network rm "$NET_ID" >/dev/null 2>&1 || true; rmdir "$IDS"; }
trap clean EXIT
trap 'exit 130' INT TERM
NET_ID=$(docker network create "$RUN")
one() { # CPU 한도, node 옵션, 서버 환경, client.mjs의 인자...
  cpus=$1 flags=$2 envs=$3; shift 3
  box backend -d --cpus 2 "$IMAGE" timeout 150 node backend.mjs >/dev/null
  # shellcheck disable=SC2086
  box server -d --cpus "$cpus" -e BACKEND=http://$RUN-backend:8081 $envs "$IMAGE" timeout 150 node $flags server.mjs >/dev/null
  box client --rm --cpus 2 -e RATE -e LOAD_S -e SERVER=http://$RUN-server:8080 -e BACKEND=http://$RUN-backend:8081 \
    "$IMAGE" timeout 120 node client.mjs "$@" || echo "실패: $*"
  docker logs "$RUN-server" 2>&1 | grep -E 'Error|heap out of' | head -3 || true
  stop
}
slow() {
  export LOAD_S=10 RATE=40
  one 6 '' '' once none 'ship=20'
  one 6 '' '' once compute 'ship=20'
  one 6 '' '-e KEEP=2850000' once busyGc 'ship=20'
  one 6 '' '' once hash 'ship=20'
  one 6 '' '' once hold 'ship=20'
  one 6 '' '' once none 'ship=20&db=190'
  one 6 '' '' once none 'ship=320'
}
cpu() {
  export LOAD_S=10 RATE=40
  one 1 '' '' once none 'ship=20'
  one 1 '' '' once busyCompute 'ship=20'
  one 1 '' "-e KEEP=2400000" once busyGc 'ship=20'
  one 1 '' '' once busyHashes 'ship=20'
}
RAMP='ship=50&ramp=300&max=8000'
# 배송비 서버가 5초부터 점점 늦어진다. 둘째는 배송비에 제한 시간 1초를 둔다.
stall() {
  export LOAD_S=${SECS:-42} RATE=100
  one 2 '' "-e ITEMS=${ITEMS:-3400}" series '' "$RAMP"
}
fixed() {
  export LOAD_S=${SECS:-42} RATE=100
  one 2 '' "-e ITEMS=${ITEMS:-3400} -e SHIP_TIMEOUT=1000" series '' "$RAMP"
}
# 요청마다 객체를 남긴다. 첫째는 한도까지 두고, 둘째는 그 전에 요청을 줄여 메모리가 돌아오는지 본다.
leak() {
  export RATE=100
  LOAD_S=42 one 2 '' "-e ITEMS=${LEAK_ITEMS:-900} -e KEEP_ORDERS=1" series '' 'ship=50'
  LOAD_S=20 one 2 '' "-e ITEMS=${LEAK_ITEMS:-900} -e KEEP_ORDERS=1" series '' 'ship=50'
}
memory() { box client --rm --cpus 2 "$IMAGE" timeout 120 node memory.mjs; }
test() { box client --rm --cpus 2 "$IMAGE" timeout 60 node --test lab.test.mjs; }
check() { box client --rm --cpus 4 "$IMAGE" timeout 60 sh check.sh; }
for group in "$@"; do echo "== $group"; "$group"; stop; done
