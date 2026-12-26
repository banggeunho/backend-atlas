#!/bin/sh
# 재계산만 이어서 보내는 동안 서버 컨테이너 안에서 ratio.sh를 실행한다. 사용법: sh ratio-load.sh workers-12
set -eu
docker compose run --rm -T client node recalculate.mjs "$1" 16 &
sleep 3
docker compose exec -T "$1" sh ratio.sh
wait
