"""파일을 읽을 때와 프로그램이 메모리를 쓸 때, 컨테이너의 사용량이 어떻게 달라지는지 본다."""
import os

from datafile import forget, prepare
from evidence import MIB, memory_use, undisturbed
from thrash import fill


def show(name, used):
    print(name, *(f"{used[key] / MIB:.0f}MiB" for key in ("current", "anon", "file_cache")), sep="\t")


def observe(fd):
    forget(fd)
    start = memory_use()
    for offset in range(0, os.fstat(fd).st_size, MIB):
        os.pread(fd, MIB, offset)
    after_read = memory_use()
    with fill(256):
        return start, after_read, memory_use()


def main():
    fd = os.open(prepare(), os.O_RDONLY)
    print("시점", "사용량", "anon", "파일 캐시", sep="\t")
    for name, used in zip(("시작", "파일 320MiB 읽음", "프로그램이 256MiB 씀"), undisturbed(lambda: observe(fd))):
        show(name, used)
    os.close(fd)


if __name__ == "__main__":
    main()
