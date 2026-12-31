#!/bin/sh
# Set과 필터의 메모리를 정해진 이미지에서 잰다.
cd "$(dirname "$0")" || exit 1
exec docker run --rm --init --name node-ds-bloom-filter \
  --memory 512m --memory-swap 512m --cpus 2 --pids-limit 100 \
  -v "$PWD:/lab:ro" -w /lab node:26.15.1-slim \
  timeout 80 node --expose-gc memory.mjs "$@"
