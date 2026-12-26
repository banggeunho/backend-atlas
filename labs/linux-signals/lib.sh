# 서버를 띄우고, 요청을 보내는 중에 docker stop을 하고, 무엇이 남았는지 모은다.
SERVER="linux-signals-server-$$"
CLIENT="linux-signals-client-$$"
IDS=
export COMPOSE_IGNORE_ORPHANS=1
quiet() { docker compose --progress quiet "$@"; }
# 이 실행이 만든 컨테이너만 지운다.
clean() {
  for id in $IDS; do docker rm -f "$id" >/dev/null 2>&1 || true; done
  IDS=
}
trap clean EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

fail() {
  echo "$1" >&2
  for id in $IDS; do docker logs "$id" >&2 || true; done
  exit 1
}

# <이름> <서비스> <명령...>
start() {
  name=$1; shift
  quiet run -d --name "$name" "$@" >/dev/null
  IDS="$IDS $(docker inspect -f '{{.Id}}' "$name")"
}

has_line() { docker logs "$1" 2>&1 | grep -q "^$2"; }
running() { [ "$(docker inspect -f '{{.State.Running}}' "$1")" = true ]; }

# <컨테이너> <기다릴 줄> <제한 초>
wait_line() {
  for _ in $(seq $(($3 * 5))); do
    alive=yes
    running "$1" || alive=no
    has_line "$1" "$2" && return
    [ "$alive" = yes ] || fail "$1: $2 줄을 남기지 않고 끝남"
    sleep 0.2
  done
  fail "$1: ${3}초 안에 $2 줄이 나오지 않음"
}

# <서비스> <new, reuse, once> <유예 초> <명령...>
stop_while_working() {
  service=$1; pace=$2; grace=$3; shift 3
  clean
  start "$SERVER" "$service" "$@"
  start "$CLIENT" lab node load.mjs "http://$SERVER:3000" "$pace"
  wait_line "$CLIENT" steady 40
  # 연결을 하나씩 늘리는 동안에는 아직 재지 않는다.
  [ "$pace" != reuse ] || sleep 1
  docker stop -t "$grace" "$SERVER" >/dev/null
  wait_line "$CLIENT" done 40
}

# 보내는 쪽의 시계가 아니라 Docker가 기록한 시각으로 잰다.
events() {
  docker events --since 5m --until "$(($(date +%s) + 1))" \
    --filter "container=$(docker inspect -f '{{.Id}}' "$SERVER")" \
    --format '{{.TimeNano}} {{.Action}} {{or (index .Actor.Attributes "signal") "-"}} {{or (index .Actor.Attributes "exitCode") "-"}}'
}

# <launch나 grace> <줄의 이름...>
report() {
  { events; echo ---; docker logs "$SERVER" 2>/dev/null; echo ---; docker logs "$CLIENT" 2>/dev/null; } |
    quiet run --rm -T lab node report.mjs "$@"
}
