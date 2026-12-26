"""디스크를 직접 읽어 초당 요청 수, 처리량, 요청 하나가 기다린 시간을 잰다. 사용: limits.py <KiB> <동시 요청 수> <건 IOPS 한도> <건 처리량 한도 MiB>"""
import mmap
import os
import random
import sys
import threading
import time
from pathlib import Path

DATA = "/data/limits.bin"
SIZE = 256 * 1024 * 1024
WARMUP = 1.0  # 한도가 고르게 걸릴 때까지는 세지 않는다
SECONDS = 4.0


def prepare(path, size):
    if os.path.exists(path) and os.path.getsize(path) == size:
        return
    with open(path, "wb") as file:
        for _ in range(size // (1024 * 1024)):
            file.write(os.urandom(1024 * 1024))
        file.flush()
        os.fsync(file.fileno())


def parse_reads(text):
    """io.stat에서 (읽기 요청 수, 읽은 바이트)를 디스크 전부에 대해 더한다."""
    pairs = [pair.split("=") for line in text.splitlines() for pair in line.split()[1:]]
    total = lambda wanted: sum(int(value) for name, value in pairs if name == wanted)
    return total("rios"), total("rbytes")


def disk_reads():
    return parse_reads(Path("/sys/fs/cgroup/io.stat").read_text())


class Reader(threading.Thread):
    """페이지 캐시를 거치지 않고(O_DIRECT) 흩어진 곳을 읽는다."""

    def __init__(self, path, block, stop):
        super().__init__(daemon=True)
        self.path, self.block, self.stop = path, block, stop
        self.waits, self.error = [], None

    def run(self):
        try:
            self.read_until_stopped()
        except Exception as error:
            self.error = error

    def read_until_stopped(self):
        fd = os.open(self.path, os.O_RDONLY | os.O_DIRECT)
        buffer = mmap.mmap(-1, self.block)  # O_DIRECT는 주소가 맞춰진 버퍼만 받는다
        blocks = SIZE // self.block
        try:
            while not self.stop.is_set():
                self.read_once(fd, buffer, random.randrange(blocks) * self.block)
        finally:
            os.close(fd)

    def read_once(self, fd, buffer, offset):
        started = time.monotonic()
        if os.preadv(fd, [buffer], offset) != self.block:
            raise RuntimeError("읽은 양이 모자람")
        self.waits.append((time.monotonic(), time.monotonic() - started))


def measure(block, threads):
    stop = threading.Event()
    readers = [Reader(DATA, block, stop) for _ in range(threads)]
    for reader in readers:
        reader.start()
    time.sleep(WARMUP)
    begin, before = time.monotonic(), disk_reads()
    time.sleep(SECONDS)
    end, after = time.monotonic(), disk_reads()
    stop.set()
    for reader in readers:
        reader.join(10)
    if any(reader.is_alive() for reader in readers):
        raise SystemExit("읽기가 10초 안에 끝나지 않음")
    if errors := [reader.error for reader in readers if reader.error]:
        raise errors[0]
    waits = [wait for reader in readers for at, wait in reader.waits if begin <= at < end]
    return summarize(waits, end - begin, block, tuple(b - a for a, b in zip(before, after)))


def summarize(waits, seconds, block, counted):
    """프로그램이 센 요청과 커널이 센 요청이 다르면 재려던 것을 재지 못한 것이다."""
    if not waits:
        raise SystemExit("끝난 읽기가 없음")
    requests, read_bytes = counted
    if abs(requests - len(waits)) > len(waits) * 0.1 or abs(read_bytes - len(waits) * block) > len(waits) * block * 0.1:
        raise SystemExit(f"프로그램은 {len(waits)}번 읽었는데 커널은 {requests}번, {read_bytes}바이트로 셈")
    return len(waits) / seconds, read_bytes / seconds / 1024 / 1024, sum(waits) / len(waits) * 1000


def check(kib, threads):
    if not (4 <= kib <= 1024 and kib % 4 == 0):
        raise SystemExit("요청 크기는 4~1024KiB이고 4의 배수여야 함")
    if not 1 <= threads <= 64:
        raise SystemExit("동시 요청은 1~64개여야 함")


def check_limits(iops, mib, most_iops, most_mib):
    """DISK를 잘못 주면 한도가 다른 디스크에 걸려, 한도 없이 잰 값이 결과로 나온다."""
    if iops > most_iops * 1.1 or mib > most_mib * 1.1:
        raise SystemExit(f"한도가 걸리지 않음: {iops:,.0f}번, {mib:.0f}MiB")


def main(kib, threads, most_iops, most_mib):
    check(kib, threads)
    prepare(DATA, SIZE)
    iops, mib, wait = measure(kib * 1024, threads)
    check_limits(iops, mib, most_iops, most_mib)
    print(f"{kib}KiB\t{threads}개\t{iops:,.0f}번\t{mib:.0f}MiB\t{wait:.1f}ms")


if __name__ == "__main__":
    if len(sys.argv) != 5:
        raise SystemExit(__doc__)
    main(*map(int, sys.argv[1:]))
