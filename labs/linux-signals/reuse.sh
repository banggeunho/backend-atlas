#!/bin/sh
# 연결을 다시 쓰는 쪽이 요청을 보내는 중에 멈춘다. 마지막 응답이라고 알리는지만 바꾼다.
set -eu
. ./lib.sh
run() {
  export WORK_MS=2000 ON_TERM=$2
  stop_while_working lab reuse 10 node server.mjs
  report launch "$1"
}
printf '서버가 하는 일\tSIGTERM 로그\t멈추기까지\t종료 코드\t뒤에 보낸 요청\t끊긴 요청\n'
run '새 연결만 막음' basic
run '마지막 응답도 알림' finish
