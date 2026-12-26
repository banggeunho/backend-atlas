"""fsync를 부르지 않은 기록이 언제 디스크로 가는지 지켜본다."""
import os
import time

from evidence import dirty_bytes
from journal import write_all

PATH = "/data/dirty"
LIMIT_SECONDS = 90


def seconds_until_clean(fd, clock=time.monotonic, sleep=time.sleep, dirty=dirty_bytes):
    start = clock()
    while dirty(fd):
        if clock() - start > LIMIT_SECONDS:
            raise SystemExit(f"{LIMIT_SECONDS}초가 지나도 디스크에 쓰지 않음")
        sleep(.2)
    return clock() - start


def main():
    fd = os.open(PATH, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    write_all(fd, b"x" * 512 * 1000)
    left = dirty_bytes(fd)
    if not left:
        raise SystemExit("dirty 페이지가 없음. 디스크에 저장하는 파일 시스템이 아니거나 이미 저장됨")
    print(f"쓴 직후의 dirty 페이지\t{left // 1024}KiB")
    print(f"dirty 페이지가 없어질 때까지\t{seconds_until_clean(fd):.0f}초")
    os.close(fd)
    os.unlink(PATH)


if __name__ == "__main__":
    main()
