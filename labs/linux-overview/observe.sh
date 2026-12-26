#!/bin/sh
# 서버의 스레드 상태를 다른 컨테이너에서 관찰한다. 같은 컨테이너에서 보면 관찰하는 쪽도 한도에 함께 막힌다.
set -eu
printf '요청\t실행 시간\tR\tD\tS\n'
for name in calculate low-cpu low-memory save pay; do
  docker compose --progress quiet run --rm "observe-$name"
done
