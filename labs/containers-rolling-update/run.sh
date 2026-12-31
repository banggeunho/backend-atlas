#!/bin/bash
# 실제 HTTP로 세 번 잰다. 차례를 회차마다 새로 얻는다.
set -u
labs=$(cd "$(dirname "$0")/.." && pwd)
out=${OUT:-/tmp/containers-rolling-update}; mkdir -p "$out"
for n in 1 2 3; do
  ~/tools/atlas-tools/measure-turn.sh containers-4 timeout 400 docker run --rm --name containers-rolling-update \
    --cpus 2 --memory 512m --memory-swap 512m --network none \
    -v "$labs/containers-health-checks:/labs/containers-health-checks:ro" \
    -v "$labs/containers-rolling-update:/labs/containers-rolling-update:ro" \
    node:26.15.1-slim timeout 390 node /labs/containers-rolling-update/real.mjs 8 > "$out/real-$n.txt" 2>&1
done
echo done > "$out/finished"
