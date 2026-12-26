#!/bin/sh
# 같은 서버를 실행하는 방법만 바꿔, 요청을 처리하는 중에 docker stop을 한다.
# 모두 재기: sh launch.sh, 골라 재기: sh launch.sh direct shell, 유예 시간 바꾸기: GRACE=3 sh launch.sh shell
set -eu
. ./lib.sh
# 요청마다 연결을 새로 맺으므로 마지막 응답이라고 알리는 처리는 쓰지 않는다.
export WORK_MS=2000 ON_TERM=basic
GRACE=${GRACE:-10}
run() {
  title=$1; service=$2; shift 2
  stop_while_working "$service" new "$GRACE" "$@"
  report launch "$title"
}
case_of() {
  case $1 in
    shell) run '셸을 거침' lab sh -c 'node server.mjs' ;;
    direct) run '직접 실행' lab node server.mjs ;;
    exec) run '스크립트 뒤 exec' lab sh -c 'exec node server.mjs' ;;
    init) run 'init과 직접 실행' lab-init node server.mjs ;;
    init-shell) run 'init과 셸' lab-init sh -c 'node server.mjs' ;;
    npm) run 'npm start' lab npm start ;;
    trap) run '셸, trap' lab sh -c 'trap "echo 셸이 받음" TERM; node server.mjs' ;;
    none) run '핸들러 없음' lab env ON_TERM=none node server.mjs ;;
    none-init) run '핸들러 없음, init' lab-init env ON_TERM=none node server.mjs ;;
    *) echo "모르는 방법: $1" >&2; exit 1 ;;
  esac
}
[ $# -gt 0 ] || set -- shell direct exec init init-shell npm
printf '실행 방법\tSIGTERM 로그\t멈추기까지\t종료 코드\t뒤에 보낸 요청\t끊긴 요청\n'
for item; do case_of "$item"; done
