# 같은 페이지에 처음 쓸 때와 다시 쓸 때의 시간을 비교한다.
import mmap
import resource
import statistics
import time

SIZE = 256 << 20
PAGES = SIZE // mmap.PAGESIZE
RUNS = 9


def minor_faults():
    return resource.getrusage(resource.RUSAGE_SELF).ru_minflt


def write_all(area):
    started = time.perf_counter_ns()
    for at in range(0, SIZE, mmap.PAGESIZE):
        area[at] = 1
    return (time.perf_counter_ns() - started) / PAGES


def once(one_page_at_a_time):
    with mmap.mmap(-1, SIZE, flags=mmap.MAP_PRIVATE | mmap.MAP_ANONYMOUS) as area:
        if one_page_at_a_time:
            area.madvise(mmap.MADV_NOHUGEPAGE)
        before = minor_faults()
        first = write_all(area)
        return first, write_all(area), minor_faults() - before


def loop_only():
    # 메모리에 쓰지 않는 같은 횟수의 반복. PC가 바쁘면 이 값부터 커진다.
    cell = bytearray(1)
    started = time.perf_counter_ns()
    for _ in range(0, SIZE, mmap.PAGESIZE):
        cell[0] = 1
    return (time.perf_counter_ns() - started) / PAGES


def report(name, one_page_at_a_time):
    runs = [once(one_page_at_a_time) for _ in range(RUNS)]
    first, again, faults = (statistics.median(r) for r in zip(*runs))
    print(name, f"{first:.0f}ns", f"{again:.0f}ns", f"{faults:,.0f}번", sep="\t", flush=True)


if __name__ == "__main__":
    print("기준(반복문만)", f"{statistics.median(loop_only() for _ in range(RUNS)):.1f}ns", sep="\t")
    print("한 번에 잇는 크기", "처음 쓰기", "다시 쓰기", "폴트", sep="\t")
    report("커널 설정대로", False)
    report("4KiB씩", True)
