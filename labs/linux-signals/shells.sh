#!/bin/sh
# 명령이 하나뿐일 때 셸이 자리를 내주는지는 셸마다 다르다. PID 1이 무엇인지 본다.
set -eu
. ./lib.sh
show() {
  title=$1; shift
  clean
  start "$SERVER" "$@"
  wait_line "$SERVER" ready 20
  printf '%s\t%s\n' "$title" "$(docker exec "$SERVER" sh -c "tr '\\0' ' ' </proc/1/cmdline")"
}
printf '셸\tPID 1\n'
show 'Debian sh, 명령 하나' lab sh -c 'node server.mjs'
show 'Debian bash, 명령 하나' lab bash -c 'node server.mjs'
show 'Alpine sh, 명령 하나' lab-alpine sh -c 'node server.mjs'
show 'Debian sh, 명령 둘' lab sh -c 'node server.mjs; echo end'
show 'Debian bash, 명령 둘' lab bash -c 'node server.mjs; echo end'
show 'Alpine sh, 명령 둘' lab-alpine sh -c 'node server.mjs; echo end'
