#!/bin/sh
# 작은 파일을 내용의 길이로 셀 때와 차지한 공간으로 셀 때를 비교한다. 컨테이너 안에서 실행한다.
set -eu
dir=/full/small
rm -rf "$dir"
trap 'rm -rf "$dir"' EXIT
mkdir "$dir"
i=0
while [ "$i" -lt 100 ]; do
  head -c 2048 /dev/urandom >"$dir/$i"
  i=$((i + 1))
done
printf '2KiB 파일\t내용의 길이\t차지한 공간\n'
printf '%s개\t%sKiB\t%sKiB\n' "$(ls "$dir" | wc -l)" "$(du -sk --apparent-size "$dir" | cut -f1)" "$(du -sk "$dir" | cut -f1)"
