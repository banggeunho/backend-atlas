# 작은 메모리를 많이 잡았다가 놓아준다. 남은 조각의 위치에 따라 RSS가 언제 줄어드는지 본다.
import ctypes
import os

from procs import kib

libc = ctypes.CDLL(None)
libc.malloc.restype = ctypes.c_void_p
libc.malloc.argtypes = [ctypes.c_size_t]
libc.free.argtypes = [ctypes.c_void_p]
libc.memset.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_size_t]
libc.malloc_trim.argtypes = [ctypes.c_size_t]

BLOCK = 1000
COUNT = 200_000


def allocate(size):
    block = libc.malloc(size)
    if not block:
        raise MemoryError
    libc.memset(block, 1, size)
    return block


def fill(blocks):
    for i in range(COUNT):
        blocks[i] = allocate(BLOCK)


def free_except(blocks, keep_every):
    for i in range(COUNT):
        if not (keep_every and i % keep_every == 0):
            libc.free(blocks[i])


def work(keep_every, block_on_top, step_done):
    # 주소를 담을 곳을 먼저 잡아 두어, 채우는 동안 Python 객체가 늘지 않게 한다.
    blocks = (ctypes.c_void_p * COUNT)()
    libc.memset(blocks, 1, ctypes.sizeof(blocks))
    libc.malloc_trim(0)
    step_done()
    fill(blocks)
    if block_on_top:
        allocate(BLOCK)
    step_done()
    free_except(blocks, keep_every)
    step_done()
    libc.malloc_trim(0)
    step_done()


def run_child(done, go, keep_every, block_on_top):
    def step_done():
        os.write(done, b"1")
        os.read(go, 1)

    try:
        work(keep_every, block_on_top, step_done)
        os._exit(0)
    finally:
        os._exit(1)


def rss_when_done(pid, done, go):
    if not os.read(done, 1):
        raise RuntimeError("자식이 중간에 끝남")
    rss = kib(pid, "Rss")
    os.write(go, b"1")
    return rss


def measure(keep_every, block_on_top=False):
    # RSS를 재는 일도 힙을 바꾸므로, 조각을 다루는 자식의 값을 부모가 밖에서 읽는다.
    (done, child_done), (child_go, go) = os.pipe(), os.pipe()
    pid = os.fork()
    if not pid:
        os.close(done)
        os.close(go)
        run_child(child_done, child_go, keep_every, block_on_top)
    os.close(child_done)
    os.close(child_go)
    try:
        start, *steps = [rss_when_done(pid, done, go) for _ in range(4)]
    finally:
        os.close(done)
        os.close(go)
        os.waitpid(pid, 0)
    return [round((rss - start) / 1024) for rss in steps]


CASES = [
    ("모두 놓아줌", 0, False),
    ("맨 위 하나만 남김", 0, True),
    ("100개 중 1개 남김", 100, False),
    ("4개 중 1개 남김", 4, False),
]

if __name__ == "__main__":
    print("놓아준 방법", "가득 찼을 때", "놓아준 뒤", "malloc_trim 뒤", sep="\t")
    for name, keep_every, block_on_top in CASES:
        print(name, *(f"{mib}MiB" for mib in measure(keep_every, block_on_top)), sep="\t", flush=True)
