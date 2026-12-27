#!/bin/bash
# 태그를 덮어쓴 뒤 태그와 다이제스트로 받는다. 이름은 모두 containers-image-version으로 시작하고 끝나면 지운다.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
. "$here/check.sh"
P=containers-image-version
work=$(mktemp -d /tmp/$P.XXXXXX)
limits=(--memory 256m --memory-swap 256m --cpus 1)
images=()

clean() {
  docker rm -f -v $P-registry $P-old $P-check >/dev/null 2>&1 || true
  for i in ${images[@]+"${images[@]}"}; do docker image rm "$i" >/dev/null 2>&1 || true; done
  docker network rm $P >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap clean EXIT

build() { # <이름> <coupon 파일> [옵션]
  mkdir -p "$work/src" "$work/$1"
  cp "$here/Dockerfile" "$here/server.mjs" "$work/src/"
  cp "$here/$2" "$work/src/coupon.mjs"
  docker buildx build -q --provenance=false "${@:3}" --output "type=oci,dest=$work/$1.tar" "$work/src" >/dev/null
  tar -xf "$work/$1.tar" -C "$work/$1"
}
client() { # <LOAD_AS> <명령...>
  docker run --rm --name $P-client --network $P "${limits[@]}" -e LOAD_AS="$1" -e REGISTRY=http://$P-registry:5000 \
    -v "$here:/lab:ro" -v "$work:/work" node:26.15.1-slim timeout 60 node /lab/client.mjs "${@:2}"
}
pull() { # <태그나 다이제스트> <이름>  → 받은 다이제스트
  client "$P:$2" pull "$1" "/work/pulled-$2" || return
  tar -cf "$work/$2.tar" -C "$work/pulled-$2" . || return
  docker load -q -i "$work/$2.tar" >/dev/null
}
serve() { docker run -d --name "$1" --network none "${limits[@]}" "$P:$2" >/dev/null; }
ask() {
  docker exec "$1" node -e "const go=(n)=>fetch('http://127.0.0.1:3000/?total=10000').then(r=>r.text()).then(console.log).catch(e=>n?setTimeout(go,200,n-1):(console.error(e),process.exit(1)));go(20)"
}
try() {
  local code=0
  serve $P-check "$1" || return
  ask $P-check || code=$?
  docker rm -f $P-check >/dev/null
  return $code
}

docker network create --internal $P >/dev/null
docker run -d --name $P-registry --network $P "${limits[@]}" registry:3 >/dev/null
build before coupon.before.mjs
build after coupon.after.mjs
sleep 1; build again coupon.after.mjs --no-cache
node "$here/compare.mjs" "$work/after" "$work/again"
sleep 2
images=($P:first $P:tag $P:old $P:again)

old=$(client x push /work/before main)
got=$(pull main first); serve $P-old first
row '태그 main, 덮어쓰기 전' "$got" 5000 ask $P-old
new=$(client x push /work/after main)
# 변수에 담아 둔 값이 아니라 실행 중인 컨테이너가 쓰는 이미지를 읽는다
running=$(docker inspect -f '{{.ImageManifestDescriptor.Digest}}' $P-old)
row '떠 있던 서버' "$running" 5000 ask $P-old
[ "$running" = "$old" ]
got=$(pull main tag); row '태그 main, 덮어쓴 뒤' "$got" 0 try tag
[ "$got" = "$new" ]
got=$(pull "$old" old); row '옛 다이제스트로 받음' "$got" 5000 try old
[ "$got" = "$old" ]
client x push /work/again rebuilt >/dev/null
got=$(pull rebuilt again); row '같은 코드를 다시 빌드' "$got" 0 try again
