#!/bin/sh
# 임시 공간과 메모리의 최댓값, 강제로 죽은 sort가 남기는 파일, 책의 명령이 치우는 범위를 본다.
set -u
export LC_ALL=C
trap 'rm -rf /work/* /data' EXIT
mkdir -p /work/tmp /data/tmp && cd /work
printf '메모리\t합치는 수\t입력\t임시 최고\t임시와 결과 최고\t실제 메모리\n'
for seed in 1 2; do
  node /lab/make-input.mjs 524288 64 $seed > in
  for set in '1M 2' '1M 16' '1M 64' '4M 16' '8M 16' '64M 16'; do node /lab/watch-sort.mjs $set in; rm -f out; done
done
echo '--- 도는 중: 임시 파일과 그 가운데 열어 둔 것'
mkfifo hold; sort -S 1M -T tmp -o out < hold & pid=$!
exec 9>hold; cat in >&9; sleep 1
ls tmp | wc -l; ls -l /proc/$pid/fd | grep -c '/work/tmp/'
echo '--- 강제로 죽인 뒤 남은 임시 파일'
kill -9 $pid; wait $pid; echo "rc=$?"; exec 9>&-; ls tmp | wc -l; rm -f tmp/*
echo '--- 책의 명령에서 sort만 죽을 때와 셸까지 죽을 때 남은 폴더'
sed 's/-S 1G/-S 1M/' /lab/compare.sh > small.sh
stop() {
  rm -f ads.tsv; mkfifo ads.tsv
  bash small.sh 2>/dev/null & shell=$!
  exec 9>ads.tsv; cat in >&9; sleep 1
  before=$(ls /data/tmp/*/ | wc -l); s=$(grep -lx sort /proc/[0-9]*/comm | cut -d/ -f3)
  [ "$1" = all ] && kill -9 $shell
  kill -9 $s; exec 9>&-; wait $shell; rc=$?
  echo "$1 rc=$rc 죽이기 전 파일 $before 남은 폴더 $(ls /data/tmp | wc -l) 남은 파일 $(ls /data/tmp/*/ 2>/dev/null | wc -l)"
}
stop sort; stop all
