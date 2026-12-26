"""df처럼 용량과 inode의 사용률을 센다."""
import math
import os


def percent(used, total):
    """df처럼 올림한다. inode 수를 정해 두지 않는 파일 시스템은 전체가 0이라 비율이 없다."""
    return math.ceil(used * 100 / total) if total else None


def usage(path):
    s = os.statvfs(path)
    used = s.f_blocks - s.f_bfree
    inodes = s.f_files - s.f_ffree
    # 일반 사용자가 쓸 수 있는 자리(f_bavail)를 기준으로 삼는다.
    return percent(used, used + s.f_bavail), percent(inodes, s.f_files)
