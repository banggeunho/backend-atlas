# 컨테이너의 첫 프로세스로 실행하고, 끝난 까닭을 Docker에 묻는다. choose.sh와 codes.sh가 함께 쓴다.
ID=
COUNT=0
# 이 실행이 만든 컨테이너만 지운다.
clean() {
  [ -z "$ID" ] || docker rm -f "$ID" >/dev/null 2>&1 || true
  ID=
}
trap clean EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
start() {
  clean
  COUNT=$((COUNT + 1))
  container="linux-oom-main-$$-$COUNT"
  docker compose --progress quiet run -d --name "$container" "$@" >/dev/null
  ID=$(docker inspect -f '{{.Id}}' "$container")
}
# 한도에 붙은 채 죽지 않을 수도 있어 끝없이 기다리지 않는다.
wait_end() {
  left=${WAIT_SECONDS:-60}
  while [ "$(docker inspect -f '{{.State.Running}}' "$ID")" = true ]; do
    [ "$left" -gt 0 ] || { echo "제한 시간 안에 끝나지 않음" >&2; docker logs "$ID" >&2; exit 1; }
    left=$((left - 1))
    sleep 1
  done
}
# 종료 코드와 OOMKilled가 예상과 같을 때만 보여 준다.
state() {
  actual=$(docker inspect -f '{{.State.ExitCode}}	{{.State.OOMKilled}}' "$ID")
  [ "$actual" = "$1	$2" ] || { echo "예상과 다르게 끝남: $actual (예상 $1	$2)" >&2; docker logs "$ID" >&2; exit 1; }
  echo "$actual"
}
