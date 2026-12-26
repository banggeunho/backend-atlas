#!/bin/sh
# 10초마다 도는 두 타이머를 두고 컨테이너를 25초쯤 껐다 켠다. 꺼진 동안 놓친 실행을 어떻게 하는지 본다.
set -eu
. ./lib.sh
prepare
up timer
wait_up timer
inside timer node checks.mjs timers
sleep 12
docker stop -t 20 "$PREFIX-timer" >/dev/null
stopped=$(date +%s)
# 정각에서 1초 지난 때에 켜서, 놓친 실행과 다음 예약을 구분한다.
while [ $(($(date +%s) - stopped)) -lt 25 ] || [ $(($(date +%s) % 10)) -ne 1 ]; do sleep 0.1; done
started=$(date +%s)
docker start "$PREFIX-timer" >/dev/null
wait_up timer
sleep 14
inside timer node checks.mjs ran "$stopped" "$started"
