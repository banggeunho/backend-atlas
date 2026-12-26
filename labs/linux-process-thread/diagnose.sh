#!/bin/sh
# 자리가 남은 컨테이너와 다 찬 컨테이너를 만들고, 안에서 볼 때와 옆에 붙여 볼 때를 비교한다.
set -eu
NAME="linux-process-thread-target-$$"
IMAGE=node:26.15.1-slim
clean() { docker rm -f "$NAME" >/dev/null 2>&1 || true; }
trap clean EXIT

start() {
  clean
  docker compose --progress quiet run -d --name "$NAME" node node fill.mjs "$1" >/dev/null
  for _ in $(seq 60); do
    docker logs "$NAME" 2>&1 | grep -q ready && return
    sleep 1
  done
  echo '대상 컨테이너가 준비되지 않음' >&2
  exit 1
}

echo '# 시간 초과 20번, 컨테이너 안에서'
start 20
docker exec "$NAME" sh /lab/processes.sh

echo '# 시간 초과 100번, 컨테이너 안에서'
start 100
docker exec "$NAME" sh /lab/processes.sh || echo "실패(종료 코드 $?)"

echo '# 시간 초과 100번, 옆에 붙인 컨테이너에서'
docker run --rm --network none --pid="container:$NAME" -v "$PWD:/lab:ro" "$IMAGE" sh /lab/processes.sh
docker stats --no-stream --format 'docker stats의 PIDS {{.PIDs}}' "$NAME"
