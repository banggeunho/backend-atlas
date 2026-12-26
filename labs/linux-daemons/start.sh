#!/bin/sh
# 컨테이너의 첫 프로세스. 설정을 놓고 자기 자리를 systemd로 갈아 끼운다(exec).
# 인자가 없으면 서비스 없이 systemd만 띄운다.
set -eu
if [ $# -gt 0 ]; then
  cp /lab/units/*.service /etc/systemd/system/
  [ "$1" = as-is ] || cp -r "/lab/cases/$1/." /etc/systemd/system/
  systemctl --root=/ enable db.service settle.service
fi
exec /lib/systemd/systemd
