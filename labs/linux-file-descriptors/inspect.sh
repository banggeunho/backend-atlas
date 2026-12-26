# PID 1이 연 번호를 센다. 대상 컨테이너 안에서 실행한다.
fds=/proc/1/fd
count() { ls -l $fds | grep -c "$1"; }
echo "$(ls $fds | wc -l)개	$(count 'socket:')개	$(count '(deleted)')개	$(df -m /reports | awk 'NR == 2 { print $3 }')MiB	$(du -sm /reports | cut -f1)MiB"
