#!/bin/sh
# 경우마다 서버를 새로 띄우고, 내려받고, 서버가 남긴 마지막 기록과 종료 상태를 보인다.
# 사용: ./run.sh all | one METHOD ROWS RATE_MIB PEOPLE MAX_MS
set -eu
cd "$(dirname "$0")"
stop() { docker compose --profile '*' down -v >/dev/null 2>&1; }
trap stop EXIT
one() {
  echo "== $1 rows=$2 rate=${3:-빠름} people=$4"
  METHOD=$1 docker compose up -d server >/dev/null 2>&1
  ROWS=$2 RATE_MIB=$3 PEOPLE=$4 MAX_MS=$5 docker compose run --rm client 2>/dev/null || echo "client 실패"
  sleep 1
  docker logs node-streams-server 2>&1 | grep -E '^\{"ms"' | awk 'NR==2||NR==6||NR==10||NR==20{print}END{print "마지막", $0}'
  docker logs node-streams-server 2>&1 | grep -E 'stopped|heap out of memory' | sort | uniq -c || true
  docker inspect -f '상태 {{.State.Status}} 종료 {{.State.ExitCode}} OOM {{.State.OOMKilled}}' node-streams-server
  stop
}
all() {
  one all 100000 '' 1 50000
  one all 1000000 '' 1 50000
  one ignore 1000000 '' 1 50000
  one ignore 1000000 2 1 25000
  one buffers 1000000 2 1 25000
  one pipeline 1000000 '' 1 50000
  one pipeline 1000000 2 1 25000
  one pipeline 1000000 2 10 25000
}
"$@"
