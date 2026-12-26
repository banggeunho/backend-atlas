# 파일 100MiB를 주소에 이은 뒤 읽는다. RSS에서 파일이 차지하는 부분을 본다.
import mmap
import os
import tempfile

from procs import MIB, kib

SIZE = 100 * MIB


def report(name):
    anon, file = (kib("self", n, "status") // 1024 for n in ("RssAnon", "RssFile"))
    print(name, f"{anon}MiB", f"{file}MiB", sep="\t")


if __name__ == "__main__":
    with tempfile.NamedTemporaryFile(dir="/data") as f:
        for _ in range(SIZE // MIB):
            f.write(os.urandom(MIB))
        f.flush()
        print("한 일", "RssAnon", "RssFile", sep="\t")
        report("시작")
        with mmap.mmap(f.fileno(), SIZE, prot=mmap.PROT_READ) as area:
            report("파일을 주소에 이음")
            sum(area[at] for at in range(0, SIZE, mmap.PAGESIZE))
            report("모두 읽음")
