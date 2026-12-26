# 표 200MiB를 읽어 둔 부모가 워커 4개를 fork한다. 같은 메모리를 RSS, PSS, 컨테이너가 어떻게 세는지 본다.
import mmap
import os
import select
import signal
import time
from collections import namedtuple

from procs import MIB, cgroup_stat, kib

TABLE = 200 * MIB
WORKERS = 4
CHANGED = 50 * MIB
REPLY_SECONDS = 20


Worker = namedtuple("Worker", "pid order reply")


def write_pages(area, size):
    for at in range(0, size, mmap.PAGESIZE):
        area[at] = 2


def change_table(table, order, reply):
    if not os.read(order, 1):
        return
    write_pages(table, CHANGED)
    os.write(reply, b"1")
    os.read(order, 1)


def wait_steady(name):
    # memory.stat은 조금 늦게 바뀌므로 값이 멈출 때까지 기다린다.
    before = -1
    for _ in range(50):
        now = cgroup_stat(name)
        if now == before:
            return now
        before = now
        time.sleep(0.2)
    raise TimeoutError(f"{name}이 계속 바뀜")


def report(name, pids):
    rss = sum(kib(p, "Rss") for p in pids) // 1024
    pss = sum(kib(p, "Pss") for p in pids) // 1024
    print(name, f"{rss:,}MiB", f"{pss:,}MiB", f"{wait_steady('anon') // MIB}MiB", sep="\t", flush=True)


def close_all(*ends):
    for end in ends:
        os.close(end)


def run_worker(table, order, reply, unused, work):
    try:
        close_all(*unused)
        work(table, order, reply)
        os._exit(0)
    finally:
        os._exit(1)


def start_worker(table, earlier=(), work=change_table):
    # 파이프를 워커마다 따로 두어야 남의 명령을 가져가지 않고, 하나만 죽어도 부모가 안다.
    (order, order_parent), (reply_parent, reply) = os.pipe(), os.pipe()
    pid = os.fork()
    if not pid:
        inherited = [end for w in earlier for end in (w.order, w.reply)]
        run_worker(table, order, reply, [order_parent, reply_parent, *inherited], work)
    close_all(order, reply)
    return Worker(pid, order_parent, reply_parent)


def send_order(worker):
    try:
        os.write(worker.order, b"1")
    except BrokenPipeError as error:
        raise RuntimeError(f"워커 {worker.pid}가 명령을 받기 전에 끝남") from error


def wait_reply(worker, seconds=REPLY_SECONDS):
    ready, _, _ = select.select([worker.reply], [], [], seconds)
    if not ready:
        raise TimeoutError(f"워커 {worker.pid}가 {seconds}초 안에 답하지 않음")
    if not os.read(worker.reply, 1):
        raise RuntimeError(f"워커 {worker.pid}가 답하지 않고 끝남")


def ask_all(workers, seconds=REPLY_SECONDS):
    for worker in workers:
        send_order(worker)
    for worker in workers:
        wait_reply(worker, seconds)


def finish(workers):
    # 명령을 보내는 쪽을 닫으면 기다리던 워커가 끝난다.
    for worker in workers:
        close_all(worker.order, worker.reply)
    return [os.waitstatus_to_exitcode(os.waitpid(w.pid, 0)[1]) for w in workers]


def kill_all(workers):
    for worker in workers:
        os.kill(worker.pid, signal.SIGKILL)
    finish(workers)


def share(workers):
    everyone = [os.getpid(), *(w.pid for w in workers)]
    report("워커 4개 fork", everyone)
    ask_all(workers)
    report("워커마다 50MiB 고침", everyone)


def main():
    table = mmap.mmap(-1, TABLE, flags=mmap.MAP_PRIVATE | mmap.MAP_ANONYMOUS)
    write_pages(table, TABLE)
    print("시점", "RSS 합", "PSS 합", "컨테이너의 anon", sep="\t")
    report("fork 전", [os.getpid()])
    workers = []
    try:
        for _ in range(WORKERS):
            workers.append(start_worker(table, workers))
        share(workers)
    except BaseException:
        kill_all(workers)
        raise
    codes = finish(workers)
    if any(codes):
        raise RuntimeError(f"워커의 종료 코드 {codes}")
    report("워커가 끝남", [os.getpid()])


if __name__ == "__main__":
    main()
