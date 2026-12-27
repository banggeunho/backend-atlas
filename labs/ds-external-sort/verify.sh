#!/bin/sh
# 본문의 명령을 작은 파일로 그대로 실행하고, 진단에 적은 오류 문구를 확인한다.
mkdir -p /data/tmp /tiny && cd /work
printf '14\ta\n08\tb\n19\tc\n03\td\n08\te\n' > ads.tsv
printf '19\tx\n03\ty\n12\tz\n08\tw\n' > ours.tsv
bash /lab/compare.sh; echo "명령 rc=$?"
echo "중복: $(cat dup.txt | tr '\n' ' ') 없음: $(cat missing.txt | tr '\n' ' ')"
echo '--- 중복이 많은 목록: 책의 설명과 명령이 같은 답을 내는가'
mkdir many && cd many
node -e "let s=7;const r=n=>(s=(s*48271)%2147483647)%n;const f=(n,m)=>Array.from({length:n},()=>String(r(m)).padStart(5,'0')+'\\tx').join('\\n')+'\\n';require('fs').writeFileSync('ads.tsv',f(20000,9000));require('fs').writeFileSync('ours.tsv',f(20000,9000))"
bash /lab/compare.sh; echo "명령 rc=$?"
node /lab/reconcile.mjs ads.ids ours.ids; cmp dup.txt dup.book && cmp missing.txt missing.book && echo "같음: 중복 $(wc -l < dup.txt) 없음 $(wc -l < missing.txt)"
cd ..
echo '--- 열 수 있는 파일 수'
for n in 256 258 259; do (ulimit -n $n; echo 1 | sort --batch-size=256 > /dev/null; echo "ulimit $n rc=$?"); done
echo '--- 바이트 순서'; printf '10\n9\nB\na\n' | LC_ALL=C sort | tr '\n' ' '; echo; printf '10\n9\n' | sort -n | tr '\n' ' '; echo
echo '--- 정렬 확인'; printf '3\n1\n2\n' > bad; LC_ALL=C sort -c bad; echo "rc=$?"
echo '--- 정렬 안 된 comm'; LC_ALL=C comm -13 ours.ids bad; echo "rc=$?"
echo '--- 임시 공간 부족'; node /lab/make-input.mjs 200000 64 1 > in; sort -S 1M -T /tiny in -o out; echo "rc=$?"
echo '--- 넓은 임시 공간'; mkdir t; sort -S 1M -T /work/t in -o out; echo "rc=$?"
echo "--- 도는 중의 임시 파일"; mkfifo hold; sort -S 1M -T /work/t -o out < hold & exec 9>hold; cat in >&9; sleep 1; ls t | wc -l; ls t | head -2; exec 9>&-
wait; rm -rf /work/*
