"""저장 한 번에 디스크 쓰기가 얼마나 나가는지 센다. 컨테이너의 몫으로 잡힌 것과 디스크 전체를 나란히 본다."""
import os
import time

from evidence import disk_writes, whole_disk_writes
from journal import sync_folder, write_all

PATH = "/data/requests"
PAGE = b"x" * 4096
TIMES = 100


def writes():
    return [*disk_writes(), *whole_disk_writes("/data")]


def count(fd, action):
    before = writes()
    for _ in range(TIMES):
        action(fd)
    return [(b - a) / TIMES for a, b in zip(before, writes())]


def append_and(sync):
    def action(fd):
        write_all(fd, PAGE)
        sync(fd)
    return action


# 디스크 전체에는 다른 프로그램의 쓰기도 섞인다. 아무것도 하지 않는 동안을 함께 재어 견준다.
ACTIONS = {
    "4KiB 추가, fsync": append_and(os.fsync),
    "4KiB 추가, fdatasync": append_and(os.fdatasync),
    "바뀐 것 없이 fsync": os.fsync,
    "4KiB 추가, 저장 안 함": append_and(lambda fd: None),
    "아무것도 안 함": lambda fd: time.sleep(.01),
}


def main():
    print("한 번에 한 일", "컨테이너에 잡힌 요청", "잡힌 양", "디스크 전체의 쓰기", "쓴 양", sep="\t")
    fd = os.open(PATH, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | os.O_APPEND, 0o600)
    os.fsync(fd)
    sync_folder(PATH)
    for name, action in ACTIONS.items():
        mine, my_bytes, whole, whole_bytes = count(fd, action)
        print(name, f"{mine:.2f}번", f"{my_bytes / 1024:.1f}KiB", f"{whole:.2f}번", f"{whole_bytes / 1024:.1f}KiB", sep="\t")
    os.close(fd)
    os.unlink(PATH)


if __name__ == "__main__":
    main()
