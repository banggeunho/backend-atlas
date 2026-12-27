#!/bin/sh
# 설정마다 서버를 새로 띄우고 같은 부하를 보낸다. 사용: ./run.sh compare | limits | sawtooth | defaults | forced
set -eu
cd "$(dirname "$0")"
stop() { docker compose --profile '*' down -v >/dev/null 2>&1; }
trap stop EXIT
one() { # 이름, node 옵션, 목록 방법
  echo "== $1"
  FLAGS=$2 LIST=$3 docker compose up -d server >/dev/null 2>&1
  docker compose run --rm load 2>/dev/null || echo "load 실패"
  docker logs node-gc-server 2>&1 | grep -E 'heap out of memory' || true
  if [ -n "${TRACE:-}" ]; then docker logs node-gc-server > "$TRACE.$1.log" 2>&1; fi
  stop
}
compare() {
  one 기본값 '' copy
  one 힙-한도-384 '--max-old-space-size=384' copy
  one semi-16 '--max-semi-space-size=16' copy
  one 할당-줄이기 '' less
}
limits() { for mb in ${LIMITS:-120 130 150 200 256 384}; do one "한도-$mb" "--max-old-space-size=$mb" copy; done; }
sawtooth() {
  export REST_S=15 SECONDS_=30
  one 정상 '--trace-gc' copy
  LEAK=300 one 누수 '--trace-gc' copy
}
defaults() {
  for m in 256m 512m 1g 2g 4g 8g; do
    echo "$m $(docker run --rm --name node-gc-defaults --memory $m --memory-swap $m --cpus 2 --pids-limit 100 \
      -v "$PWD:/lab:ro" -w /lab node:26.15.1-slim timeout 60 node ${FLAGS:-} defaults.mjs)"
  done
}
forced() {
  docker run --rm --name node-gc-forced --memory 512m --memory-swap 512m --cpus 2 --pids-limit 100 \
    -v "$PWD:/lab:ro" -w /lab node:26.15.1-slim timeout 60 node --expose-gc forced.mjs
}
"$@"
