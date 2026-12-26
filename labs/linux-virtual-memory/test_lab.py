import mmap
import os
import signal
import subprocess
import sys
import time
import unittest
from unittest import mock

import first_write
import keep
import procs
import share


def run(name):
    done = subprocess.run([sys.executable, name], capture_output=True, text=True, timeout=60, check=True)
    return [line.split("\t") for line in done.stdout.strip().split("\n")]


def mib(cell):
    return int(cell.removesuffix("MiB").replace(",", ""))


def reply_and_wait(_, order, reply):
    os.read(order, 1)
    os.write(reply, b"1")
    os.read(order, 1)


def reply_late(table, order, reply):
    time.sleep(1)
    reply_and_wait(table, order, reply)


def die_after_order(_, order, reply):
    os.read(order, 1)
    os.kill(os.getpid(), signal.SIGKILL)


def leave_at_once(_, order, reply):
    pass


def ignore_order(_, order, reply):
    time.sleep(60)


class Lab(unittest.TestCase):
    def test_missing_field_is_rejected(self):
        self.assertGreater(procs.kib("self", "Rss"), 0)
        with self.assertRaises(ValueError):
            procs.kib("self", "없는 값")

    def ask(self, *works, seconds=5):
        workers = []
        for work in works:
            workers.append(share.start_worker(None, workers, work))
        self.addCleanup(share.kill_all, workers)
        share.ask_all(workers, seconds)

    def test_worker_killed_after_order_is_reported(self):
        with self.assertRaisesRegex(RuntimeError, "답하지 않고"):
            self.ask(die_after_order, reply_and_wait, reply_and_wait)

    def test_worker_gone_before_order_is_reported(self):
        with self.assertRaises(RuntimeError):
            self.ask(leave_at_once, reply_and_wait)

    def test_worker_that_never_takes_order_times_out(self):
        with self.assertRaises(TimeoutError):
            self.ask(ignore_order, reply_and_wait, seconds=0.5)

    def test_late_worker_still_gets_its_own_order(self):
        self.ask(reply_late, reply_and_wait, reply_and_wait)

    def test_failed_run_leaves_no_worker(self):
        with mock.patch.object(share, "WORKERS", 2), mock.patch.object(share, "TABLE", mmap.PAGESIZE), \
                mock.patch.object(share, "report"), mock.patch.object(share, "ask_all", side_effect=TimeoutError):
            with self.assertRaises(TimeoutError):
                share.main()
        with self.assertRaises(ChildProcessError):
            os.waitpid(-1, os.WNOHANG)

    def test_place_of_kept_block_decides_when_rss_drops(self):
        full, freed, _ = keep.measure(0)
        self.assertAlmostEqual(full, 192, delta=4)
        self.assertLess(freed, 5)
        _, freed, trimmed = keep.measure(0, block_on_top=True)
        self.assertGreater(freed, 185)
        self.assertLess(trimmed, 5)

    def test_one_page_at_a_time_faults_on_every_page(self):
        _, _, faults = first_write.once(True)
        self.assertAlmostEqual(faults, first_write.PAGES, delta=200)

    def test_shared_pages_are_counted_once_in_pss(self):
        rows = {name: [mib(c) for c in cells] for name, *cells in run("share.py")[1:]}
        rss, pss, anon = rows["워커 4개 fork"]
        self.assertGreater(rss, 1000)
        self.assertLess(pss, 230)
        self.assertLess(anon, 230)
        self.assertAlmostEqual(rows["워커마다 50MiB 고침"][1] - pss, 200, delta=10)

    def test_file_pages_go_to_rss_file(self):
        rows = {name: [mib(c) for c in cells] for name, *cells in run("map_file.py")[1:]}
        before, after = rows["파일을 주소에 이음"], rows["모두 읽음"]
        self.assertAlmostEqual(after[1] - before[1], 100, delta=3)
        self.assertLess(after[0] - before[0], 3)


if __name__ == "__main__":
    unittest.main()
