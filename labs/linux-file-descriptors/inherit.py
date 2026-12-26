"""서버가 자식을 남기고 끝난 뒤, 같은 포트로 다시 시작할 수 있는지 본다."""
import errno
import os
import socket
import subprocess
import sys

PORT = 8080


def listen():
    server = socket.socket()
    server.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    server.bind(("127.0.0.1", PORT))
    server.listen()
    return server


def run_server(inheritable):
    server = listen()
    # 파이썬은 새 번호에 close-on-exec를 켠다. 끄면 exec 뒤에도 자식에 남는다.
    server.set_inheritable(inheritable)
    # close_fds의 기본값은 나머지 번호를 모두 닫는다. 표시의 차이만 보려고 끈다.
    child = subprocess.Popen(["sleep", "30"], close_fds=False, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    print(child.pid, flush=True)


def count_sockets(pid):
    folder = f"/proc/{pid}/fd"
    return sum(os.readlink(f"{folder}/{fd}").startswith("socket:") for fd in os.listdir(folder))


def restart():
    try:
        listen().close()
        return "성공"
    except OSError as error:
        return errno.errorcode[error.errno]


def try_case(name, inheritable):
    command = [sys.executable, __file__, "server", str(int(inheritable))]
    child = int(subprocess.run(command, check=True, capture_output=True, timeout=10).stdout)
    print(name, f"{count_sockets(child)}개", restart(), sep="\t", flush=True)
    os.kill(child, 9)


if sys.argv[1:2] == ["server"]:
    run_server(sys.argv[2] == "1")
else:
    print("close-on-exec", "자식의 소켓", "다시 시작", sep="\t")
    try_case("켬(기본)", False)
    try_case("끔", True)
