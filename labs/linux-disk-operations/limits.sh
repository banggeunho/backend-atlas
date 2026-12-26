#!/bin/sh
# 읽기 한도를 바꿔 가며 어느 한도에 먼저 닿는지 본다.
set -eu
trap 'docker compose --profile lab down >/dev/null 2>&1' EXIT
run() {
  name=$1; service=$2; kib=$3; threads=$4; iops=$5; mib=$6
  # 파이프로 바로 넘기면 측정이 실패해도 성공으로 끝난다.
  out=$(docker compose --progress quiet run --rm -T "$service" timeout 60 python3 limits.py "$kib" "$threads" "$iops" "$mib" </dev/null)
  printf '%s\t%s\n' "$name" "$out"
}
printf '한도\t요청 크기\t동시 요청\t초당 요청\t초당 읽은 양\t걸린 시간\n'
run '기본' base 4 8 3000 125
run '기본' base 4 32 3000 125
run '기본' base 256 8 3000 125
run 'IOPS 2배' more-iops 256 8 6000 125
run '처리량 2배' more-throughput 256 8 3000 250
run 'IOPS 2배' more-iops 4 8 6000 125
