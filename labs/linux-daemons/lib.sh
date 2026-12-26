# 호스트에서 쓰는 함수. 이번 실행이 만든 컨테이너만 다룬다. 이름은 실행마다 다르고, 지울 때는 이번 실행의 라벨이 붙은 ID만 쓴다.
export COMPOSE_PROJECT_NAME=linux-daemons
PREFIX=linux-daemons-$$
RUN="linux-daemons.run=$$-$(date +%s)"
clean() { for id in $(docker ps -aq --no-trunc --filter "label=$RUN"); do docker rm -f "$id" >/dev/null || true; done; }
trap clean EXIT
trap 'exit 130' INT TERM
fail() { echo "$1" >&2; exit 1; }
prepare() { docker compose --progress quiet build lab >&2 || fail '이미지를 만들지 못함'; }
# up <이름> [cases의 이름]
up() {
  name=$1; shift
  docker compose --progress quiet run -d --label "$RUN" --name "$PREFIX-$name" lab "$@" >/dev/null || fail "$name: 시작하지 못함"
}
inside() { n=$1; shift; docker exec "$PREFIX-$n" "$@"; }
# systemd가 명령을 받을 때까지 최대 20초 기다린다.
wait_up() {
  tries=0
  until inside "$1" systemctl show -p Version >/dev/null 2>&1; do
    tries=$((tries + 1))
    [ "$tries" -lt 100 ] || { docker logs "$PREFIX-$1" >&2; fail "$1: systemd가 켜지지 않음"; }
    sleep 0.2
  done
}
