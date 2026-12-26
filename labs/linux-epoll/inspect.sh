# PID 1의 스레드 수, 컨테이너가 쓴 CPU 시간(us), 프로세스의 익명 메모리(KiB),
# 그리고 이 컴퓨터 전체의 커널 스택, 페이지 테이블, slab(KiB).
# 서버와 PID 네임스페이스를 함께 쓰는 옆 컨테이너에서 실행한다. 서버의 cgroup은 /proc/1/root로 읽는다.
set -eu
awk '/^Threads/ { printf "%s ", $2 }' /proc/1/status
awk '/^usage_usec/ { printf "%s ", $2 }' /proc/1/root/sys/fs/cgroup/cpu.stat
awk '/^RssAnon/ { printf "%s ", $2 }' /proc/1/status
awk '/^KernelStack:/ { s = $2 } /^PageTables:/ { p = $2 } /^Slab:/ { b = $2 } END { print s, p, b }' /proc/meminfo
