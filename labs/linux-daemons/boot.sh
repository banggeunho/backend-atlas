#!/bin/sh
# 설정을 하나씩 바꾼 컨테이너를 함께 켜고, 35초 뒤 정산 프로그램이 어떻게 됐는지 본다.
set -eu
. ./lib.sh
CASES=${CASES:-as-is no-limit interval notify retry}
prepare
for c in $CASES; do up "$c" "$c"; done
for c in $CASES; do wait_up "$c"; done
sleep 35
printf '바꾼 것\t시작한 횟수\t마지막 시작\t35초 뒤\tDB에 연결\n'
for c in $CASES; do docker exec -e DETAIL="${DETAIL:-}" "$PREFIX-$c" node report.mjs "$c"; done
