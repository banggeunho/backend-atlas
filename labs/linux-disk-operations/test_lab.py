import errno
import os
import subprocess
import unittest
from datetime import date
from pathlib import Path
from unittest import mock

import fill
import prune
import thumbnail_store
from limits import check, check_limits, parse_reads, summarize
from usage import percent, usage

FULL = "/full"


def df(path, column):
    out = subprocess.run(["df", f"--output={column}", path], capture_output=True, text=True, check=True, timeout=10)
    return int(out.stdout.split()[-1].rstrip("%"))


class OnTmpfs(unittest.TestCase):
    def setUp(self):
        fill.refuse_real_disk(FULL, Path("/proc/mounts").read_text())
        fill.empty(FULL)
        self.addCleanup(fill.empty, FULL)

    def put(self, path, data=b"x"):
        os.makedirs(os.path.dirname(f"{FULL}/{path}"), exist_ok=True)
        with open(f"{FULL}/{path}", "wb") as file:
            file.write(data)


class FillTest(OnTmpfs):
    def test_small_files_use_up_inodes_first(self):
        _, made, failure, space, inodes, created, appended = fill.measure(FULL, 2048)
        self.assertEqual((made, failure, inodes, created, appended), ("999개", "open", "100%", "실패", "성공"))
        self.assertEqual(space, "7%")

    def test_large_files_use_up_space_first(self):
        _, made, failure, space, _, created, appended = fill.measure(FULL, 1024 * 1024)
        self.assertEqual((made, failure, space, created, appended), ("64개", "write", "100%", "성공", "실패"))

    def test_usage_matches_df(self):
        self.put("a/b", b"x" * 5_000_000)
        self.assertEqual(usage(FULL), (df(FULL, "pcent"), df(FULL, "ipcent")))

    def test_refuses_to_fill_other_folders(self):
        with self.assertRaises(SystemExit):
            fill.refuse_real_disk("/data", Path("/proc/mounts").read_text())

    def test_does_not_hide_other_errors(self):
        with self.assertRaises(FileNotFoundError):
            fill.attempt(fill.create_empty, f"{FULL}/none/a")

    def test_no_ratio_without_fixed_inodes(self):
        self.assertIsNone(percent(0, 0))


class PruneTest(OnTmpfs):
    today = date(2026, 12, 27)

    def test_keeps_recent_days_and_unknown_names(self):
        for name in ("2026-12-19", "2026-12-20", "2026-12-21", "2026-12-27", "original", "20261201"):
            self.put(f"{name}/1.webp")
        os.symlink(f"{FULL}/original", f"{FULL}/2026-01-01")
        self.assertEqual(prune.old_folders(FULL, self.today, 7), [f"{FULL}/2026-12-19", f"{FULL}/2026-12-20"])

    def test_refuses_to_keep_nothing(self):
        with self.assertRaises(ValueError):
            prune.old_folders(FULL, self.today, 0)

    def test_refuses_impossible_speed(self):
        with self.assertRaises(ValueError):
            prune.Pace(0)

    def test_removes_at_limited_speed(self):
        for number in range(5):
            self.put(f"old/{number % 2}/{number}")
        rests = []
        self.assertEqual(prune.remove_folder(f"{FULL}/old", prune.Pace(2, rests.append)), 5)
        self.assertEqual((rests, os.path.exists(f"{FULL}/old")), ([1, 1], False))

    def test_keeps_counting_across_folders(self):
        rests = []
        pace = prune.Pace(2, rests.append)
        for number in range(6):
            self.put(f"{number}/only")
            prune.remove_folder(f"{FULL}/{number}", pace)
        self.assertEqual(rests, [1, 1, 1])

    def test_fails_when_folder_cannot_be_read(self):
        self.put("old/1")
        denied = PermissionError(errno.EACCES, "denied")
        with mock.patch.object(prune.os, "scandir", side_effect=denied), self.assertRaises(PermissionError):
            prune.remove_folder(f"{FULL}/old", prune.Pace(1, lambda _: None))
        self.assertEqual(os.listdir(f"{FULL}/old"), ["1"])

    def test_removing_gives_inodes_back(self):
        fill.fill(FULL, 2048)
        os.unlink(f"{FULL}/0000")
        self.assertEqual(fill.attempt(fill.create_empty, f"{FULL}/new"), "성공")


class ThumbnailStoreTest(OnTmpfs):
    def test_saves_and_replaces(self):
        self.assertTrue(thumbnail_store.save(f"{FULL}/a", b"old"))
        self.assertTrue(thumbnail_store.save(f"{FULL}/a", b"new"))
        self.assertEqual((os.listdir(FULL), Path(f"{FULL}/a").read_bytes()), (["a"], b"new"))

    def test_gives_up_when_inodes_or_space_run_out(self):
        for size in (2048, 1024 * 1024):
            with self.subTest(size):
                fill.empty(FULL)
                fill.fill(FULL, size)
                before = sorted(os.listdir(FULL))
                with self.assertLogs(level="WARNING"):
                    self.assertFalse(thumbnail_store.save(f"{FULL}/new", b"x" * 8192))
                self.assertEqual(sorted(os.listdir(FULL)), before)

    def test_reports_other_errors(self):
        denied = OSError(errno.EACCES, "denied")
        with mock.patch.object(thumbnail_store.os, "replace", side_effect=denied), self.assertRaises(OSError):
            thumbnail_store.save(f"{FULL}/a", b"x")
        self.assertEqual(os.listdir(FULL), [])


class LimitsTest(unittest.TestCase):
    def test_sums_reads_over_disks(self):
        text = "254:16 rbytes=8192 wbytes=1 rios=2 wios=1\n254:0 rbytes=4096 wbytes=0 rios=1 wios=0\n"
        self.assertEqual(parse_reads(text), (3, 12288))

    def test_summary(self):
        self.assertEqual(summarize([0.01] * 512, 2, 4096, (512, 512 * 4096)), (256, 1, 10))

    def test_rejects_wrong_arguments(self):
        for wrong in ((0, 8), (5, 8), (2048, 8), (4, 0), (4, 65)):
            with self.subTest(wrong), self.assertRaises(SystemExit):
                check(*wrong)

    def test_rejects_unlimited_disk(self):
        check_limits(3010, 12, 3000, 125)
        for iops, mib in ((174_435, 681), (500, 250)):
            with self.subTest(iops), self.assertRaises(SystemExit):
                check_limits(iops, mib, 3000, 125)

    def test_rejects_reads_that_missed_the_disk(self):
        with self.assertRaises(SystemExit):
            summarize([0.01] * 100, 1, 4096, (0, 0))


if __name__ == "__main__":
    unittest.main()
