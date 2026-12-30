#!/bin/sh
# 해시의 시간과, 스레드 수마다의 메모리를 차례로 잰다
cd "$(dirname "$0")" || exit 1
one() { docker run --rm --name "node-sec-password" --cpus 2 --memory 512m --memory-swap 512m --network none -e UV_THREADPOOL_SIZE="$1" -v "$PWD":/lab:ro node:24.22.2-alpine timeout 90 node /lab/measure.mjs "$2" "$3" || echo "{\"mode\":\"$2\",\"threads\":\"$1\",\"rc\":$?}"; }
one 4 cost
for t in 1 2 4 16 64; do one $t burst 100; done
one 4 cost

# 64개에서 멈춘 까닭이 메모리인지 확인한다
docker run --name node-sec-password --cpus 2 --memory 512m --memory-swap 512m --network none -e UV_THREADPOOL_SIZE=64 -v "$PWD":/lab:ro node:24.22.2-alpine timeout 90 node /lab/measure.mjs burst 100
docker inspect -f '{{.State.OOMKilled}}' node-sec-password; docker rm node-sec-password
