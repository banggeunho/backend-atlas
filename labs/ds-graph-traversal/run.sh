#!/bin/bash
# measure-turn.sh로 차례를 지켜 실행한다. 만드는 데 성공한 컨테이너만 그 ID로 지운다.
# 같은 이름의 컨테이너가 이미 있으면 만들기에서 끝나고, 있던 것은 건드리지 않는다.
set -euo pipefail
cd "$(dirname "$0")"
id=$(docker create --name node-ds-graph-pg --network none --memory 512m --memory-swap 512m --cpus 2 --pids-limit 200 \
  -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17.12)
trap 'docker rm -fv "$id" >/dev/null' EXIT
docker start "$id" >/dev/null
for _ in $(seq 60); do
  docker exec "$id" psql -h 127.0.0.1 -U postgres -c 'SELECT 1' >/dev/null 2>&1 && break
  sleep 0.5
done
node pg.mjs "$id"
