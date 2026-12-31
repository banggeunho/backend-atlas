#!/bin/sh
# 원고에 적은 사실을 확인한다: 진단 보고서가 담는 것, 루프가 막혔을 때의 신호, 스레드 이름.
set -eu
cd /tmp
cat > app.mjs <<'J'
setTimeout(() => { const until = Date.now() + 3_000; while (Date.now() < until); console.log('계산 끝', Date.now()); }, 1_000);
setInterval(() => {}, 1_000);
J
report() { # 옵션
  rm -f report.*.json
  DB_PASSWORD=secret-1 node --report-on-signal $1 app.mjs & pid=$!
  sleep 2; echo "신호 $(date +%s)"; kill -USR2 $pid; sleep 1
  echo "막힌 동안 파일 $(ls | grep -c '^report' || true)개"; sleep 2
  file=$(ls report.*.json); echo "뒤에 파일 1개, 환경 변수의 비밀번호 $(grep -c secret-1 "$file" || true)줄"
  node -e "const r=JSON.parse(require('fs').readFileSync(process.argv[1]));console.log(Object.keys(r).join(' '));console.log(Object.keys(r.javascriptHeap).slice(0,8).join(' '));console.log(r.header.trigger)" "$file"
  kill $pid; wait $pid 2>/dev/null || true
}
report ''
report '--report-exclude-env'
node -e "require('crypto').pbkdf2('a','b',9e6,64,'sha512',()=>{});setTimeout(()=>{const fs=require('fs');for(const t of fs.readdirSync('/proc/self/task'))console.log(t,fs.readFileSync('/proc/self/task/'+t+'/comm','utf8').trim());process.exit()},300)"
