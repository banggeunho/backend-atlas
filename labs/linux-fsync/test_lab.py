import errno
import json
import os
import tempfile
import threading
import time
import unittest
from unittest import mock

import journal
from evidence import device_of, dirty_bytes, parse_disk, parse_writes
from journal import EverySecond, Journal, Receipt, answer_first, save_each, save_together, write_all
from replace_file import is_valid, replace
from sync_policy import measure, read_extra
from watch_dirty import seconds_until_clean


def append_many(target, count):
    results = []

    def work():
        try:
            target.append(b"r\n")
            results.append("ok")
        except OSError as error:
            results.append(error.errno)

    threads = [threading.Thread(target=work) for _ in range(count)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(10)
    return results


class WriteAllTest(unittest.TestCase):
    def test_continues_after_partial_write(self):
        written = []

        def short(fd, data):
            written.append(bytes(data[:2]))
            return len(written[-1])

        with mock.patch.object(journal.os, "write", short):
            write_all(3, b"abcde")
        self.assertEqual(written, [b"ab", b"cd", b"e"])


class JournalTest(unittest.TestCase):
    def setUp(self):
        self.file = tempfile.TemporaryFile(dir="/data")
        self.addCleanup(self.file.close)

    def journal(self, save, sync=os.fsync):
        opened = Journal(self.file.fileno(), save, sync)
        self.addCleanup(opened.close)
        return opened

    def test_every_policy_keeps_all_records(self):
        for save in (save_each, save_together, answer_first):
            with self.subTest(save.__name__):
                os.ftruncate(self.file.fileno(), 0)
                os.lseek(self.file.fileno(), 0, os.SEEK_SET)
                self.assertEqual(append_many(self.journal(save), 20), ["ok"] * 20)
                self.assertEqual(os.fstat(self.file.fileno()).st_size, 40)

    def test_each_syncs_for_every_record(self):
        target = self.journal(save_each)
        append_many(target, 5)
        self.assertEqual((target.syncs, target.most_at_risk), (5, 0))

    def test_waiting_records_share_one_sync(self):
        first_started, release = threading.Event(), threading.Event()

        def slow(fd):
            first_started.set()
            release.wait(5)

        target = self.journal(save_together, slow)
        first = threading.Thread(target=target.append, args=(b"r\n",))
        first.start()
        first_started.wait(5)
        others = [threading.Thread(target=target.append, args=(b"r\n",)) for _ in range(10)]
        for thread in others:
            thread.start()
        deadline = time.monotonic() + 5
        while target._queue.qsize() < 10 and time.monotonic() < deadline:
            time.sleep(.001)
        self.assertEqual(target._queue.qsize(), 10)
        release.set()
        for thread in [first, *others]:
            thread.join(5)
        self.assertEqual((target.syncs, target.most_at_risk), (2, 0))

    def test_answer_first_counts_records_at_risk(self):
        target = self.journal(answer_first)
        append_many(target, 7)
        self.assertEqual(target.most_at_risk, 7)
        target.sync()
        self.assertEqual(target.synced, 7)

    def test_failed_sync_is_never_answered_as_saved(self):
        calls = []

        def broken(fd):
            calls.append(fd)
            raise OSError(errno.EIO, "디스크 오류")

        target = self.journal(save_together, broken)
        self.assertEqual(append_many(target, 1), [errno.EIO])
        self.assertEqual(append_many(target, 3), [errno.EIO] * 3)
        self.assertEqual(len(calls), 1)

    def test_failed_background_sync_stops_new_records(self):
        def broken(fd):
            raise OSError(errno.EIO, "디스크 오류")

        target = self.journal(answer_first, broken)
        timer = EverySecond(target, seconds=.01)
        timer._thread.join(5)
        self.assertEqual(append_many(target, 1), [errno.EIO])


    def test_answered_record_is_not_failed_again(self):
        """한 묶음에서 앞의 둘은 저장했고 셋째에서 실패한 경우."""
        receipts = [Receipt(b"r\n") for _ in range(4)]
        calls = iter([None, None, OSError(errno.EIO, "디스크 오류")])

        def third_fails(fd):
            if error := next(calls):
                raise error

        target = self.journal(save_each, third_fails)
        target.close()  # 쓰는 스레드 없이 순서대로 부른다
        with self.assertRaises(OSError) as raised:
            save_each(target, receipts)
        target._fail(receipts, raised.exception)
        self.assertEqual([bool(r.error) for r in receipts], [False, False, True, True])

    def test_failed_background_sync_stops_answers_in_progress(self):
        target = self.journal(answer_first)
        receipt = Receipt(b"r\n")
        target.fail(OSError(errno.EIO, "디스크 오류"))
        with self.assertRaises(OSError):
            target.answer([receipt])
        self.assertFalse(receipt.answered)


class PolicyTest(unittest.TestCase):
    def test_last_background_failure_discards_the_result(self):
        """요청이 모두 끝난 뒤 돌아온 fsync가 실패한 경우."""
        def slow_failure(fd):
            time.sleep(.5)
            raise OSError(errno.EIO, "디스크 오류")

        with self.assertRaisesRegex(SystemExit, "저장 실패"):
            measure(answer_first, True, sync=slow_failure, seconds=1.2)

    def test_divides_by_time_until_last_answer(self):
        latencies, elapsed, *_ = measure(save_each, False, extra_ms=5, seconds=.2)
        self.assertGreater(elapsed, .2)
        self.assertGreaterEqual(len(latencies), 64)

    def test_rejects_wrong_extra_wait(self):
        self.assertEqual(read_extra("5"), 5)
        for text in ("-1", "다섯", "nan"):
            with self.subTest(text), self.assertRaises(SystemExit):
                read_extra(text)


class ReplaceTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory(dir="/data")
        self.addCleanup(folder.cleanup)
        self.path = os.path.join(folder.name, "position.json")

    def test_replaces_content(self):
        for position in (1, 2):
            replace(self.path, json.dumps({"position": position}).encode())
        with open(self.path) as file:
            self.assertEqual(json.load(file), {"position": 2})
        self.assertEqual(os.listdir(os.path.dirname(self.path)), ["position.json"])

    def test_keeps_old_file_when_sync_fails(self):
        replace(self.path, b'{"position": 1}')
        with mock.patch("replace_file.os.fsync", side_effect=OSError(errno.EIO, "디스크 오류")):
            with self.assertRaises(OSError):
                replace(self.path, b'{"position": 2}')
        with open(self.path) as file:
            self.assertEqual(json.load(file), {"position": 1})
        self.assertEqual(os.listdir(os.path.dirname(self.path)), ["position.json"])

    def test_accepts_path_without_folder(self):
        before = os.getcwd()
        self.addCleanup(os.chdir, before)
        os.chdir(os.path.dirname(self.path))
        replace("position.json", b'{"position": 3}')
        self.assertTrue(is_valid("position.json"))

    def test_empty_file_is_broken(self):
        open(self.path, "w").close()
        self.assertFalse(is_valid(self.path))


class EvidenceTest(unittest.TestCase):
    def test_adds_writes_of_every_disk(self):
        text = "254:16 rbytes=1 wbytes=4096 rios=1 wios=2\n254:0 wbytes=10 wios=1\n8:0"
        self.assertEqual(parse_writes(text), (3, 4106))

    def test_finds_disk_of_folder(self):
        mountinfo = "1 0 0:1 / / rw - overlay overlay rw\n2 1 0:38 /v /data rw - btrfs /dev/vdb1 rw"
        self.assertEqual(device_of("/data", mountinfo), "vdb1")
        with self.assertRaises(SystemExit):
            device_of("/none", mountinfo)

    def test_reads_whole_disk(self):
        text = " 254 16 vdb 1 0 8 0 9 0 99 0 0 0 0\n 254 17 vdb1 1 0 8 0 5 0 16 0 0 0 0"
        self.assertEqual(parse_disk(text, "vdb1"), (5, 8192))

    def test_fsync_leaves_nothing_unsaved(self):
        with tempfile.TemporaryFile(dir="/data") as file:
            write_all(file.fileno(), b"x" * 4096)
            self.assertEqual(dirty_bytes(file.fileno()), 4096)
            os.fsync(file.fileno())
            self.assertEqual(dirty_bytes(file.fileno()), 0)

    def test_reports_time_when_nothing_is_left(self):
        times, left = iter([0, 1, 2, 3]), iter([4096, 4096, 0])
        waited = seconds_until_clean(0, lambda: next(times), lambda _: None, lambda _: next(left))
        self.assertEqual(waited, 3)


if __name__ == "__main__":
    unittest.main()
