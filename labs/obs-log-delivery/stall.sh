#!/bin/bash
# 사용: stall.sh <blocking|non-blocking>  받는 쪽이 20초 멈춘 동안 서버와 로그가 어떻게 되는지 JSON 한 줄로 알려 준다.
cd "$(dirname "$0")" || exit 1
R=node-pg-obs-log-recv A=node-pg-obs-log-app O=$(mktemp -d /tmp/obs-log.XXXXXX)
cleanup() { docker rm -f $R $A >/dev/null 2>&1; rm -rf "$O"; }
trap cleanup EXIT
docker run -d --name $R -m 128m -e STOP_MS=20000 -v "$PWD":/w:ro -p 127.0.0.1:5514:5514 node:24.22.2-alpine node /w/receiver.mjs >/dev/null || exit 1
sleep 1.5
OPTS=(--log-opt syslog-address=tcp://127.0.0.1:5514 --log-opt syslog-format=rfc5424 --log-opt "mode=$1")
[ "$1" = non-blocking ] && OPTS+=(--log-opt max-buffer-size=1m)
docker run -d --name $A -m 128m --memory-swap 128m -v "$PWD":/w:ro -v "$O":/out --log-driver syslog "${OPTS[@]}" node:24.22.2-alpine node /w/app.mjs >/dev/null || exit 1
sleep 30
seen=$(docker exec $R sh -c 'sort -nu /tmp/seen | wc -l')
state=$(docker inspect -f '{"status":"{{.State.Status}}","code":{{.State.ExitCode}},"oom":{{.State.OOMKilled}}}' $A)
echo "{\"seen\":$seen,\"state\":$state,\"last\":$(cat "$O/done")}"
