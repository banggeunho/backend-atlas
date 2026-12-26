#!/bin/sh
# 느려진 서버(결과 캐시 256MiB)에 해결책을 하나씩 적용해 비교한다.
set -eu
trap 'docker compose --profile lab down >/dev/null 2>&1' EXIT
run() {
  name=$1; service=$2; threads=$3; size=$4; readahead=${5:-on}
  # 파이프로 바로 넘기면 측정이 실패해도 성공으로 끝난다.
  out=$(docker compose --progress quiet run --rm -T -e THREADS="$threads" -e READAHEAD="$readahead" "$service" python3 thrash.py "$size" </dev/null)
  printf '%s\n' "$out" | tail -n +2 | sed "s/^/$name	/"
}
printf '바꾼 것\t결과 캐시\t파일 캐시\t초당 처리\t응답 중앙값\t평균\tp99\t프로그램 CPU\t커널 CPU\t초당 디스크 읽기\t초당 다시 읽음\t스로틀링\n'
run '그대로' lab 8 256
run '결과 캐시 64MiB' lab 8 64
run '한도 768MiB' more-memory 8 256
run '디스크 2배' faster-disk 8 256
run '동시 처리 4개' lab 4 256
run '미리 읽기 끔' lab 8 256 off
