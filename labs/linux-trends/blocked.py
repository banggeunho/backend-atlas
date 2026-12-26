"""시스템 콜을 잘못된 인자로 한 번씩 불러 돌아오는 오류를 견준다. 오류 번호만으로 무엇이 막았는지 확정할 수는 없다."""
import ctypes
import errno
import os
import platform

# 번호는 CPU마다 다르다. io_uring_setup은 여기서 지원하는 두 CPU에서 같다.
NUMBERS = {
    "aarch64": {"epoll_create1": 20, "bpf": 280, "io_uring_setup": 425},
    "x86_64": {"epoll_create1": 291, "bpf": 321, "io_uring_setup": 425},
}
libc = ctypes.CDLL(None, use_errno=True)
libc.syscall.restype = ctypes.c_long


def call(name):
    ctypes.set_errno(0)
    result = libc.syscall(ctypes.c_long(NUMBERS[platform.machine()][name]), ctypes.c_long(-1), None, ctypes.c_long(0))
    if result >= 0:
        os.close(result)
        return "성공"
    return errno.errorcode[ctypes.get_errno()]


def read(path):
    with open(path, encoding="utf8") as file:
        return file.read().strip()


def status(field):
    lines = read("/proc/self/status").splitlines()
    return next(line.split()[1] for line in lines if line.startswith(f"{field}:"))


def report():
    # epoll_create1은 Docker의 기본 목록이 허용하는 시스템 콜이라 비교 대상으로 쓴다.
    for name in ("epoll_create1", "io_uring_setup", "bpf"):
        print(f"{name}\t{call(name)}")
    print(f"io_uring_disabled\t{read('/proc/sys/kernel/io_uring_disabled')}")
    print(f"unprivileged_bpf_disabled\t{read('/proc/sys/kernel/unprivileged_bpf_disabled')}")
    print(f"Seccomp\t{status('Seccomp')}\nCapEff\t{status('CapEff')}")
    print(f"PSI 파일\t{'있음' if os.path.exists('/proc/pressure') else '없음'}")


if __name__ == "__main__":
    report()
