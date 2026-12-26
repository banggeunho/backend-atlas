#!/bin/sh
# 요청 1,000번을 처리하는 이미지 서버에 해결책을 하나씩 적용한다.
set -eu
. ./lib.sh
# 처리한 요청, 그동안의 최댓값(힙, 힙 밖, anon)
summary() { awk -F '\t' '{ for (i = 2; i <= 4; i++) if ($i + 0 > m[i]) m[i] = $i } END { if (NR) print $1 "\t" m[2] "\t" m[3] "\t" m[4] }'; }
run() {
  name=$1; code=$2; killed=$3; service=$4; shift 4
  start "$service" node "$@"
  wait_end
  last=$(docker logs "$ID" 2>/dev/null | summary)
  [ -n "$last" ] || { echo "$name: 시작하지 못함" >&2; docker logs "$ID" >&2; exit 1; }
  ended=$(state "$code" "$killed")
  printf '%s\t%s\t%s\n' "$name" "$last" "$ended"
}
printf '바꾼 것\t처리한 요청\t힙\t힙 밖\tanon\t종료 코드\tOOMKilled\n'
run '그대로' 137 true lab images.mjs
run '힙 한도 64' 137 true lab --max-old-space-size=64 images.mjs
run '힙 한도 1024' 137 true lab --max-old-space-size=1024 images.mjs
run '컨테이너 한도 절반' 137 true half-memory images.mjs
run '캐시 상한 64' 0 false lab images.mjs 64
run '캐시 상한 64, 힙 한도 64' 0 false lab --max-old-space-size=64 images.mjs 64
