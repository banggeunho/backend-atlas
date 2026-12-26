"""커널에 남은 값으로 dirty 페이지의 양과 디스크에 보낸 요청 수를 센다."""
import ctypes
import mmap
import os
from pathlib import Path

CACHESTAT = 451  # cachestat 시스템 콜(리눅스 6.5부터). 파일 하나의 페이지 캐시 상태를 센다.


class Range(ctypes.Structure):
    _fields_ = [("offset", ctypes.c_uint64), ("length", ctypes.c_uint64)]


class CacheStat(ctypes.Structure):
    _fields_ = [(name, ctypes.c_uint64) for name in ("cache", "dirty", "writeback", "evicted", "recently_evicted")]


libc = ctypes.CDLL(None, use_errno=True)


def dirty_bytes(fd):
    """이 파일의 dirty 페이지와 디스크에 쓰는 중인 페이지의 양. 0이어도 디스크의 캐시까지 비웠다는 뜻은 아니다."""
    stat = CacheStat()
    if libc.syscall(CACHESTAT, fd, ctypes.byref(Range(0, 0)), ctypes.byref(stat), 0) != 0:
        code = ctypes.get_errno()
        raise OSError(code, f"cachestat 실패: {os.strerror(code)}")
    return (stat.dirty + stat.writeback) * mmap.PAGESIZE


def parse_writes(text):
    """io.stat에서 (쓰기 요청 수, 쓴 바이트)를 디스크 전부에 대해 더한다."""
    pairs = [pair.split("=") for line in text.splitlines() for pair in line.split()[1:]]
    total = lambda wanted: sum(int(value) for name, value in pairs if name == wanted)
    return total("wios"), total("wbytes")


def disk_writes():
    """이 컨테이너의 몫으로 잡힌 (쓰기 요청 수, 쓴 바이트)."""
    return parse_writes(Path("/sys/fs/cgroup/io.stat").read_text())


def device_of(folder, mountinfo):
    """폴더가 있는 디스크의 이름. '/dev/vdb1'이면 'vdb1'."""
    for line in mountinfo.splitlines():
        mount, source = line.split(" - ")
        if mount.split()[4] == folder:
            return source.split()[1].removeprefix("/dev/")
    raise SystemExit(f"{folder}가 어느 디스크에 있는지 찾지 못함")


def parse_disk(text, name):
    """/proc/diskstats에서 디스크 전체의 (쓰기 요청 수, 쓴 바이트). 이 파일의 섹터는 늘 512바이트다."""
    for fields in map(str.split, text.splitlines()):
        if fields[2] == name:
            return int(fields[7]), int(fields[9]) * 512
    raise SystemExit(f"/proc/diskstats에 {name}이 없음")


def whole_disk_writes(folder):
    device = device_of(folder, Path("/proc/self/mountinfo").read_text())
    return parse_disk(Path("/proc/diskstats").read_text(), device)
