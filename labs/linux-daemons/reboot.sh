#!/bin/sh
# 같은 프로그램을 네 가지로 등록하고, 컨테이너를 다시 시작해 무엇이 떠 있는지 본다.
set -eu
. ./lib.sh
prepare
up reboot
wait_up reboot
inside reboot node checks.mjs register
before=$(inside reboot node checks.mjs registered)
docker restart -t 20 "$PREFIX-reboot" >/dev/null
wait_up reboot
inside reboot timeout 20 systemctl is-system-running --wait >/dev/null || true
after=$(inside reboot node checks.mjs registered)
printf '등록한 방법\t다시 시작하기 전\t다시 시작한 뒤\n'
echo "$before" | while IFS="$(printf '\t')" read -r unit label state; do
  printf '%s\t%s\t%s\n' "$label" "$state" "$(echo "$after" | awk -F '\t' -v u="$unit" '$1 == u { print $3 }')"
done
