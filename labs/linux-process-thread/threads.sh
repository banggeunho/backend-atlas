#!/bin/sh
# 파일을 한 번 읽은 Node.js 프로세스의 스레드를 이름별로 센다. 파일을 읽어야 libuv 스레드가 생긴다.
set -eu
docker compose --progress quiet run --rm -T node sh -s <<'IN'
node -e 'fs.readFile("/etc/hosts",()=>{});setTimeout(()=>{},3000)' &
sleep 1
for t in /proc/$!/task/*; do cat $t/comm; done | sort | uniq -c
IN
