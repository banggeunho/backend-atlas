"""연결마다 스레드 하나를 만들어 받은 내용을 그대로 돌려준다."""
import socket
import sys
import threading
import time

from limits import PAUSE, is_full

ADDRESS = ("0.0.0.0", 4000)


def talk(connection):
    with connection:
        # 데이터가 올 때까지 이 스레드는 recv에서 잠든다.
        while data := connection.recv(4096):
            connection.sendall(data)


def start(connection):
    try:
        threading.Thread(target=talk, args=(connection,), daemon=True).start()
    except RuntimeError as error:
        print(f"RuntimeError: {error}", file=sys.stderr, flush=True)
        connection.close()


def accept(server, sleep=time.sleep):
    try:
        start(server.accept()[0])
    except OSError as error:
        print(f"새 연결을 받지 못함: {error}", file=sys.stderr, flush=True)
        if is_full(error):
            sleep(PAUSE)


if __name__ == "__main__":
    server = socket.create_server(ADDRESS, backlog=4096)
    while True:
        accept(server)
