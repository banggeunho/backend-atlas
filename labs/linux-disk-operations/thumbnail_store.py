"""썸네일을 디스크에 남긴다. 다시 만들 수 있는 파일이므로 자리가 없으면 저장만 포기한다."""
import errno
import logging
import os
import uuid
from contextlib import suppress


def save(path, data):
    """저장했으면 True, 자리가 없어 포기했으면 False. 나머지 오류는 그대로 알린다."""
    temp = f"{path}.{uuid.uuid4().hex}.tmp"
    try:
        with open(temp, "wb") as file:
            file.write(data)
        os.replace(temp, path)
        return True
    except OSError as error:
        with suppress(FileNotFoundError):
            os.unlink(temp)
        if error.errno != errno.ENOSPC:
            raise
        logging.warning("썸네일을 저장하지 못함: %s", error)
        return False
