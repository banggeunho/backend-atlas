#!/bin/sh
# 10초 동안 진행한 주기와 그 가운데 한도에 막힌 주기를 센다. 점검할 컨테이너 안에서 실행한다.
cd "${CGROUP:-/sys/fs/cgroup}" || exit 1
count() {
  awk '/^nr_(periods|throttled) / {
    print $2; n++
  } END { exit n != 2 }' cpu.stat
}
limit=$(cat cpu.max) || { echo "측정 실패" >&2; exit 1; }
echo "cpu.max: $limit"
a=$(count) || { echo "측정 실패" >&2; exit 1; }
sleep "${SECONDS_TO_WATCH:-10}"
b=$(count) || { echo "측정 실패" >&2; exit 1; }
echo $a $b | awk '{
  print "막힌 주기", $4 - $2, "/", $3 - $1
}'
