#!/bin/sh
# 사용: gzip -dc logs/*.gz | sh miss.sh  (예시: sh miss.sh < sample.log)
# 탭 구분 로그: 8열 경로, 12열 쿼리 문자열, 14열 캐시 결과. 먼저 #Fields 줄에서 열 순서를 확인한다.
awk -F'\t' '
$14 == "Miss" {
  total[$8]++
  if ($12 != "-" && !seen[$8, $12]++)
    kinds[$8]++
}
END {
  for (p in total)
    print total[p], kinds[p] + 0, p
}' | sort -rn | head
