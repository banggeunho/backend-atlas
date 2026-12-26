#!/bin/sh
# ps가 없는 이미지에서도 이름, 상태, 부모가 같은 프로세스를 묶어 센다.
cat /sys/fs/cgroup/pids.current
cat /sys/fs/cgroup/pids.max
for p in /proc/[0-9]*; do
  echo $(cat $p/comm) \
    $(grep -E '^(State|PPid)' $p/status)
done 2>/dev/null | sort | uniq -c
