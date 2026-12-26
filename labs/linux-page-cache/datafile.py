"""실습 파일을 만들고, 이 파일의 페이지 캐시만 비운다."""
import os
from pathlib import Path

from evidence import MIB

PATH = Path("/data/index.bin")
SIZE_MIB = 320


def prepare(path=PATH, size_mib=SIZE_MIB):
    if path.exists() and path.stat().st_size == size_mib * MIB:
        return path
    # 압축되지 않게 임의의 내용을 쓰고, 디스크에 저장해야 캐시를 비울 수 있다.
    with open(path, "wb") as file:
        for _ in range(size_mib):
            file.write(os.urandom(MIB))
        file.flush()
        os.fsync(file.fileno())
    return path


def forget(fd):
    """서버 전체가 아니라 이 파일의 캐시만 버린다."""
    os.posix_fadvise(fd, 0, 0, os.POSIX_FADV_DONTNEED)
