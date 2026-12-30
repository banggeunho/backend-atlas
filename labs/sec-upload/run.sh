#!/bin/sh
# 사용: run.sh <빈 폴더>. 크기를 보는 때마다 새 컨테이너에서 메모리를 잰다
cd "$(dirname "$0")/../.." || exit 1
for m in make file stream header file stream header; do
  docker run --rm --name "node-sec-upload" --cpus 1 --memory 512m --memory-swap 512m --network none -v "$PWD":/atlas:ro -v "$1":/work node:24.22.2-alpine timeout 60 node /atlas/labs/sec-upload/measure.mjs $m || echo "{\"mode\":\"$m\",\"rc\":$?}"
done
