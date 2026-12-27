#!/bin/bash
# 사용: run.sh <차례> : 실제 HTTP로 세 번 잰다. 차례를 회차마다 새로 얻는다.
set -u
here=$(cd "$(dirname "$0")" && pwd)
out=${OUT:-/tmp/containers-health-checks}; mkdir -p "$out"
for n in 1 2 3; do
  ~/tools/atlas-tools/measure-turn.sh containers-4 timeout 330 docker run --rm --name containers-health-checks \
    --cpus 2 --memory 512m --memory-swap 512m --network none -v "$here:/lab:ro" \
    node:26.15.1-slim timeout 320 node /lab/real.mjs 10 > "$out/real-$n.txt" 2>&1
done
echo done > "$out/finished"
