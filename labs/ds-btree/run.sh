#!/bin/sh
# 컨테이너에서 SQLite 트리를 잰다. 차례는 부르는 쪽이 정한다.
cd "$(dirname "$0")" && docker run --rm --init --name node-ds-btree --network none \
  --memory 512m --memory-swap 512m --cpus 2 --pids-limit 100 -v "$PWD":/lab:ro -w /lab \
  node:26.15.1-slim timeout 80 node "${1:-sqlite.mjs}"
