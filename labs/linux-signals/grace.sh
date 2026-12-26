#!/bin/sh
# 직접 실행한 서버가 요청 하나를 처리하는 중에 멈춘다. 처리 시간, 유예 시간, 서버의 제한 시간만 바꾼다.
set -eu
. ./lib.sh
run() {
  export WORK_MS=$(($1 * 1000)) LIMIT_MS=$(($3 * 1000))
  stop_while_working lab once "$2" node server.mjs
  report grace "$1초" "$2초" "$3초"
}
printf '처리 시간\t유예 시간\t서버의 제한\t요청\t멈추기까지\t종료 코드\n'
run 3 10 25
run 8 10 25
run 15 10 25
run 15 10 8
run 15 20 18
