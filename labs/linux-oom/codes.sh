#!/bin/sh
# 끝나는 방법마다 Docker에 무엇이 남는지 본다.
set -eu
. ./lib.sh
show() { ended=$(state "$2" "$3"); printf '%s\t%s\n' "$1" "$ended"; }
printf '끝난 방법\t종료 코드\tOOMKilled\n'

start lab node grow.mjs buffers 512
wait_end
show '컨테이너 한도' 137 true

start lab node --max-old-space-size=128 grow.mjs objects 512
wait_end
# abort()로 끝난 첫 프로세스의 코드는 CPU 종류에 따라 다르다. 아래는 arm64의 값이다.
show '힙 한도' "${ABORT_CODE:-133}" false

start lab node -e 'setInterval(() => {}, 1000)'
docker stop -t 2 "$ID" >/dev/null
show 'docker stop, 2초 안에 못 끝냄' 137 false

start lab sh -c 'node grow.mjs buffers 512; sleep 1; echo 계속 동작'
wait_end
[ "$(docker logs "$ID" 2>/dev/null | tail -n 1)" = '계속 동작' ] || { docker logs "$ID" >&2; exit 1; }
show '자식만 한도에 걸림' 0 true
