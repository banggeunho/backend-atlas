"""같은 파일을 두 번 읽고, 차례로 읽을 때와 흩어진 곳을 읽을 때를 비교한다."""
import os
import random
import time

from datafile import forget, prepare
from evidence import MIB, difference, snapshot, undisturbed

BLOCK = 4096
COUNT = 8192  # 4KiB씩 32MiB


def timed_read(fd, offsets):
    before, start = snapshot(), time.perf_counter()
    for offset in offsets:
        os.pread(fd, BLOCK, offset)
    seconds = time.perf_counter() - start
    return seconds * 1000, difference(before, snapshot())


def read_twice(fd, offsets):
    forget(fd)
    return timed_read(fd, offsets), timed_read(fd, offsets)


def show(name, state, result):
    ms, used = result
    print(name, state, f"{ms:.0f}ms", f"{used['read_bytes'] / MIB:.0f}MiB", f"{used['reads']:,}번", sep="\t")


def main():
    fd = os.open(prepare(), os.O_RDONLY)
    blocks = os.fstat(fd).st_size // BLOCK
    orders = {
        "차례로": [number * BLOCK for number in range(COUNT)],
        "흩어진 곳": [number * BLOCK for number in random.Random(7).sample(range(blocks), COUNT)],
    }
    print("읽는 순서", "몇 번째", "걸린 시간", "디스크에서 읽음", "디스크 요청", sep="\t")
    for name, offsets in orders.items():
        first, second = undisturbed(lambda: read_twice(fd, offsets))
        show(name, "처음", first)
        show(name, "두 번째", second)
    os.close(fd)


if __name__ == "__main__":
    main()
