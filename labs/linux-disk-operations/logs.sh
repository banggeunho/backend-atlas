#!/bin/sh
# 같은 로그 5만 줄을 설정만 바꿔 남기고, docker logs에 무엇이 남았는지 센다.
set -eu
name="linux-disk-operations-logs-$$"
file=$(mktemp)
trap 'docker rm -f "$name" >/dev/null 2>&1 || true; rm -f "$file"' EXIT
write='for i in range(1, 50001): print(f"{i:05}", "x" * 93)'
run() {
  title=$1; shift
  docker run -d --name "$name" --network none --memory 64m --memory-swap 64m --cpus 1 \
    --log-driver json-file "$@" python:3.12.16-slim timeout 30 python3 -c "$write" >/dev/null
  code=$(docker wait "$name")
  [ "$code" = 0 ] || { echo "로그를 다 쓰지 못함: 종료 코드 $code" >&2; exit 1; }
  docker logs "$name" >"$file"
  docker rm "$name" >/dev/null
  awk -v t="$title" 'NR == 1 { first = $1 + 0 } { n++; b += length($0) + 1 } END {
    if (!n) exit 1
    printf "%s\t%d줄\t%d번째\t%.1fMB\n", t, n, first, b / 1000000 }' "$file"
}
printf '설정\t남은 줄\t남은 첫 줄\t남은 양\n'
run '없음'
run 'max-file=3만' --log-opt max-file=3
run 'max-size=1m, max-file=3' --log-opt max-size=1m --log-opt max-file=3
