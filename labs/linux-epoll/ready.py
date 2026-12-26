"""논블로킹 호출의 답, 알림 방식의 차이, epoll에 넣을 수 없는 파일을 한 번씩 확인한다."""
import errno
import select
import socket
import tempfile


def error_name(action):
    try:
        action()
        return "성공"
    except OSError as error:
        return errno.errorcode[error.errno]


def nonblocking_read():
    reader, writer = socket.socketpair()
    reader.setblocking(False)
    print("빈 소켓 읽기:", error_name(lambda: reader.recv(10)))
    writer.send(b"hello")
    print("5바이트가 온 뒤:", reader.recv(10))


def fill_send_buffer():
    reader, writer = socket.socketpair()
    writer.setblocking(False)
    sizes = []

    def send_until_full():
        while True:
            sizes.append(writer.send(bytes(1_000_000)))

    name = error_name(send_until_full)
    print(f"1,000,000바이트 보내기: {sizes[0]:,}바이트만 들어감, 그다음 {name}")


def notify(name, flags):
    """10바이트를 두고, 알림마다 4바이트씩만 읽는다."""
    reader, writer = socket.socketpair()
    reader.setblocking(False)
    epoll = select.epoll()
    epoll.register(reader, select.EPOLLIN | flags)
    writer.send(b"0123456789")
    count = received = 0
    while epoll.poll(0.2):
        count += 1
        received += len(reader.recv(4))
    print(f"{name}: 알림 {count}번, 읽은 {received}바이트, 남은 {10 - received}바이트")


def register_file():
    with tempfile.TemporaryFile() as file:
        print("일반 파일을 epoll에 등록:", error_name(lambda: select.epoll().register(file)))


def select_big_fd():
    pairs = [socket.socketpair() for _ in range(600)]
    try:
        select.select([pairs[-1][0]], [], [], 0)
    except ValueError as error:
        print(f"{pairs[-1][0].fileno()}번 소켓을 select로: ValueError: {error}")


if __name__ == "__main__":
    nonblocking_read()
    fill_send_buffer()
    notify("level-triggered", 0)
    notify("edge-triggered", select.EPOLLET)
    register_file()
    select_big_fd()
