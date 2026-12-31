#!/bin/sh
# 컨테이너 안에서 GNU sort가 임시 파일에 쓰고 읽은 양을 잰다. 파일은 모두 /work에 두고 끝나면 지운다.
set -u
export LC_ALL=C COUNT_DIR=/work/count
trap 'rm -rf /work/*' EXIT
mkdir -p "$COUNT_DIR" /work/tmp
bytes() { awk '/copied/ { n += 1; b += $1 } END { printf "%d\t%d", n, b }' $(ls "$COUNT_DIR/$1".* 2>/dev/null) /dev/null; }
first() { ls -v "$COUNT_DIR/write".* 2>/dev/null | head -1 | xargs -r awk '/copied/ { print $1; exit }'; }
one() {
  rm -f "$COUNT_DIR"/*
  sort -S "$2" --batch-size="$3" --parallel="${5:-1}" -T /work/tmp --compress-program=/lab/count.sh "$1" -o /work/out || exit 1
  sort -c /work/out || exit 1
  [ "$(wc -c < "$1")" = "$(wc -c < /work/out)" ] || exit 1
  printf '%s\t%s\t%s\t%s\t%s\t%s\n' "$4" "$2" "$3" "$(bytes write)" "$(bytes read)" "$(first)"
  rm -f /work/out
}
printf '줄\t메모리\t합치는 수\t쓴 파일\t쓴 바이트\t읽은 파일\t읽은 바이트\t첫 묶음\n'
for seed in 1 2; do
  node /lab/make-input.mjs 524288 64 $seed > /work/in
  for memory in 1M 2M 4M 8M 64M; do for ways in 2 16; do one /work/in $memory $ways 64B; done; done
  one /work/in 1M 64 64B
  node /lab/make-input.mjs 524288 20 $seed > /work/in
  one /work/in 1M 16 20B
  one /work/in 1M 16 20B-스레드2 2
  one /work/in 1M 16 20B-스레드8 8
done
