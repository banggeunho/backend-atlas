#!/bin/sh
# 컨테이너 안에서 실행한다. PID, 부모의 PID, 명령, SIGTERM 핸들러가 있는지 본다. ps가 없어도 된다.
for p in /proc/[0-9]*; do
  [ "${p#/proc/}" = $$ ] && continue
  echo "${p#/proc/}" \
    "$(awk '/^PPid/ {print $2}' "$p/status")" \
    "$(awk '/^SigCgt/ {print $2}' "$p/status")" \
    "$(tr '\0' ' ' <"$p/cmdline")"
done 2>/dev/null
