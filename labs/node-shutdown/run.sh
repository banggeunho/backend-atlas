#!/bin/sh
# 사용: ./run.sh test | modes | long | errors | book. 컨테이너 하나에서 실행하고 지운다.
set -eu
cd "$(dirname "$0")"
node_run() { # 제한 시간, 명령...
  limit=$1; shift
  docker run --rm --init --name "node-shutdown-$$" --cpus 4 --memory 512m --memory-swap 512m --pids-limit 150 \
    -v "$PWD:/lab:ro" -w /tmp node:26.15.1-slim timeout "$limit" "$@"
}
case "$1" in
  test) node_run 60 node --test /lab/lab.test.mjs /lab/combined.test.mjs ;;
  *) node_run 150 node /lab/lab.mjs "$1" ;;
esac
