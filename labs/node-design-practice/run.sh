#!/bin/sh
# 사용: ./run.sh test | solo | usual | event | memory | big. 구성마다 띄우고, 재고, 내린다.
set -eu
cd "$(dirname "$0")"
stop() { docker compose --profile '*' down -v >/dev/null 2>&1; }
OUT=$(mktemp)
trap 'stop; rm -f "$OUT"' EXIT
# 변환이 끝난 수는 서버와 작업자의 기록에서 잰 구간의 것만 센다
count_done() {
  docker compose --profile '*' logs --no-log-prefix server converter 2>/dev/null |
    awk -v name="$1" -v from="$2" -v to="$3" '/^변환 끝/ && $3 >= from && $3 < to { n += 1 } END { print name "\t줄인 사진\t" n + 0 }'
}
load() {
  docker compose run --rm load timeout 80 node client.mjs "$@" > "$OUT" || { cat "$OUT"; return 1; }
  cat "$OUT"
  count_done "$1" $(awk -F '\t' '$2 == "구간" { gsub(/[][]/, "", $3); sub(",", " ", $3); print $3 }' "$OUT")
}
one() { # 이름, 1초에 보낼 사진, MODE, 워커 수, 주문 서버의 CPU
  export MODE=$3 SIZE=$4 SERVER_CPUS=$5 HOSTS=server
  docker compose up -d server >/dev/null 2>&1
  load "$1" "$2" 20 ${6:-}
  stop
}
two() { # 이름, 1초에 보낼 사진, remote|queue, 워커 수, 변환 서버의 CPU
  export MODE=$3 SIZE=$4 SERVER_CPUS=1 CONVERTER_CPUS=$5 HOSTS=server,converter ROLE=converter QUEUE=
  profiles='--profile converter'
  [ "$3" = queue ] && { export ROLE=puller QUEUE=1; profiles="$profiles --profile queue"; }
  docker compose $profiles up -d >/dev/null 2>&1
  load "$1" "$2" 20 ${6:-}
  stop
}
small() {
  docker run --rm --init --name "${PREFIX:-node-design-practice}-small" --cpus "$1" --memory 512m --memory-swap 512m --pids-limit 100 \
    -e ROUNDS=4 -v "$PWD:/lab:ro" -w /lab node:26.15.1-slim timeout 60 node $2
}
case "$1" in
  test) small 2 '--test lab.test.mjs' ;;
  solo) small 1 '--expose-gc solo.mjs' ;;
  usual)
    one 사진없음 0 none 1 1
    one 평소-메인 1 main 1 1
    one 평소-워커1-CPU1 1 workers 1 1
    one 평소-워커1-CPU2 1 workers 1 2
    two 평소-변환서버 1 remote 1 1
    two 평소-큐 1 queue 1 1 ;;
  event)
    one 행사-메인 20 main 1 1
    one 행사-워커2-CPU3 20 workers 2 3
    two 행사-변환서버 20 remote 2 2
    two 행사-큐 20 queue 2 2 ;;
  memory)
    one 메모리-워커1 20 workers 1 2
    one 메모리-워커2 20 workers 2 3
    one 메모리-워커3 20 workers 3 4 ;;
  big)
    export RESTART=on-failure
    one 큰사진-워커 0 workers 1 2 12000/12000
    two 큰사진-변환서버 0 remote 1 1 12000/12000 ;;
  *) echo "모르는 실험: $1" >&2; exit 2 ;;
esac
