#!/bin/sh
# systemd만 띄운 컨테이너에서 checks.mjs의 확인 하나를 실행한다.
set -eu
. ./lib.sh
[ $# -eq 1 ] || fail '사용법: sh check.sh relation|types|exits|limits|closing'
prepare
up check
wait_up check
inside check node checks.mjs "$1"
