#!/bin/sh
# 사용: ./prepare.sh <작업 폴더>. 컨테이너 없이 할 수 있는 준비: 환경마다의 node_modules와 아키텍처마다의 프로그램을 만든다.
set -eu
lab=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$1"
work=$(cd "$1" && pwd)
modules() { # 이름, os, cpu, libc
  mkdir -p "$work/$1"
  cp "$lab"/app/* "$work/$1/"
  (cd "$work/$1" && npm ci --os="$2" --cpu="$3" ${4:+--libc="$4"} --omit=dev --no-audit --no-fund --ignore-scripts >/dev/null)
  echo "$1: $(ls "$work/$1/node_modules/@img" | tr '\n' ' ')"
}
modules mac darwin arm64
modules arm64-glibc linux arm64 glibc
modules amd64-glibc linux x64 glibc
mkdir -p "$work/hello" "$work/secret" "$work/size"
for arch in arm64 amd64 loong64; do
  (cd "$lab/hello" && CGO_ENABLED=0 GOOS=linux GOARCH=$arch go build -o "$work/hello/$arch" .)
done
echo '//npm.example.com/:_authToken=FAKE-TOKEN-1234' > "$work/secret/.npmrc"
dd if=/dev/urandom of="$work/size/big.bin" bs=1048576 count=50 2>/dev/null
