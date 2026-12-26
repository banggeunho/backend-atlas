# 번호가 무엇을 가리키는지 종류별로 센다. 컨테이너 안에서 실행한다.
P=${1:-1}
ls /proc/$P/fd | wc -l
grep 'open files' /proc/$P/limits
ls -l /proc/$P/fd | sed -n 's/.* -> //p' |
  sed -E 's/[0-9a-f-]{36}/*/; s/\[[0-9]+\]//' |
  sort | uniq -c | sort -rn
