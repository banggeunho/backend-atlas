#!/bin/sh
# 변환을 100번씩 실행하고 남은 좀비를 센다. 방식마다 새 컨테이너를 쓴다.
set -eu
run() { docker compose --progress quiet run --rm "$@"; }
printf '실행 방식\t만들지 못함\t좀비\tpids.current\n'
run node node reap.mjs fast
run node node reap.mjs shell
run node-init node reap.mjs init
run node node reap.mjs direct
