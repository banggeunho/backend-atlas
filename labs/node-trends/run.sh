#!/bin/sh
# Node.js 26과 24에서 타입 제거, require(esm), 권한 모델의 동작을 확인한다. 시간은 재지 않는다.
set -eu
cd "$(dirname "$0")"
in_node() {
  name=$1 image=$2; shift 2
  docker run --rm --init --name "$name" --cpus 2 --memory 512m --memory-swap 512m --pids-limit 200 \
    -v "$PWD:/lab:ro" -w /lab "$image" timeout 150 "$@"
}
ALL='node -p "process.version + \" LTS: \" + process.release.lts"
for file in types require-esm see-permission; do echo "== $file"; node $file.mjs; done
echo "== test"; node --test lab.test.mjs notice.test.ts'
in_node node-trends-26 node:26.15.1-slim sh -ec "npm install --silent --prefix /tmp/compiler typescript@7.1.2 @types/node@26; export TSC=/tmp/compiler; $ALL"
# 지원이 끝난 20에도 LTS 이름이 남는지 본다.
in_node node-trends-20 node:20.11.1 node -p 'process.version + " " + process.release.lts'
in_node node-trends-24 node:24.22.2-alpine sh -ec "$ALL"
