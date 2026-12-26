"""결과 캐시를 늘려 가며, 같은 요청의 처리량과 커널에 남는 증거를 비교한다."""
import hashlib
import mmap
import os
import random
import statistics
import sys
import time
from concurrent.futures import ThreadPoolExecutor

from datafile import forget, prepare
from evidence import MIB, difference, memory_use, snapshot, undisturbed

BLOCK = 64 * 1024
BLOCKS_PER_REQUEST = int(os.environ.get("BLOCKS", "16"))
THREADS = int(os.environ.get("THREADS", "8"))
READAHEAD = os.environ.get("READAHEAD", "on") != "off"
WARM_SECONDS = 6
MEASURE_SECONDS = 10
COLUMNS = (
    "결과 캐시", "파일 캐시", "초당 처리", "응답 중앙값", "평균", "p99", "프로그램 CPU", "커널 CPU",
    "초당 디스크 읽기", "초당 다시 읽음", "스로틀링",
)


def fill(size_mib):
    """결과 캐시를 대신해 자리만 차지하는 메모리. 페이지마다 써야 실제 메모리가 붙는다."""
    memory = mmap.mmap(-1, size_mib * MIB, flags=mmap.MAP_PRIVATE | mmap.MAP_ANONYMOUS)
    for _ in range(size_mib):
        memory.write(b"x" * MIB)
    return memory


def handle_request(fd, blocks, rng):
    digest = hashlib.sha256()
    for _ in range(BLOCKS_PER_REQUEST):
        digest.update(os.pread(fd, BLOCK, rng.randrange(blocks) * BLOCK))
    return digest.digest()


def run_load(fd, seconds):
    """스레드마다 앞 요청이 끝나면 바로 다음 요청을 보낸다. 하나라도 실패하면 그 오류로 끝난다."""
    blocks = os.fstat(fd).st_size // BLOCK
    deadline = time.perf_counter() + seconds

    def work(number):
        rng = random.Random(time.time_ns() + number)
        samples = []
        while (start := time.perf_counter()) < deadline:
            handle_request(fd, blocks, rng)
            samples.append((time.perf_counter() - start) * 1000)
        return samples

    with ThreadPoolExecutor(THREADS) as pool:
        parts = list(pool.map(work, range(THREADS)))
    return [value for part in parts for value in part]


def measure(fd, result_cache_mib):
    forget(fd)  # 앞 실행이 남긴 캐시로 빨라지지 않게 한다
    memory = fill(result_cache_mib)
    for offset in range(0, os.fstat(fd).st_size, MIB):
        os.pread(fd, MIB, offset)
    run_load(fd, WARM_SECONDS)
    before = snapshot()
    latencies = run_load(fd, MEASURE_SECONDS)
    used = difference(before, snapshot())
    cache = memory_use()["file_cache"]
    memory.close()
    return latencies, used, cache


def show(result_cache_mib, latencies, used, cache):
    per_second = lambda value: value / MEASURE_SECONDS
    print(
        f"{result_cache_mib}MiB",
        f"{cache / MIB:.0f}MiB",
        f"{per_second(len(latencies)):,.0f}건",
        f"{statistics.median(latencies):.1f}ms",
        f"{statistics.mean(latencies):.1f}ms",
        f"{statistics.quantiles(latencies, n=100)[98]:.0f}ms",
        f"{per_second(used['program_cpu_s']) * 100:.0f}%",
        f"{per_second(used['kernel_cpu_s']) * 100:.0f}%",
        f"{per_second(used['read_bytes']) / MIB:.0f}MiB",
        f"{per_second(used['refault_bytes']) / MIB:.0f}MiB",
        f"{used['throttled_periods'] / used['cpu_periods'] * 100:.0f}%",
        sep="\t",
        flush=True,
    )


def main(sizes):
    fd = os.open(prepare(), os.O_RDONLY)
    if not READAHEAD:
        os.posix_fadvise(fd, 0, 0, os.POSIX_FADV_RANDOM)
    print(*COLUMNS, sep="\t")
    for size in sizes:
        show(size, *undisturbed(lambda: measure(fd, size)))
    os.close(fd)


if __name__ == "__main__":
    if not all(size.isdecimal() and 0 < int(size) <= 470 for size in sys.argv[1:]):
        raise SystemExit("사용법: python3 thrash.py [결과 캐시(MiB, 1~470) ...]")
    main([int(size) for size in sys.argv[1:]] or [64, 160, 192, 256, 384])
