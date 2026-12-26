#!/bin/sh
# 10초 동안 디스크에서 읽은 양과 버렸다가 다시 읽은 양을 나란히 본다. 세는 기준이 달라 비율로 읽지 않는다.
# 서버의 컨테이너 안에서 실행한다.
set -eu
cd /sys/fs/cgroup
page=$(getconf PAGESIZE)
show() {
  awk -v p="$page" '/^workingset_refault_file/ { print $2 * p }' memory.stat
  tr ' ' '\n' <io.stat | awk -F= '/^rbytes/ { s += $2 } END { print s + 0 }'
}
a=$(show); sleep 10; b=$(show)
echo $a $b | awk '{ m = 1048576 * 10
  printf "다시 읽음 %d, 읽음 %d MiB/초\n", ($3 - $1) / m, ($4 - $2) / m }'
