# "나노초 start|die" 줄에서 끝난 뒤 다시 시작하기까지의 시간을 낸다. want번이 아니면 실패한다.
$2 == "die" { died = $1 }
$2 == "start" && died { printf "다시 시작 %d\t%.2f초 뒤\n", ++n, ($1 - died) / 1e9 }
END { if (n != want) { print "다시 시작한 기록이 " n + 0 "번뿐임" > "/dev/stderr"; exit 1 } }
