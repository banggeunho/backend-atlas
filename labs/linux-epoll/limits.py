"""새 연결을 더 받을 수 없다는 오류를 가려낸다."""
import errno

FULL = {errno.EMFILE, errno.ENFILE, errno.ENOBUFS, errno.ENOMEM, errno.ENOSPC}
PAUSE = 1.0  # 자리가 나기를 기다리는 시간(초)


def is_full(error):
    return error.errno in FULL
