"""스레드 하나가 epoll로 모든 연결을 기다리고, 받은 내용을 그대로 돌려준다."""
import select
import socket
import sys
import time

from limits import PAUSE, is_full

ADDRESS = ("0.0.0.0", 4000)
CLOSED = b""


class Loop:
    def __init__(self, server, clock=time.monotonic):
        server.setblocking(False)
        self.server = server
        self.epoll = select.epoll()
        self.epoll.register(server, select.EPOLLIN)
        self.connections = {}
        self.unsent = {}
        self.clock = clock
        self.resume_at = None

    def run_forever(self):
        while True:
            self.run_once(self.pause_left())
            self.resume_if_due()

    def run_once(self, timeout=None):
        for fd, events in self.epoll.poll(timeout):
            self.handle(fd, events)

    def handle(self, fd, events):
        if fd == self.server.fileno():
            return self.accept()
        try:
            self.send(fd) if events & select.EPOLLOUT else self.receive(fd)
        except BlockingIOError:
            return None  # EAGAIN: 다음 알림을 기다린다
        except OSError:
            return self.close(fd)

    def accept(self):
        try:
            connection, _ = self.server.accept()
        except BlockingIOError:
            return
        except OSError as error:
            return self.refuse(error)
        self.add(connection)

    def add(self, connection):
        connection.setblocking(False)
        try:
            self.epoll.register(connection, select.EPOLLIN)
        except OSError as error:
            connection.close()
            return self.refuse(error)
        self.connections[connection.fileno()] = connection

    def refuse(self, error):
        print(f"새 연결을 받지 못함: {error}", file=sys.stderr, flush=True)
        if is_full(error):
            self.pause()

    def pause(self):
        # 그냥 넘어가면 기다리는 연결 때문에 알림이 계속 와서 루프가 헛돈다.
        self.epoll.modify(self.server, 0)
        self.resume_at = self.clock() + PAUSE

    def pause_left(self):
        if self.resume_at is None:
            return None
        return max(0, self.resume_at - self.clock())

    def resume_if_due(self):
        if self.resume_at is None or self.clock() < self.resume_at:
            return
        self.resume_at = None
        self.epoll.modify(self.server, select.EPOLLIN)

    def receive(self, fd):
        data = self.connections[fd].recv(4096)
        if data == CLOSED:
            return self.close(fd)
        self.unsent[fd] = data
        self.send(fd)

    def send(self, fd):
        # send는 들어간 만큼만 보낸다. 남으면 보낼 자리가 날 때까지 읽지 않는다.
        self.epoll.modify(fd, select.EPOLLOUT)
        sent = self.connections[fd].send(self.unsent[fd])
        self.unsent[fd] = self.unsent[fd][sent:]
        if not self.unsent[fd]:
            self.epoll.modify(fd, select.EPOLLIN)

    def close(self, fd):
        self.unsent.pop(fd, None)
        self.epoll.unregister(fd)
        self.connections.pop(fd).close()


if __name__ == "__main__":
    Loop(socket.create_server(ADDRESS, backlog=4096)).run_forever()
