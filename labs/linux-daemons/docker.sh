#!/bin/sh
# 1로 끝나는 컨테이너를 Docker가 얼마나 기다렸다 다시 시작하는지 본다.
set -eu
. ./lib.sh
prepare
since=$(date +%s)
docker run -d --label "$RUN" --name "$PREFIX-restart" --restart on-failure:6 --network none --memory 64m \
  --memory-swap 64m --cpus 1 --entrypoint sh linux-daemons-lab -c 'exit 1' >/dev/null
tries=0
until [ "$(docker inspect -f '{{.State.Status}} {{.RestartCount}}' "$PREFIX-restart")" = 'exited 6' ]; do
  tries=$((tries + 1))
  [ "$tries" -lt 60 ] || fail '30초 안에 끝나지 않음'
  sleep 0.5
done
docker events --since "$since" --until "$(($(date +%s) + 1))" --filter "container=$PREFIX-restart" \
  --filter event=start --filter event=die --format '{{.TimeNano}} {{.Action}}' |
  awk -v want=6 -f restarts.awk
