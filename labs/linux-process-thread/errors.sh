#!/bin/sh
# 변환을 한 개씩, 네 개씩 실행할 때 자리가 찬 뒤의 오류가 어떻게 다른지 센다.
set -eu
printf '실행 방식\t시간 초과\tspawn EAGAIN\tCannot fork\n'
for together in 1 4; do
  docker compose --progress quiet run --rm node node errors.mjs "$together"
done
