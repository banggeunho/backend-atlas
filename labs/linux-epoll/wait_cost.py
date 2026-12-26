"""등록한 소켓 수와 준비된 소켓 수에 따라, 한 번 기다리는 데 드는 CPU 시간을 잰다."""
import select
import socket
import statistics
import time

ROUNDS = 2_000
REPEATS = 5


def cost_us(wait, expected):
    # 준비된 소켓이 있어 바로 돌아오므로 잠든 시간은 섞이지 않는다.
    samples = []
    for _ in range(REPEATS):
        start = time.thread_time_ns()
        for _ in range(ROUNDS):
            ready = wait()
        samples.append((time.thread_time_ns() - start) / ROUNDS / 1_000)
    if len(ready) != expected:
        raise RuntimeError(f"준비된 소켓이 {expected}개가 아님: {len(ready)}")
    return statistics.median(samples)


def measure(count, ready):
    pairs = [socket.socketpair() for _ in range(count)]
    poll, epoll = select.poll(), select.epoll()
    for reader, _ in pairs:
        poll.register(reader, select.POLLIN)
        epoll.register(reader, select.EPOLLIN)
    for _, writer in pairs[-ready:]:
        writer.send(b"x")
    # epoll은 한 번에 받을 개수를 정해야 한다. 정하지 않으면 1,023개까지만 돌려준다.
    row = [cost_us(lambda: poll.poll(1), ready), cost_us(lambda: epoll.poll(1, count), ready)]
    epoll.close()
    for pair in pairs:
        for end in pair:
            end.close()
    return row


if __name__ == "__main__":
    print("소켓 수", "준비된 수", "poll", "epoll", sep="\t")
    for count, ready in ((10, 1), (100, 1), (1_000, 1), (10_000, 1), (1_000, 1_000), (10_000, 10_000)):
        costs = (f"{value:.1f}us" for value in measure(count, ready))
        print(f"{count:,}개", f"{ready:,}개", *costs, sep="\t", flush=True)
