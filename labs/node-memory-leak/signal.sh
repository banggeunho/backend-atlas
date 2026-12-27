#!/bin/sh
# 신호로 스냅샷을 뜨고 --diagnostic-dir에 남는지 본다. 이어서 표본으로 재는 힙 프로파일도 확인한다.
set -eu
mkdir -p /tmp/diag
node --heapsnapshot-signal=SIGUSR2 --diagnostic-dir=/tmp/diag -e 'require("http").createServer((q,s)=>s.end("ok")).listen(8080)' &
pid=$!
sleep 1; kill -USR2 $pid; sleep 2
echo "신호 뒤: $(ls /tmp/diag) / 살아 있음: $(kill -0 $pid && echo 예)"
ls -l /tmp/diag | tail -1
kill $pid; wait $pid || true
cat > /tmp/prof.mjs <<'J'
import v8 from 'node:v8';
const kept = [];
function keepItem() { kept.push({ a: 'x'.repeat(50) + kept.length, b: new Array(50).fill(1.5) }); }
function dropItem() { return new Array(50).fill(2.5).length; }
const handle = v8.startHeapProfile();
for (let i = 0; i < 50000; i++) { keepItem(); dropItem(); }
globalThis.gc();
const { head } = JSON.parse(handle.stop());
const sums = {};
const visit = (n) => { sums[n.callFrame.functionName] = (sums[n.callFrame.functionName] ?? 0) + n.selfSize; n.children.forEach(visit); };
visit(head);
console.log(Object.entries(sums).sort((a, b) => b[1] - a[1]).slice(0, 4));
J
node --expose-gc /tmp/prof.mjs
