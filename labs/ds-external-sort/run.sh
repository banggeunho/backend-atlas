#!/bin/sh
# 차례는 부르는 쪽이 정한다: measure-turn.sh node-ds-external-sort sh run.sh <스크립트>
# 작업 폴더는 실행마다 새로 만들고, 이번에 만든 것만 지운다. 이름이 겹쳐 실패해도 다른 실행의 파일은 남는다.
cd "$(dirname "$0")" || exit 1
work=$(mktemp -d "$PWD/work.XXXXXX") || exit 1
trap 'rm -rf "$work"' EXIT
trap 'exit 130' INT TERM
docker run --rm --init --name "${NAME:-node-ds-external-sort}" --network none \
  --memory 256m --memory-swap 256m --cpus 2 --pids-limit 200 --tmpfs /tiny:size=4m -v "$PWD":/lab:ro -v "$work":/work \
  node:26.15.1-slim timeout 80 sh "/lab/${1:-gnu.sh}"
