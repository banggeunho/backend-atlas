#!/bin/sh
# 한도가 보일 때, 보이지 않을 때, 같은 값으로 덮었을 때를 차례로 잰다.
set -eu
cd "$(dirname "$0")"
: "${COMPOSE_PROJECT_NAME:=linux-trends}"
export COMPOSE_PROJECT_NAME
for service in visible hidden covered; do
  echo "== $service"
  docker compose --progress quiet run --rm -T "$service" timeout 60 node see.mjs "$service"
done
echo '== blocked'
docker compose --progress quiet run --rm -T visible sh -ec 'timeout 20 python3 -B blocked.py; timeout 40 node ring.mjs'
