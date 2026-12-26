"""접수 파일 끝에 기록을 붙이고, 언제 디스크에 저장하고 언제 답할지를 정한다."""
import os
import queue
import threading
import time

MAX_BATCH = 1000
STOP = object()


def write_all(fd, data):
    """write는 일부만 쓰고 성공할 수 있으므로 남은 부분을 이어서 쓴다."""
    view = memoryview(data)
    while view:
        view = view[os.write(fd, view):]


def sync_folder(path):
    """파일 이름은 디렉터리에 적혀 있다. 새로 만들거나 이름을 바꾼 뒤에 부른다."""
    fd = os.open(os.path.dirname(path) or ".", os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


class Receipt:
    """요청 하나가 답을 기다리는 자리."""

    def __init__(self, record):
        self.record = record
        self.error = None
        self._done = threading.Event()

    @property
    def answered(self):
        return self._done.is_set()

    def finish(self, error=None):
        self.error = error
        self._done.set()

    def wait(self, timeout=30):
        if not self._done.wait(timeout):
            raise TimeoutError("저장 결과를 받지 못함")
        if self.error:
            raise self.error


class Journal:
    """파일에 쓰는 스레드는 하나다. 요청 스레드는 append에서 답을 기다린다."""

    def __init__(self, fd, save, sync=os.fsync):
        self.fd = fd
        self.sync_file = sync
        self.syncs = 0
        self.answered = 0
        self.synced = 0
        self.most_at_risk = 0
        self._failed = None
        self._save = save
        self._queue = queue.SimpleQueue()
        self._closing = threading.Lock()
        self._thread = threading.Thread(target=self._run, daemon=True)
        self._thread.start()

    @property
    def failure(self):
        return self._failed

    def append(self, record):
        receipt = Receipt(record)
        with self._closing:
            if self._failed:
                raise self._failed
            self._queue.put(receipt)
        receipt.wait()

    def close(self):
        self._queue.put(STOP)
        self._thread.join()

    def sync(self):
        # 이 줄까지 답한 기록만 저장됐다고 센다. fsync 도중에 쓴 기록은 다음 차례다.
        covered = self.answered
        self.sync_file(self.fd)
        self.syncs += 1
        self.synced = max(self.synced, covered)

    def answer(self, batch):
        # 뒤에서 도는 fsync가 그사이 실패했다면 성공이라고 답하지 않는다.
        with self._closing:
            if self._failed:
                raise self._failed
            self.answered += len(batch)
            self.most_at_risk = max(self.most_at_risk, self.answered - self.synced)
            for receipt in batch:
                receipt.finish()

    def saved(self, count):
        """답하기 전에 저장한 기록이다. 잃을 수 있는 수에 넣지 않는다."""
        self.synced += count

    def _run(self):
        while (first := self._queue.get()) is not STOP:
            batch, stopping = self._take(first)
            try:
                if self._failed:
                    raise self._failed
                self._save(self, batch)
            except OSError as error:
                self._fail(batch, error)
                return
            if stopping:
                return

    def _take(self, first):
        batch = [first]
        while len(batch) < MAX_BATCH:
            try:
                receipt = self._queue.get_nowait()
            except queue.Empty:
                break
            if receipt is STOP:
                return batch, True
            batch.append(receipt)
        return batch, False

    def fail(self, error):
        """fsync가 실패한 파일에는 더 쓰지 않는다. 다시 불러 성공해도 믿을 수 없다."""
        with self._closing:
            self._failed = self._failed or error

    def _fail(self, batch, error):
        self.fail(error)
        waiting = list(batch)
        while not self._queue.empty():
            waiting.append(self._queue.get())
        for receipt in waiting:
            if receipt is not STOP and not receipt.answered:
                receipt.finish(error)


def save_each(journal, batch):
    """한 건 쓰고, 저장하고, 답한다."""
    for receipt in batch:
        write_all(journal.fd, receipt.record)
        journal.sync()
        journal.saved(1)
        journal.answer([receipt])


def save_together(journal, batch):
    """기다리던 기록을 모아 쓰고, 한 번 저장한 뒤 모두에게 답한다."""
    write_all(journal.fd, b"".join(r.record for r in batch))
    journal.sync()
    journal.saved(len(batch))
    journal.answer(batch)


def answer_first(journal, batch):
    """쓰기만 하고 바로 답한다. 저장은 나중 일이다."""
    write_all(journal.fd, b"".join(r.record for r in batch))
    journal.answer(batch)


class EverySecond:
    """답과 상관없이 1초마다 저장한다."""

    def __init__(self, journal, seconds=1.0):
        self._journal, self._seconds = journal, seconds
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._run, daemon=True)
        self._thread.start()

    def _run(self):
        while not self._stop.wait(self._seconds):
            try:
                self._journal.sync()
            except OSError as error:
                self._journal.fail(error)
                return

    def close(self):
        self._stop.set()
        self._thread.join()


class SlowDisk:
    """fsync마다 더 기다려 느린 디스크를 흉내 낸다. 걸린 시간을 저장과 기다림으로 나눠 센다."""

    def __init__(self, extra_ms=0, sync=os.fsync):
        self._extra, self._sync = extra_ms / 1000, sync
        self.saving, self.waiting = [], []

    def __call__(self, fd):
        started = time.perf_counter()
        self._sync(fd)
        saved = time.perf_counter()
        if self._extra:
            time.sleep(self._extra)
        self.saving.append(saved - started)
        self.waiting.append(time.perf_counter() - saved)
