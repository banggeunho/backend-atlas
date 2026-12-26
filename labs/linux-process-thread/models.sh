#!/bin/sh
# 기다리는 작업, 워커 스레드, 프로세스를 네 개씩 더 만들 때 늘어나는 메모리와 스레드를 센다.
set -eu
printf '더한 것 4개\t메모리\t스레드\n'
for kind in '기다리는 작업' '워커 스레드' '프로세스'; do
  docker compose --progress quiet run --rm node node models.mjs "$kind"
done
