set -eu
# 나가는 패킷을 50ms 늦춰 먼 거리를 흉내 낸다. 왕복 시간이 약 50ms가 된다.
tc qdisc add dev eth0 root netem delay 50ms
sleep 1

FORMAT='%{num_connects} %{http_code} %{time_namelookup} %{time_connect} %{time_appconnect} %{time_starttransfer}\n'
RUNS=20

i=0
while [ $i -lt $RUNS ]; do
  curl -sk -o /dev/null -o /dev/null -w "$FORMAT" https://proxy/ https://proxy/
  i=$((i + 1))
done > /tmp/times

# 첫 요청은 새 연결, 두 번째 요청은 재사용이어야 하고 모두 200이어야 집계한다.
awk '$1 != NR % 2 || $2 != 200 { print "집계할 수 없는 요청: " $0; bad = 1 } END { exit bad }' /tmp/times

median() { sort -n | awk '{ v[NR] = $1 } END { printf "%.0f", (v[NR / 2] + v[NR / 2 + 1]) / 2 }'; }

# 재사용한 연결은 연결과 협상 시각이 0이므로 그 구간을 0으로 둔다.
report() {
  name=$1; connects=$2
  awk "\$1 == $connects" /tmp/times > /tmp/rows
  dns=$(awk '{ print $3 * 1000 }' /tmp/rows | median)
  tcp=$(awk '{ print ($4 > 0 ? $4 - $3 : 0) * 1000 }' /tmp/rows | median)
  tls=$(awk '{ print ($5 > 0 ? $5 - $4 : 0) * 1000 }' /tmp/rows | median)
  wait=$(awk '{ s = ($5 > 0 ? $5 : $3); print ($6 - s) * 1000 }' /tmp/rows | median)
  total=$(awk '{ print $6 * 1000 }' /tmp/rows | median)
  printf '%s\t%s\t%s\t%s\t%s\t%s\n' "$name" "$dns" "$tcp" "$tls" "$wait" "$total"
}

echo "$(curl --version | awk 'NR == 1 { print $1, $2 }'), 보내는 방향 지연 50ms, 서버 대기 30ms, ${RUNS}번의 중앙값(ms)"
printf '연결\tDNS 조회\tTCP 연결\tTLS 핸드셰이크\t연결 후 응답까지\t합계\n'
report '새 연결' 1
report '재사용' 0
