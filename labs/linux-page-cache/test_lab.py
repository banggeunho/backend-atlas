import os
import random
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from datafile import prepare
from evidence import MIB, difference, parse_flat, parse_io, undisturbed
import thrash
from thrash import BLOCK, THREADS, fill, handle_request, run_load


class EvidenceTest(unittest.TestCase):
    def test_reads_name_and_value(self):
        self.assertEqual(parse_flat("anon 4096\nfile 8192"), {"anon": 4096, "file": 8192})

    def test_adds_up_every_disk(self):
        text = "254:16 rbytes=10 wbytes=1 rios=2 wios=1 dbytes=0 dios=0\n254:0 rbytes=5 wbytes=0 rios=1 wios=0 dbytes=0 dios=0"
        self.assertEqual(parse_io(text), {"rbytes": 15, "wbytes": 1, "rios": 3, "wios": 1})

    def test_ignores_disk_without_values(self):
        self.assertEqual(parse_io("254:16")["rbytes"], 0)

    def test_difference_of_counters(self):
        self.assertEqual(difference({"reads": 3}, {"reads": 10}), {"reads": 7})


class UndisturbedTest(unittest.TestCase):
    def test_measures_again_when_cache_was_taken(self):
        counts = iter([0, 5, 5, 5])
        results = iter(["흐트러짐", "정상"])
        self.assertEqual(undisturbed(lambda: next(results), lambda: next(counts)), "정상")

    def test_gives_up_with_reason(self):
        counts = iter(range(4))
        with self.assertRaisesRegex(RuntimeError, "2번 모두"):
            undisturbed(lambda: None, lambda: next(counts), tries=2)


class DataFileTest(unittest.TestCase):
    def test_makes_file_once(self):
        with tempfile.TemporaryDirectory(dir="/data") as folder:
            path = prepare(Path(folder) / "small.bin", 1)
            made_at = path.stat().st_mtime_ns
            self.assertEqual(path.stat().st_size, MIB)
            self.assertEqual(prepare(path, 1).stat().st_mtime_ns, made_at)

    def test_remakes_unfinished_file(self):
        with tempfile.TemporaryDirectory(dir="/data") as folder:
            path = Path(folder) / "small.bin"
            path.write_bytes(b"cut")
            self.assertEqual(prepare(path, 1).stat().st_size, MIB)


class RequestTest(unittest.TestCase):
    def test_same_places_give_same_answer(self):
        with tempfile.TemporaryFile() as file:
            file.write(os.urandom(BLOCK * 4))
            file.flush()
            answers = {handle_request(file.fileno(), 4, random.Random(1)) for _ in range(2)}
        self.assertEqual(len(answers), 1)

    def test_fills_requested_size(self):
        with fill(2) as memory:
            self.assertEqual(memory[:], b"x" * 2 * MIB)


class RunLoadTest(unittest.TestCase):
    def run_with(self, handler):
        with tempfile.TemporaryFile() as file, mock.patch.object(thrash, "handle_request", handler):
            file.write(b"x" * BLOCK)
            file.flush()
            return run_load(file.fileno(), 0.3)

    def test_collects_every_thread(self):
        self.assertGreaterEqual(len(self.run_with(lambda *_: None)), THREADS)

    def test_one_failed_thread_fails_the_run(self):
        calls = iter(range(10**9))

        def fail_once(*_):
            if next(calls) == 3:
                raise OSError("읽기 실패")

        with self.assertRaisesRegex(OSError, "읽기 실패"):
            self.run_with(fail_once)


class ChooseTest(unittest.TestCase):
    def choose(self, docker):
        with tempfile.TemporaryDirectory() as folder:
            fake = Path(folder) / "docker"
            fake.write_text(f"#!/bin/sh\n{docker}\n")
            fake.chmod(0o755)
            path = f"{folder}:{os.environ['PATH']}"
            return subprocess.run(["sh", "choose.sh"], env={"PATH": path}, capture_output=True, text=True, timeout=30)

    def test_names_every_row(self):
        done = self.choose("echo 제목; echo 값")
        self.assertEqual(done.returncode, 0)
        self.assertEqual(done.stdout.splitlines()[1], "그대로\t값")
        self.assertEqual(len(done.stdout.splitlines()), 7)

    def test_failed_run_fails_the_script(self):
        done = self.choose("echo 제목; exit 3")
        self.assertEqual(done.returncode, 3)
        self.assertEqual(len(done.stdout.splitlines()), 1)


if __name__ == "__main__":
    unittest.main()
