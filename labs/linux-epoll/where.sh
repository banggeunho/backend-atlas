#!/bin/sh
# 연결 20개를 맺은 두 서버의 스레드 수와, 스레드가 커널의 어디에서 잠들었는지 본다.
set -eu
trap 'docker compose --profile client down -v >/dev/null 2>&1' EXIT
for name in threads loop; do
  docker compose --progress quiet up -d "$name" 2>/dev/null
  # 표준 입력을 열어 두면 연결을 유지한다.
  sleep 8 | docker compose --progress quiet run --rm -T client python3 hold.py "$name" 20 >/dev/null 2>&1 &
  sleep 4
  echo "# $name"
  docker compose exec -T "$name" sh -c 'grep Threads /proc/1/status; ls -l /proc/1/fd | grep -c socket:
awk 1 /proc/1/task/*/wchan | sort | uniq -c'
  wait
done
