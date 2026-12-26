#!/bin/sh
# 컨테이너 안에서 실행한다. 셸을 거친 서버에 Ctrl+C를 누른 것과, 셸의 PID로 SIGTERM을 보낸 것을 비교한다.
set -eu
echo '# 터미널에서 Ctrl+C'
{ sleep 1; printf '\003'; sleep 1; } | script -qfc "sh -c 'node heard.mjs; true'" /dev/null

echo '# 셸의 PID로 SIGTERM'
sh -c 'node heard.mjs; true' &
shell=$!
sleep 1
kill -TERM "$shell"
wait "$shell" || echo "셸의 종료 코드 $?"
sleep 3
