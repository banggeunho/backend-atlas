"""위치 파일을 바꿔 쓰는 프로세스를 아무 때나 강제 종료하고, 파일이 온전한지 센다."""
import json
import os
import random
import subprocess
import sys
import time

from journal import sync_folder

PATH = "/data/position.json"
TRIES = 200


def overwrite(path, data):
    """파일을 비운 뒤 그 자리에 쓴다."""
    with open(path, "wb") as file:
        file.write(data)


def replace(path, data):
    """임시 파일에 다 쓰고 저장한 뒤 이름을 바꾼다."""
    temp = f"{path}.tmp"  # 쓰는 프로세스가 하나일 때만 이름을 고정할 수 있다
    try:
        with open(temp, "wb") as file:
            file.write(data)
            file.flush()
            os.fsync(file.fileno())
        os.replace(temp, path)
    except OSError:
        if os.path.exists(temp):
            os.unlink(temp)
        raise
    sync_folder(path)


METHODS = {"그 자리에 덮어씀": overwrite, "이름을 바꿔 교체": replace}


def child(name):
    save = METHODS[name]
    position = 0
    save(PATH, json.dumps({"position": position}).encode())
    print("ready", flush=True)
    while True:
        position += 1
        save(PATH, json.dumps({"position": position}).encode())


def is_valid(path):
    try:
        with open(path, "rb") as file:
            return isinstance(json.load(file)["position"], int)
    except (ValueError, KeyError, FileNotFoundError):
        return False


def broken_after_kill(name):
    writer = subprocess.Popen([sys.executable, __file__, "--child", name], stdout=subprocess.PIPE)
    ready = writer.stdout.readline()
    time.sleep(random.uniform(0, .01))
    if ready != b"ready\n" or writer.poll() is not None:
        raise SystemExit(f"{name}: 쓰는 프로세스가 먼저 끝남")
    writer.kill()
    writer.wait()
    writer.stdout.close()
    return not is_valid(PATH)


def main():
    print("바꾸는 방법", "강제 종료", "읽을 수 없는 파일", sep="\t")
    for name in METHODS:
        broken = sum(broken_after_kill(name) for _ in range(TRIES))
        print(name, f"{TRIES}번", f"{broken}번", sep="\t", flush=True)
    for path in (PATH, f"{PATH}.tmp"):
        if os.path.exists(path):
            os.unlink(path)


if __name__ == "__main__":
    child(sys.argv[2]) if sys.argv[1:2] == ["--child"] else main()
