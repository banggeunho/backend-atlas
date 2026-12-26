"""메모리를 채운 뒤 스레드와 fork로 만든 자식이 절반을 고치면 무엇이 달라지는지 본다."""
import os
import threading

MIB = 1024 * 1024
SIZE = 200 * MIB
PAGE = os.sysconf("SC_PAGE_SIZE")


def used_mib():
    with open("/sys/fs/cgroup/memory.stat") as file:
        values = dict(line.split() for line in file)
    return round(int(values["anon"]) / MIB)


def fill(data, mark):
    # 페이지마다 한 바이트만 써도 커널은 그 페이지 전체를 준비한다.
    for offset in range(0, len(data) // 2, PAGE):
        data[offset] = mark


def report(name, before, data):
    print(name, f"{used_mib() - before}MiB", "바뀜" if data[0] else "그대로", sep="\t", flush=True)


def run_thread(data):
    thread = threading.Thread(target=fill, args=(data, 1))
    thread.start()
    thread.join()


def wait_for(pipe):
    # 상대가 먼저 끝나면 빈 값이 온다. 끝없이 기다리지 않고 실패로 알린다.
    if not os.read(pipe, 1):
        raise RuntimeError("상대 프로세스가 먼저 끝남")


def edit_in_child(data, tell, resume):
    os.write(tell, b"1")
    wait_for(resume)
    fill(data, 1)
    os.write(tell, b"2")
    wait_for(resume)


def run_child(data, before):
    ready, tell = os.pipe()
    resume, go = os.pipe()
    pid = os.fork()
    if pid == 0:
        os.close(ready)
        os.close(go)
        try:
            edit_in_child(data, tell, resume)
        except BaseException:
            os._exit(1)
        os._exit(0)
    os.close(tell)
    os.close(resume)
    wait_for(ready)
    report("fork 직후", before, data)
    os.write(go, b"1")
    wait_for(ready)
    report("자식이 절반 고침", before, data)
    os.write(go, b"2")
    _, status = os.waitpid(pid, 0)
    if os.waitstatus_to_exitcode(status) != 0:
        raise RuntimeError("자식이 실패로 끝남")
    report("자식이 끝난 뒤", before, data)


data = bytearray(b"\0") * SIZE
for offset in range(0, SIZE, PAGE):
    data[offset] = 0
print("한 일", "늘어난 메모리", "원래 값", sep="\t")
run_child(data, used_mib())
start = used_mib()
run_thread(data)
report("스레드가 절반 고침", start, data)
