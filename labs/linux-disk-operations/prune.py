"""날짜 폴더(2026-12-27)로 나눠 둔 썸네일에서 오래된 날짜를 천천히 지운다. 사용: prune.py <폴더> [남길 날 수] [초당 파일 수]"""
import os
import sys
import time
from datetime import date, timedelta


def parse_day(name):
    """날짜 폴더가 아니면 None. 모르는 이름은 지우지 않는다."""
    try:
        day = date.fromisoformat(name)
    except ValueError:
        return None
    return day if day.isoformat() == name else None


def old_folders(root, today, keep_days):
    if keep_days < 1:
        raise ValueError("남길 날은 하루 이상이어야 함")
    oldest = today - timedelta(days=keep_days - 1)
    with os.scandir(root) as entries:
        folders = [e.path for e in entries if e.is_dir(follow_symlinks=False)]
    days = ((path, parse_day(os.path.basename(path))) for path in folders)
    return sorted(path for path, day in days if day and day < oldest)


def stop(error):
    """os.walk는 읽지 못한 폴더를 말없이 건너뛴다. 지우지 못했는데 성공으로 끝나지 않게 한다."""
    raise error


def files_in(folder):
    for parent, _, names in os.walk(folder, onerror=stop):
        yield from (os.path.join(parent, name) for name in names)


def remove_file(path):
    """그사이 다른 작업이 지웠으면 센 것에서 뺀다."""
    try:
        os.unlink(path)
    except FileNotFoundError:
        return 0
    return 1


def remove_empty_folders(folder):
    for parent, _, _ in os.walk(folder, topdown=False, onerror=stop):
        os.rmdir(parent)


class Pace:
    """초당 지우는 수를 묶는다. 폴더가 바뀌어도 이어서 세야 작은 폴더가 많을 때도 지켜진다."""

    def __init__(self, per_second, sleep=time.sleep):
        if per_second < 1:
            raise ValueError("초당 지울 수는 1 이상이어야 함")
        self.per_second, self.sleep, self.done = per_second, sleep, 0

    def step(self):
        self.done += 1
        if self.done % self.per_second == 0:
            self.sleep(1)


def remove_folder(folder, pace):
    removed = 0
    for path in files_in(folder):
        removed += remove_file(path)
        pace.step()
    remove_empty_folders(folder)
    return removed


def main(root, keep_days=7, per_second=500):
    pace = Pace(per_second)
    for folder in old_folders(root, date.today(), keep_days):
        print(f"{folder}\t{remove_folder(folder, pace)}개 지움", flush=True)


if __name__ == "__main__":
    if len(sys.argv) < 2:
        raise SystemExit(__doc__)
    main(sys.argv[1], *map(int, sys.argv[2:4]))
