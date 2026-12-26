"""기록 1,000건을 쓴 프로세스를 SIGKILL로 끝내고, 파일에 남은 것과 디스크로 보내지 않은 페이지를 센다."""
import os
import signal
import subprocess
import sys

from evidence import dirty_bytes
from journal import write_all

PATH = "/data/killed"
RECORD = b"x" * 511 + b"\n"
COUNT = 1000


def buffered():
    file = open(PATH, "ab")
    for _ in range(COUNT):
        file.write(RECORD)
    return file


def written():
    fd = os.open(PATH, os.O_WRONLY | os.O_APPEND)
    for _ in range(COUNT):
        write_all(fd, RECORD)
    return fd


def synced():
    fd = written()
    os.fsync(fd)
    return fd


METHODS = {"프로그램 버퍼": buffered, "write": written, "write 뒤 fsync": synced}


def child(name):
    keep = METHODS[name]()  # 버퍼가 닫히며 저절로 비워지지 않게 붙잡아 둔다
    print("ready", flush=True)
    signal.pause()
    return keep


def kill_after_writing(name):
    """(파일에 남은 기록 수, dirty·writeback 페이지의 바이트)"""
    open(PATH, "wb").close()
    writer = subprocess.Popen([sys.executable, __file__, "--child", name], stdout=subprocess.PIPE, text=True)
    ready = writer.stdout.readline()
    writer.kill()
    code = writer.wait()
    writer.stdout.close()
    if ready != "ready\n" or code != -signal.SIGKILL:
        raise SystemExit(f"{name}: 쓰는 프로세스가 먼저 끝남(종료 코드 {code})")
    with open(PATH, "rb") as file:
        unsaved = dirty_bytes(file.fileno())
        return len(file.read()) // len(RECORD), unsaved


def main():
    print("쓴 방법", "성공으로 끝난 쓰기", "강제 종료 뒤 파일에", "dirty·writeback 페이지", sep="\t")
    for name in METHODS:
        left, unsaved = kill_after_writing(name)
        print(name, f"{COUNT:,}건", f"{left:,}건", f"{unsaved // 1024}KiB", sep="\t")
    os.unlink(PATH)


if __name__ == "__main__":
    child(sys.argv[2]) if sys.argv[1:2] == ["--child"] else main()
