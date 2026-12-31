#!/bin/sh
# 사용: ./run.sh test | grow | compare | die | near | near-small | forms | cost | signal
# 컨테이너 하나에서 명령 하나를 실행하고 지운다. 스냅샷은 컨테이너의 /tmp에 남아 함께 지워진다.
# cost만 서버와 부하를 다른 컨테이너에 둔다. 부하가 쓰는 메모리가 서버의 한도에 섞이지 않게 하려는 것이다.
set -eu
cd "$(dirname "$0")"
node_run() { # 제한 시간, 명령...
  limit=$1; shift
  docker run --rm --init --name "node-memory-leak-$$" --cpus 4 --memory 512m --memory-swap 512m --pids-limit 150 \
    -e MODE -e ARGS -e SIZES -v "$PWD:/lab:ro" -w /tmp node:26.15.1-slim timeout "$limit" "$@"
}
cost() { # 방문 수
  server="node-memory-leak-server-$$"
  trap 'docker rm -f "$server" >/dev/null 2>&1 || true' EXIT
  docker run -d --init --name "$server" --cpus 4 --memory 512m --memory-swap 512m --pids-limit 150 \
    -e MODE=leak -e PORT=8080 -v "$PWD:/lab:ro" -w /tmp node:26.15.1-slim node --expose-gc /lab/server.mjs >/dev/null
  docker run --rm --init --name "node-memory-leak-load-$$" --network "container:$server" --cpus 4 --memory 512m --memory-swap 512m \
    -v "$PWD:/lab:ro" node:26.15.1-slim timeout 120 node /lab/cost.mjs "$1"
  sleep 1
  docker inspect -f '  서버 {{.State.Status}}, 코드 {{.State.ExitCode}}, 메모리 부족으로 종료 {{.State.OOMKilled}}' "$server"
  docker exec "$server" sh -c 'grep -q kim.minji@example.com /tmp/cost.heapsnapshot && echo "  파일에 이메일이 들어 있음"' 2>/dev/null || true
  docker rm -f "$server" >/dev/null
}
case "$1" in
  test) node_run 60 node --test /lab/lab.test.mjs ;;
  grow) node_run 150 node /lab/grow.mjs ;;
  compare) node_run 150 node /lab/compare.mjs ;;
  die) node_run 120 node /lab/die.mjs ;;
  near) ARGS='--heapsnapshot-near-heap-limit=1' node_run 180 node /lab/die.mjs ;;
  near-small) ARGS='--heapsnapshot-near-heap-limit=1 --max-old-space-size=40' node_run 180 node /lab/die.mjs ;;
  forms) node_run 60 node --expose-gc /lab/forms.mjs ;;
  cost) for visits in ${SIZES:-10000 25000 32000 40000}; do cost "$visits"; done ;;
  signal) node_run 60 sh /lab/signal.sh ;;
esac
