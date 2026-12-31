#!/bin/sh
# 사용: ./run.sh <작업 폴더> build | start | load | find | mark | secret | size | cow | book | volume | clean
# PREFIX로 이미지와 컨테이너 이름의 앞부분을 바꿀 수 있다
set -u
lab=$(cd "$(dirname "$0")" && pwd)
work=$1
prefix=${PREFIX:-containers-}
slim=node:26.15.1-slim
alpine=node:26.15.1-alpine
build() { # 이름, Dockerfile, 폴더, 나머지 인자
  name=$1 file=$2 context=$3; shift 3
  timeout 100 docker build -q -t "${prefix}$name" -f "$lab/$file.Dockerfile" "$@" "$context" >/dev/null || { echo "빌드 실패: $name"; exit 1; }
}
start() { # 설명, 이미지, 나머지 인자(이미지 앞)
  title=$1 image=$2; shift 2
  echo "== $title"
  timeout 30 docker run --rm --name "${prefix}start" --memory 512m --memory-swap 512m --cpus 2 --pids-limit 150 "$@" "${prefix}$image" 2>&1 | head -40
}
code() { # 종료 코드는 파이프를 거치지 않고 따로 잰다
  image=$1; shift
  timeout 30 docker run --rm --name "${prefix}start" --memory 512m --memory-swap 512m --cpus 2 --pids-limit 150 "$@" "${prefix}$image" >/dev/null 2>&1
  echo "종료 코드 $?"
}
both() { start "$@"; shift; code "$@"; }
case "$2" in
  build)
    for arch in arm64 amd64 loong64; do build "hello-$arch" hello "$work/hello" --build-arg BIN=$arch; done
    build mac-slim copied "$work/mac" --build-arg BASE=$slim
    build amd64-slim copied "$work/amd64-glibc" --build-arg BASE=$slim
    build glibc-slim copied "$work/arm64-glibc" --build-arg BASE=$slim
    build glibc-alpine copied "$work/arm64-glibc" --build-arg BASE=$alpine
    build mac-alpine copied "$work/mac" --build-arg BASE=$alpine
    build amd64-alpine copied "$work/amd64-glibc" --build-arg BASE=$alpine
    build installed-slim installed "$lab/app" --build-arg BASE=$slim
    build installed-alpine installed "$lab/app" --build-arg BASE=$alpine
    build fixed fixed "$lab/app" ;;
  start)
    for arch in arm64 amd64 loong64; do both "프로그램 $arch" "hello-$arch"; done
    both 'slim, 이미지 안에서 설치' installed-slim
    both 'alpine, 이미지 안에서 설치' installed-alpine
    both 'slim, 맥의 node_modules' mac-slim
    both 'slim, amd64의 node_modules' amd64-slim
    both 'slim, glibc용 node_modules' glibc-slim
    both 'alpine, glibc용 node_modules' glibc-alpine
    both 'slim, 이미지 안에서 설치, 사용자 1000' installed-slim --user 1000
    both '고친 이미지(사용자 node)' fixed ;;
  load)
    for image in mac-slim amd64-slim glibc-slim mac-alpine amd64-alpine glibc-alpine installed-alpine; do
      echo "== $image"
      timeout 30 docker run --rm --name "${prefix}start" --memory 512m "${prefix}$image" node load.mjs
    done
    echo '== C 라이브러리의 로더 파일'
    for image in glibc-slim glibc-alpine; do timeout 30 docker run --rm --name "${prefix}start" "${prefix}$image" sh -c 'ls /lib/ld-* /lib64/ld-* 2>/dev/null; id -u; ls -ld /app; umask'; done ;;
  find)
    for image in mac-slim amd64-slim glibc-slim glibc-alpine installed-alpine; do
      echo "== $image"
      timeout 30 docker run --rm --name "${prefix}start" --memory 512m "${prefix}$image" node find.mjs
    done ;;
  mark)
    timeout 30 docker run --rm --name "${prefix}start" --memory 512m "${prefix}glibc-slim" node mark.mjs ;;
  cow)
    # 아래 레이어의 50MiB 파일에 두 글자만 더하고 쓰기 층의 크기를 본다
    build size-base size "$work/size" --target base
    timeout 30 docker run --name "${prefix}cow" "${prefix}size-base" sh -c 'echo x >> big.bin'
    docker diff "${prefix}cow"
    docker ps -a -s --filter "name=${prefix}cow" --format '쓰기 층 {{.Size}}'
    docker rm "${prefix}cow" >/dev/null
    timeout 30 docker run --rm --name "${prefix}start" "${prefix}size-base" wc -c big.bin ;;
  volume)
    # 이미지의 /app/cache는 node의 것이다. 볼륨을 붙였을 때 주인이 그대로인지 본다
    for option in '' ',volume-nocopy'; do
      docker volume create "${prefix}cache" >/dev/null
      set -- book --read-only --mount "type=volume,src=${prefix}cache,dst=/app/cache$option"
      echo "== 볼륨 옵션 '$option'"
      timeout 30 docker run --rm --name "${prefix}start" --read-only --mount "type=volume,src=${prefix}cache,dst=/app/cache$option" "${prefix}book" ls -ld /app/cache
      both "읽기 전용에 볼륨" "$@"
      docker volume rm "${prefix}cache" >/dev/null
    done ;;
  secret)
    build secret-arg secret-arg "$work/secret" --build-arg NPM_TOKEN=FAKE-TOKEN-1234
    build secret-env secret-env "$work/secret" --build-arg NPM_TOKEN=FAKE-TOKEN-1234
    build secret-rm secret-rm "$work/secret"
    build secret-mount secret-mount "$work/secret" --secret "id=npmrc,src=$work/secret/.npmrc"
    for image in secret-arg secret-env secret-rm secret-mount; do
      out="$work/saved-$image"; rm -rf "$out"; mkdir -p "$out"
      docker save "${prefix}$image" | tar -x -C "$out"
      echo "== $image"
      echo "실행한 컨테이너의 /tmp: $(timeout 30 docker run --rm --name "${prefix}start" "${prefix}$image" sh -c 'ls -A /tmp | tr "\n" " "')"
      echo "환경 변수: $(timeout 30 docker run --rm --name "${prefix}start" "${prefix}$image" printenv NPM_TOKEN)"
      echo "docker history: $(docker history "${prefix}$image" | grep -c FAKE-TOKEN)줄"
      echo "docker history --no-trunc: $(docker history --no-trunc "${prefix}$image" | grep -c FAKE-TOKEN)줄"
      python3 -I "$lab/find-text.py" "$out" FAKE-TOKEN-1234
    done ;;
  size)
    for target in base removed chowned copied; do build "size-$target" size "$work/size" --target $target; done
    for target in base removed chowned copied; do
      echo "== $target"; docker history --format '{{.Size}}	{{.CreatedBy}}' "${prefix}size-$target" | head -4 | cut -c1-90
    done ;;
  book)
    # 맥용 node_modules와 가짜 .env가 든 폴더에서 빌드해도 담기지 않는지 본다
    echo 'DB_PASSWORD=FAKE' > "$work/mac/.env"
    cp "$work/secret/.npmrc" "$work/mac/.npmrc"
    build book book "$work/mac" --secret "id=npmrc,src=$work/mac/.npmrc"
    both '본문의 Dockerfile' book
    both '본문의 Dockerfile, 읽기 전용' book --read-only
    timeout 30 docker run --rm --name "${prefix}start" "${prefix}book" sh -c 'ls -A /app; ls /app/node_modules/@img; id; ls -ld /app /app/cache' ;;
  clean)
    for name in hello-arm64 hello-amd64 hello-loong64 mac-slim amd64-slim glibc-slim glibc-alpine mac-alpine amd64-alpine installed-slim installed-alpine fixed \
      secret-arg secret-env secret-rm secret-mount size-base size-removed size-chowned size-copied book; do
      docker rmi "${prefix}$name:latest" >/dev/null 2>&1
    done
    echo 지움 ;;
esac
