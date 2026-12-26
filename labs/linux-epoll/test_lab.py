import contextlib
import errno
import io
import socket
import unittest
from unittest.mock import Mock

import thread_server
from hold import answers, receive
from limits import PAUSE
from loop_server import Loop


def quietly(action, *args):
    with contextlib.redirect_stderr(io.StringIO()):
        return action(*args)


class LoopTest(unittest.TestCase):
    def setUp(self):
        self.server = socket.create_server(("127.0.0.1", 0))
        self.now = 0.0
        self.loop = Loop(self.server, clock=lambda: self.now)
        self.client = socket.create_connection(self.server.getsockname(), 5)
        self.loop.run_once(1)

    def tearDown(self):
        self.client.close()
        for connection in self.loop.connections.values():
            connection.close()
        self.server.close()
        self.loop.epoll.close()

    def test_returns_what_it_received(self):
        self.client.sendall(b"hello")
        self.loop.run_once(1)
        self.assertEqual(receive(self.client, 5), b"hello")

    def test_quiet_connection_does_not_block_another(self):
        with socket.create_connection(self.server.getsockname(), 5) as other:
            self.loop.run_once(1)
            other.sendall(b"hi")
            self.loop.run_once(1)
            self.assertEqual(receive(other, 2), b"hi")

    def test_keeps_order_when_client_reads_late(self):
        data = bytes(range(256)) * 40_000
        self.client.setblocking(False)
        sent, received = 0, bytearray()
        for _ in range(100_000):
            if len(received) == len(data):
                break
            try:
                sent += self.client.send(data[sent:sent + 65_536]) if sent < len(data) else 0
            except BlockingIOError:
                received += self.read_some()
            if sent == len(data):
                received += self.read_some()
            self.loop.run_once(0)
        self.assertEqual(bytes(received), data)

    def read_some(self):
        try:
            return self.client.recv(65_536)
        except BlockingIOError:
            return b""

    def test_forgets_closed_connection(self):
        self.client.close()
        self.loop.run_once(1)
        self.assertEqual(self.loop.connections, {})

    def connect_when(self, target, method, code):
        """새 연결이 하나 기다리는 동안 target의 method가 한 번 실패하게 한다."""
        other = socket.create_connection(self.server.getsockname(), 5)
        self.addCleanup(other.close)
        original = getattr(self.loop, target)
        failing = Mock(wraps=original, **{f"{method}.side_effect": OSError(code, "실패")})
        setattr(self.loop, target, failing)
        quietly(self.loop.run_once, 1)
        setattr(self.loop, target, original)
        return other

    def assert_still_answers(self):
        self.client.sendall(b"hi")
        self.loop.run_once(1)
        self.assertEqual(receive(self.client, 2), b"hi")

    def test_pauses_accepting_when_descriptors_run_out(self):
        other = self.connect_when("server", "accept", errno.EMFILE)
        self.assertEqual(self.loop.pause_left(), PAUSE)
        self.assertEqual(self.loop.epoll.poll(0), [])  # 기다리는 연결이 있어도 헛돌지 않는다
        self.assert_still_answers()

        self.now = PAUSE
        self.loop.resume_if_due()
        self.loop.run_once(1)
        other.sendall(b"hi")
        self.loop.run_once(1)
        self.assertEqual(receive(other, 2), b"hi")

    def test_closes_connection_it_cannot_register(self):
        other = self.connect_when("epoll", "register", errno.ENOSPC)
        self.assertEqual(other.recv(1), b"")
        self.assertEqual(len(self.loop.connections), 1)
        self.assertEqual(self.loop.pause_left(), PAUSE)
        self.assert_still_answers()

    def test_keeps_accepting_after_one_aborted_connection(self):
        self.connect_when("server", "accept", errno.ECONNABORTED)
        self.assertIsNone(self.loop.pause_left())
        self.loop.run_once(1)
        self.assertEqual(len(self.loop.connections), 2)


class ThreadServerTest(unittest.TestCase):
    def pauses_after(self, code):
        pauses = []
        server = Mock(**{"accept.side_effect": OSError(code, "실패")})
        quietly(thread_server.accept, server, pauses.append)
        return pauses

    def test_waits_when_descriptors_run_out(self):
        self.assertEqual(self.pauses_after(errno.EMFILE), [PAUSE])

    def test_continues_after_one_aborted_connection(self):
        self.assertEqual(self.pauses_after(errno.ECONNABORTED), [])


class HoldTest(unittest.TestCase):
    def test_closed_connection_does_not_answer(self):
        ours, theirs = socket.socketpair()
        theirs.close()
        self.assertFalse(answers(ours))
        ours.close()

    def test_collects_answer_that_arrives_in_pieces(self):
        connection = Mock(**{"recv.side_effect": [b"h", b"i"]})
        self.assertTrue(answers(connection))


if __name__ == "__main__":
    unittest.main()
