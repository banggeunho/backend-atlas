# 다운로드를 100번씩 한 뒤 서버가 쥔 번호와 임시 폴더의 사용량을 한 줄로 보여 준다. leak.sh와 fixed.sh가 읽어 쓴다.
set -eu
trap 'docker compose down -v >/dev/null 2>&1' EXIT
run() {
  docker compose --progress quiet up -d "$1"
  result=$(docker compose --progress quiet run --rm client node client.mjs "$1" "$2" 100)
  sleep 1
  printf '%s\t%s\n' "$3" "$(docker compose exec -T "$1" sh inspect.sh)"
  echo "$3: $result, 서버가 보내기 전에 응답이 닫힘 $(docker compose logs "$1" | grep -c ERR_STREAM_UNABLE_TO_PIPE || true)번" >&2
  docker compose --progress quiet rm -sf "$1" >/dev/null 2>&1
}
printf '실행 방식\t번호\t소켓\t지운 파일\tdf\tdu\n'
