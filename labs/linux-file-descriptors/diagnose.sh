#!/bin/sh
# 번호가 한도에 찬 서버를 만들고, 그 상태에서 무엇이 되고 무엇이 안 되는지 본다.
set -eu
trap 'docker compose down -v >/dev/null 2>&1' EXIT
compose() { docker compose --progress quiet "$@"; }
client() { compose run --rm client node "$@"; }

compose up -d pipe fixed
echo '# 시작한 직후'
compose exec -T pipe sh kinds.sh
echo '# 받다가 끊기 100번 뒤'
client client.mjs pipe cancel 100
compose exec -T pipe sh kinds.sh
echo '# 서버 로그의 마지막 줄'
compose logs --no-log-prefix pipe | tail -1
echo '# 가득 찬 서버에 헬스 체크'
client -e "fetch('http://pipe:3000/health').then(async (r) => console.log(r.status, await r.text()))"
echo '# 누수가 없는 서버에 연결 100개'
client crowd.mjs fixed 100
compose exec -T fixed sh kinds.sh | head -1
