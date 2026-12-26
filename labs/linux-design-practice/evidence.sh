: "${PID:?주문 서버의 PID를 넣으세요}"
[ -d "/proc/$PID" ] \
  || { echo "PID $PID 없음" >&2; exit 1; }
CG=/sys/fs/cgroup
save() {
  date
  tail -n +1 $CG/*.stat
  tail -n +1 $CG/*.pressure    # PSI
  tail -n +1 $CG/memory.[ce]*
  ss -ltn    # 연결 대기열
  ss -tan    # 연결마다의 상태
  cat /proc/net/tcp /proc/net/tcp6
  cat /proc/net/netstat    # 넘친 횟수
  echo "fd=$(ls "/proc/$PID/fd" | wc -l)"
  for t in "/proc/$PID"/task/*; do
    echo "TID=${t##*/}"
    grep '^State:' "$t/status"
    echo "wchan=$(cat "$t/wchan")"
    cat "$t/stat"    # 쓴 CPU 시간
  done
}
{ save; sleep 10; save; } \
  > "/evidence/$(date +%s).txt" 2>&1
