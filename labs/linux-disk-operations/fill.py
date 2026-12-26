"""작은 파일과 큰 파일로 같은 tmpfs를 채워, 용량과 inode 가운데 무엇이 먼저 차는지 본다."""
import errno
import os
import shutil
from pathlib import Path

from usage import usage

TARGET = "/full"
KIB = 1024
MOST_BYTES = 64 * KIB * KIB
MOST_FILES = 1000


def refuse_real_disk(folder, mounts):
    """한도를 건 tmpfs가 아니면 채우지 않는다. 진짜 디스크를 채우면 다른 프로그램까지 멈춘다."""
    kinds = {line.split()[1]: line.split()[2] for line in mounts.splitlines()}
    s = os.statvfs(folder)
    limited = 0 < s.f_blocks * s.f_frsize <= MOST_BYTES and 0 < s.f_files <= MOST_FILES
    if kinds.get(folder) != "tmpfs" or not limited:
        raise SystemExit(f"{folder}는 크기와 파일 수를 묶은 tmpfs가 아니라서 채우지 않음")


def empty(folder):
    for entry in os.scandir(folder):
        shutil.rmtree(entry.path) if entry.is_dir(follow_symlinks=False) else os.unlink(entry.path)


def attempt(call, *args):
    """자리가 있으면 '성공', 없으면 '실패'. 다른 오류는 재려던 것이 아니므로 그대로 알린다."""
    try:
        call(*args)
    except OSError as error:
        if error.errno != errno.ENOSPC:
            raise
        return "실패"
    return "성공"


def write_all(fd, data):
    view = memoryview(data)
    while view:
        view = view[os.write(fd, view):]


def create_empty(path):
    os.close(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600))


def append(path, data):
    fd = os.open(path, os.O_WRONLY | os.O_APPEND)
    try:
        write_all(fd, data)
    finally:
        os.close(fd)


def fill(folder, size):
    """자리가 없을 때까지 만든다. (끝까지 쓴 파일 수, ENOSPC로 실패한 호출)."""
    data = os.urandom(size)
    for number in range(MOST_FILES + 1):
        path = f"{folder}/{number:04}"
        if attempt(create_empty, path) == "실패":
            return number, "open"
        if attempt(append, path, data) == "실패":
            return number, "write"
    raise SystemExit("한도보다 많은 파일을 만들었는데도 차지 않음")


def label(size):
    return f"{size // KIB}KiB" if size < KIB * KIB else f"{size // KIB // KIB}MiB"


def measure(folder, size):
    empty(folder)
    made, failure = fill(folder, size)
    space, inodes = usage(folder)
    created = attempt(create_empty, f"{folder}/new")
    appended = attempt(append, f"{folder}/0000", b"x" * 4 * KIB)
    return label(size), f"{made}개", failure, f"{space}%", f"{inodes}%", created, appended


def main():
    refuse_real_disk(TARGET, Path("/proc/mounts").read_text())
    print("파일", "만든 수", "막힌 호출", "용량", "inode", "빈 파일", "덧붙임", sep="\t")
    for size in (2 * KIB, KIB * KIB):
        print(*measure(TARGET, size), sep="\t")
    empty(TARGET)


if __name__ == "__main__":
    main()
