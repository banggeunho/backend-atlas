#!/bin/sh
# Redis에 묶인 jemalloc이 메모리를 떼어 주는 크기와, 자료형 몇 개의 실제 크기를 본다.
set -eu
name=node-ds-design-practice
trap 'docker rm -f "$name" >/dev/null 2>&1 || true' EXIT
docker run -d --rm --name "$name" --memory 512m --network none "$1" redis-server --save '' --appendonly no >/dev/null
sleep 2
cli() { docker exec -i "$name" timeout 60 redis-cli "$@"; }
cli INFO server | grep -E 'redis_version|arch_bits'
cli INFO memory | grep mem_allocator
cli MEMORY MALLOC-STATS | awk '/^bins:/ {on=1; next} /^large:/ {on=0} on {print $1}' | head -16 | tr '\n' ' '
echo
# 원소 2,000개짜리를 100개씩 만들며 늘어난 used_memory를 키 하나로 나눈다.
used() { cli INFO memory | tr -d '\r' | awk -F: '$1=="used_memory" {print $2}'; }
grow() {
  before=$(used)
  cli EVAL "for k=1,100 do for i=1,2000 do $2 end end" 0 >/dev/null
  echo "$1 $(( ($(used) - before) / 100 ))"
}
grow wide "redis.call('SADD','wide'..k,'12345678901'..string.format('%08d',k*10000+i))"
grow small "redis.call('SADD','small'..k,1000000+k*10000+i)"
grow rank "redis.call('ZADD','rank'..k,i,1000000+k*10000+i)"
grow many "redis.call('PFADD','many'..k,'customer-'..k..'-'..i)"
# 작은 요약은 키 표가 늘어난 몫에 묻히므로 키 하나의 크기를 묻는다
cli EVAL "for i=1,40 do redis.call('PFADD','few','customer-'..i) end" 0
echo "few $(cli MEMORY USAGE few)"
