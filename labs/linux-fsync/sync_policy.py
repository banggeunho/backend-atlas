"""fsync를 부르는 주기만 바꿔 처리량, 응답 시간, 잃을 수 있는 기록 수를 비교한다."""
import os
import statistics
import sys
import threading
import time

from journal import EverySecond, Journal, SlowDisk, answer_first, save_each, save_together, sync_folder

PATH = "/data/journal"
RECORD = b"x" * 511 + b"\n"
CLIENTS = 64
SECONDS = 5

POLICIES = {
    "한 건마다": (save_each, False),
    "모아서": (save_together, False),
    "1초마다": (answer_first, True),
    "커널에 맡김": (answer_first, False),
}


def read_extra(text):
    """더 기다릴 시간(ms). 음수면 쓰는 스레드가 죽어 원인을 알 수 없게 되므로 먼저 거절한다."""
    try:
        extra = float(text)
    except ValueError:
        extra = -1
    if not 0 <= extra <= 1000:
        raise SystemExit(f"EXTRA_SYNC_MS는 0~1000이어야 함: {text}")
    return extra


def run_clients(append, clients=CLIENTS, seconds=SECONDS):
    """늘 clients개가 답을 기다리게 한다. (응답 시간들, 마지막 답까지 걸린 시간)을 돌려준다."""
    began = time.perf_counter()
    deadline = began + seconds
    samples, errors = [[] for _ in range(clients)], []

    def work(mine):
        try:
            while (start := time.perf_counter()) < deadline:
                append(RECORD)
                mine.append((time.perf_counter() - start) * 1000)
        except (OSError, TimeoutError) as error:
            errors.append(error)

    threads = [threading.Thread(target=work, args=(mine,)) for mine in samples]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    elapsed = time.perf_counter() - began  # 마감 뒤에도 줄에 있던 요청은 끝까지 처리한다
    if errors:
        raise SystemExit(f"접수 실패 {len(errors)}개: {errors[0]}")
    return [value for mine in samples for value in mine], elapsed


def measure(save, every_second, extra_ms=0, sync=os.fsync, seconds=SECONDS):
    fd = os.open(PATH, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | os.O_APPEND, 0o600)
    try:
        sync_folder(PATH)
        disk = SlowDisk(extra_ms, sync)
        journal = Journal(fd, save, disk)
        timer = EverySecond(journal) if every_second else None
        latencies, elapsed = run_clients(journal.append, seconds=seconds)
        if timer:
            timer.close()
        journal.close()
        if journal.failure:
            raise SystemExit(f"저장 실패: {journal.failure}")
        if os.fstat(fd).st_size != len(latencies) * len(RECORD):
            raise SystemExit("답한 수와 파일의 기록 수가 다름")
        return latencies, elapsed, journal, disk
    finally:
        os.close(fd)
        os.unlink(PATH)


def average_ms(times):
    return f"{statistics.mean(times) * 1000:.1f}ms" if times else "-"


def show(name, latencies, elapsed, journal, disk):
    latencies.sort()
    at_risk = f"{journal.most_at_risk:,}건" if journal.syncs else "전부"
    print(
        name,
        f"{len(latencies) / elapsed:,.0f}건",
        f"{statistics.median(latencies):.1f}ms",
        f"{latencies[int(len(latencies) * .99)]:.1f}ms",
        f"{journal.syncs / elapsed:,.0f}번",
        average_ms([a + b for a, b in zip(disk.saving, disk.waiting)]),
        at_risk if journal.most_at_risk else "0건",
        sep="\t",
        flush=True,
    )
    if os.environ.get("DETAIL"):
        print(f"  fsync {average_ms(disk.saving)}, 더한 기다림 {average_ms(disk.waiting)}, 걸린 시간 {elapsed:.2f}초", flush=True)


def main(names):
    extra_ms = read_extra(os.environ.get("EXTRA_SYNC_MS", "0"))
    print("저장 방법", "초당 접수", "응답 중앙값", "응답 p99", "초당 fsync", "fsync 한 번", "답했지만 저장을 확인하지 못한 기록(최대)", sep="\t")
    for name in names:
        show(name, *measure(*POLICIES[name], extra_ms))


if __name__ == "__main__":
    if unknown := [name for name in sys.argv[1:] if name not in POLICIES]:
        raise SystemExit(f"모르는 방법 {unknown[0]}. 고를 수 있는 것: {', '.join(POLICIES)}")
    main(sys.argv[1:] or list(POLICIES))
