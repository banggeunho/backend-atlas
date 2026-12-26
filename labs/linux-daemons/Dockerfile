FROM node:26.15.1-slim
RUN apt-get update \
  && apt-get install -y --no-install-recommends systemd \
  && rm -rf /var/lib/apt/lists/* \
  && systemctl set-default multi-user.target \
  && systemctl mask apt-daily.timer apt-daily-upgrade.timer systemd-sysctl.service systemd-udevd.service systemd-logind.service getty.target
STOPSIGNAL SIGRTMIN+3
