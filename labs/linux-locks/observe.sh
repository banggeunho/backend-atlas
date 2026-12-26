#!/bin/sh
# 사용: sh observe.sh whole 8. 실행 중인 워커가 어디에 있는지 0.1초 간격으로 30번 본다.
set -eu
cd "$(dirname "$0")"
name="linux-locks-observe-$$"
trap 'docker rm -f "$name" >/dev/null 2>&1 || true' EXIT
docker compose run -d --rm --name "$name" lab node hold-load.mjs "$1" "$2" >/dev/null
sleep 3
docker exec "$name" sh -c '
  P=$(pidof node)
  workers=$(grep -l "^WorkerThread" /proc/$P/task/*/comm | xargs -n1 dirname)
  total() { for t in $workers; do cat $t/status; done | awk -v k="$1" "\$1 == k { s += \$2 } END { print s }"; }
  v=$(total voluntary_ctxt_switches:)
  start=$(date +%s%N)
  i=0
  while [ $i -lt 30 ]; do
    for t in $workers; do
      case $(cut -d")" -f2 $t/stat) in " R"*) echo 실행하거나 CPU를 기다림;; *) echo 잠듦 $(cat $t/wchan);; esac
    done
    i=$((i + 1)); sleep 0.1
  done | sort | uniq -c | sort -rn
  ms=$(( ($(date +%s%N) - start) / 1000000 ))
  echo "자발적 전환: 1초에 $(( ($(total voluntary_ctxt_switches:) - v) * 1000 / ms ))번"
'
