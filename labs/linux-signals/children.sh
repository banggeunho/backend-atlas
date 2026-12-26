#!/bin/sh
# 서버가 띄운 자식은 docker stop의 SIGTERM을 받는지 본다.
set -eu
. ./lib.sh
seen() { has_line "$SERVER" "$1" && echo 있음 || echo 없음; }
show() {
  title=$1; shift
  clean
  start "$SERVER" "$@"
  wait_line "$SERVER" ready 20
  docker stop -t 10 "$SERVER" >/dev/null
  has_line "$SERVER" 'SIGTERM 받음' || fail '서버가 SIGTERM을 받지 못함'
  [ "$(docker inspect -f '{{.State.ExitCode}}' "$SERVER")" = 0 ] || fail '서버가 0으로 끝나지 않음'
  printf '%s\t%s\t%s\n' "$title" "$(seen '자식: SIGTERM 받음')" "$(seen '자식: 정리 끝')"
}
printf '서버가 하는 일\t자식의 SIGTERM\t자식의 정리\n'
show '자식을 그냥 둠' lab node parent.mjs leave
show '그냥 둠, init' lab-init node parent.mjs leave
show '전달하고 기다림' lab node parent.mjs pass
