"""캐시에 없는 파일의 1,000곳을 read와 mmap으로 읽고, major fault가 어느 쪽에 남는지 본다."""
import mmap
import os
import random

from datafile import forget, prepare
from evidence import difference, snapshot

COUNT = 1000


def with_read(fd, offsets):
    for offset in offsets:
        os.pread(fd, 1, offset)


def with_mmap(fd, offsets):
    with mmap.mmap(fd, 0, prot=mmap.PROT_READ) as mapped:
        mapped.madvise(mmap.MADV_RANDOM)  # 앞뒤를 미리 읽지 않게 해서 횟수를 비교한다
        for offset in offsets:
            mapped[offset]


def main():
    fd = os.open(prepare(), os.O_RDONLY)
    pages = os.fstat(fd).st_size // mmap.PAGESIZE
    offsets = [page * mmap.PAGESIZE for page in random.Random(7).sample(range(pages), COUNT)]
    print("방법", "디스크 요청", "major fault", sep="\t")
    for name, read in (("read", with_read), ("mmap", with_mmap)):
        forget(fd)
        before = snapshot()
        read(fd, offsets)
        used = difference(before, snapshot())
        print(name, f"{used['reads']:,}번", f"{used['major_faults']:,}번", sep="\t")
    os.close(fd)


if __name__ == "__main__":
    main()
