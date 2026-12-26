# 컨테이너 한도와 서버 메모리보다 큰 주소를 잡아 본다. 쓰지 않으므로 메모리는 들지 않는다.
import mmap
import os

from procs import kib

GIB = 1 << 30


def read(path):
    with open(path) as f:
        return f.read().strip()


def reserve(size):
    return mmap.mmap(-1, size, flags=mmap.MAP_PRIVATE | mmap.MAP_ANONYMOUS)


if __name__ == "__main__":
    print("overcommit_memory", read("/proc/sys/vm/overcommit_memory"), sep="\t")
    print("컨테이너 한도", f"{int(read('/sys/fs/cgroup/memory.max')) >> 20}MiB", sep="\t")
    print("서버 메모리", f"{int(read('/proc/meminfo').split()[1]) / (1 << 20):.1f}GiB", sep="\t")
    before = kib("self", "Rss")
    areas = []
    for gib in (4, 64):
        try:
            areas.append(reserve(gib * GIB))
            print(f"{gib}GiB 잡기", "성공", sep="\t")
        except OSError as error:
            print(f"{gib}GiB 잡기", os.strerror(error.errno), sep="\t")
    print("늘어난 RSS", f"{(kib('self', 'Rss') - before) / 1024:.1f}MiB", sep="\t")
