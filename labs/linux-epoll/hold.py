"""연결을 정한 수만큼 맺어 두고, 모두에게 한 번씩 말을 걸어 몇 개가 답하는지 센다."""
import socket
import sys
import time

TIMEOUT = 5


def connect(host):
    for _ in range(50):
        try:
            return socket.create_connection((host, 4000), TIMEOUT)
        except ConnectionRefusedError:
            time.sleep(0.1)
    raise RuntimeError(f"{host}가 준비되지 않음")


def receive(connection, size):
    """TCP는 나눠서 줄 수 있으므로 다 모일 때까지 읽는다. 상대가 닫으면 거기까지만 돌려준다."""
    data = b""
    while len(data) < size and (part := connection.recv(size - len(data))):
        data += part
    return data


def answers(connection):
    try:
        connection.sendall(b"hi")
        return receive(connection, 2) == b"hi"
    except OSError:
        return False


def main(host, count):
    connections = [connect(host) for _ in range(count)]
    alive = [connection for connection in connections if answers(connection)]
    print(len(alive), flush=True)
    sys.stdin.readline()  # 바깥에서 서버를 살펴보는 동안 연결을 유지한다


if __name__ == "__main__":
    if len(sys.argv) != 3 or not sys.argv[2].isdecimal() or int(sys.argv[2]) == 0:
        raise SystemExit("사용법: python3 hold.py <서버> <연결 수>")
    main(sys.argv[1], int(sys.argv[2]))
